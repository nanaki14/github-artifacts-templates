// PR の特定、PR 情報の取得、artifact の保存と公開をまとめた共通モジュール。
// github/pr-artifacts-getting-started の recipes/github.mjs (MIT) をもとに、
// 対象 PR の自動判定・出力先の既定値・gh pr-artifact への委譲を足している。
import {execFileSync} from 'node:child_process';
import {mkdir, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';

const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
const NUMBER_RE = /^[1-9]\d*$/;

export function gh(args, options = {}) {
  return execFileSync('gh', args, {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options});
}

export function ghJson(args, options) {
  return JSON.parse(gh(args, options));
}

/**
 * 対象 PR を決める。
 * - OWNER/REPO と PR 番号を渡せばそれを使う
 * - PR 番号だけなら、カレントディレクトリのリポジトリを使う
 * - 何も渡さなければ、カレントブランチに紐づく PR を `gh pr view` で探す
 */
export function resolveTarget({repo, pr} = {}) {
  if (repo && !REPO_RE.test(repo)) throw new Error(`リポジトリは OWNER/REPO 形式で指定してください: ${repo}`);
  if (pr !== undefined && !NUMBER_RE.test(String(pr))) throw new Error(`PR 番号が不正です: ${pr}`);

  if (!pr) {
    let view;
    try {
      view = ghJson(['pr', 'view', '--json', 'number,url', ...(repo ? ['--repo', repo] : [])]);
    } catch {
      throw new Error('カレントブランチに PR が見つかりません。--pr <番号> を指定してください。');
    }
    pr = String(view.number);
    repo ??= new URL(view.url).pathname.split('/').slice(1, 3).join('/');
  }
  repo ??= ghJson(['repo', 'view', '--json', 'nameWithOwner']).nameWithOwner;

  return {repo, pr: Number(pr), endpoint: `repos/${repo}/pulls/${pr}`};
}

export function readPull(endpoint) {
  return ghJson(['api', endpoint]);
}

/** PR を取得し、出力先ディレクトリの既定値もあわせて返す。 */
export function loadPull(target, {out} = {}) {
  const pull = readPull(target.endpoint);
  const outDir = out ?? defaultOutDir(target);
  return {pull, outDir};
}

/** 出力はプロジェクトを汚さないよう OS の一時ディレクトリに置く。 */
export function defaultOutDir({repo, pr}) {
  return join(tmpdir(), 'pr-artifacts', `${repo.replace('/', '__')}-pr${pr}`);
}

/** PR artifacts が使えるかを一覧 API で確かめる。使えなければ理由を返す。 */
export function checkAvailability(endpoint) {
  try {
    gh(['api', `${endpoint}/artifacts`, '--jq', 'length']);
    return {available: true};
  } catch (error) {
    const stderr = String(error.stderr ?? error.message);
    return {available: false, reason: stderr.trim().split('\n').at(-1)};
  }
}

function assertUnchanged(endpoint, pull) {
  const current = readPull(endpoint);
  if (current.state !== 'open' || current.head.sha !== pull.head.sha || current.base.sha !== pull.base.sha) {
    throw new Error('生成中に PR が閉じられたか、base/head が変わりました。作り直してから公開してください。');
  }
}

/**
 * artifact をローカルに書き出し、publish が真なら PR に公開する。
 * type は generic (Markdown) か embedded_html (HTML)。
 * 公開は REST API の PUT で行い、同じ名前の artifact は上書きされる。
 */
export async function saveArtifact({endpoint, pull, output, body, name, type, publish}) {
  await mkdir(dirname(output), {recursive: true});
  await writeFile(output, body);
  console.log(`書き出し: ${output}（${pull.html_url} の ${pull.head.sha.slice(0, 7)} 時点）`);
  if (!publish) return {published: false, output};

  assertUnchanged(endpoint, pull);
  gh(
    [
      'api', '--method', 'PUT', `${endpoint}/artifacts/${encodeURIComponent(name)}`,
      '-f', `type=${type}`, '-f', `commit_oid=${pull.head.sha}`, '-F', `body=@${output}`,
    ],
    {stdio: ['ignore', 'ignore', 'inherit']},
  );
  console.log(`公開しました: ${name} → ${pull.html_url}/artifacts`);
  return {published: true, output};
}

/**
 * 画像や動画を添付する Markdown は REST の PUT だけでは送れないため、
 * GitHub 公式の gh 拡張 (github/gh-pr-artifact) の --attach に任せる。
 */
export function publishWithAttachments({endpoint, pull, bodyFile, name, attachments}) {
  try {
    gh(['pr-artifact', '--help']);
  } catch {
    throw new Error('添付付きの公開には gh 拡張が必要です: gh extension install github/gh-pr-artifact');
  }
  assertUnchanged(endpoint, pull);
  const args = ['pr-artifact', 'publish', pull.html_url, '--name', name, '--body-file', bodyFile, '--commit', pull.head.sha];
  for (const file of attachments) args.push('--attach', file);
  execFileSync('gh', args, {stdio: 'inherit'});
  console.log(`公開しました: ${name} → ${pull.html_url}/artifacts`);
}

export function shortSha(sha) {
  return typeof sha === 'string' ? sha.slice(0, 7) : 'unknown';
}
