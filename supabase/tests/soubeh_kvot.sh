#!/bin/bash
# Souběžné požadavky nepřetáhnou kvóty (SMS, členové, pobočky).
# Spouští se proti LOKÁLNÍ testovací DB se všemi migracemi, nikdy proti produkci:
#   PSQL="psql -h ... -p ... -U postgres -d jobi_t" supabase/tests/soubeh_kvot.sh
set -u
: "${PSQL:?Nastav PSQL na příkaz psql k lokální testovací DB}"
q() { PGOPTIONS='--client-min-messages=warning' $PSQL -qAtX -v ON_ERROR_STOP=1 -c "$1"; }
SID=c0000000-0000-0000-0000-00000000000c
N=12
chyba=0

uklid() {
  q "set session_replication_role = replica;
     delete from public.sms_rezervace where service_id = '$SID';
     delete from public.service_memberships where service_id = '$SID';
     delete from public.branches where service_id = '$SID';
     delete from public.service_entitlements where service_id = '$SID';
     delete from public.services where id = '$SID';
     delete from auth.users where email like 'soubeh-%@example.com';" >/dev/null
}
uklid
q "insert into auth.users (id, email) select ('d0000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid, 'soubeh-' || i || '@example.com' from generate_series(1, $N) i;
   insert into public.services (id, name) values ('$SID', 'Souběh');
   insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
     ('$SID', 'access', now() + interval '30 days', null, 'faktura'),
     ('$SID', 'sms', now() + interval '30 days', 5, 'faktura'),
     ('$SID', 'members', now() + interval '30 days', 3, 'faktura'),
     ('$SID', 'branches', now() + interval '30 days', 3, 'faktura');" >/dev/null

over() { if [ "$2" = "$3" ]; then echo "ok  $1 ($2)"; else echo "FAIL $1: čekal jsem $3, je $2"; chyba=1; fi; }

# SMS: 12 souběžných rezervací po 1 segmentu, strop 5.
for i in $(seq 1 $N); do
  q "select public.sms_rezervuj('$SID', 1, 'soubeh-$i')->>'vysledek'" > /dev/null 2>&1 &
done; wait
over "SMS: souběžně rezervováno nejvýš 5" "$(q "select count(*) from public.sms_rezervace where service_id = '$SID' and stav = 'rezervovano'")" 5
# Stejný klíč 12× souběžně = jedna rezervace.
q "delete from public.sms_rezervace where service_id = '$SID'" >/dev/null
for i in $(seq 1 $N); do
  q "select public.sms_rezervuj('$SID', 1, 'stejny-klic')->>'vysledek'" > /dev/null 2>&1 &
done; wait
over "SMS: stejný klíč souběžně = 1 rezervace" "$(q "select count(*) from public.sms_rezervace where service_id = '$SID'")" 1

# Členové: 12 souběžných vložení, limit 3 aktivní (root je skrytý a nepočítá se).
for i in $(seq 1 $N); do
  q "insert into public.service_memberships (service_id, user_id, role) values ('$SID', 'd0000000-0000-0000-0000-$(printf %012d $i)', 'member')" > /dev/null 2>&1 &
done; wait
over "Členové: souběžně nejvýš 3 aktivní" "$(q "select count(*) from public.service_memberships where service_id = '$SID' and not skryty and not pozastaveno")" 3

# Pobočky: 12 souběžných vložení, limit 3 (výchozí pobočka už jedna je).
for i in $(seq 1 $N); do
  q "insert into public.branches (service_id, name) values ('$SID', 'P$i')" > /dev/null 2>&1 &
done; wait
over "Pobočky: souběžně nejvýš 3 aktivní" "$(q "select count(*) from public.branches where service_id = '$SID' and not pozastavena")" 3

uklid
exit $chyba
