#!/usr/bin/env bash
# Lokální prostředí Owneru: Supabase včetně edge funkcí + testovací účty.
# Jen pro lokální stack (127.0.0.1). Produkce se ničeho z toho nedotkne.
#
#   scripts/owner-lokalne.sh            # spustí stack, připraví účty a ROOT_OWNER_ID
#   npm run dev:admin -- --port 1441    # s VITE_SUPABASE_URL/ANON_KEY z `supabase status -o env`
#
# Proč: Owner volá edge funkce (services-list, entitlements-manage, error-logs-list…).
# Bez edge runtime vracejí 503 a bez ROOT_OWNER_ID poznají majitele Jobi jen
# jako běžného člena – seznam servisů pak lokálně nefunguje.
set -euo pipefail
cd "$(dirname "$0")/.."
SB="npx -y supabase@2"
$SB start -x studio,imgproxy,inbucket,logflare,vector,realtime,supavisor,postgres-meta >/dev/null
DB="postgresql://postgres:postgres@127.0.0.1:54322/postgres"
psql "$DB" -q -v ON_ERROR_STOP=1 -f supabase/lokalni/owner_lokalni_data.sql
ROOT=$(psql "$DB" -tAc "select hodnota from public.app_nastaveni where klic = 'root_owner_id'")
if ! grep -q "^ROOT_OWNER_ID=$ROOT$" supabase/functions/.env 2>/dev/null; then
  grep -v '^ROOT_OWNER_ID=' supabase/functions/.env 2>/dev/null > supabase/functions/.env.tmp || true
  echo "ROOT_OWNER_ID=$ROOT" >> supabase/functions/.env.tmp && mv supabase/functions/.env.tmp supabase/functions/.env
  docker restart "supabase_edge_runtime_$(grep '^project_id' supabase/config.toml | cut -d'"' -f2)" >/dev/null
fi
echo "Lokální Owner připraven. Účty: root@test.local (majitel Jobi), vlastnik@test.local, clen@test.local."
echo "Přihlášení bez hesla: scripts/owner-lokalni-session.sh <e-mail> (magic link přes lokální admin API)."
