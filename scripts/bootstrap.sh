#!/bin/bash
set -eu
source "$(dirname "$0")/env.sh"
budget
if [[ ! -x "$PY" ]]; then
  base=${PYTHON:-python3.12}
  if ! command -v "$base" >/dev/null; then
    echo '请先安装 arm64 Python 3.12 或设置 PYTHON 指向解释器。' >&2
    exit 1
  fi
  "$base" -c 'import sys,platform; assert sys.version_info[:2]==(3,12) and platform.machine()=="arm64"'
  "$base" -m venv .venv
fi
"$PY" -m pip install --disable-pip-version-check --no-cache-dir --only-binary=:all: -r backend/requirements.txt
budget
if [[ ${1:-} == --backend-only ]]; then exit 0; fi
scripts/npm.sh ci --ignore-scripts
"$PY" -m backend.app.vision.synthetic
scripts/npm.sh run build
du -sh .
