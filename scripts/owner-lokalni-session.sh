#!/usr/bin/env bash
# Vypíše access token lokální session pro testovací účet (magic link přes admin API
# lokálního stacku). Nikdy nespouštět proti produkci – bere klíče z `supabase status`.
set -euo pipefail
cd "$(dirname "$0")/.."
ENVV=$(npx -y supabase@2 status -o env 2>/dev/null)
API=$(echo "$ENVV" | grep '^API_URL=' | cut -d'"' -f2)
case "$API" in http://127.0.0.1:*|http://localhost:*) ;; *) echo "Jen lokální stack." >&2; exit 1;; esac
SR=$(echo "$ENVV" | grep '^SERVICE_ROLE_KEY=' | cut -d'"' -f2); ANON=$(echo "$ENVV" | grep '^ANON_KEY=' | cut -d'"' -f2)
H=$(curl -s -X POST "$API/auth/v1/admin/generate_link" -H "apikey: $SR" -H "Authorization: Bearer $SR" -H "Content-Type: application/json" \
  -d "{\"type\":\"magiclink\",\"email\":\"$1\"}" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);process.stdout.write(j.hashed_token||j.properties?.hashed_token||"")})')
curl -s -X POST "$API/auth/v1/verify" -H "apikey: $ANON" -H "Content-Type: application/json" -d "{\"type\":\"magiclink\",\"token_hash\":\"$H\"}" \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);if(!j.access_token){console.error(s.slice(0,200));process.exit(1)}process.stdout.write(j.access_token)})'
