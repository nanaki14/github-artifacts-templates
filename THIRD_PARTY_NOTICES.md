# 第三者のコード

このリポジトリには、次のプロジェクトのコードを含む、またはもとにしたコードがあります。

## github/pr-artifacts-getting-started

- 出典: https://github.com/github/pr-artifacts-getting-started （コミット `32946a71ef72d44ec2f64b27ee2196c714b97137`）
- ライセンス: MIT License, Copyright GitHub, Inc.
- 含むもの: `skills/pr-artifacts/recipes/visual-diff-report/`（`render-html.mjs`、`schema.mjs`、`template.html`）。ライセンス全文は同じディレクトリの `LICENSE` にあります。
  - 変えたところ: 比較画面の区切り線（‹› のハンドル）をドラッグして動かせるようにした（`render-html.mjs` の `CURTAIN_DRAG_*` と、`template.html` の `.vd-curtain-divider`）。
- もとにして書き換えたもの: `skills/pr-artifacts/recipes/lib/github.mjs`（`recipes/github.mjs`）、`skills/pr-artifacts/recipes/assessment.mjs`（`recipes/assessment.mjs`）、`skills/pr-artifacts/recipes/visual-diff.mjs` と `capture.mjs`（`recipes/visual-diff.mjs`）、`templates/github-actions/pr-artifacts.yml`（`.github/workflows/publish-example-visual-diff.yml`）。
