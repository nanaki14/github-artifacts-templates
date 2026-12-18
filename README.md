# github-artifacts-templates

GitHub の [Pull Request artifacts](https://blog.github.com/changelog/2026-12-15-pull-request-artifacts-public-preview/)（PR の **Artifacts** タブ）に載せる資料を作るためのレシピと、エージェント向けのスキルです。

GitHub 公式のサンプル [github/pr-artifacts-getting-started](https://github.com/github/pr-artifacts-getting-started) の作りを引き継ぎつつ、次の点を足しています。

- 決まった1つのデモではなく、**どのプロジェクトでも使える**ようにした（対象の PR の自動判定、撮影の設定ファイル、出力先は一時ディレクトリ）
- スクリーンショットの撮り方を、**プロジェクトの構成を調べて提案する**（Storybook、開発サーバー、プレビューデプロイ、静的サイト、E2E、ネイティブアプリ、手動）
- Claude Code や Codex から使える**スキル**として、ローカルで生成して確認してから公開する流れにした

> PR artifacts は 2026年12月時点で public preview です。仕様が変わることがあります。

**サンプル:** [#2](../../pull/2) の **Artifacts** タブに、このリポジトリで作った5種類の artifact（Assessment、Visual Diff、Code Tour、Verification、PR Collisions）を載せています。題材は [demo/](demo/) の架空の会議室ページで、artifact はわざと不具合を入れた修正前のコミットに紐づいています（詳しくは [demo/README.md](demo/README.md)）。見るには、自分のアカウントで Feature preview の「Pull Request Artifacts」を有効にしてください。

## 中身

```
skills/pr-artifacts/            エージェント向けのスキル（この中だけで完結する）
  SKILL.md                      手順
  references/                   撮り方の選び方、artifact のカタログ、公開の仕組み
  templates/                    撮影の設定、Assessment のメモ、検証レポートの雛形
  recipes/
    assessment.mjs              Assessment（Markdown）を作る
    detect-env.mjs              撮り方の候補を出す
    capture.mjs                 base と head を Playwright で撮る
    visual-diff.mjs             Visual Diff（HTML）を作る
    publish.mjs                 任意の Markdown / HTML を公開する
    lib/github.mjs              PR の判定と公開の共通処理
    visual-diff-report/         Visual Diff の描画（GitHub のサンプルに、ハンドルのドラッグを足したもの）
templates/github-actions/       GitHub Actions で公開するワークフローの雛形
scripts/install-skill.sh        スキルを入れるスクリプト
test/                           テスト
```

## 必要なもの

- Node.js 22 以上（外部のパッケージは不要）
- ログイン済みの [GitHub CLI](https://cli.github.com/)（`gh auth status` で確かめる）
- Visual Diff を自動で撮るなら Playwright と Chromium（[Playwright の用意](#playwright-の用意)）
- Markdown に画像を添付して公開するなら `gh extension install github/gh-pr-artifact`
- 公開する人のアカウントで PR artifacts を有効にしておく: プロフィール画像 → **Feature preview** → **Pull Request Artifacts** → **Enable**

## スキルとして使う（Claude Code / Codex）

### 1. 準備する

```sh
node --version          # v22 以上
gh auth status          # ログインしていなければ gh auth login
gh extension install github/gh-pr-artifact   # 画像付きの Markdown を公開するときだけ必要
```

公開する人のアカウントで、プロフィール画像 → **Feature preview** → **Pull Request Artifacts** → **Enable** を選んでおきます。

### 2. スキルを入れる

このリポジトリを好きな場所に clone し、インストールスクリプトを実行します。

```sh
gh repo clone <このリポジトリ>   # 例: gh repo clone your-org/github-artifacts-templates
cd github-artifacts-templates
scripts/install-skill.sh --target all
```

`--target` で入れ先を選べます。複数回指定することもできます。

| 指定 | 入れ先 | 使うエージェント |
| --- | --- | --- |
| `claude`（既定） | `~/.claude/skills/pr-artifacts` | Claude Code |
| `codex` | `$CODEX_HOME/skills/pr-artifacts`（既定は `~/.codex/skills`） | Codex |
| `all` | 上の2つ | Claude Code と Codex |
| `agents` | `~/.agents/skills/pr-artifacts` | `~/.agents/skills` を読むエージェント（Codex も読むので、`codex` と両方に入れると二重に出る） |
| `project <ディレクトリ>` | `<ディレクトリ>/.claude/skills/pr-artifacts` | そのプロジェクトの Claude Code だけ |

既定ではシンボリックリンクを張ります。このリポジトリで `git pull` すれば、スキルも新しくなります。そのほかのオプションは次のとおりです。

- `--with-playwright`: Visual Diff の自動撮影に使う Playwright と Chromium を、スキルの `.runtime` に入れます。対象プロジェクトの依存は増えません。
- `--copy`: リンクではなくコピーで入れます。`git pull` では更新されなくなります。
- `--check`: Claude Code、Codex、`~/.agents/skills` のどこに入っているかを表示します。
- `--uninstall`: 入れたリンクを外します。`--target` と組み合わせます。

### 3. 入ったことを確かめる

```sh
scripts/install-skill.sh --check
```

Claude Code と Codex は、起動したときにスキルを読み込みます。入れたあとは、セッションを起動し直してください。スキルの一覧（Claude Code は `/skills`、Codex は `/skills` か `$`）に `pr-artifacts` が出れば入っています。

### 4. 使う

対象のプロジェクトで PR のブランチを開いた状態で、エージェントに頼みます。

- 「この PR に Assessment を付けて」
- 「Visual Diff を作って。撮り方も提案して」
- 「このバグ修正の検証レポートを PR に載せて」

エージェントは、ローカルに生成して中身を見せてから公開します（公開の前に確認します）。

## コマンドとして使う

スクリプトは**対象プロジェクトのディレクトリで**実行します。`--repo` と `--pr` を省くと、カレントブランチの PR を使います。`--publish` を付けない限り、何も公開しません。

```sh
KIT=/path/to/github-artifacts-templates/skills/pr-artifacts

# Assessment
node $KIT/recipes/assessment.mjs --notes notes.md
node $KIT/recipes/assessment.mjs --notes notes.md --publish

# 撮り方の候補
node $KIT/recipes/detect-env.mjs

# Visual Diff（撮影の設定は $KIT/templates/capture.config.example.json を参考に書く）
git worktree add --detach /tmp/base "$(gh pr view --json baseRefOid --jq .baseRefOid)"
node $KIT/recipes/capture.mjs --config capture.json --out /tmp/shots --base-dir /tmp/base/site --head-dir ./site
node $KIT/recipes/visual-diff.mjs --manifest /tmp/shots/manifest.json --publish
git worktree remove /tmp/base

# 手で撮った画像から（<フォルダー>/<ページ名>/{base,head}-{desktop,mobile}.png）
node $KIT/recipes/visual-diff.mjs --from-dir ./shots

# 自分で書いた Markdown / HTML
node $KIT/recipes/publish.mjs code-tour.html --name "Code Tour" --publish
node $KIT/recipes/publish.mjs verification.md --name "Verification" --attach shots/after.png --publish
```

出力先の既定は `$TMPDIR/pr-artifacts/<owner>__<repo>-pr<N>/` です（`--out` で変えられます）。HTML はブラウザーで直接開いて確かめられます。

公開する直前に、PR が閉じられていないこと、head と base が生成中に動いていないことを確かめ、動いていれば公開を止めます。

## スクリーンショットの撮り方

`detect-env.mjs` がプロジェクトを調べ、向いている順に候補を出します。

| 見つかったもの | 提案する撮り方 |
| --- | --- |
| ビルドなしで配信できる HTML | 内蔵の静的サーバーで base と head を配信して撮る |
| Storybook | base と head の Storybook をビルドして、ストーリーごとに撮る |
| Next.js、Vite、Astro などのフレームワーク | base の worktree と head で開発サーバーを別ポートで立てて撮る |
| Vercel、Netlify、Cloudflare などの設定 | PR のプレビュー URL と本番の URL を撮る |
| Playwright Test、Cypress の E2E | 既存のテストの手順に撮影を足す |
| iOS、Android、Flutter、Expo | シミュレーターや golden テストで撮り、フォルダーから読む |
| どれにも当てはまらない | ブラウザー操作ツールか手動で撮り、フォルダーから読む |

手順と注意点は [skills/pr-artifacts/references/screenshot-strategies.md](skills/pr-artifacts/references/screenshot-strategies.md) にあります。

### Playwright の用意

`capture.mjs` は、対象プロジェクトの依存 → スキルの `.runtime` の順に Playwright を探します。環境変数 `PR_ARTIFACTS_PLAYWRIGHT=runtime` を設定すると、スキルの `.runtime` だけを使います。プロジェクトの依存を増やしたくなければ、スキルの側に入れます。

```sh
scripts/install-skill.sh --with-playwright
# または
npm install --prefix skills/pr-artifacts/.runtime --no-save --package-lock=false playwright
(cd skills/pr-artifacts/.runtime && npx playwright install chromium --only-shell)
```

## artifact の種類

| artifact | 形式 | 作り方 |
| --- | --- | --- |
| Assessment | Markdown | `assessment.mjs` |
| Visual Diff | HTML | `capture.mjs` → `visual-diff.mjs` |
| Code Tour | HTML | エージェントが書いて `publish.mjs` |
| 検証レポート | Markdown と画像 | エージェントが書いて `publish.mjs --attach` |
| PR の衝突チェック | HTML | エージェントが書いて `publish.mjs` |

ほかに、依存の変更、DB マイグレーションの確認、API の互換性、パフォーマンスの比較、アクセシビリティの確認、テストとカバレッジ、手動の確認リスト、文言の変更、権限とセキュリティ、設計図を案として挙げています。中身は [artifact のカタログ](skills/pr-artifacts/references/artifact-catalog.md) を見てください。

### Visual Diff の見方

| 操作 | できること |
| --- | --- |
| **Curtain** / **Split** / **Onion-skin** | 比べ方を切り替える。Curtain は左右に重ねて境目を動かす、Split は並べる、Onion-skin は半透明で重ねる |
| **Desktop** / **Mobile** | 画面の幅を切り替える |
| 区切り線の **‹›** をドラッグ | Curtain の境目を左右に動かす。区切り線そのもの（左右 12px の範囲）もつかめ、タッチ操作でも動く |
| 下のスライダー | 境目を動かす。キーボードの矢印キーでも動く |
| **Base** / **50/50** / **Head** | 変更前だけ・半分ずつ・変更後だけを表示する |
| **Pins** と番号のピン | **Pins** で変わった箇所の印を出す・消す。番号のピンを押すと、その箇所が強調され、下の一覧の説明までスクロールする |

ハンドルのドラッグは GitHub のサンプルにはなく、このリポジトリで足した機能です。ドラッグとスライダーとボタンは連動していて、どれで動かしても Base / Head の % が更新されます。

## GitHub Actions

[templates/github-actions/pr-artifacts.yml](templates/github-actions/pr-artifacts.yml) を対象プロジェクトの `.github/workflows/` にコピーし、★の箇所を書き換えます。

- `pr-artifacts` ラベルの付いた PR か手動実行のときだけ動き、フォークからの PR では動きません。
- PR のコードを動かすジョブ（ビルドと撮影）には読み取りの権限しか渡さず、公開は PR のコードを取り出さない別のジョブで行います。
- 撮影のジョブでは `PR_ARTIFACTS_PLAYWRIGHT=runtime` を設定し、PR 側の `node_modules` にある Playwright を読み込まないようにしています。

## テスト

```sh
npm test
```

Playwright が見つかれば、静的ページを実際に撮るテストも動きます。

## 確かめたこと・まだ確かめていないこと

- 確かめたこと: [#2](../../pull/2) に5種類の artifact を実際に公開した（REST の PUT による Markdown と HTML の公開、`gh pr-artifact` の `--attach` による画像の添付）。Claude Code と Codex にスキルを入れて使えることも確かめた。テストはすべて通る。
- まだ確かめていないこと: GitHub Actions のワークフローの実行（YAML の構文だけ確かめた）。

## 出典とライセンス

MIT License です。`skills/pr-artifacts/recipes/visual-diff-report/` は GitHub のサンプルのコード（MIT, Copyright GitHub, Inc.）をそのまま含み、ほかにもサンプルをもとにしたコードがあります。詳しくは [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) を見てください。
