#!/usr/bin/env bash
# Integrační test Ekonomiky přes REST API lokálního stacku (stejná cesta jako Owner v prohlížeči:
# PostgREST + RLS + triggery). Jen lokální stack (scripts/owner-lokalne.sh), nikdy produkce.
#
#   supabase/tests/owner_ekonomika_integrace.sh          # test + úklid
#   supabase/tests/owner_ekonomika_integrace.sh --nechat # data nechá pro vizuální kontrolu (port 1441)
#
# Testovací řádky mají v názvu/označení prefix „ITEST“ a úklid maže jen je.
set -uo pipefail
cd "$(dirname "$0")/../.."
ENVV=$(npx -y supabase@2 status -o env 2>/dev/null)
API=$(echo "$ENVV" | grep '^API_URL=' | cut -d'"' -f2); ANON=$(echo "$ENVV" | grep '^ANON_KEY=' | cut -d'"' -f2)
case "$API" in http://127.0.0.1:*|http://localhost:*) ;; *) echo "Jen lokální stack." >&2; exit 1;; esac
DB="postgresql://postgres:postgres@127.0.0.1:54322/postgres"
q() { psql "$DB" -qtAc "$1"; }
TR=$(scripts/owner-lokalni-session.sh root@test.local); TV=$(scripts/owner-lokalni-session.sh vlastnik@test.local)
SA=11111111-0000-0000-0000-000000000001; SB=11111111-0000-0000-0000-000000000002
KAT_SMS=$(q "select id from naklady_kategorie where kod = 'sms'"); KAT_DB=$(q "select id from naklady_kategorie where kod = 'databaze'"); KAT_SW=$(q "select id from naklady_kategorie where kod = 'software'")
DNES=$(date +%F); MES=$(date +%Y-%m); KONEC=$(date -v+1m -v1d -v-1d +%F 2>/dev/null || date -d "$(date +%Y-%m-01) +1 month -1 day" +%F)
chyb=0; T=/tmp/owner-ek.$$
uklid() {
  psql "$DB" -q -c "begin;
    delete from provize_prijmy where vyuctovani_id in (select id from provize_vyuctovani where oznaceni like 'ITEST%');
    delete from provize_vyuctovani where oznaceni like 'ITEST%';
    delete from naklady_audit where naklad_id in (select id from naklady where nazev like 'ITEST%');
    delete from naklady where nazev like 'ITEST%';
    delete from naklady_pravidelne where nazev like 'ITEST%';
    delete from naklady_dodavatele where nazev like 'ITEST%';
    delete from platby_casti where service_id = '$SA' and obdobi = '2025-01';
    delete from platby where service_id = '$SA' and obdobi in ('2025-01', '2025-02');
    delete from platby_audit where service_id = '$SA' and obdobi in ('2025-01', '2025-02');
    commit;" >/dev/null
}
# volání: popis, token, metoda, cesta, tělo, očekávaný kód (regex), [vzor v odpovědi]
rest() {
  local kod; kod=$(curl -s -o $T -w "%{http_code}" -X "$3" "$API/rest/v1/$4" -H "apikey: $ANON" -H "Authorization: Bearer $2" \
    -H "Content-Type: application/json" -H "Prefer: return=representation" ${5:+-d "$5"})
  if [[ "$kod" =~ ^($6)$ ]] && { [ -z "${7:-}" ] || grep -q "$7" $T; }; then echo "ok   $1 → $kod"; else echo "FAIL $1 → $kod $(head -c 200 $T)"; chyb=$((chyb+1)); fi
}
over() { if [ "$2" = "$3" ]; then echo "ok   $1 ($2)"; else echo "FAIL $1: čekal jsem $3, je $2"; chyb=$((chyb+1)); fi; }
id() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);process.stdout.write(String((Array.isArray(j)?j[0]:j).id))})' < $T; }
uklid

echo "── Náklady"
K1="ITEST-$(date +%s)-czk"
rest "přidat náklad v Kč" "$TR" POST naklady "{\"nazev\":\"ITEST Supabase\",\"kategorie_id\":\"$KAT_DB\",\"stav\":\"uhrazeny\",\"castka\":650,\"mena\":\"CZK\",\"castka_czk\":650,\"kurz_zdroj\":\"czk\",\"uhrazeno\":\"$DNES\",\"obdobi_od\":\"$MES-01\",\"obdobi_do\":\"$KONEC\",\"klic\":\"$K1\"}" 201
N_CZK=$(id)
rest "dvojklik (stejný klíč) nevytvoří druhý" "$TR" POST naklady "{\"nazev\":\"ITEST Supabase\",\"kategorie_id\":\"$KAT_DB\",\"stav\":\"uhrazeny\",\"castka\":650,\"mena\":\"CZK\",\"castka_czk\":650,\"kurz_zdroj\":\"czk\",\"uhrazeno\":\"$DNES\",\"obdobi_od\":\"$MES-01\",\"obdobi_do\":\"$KONEC\",\"klic\":\"$K1\"}" 409 "klic"
over "jeden řádek pro klíč" "$(q "select count(*) from naklady where klic = '$K1'")" 1
rest "USD s kurzem ČNB (25 × 23,42)" "$TR" POST naklady "{\"nazev\":\"ITEST Cloudflare USD\",\"kategorie_id\":\"$KAT_DB\",\"stav\":\"uhrazeny\",\"castka\":25,\"mena\":\"USD\",\"castka_czk\":585.5,\"kurz\":23.42,\"kurz_zdroj\":\"cnb\",\"kurz_datum\":\"$DNES\",\"uhrazeno\":\"$DNES\",\"obdobi_od\":\"$MES-01\",\"obdobi_do\":\"$KONEC\",\"klic\":\"ITEST-$(date +%s)-usd\"}" 201
rest "EUR podle výpisu banky (19 EUR = 478,13 Kč)" "$TR" POST naklady "{\"nazev\":\"ITEST Hetzner EUR\",\"kategorie_id\":\"$KAT_DB\",\"stav\":\"uhrazeny\",\"castka\":19,\"mena\":\"EUR\",\"castka_czk\":478.13,\"kurz\":25.164737,\"kurz_zdroj\":\"banka\",\"uhrazeno\":\"$DNES\",\"obdobi_od\":\"$MES-01\",\"obdobi_do\":\"$KONEC\",\"klic\":\"ITEST-$(date +%s)-eur\"}" 201
rest "cizí měna bez zdroje kurzu odmítnuta" "$TR" POST naklady "{\"nazev\":\"ITEST bez kurzu\",\"kategorie_id\":\"$KAT_DB\",\"stav\":\"uhrazeny\",\"castka\":19,\"mena\":\"EUR\",\"castka_czk\":478,\"uhrazeno\":\"$DNES\",\"obdobi_od\":\"$MES-01\",\"obdobi_do\":\"$KONEC\"}" 400 "check"
rest "roční licence 99 USD rozpočítaná na 12 měsíců" "$TR" POST naklady "{\"nazev\":\"ITEST Apple Developer\",\"kategorie_id\":\"$KAT_SW\",\"stav\":\"uhrazeny\",\"castka\":99,\"mena\":\"USD\",\"castka_czk\":2318.58,\"kurz\":23.42,\"kurz_zdroj\":\"cnb\",\"uhrazeno\":\"$DNES\",\"obdobi_od\":\"$MES-01\",\"obdobi_do\":\"$(date -v+11m -v1d +%Y-%m)-28\",\"rozpocitat\":true,\"klic\":\"ITEST-$(date +%s)-rok\"}" 201
rest "přímý náklad ztrátového servisu" "$TR" POST naklady "{\"nazev\":\"ITEST Rezervované číslo – Test A\",\"kategorie_id\":\"$KAT_SMS\",\"stav\":\"uhrazeny\",\"castka\":2400,\"mena\":\"CZK\",\"castka_czk\":2400,\"kurz_zdroj\":\"czk\",\"uhrazeno\":\"$DNES\",\"obdobi_od\":\"$MES-01\",\"obdobi_do\":\"$KONEC\",\"service_id\":\"$SA\",\"klic\":\"ITEST-$(date +%s)-prim\"}" 201
rest "oprava uhrazeného bez důvodu odmítnuta" "$TR" PATCH "naklady?id=eq.$N_CZK" '{"castka":700,"castka_czk":700}' 400 "důvod"
rest "oprava uhrazeného s důvodem" "$TR" PATCH "naklady?id=eq.$N_CZK" '{"castka":700,"castka_czk":700,"oprava_duvod":"ITEST faktura měla 700"}' 200
over "audit opravy: původní 650, nové 700, důvod" "$(q "select (puvodni->>'castka')::numeric::int || '>' || (nove->>'castka')::numeric::int || ':' || duvod from naklady_audit where naklad_id = '$N_CZK' and akce = 'opraven'")" "650>700:ITEST faktura měla 700"
rest "smazat náklad nejde (jen storno)" "$TR" DELETE "naklady?id=eq.$N_CZK" "" "401|403"

echo "── Pravidelný náklad (variabilní USD) → očekávaná položka → potvrzení"
rest "šablona Twilio" "$TR" POST naklady_pravidelne "{\"nazev\":\"ITEST Twilio\",\"kategorie_id\":\"$KAT_SMS\",\"perioda\":\"mesic\",\"druh_castky\":\"variabilni\",\"mena\":\"USD\",\"dalsi_platba\":\"$DNES\"}" 201
P_ID=$(id)
rest "připravit očekávané" "$TR" POST rpc/naklady_pripravit_ocekavane "{\"p_do\":\"$DNES\"}" 200
over "vznikla jedna očekávaná položka bez částky" "$(q "select count(*) || ':' || coalesce(max(castka)::text, 'null') || ':' || max(stav) from naklady where pravidelny_id = '$P_ID'")" "1:null:ocekavany"
rest "opakované připravení nic nezdvojí" "$TR" POST rpc/naklady_pripravit_ocekavane "{\"p_do\":\"$DNES\"}" 200
over "pořád jedna položka" "$(q "select count(*) from naklady where pravidelny_id = '$P_ID'")" 1
O_ID=$(q "select id from naklady where pravidelny_id = '$P_ID'")
rest "potvrdit skutečnost 158,40 USD kurzem ČNB" "$TR" PATCH "naklady?id=eq.$O_ID" "{\"stav\":\"uhrazeny\",\"castka\":158.4,\"castka_czk\":3709.73,\"kurz\":23.42,\"kurz_zdroj\":\"cnb\",\"kurz_datum\":\"$DNES\",\"uhrazeno\":\"$DNES\"}" 200
over "audit potvrzení" "$(q "select akce from naklady_audit where naklad_id = '$O_ID' order by at desc limit 1")" uhrazen
over "šablona posunula další platbu o měsíc" "$(q "select dalsi_platba = (date '$DNES' + interval '1 month')::date from naklady_pravidelne where id = '$P_ID'")" t

echo "── Provize"
V_ID=$(q "insert into provize_vyuctovani (service_id, oznaceni, pocet, soucet_zaklad, soucet_provize, vyplaceno_at) values ('$SB', 'ITEST 11/2026', 3, 6000, 600, now()) returning id")
rest "částečné přijetí 300 Kč na účet" "$TR" POST provize_prijmy "{\"vyuctovani_id\":$V_ID,\"prijato\":\"$DNES\",\"castka\":300,\"zdroj\":\"ucet\",\"klic\":\"ITEST-$(date +%s)-pr1\"}" 201
PR1=$(id)
rest "přepsat částku zápisu nejde" "$TR" PATCH "provize_prijmy?id=eq.$PR1" '{"castka":350}' 400 "přepsat"
rest "chybný zápis 250 Kč" "$TR" POST provize_prijmy "{\"vyuctovani_id\":$V_ID,\"prijato\":\"$DNES\",\"castka\":250,\"zdroj\":\"hotove\",\"klic\":\"ITEST-$(date +%s)-pr2\"}" 201
PR2=$(id)
rest "zrušení bez důvodu odmítnuto" "$TR" PATCH "provize_prijmy?id=eq.$PR2" "{\"zruseno_at\":\"$(date -u +%FT%TZ)\"}" 400 "check"
rest "zrušení s důvodem" "$TR" PATCH "provize_prijmy?id=eq.$PR2" "{\"zruseno_at\":\"$(date -u +%FT%TZ)\",\"zruseno_duvod\":\"ITEST patřilo jinému vyúčtování\"}" 200
rest "zbytek 300 Kč" "$TR" POST provize_prijmy "{\"vyuctovani_id\":$V_ID,\"prijato\":\"$DNES\",\"castka\":300,\"zdroj\":\"ucet\",\"klic\":\"ITEST-$(date +%s)-pr3\"}" 201
over "přijato celkem bez zrušeného = vyúčtováno" "$(q "select sum(castka)::int from provize_prijmy where vyuctovani_id = $V_ID and zruseno_at is null")" 600
rest "zdroj faktura bez faktury odmítnut" "$TR" POST provize_prijmy "{\"vyuctovani_id\":$V_ID,\"prijato\":\"$DNES\",\"castka\":1,\"zdroj\":\"faktura\"}" 400 "check"
over "značka vyplaceno zůstala netknutá" "$(q "select vyplaceno_at is not null from provize_vyuctovani where id = $V_ID")" t

echo "── Platby: částečná platba a oprava chybné platby"
rest "část 400 Kč za 2025-01" "$TR" POST rpc/owner_platba_cast "{\"p_service_id\":\"$SA\",\"p_obdobi\":\"2025-01\",\"p_castka\":400,\"p_prijato\":\"2025-01-10\",\"p_poznamka\":null,\"p_klic\":\"ITEST-$(date +%s)-c1\"}" 200 '"zbyva" *: *590'
over "měsíc po části není zaplacený" "$(q "select count(*) from platby where service_id = '$SA' and obdobi = '2025-01'")" 0
rest "doplatek 590 Kč" "$TR" POST rpc/owner_platba_cast "{\"p_service_id\":\"$SA\",\"p_obdobi\":\"2025-01\",\"p_castka\":590,\"p_prijato\":\"2025-01-25\",\"p_poznamka\":null,\"p_klic\":\"ITEST-$(date +%s)-c2\"}" 200 '"zaplaceno" *: *true'
over "měsíc zaplacený součtem" "$(q "select castka::int from platby where service_id = '$SA' and obdobi = '2025-01'")" 990
rest "chybná platba 2025-02 (Původní evidence)" "$TR" POST platby "{\"service_id\":\"$SA\",\"obdobi\":\"2025-02\",\"castka\":9900}" 201
rest "oprava bez důvodu odmítnuta" "$TR" POST rpc/owner_oprav_platbu "{\"p_service_id\":\"$SA\",\"p_obdobi\":\"2025-02\",\"p_castka\":990,\"p_zaplaceno\":null,\"p_duvod\":\"\",\"p_klic\":\"ITEST-$(date +%s)-o0\"}" 400 "důvod"
rest "oprava 9 900 → 990 s důvodem" "$TR" POST rpc/owner_oprav_platbu "{\"p_service_id\":\"$SA\",\"p_obdobi\":\"2025-02\",\"p_castka\":990,\"p_zaplaceno\":null,\"p_duvod\":\"ITEST překlep o nulu\",\"p_klic\":\"ITEST-$(date +%s)-o1\"}" 200
over "audit opravy" "$(q "select (puvodni->>'castka') || '>' || (nove->>'castka') || ':' || duvod from platby_audit where service_id = '$SA' and obdobi = '2025-02' and zdroj = 'oprava'")" "9900>990:ITEST překlep o nulu"
rest "vlastník: oprava platby odmítnuta" "$TV" POST rpc/owner_oprav_platbu "{\"p_service_id\":\"$SA\",\"p_obdobi\":\"2025-02\",\"p_castka\":1,\"p_zaplaceno\":null,\"p_duvod\":\"cizí\",\"p_klic\":\"ITEST-$(date +%s)-o2\"}" "400|401|403" "majitel"
rest "vlastník: audit plateb nevidí" "$TV" GET "platby_audit?select=id&limit=1" "" 200 '^\[\]$'

echo "── Neoprávnění"
rest "vlastník servisu: náklady nevidí (RLS → prázdné)" "$TV" GET "naklady?select=id&nazev=like.ITEST*" "" 200 '^\[\]$'
rest "vlastník servisu: přidat náklad nesmí" "$TV" POST naklady "{\"nazev\":\"ITEST cizí\",\"kategorie_id\":\"$KAT_DB\",\"obdobi_od\":\"$DNES\",\"obdobi_do\":\"$DNES\"}" "401|403" "row-level security"
rest "vlastník servisu: připravit očekávané nesmí" "$TV" POST rpc/naklady_pripravit_ocekavane "{}" "400|401|403" "majitel"
rest "vlastník servisu: zapsat přijetí provize nesmí" "$TV" POST provize_prijmy "{\"vyuctovani_id\":$V_ID,\"prijato\":\"$DNES\",\"castka\":1,\"zdroj\":\"ucet\"}" "401|403"
rest "vlastník servisu: audit nevidí" "$TV" GET "naklady_audit?select=id&limit=1" "" 200 '^\[\]$'
rest "anon: náklady" "$ANON" GET "naklady?select=id&limit=1" "" "401|403"
rest "anon: spotřeba servisů" "$ANON" POST rpc/owner_spotreba_servisu "{\"p_od\":\"$MES-01\",\"p_do\":\"$DNES\"}" "401|403"
rest "vlastník: spotřeba všech servisů" "$TV" POST rpc/owner_spotreba_servisu "{\"p_od\":\"$MES-01\",\"p_do\":\"$DNES\"}" "400|401|403" "majitel"
over "po odmítnutých zápisech žádný cizí řádek" "$(q "select count(*) from naklady where nazev = 'ITEST cizí'")" 0

rm -f $T
[ "${1:-}" = "--nechat" ] && echo "(data ITEST ponechána pro vizuální kontrolu; úklid: spusťte bez --nechat)" || uklid
[ $chyb -eq 0 ] && echo "owner_ekonomika_integrace: vše prošlo" || { echo "owner_ekonomika_integrace: $chyb chyb"; exit 1; }
