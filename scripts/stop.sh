#!/bin/bash
set -eu
source "$(dirname "$0")/env.sh"
PORT=${PORT:-8131}
[[ $PORT =~ ^[1-9][0-9]{3,4}$ ]] || exit 1
file=data/logs/$PORT.pid
[[ -f $file ]] || { echo '没有此端口的启动记录'; exit 0; }
pid=$(cat "$file")
if [[ $pid =~ ^[1-9][0-9]*$ ]] && [[ $(ps -p "$pid" -o command=) == *" -m scripts.serve $PORT" ]] &&
  lsof -a -p "$pid" -d cwd -Fn | grep -Fxq "n$ROOT" &&
  lsof -a -p "$pid" -iTCP@127.0.0.1:"$PORT" -sTCP:LISTEN -t >/dev/null; then
  kill -TERM "$pid"
  for i in {1..50}; do [[ -f $file ]] || { echo '微鉴已停止'; exit 0; }; sleep .1; done
  echo '仍在退出，请检查日志'; exit 1
fi
echo '无法确认是本项目进程，未发送停止信号'; exit 1
