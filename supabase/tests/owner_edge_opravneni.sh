#!/usr/bin/env bash
# Negativní test edge funkcí Owneru: přihlášený uživatel, který NENÍ majitel Jobi,
# nesmí nic z administrace. Jen lokální stack (scripts/owner-lokalne.sh).
# Volá akce se skutečnými parametry, aby nerozhodla validace vstupu dřív než oprávnění;
# na konci ověří, že se data nezměnila.
set -uo pipefail
cd "$(dirname "$0")/../.."
ENVV=$(npx -y supabase@2 status -o env 2>/dev/null)
API=$(echo "$ENVV" | grep '^API_URL=' | cut -d'"' -f2); ANON=$(echo "$ENVV" | grep '^ANON_KEY=' | cut -d'"' -f2)
DB="postgresql://postgres:postgres@127.0.0.1:54322/postgres"
TV=$(scripts/owner-lokalni-session.sh vlastnik@test.local); TC=$(scripts/owner-lokalni-session.sh clen@test.local); TR=$(scripts/owner-lokalni-session.sh root@test.local)
FAKTURA=$(psql "$DB" -tAc "select id from public.jobi_faktury where service_id = '11111111-0000-0000-0000-000000000002' limit 1")
PRED=$(psql "$DB" -tAc "select md5(string_agg(x::text, ',' order by x::text)) from (select row(service_id, module, active)::text from public.service_entitlements union all select row(id, name, active)::text from public.services) x")
chyb=0
over() { # popis, token, funkce, tělo, očekávané kódy (regex)
  local kod; kod=$(curl -s -o /tmp/owner-edge.$$ -w "%{http_code}" -X POST "$API/functions/v1/$3" -H "apikey: $ANON" -H "Authorization: Bearer $2" -H "Content-Type: application/json" -d "$4")
  if [[ "$kod" =~ ^($5)$ ]]; then echo "ok   $1 → $kod"; else echo "FAIL $1 → $kod $(head -c 120 /tmp/owner-edge.$$)"; chyb=$((chyb+1)); fi
}
# RPC provozního centra (proud C) přes PostgREST: 42501 → HTTP 403.
over_rpc() { # popis, token, funkce, tělo, očekávané kódy (regex)
  local kod; kod=$(curl -s -o /tmp/owner-edge.$$ -w "%{http_code}" -X POST "$API/rest/v1/rpc/$3" -H "apikey: $ANON" -H "Authorization: Bearer $2" -H "Content-Type: application/json" -d "$4")
  if [[ "$kod" =~ ^($5)$ ]]; then echo "ok   $1 → $kod"; else echo "FAIL $1 → $kod $(head -c 120 /tmp/owner-edge.$$)"; chyb=$((chyb+1)); fi
}
for kdo in vlastník zaměstnanec; do
  T=$([ $kdo = vlastník ] && echo "$TV" || echo "$TC")
  over "$kdo: seznam chyb" "$T" error-logs-list '{}' 403
  over "$kdo: seznam nároků" "$T" entitlements-manage '{"action":"list"}' 403
  over "$kdo: přidat nárok SMS vlastnímu servisu" "$T" entitlements-manage '{"action":"grant","serviceId":"11111111-0000-0000-0000-000000000001","module":"sms"}' 403
  over "$kdo: přejmenovat servis" "$T" service-manage '{"action":"update","serviceId":"11111111-0000-0000-0000-000000000001","name":"X"}' 403
  over "$kdo: kontrola výstrah" "$T" alerts-check '{}' "401|403"
  over_rpc "$kdo: stav Jobi" "$T" owner_provoz_stav '{}' 403
  over_rpc "$kdo: skupiny chyb" "$T" owner_chyby_skupiny '{"p_od":"2026-01-01T00:00:00Z","p_do":"2026-01-02T00:00:00Z"}' 403
  over_rpc "$kdo: diagnostika vlastního servisu" "$T" owner_diagnostika_servisu '{"p_service_id":"11111111-0000-0000-0000-000000000001"}' 403
  over_rpc "$kdo: kontroly integrity" "$T" owner_kontroly_integrity '{}' 403
  over_rpc "$kdo: založit incident" "$T" owner_incident_uloz '{"p_id":null,"p_data":{"nazev":"Test"},"p_klic":"edge-test-klic-1"}' 403
  over_rpc "$kdo: zapnout flag všem" "$T" owner_flag_uloz '{"p_klic":"test_flag","p_nazev":"Test","p_popis":null,"p_stav":"vsichni","p_duvod":"Pokus o zapnutí","p_zavislosti":[],"p_vyzaduje_modul":null,"p_vybrane":null,"p_klic_operace":"edge-test-klic-2"}' 403
  [ -n "$FAKTURA" ] && over "$kdo: odeslat cizí fakturu Jobi" "$T" jobi-faktury "{\"action\":\"odeslat\",\"fakturaId\":\"$FAKTURA\"}" 403
  [ -n "$FAKTURA" ] && over "$kdo: PDF cizí faktury Jobi" "$T" jobi-faktury "{\"action\":\"pdf\",\"fakturaId\":\"$FAKTURA\"}" 403
done
over "vlastník: services-list vrací jen vlastní servisy" "$TV" services-list '{}' 200
POCET=$(curl -s -X POST "$API/functions/v1/services-list" -H "apikey: $ANON" -H "Authorization: Bearer $TV" -d '{}' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).services.length))')
[ "$POCET" = "1" ] && echo "ok   vlastník vidí 1 servis" || { echo "FAIL vlastník vidí $POCET servisů"; chyb=$((chyb+1)); }
over "root: seznam chyb (kontrola, že test umí i projít)" "$TR" error-logs-list '{}' 200
over_rpc "root: stav Jobi (kontrola, že test umí i projít)" "$TR" owner_provoz_stav '{}' 200
over_rpc "bez přihlášení: stav Jobi" "$ANON" owner_provoz_stav '{}' "401|403"
over "bez přihlášení: services-list" "$ANON" services-list '{}' 401
FLAGY=$(psql "$DB" -tAc "select count(*) from public.feature_flagy where klic = 'test_flag'")
[ "$FLAGY" = "0" ] && echo "ok   flag nevznikl" || { echo "FAIL flag vznikl"; chyb=$((chyb+1)); }
PO=$(psql "$DB" -tAc "select md5(string_agg(x::text, ',' order by x::text)) from (select row(service_id, module, active)::text from public.service_entitlements union all select row(id, name, active)::text from public.services) x")
[ -n "$PRED" ] && [ "$PRED" = "$PO" ] && echo "ok   nároky a servisy se nezměnily" || { echo "FAIL data se změnila"; chyb=$((chyb+1)); }
rm -f /tmp/owner-edge.$$
[ $chyb -eq 0 ] && echo "owner_edge_opravneni: vše prošlo" || { echo "owner_edge_opravneni: $chyb chyb"; exit 1; }
