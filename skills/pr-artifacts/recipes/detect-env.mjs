#!/usr/bin/env node
// 対象プロジェクトを調べて、スクリーンショットの撮り方の候補を優先順に出す。
// ファイルを読むだけで、何もインストールせず、サーバーも起動しない。
//
// 使い方:
//   node detect-env.mjs [PROJECT_DIR] [--json]
import {execFileSync} from 'node:child_process';
import {existsSync, readdirSync, readFileSync, statSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {isMain} from './lib/main.mjs';

export const SKILL_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const RUNTIME_DIR = join(SKILL_DIR, '.runtime');

const FRAMEWORKS = [
  // [依存パッケージ名, 表示名, 開発サーバーの既定ポート]
  ['next', 'Next.js', 3000],
  ['nuxt', 'Nuxt', 3000],
  ['@remix-run/dev', 'Remix', 3000],
  ['@react-router/dev', 'React Router', 5173],
  ['@sveltejs/kit', 'SvelteKit', 5173],
  ['astro', 'Astro', 4321],
  ['gatsby', 'Gatsby', 8000],
  ['vite', 'Vite', 5173],
  ['react-scripts', 'Create React App', 3000],
  ['@angular/core', 'Angular', 4200],
  ['@11ty/eleventy', 'Eleventy', 8080],
];

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function has(dir, ...names) {
  return names.find(name => existsSync(join(dir, name))) ?? null;
}

function listDirs(dir) {
  try {
    return readdirSync(dir).filter(name => !name.startsWith('.') && statSync(join(dir, name)).isDirectory());
  } catch {
    return [];
  }
}

function commandExists(command, args = ['--version']) {
  try {
    execFileSync(command, args, {stdio: 'ignore', timeout: 5000});
    return true;
  } catch {
    return false;
  }
}

/** ルートと、モノレポでよくある apps/* packages/* の package.json を集める */
function collectPackages(root) {
  const dirs = [root];
  for (const group of ['apps', 'packages', 'sites', 'web']) {
    for (const name of listDirs(join(root, group))) dirs.push(join(root, group, name));
  }
  return dirs
    .map(dir => ({dir, pkg: readJson(join(dir, 'package.json'))}))
    .filter(entry => entry.pkg);
}

function depsOf(pkg) {
  return {...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies};
}

export function packageManager(root) {
  if (has(root, 'pnpm-lock.yaml')) return 'pnpm';
  if (has(root, 'yarn.lock')) return 'yarn';
  if (has(root, 'bun.lockb', 'bun.lock')) return 'bun';
  if (has(root, 'package-lock.json')) return 'npm';
  return has(root, 'package.json') ? 'npm' : null;
}

/**
 * Playwright をどこから読み込めるか。既定ではプロジェクト → スキルの .runtime の順に探す。
 * source に 'runtime' を渡すか、環境変数 PR_ARTIFACTS_PLAYWRIGHT=runtime を設定すると、
 * スキルの .runtime だけを使う（CI などで PR のコードの node_modules を読み込まないため）。
 */
export function locatePlaywright(root, source = process.env.PR_ARTIFACTS_PLAYWRIGHT ?? 'auto') {
  const bases = {auto: [root, RUNTIME_DIR], runtime: [RUNTIME_DIR], project: [root]}[source];
  if (!bases) throw new Error(`PR_ARTIFACTS_PLAYWRIGHT は auto / runtime / project のどれかです: ${source}`);
  for (const base of bases) {
    for (const name of ['playwright', '@playwright/test']) {
      try {
        const path = createRequire(join(base, 'package.json')).resolve(name);
        return {name, path, from: base === RUNTIME_DIR ? 'skill-runtime' : 'project'};
      } catch {}
    }
  }
  return null;
}

export function detect(root) {
  root = resolve(root);
  const packages = collectPackages(root);
  const signals = {
    packageManager: packageManager(root),
    frameworks: [],
    playwright: locatePlaywright(root),
    playwrightConfig: has(root, 'playwright.config.ts', 'playwright.config.js', 'playwright.config.mjs'),
    cypress: null,
    storybook: null,
    staticHtml: has(root, 'index.html', 'public/index.html', 'docs/index.html', 'site/index.html')
      ?? listDirs(root).filter(name => name !== 'node_modules').map(name => `${name}/index.html`).find(path => existsSync(join(root, path)))
      ?? null,
    previewDeploy: null,
    native: [],
    compose: has(root, 'compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'),
    tools: {
      xcrun: process.platform === 'darwin' && commandExists('xcrun', ['simctl', 'help']),
      adb: commandExists('adb', ['version']),
    },
  };

  for (const {dir, pkg} of packages) {
    const deps = depsOf(pkg);
    const rel = relative(root, dir) || '.';
    for (const [dep, label, port] of FRAMEWORKS) {
      if (deps[dep] && !signals.frameworks.some(f => f.dir === rel && f.label === label)) {
        signals.frameworks.push({dir: rel, label, port, devScript: pickScript(pkg, ['dev', 'start', 'serve'])});
        break; // 1パッケージにつき最も具体的なものを1つだけ
      }
    }
    if (!signals.cypress && (deps.cypress || has(dir, 'cypress.config.ts', 'cypress.config.js'))) signals.cypress = rel;
    if (!signals.storybook && (has(dir, '.storybook') || Object.keys(deps).some(d => d.startsWith('@storybook/') || d === 'storybook'))) {
      signals.storybook = {dir: rel, script: pickScript(pkg, ['storybook']), buildScript: pickScript(pkg, ['build-storybook', 'storybook:build'])};
    }
    if (deps.expo) signals.native.push({kind: 'expo', dir: rel});
    else if (deps['react-native']) signals.native.push({kind: 'react-native', dir: rel});
  }

  const deploy = [
    ['vercel.json', 'Vercel'], ['.vercel', 'Vercel'], ['netlify.toml', 'Netlify'],
    ['wrangler.toml', 'Cloudflare'], ['wrangler.jsonc', 'Cloudflare'], ['wrangler.json', 'Cloudflare'],
    ['firebase.json', 'Firebase Hosting'], ['amplify.yml', 'AWS Amplify'],
  ].find(([file]) => existsSync(join(root, file)));
  if (deploy) signals.previewDeploy = {file: deploy[0], provider: deploy[1]};

  if (has(root, 'pubspec.yaml')) signals.native.push({kind: 'flutter', dir: '.'});
  if (readdirSafe(root).some(name => name.endsWith('.xcodeproj') || name.endsWith('.xcworkspace')) || has(root, 'ios')) {
    signals.native.push({kind: 'ios', dir: '.'});
  }
  if (has(root, 'android', 'app/build.gradle', 'app/build.gradle.kts')) signals.native.push({kind: 'android', dir: '.'});

  return {root, signals, strategies: rank(signals)};
}

function readdirSafe(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function pickScript(pkg, names) {
  return names.find(name => pkg.scripts?.[name]) ?? null;
}

/** 検出結果から撮影方法の候補を作り、向いている順に並べる。 */
export function rank(signals) {
  const out = [];
  const pm = signals.packageManager ?? 'npm';
  const run = script => (pm === 'npm' ? `npm run ${script}` : `${pm} ${script}`);
  const pw = signals.playwright
    ? `Playwright はプロジェクト内にあります（${signals.playwright.from === 'project' ? 'プロジェクトの依存' : 'スキルの .runtime'}）。`
    : 'Playwright が見つかりません。プロジェクトに入れたくない場合は、スキルの .runtime に入れられます（README の「Playwright の用意」を参照）。';

  if (signals.storybook) {
    out.push({
      id: 'storybook',
      score: 80,
      title: 'Storybook のストーリーを撮る',
      why: `Storybook があります（${signals.storybook.dir}）。データやログインに左右されず、コンポーネント単位で前後を比べられます。`,
      how: [
        `base と head のそれぞれで ${signals.storybook.buildScript ? run(signals.storybook.buildScript) : 'storybook build'} を実行し、静的ビルドを作る`,
        'capture 設定の base.dir と head.dir に各ビルドのディレクトリを指定する',
        'pages[].path に /iframe.html?id=<story-id>&viewMode=story を並べる',
      ],
      note: pw,
    });
  }

  for (const framework of signals.frameworks) {
    out.push({
      id: 'dev-server',
      score: signals.playwright ? 75 : 65,
      title: `${framework.label} の開発サーバーを2つ立てて撮る`,
      why: `${framework.label} を使っています（${framework.dir}）。実際の画面を、同じデータ・同じ画面サイズで比べられます。`,
      how: [
        'git worktree add <一時ディレクトリ> <base の SHA> で base を別ディレクトリに取り出し、依存をインストールする',
        `base 側と head 側で ${framework.devScript ? run(framework.devScript) : '開発サーバー'} を別ポートで起動する（例: ${framework.port} と ${framework.port + 1}）`,
        'capture 設定の base.url と head.url に各ポートの URL を指定して capture.mjs を実行する',
        '外部 API や日時に依存する画面は、モックや固定データで base と head を揃える',
      ],
      note: pw,
    });
  }

  if (signals.previewDeploy) {
    out.push({
      id: 'preview-deploy',
      score: 70,
      title: `${signals.previewDeploy.provider} のプレビュー URL を撮る`,
      why: `${signals.previewDeploy.file} があります。PR ごとのプレビューがあれば、手元でサーバーを立てずに済みます。`,
      how: [
        'head.url に PR のプレビュー URL、base.url に本番かベースブランチのプレビュー URL を指定する',
        'プレビューに認証がかかっている場合は、storageState などでログイン状態を渡すか、別の方法にする',
      ],
      note: pw,
    });
  }

  if (signals.staticHtml && !signals.frameworks.length) {
    out.push({
      id: 'static-site',
      score: 85,
      title: '静的ファイルをそのまま撮る',
      why: `${signals.staticHtml} があり、ビルドなしで配信できそうです。`,
      how: [
        'git worktree add で base を別ディレクトリに取り出す',
        'capture 設定の base.dir と head.dir に各ディレクトリを指定する（capture.mjs が内蔵サーバーで配信する）',
      ],
      note: pw,
    });
  }

  if (signals.playwrightConfig || signals.cypress) {
    out.push({
      id: 'existing-e2e',
      score: 60,
      title: '既存の E2E テストに撮影を足す',
      why: `${signals.playwrightConfig ?? 'Cypress'} があります。ログインや画面遷移の手順を再利用できます。`,
      how: [
        'E2E のテストの中で page.screenshot() を撮り、<出力先>/<ページ名>/{base,head}-{desktop,mobile}.png に保存する',
        'base と head でそれぞれ実行し、visual-diff.mjs --from-dir で HTML にまとめる',
      ],
      note: '既存のテストの仕組みに乗るので、認証や事前データが複雑なプロジェクトに向いています。',
    });
  }

  for (const native of signals.native) {
    const steps = {
      ios: ['シミュレーターでアプリを起動する', 'xcrun simctl io booted screenshot <ファイル>.png で撮る'],
      android: ['エミュレーターか実機でアプリを起動する', 'adb exec-out screencap -p > <ファイル>.png で撮る'],
      flutter: ['flutter test の golden テスト、または integration_test の takeScreenshot で撮る'],
      expo: ['Expo Web が使えれば dev-server と同じ方法で撮る', '使えなければ iOS / Android の方法で撮る'],
      'react-native': ['iOS / Android の方法で撮る'],
    }[native.kind];
    const ok = (native.kind === 'ios' && signals.tools.xcrun) || (native.kind === 'android' && signals.tools.adb);
    out.push({
      id: `native-${native.kind}`,
      score: ok ? 55 : 40,
      title: `ネイティブアプリ（${native.kind}）の画面を撮る`,
      why: `${native.kind} のプロジェクトです。ブラウザでは撮れない画面です。`,
      how: [
        ...steps,
        '撮った画像を <出力先>/<画面名>/{base,head}-mobile.png に置き、visual-diff.mjs --from-dir で HTML にまとめる',
      ],
      note: ok ? '撮影に使うコマンドが手元にあります。' : '撮影に使うコマンドが見つかりません。手元で用意するか、手動で撮ってください。',
    });
  }

  out.push({
    id: 'manual',
    score: 10,
    title: '手動か、エージェントのブラウザー操作で撮る',
    why: '自動化の準備が大きい、または一度きりの確認なら、手で撮った画像でも同じ HTML を作れます。',
    how: [
      'ブラウザー操作ツール（Claude in Chrome など）か手動で、base と head の画面を同じ画面サイズで撮る',
      '<出力先>/<ページ名>/{base,head}-{desktop,mobile}.png に置き、visual-diff.mjs --from-dir で HTML にまとめる',
      '画像を並べるだけでよければ、Markdown に書いて publish.mjs --attach で公開してもよい',
    ],
    note: '撮影条件（画面サイズ・データ・ログイン状態）を base と head で揃えることだけ気をつけてください。',
  });

  return out.sort((a, b) => b.score - a.score);
}

function printHuman(result) {
  const {signals, strategies} = result;
  console.log(`# 撮影方法の候補: ${result.root}\n`);
  console.log('## 見つかったもの');
  console.log(`- パッケージマネージャー: ${signals.packageManager ?? 'なし'}`);
  console.log(`- フレームワーク: ${signals.frameworks.map(f => `${f.label} (${f.dir})`).join(', ') || 'なし'}`);
  console.log(`- Playwright: ${signals.playwright ? `${signals.playwright.name}（${signals.playwright.from}）` : 'なし'}`);
  console.log(`- Storybook: ${signals.storybook ? signals.storybook.dir : 'なし'}`);
  console.log(`- プレビューデプロイ: ${signals.previewDeploy ? signals.previewDeploy.provider : 'なし'}`);
  console.log(`- ネイティブ: ${signals.native.map(n => n.kind).join(', ') || 'なし'}`);
  console.log('');
  strategies.forEach((strategy, index) => {
    console.log(`## ${index + 1}. ${strategy.title}`);
    console.log(strategy.why);
    for (const step of strategy.how) console.log(`- ${step}`);
    if (strategy.note) console.log(`\n> ${strategy.note}`);
    console.log('');
  });
}

if (isMain(import.meta.url)) {
  const {values, positionals} = parseArgs({allowPositionals: true, options: {json: {type: 'boolean', default: false}}});
  const result = detect(positionals[0] ?? process.cwd());
  if (values.json) console.log(JSON.stringify(result, null, 2));
  else printHuman(result);
}
