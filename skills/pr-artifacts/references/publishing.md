# 公開の仕組み

2026年12月時点の public preview の内容。仕様は変わることがある。

## 有効にする

- 個人: プロフィール画像 → **Feature preview** → **Pull Request Artifacts** → **Enable**。
- 有効にしても、artifact が自動で作られるわけではない（Copilot code review の要約を除く）。
- 公開には、その PR に書き込める権限が要る。

## 方法

### REST API

```sh
gh api --method PUT "repos/OWNER/REPO/pulls/N/artifacts/<名前>" \
  -f type=generic -f commit_oid=<head の SHA> -F body=@report.md
```

- `type` は `generic`（Markdown）か `embedded_html`（HTML）。同じ名前で種類は変えられない。
- 同じ名前の artifact があれば新しい版として上書きされ、古い版は履歴に残る。
- 一覧は `GET repos/OWNER/REPO/pulls/N/artifacts`。
- recipes の `saveArtifact()` はこの方法を使い、公開の直前に PR の head と base が変わっていないことを確かめる。

### gh 拡張（github/gh-pr-artifact）

```sh
gh extension install github/gh-pr-artifact
gh pr-artifact publish <PR の番号か URL> report.md#Assessment
gh pr-artifact publish <PR> --name "Verification" --body-file report.md --attach shots/before.png --attach shots/after.png
gh pr-artifact list <PR>
gh pr-artifact view <PR> <artifact の番号>
gh pr-artifact delete <PR> <artifact の番号>
```

- Markdown に画像や動画を添付できるのはこの方法だけ（REST の PUT には添付の口がない）。
- `.html` のファイルは自動で `embedded_html` になる。
- 一度アップロードした添付は取り消せない。

### GitHub MCP Server

v2.3.0 以降で、`--features=pull_request_artifacts`（または環境変数 `GITHUB_FEATURES=pull_request_artifacts`）を付けると読み書きのツールが使える。

### GitHub Actions

`templates/github-actions/pr-artifacts.yml`（リポジトリのルート）を参照。PR を確かめるジョブ、PR のコードをビルドして撮るジョブ（読み取りの権限だけ）、PR のコードを取り出さずに公開するジョブ（`pull-requests: write`）の3つに分けている。公開のジョブでは `visual-diff.mjs --expect-head` で、撮影した head と公開する時点の head が同じかを確かめる。

## HTML の書き方

GitHub のサンプルは `<script>` を使わず、次の書き方で動かしている。新しく書く HTML もこれに合わせる。

- 1ファイルで完結させる。画像は data URI で埋め込み、外部の CSS、JS、フォントを読み込まない。
- 表示の切り替えは、`<input type="radio">` や `<input type="checkbox">` と CSS の `:checked ~ ...` で書く。
- スライダーなどの細かい操作は、`oninput` や `onclick` のインライン属性で書く。

## 参考

- 変更履歴: https://blog.github.com/changelog/2026-12-15-pull-request-artifacts-public-preview/
- 手順: https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/adding-artifacts-to-a-pull-request
- リファレンス: https://docs.github.com/en/pull-requests/reference/pull-request-artifacts
- サンプル: https://github.com/github/pr-artifacts-getting-started
- gh 拡張: https://github.com/github/gh-pr-artifact
