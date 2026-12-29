#!/bin/bash
# Souběh stažení z fronty s vyzvednutím telefonem: zpráva je buď stažená, nebo
# vydaná telefonu, nikdy obojí. A jedna náhrada na zprávu i při více oknech.
# Spouští se proti LOKÁLNÍ testovací DB, nikdy proti produkci:
#   PSQL="psql -h ... -p ... -U postgres -d jobi_t" supabase/tests/soubeh_sms_zachrana.sh
set -u
: "${PSQL:?Nastav PSQL na příkaz psql k lokální testovací DB}"
q() { PGOPTIONS='--client-min-messages=warning -c request.jwt.claim.role=service_role' $PSQL -qAtX -v ON_ERROR_STOP=1 -c "$1"; }
N=30
S=5e000000-0000-0000-0000-000000000001
U=5e000000-0000-0000-0000-0000000000a1
KLIC=$(printf 'k%.0s' $(seq 1 64))
TMP=$(mktemp -d)
chyba=0
over() { if [ "$2" = "$3" ]; then echo "ok  $1 ($2)"; else echo "FAIL $1: čekal jsem $3, je $2"; chyba=1; fi; }
uklid() {
  q "set session_replication_role = replica;
     delete from public.sms_brana_fronta where service_id = '$S';
     delete from public.sms_brany where service_id = '$S';
     delete from public.sms_rezervace where service_id = '$S';
     delete from public.sms_messages where conversation_id = '$S';
     delete from public.sms_conversations where service_id = '$S';
     delete from public.service_entitlements where service_id = '$S';
     delete from public.service_memberships where service_id = '$S';
     delete from public.services where id = '$S';
     delete from auth.users where id = '$U';" >/dev/null
}
uklid
q "insert into auth.users (id, email) values ('$U', 'soubeh-zachrana@example.com');
   insert into public.services (id, name) values ('$S', 'Souběh záchrana');
   insert into public.service_memberships (service_id, user_id, role) values ('$S', '$U', 'owner');
   insert into public.service_entitlements (service_id, module, active, quota, zdroj) select '$S', m, true, null, 'rucne' from unnest(array['access', 'sms']) m
     on conflict (service_id, module) do update set active = true, quota = null, valid_until = null;
   insert into public.sms_brany (service_id, cislo, token_otisk) values ('$S', '+420601000072', public._sms_brana_otisk('$KLIC'));
   insert into public.sms_conversations (id, service_id, customer_phone) values ('$S', '$S', '+420609000003');
   insert into public.sms_messages (id, conversation_id, direction, body, status, twilio_sid)
   select ('5e000000-0000-0000-0001-' || lpad(i::text, 12, '0'))::uuid, '$S', 'outbound', 'x', 'accepted',
          public.sms_brana_zarad('$S', '+420601000072', '+420609000003', 'x', gen_random_uuid()) ->> 'sid' from generate_series(1, $N) i;" >/dev/null || exit 1

for i in $(seq 1 $N); do
  q "select set_config('request.jwt.claims', '{\"sub\":\"$U\",\"role\":\"authenticated\"}', false), set_config('request.jwt.claim.sub', '$U', false);
     select 'V ' || public.sms_brana_stahni('5e000000-0000-0000-0001-$(printf %012d $i)')" 2>&1 | grep -E '^V|ERROR' > "$TMP/s$i" &
  [ $((i % 3)) = 0 ] && q "select jsonb_array_length(public.sms_brana_vyzvedni('$KLIC', true) -> 'zpravy')" > "$TMP/t$i" 2>&1 &
done; wait
stazeno=$(cat "$TMP"/s* | grep -c '^V stazeno')
nejde=$(cat "$TMP"/s* | grep -c '^V nejde')
vydano=$(cat "$TMP"/t* | awk '{n += $1} END {print n + 0}')
echo "    staženo $stazeno, vydáno telefonu $vydano"
over "Každé stažení dostalo odpověď" $((stazeno + nejde)) $N
over "Stažená se telefonu nevydá" "$(q "select count(*) from public.sms_brana_fronta where service_id = '$S' and stav = 'propadlo'")" "$stazeno"
over "Vydaná se nestáhne" "$(q "select count(*) from public.sms_brana_fronta where service_id = '$S' and stav = 'vydano'")" "$vydano"
over "Chat odpovídá frontě" "$(q "select count(*) from public.sms_messages m join public.sms_brana_fronta f on f.sid = m.twilio_sid where f.service_id = '$S' and (f.stav = 'propadlo') = (m.status = 'canceled')")" $N

for i in $(seq 1 12); do
  q "select public.sms_rezervuj('$S', 1, 'nahrada:soubeh', 0, 'chat', $([ $((i % 2)) = 0 ] && echo true || echo false)) ->> 'vysledek'" > "$TMP/r$i" 2>&1 &
done; wait
over "Náhradu pošle jen jeden požadavek" "$(cat "$TMP"/r* | grep -c '^rezervovano')" 1
over "Ostatní vědí, že už probíhá" "$(cat "$TMP"/r* | grep -c '^probiha')" 11

uklid; rm -rf "$TMP"
[ $chyba = 0 ] && echo "soubeh_sms_zachrana: vše prošlo" || { echo "soubeh_sms_zachrana: SELHALO"; exit 1; }
