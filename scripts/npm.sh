#!/bin/bash
set -eu
source "$(dirname "$0")/env.sh"
cli="$ROOT/data/cache/npm-cli/bin/npm-cli.js"
if [[ ! -f "$cli" ]]; then
  if command -v npm >/dev/null; then cd frontend; exec npm "$@"; fi
  budget
  file="$TMPDIR/npm.tgz"
  curl -fsSL --retry 3 https://registry.npmjs.org/npm/-/npm-10.9.4.tgz -o "$file"
  [[ $(openssl dgst -sha512 -binary "$file" | openssl base64 -A) == OnUG836FwboQIbqtefDNlyR0gTHzIfwRfE3DuiNewBvnMnWEpB0VEXwBlFVgqpNzIgYo/MHh3d2Hel/pszapAA== ]] || exit 1
  mkdir -p "$TMPDIR/npm-cli"
  tar -xzf "$file" -C "$TMPDIR/npm-cli" --strip-components 1
fi
cd frontend
exec node "$cli" "$@"
