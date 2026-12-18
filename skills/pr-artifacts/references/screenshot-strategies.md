# スクリーンショットの撮り方

Visual Diff に使う画像を、プロジェクトの構成に合わせてどう撮るかをまとめる。
`recipes/detect-env.mjs` はこの文書の判断をコードにしたもので、候補を向いている順に出す。最終的にはユーザーに選んでもらう。

## どの方法でも守ること

- **base と head で条件を揃える。** 画面サイズ、表示するデータ、ログイン状態、言語、タイムゾーン、ダークモードを同じにする。揃わないと、変更と関係ない差分ばかりになる。
- **base は worktree で取り出す。** 作業中のディレクトリでブランチを切り替えると、ユーザーの作業を壊すおそれがある。

  ```sh
  BASE_SHA=$(gh pr view --json baseRefOid --jq .baseRefOid)
  git worktree add --detach "$TMPDIR/pr-artifacts-base" "$BASE_SHA"
  # 終わったら
  git worktree remove "$TMPDIR/pr-artifacts-base"
  ```

- **動くものは止める。** 時計、アニメーション、ランダムな表示、広告は `hide`（見えなくする）か `mask`（塗りつぶす）で消す。capture.mjs は `reducedMotion: reduce` と `animations: disabled` を指定している。
- **個人の情報を写さない。** 実データではなくテスト用のデータで撮る。避けられない場合は `mask` で塗る。
- **画像は小さく。** 1ページあたり埋め込み合計 4 MiB が上限。JPEG にして、必要な範囲だけ撮る。

## 方法ごとの手順

### 静的サイト（ビルドなしで配信できる HTML）

向いているもの: ランディングページ、ドキュメント、ビルド済みの成果物があるもの。

```sh
node "$SKILL_DIR/recipes/capture.mjs" --config capture.json --out "$OUT/shots" \
  --base-dir "$TMPDIR/pr-artifacts-base/site" --head-dir ./site
```

`dir` を指定すると capture.mjs が内蔵の静的サーバーで配信するので、別にサーバーを立てなくてよい。ビルドが必要なら、base と head のそれぞれでビルドしてから出力先のディレクトリを渡す。

### 開発サーバー（Next.js、Vite、Astro、Nuxt、SvelteKit など）

向いているもの: 実際の画面をそのまま比べたいとき。

1. base の worktree で依存をインストールする（`pnpm install --frozen-lockfile` など）。
2. base と head で開発サーバーを別ポートで起動する。バックグラウンドで起動し、起動を待ってから撮る。

   ```sh
   (cd "$TMPDIR/pr-artifacts-base" && PORT=3001 pnpm dev) &
   PORT=3000 pnpm dev &
   ```

3. `--base-url http://localhost:3001 --head-url http://localhost:3000` で撮る。
4. 撮り終えたら、自分で起動したサーバーを止める。

注意:
- `.env` などのローカル設定は worktree にコピーされない。必要ならユーザーに確認してからコピーする。
- 外部 API に依存する画面は、モックか固定データに切り替えないと base と head でデータが変わる。
- 本番ビルドで差が出る変更（CSS の最適化など）は、`build` と `preview` で撮るほうが正確。

### プレビューデプロイ（Vercel、Netlify、Cloudflare Pages など）

向いているもの: PR ごとにプレビュー URL が自動で作られるプロジェクト。手元でサーバーを立てずに済む。

- head は PR のプレビュー URL、base は本番かベースブランチのプレビュー URL。
- プレビュー URL は PR のコメントやチェックの詳細に出ていることが多い（`gh pr view --comments`、`gh pr checks`）。
- 認証がかかったプレビューは、`storageState` でログイン状態を渡す。そのファイルは認証情報なので、出力先に置かず、コミットもしない。

### Storybook

向いているもの: コンポーネントの見た目の変更。データやログインに左右されない。

1. base と head でそれぞれ `build-storybook` する。
2. `base.dir` と `head.dir` に各ビルドのディレクトリを指定する。
3. `pages[].path` にストーリーの iframe の URL を並べる。

   ```json
   { "name": "button-primary", "path": "/iframe.html?id=button--primary&viewMode=story", "waitFor": "#storybook-root > *" }
   ```

ストーリーの ID はビルドの `index.json`（古い版は `stories.json`）で確かめられる。

### 既存の E2E テスト（Playwright Test、Cypress）

向いているもの: ログインや事前データの準備が複雑で、テストにその手順がすでにあるプロジェクト。

- テストの中で `page.screenshot()` を撮り、`<出力先>/<ページ名>/{base,head}-{desktop,mobile}.png` に保存する。
- base の worktree と head でそれぞれ実行し、`visual-diff.mjs --from-dir` でまとめる。
- プロジェクトのテストのコードを変える提案になるので、ユーザーに確認してから進める。

### ネイティブアプリ（iOS、Android、Flutter、React Native）

ブラウザーでは撮れないので、撮った画像を `--from-dir` で読む。

| 環境 | 撮り方 |
| --- | --- |
| iOS シミュレーター | `xcrun simctl io booted screenshot head-mobile.png` |
| Android | `adb exec-out screencap -p > head-mobile.png` |
| Flutter | golden テスト（`matchesGoldenFile`）、または `integration_test` の `takeScreenshot` |
| Expo | Expo Web が動くなら開発サーバーと同じ方法、無理ならシミュレーターで撮る |

シミュレーターの画像は大きいので、上限を超えたら JPEG にして縮める（macOS: `sips -s format jpeg -s formatOptions 70 -Z 1600 in.png --out in.jpg`）。

### 手動、またはエージェントのブラウザー操作

向いているもの: 一度きりの確認、自動化の準備に見合わない小さな変更。

- Claude in Chrome などのブラウザー操作ツールか手で、base と head を同じ画面サイズで撮る。
- フォルダーに置いて `visual-diff.mjs --from-dir` で HTML にする。
- 並べて見せるだけでよければ、Markdown に画像を貼って `publish.mjs --attach` で公開してもよい。

## Playwright の用意

capture.mjs は Playwright を次の順に探す。

1. 対象プロジェクトの依存（`playwright` か `@playwright/test`）
2. このスキルの `.runtime` ディレクトリ

環境変数 `PR_ARTIFACTS_PLAYWRIGHT=runtime` を設定すると 2 だけ、`project` なら 1 だけを探す。信用できないコードを含むプロジェクト（CI でのフォークの PR など）では `runtime` にする。

プロジェクトの依存を増やしたくないときは、スキルの `.runtime` に入れる。

```sh
npm install --prefix "$SKILL_DIR/.runtime" --no-save --package-lock=false playwright
(cd "$SKILL_DIR/.runtime" && npx playwright install chromium --only-shell)
```

ブラウザーの本体は OS のキャッシュ（macOS なら `~/Library/Caches/ms-playwright`）に入る。どちらに入れるかはユーザーに選んでもらう。

## capture.mjs の設定

| キー | 意味 |
| --- | --- |
| `base` / `head` | `{"url": "..."}` か `{"dir": "..."}` |
| `viewports` | `desktop` と `mobile` のどちらか、または両方。`{"width", "height", "label"}` |
| `pages[].name` | ページの名前。ファイル名と artifact 名に使う |
| `pages[].title` | 表示用の名前 |
| `pages[].path` | 開くパス。base と head の URL のあとに付く |
| `pages[].waitFor` | 撮る前に表示を待つ要素 |
| `pages[].actions` | 撮る前の操作。`click`、`hover`、`fill`、`select`、`press`、`waitFor`、`wait`、`scroll` |
| `pages[].hide` / `pages[].mask` | 隠す要素、塗りつぶす要素 |
| `pages[].callouts` | head の画像に立てるピン。`id`、`selector`、`title`、`description`、`severity`（changed / added / removed / warning / issue） |
| `pages[].fullPage` | ページ全体を撮る（`maxHeight` で切る） |
| `storageState` | ログイン状態のファイル。認証情報なので扱いに注意 |
| `colorScheme` / `locale` / `timezoneId` | 表示条件を固定する |
