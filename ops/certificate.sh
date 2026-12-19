#!/bin/bash
set -euo pipefail
umask 077
cd "${GP_HOME:-$HOME/.greenpack}"
mkdir -p tls
if [[ ! -f tls/localhost.pem && ! -f tls/localhost.key ]]; then
 /usr/local/opt/openssl@3/bin/openssl req -x509 -newkey rsa:3072 -nodes -sha256 -days 180 -subj '/CN=localhost' \
  -addext 'basicConstraints=critical,CA:FALSE' -addext 'keyUsage=critical,digitalSignature,keyEncipherment' \
  -addext 'extendedKeyUsage=serverAuth' -addext 'subjectAltName=DNS:localhost' \
  -keyout tls/localhost.key -out tls/localhost.pem 2>/dev/null
fi
/usr/local/opt/openssl@3/bin/openssl x509 -in tls/localhost.pem -noout -fingerprint -sha256 -enddate
if [[ "${1:-}" == trust ]]; then
 security add-trusted-cert -r trustRoot -p ssl -k "$HOME/Library/Keychains/login.keychain-db" "$PWD/tls/localhost.pem"
fi
