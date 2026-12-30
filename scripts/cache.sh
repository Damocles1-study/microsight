#!/bin/bash
# Only npm's disposable content cache. Preserve CLI, samples, evidence and logs.
set -eu
source "$(dirname "$0")/env.sh"
target=data/cache/npm/_cacache
[[ -d $target ]] || { echo '无 npm 内容缓存'; exit 0; }
[[ $(cd "$target" && pwd -P) == "$(pwd -P)/$target" ]] || exit 1
du -sh "$target"
if [[ ${1:-} == --apply ]]; then
  rm -rf -- "$target"
else
  echo '仅预览。加 --apply 清除此项，下次安装需重新下载。'
fi
