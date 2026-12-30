# Sourced by scripts. Keep caches and working paths inside the checkout.
cd "$(dirname "$0")/.."
ROOT=$PWD
export MAC_ONLY=true
export npm_config_update_notifier=false
export npm_config_cache="$ROOT/data/cache/npm" npm_config_audit=false npm_config_fund=false
export npm_config_fetch_retries=3 npm_config_fetch_retry_mintimeout=1500
export TMPDIR="$ROOT/data/cache"
mkdir -p data/{cache,logs,db,outputs,imports,samples}
PY="$ROOT/.venv/bin/python"
budget() {
  local free used
  free=$(df -k . | awk 'END{print $4}')
  used=$(du -sk . | awk '{print $1}')
  local soft=${PROJECT_LIMIT_MB:-3000}
  [[ $soft =~ ^[1-9][0-9]{0,3}$ ]] && (( soft <= 3000 )) || return 1
  if (( used*1024 >= 5000000000 )); then echo '项目达到 5 GB 硬上限'; return 1; fi
  if (( free*1024 < 25000000000 || used*1024 >= soft*1000000 )); then
    echo '剩余低于 25 GB 或项目达到安装软上限，暂停安装。' >&2
    return 1
  fi
}
