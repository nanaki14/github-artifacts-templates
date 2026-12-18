---
name: pr-artifacts
description: GitHub の Pull Request artifacts（PR の Artifacts タブ）に、レビュー用の資料を作って載せるスキル。PR の要点をまとめた Assessment、変更前後の画面を比べる Visual Diff、エージェントが書く Code Tour や検証レポートなどを、ローカルで生成し、確認してから公開する。スクリーンショットは対象プロジェクトの構成（Storybook、開発サーバー、プレビューデプロイ、静的サイト、ネイティブアプリなど）を調べて撮り方を提案する。「PR に artifact を付けて」「Visual Diff を作って」「スクショの比較を PR に載せて」「レビュー用の資料を PR に添付して」などの依頼で使う。
---

# PR Artifacts

PR の Artifacts タブに、レビューを助ける Markdown / HTML の資料を載せる。
資料は必ずローカルに生成して中身を確かめてから公開する。公開は PR を読める全員に見える外向きの操作なので、ユーザーが公開まで頼んでいない限り、公開の前に確認を取る。

## 前提

- このファイルがあるディレクトリを `SKILL_DIR` と呼ぶ。スクリプトは `$SKILL_DIR/recipes/` にある。
- スクリプトは**対象プロジェクトのディレクトリで**実行する（PR の判定や git の操作がカレントディレクトリに対して行われるため）。
- 必要なもの: Node.js 22 以上、ログイン済みの `gh`。Visual Diff の自動撮影には Playwright。
- 生成物の既定の出力先は OS の一時ディレクトリ（`$TMPDIR/pr-artifacts/<owner>__<repo>-pr<N>/`）。プロジェクトの中には書かない。

## 手順

### 1. 対象の PR を確かめる

```sh
gh pr view --json number,url,title,baseRefName,headRefOid,isDraft
gh api repos/OWNER/REPO/pulls/N/artifacts --jq length   # artifacts が使えるか
```

- カレントブランチに PR がなければ、ユーザーに PR 番号を聞く。
- artifacts の API がエラーを返すときは、PR artifacts がまだ使えない可能性が高い。プロフィール画像 → Feature preview → Pull Request Artifacts → Enable で有効にできることを伝える。ローカルでの生成はそのまま進めてよい。

### 2. 作る artifact を決める

`gh pr diff --name-only` などで変更内容を見て、`references/artifact-catalog.md` から合うものを選ぶ。目安は次のとおり。

- **Assessment**: どの PR にも合う。迷ったらこれだけ作る。
- **Visual Diff**: 画面（HTML / CSS / コンポーネント / スタイル）が変わる PR。
- **検証レポート**: 手で動かしたり計測したりして確かめた結果があり、差分や画面の比較だけでは確かめ方が伝わらない PR（バグ修正、環境によって見え方が変わる修正など）。
- **Code Tour**: 複数のファイルにまたがる変更や、初めて見る人が多い領域の変更。
- **その他**（手動の確認リスト、依存の変更、設計図など、カタログの「案」も含む）: カタログの「向いている PR」に当てはまるとき。

Assessment と Visual Diff だけでは伝わらないことがあれば、ほかの種類も必要に応じて作る。差分を言い換えるだけになるもの（1行の変更の Code Tour など）は作らない。
ユーザーが種類を指定していなければ、作るものと理由を短く示してから進める。

### 3. Assessment を作る

1. 差分を読み、出力先に `notes.md` を書く（雛形は `$SKILL_DIR/templates/notes.example.md`）。見出しは `## 何が変わったか` と `## レビューで見てほしいところ`。見てほしいところは、確かめ方が分かる具体的な項目にする（例: 「Engineering と High を選ぶと2件だけ残る」）。ブランチの状態や行数はスクリプトが入れるので書かない。
2. 生成する。

```sh
node "$SKILL_DIR/recipes/assessment.mjs" --notes "$OUT/notes.md" --out "$OUT"
```

### 4. Visual Diff を作る

1. 撮り方の候補を出す。

```sh
node "$SKILL_DIR/recipes/detect-env.mjs"          # 人が読む形式
node "$SKILL_DIR/recipes/detect-env.mjs" --json   # 判断に使うとき
```

2. 上位の候補を1〜3個、理由と準備の重さを添えてユーザーに提案し、選んでもらう。詳しい手順と注意点は `references/screenshot-strategies.md` にある。プロジェクトにすでに撮影の仕組み（Playwright の E2E、Storybook、プレビュー URL など）があれば、それに乗る案を優先する。
3. base 側を用意する。base は PR の base の SHA を `git worktree add` で一時ディレクトリに取り出す。作業中のディレクトリは切り替えない。
4. 撮影の設定を出力先に書く。雛形は `$SKILL_DIR/templates/capture.config.example.json`。ページは PR で変わった画面に絞る。変わった要素に `callouts` を付けると、画像の上にピンが立つ。
5. 撮影して HTML にする。

```sh
node "$SKILL_DIR/recipes/capture.mjs" --config "$OUT/capture.json" --out "$OUT/shots"
node "$SKILL_DIR/recipes/visual-diff.mjs" --manifest "$OUT/shots/manifest.json" --out "$OUT"
```

手で撮った画像やネイティブアプリの画像は、`<フォルダー>/<ページ名>/{base,head}-{desktop,mobile}.png` に置いて `--from-dir` で読む。

```sh
node "$SKILL_DIR/recipes/visual-diff.mjs" --from-dir "$OUT/shots" --out "$OUT"
```

6. 自分で起動したサーバーは止め、作った worktree は `git worktree remove` で消す。

Playwright がないときは、プロジェクトに入れるか、スキルの `.runtime` に入れるかをユーザーに選んでもらう（`references/screenshot-strategies.md` の「Playwright の用意」）。勝手にプロジェクトの依存を増やさない。

### 5. エージェントが書く artifact

Code Tour や検証レポートのように決まったレシピがないものは、`references/artifact-catalog.md` の構成に沿って自分で書き、`publish.mjs` で公開する。カタログの「案」にあるものも、「中身と作り方の案」の列に沿って Markdown か HTML で書けばよい。検証レポートの雛形は `$SKILL_DIR/templates/verification.example.md`。

- HTML は1ファイルで完結させる。画像は data URI で埋め込み、外部の CSS や JS を読み込まない。
- `<script>` は使わない。切り替えは `<input type="radio">` と CSS の `:checked`、細かい操作はインライン属性（`oninput` など）で書く。GitHub のサンプルもこの書き方をしている。
- Markdown に画像を付けるときは `--attach`（`gh pr-artifact` 拡張が必要）。本文では `--attach` に渡すのと同じ相対パスで `![修正後](./shots/a.png)` のように参照する。公開時にアップロード先の URL へ書き換わる。
- 相対パスをそろえるため、画像を添付するときは出力先のディレクトリで `publish.mjs` を実行し、`--repo` と `--pr` で PR を指定する。

```sh
node "$SKILL_DIR/recipes/publish.mjs" "$OUT/code-tour.html" --name "Code Tour"
cd "$OUT" && node "$SKILL_DIR/recipes/publish.mjs" verification.md --name "Verification" \
  --repo OWNER/REPO --pr N --attach ./shots/before.png --attach ./shots/after.png
```

公開したら `gh pr-artifact view <PR> <artifact の番号>` で、画像の参照が `https://github.com/user-attachments/...` に置き換わったことを確かめる。

### 6. 確かめてから公開する

1. 生成したファイルのパスをユーザーに伝える。HTML はブラウザーで直接開ける。
2. 中身に秘密の情報（トークン、個人情報、社外秘のデータ、ログイン後の画面に映った他人の情報）がないか確かめる。公開リポジトリの PR なら誰でも読める。
3. 公開してよいと確認できたら、同じコマンドに `--publish` を付けて実行する。同じ名前の artifact は新しい版で上書きされる。
4. 公開したら `<PR の URL>/artifacts` を伝える。

## 気をつけること

- 生成中に PR の head や base が動いたら、スクリプトは公開を止める。そのときは作り直す。
- artifact の種類は `generic`（Markdown）と `embedded_html`（HTML）だけ。同じ名前で種類は変えられない。
- Visual Diff の画像は1ページあたり合計 4 MiB まで（描画側の上限）。capture.mjs は JPEG の画質を下げて収める。
- ログイン状態を渡す `storageState` のファイルには認証情報が入っている。出力先に置かず、コミットもしない。
- 撮影の設定をプロジェクトに残して使い回したいときは、ユーザーに確認してから `.github/pr-artifacts/capture.json` などに置く。
