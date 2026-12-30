#!/bin/bash
set -eu
source "$(dirname "$0")/env.sh"
PORT=${PORT:-8131}
[[ $PORT =~ ^[1-9][0-9]{3,4}$ ]] || { echo '端口格式错误'; exit 1; }
if [[ ! -x $PY || ! -f frontend/dist/index.html || ! -f data/samples/a0/asset_manifest.json || ! -f data/samples/a0/pcb-01.png ]]; then
  echo '请先运行 scripts/bootstrap.sh'; exit 1
fi
echo "微鉴 http://127.0.0.1:$PORT  ·  Ctrl+C 停止  ·  data/logs/server.log"
exec "$PY" -m scripts.serve "$PORT" 2> >(tee -a data/logs/server.log >&2)
