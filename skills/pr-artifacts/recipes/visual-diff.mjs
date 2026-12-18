#!/usr/bin/env node
// Visual Diff: base と head のスクリーンショットを、スライダーや重ね合わせで比べられる HTML の artifact。
// 描画には github/pr-artifacts-getting-started の visual-diff-report (MIT) をそのまま使う。
// 撮影は capture.mjs か、手で撮った画像のフォルダー（--from-dir）のどちらでもよい。
//
// 使い方:
//   node visual-diff.mjs --manifest DIR/manifest.json [--repo OWNER/REPO] [--pr N] [--out DIR] [--publish]
//   node visual-diff.mjs --from-dir DIR [...]
//     DIR/<ページ名>/{base,head}-{desktop,mobile}.{png,jpg,jpeg} を読む
//   その他: --summary TEXT  --steps STEPS.json  --name NAME  --expect-head SHA（撮影した head の SHA）
import {existsSync, readdirSync, readFileSync, statSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {ghJson, loadPull, resolveTarget, saveArtifact} from './lib/github.mjs';
import {isMain} from './lib/main.mjs';
import {renderHtml} from './visual-diff-report/render-html.mjs';

const IMAGE_EXTS = ['.png', '.jpg', '.jpeg'];
const MAX_PAGE_BYTES = 4 * 1024 * 1024;

/** PNG と JPEG のヘッダーから幅と高さを読む（依存を増やさないため自前で読む） */
export function imageSize(buffer) {
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return {width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), mime: 'image/png'};
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset < buffer.length) {
      if (buffer[offset] !== 0xff) break;
      const marker = buffer[offset + 1];
      const length = buffer.readUInt16BE(offset + 2);
      // SOF0..SOF15（DHT, JPG, DAC を除く）に寸法が入っている
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return {height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7), mime: 'image/jpeg'};
      }
      offset += 2 + length;
    }
  }
  throw new Error('PNG か JPEG の画像だけ読めます。');
}

/** 手で撮った画像のフォルダーから manifest を組み立てる */
export function manifestFromDir(dir) {
  const pages = [];
  for (const slug of readdirSync(dir).sort()) {
    const pageDir = join(dir, slug);
    if (!statSync(pageDir).isDirectory()) continue;
    const viewports = {};
    for (const viewportId of ['desktop', 'mobile']) {
      const find = env => {
        const ext = IMAGE_EXTS.find(e => existsSync(join(pageDir, `${env}-${viewportId}${e}`)));
        return ext ? join(slug, `${env}-${viewportId}${ext}`) : null;
      };
      const base = find('base');
      const head = find('head');
      if (base && head) {
        const sizes = [base, head].map(file => imageSize(readFileSync(join(dir, file))));
        viewports[viewportId] = {
          width: Math.max(...sizes.map(s => s.width)),
          height: Math.max(...sizes.map(s => s.height)),
          label: `${viewportId === 'desktop' ? 'Desktop' : 'Mobile'} · ${sizes[1].width}×${sizes[1].height}`,
          base,
          head,
        };
      } else if (base || head) {
        console.warn(`警告: ${slug} の ${viewportId} は base と head の片方しかないので飛ばします。`);
      }
    }
    if (Object.keys(viewports).length) pages.push({name: slug, slug, title: slug, viewports, callouts: []});
  }
  if (!pages.length) throw new Error(`${dir} に <ページ名>/{base,head}-{desktop,mobile}.png の組が見つかりません。`);
  return {version: 1, pages, checks: null};
}

function dataUri(dir, file) {
  const buffer = readFileSync(join(dir, file));
  const {mime} = imageSize(buffer);
  return {uri: `data:${mime};base64,${buffer.toString('base64')}`, bytes: buffer.length};
}

function surfaceOf(path) {
  if (/\.(md|mdx|txt|rst)$/i.test(path) || path.startsWith('docs/')) return 'docs';
  if (/(^|\/)(migrations?|schema|prisma|db)\//i.test(path) || /\.sql$/i.test(path)) return 'database';
  if (/(openapi|swagger|\.proto$|\.graphql$)/i.test(path)) return 'contracts';
  if (/(^|\/)(api|server|routes)\//i.test(path)) return 'api';
  if (/\.(tsx?|jsx?|vue|svelte|astro|html?|css|scss|sass|less)$/i.test(path)) return 'web';
  return 'other';
}

function artifactName(base, page, pageCount) {
  const raw = pageCount > 1 ? `${base} - ${page.title}` : base;
  // 括弧などは artifact 名に使えないので取り除く
  return raw.replace(/[()[\]{}<>]/g, '').trim();
}

/** manifest の1ページ分を visual-diff-report の形に変換する */
export function buildReport({pull, page, dir, checks, touchedFiles, summary, steps, limitations}) {
  const viewports = {};
  let bytes = 0;
  for (const [id, viewport] of Object.entries(page.viewports)) {
    const base = dataUri(dir, viewport.base);
    const head = dataUri(dir, viewport.head);
    bytes += base.bytes + head.bytes;
    viewports[id] = {
      width: Math.min(Math.max(viewport.width, 160), 4096),
      height: Math.min(Math.max(viewport.height, 160), 4096),
      label: viewport.label,
      base_image: {data_uri: base.uri, alt: `${page.title} ${id} base`},
      head_image: {data_uri: head.uri, alt: `${page.title} ${id} head`},
    };
  }
  if (bytes > MAX_PAGE_BYTES) {
    throw new Error([
      `${page.title} の画像が合計 ${Math.round(bytes / 1024)} KiB あり、埋め込みの上限 4 MiB を超えています。`,
      '画像を JPEG にして小さくしてください。例（macOS）: sips -s format jpeg -s formatOptions 70 -Z 1600 in.png --out in.jpg',
    ].join('\n'));
  }

  const pageChecks = checks && {
    console: checks.console.filter(entry => entry.page === page.slug),
    requests: checks.requests.filter(entry => entry.page === page.slug),
  };
  const count = (env, level) => pageChecks.console.filter(e => e.env === env && e.level === level).length;
  const failed = env => pageChecks.requests.filter(r => r.env === env && !r.ok).length;
  const pageSteps = (steps ?? []).filter(step => !step.page || step.page === page.name || step.page === page.slug)
    .map((step, index) => ({
      index: index + 1,
      title: step.title,
      action: step.action ?? '',
      expected: step.expected ?? '',
      actual: step.actual ?? '',
      status: step.status ?? 'passed',
    }));

  const headErrors = pageChecks ? count('head', 'error') : 0;
  const headFailed = pageChecks ? failed('head') : 0;
  const stepsFailed = pageSteps.filter(step => step.status === 'failed').length;
  const clean = headErrors === 0 && headFailed === 0 && stepsFailed === 0;

  const report = {
    schema_version: '1.0',
    repository: pull.base.repo.full_name,
    pull_request: pull.number,
    pr_title: pull.title,
    base_ref: pull.base.ref,
    head_ref: pull.head.ref,
    base_sha: pull.base.sha,
    head_sha: pull.head.sha,
    status: clean ? 'passed' : 'issues',
    verdict: clean ? '問題は見つかりませんでした' : '確認が必要な点があります',
    summary: (summary ?? `${page.title}（${page.path ?? ''}）の変更前と変更後の見た目の比較です。`).slice(0, 600),
    viewports,
    walkthrough: {flow_title: page.title, steps: pageSteps, video: null},
    callouts: page.callouts ?? [],
    touched_files: touchedFiles,
    limitations: limitations ?? [],
  };
  if (pageChecks) {
    report.checks = {
      console: {base_errors: count('base', 'error'), head_errors: headErrors, head_warnings: count('head', 'warning'), entries: pageChecks.console},
      network: {base_failed: failed('base'), head_failed: headFailed, head_total: pageChecks.requests.filter(r => r.env === 'head').length, requests: pageChecks.requests},
    };
  }
  return report;
}

async function main() {
  const {values} = parseArgs({
    options: {
      manifest: {type: 'string'},
      'from-dir': {type: 'string'},
      repo: {type: 'string'},
      pr: {type: 'string'},
      out: {type: 'string'},
      name: {type: 'string', default: 'Visual Diff'},
      summary: {type: 'string'},
      steps: {type: 'string'},
      'expect-head': {type: 'string'},
      publish: {type: 'boolean', default: false},
    },
  });
  if (!values.manifest === !values['from-dir']) {
    throw new Error('使い方: node visual-diff.mjs (--manifest DIR/manifest.json | --from-dir DIR) [--repo OWNER/REPO] [--pr N] [--out DIR] [--publish]');
  }

  const dir = resolve(values.manifest ? join(values.manifest, '..') : values['from-dir']);
  const manifest = values.manifest ? JSON.parse(await readFile(values.manifest, 'utf8')) : manifestFromDir(dir);
  const steps = values.steps ? JSON.parse(await readFile(values.steps, 'utf8')) : [];

  const target = resolveTarget({repo: values.repo, pr: values.pr});
  const {pull, outDir} = loadPull(target, {out: values.out});
  // 撮影した時点の head と、いまの PR の head が違えば、古い画面を新しいコミットに付けてしまう
  if (values['expect-head'] && values['expect-head'] !== pull.head.sha) {
    throw new Error(`撮影した head (${values['expect-head'].slice(0, 7)}) と PR の head (${pull.head.sha.slice(0, 7)}) が違います。撮り直してください。`);
  }
  const files = ghJson(['api', '--paginate', '--slurp', `${target.endpoint}/files`]).flat();
  const touchedFiles = files.map(file => ({
    path: file.filename, surface: surfaceOf(file.filename), additions: file.additions, deletions: file.deletions,
  }));
  const limitations = values.manifest
    ? ['スクリーンショットは capture.mjs で撮影しました。表示データやログイン状態は撮影時の環境に依存します。']
    : ['スクリーンショットは手動または外部のツールで撮影されたものです。撮影条件は揃っている前提です。'];

  for (const page of manifest.pages) {
    const report = buildReport({pull, page, dir, checks: manifest.checks, touchedFiles, summary: values.summary, steps, limitations});
    await saveArtifact({
      endpoint: target.endpoint,
      pull,
      output: join(outDir, `visual-diff-${page.slug}.html`),
      body: renderHtml(report),
      name: artifactName(values.name, page, manifest.pages.length),
      type: 'embedded_html',
      publish: values.publish,
    });
  }
}

if (isMain(import.meta.url)) {
  await main();
}
