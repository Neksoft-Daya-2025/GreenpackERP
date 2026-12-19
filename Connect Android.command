#!/bin/bash
set -euo pipefail
export GP_HOME="$HOME/.greenpack"
cd "$(dirname "$0")"
echo 'In Chrome on the Mac open chrome://inspect/#devices and forward port 8794 to localhost:8794.'
echo 'Connect the Android phone over USB and open http://localhost:8794/mobile/ on the phone.'
echo 'Press Control-C when sync is finished.'
exec "$GP_HOME/bin/caddy" run --config ops/Field.Caddyfile --adapter caddyfile
