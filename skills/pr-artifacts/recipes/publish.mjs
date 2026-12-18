#!/usr/bin/env node
// 手で書いた、またはエージェントが書いた Markdown / HTML を artifact として公開する。
// Code Tour や検証レポートのように、決まったレシピがないものに使う。
//
// 使い方:
//   node publish.mjs FILE --name NAME [--repo OWNER/REPO] [--pr N] [--attach IMAGE ...] [--publish]
//
// - .html / .htm は embedded_html、それ以外は generic（Markdown）として公開する
// - --attach を付けると、画像や動画を添付するために gh pr-artifact 拡張を使う
// - --publish を付けないと、何が公開されるかを表示するだけで何も送らない
import {readFile} from 'node:fs/promises';
import {basename, extname, resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {loadPull, publishWithAttachments, resolveTarget, saveArtifact, shortSha} from './lib/github.mjs';

const {values, positionals} = parseArgs({
  allowPositionals: true,
  options: {
    name: {type: 'string'},
    repo: {type: 'string'},
    pr: {type: 'string'},
    attach: {type: 'string', multiple: true, default: []},
    publish: {type: 'boolean', default: false},
  },
});
if (positionals.length !== 1) {
  throw new Error('使い方: node publish.mjs FILE --name NAME [--repo OWNER/REPO] [--pr N] [--attach FILE ...] [--publish]');
}

const file = resolve(positionals[0]);
const isHtml = ['.html', '.htm'].includes(extname(file).toLowerCase());
const name = values.name ?? basename(file, extname(file));
const body = await readFile(file, 'utf8');
if (!body.trim()) throw new Error(`${file} が空です。`);
if (isHtml && /<script[\s>]/i.test(body)) {
  console.warn('警告: <script> を含んでいます。GitHub のサンプルは <script> を使わず、CSS とインライン属性だけで動かしています。表示を確かめてください。');
}
if (isHtml && values.attach.length) throw new Error('--attach は Markdown のときだけ使えます。HTML は画像を data URI で埋め込んでください。');

const target = resolveTarget({repo: values.repo, pr: values.pr});
const {pull} = loadPull(target);

console.log(`対象: ${pull.html_url}（head ${shortSha(pull.head.sha)}）`);
console.log(`名前: ${name} / 種類: ${isHtml ? 'embedded_html' : 'generic'} / ${Buffer.byteLength(body)} バイト`);
if (values.attach.length) console.log(`添付: ${values.attach.join(', ')}`);

if (!values.publish) {
  console.log('--publish を付けていないので、公開はしていません。');
} else if (values.attach.length) {
  publishWithAttachments({endpoint: target.endpoint, pull, bodyFile: file, name, attachments: values.attach});
} else {
  await saveArtifact({endpoint: target.endpoint, pull, output: file, body, name, type: isHtml ? 'embedded_html' : 'generic', publish: true});
}
