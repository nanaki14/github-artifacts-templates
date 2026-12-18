#!/usr/bin/env bash
# pr-artifacts スキルを、エージェントが読める場所に入れる。
# 既定ではシンボリックリンクを張るので、このリポジトリで git pull すればスキルも新しくなる。
#
# 使い方:
#   scripts/install-skill.sh                        # Claude Code（~/.claude/skills）に入れる
#   scripts/install-skill.sh --target codex         # Codex（$CODEX_HOME/skills、既定は ~/.codex/skills）に入れる
#   scripts/install-skill.sh --target all           # Claude Code と Codex の両方に入れる
#   scripts/install-skill.sh --target agents        # ~/.agents/skills に入れる
#   scripts/install-skill.sh --target project DIR   # DIR/.claude/skills に入れる（そのプロジェクトだけ）
#   --target は複数回指定できる（例: --target claude --target codex）
#
# オプション:
#   --copy             リンクではなくコピーする（git pull しても更新されない）
#   --with-playwright  スキルの .runtime に Playwright と Chromium も入れる
#   --uninstall        入れたリンクを外す（--target と組み合わせる）
#   --check            どこに入っているかを表示するだけ
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source_dir="$repo_root/skills/pr-artifacts"
targets=()
mode="link"
action="install"
with_playwright=0

while [ $# -gt 0 ]; do
  case "$1" in
    --target)
      value="${2:?--target には claude / codex / all / agents / project のどれかを指定してください}"
      shift 2
      case "$value" in
        all) targets+=("claude" "codex") ;;
        project)
          project_dir="${1:?--target project にはプロジェクトのディレクトリを指定してください}"
          shift
          targets+=("project:$(cd "$project_dir" && pwd)")
          ;;
        claude|codex|agents) targets+=("$value") ;;
        *) echo "--target は claude / codex / all / agents / project のどれかです: $value" >&2; exit 1 ;;
      esac
      ;;
    --copy) mode="copy"; shift ;;
    --with-playwright) with_playwright=1; shift ;;
    --uninstall) action="uninstall"; shift ;;
    --check) action="check"; shift ;;
    -h|--help) sed -n '2,19p' "$0"; exit 0 ;;
    *) echo "知らないオプションです: $1" >&2; exit 1 ;;
  esac
done
[ ${#targets[@]} -gt 0 ] || targets=("claude")
[ "$action" = "check" ] && targets=("claude" "codex" "agents")

skills_dir_of() {
  case "$1" in
    claude) echo "$HOME/.claude/skills" ;;
    codex) echo "${CODEX_HOME:-$HOME/.codex}/skills" ;;
    agents) echo "$HOME/.agents/skills" ;;
    project:*) echo "${1#project:}/.claude/skills" ;;
  esac
}

install_one() {
  local dest="$1"
  mkdir -p "$(dirname "$dest")"
  if [ -L "$dest" ] && [ "$(readlink "$dest")" = "$source_dir" ]; then
    echo "すでに入っています: $dest -> $source_dir"
  elif [ -e "$dest" ] || [ -L "$dest" ]; then
    echo "$dest がすでにあります。--uninstall で外すか、中身を確かめてから消してください。" >&2
    return 1
  elif [ "$mode" = "link" ]; then
    ln -s "$source_dir" "$dest"
    echo "リンクしました: $dest -> $source_dir"
  else
    cp -R "$source_dir" "$dest"
    rm -rf "$dest/.runtime"
    echo "コピーしました: $dest"
  fi
}

uninstall_one() {
  local dest="$1"
  if [ -L "$dest" ]; then
    rm "$dest"
    echo "リンクを外しました: $dest"
  elif [ -d "$dest" ]; then
    echo "$dest はリンクではありません。中身を確かめてから手で消してください。" >&2
    return 1
  else
    echo "入っていません: $dest"
  fi
}

check_one() {
  local dest="$1"
  if [ -L "$dest" ]; then
    echo "リンク: $dest -> $(readlink "$dest")"
  elif [ -d "$dest" ]; then
    echo "コピー: $dest"
  else
    echo "なし:   $dest"
  fi
}

status=0
for target in "${targets[@]}"; do
  dest="$(skills_dir_of "$target")/pr-artifacts"
  case "$action" in
    install) install_one "$dest" || status=1 ;;
    uninstall) uninstall_one "$dest" || status=1 ;;
    check) check_one "$dest" ;;
  esac
  if [ "$action" = "install" ] && [[ "$target" == project:* ]]; then
    echo "注意: $(dirname "$dest") はプロジェクトの中です。リンクをコミットしないよう .gitignore を確かめてください。"
  fi
done

if [ "$action" = "install" ] && [ "$with_playwright" = 1 ]; then
  if [ "$mode" = "copy" ]; then
    runtimes=()
    for target in "${targets[@]}"; do runtimes+=("$(skills_dir_of "$target")/pr-artifacts/.runtime"); done
  else
    runtimes=("$source_dir/.runtime")
  fi
  for runtime in "${runtimes[@]}"; do
    npm install --prefix "$runtime" --no-save --package-lock=false playwright
    (cd "$runtime" && npx playwright install chromium --only-shell)
    echo "Playwright を入れました: $runtime"
  done
fi

exit "$status"
