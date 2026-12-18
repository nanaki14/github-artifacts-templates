#!/usr/bin/env node
// Assessment: 変更内容とレビューの見どころを短くまとめた Markdown の artifact。
// github/pr-artifacts-getting-started の recipes/assessment.mjs (MIT) をもとに、
// CI の状況と変更量の多いファイルの一覧を足している。
//
// 使い方:
//   node assessment.mjs --notes notes.md [--repo OWNER/REPO] [--pr N] [--out DIR] [--name NAME] [--publish]
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {parseArgs} from 'node:util';
import {gh, ghJson, loadPull, readPull, resolveTarget, saveArtifact, shortSha} from './lib/github.mjs';

const {values} = parseArgs({
  options: {
    notes: {type: 'string'},
    repo: {type: 'string'},
    pr: {type: 'string'},
    out: {type: 'string'},
    name: {type: 'string', default: 'Assessment'},
    publish: {type: 'boolean', default: false},
  },
});
if (!values.notes) {
  throw new Error('使い方: node assessment.mjs --notes NOTES.md [--repo OWNER/REPO] [--pr N] [--out DIR] [--publish]');
}

const notes = (await readFile(values.notes, 'utf8')).trim();
if (!notes) throw new Error('メモが空です。何が変わったか、どこを見てほしいかを書いてください。');

const target = resolveTarget({repo: values.repo, pr: values.pr});
let {pull, outDir} = loadPull(target, {out: values.out});
// mergeable は GitHub 側で計算が終わるまで null になるので少し待つ
for (let retry = 0; pull.state === 'open' && pull.mergeable === null && retry < 3; retry++) {
  await delay(1000);
  pull = readPull(target.endpoint);
}

const merge = pull.state !== 'open'
  ? (pull.merged ? 'マージ済み' : 'クローズ済み')
  : pull.mergeable === true
    ? 'コンフリクトなし'
    : pull.mergeable === false
      ? 'コンフリクトあり'
      : 'マージ可否はまだ計算中';

const body = `# PR Assessment

**ブランチの状態:** ${merge}${pull.draft ? '（ドラフト）' : ''}

- base \`${shortSha(pull.base.sha)}\` → head \`${shortSha(pull.head.sha)}\`
${[`- 変更 ${pull.changed_files} ファイル、+${pull.additions} / -${pull.deletions} 行`, checksLine()].filter(Boolean).join('\n')}
${hotspots()}
${notes}
`;

await saveArtifact({
  endpoint: target.endpoint,
  pull,
  output: join(outDir, 'assessment.md'),
  body,
  name: values.name,
  type: 'generic',
  publish: values.publish,
});

// CI の結果を1行にまとめる。gh が古い、または CI が無いときは何も出さない。
function checksLine() {
  try {
    const checks = JSON.parse(gh(['pr', 'checks', String(target.pr), '--repo', target.repo, '--json', 'bucket']));
    if (!checks.length) return '';
    const count = bucket => checks.filter(check => check.bucket === bucket).length;
    return `- CI: 成功 ${count('pass')} / 失敗 ${count('fail')} / 実行中 ${count('pending')} / スキップ ${count('skipping') + count('cancel')}（この内容を作った時点）`;
  } catch (error) {
    // gh pr checks は失敗したチェックがあると終了コード 1 を返すが、標準出力には JSON が出る
    if (error.stdout) {
      try {
        const checks = JSON.parse(error.stdout);
        const failed = checks.filter(check => check.bucket === 'fail').length;
        return `- CI: ${checks.length} 件中 ${failed} 件が失敗（この内容を作った時点）`;
      } catch {}
    }
    return '';
  }
}

// 変更量の多いファイルを上位5件まで出す
function hotspots() {
  try {
    const files = ghJson(['api', '--paginate', '--slurp', `${target.endpoint}/files`]).flat();
    const top = files
      .sort((a, b) => (b.additions + b.deletions) - (a.additions + a.deletions))
      .slice(0, 5);
    if (!top.length) return '';
    const rows = top.map(file => `| \`${file.filename}\` | ${file.status} | +${file.additions} / -${file.deletions} |`);
    return `\n## 変更量の多いファイル\n\n| ファイル | 種別 | 行数 |\n| --- | --- | --- |\n${rows.join('\n')}\n`;
  } catch {
    return '';
  }
}
