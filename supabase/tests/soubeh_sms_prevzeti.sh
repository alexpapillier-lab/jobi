#!/bin/bash
# Potvrzené převzetí SMS v souběhu: jednu zprávu smí odeslat nejvýš jeden, i když
# se telefon ptá dvakrát naráz, odpověď se ztratí nebo obsluha zprávu mezitím stáhne.
# Spouští se proti LOKÁLNÍ testovací DB, nikdy proti produkci:
#   PSQL="psql -h ... -p ... -U postgres -d jobi_t" supabase/tests/soubeh_sms_prevzeti.sh
set -u
: "${PSQL:?Nastav PSQL na příkaz psql k lokální testovací DB}"
q() { PGOPTIONS='--client-min-messages=warning -c request.jwt.claim.role=service_role' $PSQL -qAtX -v ON_ERROR_STOP=1 -c "$1"; }
N=24
S=5f000000-0000-0000-0000-000000000001
U=5f000000-0000-0000-0000-0000000000a1
B=5f000000-0000-0000-0000-0000000000f1
KLIC=$(printf 'z%.0s' $(seq 1 64))
TMP=$(mktemp -d)
chyba=0
over() { if [ "$2" = "$3" ]; then echo "ok  $1 ($2)"; else echo "FAIL $1: čekal jsem $3, je $2"; chyba=1; fi; }
F() { printf "5f000000-0000-0000-000$1-%012d" "$2"; }   # id ve frontě: sada, pořadí
M() { printf "5f000000-0000-0000-001$1-%012d" "$2"; }   # id v chatu
JAKO="select set_config('request.jwt.claims', '{\"sub\":\"$U\",\"role\":\"authenticated\"}', false), set_config('request.jwt.claim.sub', '$U', false);"
uklid() {  # všechny tabulky se service_id (servis si zakládá pobočku, sklad…), ať jde test pustit znovu
  q "set session_replication_role = replica;
     delete from public.sms_messages where conversation_id = '$S';
     do \$\$ declare t text; begin
       for t in select c.table_name from information_schema.columns c join information_schema.tables x using (table_schema, table_name)
                 where c.table_schema = 'public' and c.column_name = 'service_id' and x.table_type = 'BASE TABLE' loop
         execute format('delete from public.%I where service_id = %L', t, '$S');
       end loop; end \$\$;
     delete from public.services where id = '$S';
     delete from auth.users where id = '$U';" >/dev/null
}
sada() {  # sada, počet
  q "insert into public.sms_brana_fronta (id, service_id, brana_id, rezervace_id, sid, telefon, text)
     select ('5f000000-0000-0000-000$1-' || lpad(i::text, 12, '0'))::uuid, '$S', '$B', gen_random_uuid(), 'iph_soubeh_$1_' || i, '+420609000004', 'x' from generate_series(1, $2) i;
     insert into public.sms_messages (id, conversation_id, direction, body, status, twilio_sid)
     select ('5f000000-0000-0000-001$1-' || lpad(i::text, 12, '0'))::uuid, '$S', 'outbound', 'x', 'accepted', 'iph_soubeh_$1_' || i from generate_series(1, $2) i;" >/dev/null || chyba=1
}
stav() { q "select stav from public.sms_brana_fronta where id = '$1'"; }
# Počká, až transakce na pozadí drží zámek (její spojení je „idle/active“ s pg_sleep).
drzi() { for _ in $(seq 1 100); do [ "$(q "select count(*) from pg_stat_activity where query like '%/*$1*/%' and wait_event = 'PgSleep'")" = 1 ] && return; sleep 0.05; done; echo "FAIL $1: transakce se nerozběhla"; chyba=1; }
uklid
q "insert into auth.users (id, email) values ('$U', 'soubeh-prevzeti@example.com');
   insert into public.services (id, name) values ('$S', 'Souběh převzetí');
   insert into public.service_memberships (service_id, user_id, role) values ('$S', '$U', 'owner');
   insert into public.service_entitlements (service_id, module, active, quota, zdroj) select '$S', m, true, null, 'rucne' from unnest(array['access', 'sms']) m
     on conflict (service_id, module) do update set active = true, quota = null, valid_until = null;
   insert into public.sms_brany (id, service_id, cislo, token_otisk) values ('$B', '$S', '+420601000073', public._sms_brana_otisk('$KLIC'));
   insert into public.sms_conversations (id, service_id, customer_phone) values ('$S', '$S', '+420609000004');" >/dev/null || exit 1

# 1. Souběžné dotazy (i ztracené odpovědi): všechny dostanou tutéž nabídku a nic se nevydá.
sada 1 3
for i in $(seq 1 10); do q "select string_agg(x ->> 'id', ',' order by x ->> 'id') from jsonb_array_elements(public.sms_brana_vyzvedni2('$KLIC', true, '1.1') -> 'zpravy') x" > "$TMP/a$i" 2>&1 & done; wait
over "Souběžné dotazy dostanou stejnou nabídku" "$(cat "$TMP"/a* | sort -u)" "$(F 1 1),$(F 1 2),$(F 1 3)"
over "Nabídka nic nevydá" "$(q "select count(*) from public.sms_brana_fronta where service_id = '$S' and stav = 'ceka' and vydano_at is null and nabidnuto_at is not null")" 3

# 2. Souběžná potvrzení téhož telefonu v různém pořadí: stejná odpověď, žádný deadlock.
for i in $(seq 1 20); do
  [ $((i % 2)) = 0 ] && ids="'$(F 1 1)','$(F 1 2)','$(F 1 3)'" || ids="'$(F 1 3)','$(F 1 2)','$(F 1 1)'"
  q "select public.sms_brana_prevzato('$KLIC', array[$ids]::uuid[])" > "$TMP/b$i" 2>&1 &
done; wait
over "Opakované potvrzení vrací totéž" "$(cat "$TMP"/b* | sort | uniq -c | awk '{print $1}')" 20
over "Potvrzené se znovu nenabídnou" "$(q "select jsonb_array_length(public.sms_brana_vyzvedni2('$KLIC', true, '1.1') -> 'zpravy')")" 0

# 3. Stažení mezi nabídkou a potvrzením: buď telefon, nebo obsluha.
sada 2 $N
for i in $(seq 1 $N); do
  q "$JAKO select 'V ' || public.sms_brana_stahni('$(M 2 $i)')" 2>&1 | grep -E '^V|ERROR' > "$TMP/s$i" &
  q "select 'V ' || jsonb_array_length(public.sms_brana_prevzato('$KLIC', array['$(F 2 $i)']::uuid[]))" 2>&1 | grep -E '^V|ERROR' > "$TMP/p$i" &
done; wait
spatne=0; stazeno=0
for i in $(seq 1 $N); do
  case "$(cat "$TMP/s$i")/$(cat "$TMP/p$i")/$(stav "$(F 2 $i)")" in
    "V stazeno/V 0/propadlo") stazeno=$((stazeno + 1)) ;;
    "V nejde/V 1/vydano") ;;
    *) spatne=$((spatne + 1)); cat "$TMP/s$i" "$TMP/p$i" ;;
  esac
done
echo "    staženo $stazeno, převzato $((N - stazeno - spatne))"
over "Stažení proti potvrzení: vždy právě jeden" $spatne 0

# 4. Stará a nová cesta naráz: zprávu smí odeslat jen jedna.
sada 3 $N
for i in $(seq 1 $N); do
  q "select x ->> 'id' from jsonb_array_elements(public.sms_brana_vyzvedni('$KLIC', true) -> 'zpravy') x" > "$TMP/v$i" 2>&1 &
  q "select jsonb_array_elements_text(public.sms_brana_prevzato('$KLIC', array['$(F 3 $i)']::uuid[]))" > "$TMP/w$i" 2>&1 &
done; wait
over "Svolení dostala každá zpráva nejvýš jednou" "$(cat "$TMP"/v* "$TMP"/w* | sort | uniq -d | wc -l | tr -d ' ')" 0
over "Svolení odpovídají frontě" "$(cat "$TMP"/v* "$TMP"/w* | grep -c '^5f')" "$(q "select count(*) from public.sms_brana_fronta where sid like 'iph_soubeh_3_%' and stav = 'vydano'")"

# 5. Přesně dané pořadí: jedna strana drží nedokončenou transakci, druhá na ni čeká.
sada 4 5
q "begin; $JAKO select public.sms_brana_stahni('$(M 4 1)') /*drzi1*/; select pg_sleep(1.5) /*drzi1*/; commit" >/dev/null 2>&1 & drzi drzi1
over "Stažení dřív: potvrzení počká a zprávu nedostane" "$(q "select public.sms_brana_prevzato('$KLIC', array['$(F 4 1)']::uuid[])")" "[]"; wait
q "begin; select public.sms_brana_prevzato('$KLIC', array['$(F 4 2)']::uuid[]); select pg_sleep(1.5) /*drzi2*/; commit" >/dev/null 2>&1 & drzi drzi2
over "Potvrzení dřív: stažení počká a neprojde" "$(q "$JAKO select 'V ' || public.sms_brana_stahni('$(M 4 2)')" | grep '^V')" "V nejde"; wait
q "update public.sms_brana_fronta set created_at = now() - interval '2 hours' + interval '2 seconds' where id = '$(F 4 3)'" >/dev/null
q "begin; select public.sms_brana_prevzato('$KLIC', array['$(F 4 3)']::uuid[]); select pg_sleep(3.5) /*drzi3*/; commit" >/dev/null 2>&1 & drzi drzi3
sleep 2.2; q "select public.sms_brana_uklid()" >/dev/null; wait
over "Úklid převzatou po dvou hodinách nezruší" "$(stav "$(F 4 3)")" vydano

# 6. Odpojení telefonu si přečetlo „čeká“ těsně před potvrzením: nesmí z toho být „jistě neodešla“.
q "begin; select public.sms_brana_prevzato('$KLIC', array['$(F 4 4)']::uuid[]); select pg_sleep(1.5) /*drzi4*/; commit" > "$TMP/o" 2>&1 & drzi drzi4
q "$JAKO select public.sms_brana_odpoj('$S')" >/dev/null; wait
over "Telefon zprávu před odpojením převzal" "$(grep -c "$(F 4 4)" "$TMP/o")" 1
over "Převzatá je po odpojení nejistá" "$(stav "$(F 4 4)") $(q "select chyba_kod from public.sms_messages where id = '$(M 4 4)'")" "nejiste iphone_nejiste"
over "Nepřevzatá po odpojení propadla" "$(stav "$(F 4 5)")" propadlo

uklid; rm -rf "$TMP"
[ $chyba = 0 ] && echo "soubeh_sms_prevzeti: vše prošlo" || { echo "soubeh_sms_prevzeti: SELHALO"; exit 1; }
