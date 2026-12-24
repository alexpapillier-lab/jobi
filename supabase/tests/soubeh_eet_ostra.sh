#!/bin/bash
# Naplánované zapnutí ostré evidence EET a souběh (migrace
# 20270217100000_eet_zapnuti_ostre.sql): víc plateb naráz těsně po čase
# zapnutí a do toho minutový tik. Poplatník se přepne právě jednou, každá
# platba dostane ostrou tržbu s vlastním pořadovým číslem, žádná zkušební.
# Spouští se proti LOKÁLNÍ testovací DB se všemi migracemi, nikdy proti produkci:
#   PSQL="psql -h ... -p ... -U postgres -d jobi_t" supabase/tests/soubeh_eet_ostra.sh
set -u
: "${PSQL:?Nastav PSQL na příkaz psql k lokální testovací DB}"
q() { PGOPTIONS='--client-min-messages=warning' $PSQL -qAtX -v ON_ERROR_STOP=1 -c "$1"; }
SID=ef300000-0000-4000-8000-00000000000a
UID_=00000000-0000-0000-0000-0000000eeb01
POK=ef300000-0000-4000-8000-0000000000c1
NID=ef300000-0000-4000-8000-0000000000a0
N=8
chyba=0

uklid() {
  q "set session_replication_role = replica;
     delete from public.eet_trzby where service_id = '$SID';
     delete from public.eet_jednotky where service_id = '$SID';
     delete from public.eet_certifikaty where service_id = '$SID';
     delete from public.eet_nastaveni where service_id = '$SID';
     delete from public.pokladna_pohyby where service_id = '$SID';
     delete from public.pokladny where service_id = '$SID';
     delete from public.service_memberships where service_id = '$SID';
     delete from public.service_entitlements where service_id = '$SID';
     delete from public.services where id = '$SID';
     delete from auth.users where id = '$UID_';" >/dev/null
}
uklid
q "insert into auth.users (id, email) values ('$UID_', 'soubeh-eet-ostra@example.com');
   set session_replication_role = replica;
   insert into public.services (id, name, active) values ('$SID', 'Souběh ostré EET', true);
   insert into public.service_entitlements (service_id, module, zdroj) values ('$SID', 'access', 'rucne');
   insert into public.service_memberships (service_id, user_id, role, capabilities) values ('$SID', '$UID_', 'owner', '{}'::jsonb);
   insert into public.pokladny (id, service_id, nazev) values ('$POK', '$SID', 'Hlavní');
   insert into public.eet_nastaveni (id, service_id, rezim, prostredi, eic, aktivni_od, cert_cn, cert_platny_od, cert_platny_do, cert_otisk, cert_nahran_at)
     values ('$NID', '$SID', 'jobi', 'playground', 'CZ12345678', now() - interval '5 days', 'CZ12345678', now() - interval '1 day', now() + interval '300 days', 'otisk', now());
   insert into public.eet_certifikaty (nastaveni_id, service_id, sifra) values ('$NID', '$SID', '{\"v\":1}');
   insert into public.eet_jednotky (service_id, nastaveni_id, branch_id, id_jednotky) values ('$SID', '$NID', null, '11');" >/dev/null
jako() {
  echo "begin; set local role authenticated;
        select set_config('request.jwt.claims', json_build_object('sub', '$UID_', 'role', 'authenticated', 'aal', 'aal1')::text, true),
               set_config('request.jwt.claim.sub', '$UID_', true);
        $1 commit;"
}
over() { if [ "$2" = "$3" ]; then echo "ok  $1 ($2)"; else echo "FAIL $1: čekal jsem $3, je $2"; chyba=1; fi; }

# Majitel naplánuje zapnutí; do té doby se nic neeviduje.
q "$(jako "select * from public.eet_zapnout_ostrou('$SID', null, now() + interval '1 hour');")" >/dev/null
q "$(jako "select public.pokladna_zapis('$POK', 'prijem', 100, 'cash', 'Prodej', null, gen_random_uuid());")" >/dev/null
over "Před zapnutím žádná tržba" "$(q "select count(*) from public.eet_trzby where service_id = '$SID'")" 0

# Čas zapnutí právě nastal: N plateb naráz a do toho dvakrát tik.
q "update public.eet_nastaveni set ostry_od = now() - interval '1 second' where id = '$NID';" >/dev/null
for i in $(seq 1 $N); do
  q "$(jako "select public.pokladna_zapis('$POK', 'prijem', 100, 'cash', 'Prodej', null, gen_random_uuid());")" >/dev/null 2>&1 &
done
q "select public.eet_ostry_tick();" >/dev/null 2>&1 &
q "select public.eet_ostry_tick();" >/dev/null 2>&1 &
wait
over "Souběh: poplatník běží ostře" "$(q "select prostredi || '|' || (aktivni_od = ostry_od)::text from public.eet_nastaveni where id = '$NID'")" "produkce|true"
over "Souběh: každá z $N plateb má ostrou tržbu" "$(q "select count(*) from public.eet_trzby where service_id = '$SID' and prostredi = 'produkce' and stav = 'ceka'")" $N
over "Souběh: žádná zkušební tržba" "$(q "select count(*) from public.eet_trzby where service_id = '$SID' and prostredi <> 'produkce'")" 0
over "Souběh: pořadová čísla se neopakují" "$(q "select count(distinct porad_cis) from public.eet_trzby where service_id = '$SID'")" $N

# Dva správci zapínají naráz totéž (už běží): nic se nerozbije, čas zapnutí se nepřepíše.
PRED="$(q "select aktivni_od from public.eet_nastaveni where id = '$NID'")"
for i in 1 2 3; do
  q "$(jako "select * from public.eet_zapnout_ostrou('$SID', array['$NID'::uuid]);")" >/dev/null 2>&1 &
done; wait
over "Opakované zapnutí čas nezmění" "$(q "select aktivni_od from public.eet_nastaveni where id = '$NID'")" "$PRED"

uklid
exit $chyba
