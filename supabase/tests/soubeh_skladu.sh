#!/bin/bash
# Souběžný první příjem dílu (migrace 20270223090000_sklad_soubezny_prijem.sql):
# díl ve skladu ještě nemá řádek stavu, dva lidé ho naskladní naráz a sečíst se
# musí oba příjmy. Totéž, když příjem proběhne během uzavírání inventury.
# Spouští se proti LOKÁLNÍ testovací DB se všemi migracemi, nikdy proti produkci:
#   PSQL="psql -h ... -p ... -U postgres -d jobi_t" supabase/tests/soubeh_skladu.sh
set -u
: "${PSQL:?Nastav PSQL na příkaz psql k lokální testovací DB}"
q() { PGOPTIONS='--client-min-messages=warning' $PSQL -qAtX -v ON_ERROR_STOP=1 -c "$1"; }
SID=5c200000-0000-4000-8000-00000000000a
UID_=00000000-0000-0000-0000-0000005c2001
WH=5c200000-0000-4000-8000-0000000000b1
P1=5c200000-0000-4000-8000-0000000000c1
P2=5c200000-0000-4000-8000-0000000000c2
chyba=0

uklid() {
  q "set session_replication_role = replica;
     delete from public.inventory_movements where service_id = '$SID';
     delete from public.inventory_stocktake_items where service_id = '$SID';
     delete from public.inventory_stocktakes where service_id = '$SID';
     delete from public.inventory_stock where service_id = '$SID';
     delete from public.inventory_products where service_id = '$SID';
     delete from public.inventory_warehouses where service_id = '$SID';
     delete from public.service_memberships where service_id = '$SID';
     delete from public.service_entitlements where service_id = '$SID';
     delete from public.services where id = '$SID';
     delete from auth.users where id = '$UID_';" >/dev/null
}
uklid
q "insert into auth.users (id, email) values ('$UID_', 'soubeh-sklad@example.com');
   set session_replication_role = replica;
   insert into public.services (id, name, active) values ('$SID', 'Souběh skladu', true);
   insert into public.service_entitlements (service_id, module, zdroj) values ('$SID', 'access', 'rucne');
   insert into public.service_memberships (service_id, user_id, role, capabilities) values ('$SID', '$UID_', 'owner', '{}'::jsonb);
   insert into public.inventory_warehouses (id, service_id, name, is_default) values ('$WH', '$SID', 'Sklad', true);
   insert into public.inventory_products (id, service_id, name, price, model_ids, repair_ids) values
     ('$P1', '$SID', 'Displej', 100, '{}', '{}'), ('$P2', '$SID', 'Baterie', 100, '{}', '{}');
   delete from public.inventory_stock where service_id = '$SID';" >/dev/null || exit 1
jako() {
  echo "begin; set local role authenticated;
        select set_config('request.jwt.claims', json_build_object('sub', '$UID_', 'role', 'authenticated', 'aal', 'aal1')::text, true),
               set_config('request.jwt.claim.sub', '$UID_', true);
        $1 commit;"
}
prijem() { echo "select public.sklad_pohyb('$WH', '[{\"product_id\":\"$1\",\"qty\":$2}]'::jsonb, 'prijem');"; }
stav() { q "select coalesce((select quantity from public.inventory_stock where product_id = '$1' and warehouse_id = '$WH'), 0)"; }
over() { if [ "$2" = "$3" ]; then echo "ok  $1 ($2)"; else echo "FAIL $1: čekal jsem $3, je $2"; chyba=1; fi; }

# První příjem drží rozdělanou transakci, druhý začne dřív, než se potvrdí.
q "$(jako "$(prijem "$P1" 5) select pg_sleep(1.5);")" >/dev/null || chyba=1 &
sleep 0.5
vysledek="$(q "$(jako "$(prijem "$P1" 3)")" | grep quantity)"
wait
over "Dva souběžné první příjmy se sečtou" "$(stav "$P1")" 8
over "Druhý příjem vrátí skutečný stav" "$(echo "$vysledek" | grep -oE '"quantity": *[0-9]+' | grep -oE '[0-9]+')" 8

INV="$(q "$(jako "select public.inventura_zahajit('$WH', null, true);")" | grep -oE '^[0-9a-f-]{36}$')"
q "$(jako "update public.inventory_stocktake_items set napocitano = 2 where stocktake_id = '$INV' and product_id = '$P2';
           update public.inventory_stocktake_items set napocitano = 8 where stocktake_id = '$INV' and product_id = '$P1';")" >/dev/null
q "$(jako "$(prijem "$P2" 4) select pg_sleep(1.5);")" >/dev/null || chyba=1 &
sleep 0.5
q "$(jako "select public.inventura_uzavrit('$INV');")" >/dev/null || chyba=1
wait
over "Příjem během uzavírání inventury se nepřepíše" "$(stav "$P2")" 6
over "Spočítaný díl beze změny zůstal" "$(stav "$P1")" 8

uklid
exit $chyba
