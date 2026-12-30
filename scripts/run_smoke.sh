#!/bin/bash
set -euo pipefail
[[ $(cd "$(dirname "$0")/.." && pwd -P) == "${MICROSIGHT_SMOKE_ROOT:?请运行 scripts/smoke.sh}" ]]
[[ $MICROSIGHT_SMOKE_ROOT == */data/cache/smoke-* ]]
source "$(dirname "$0")/env.sh"
# Apply the existing project budget to the entire checkout, not just this copy.
(cd ../../.. && budget)
if [[ ! -f data/cache/npm-cli/bin/npm-cli.js ]] && ! command -v npm >/dev/null; then
  echo '未找到本机 npm，停止离线回归' >&2
  exit 1
fi
"$PY" -m pytest -q backend/tests
"$PY" -m backend.app.vision.pcb
scripts/npm.sh test
scripts/npm.sh run build
"$PY" -m scripts.check_service
