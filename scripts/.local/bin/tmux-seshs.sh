#!/usr/bin/env bash
# tmux-seshs.sh [dir]: pick a directory with fzf, or take dir, and switch to its tmux session.
# A new session opens two side-by-side panes when the frontmost window sits on a screen at least 1728pt wide, a 16-inch MacBook's default; macOS only.
# Extra picker roots: one directory per line in ${XDG_CONFIG_HOME:-~/.config}/tmux-seshs/roots; blank and # lines and missing directories are skipped.

if [[ $# -eq 1 ]]; then
  selected=$1
else
  roots=(
    /Users/
    ~
    ~/.claude/
    ~/.claude/plans/
    ~/Developments
    ~/Developments/tutorials/
    ~/Developments/progrums/
    ~/Developments/work/
    ~/Documents/
  )
  roots_file=${XDG_CONFIG_HOME:-$HOME/.config}/tmux-seshs/roots
  if [[ -f $roots_file ]]; then
    while IFS= read -r root || [[ -n $root ]]; do
      root=${root%$'\r'}
      [[ $root =~ ^[[:space:]]*(#|$) ]] && continue
      roots+=("${root/#\~/$HOME}")
    done <"$roots_file"
  fi
  existing=()
  for root in "${roots[@]}"; do
    [[ -d $root ]] && existing+=("$root")
  done
  result=$(find "${existing[@]}" -mindepth 1 -maxdepth 1 -type d | fzf --print-query)
  status=$?
  query=$(head -1 <<<"$result")
  match=$(tail -n +2 <<<"$result")

  if [[ $status -eq 130 ]]; then
    exit 0 # Esc / Ctrl-C aborts
  elif [[ -z $query ]]; then
    selected=$HOME # Enter on an empty prompt
  else
    selected=$match
  fi
fi

if [[ -z $selected ]]; then
  exit 0
fi

selected_name=$(basename "$selected" | tr . _)
tmux_running=$(pgrep tmux)

screen_width=$(osascript -l JavaScript 2>/dev/null <<'EOF'
ObjC.import('AppKit'); ObjC.import('CoreGraphics');
const pid = $.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier;
const wins = ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0)).js;
const w = wins.find(w => w.js.kCGWindowOwnerPID.js === pid && w.js.kCGWindowLayer.js === 0);
const b = w.js.kCGWindowBounds.js, cx = b.X.js + b.Width.js / 2, cy = b.Y.js + b.Height.js / 2;
const screens = $.NSScreen.screens.js, top = screens[0].frame.size.height;
const s = screens.find(s => { const f = s.frame, y = top - f.origin.y - f.size.height; return cx >= f.origin.x && cx < f.origin.x + f.size.width && cy >= y && cy < y + f.size.height; });
s ? s.frame.size.width : 0
EOF
)
screen_width=${screen_width%.*}
split=()
((${screen_width:-0} >= 1728)) && split=(';' split-window -h -t "=$selected_name:" -c "$selected")

if [[ -z $TMUX ]] && [[ -z $tmux_running ]]; then
  tmux new-session -s "$selected_name" -c "$selected" "${split[@]}"
  exit 0
fi

if ! tmux has-session -t="$selected_name" 2>/dev/null; then
  tmux new-session -ds "$selected_name" -c "$selected" -x "$(tmux display -p '#{client_width}')" "${split[@]}"
fi

tmux switch-client -t "$selected_name"
