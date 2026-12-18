# デモ: 会議室の空き状況

PR artifacts のサンプルを作るための、架空のデータを表示するだけの静的なページです。ビルドもサーバーも要らず、`index.html` をブラウザーで開けば動きます。

## サンプルの PR

このページを変更する PR を開き、その Artifacts タブに、このリポジトリのレシピとスキルで作った artifact を載せました。どちらの PR もマージ済みです。

| PR | 内容 | 載せている artifact |
| --- | --- | --- |
| [#2](../../../pull/2) | 検索と絞り込みを足し、スマートフォンではカード表示にする | Assessment、Visual Diff、Code Tour、Verification、PR Collisions |
| [#3](../../../pull/3) | 階と定員で並べ替え、部屋を1つ足す | なし |

#2 の artifact は、修正前のコミット `4e1840e` に紐づいています。artifact が問題を見つける様子を見せるため、このコミットには**わざと不具合を1つ入れていました**（リセットしても「空いている部屋だけ」の選択が残る）。Verification と Code Tour はこの不具合を指摘し、PR Collisions は #2 と #3 のコンフリクトを指摘しています。どちらもマージ前に直しました。

PR の今の head ではなく古いコミットに紐づいているため、`gh pr-artifact list` で見るときは `--commit all` を付けてください。

## 撮影の設定

Visual Diff は [`capture.json`](capture.json) で撮っています。base と head の `demo/` を、capture.mjs の内蔵サーバーで配信して撮ります。

```sh
KIT=skills/pr-artifacts
BASE_SHA=$(gh pr view <PR 番号> --json baseRefOid --jq .baseRefOid)
git worktree add --detach /tmp/demo-base "$BASE_SHA"
node $KIT/recipes/capture.mjs --config demo/capture.json --out /tmp/shots --base-dir /tmp/demo-base/demo --head-dir demo
node $KIT/recipes/visual-diff.mjs --manifest /tmp/shots/manifest.json --pr <PR 番号>
git worktree remove /tmp/demo-base
```
