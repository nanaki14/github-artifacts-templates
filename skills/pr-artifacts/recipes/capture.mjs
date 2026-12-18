#!/usr/bin/env node
// base と head の画面を、同じ条件で Playwright を使って撮る。
// 撮った画像と manifest.json を出力先に置き、visual-diff.mjs がそれを読んで HTML にする。
//
// 使い方:
//   node capture.mjs --config capture.config.json --out DIR
//     [--base-url URL | --base-dir DIR] [--head-url URL | --head-dir DIR]
//
// 設定ファイルの書き方は templates/capture.config.example.json を参照。
import {createReadStream, existsSync, realpathSync, statSync} from 'node:fs';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {extname, join, normalize, resolve, sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {locatePlaywright} from './detect-env.mjs';
import {isMain} from './lib/main.mjs';

const DEFAULT_VIEWPORTS = {
  desktop: {width: 1280, height: 800},
  mobile: {width: 390, height: 844},
};
// 1ページあたりの埋め込み画像の合計の目安。visual-diff-report は 4 MiB を超えると描画を拒否する。
const PAGE_BUDGET_BYTES = 1400 * 1024;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript',
  '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain',
};

export function pageSlug(name) {
  const slug = String(name).trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!slug) throw new Error(`ページ名から使えるファイル名が作れません: ${name}`);
  return slug;
}

/** 設定を読み、既定値を埋め、おかしな値を早めに弾く */
export function normalizeConfig(raw, overrides = {}) {
  const config = structuredClone(raw);
  for (const env of ['base', 'head']) {
    config[env] = {...config[env]};
    if (overrides[`${env}Url`]) config[env] = {url: overrides[`${env}Url`]};
    if (overrides[`${env}Dir`]) config[env] = {dir: overrides[`${env}Dir`]};
    if (!config[env].url && !config[env].dir) throw new Error(`${env}.url か ${env}.dir を指定してください。`);
  }
  config.viewports ??= DEFAULT_VIEWPORTS;
  for (const [id, viewport] of Object.entries(config.viewports)) {
    if (!['desktop', 'mobile'].includes(id)) throw new Error(`viewports のキーは desktop か mobile です: ${id}`);
    if (!Number.isInteger(viewport.width) || !Number.isInteger(viewport.height)) {
      throw new Error(`viewports.${id} には整数の width と height が必要です。`);
    }
  }
  if (!Array.isArray(config.pages) || !config.pages.length) throw new Error('pages に1つ以上のページを書いてください。');
  const seen = new Set();
  for (const page of config.pages) {
    if (!page.name) throw new Error('pages[].name は必須です。');
    page.slug = pageSlug(page.name);
    if (seen.has(page.slug)) throw new Error(`ページ名が重複しています: ${page.name}`);
    seen.add(page.slug);
    page.path ??= '/';
    // 設定に書けるのは base / head のサーバーの中のパスだけ（ほかのサイトや file: を開かせない）
    if (typeof page.path !== 'string' || !/^\/(?![\/\\])/.test(page.path) || page.path.includes('\\')) {
      throw new Error(`pages[].path は / で始まるパスにしてください: ${page.path}`);
    }
  }
  config.fullPage ??= false;
  config.maxHeight = Math.min(config.maxHeight ?? 2400, 4096);
  config.quality ??= 75;
  return config;
}

/** dir 指定のときに使う、依存なしの小さな静的サーバー */
export function serveStatic(root) {
  root = realpathSync(resolve(root));
  const inside = file => file === root || file.startsWith(root + sep);
  const server = createServer((request, response) => {
    let path;
    try {
      path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    } catch {
      response.writeHead(400).end();
      return;
    }
    let file = normalize(join(root, path));
    if (!inside(file)) {
      response.writeHead(403).end();
      return;
    }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file) && existsSync(`${file}.html`)) file = `${file}.html`;
    if (!existsSync(file)) {
      response.writeHead(404).end('Not found');
      return;
    }
    // シンボリックリンクでディレクトリの外を指しているものは返さない
    if (!inside(realpathSync(file))) {
      response.writeHead(403).end();
      return;
    }
    response.writeHead(200, {'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream'});
    createReadStream(file).pipe(response);
  });
  return new Promise(done => server.listen(0, '127.0.0.1', () => {
    done({url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(r => server.close(r))});
  }));
}

async function loadPlaywright() {
  const found = locatePlaywright(process.cwd());
  if (!found) {
    throw new Error([
      'Playwright が見つかりません。次のどちらかで用意してください。',
      '- プロジェクトの依存に入れる: npm i -D playwright && npx playwright install chromium',
      '- このスキルの .runtime に入れる（プロジェクトを汚さない）: references/screenshot-strategies.md の「Playwright の用意」を参照',
      `（探した場所: ${process.env.PR_ARTIFACTS_PLAYWRIGHT === 'runtime' ? 'スキルの .runtime だけ' : 'プロジェクトとスキルの .runtime'}）`,
    ].join('\n'));
  }
  const module = await import(pathToFileURL(found.path).href);
  return module.chromium ?? module.default?.chromium;
}

async function runActions(page, actions = []) {
  for (const action of actions) {
    const [kind, value] = Object.entries(action)[0];
    if (kind === 'click') await page.locator(value).first().click();
    else if (kind === 'hover') await page.locator(value).first().hover();
    else if (kind === 'fill') await page.locator(value[0]).first().fill(value[1]);
    else if (kind === 'select') await page.locator(value[0]).first().selectOption(value[1]);
    else if (kind === 'press') await page.keyboard.press(value);
    else if (kind === 'waitFor') await page.locator(value).first().waitFor();
    else if (kind === 'wait') await page.waitForTimeout(value);
    else if (kind === 'scroll') await page.evaluate(y => window.scrollTo(0, y), value);
    else throw new Error(`知らない操作です: ${kind}`);
  }
}

async function capturePage({browser, config, env, origin, page: spec, viewportId, viewport, minHeight = 0}) {
  const checks = {console: [], requests: []};
  const context = await browser.newContext({
    viewport: {width: viewport.width, height: viewport.height},
    deviceScaleFactor: 1,
    colorScheme: config.colorScheme ?? 'light',
    locale: config.locale,
    timezoneId: config.timezoneId,
    reducedMotion: 'reduce',
    storageState: config.storageState,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(config.timeoutMs ?? 15000);
  page.on('console', message => {
    if (['error', 'warning'].includes(message.type())) {
      checks.console.push({env, page: spec.slug, level: message.type(), text: message.text().slice(0, 500)});
    }
  });
  page.on('pageerror', error => checks.console.push({env, page: spec.slug, level: 'error', text: error.message.slice(0, 500)}));
  page.on('requestfinished', async request => {
    const response = await request.response();
    checks.requests.push({env, page: spec.slug, method: request.method(), path: new URL(request.url()).pathname, status: response?.status() ?? 0, ok: response?.ok() ?? false});
  });
  page.on('requestfailed', request => {
    checks.requests.push({env, page: spec.slug, method: request.method(), path: new URL(request.url()).pathname, status: 0, ok: false, note: request.failure()?.errorText});
  });

  const url = new URL(spec.path, origin);
  if (url.origin !== new URL(origin).origin) throw new Error(`${spec.path} は ${origin} の外を指しています。`);
  await page.goto(url.href, {waitUntil: 'networkidle'});
  if (spec.waitFor) await page.locator(spec.waitFor).first().waitFor();
  await runActions(page, spec.actions);
  if (spec.hide?.length) {
    await page.addStyleTag({content: `${spec.hide.join(',')} { visibility: hidden !important; }`});
  }

  const fullPage = spec.fullPage ?? config.fullPage;
  let docHeight = fullPage ? await page.evaluate(() => document.documentElement.scrollHeight) : viewport.height;
  if (fullPage && minHeight > docHeight) {
    // base と head で高さをそろえるため、短いほうのページを下に伸ばす
    await page.addStyleTag({content: `html { min-height: ${minHeight}px !important; }`});
    docHeight = minHeight;
  }
  const height = Math.max(160, Math.min(docHeight, config.maxHeight));
  const clip = {x: 0, y: 0, width: viewport.width, height};
  const shoot = quality => page.screenshot({type: 'jpeg', quality, animations: 'disabled', fullPage, clip, mask: (spec.mask ?? []).map(s => page.locator(s))});

  let quality = config.quality;
  let image = await shoot(quality);
  while (image.length > PAGE_BUDGET_BYTES / 4 && quality > 40) {
    quality -= 15;
    image = await shoot(quality);
  }

  let callouts = [];
  if (env === 'head' && spec.callouts?.length) {
    const pct = (value, total) => Math.round(value / total * 1000) / 10;
    for (const callout of spec.callouts) {
      const element = page.locator(callout.selector).first();
      const box = (await element.count()) ? await element.boundingBox() : null;
      if (!box || box.y < 0 || box.y + box.height > height) continue;
      callouts.push({
        id: `${callout.id}-${viewportId}`.slice(0, 32),
        viewport: viewportId,
        x: pct(box.x + Math.min(box.width / 2, 16), viewport.width),
        y: pct(box.y + box.height / 2, height),
        box: {x: pct(box.x, viewport.width), y: pct(box.y, height), width: pct(box.width, viewport.width), height: pct(box.height, height)},
        title: callout.title,
        description: callout.description ?? callout.title,
        selector: callout.selector,
        severity: callout.severity ?? 'changed',
        ...(callout.file ? {file: callout.file} : {}),
      });
    }
  }

  await context.close();
  return {image, height, quality, callouts, checks};
}

export async function capture(config, outDir) {
  const chromium = await loadPlaywright();
  const servers = [];
  const origins = {};
  for (const env of ['base', 'head']) {
    if (config[env].dir) {
      const server = await serveStatic(config[env].dir);
      servers.push(server);
      origins[env] = server.url;
    } else {
      origins[env] = config[env].url;
    }
  }

  const checks = {console: [], requests: []};
  const manifest = {version: 1, created_at: new Date().toISOString(), pages: [], checks};
  const browser = await chromium.launch();
  try {
    for (const spec of config.pages) {
      const entry = {name: spec.name, slug: spec.slug, title: spec.title ?? spec.name, path: spec.path, viewports: {}, callouts: []};
      for (const [viewportId, viewport] of Object.entries(config.viewports)) {
        const shoot = (env, minHeight) => capturePage({browser, config, env, origin: origins[env], page: spec, viewportId, viewport, minHeight});
        const results = {base: await shoot('base'), head: await shoot('head')};
        // ページ全体を撮ったときは高さが違うことがある。短いほうを撮り直して重ね合わせをずらさない
        const tallest = Math.max(results.base.height, results.head.height);
        for (const env of ['base', 'head']) {
          if (results[env].height < tallest) results[env] = await shoot(env, tallest);
        }
        const shots = {};
        for (const env of ['base', 'head']) {
          const result = results[env];
          const file = join(spec.slug, `${env}-${viewportId}.jpg`);
          await mkdir(join(outDir, spec.slug), {recursive: true});
          await writeFile(join(outDir, file), result.image);
          shots[env] = {file, height: result.height, bytes: result.image.length, quality: result.quality};
          entry.callouts.push(...result.callouts);
          checks.console.push(...result.checks.console);
          checks.requests.push(...result.checks.requests);
        }
        entry.viewports[viewportId] = {
          width: viewport.width,
          height: Math.max(shots.base.height, shots.head.height),
          label: viewport.label ?? `${viewportId === 'desktop' ? 'Desktop' : 'Mobile'} · ${viewport.width}×${viewport.height}`,
          base: shots.base.file,
          head: shots.head.file,
        };
        console.log(`撮影: ${spec.name} / ${viewportId}（base ${kib(shots.base.bytes)}, head ${kib(shots.head.bytes)}）`);
      }
      manifest.pages.push(entry);
    }
  } finally {
    await browser.close();
    await Promise.all(servers.map(server => server.close()));
  }
  await writeFile(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`manifest: ${join(outDir, 'manifest.json')}`);
  return manifest;
}

function kib(bytes) {
  return `${Math.round(bytes / 1024)} KiB`;
}

if (isMain(import.meta.url)) {
  const {values} = parseArgs({
    options: {
      config: {type: 'string'},
      out: {type: 'string'},
      'base-url': {type: 'string'},
      'head-url': {type: 'string'},
      'base-dir': {type: 'string'},
      'head-dir': {type: 'string'},
    },
  });
  if (!values.config || !values.out) {
    throw new Error('使い方: node capture.mjs --config CONFIG.json --out DIR [--base-url URL] [--head-url URL]');
  }
  const raw = JSON.parse(await readFile(values.config, 'utf8'));
  // 設定ファイルに書いた相対パスは設定ファイルの場所を、コマンドの引数はカレントディレクトリを基準にする
  const configDir = resolve(values.config, '..');
  for (const env of ['base', 'head']) if (raw[env]?.dir) raw[env].dir = resolve(configDir, raw[env].dir);
  if (raw.storageState) raw.storageState = resolve(configDir, raw.storageState);
  const config = normalizeConfig(raw, {
    baseUrl: values['base-url'],
    headUrl: values['head-url'],
    baseDir: values['base-dir'] && resolve(values['base-dir']),
    headDir: values['head-dir'] && resolve(values['head-dir']),
  });
  await capture(config, resolve(values.out));
}
