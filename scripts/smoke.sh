#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export MAC_ONLY=true OPEN_BROWSER=0 PORT=${PORT:-18131}
exec .venv/bin/python -I scripts/smoke.py
