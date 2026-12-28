#!/usr/bin/env bash
set -euo pipefail
# Only a temporary loopback cert, never a real deployed certificate.
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=127.0.0.1' \
  -addext 'subjectAltName=IP:127.0.0.1' -keyout "$tmp/key.pem" -out "$tmp/cert.pem" >/dev/null 2>&1
IMBRIA_TEST_TLS=1 IMBRIA_TEST_TLS_CERT="$tmp/cert.pem" IMBRIA_TEST_TLS_KEY="$tmp/key.pem" \
  NODE_EXTRA_CA_CERTS="$tmp/cert.pem" node scripts/sandbox-tls-isolated.mjs
