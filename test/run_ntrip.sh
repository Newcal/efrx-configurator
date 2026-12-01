#!/usr/bin/env bash
# Starts a fake caster (plain + TLS) and the real bridge, then runs the NTRIP client test against them.
set -euo pipefail
T=$(mktemp -d)
trap 'kill $(jobs -p) 2>/dev/null; rm -rf "$T"' EXIT
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$T/key.pem" -out "$T/cert.pem" -days 2 -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost" 2>/dev/null
python3 -I test/fake_caster.py 2111 "$T/frames.json" "$T/gga.log" 2112 "$T/cert.pem" "$T/key.pem" > "$T/caster.log" 2>&1 &
SSL_CERT_FILE="$T/cert.pem" python3 -I tools/ntrip_bridge.py --port 2102 > "$T/bridge.log" 2>&1 &
sleep 1.5
npx tsx test/ntrip.test.ts ws://127.0.0.1:2102/ 2111 2112 "$T/frames.json" "$T/gga.log" || { echo "--- gga.log"; cat "$T/gga.log"; exit 1; }
