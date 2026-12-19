#!/bin/bash
set -eu
cd "$(dirname "$0")"
umask 077
bin="$PWD/.local/node_modules/@embedded-postgres/darwin-x64/native/bin"
data="$PWD/.local/data"
socket="$PWD/.local/socket"
if [[ ! -x "$bin/initdb" ]]; then
  npm install --prefix .local --ignore-scripts @embedded-postgres/darwin-x64@19.0.0-beta.20
fi
mkdir -p "$socket"
chmod 700 "$socket"
if [[ "${1:-}" == stop ]]; then
  exec "$bin/pg_ctl" -D "$data" -m fast stop
fi
if [[ ! -f "$data/PG_VERSION" ]]; then
 "$bin/initdb" -D "$data" --encoding=UTF8 --locale=C -U postgres --auth-local=trust --auth-host=reject
 printf "listen_addresses = ''\nunix_socket_directories = '%s'\nunix_socket_permissions = 0700\n" "$socket" >> "$data/postgresql.conf"
fi
if ! "$bin/pg_ctl" -D "$data" status >/dev/null; then
 "$bin/pg_ctl" -D "$data" -l "$data/server.log" -w start
fi
