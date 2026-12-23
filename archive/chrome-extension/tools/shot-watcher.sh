#!/bin/bash
# Captures showcase screenshots of Google Chrome windows on request.
# Every 0.5 s it reads the titles of all Chrome tabs. When a tab's title starts with "WNSHOT <name>", it (once per name)
# makes that tab active, brings its window to the front, waits 2 s and captures just that window's rectangle into
# ~/Downloads/walkable-showcase/<name>.png. Stops by itself after 45 minutes (or MINUTES).
# Usage: nohup tools/shot-watcher.sh > /tmp/shot-watcher.log 2>&1 &
OUT="${OUT:-$HOME/Downloads/walkable-showcase}"
MINUTES="${MINUTES:-45}"
mkdir -p "$OUT"
end=$(( $(date +%s) + MINUTES * 60 ))
done_names=" "
log() { echo "$(date '+%H:%M:%S') $*"; }
log "watching Chrome tab titles for 'WNSHOT <name>' for $MINUTES min, saving to $OUT"

while [ "$(date +%s)" -lt "$end" ]; do
  # one line per matching tab: windowIndex<TAB>tabIndex<TAB>name
  hits=$(osascript <<'EOF' 2>/dev/null
set out to ""
set TB to (ASCII character 9)
set LF to (ASCII character 10)
tell application "System Events" to set isUp to (exists process "Google Chrome")
if not isUp then return ""
tell application "Google Chrome"
  repeat with w from 1 to (count of windows)
    set ts to tabs of window w
    repeat with t from 1 to (count of ts)
      set ti to title of item t of ts
      if ti starts with "WNSHOT " then
        set nm to text 8 thru -1 of ti
        set out to out & w & TB & t & TB & nm & LF
      end if
    end repeat
  end repeat
end tell
return out
EOF
)
  if [ -n "$hits" ]; then
    while IFS=$'\t' read -r w t name; do
      [ -z "$name" ] && continue
      name=$(printf '%s' "$name" | awk '{print $1}' | tr -cd 'A-Za-z0-9._-')   # first word only, safe file name
      [ -z "$name" ] && continue
      case "$done_names" in *" $name "*) continue ;; esac
      done_names="$done_names$name "
      # front the tab and its window, then read the window's bounds
      bounds=$(osascript - "$w" "$t" <<'EOF' 2>&1
on run argv
  set w to (item 1 of argv) as integer
  set t to (item 2 of argv) as integer
  tell application "Google Chrome"
    set win to window w
    set active tab index of win to t
    set index of win to 1
    activate
    set b to bounds of window 1
  end tell
  return (item 1 of b as text) & "," & (item 2 of b as text) & "," & ((item 3 of b) - (item 1 of b) as text) & "," & ((item 4 of b) - (item 2 of b) as text)
end run
EOF
)
      sleep 2
      if [[ "$bounds" =~ ^-?[0-9]+,-?[0-9]+,[0-9]+,[0-9]+$ ]]; then
        if screencapture -x -R"$bounds" "$OUT/$name.png"; then log "saved $OUT/$name.png (window $bounds)"; else log "FAILED to capture $name"; fi
      else
        log "FAILED to front window for $name: $bounds"
      fi
    done <<< "$hits"
  fi
  sleep 0.5
done
log "stopped after $MINUTES min"
