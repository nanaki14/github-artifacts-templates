# デモ: 会議室の空き状況

PR artifacts のサンプルを作るための、架空のデータを表示するだけの静的なページです。ビルドもサーバーも要らず、`index.html` をブラウザーで開けば動きます。

## サンプルの PR

このページを変更する PR を開き、その Artifacts タブに、このリポジトリのレシピとスキルで作った artifact を載せています。どちらの PR もマージしません。

| PR | 内容 | 載せている artifact |
| --- | --- | --- |
| [#2](../../../pull/2) | 検索と絞り込みを足し、スマートフォンではカード表示にする | Assessment、Visual Diff、Code Tour、Verification、PR Collisions |
| [#3](../../../pull/3)（ドラフト） | 階で並べ替え、部屋を1つ足す | なし |

サンプル PR には、artifact が問題を見つける様子を見せるため、**わざと不具合を1つ入れています**（リセットしても「空いている部屋だけ」の選択が残る）。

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
