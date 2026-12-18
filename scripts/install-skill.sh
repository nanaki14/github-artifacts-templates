#!/usr/bin/env bash
# pr-artifacts スキルを、エージェントが読める場所に入れる。
# 既定ではシンボリックリンクを張るので、このリポジトリで git pull すればスキルも新しくなる。
#
# 使い方:
#   scripts/install-skill.sh                     # ~/.claude/skills に入れる（Claude Code）
#   scripts/install-skill.sh --target agents     # ~/.agents/skills に入れる（Codex など）
#   scripts/install-skill.sh --target project DIR  # DIR/.claude/skills に入れる（そのプロジェクトだけ）
#   scripts/install-skill.sh --copy              # リンクではなくコピーする
#   scripts/install-skill.sh --with-playwright   # スキルの .runtime に Playwright も入れる
#   scripts/install-skill.sh --uninstall [--target ...]
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source_dir="$repo_root/skills/pr-artifacts"
target="claude"
project_dir=""
mode="link"
with_playwright=0
uninstall=0

while [ $# -gt 0 ]; do
  case "$1" in
    --target)
      target="${2:?--target には claude / agents / project のどれかを指定してください}"
      shift 2
      if [ "$target" = "project" ]; then
        project_dir="${1:?--target project にはプロジェクトのディレクトリを指定してください}"
        shift
      fi
      ;;
    --copy) mode="copy"; shift ;;
    --with-playwright) with_playwright=1; shift ;;
    --uninstall) uninstall=1; shift ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "知らないオプションです: $1" >&2; exit 1 ;;
  esac
done

case "$target" in
  claude) skills_dir="$HOME/.claude/skills" ;;
  agents) skills_dir="$HOME/.agents/skills" ;;
  project) skills_dir="$(cd "$project_dir" && pwd)/.claude/skills" ;;
  *) echo "--target は claude / agents / project のどれかです: $target" >&2; exit 1 ;;
esac
dest="$skills_dir/pr-artifacts"

if [ "$uninstall" = 1 ]; then
  if [ -L "$dest" ]; then
    rm "$dest"
    echo "リンクを外しました: $dest"
  elif [ -d "$dest" ]; then
    echo "$dest はリンクではありません。中身を確かめてから手で消してください。" >&2
    exit 1
  else
    echo "入っていません: $dest"
  fi
  exit 0
fi

mkdir -p "$skills_dir"
if [ -e "$dest" ] || [ -L "$dest" ]; then
  if [ -L "$dest" ] && [ "$(readlink "$dest")" = "$source_dir" ]; then
    echo "すでに入っています: $dest -> $source_dir"
  else
    echo "$dest がすでにあります。--uninstall で外すか、中身を確かめてから消してください。" >&2
    exit 1
  fi
elif [ "$mode" = "link" ]; then
  ln -s "$source_dir" "$dest"
  echo "リンクしました: $dest -> $source_dir"
else
  cp -R "$source_dir" "$dest"
  rm -rf "$dest/.runtime"
  echo "コピーしました: $dest"
fi

if [ "$with_playwright" = 1 ]; then
  runtime="$dest/.runtime"
  npm install --prefix "$runtime" --no-save --package-lock=false playwright
  (cd "$runtime" && npx playwright install chromium --only-shell)
  echo "Playwright を入れました: $runtime"
fi

if [ "$target" = "project" ]; then
  echo "注意: $skills_dir はプロジェクトの中です。リンクをコミットしないよう .gitignore を確かめてください。"
fi
