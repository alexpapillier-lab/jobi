#!/bin/bash
# Souběžné platby téže zakázky ze dvou a více zařízení (migrace
# 20270123100000_eet_platby_soubeh.sql): všechna okna se otevřela při
# „zaplaceno 0“, projít smí jen jedna platba a vznikne jen jedna tržba EET.
# Spouští se proti LOKÁLNÍ testovací DB se všemi migracemi, nikdy proti produkci:
#   PSQL="psql -h ... -p ... -U postgres -d jobi_t" supabase/tests/soubeh_plateb.sh
set -u
: "${PSQL:?Nastav PSQL na příkaz psql k lokální testovací DB}"
q() { PGOPTIONS='--client-min-messages=warning' $PSQL -qAtX -v ON_ERROR_STOP=1 -c "$1"; }
SID=ef200000-0000-4000-8000-00000000000a
UID_=00000000-0000-0000-0000-0000000eea01
POK=ef200000-0000-4000-8000-0000000000c1
T1=ef200000-0000-4000-8000-0000000000d1
T2=ef200000-0000-4000-8000-0000000000d2
N=8
chyba=0

uklid() {
  q "set session_replication_role = replica;
     delete from public.eet_trzby where service_id = '$SID';
     delete from public.eet_jednotky where nastaveni_id in (select id from public.eet_nastaveni where service_id = '$SID');
     delete from public.eet_nastaveni where service_id = '$SID';
     delete from public.pokladna_pohyby where service_id = '$SID';
     delete from public.pokladny where service_id = '$SID';
     delete from public.tickets where service_id = '$SID';
     delete from public.service_memberships where service_id = '$SID';
     delete from public.service_entitlements where service_id = '$SID';
     delete from public.services where id = '$SID';
     delete from auth.users where id = '$UID_';" >/dev/null
}
uklid
q "insert into auth.users (id, email) values ('$UID_', 'soubeh-platby@example.com');
   set session_replication_role = replica;
   insert into public.services (id, name, active) values ('$SID', 'Souběh plateb', true);
   insert into public.service_entitlements (service_id, module, zdroj) values ('$SID', 'access', 'rucne');
   insert into public.service_memberships (service_id, user_id, role, capabilities) values ('$SID', '$UID_', 'owner', '{}'::jsonb);
   insert into public.pokladny (id, service_id, nazev) values ('$POK', '$SID', 'Hlavní');
   insert into public.tickets (id, service_id, code) values ('$T1', '$SID', 'S-1'), ('$T2', '$SID', 'S-2');" >/dev/null
jako() {
  echo "begin; set local role authenticated;
        select set_config('request.jwt.claims', json_build_object('sub', '$UID_', 'role', 'authenticated', 'aal', 'aal1')::text, true),
               set_config('request.jwt.claim.sub', '$UID_', true);
        $1 commit;"
}
q "$(jako "select public.eet_nastaveni_uloz('$SID', null, 'jobi', 'playground', 'CZ00000019', null, false);")" >/dev/null

over() { if [ "$2" = "$3" ]; then echo "ok  $1 ($2)"; else echo "FAIL $1: čekal jsem $3, je $2"; chyba=1; fi; }

# N zařízení, každé s vlastním klíčem, všechna viděla „zaplaceno 0“.
for i in $(seq 1 $N); do
  q "$(jako "select public.pokladna_zaplatit('$POK', 'zakazka', 500, 'cash', '$T1', null, 0, null, gen_random_uuid(), null, 0);")" >/dev/null 2>&1 &
done; wait
over "Souběh: z $N zařízení prošla jedna platba" "$(q "select count(*) from public.pokladna_pohyby where ticket_id = '$T1'")" 1
over "Souběh: jedna tržba EET" "$(q "select count(*) from public.eet_trzby where ticket_id = '$T1'")" 1

# Starý klient bez „zaplaceno dosud“: zámek nic neodmítá (chování beze změny).
for i in $(seq 1 3); do
  q "$(jako "select public.pokladna_zaplatit('$POK', 'zakazka', 100, 'cash', '$T2', null, 0, null, gen_random_uuid());")" >/dev/null 2>&1 &
done; wait
over "Bez údaje: platby projdou jako dřív" "$(q "select count(*) from public.pokladna_pohyby where ticket_id = '$T2'")" 3

uklid
exit $chyba
