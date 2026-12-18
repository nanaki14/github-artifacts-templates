// ネットワークとブラウザーを使わずに確かめられる部分のテスト。
// Playwright が入っていれば、静的ページを実際に撮るテストも動く。
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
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

test('normalizeConfig は base / head の外を開くパスを弾く', () => {
  for (const path of ['https://example.com/', '//example.com/', 'file:///etc/passwd', 'relative', '/\\\\evil']) {
    assert.throws(() => normalizeConfig({base: {url: 'http://a'}, head: {url: 'http://b'}, pages: [{name: 'a', path}]}), /で始まるパス/, path);
  }
  assert.doesNotThrow(() => normalizeConfig({base: {url: 'http://a'}, head: {url: 'http://b'}, pages: [{name: 'a', path: '/iframe.html?id=x--y'}]}));
});

test('serveStatic はディレクトリの外を指すシンボリックリンクを返さない', async () => {
  const outside = project({'secret.txt': 'secret'});
  const dir = project({'index.html': 'ok'});
  symlinkSync(join(outside, 'secret.txt'), join(dir, 'leak.txt'));
  const server = await serveStatic(dir);
  try {
    assert.equal((await fetch(`${server.url}/leak.txt`)).status, 403);
  } finally {
    await server.close();
  }
});

test('シンボリックリンク経由でもコマンドとして動く', () => {
  const dir = tempDir();
  symlinkSync(resolve('skills/pr-artifacts'), join(dir, 'pr-artifacts'));
  const target = project({'index.html': '<html></html>'});
  const output = execFileSync(process.execPath, [join(dir, 'pr-artifacts/recipes/detect-env.mjs'), target, '--json'], {encoding: 'utf8'});
  assert.equal(JSON.parse(output).strategies[0].id, 'static-site');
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

test('capture はページ全体を撮るとき base と head の高さをそろえる（Playwright があるときだけ）', {skip: !locatePlaywright(process.cwd()) && 'Playwright がない'}, async () => {
  const base = project({'index.html': '<body style="margin:0"><div style="height:500px">short</div></body>'});
  const head = project({'index.html': '<body style="margin:0"><div style="height:900px">tall</div></body>'});
  const out = tempDir();
  const config = normalizeConfig({
    base: {dir: base},
    head: {dir: head},
    viewports: {desktop: {width: 400, height: 300}},
    fullPage: true,
    pages: [{name: 'long'}],
  });
  const manifest = await capture(config, out);
  const {desktop} = manifest.pages[0].viewports;
  const sizes = [desktop.base, desktop.head].map(file => imageSize(readFileSync(join(out, file))).height);
  assert.deepEqual(sizes, [900, 900]);
  assert.equal(desktop.height, 900);
});

test('Visual Diff の区切り線をドラッグするとスライダーも動く（Playwright があるときだけ）', {skip: !locatePlaywright(process.cwd()) && 'Playwright がない'}, async () => {
  const base = project({'index.html': '<body style="margin:0;background:#fff">before</body>'});
  const head = project({'index.html': '<body style="margin:0;background:#000">after</body>'});
  const out = tempDir();
  const config = normalizeConfig({base: {dir: base}, head: {dir: head}, viewports: {desktop: {width: 800, height: 400}}, pages: [{name: 'top'}]});
  const manifest = await capture(config, out);
  const report = buildReport({pull: PULL, page: manifest.pages[0], dir: out, checks: manifest.checks, touchedFiles: [], steps: [], limitations: []});
  const file = join(out, 'report.html');
  writeFileSync(file, renderHtml(report));

  const found = locatePlaywright(process.cwd());
  const module = await import(pathToFileURL(found.path).href);
  const browser = await (module.chromium ?? module.default.chromium).launch();
  try {
    const page = await browser.newPage({viewport: {width: 1200, height: 900}});
    await page.goto(pathToFileURL(file).href);
    const wrap = page.locator('.vd-vp-desktop .vd-curtain-wrap');
    const canvas = await wrap.locator('.vd-canvas').boundingBox();
    const knob = await wrap.locator('.vd-curtain-knob').boundingBox();
    await page.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2);
    await page.mouse.down();
    await page.mouse.move(canvas.x + canvas.width * 0.25, knob.y + knob.height / 2, {steps: 5});
    await page.mouse.up();
    assert.equal(await wrap.locator('.vd-range').inputValue(), '25');
    assert.equal(await wrap.evaluate(el => el.style.getPropertyValue('--split')), '25%');
    assert.equal(await wrap.locator('.vd-split-head').textContent(), '75%');
    // 離したあとは、マウスを動かしても変わらない
    await page.mouse.move(canvas.x + canvas.width * 0.8, knob.y);
    assert.equal(await wrap.locator('.vd-range').inputValue(), '25');
  } finally {
    await browser.close();
  }
});
