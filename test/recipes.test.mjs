// ネットワークとブラウザーを使わずに確かめられる部分のテスト。
// Playwright が入っていれば、静的ページを実際に撮るテストも動く。
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {capture, normalizeConfig, pageSlug, serveStatic} from '../skills/pr-artifacts/recipes/capture.mjs';
import {detect, locatePlaywright} from '../skills/pr-artifacts/recipes/detect-env.mjs';
import {buildReport, imageSize, manifestFromDir} from '../skills/pr-artifacts/recipes/visual-diff.mjs';
import {renderHtml} from '../skills/pr-artifacts/recipes/visual-diff-report/render-html.mjs';

// 1×1 の PNG と JPEG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64',
);
const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const PULL = {
  number: 7,
  title: 'テスト用の PR',
  base: {ref: 'main', sha: SHA_A, repo: {full_name: 'example/app'}},
  head: {ref: 'feature', sha: SHA_B},
  html_url: 'https://github.com/example/app/pull/7',
};

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'pr-artifacts-test-'));
}

function project(files) {
  const dir = tempDir();
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), {recursive: true});
    writeFileSync(join(dir, path), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return dir;
}

test('imageSize は PNG と JPEG の寸法を読む', () => {
  assert.deepEqual(imageSize(PNG), {width: 1, height: 1, mime: 'image/png'});
  assert.deepEqual(imageSize(JPEG), {width: 1, height: 1, mime: 'image/jpeg'});
  assert.throws(() => imageSize(Buffer.from('GIF89a')));
});

test('pageSlug はファイル名に使える形にする', () => {
  assert.equal(pageSlug('Top Page / 一覧'), 'top-page');
  assert.throws(() => pageSlug('一覧'));
});

test('normalizeConfig は既定値を埋め、引数で base と head を上書きできる', () => {
  const config = normalizeConfig(
    {base: {url: 'http://a'}, head: {url: 'http://b'}, pages: [{name: 'top'}]},
    {headDir: '/tmp/site'},
  );
  assert.deepEqual(Object.keys(config.viewports), ['desktop', 'mobile']);
  assert.equal(config.pages[0].path, '/');
  assert.deepEqual(config.head, {dir: '/tmp/site'});
  assert.throws(() => normalizeConfig({base: {}, head: {url: 'x'}, pages: [{name: 'a'}]}), /base.url/);
  assert.throws(() => normalizeConfig({base: {url: 'x'}, head: {url: 'x'}, pages: [{name: 'a'}, {name: 'A'}]}), /重複/);
  assert.throws(() => normalizeConfig({base: {url: 'x'}, head: {url: 'x'}, pages: [{name: 'a'}], viewports: {tablet: {width: 1, height: 1}}}), /desktop か mobile/);
});

test('serveStatic はディレクトリの外を返さない', async () => {
  const dir = project({'index.html': '<h1>ok</h1>', 'about.html': 'about'});
  const server = await serveStatic(dir);
  try {
    assert.equal(await (await fetch(`${server.url}/`)).text(), '<h1>ok</h1>');
    assert.equal(await (await fetch(`${server.url}/about`)).text(), 'about');
    assert.equal((await fetch(`${server.url}/missing`)).status, 404);
    assert.equal((await fetch(`${server.url}/..%2f..%2fetc%2fpasswd`)).status, 403);
  } finally {
    await server.close();
  }
});

test('detect は静的サイトを見分ける', () => {
  const dir = project({'demo/index.html': '<html></html>'});
  const {signals, strategies} = detect(dir);
  assert.equal(signals.staticHtml, 'demo/index.html');
  assert.equal(strategies[0].id, 'static-site');
  assert.equal(strategies.at(-1).id, 'manual');
});

test('detect はフレームワーク、Storybook、プレビューデプロイ、モノレポを見分ける', () => {
  const dir = project({
    'pnpm-lock.yaml': '',
    'vercel.json': '{}',
    'package.json': {private: true},
    'apps/web/package.json': {scripts: {dev: 'next dev', storybook: 'storybook dev', 'build-storybook': 'storybook build'}, dependencies: {next: '15'}, devDependencies: {'@storybook/react': '9'}},
  });
  const {signals, strategies} = detect(dir);
  assert.equal(signals.packageManager, 'pnpm');
  assert.deepEqual(signals.frameworks.map(f => [f.label, f.dir, f.devScript]), [['Next.js', 'apps/web', 'dev']]);
  assert.equal(signals.storybook.dir, 'apps/web');
  assert.equal(signals.previewDeploy.provider, 'Vercel');
  const ids = strategies.map(s => s.id);
  assert.ok(ids.indexOf('storybook') < ids.indexOf('manual'));
  assert.ok(ids.includes('dev-server') && ids.includes('preview-deploy'));
  assert.match(strategies.find(s => s.id === 'storybook').how[0], /pnpm build-storybook/);
});

test('detect はネイティブアプリを見分ける', () => {
  const dir = project({'pubspec.yaml': 'name: app', 'android/build.gradle': ''});
  const kinds = detect(dir).signals.native.map(n => n.kind);
  assert.deepEqual(kinds.sort(), ['android', 'flutter']);
});

test('manifestFromDir は base と head がそろったものだけ拾う', () => {
  const dir = project({});
  mkdirSync(join(dir, 'top'));
  writeFileSync(join(dir, 'top', 'base-desktop.png'), PNG);
  writeFileSync(join(dir, 'top', 'head-desktop.jpg'), JPEG);
  writeFileSync(join(dir, 'top', 'base-mobile.png'), PNG);
  const manifest = manifestFromDir(dir);
  assert.equal(manifest.pages.length, 1);
  assert.deepEqual(Object.keys(manifest.pages[0].viewports), ['desktop']);
  assert.equal(manifest.pages[0].viewports.desktop.head, join('top', 'head-desktop.jpg'));
});

test('buildReport の出力は visual-diff-report の検証を通り、HTML に <script> を含まない', () => {
  const dir = project({});
  mkdirSync(join(dir, 'top'));
  writeFileSync(join(dir, 'top', 'base-desktop.png'), PNG);
  writeFileSync(join(dir, 'top', 'head-desktop.png'), PNG);
  const manifest = manifestFromDir(dir);
  const checks = {
    console: [{env: 'head', page: 'top', level: 'error', text: 'boom'}],
    requests: [{env: 'head', page: 'top', method: 'GET', path: '/', status: 200, ok: true}],
  };
  const report = buildReport({
    pull: PULL,
    page: manifest.pages[0],
    dir,
    checks,
    touchedFiles: [{path: 'src/App.tsx', surface: 'web', additions: 3, deletions: 1}],
    steps: [{title: '開く', status: 'passed'}],
    limitations: [],
  });
  assert.equal(report.status, 'issues');
  assert.equal(report.checks.console.head_errors, 1);
  assert.equal(report.viewports.desktop.width, 160);
  const html = renderHtml(report);
  assert.match(html, /テスト用の PR/);
  assert.doesNotMatch(html, /<script/i);
});

test('capture は静的ページを base と head で撮る（Playwright があるときだけ）', {skip: !locatePlaywright(process.cwd()) && 'Playwright がない'}, async () => {
  const base = project({'index.html': '<main><h1>Before</h1></main>'});
  const head = project({'index.html': '<main><h1 id="title">After</h1><p>new</p></main>'});
  const out = tempDir();
  const config = normalizeConfig({
    base: {dir: base},
    head: {dir: head},
    viewports: {desktop: {width: 640, height: 400}},
    pages: [{name: 'top', waitFor: 'main', callouts: [{id: 'title', selector: '#title', title: '見出し'}]}],
  });
  const manifest = await capture(config, out);
  const page = manifest.pages[0];
  assert.equal(page.callouts.length, 1);
  assert.deepEqual(imageSize(readFileSync(join(out, page.viewports.desktop.head))), {width: 640, height: 400, mime: 'image/jpeg'});
  const report = buildReport({pull: PULL, page, dir: out, checks: manifest.checks, touchedFiles: [], steps: [], limitations: []});
  assert.equal(report.status, 'passed');
  renderHtml(report);
});
