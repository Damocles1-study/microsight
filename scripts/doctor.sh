#!/bin/bash
set -eu
source "$(dirname "$0")/env.sh"
date '+%F %T %Z'
echo "MAC_ONLY=$MAC_ONLY"
uname -m
sw_vers
sysctl -n machdep.cpu.brand_string hw.memsize hw.ncpu
uptime
memory_pressure | tail -1
vm_stat | head -5
df -h .
df -k .
git --version
/usr/bin/python3 -V
if [[ -x $PY ]]; then
  "$PY" -c 'import sqlite3,sys,platform;print(sys.version.split()[0],platform.machine(),"SQLite",sqlite3.sqlite_version)'
  "$PY" -m pip check
  # A full A1 archive does not prevent read-only use or isolated regression.
  "$PY" -B -m scripts.quota || echo '请先排查 A1 空间提示，再提交新检测。'
fi
node --version
if [[ -f data/cache/npm-cli/bin/npm-cli.js ]] || command -v npm >/dev/null; then scripts/npm.sh --version; fi
for browser in Safari 'Google Chrome'; do
  file="/Applications/$browser.app/Contents/Info.plist"
  if [[ -f "$file" ]]; then
    echo "$browser $(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$file")"
  fi
done
for item in . .venv frontend/node_modules frontend/dist data/{cache,logs,samples} design/shots; do
  if [[ -e $item ]]; then du -sk "$item"; fi
done
budget
