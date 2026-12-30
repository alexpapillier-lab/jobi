#!/bin/bash
# Faktura z okna platby: souběh dvou pokladen, vydání a plánovače = jedna faktura.
# Jen proti LOKÁLNÍ testovací DB: PSQL="psql …" supabase/tests/soubeh_faktura_z_okna_platby.sh
set -u
: "${PSQL:?Nastav PSQL na příkaz psql k lokální testovací DB}"
q() { PGOPTIONS='--client-min-messages=warning' $PSQL -qAtX -v ON_ERROR_STOP=1 -c "$1"; }
SID=af300000-0000-0000-0000-00000000000a
T1=af300000-0000-0000-0000-0000000000d1
T2=af300000-0000-0000-0000-0000000000d2
T3=af300000-0000-0000-0000-0000000000d3
CID=af300000-0000-0000-0000-0000000000c1
N=12
chyba=0

uklid() {
  q "set session_replication_role = replica;
     delete from public.faktury_auto_souhrny where service_id = '$SID';
     delete from public.faktury_auto_zakazky where service_id = '$SID';
     delete from public.invoice_events where invoice_id in (select id from public.invoices where service_id = '$SID');
     delete from public.invoice_items where invoice_id in (select id from public.invoices where service_id = '$SID');
     delete from public.invoice_tickets where service_id = '$SID';
     delete from public.invoices where service_id = '$SID';
     delete from public.invoice_series where service_id = '$SID';
     delete from public.faktury_auto_nastaveni where service_id = '$SID';
     delete from public.ticket_history where service_id = '$SID';
     delete from public.tickets where service_id = '$SID';
     delete from public.customers where service_id = '$SID';
     delete from public.service_statuses where service_id = '$SID';
     delete from public.service_entitlements where service_id = '$SID';
     delete from public.branches where service_id = '$SID';
     delete from public.services where id = '$SID';" >/dev/null
}
uklid
q "insert into public.services (id, name) values ('$SID', 'Souběh faktur');
   insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
     ('$SID', 'access', null, null, 'rucne'), ('$SID', 'invoices', null, null, 'rucne');
   insert into public.service_statuses (service_id, key, label, is_final, order_index) values
     ('$SID', 'received', 'Přijato', false, 1), ('$SID', 'issued', 'Vydáno', true, 2);
   insert into public.customers (id, service_id, name, souhrnna_faktura_mesicne) values ('$CID', '$SID', 'Firma', true);
   insert into public.tickets (id, service_id, title, status, code, performed_repairs) values
     ('$T1', '$SID', 'Souběh 1', 'received', 'S-1', '[{\"name\":\"Oprava\",\"price\":1000}]'),
     ('$T2', '$SID', 'Souběh 2', 'received', 'S-2', '[{\"name\":\"Oprava\",\"price\":500}]'),
     ('$T3', '$SID', 'Souběh 3', 'issued', 'S-3', '[{\"name\":\"Oprava\",\"price\":700}]');
   insert into public.faktury_auto_nastaveni (service_id, zapnuto, stav_key, rezim) values ('$SID', true, 'issued', 'vystavit');" >/dev/null

over() { if [ "$2" = "$3" ]; then echo "ok  $1 ($2)"; else echo "FAIL $1: čekal jsem $3, je $2"; chyba=1; fi; }
TELO="jsonb_build_object('customer_name','Zákazník','supplier_name','Servis','issue_date','2027-01-15','total',1000,'subtotal',1000,'vat_amount',0,'rounding',0)"
POLOZKY="'[{\"sort_order\":0,\"name\":\"Oprava\",\"qty\":1,\"unit\":\"ks\",\"unit_price\":1000,\"vat_rate\":0,\"line_total\":1000}]'::jsonb"

# 1) Vyžádání z okna platby, vydání zakázky a zpracování (dvě pokladny, plánovač) najednou.
U=af300000-0000-0000-0000-0000000000e1
q "insert into auth.users (id, email) values ('$U', 'okno-soubeh@example.com') on conflict do nothing;
   insert into public.service_memberships (service_id, user_id, role) values ('$SID', '$U', 'owner') on conflict do nothing" >/dev/null
KDO="select set_config('request.jwt.claim.sub', '$U', false), set_config('request.jwt.claim.role', 'authenticated', false)"
for T in $T1 $T2; do
  for i in $(seq 1 $N); do
    case $((i % 3)) in
      0) q "$KDO; select public.faktura_auto_pred_platbou('$T')" >/dev/null 2>&1 & ;;
      1) q "$KDO; select public.faktura_auto_pred_platbou('$T'); select set_config('request.jwt.claim.role', 'service_role', false); select public.faktura_auto_vezmi(1, '$T'); select public.faktura_auto_vytvor('$T', $TELO, $POLOZKY)" >/dev/null 2>&1 & ;;
      2) q "update public.tickets set status = 'issued' where id = '$T'; select public.faktura_auto_vytvor('$T', $TELO, $POLOZKY)" >/dev/null 2>&1 & ;;
    esac
  done; wait
  over "Okno a vydání souběžně = jedna faktura" "$(q "select count(*) from public.invoices where ticket_id = '$T' and deleted_at is null")" 1
  over "Fronta hotovo" "$(q "select stav from public.faktury_auto_zakazky where ticket_id = '$T'")" hotovo
done
over "Čísla bez díry" "$(q "select string_agg(number, ',' order by number) from public.invoices where service_id = '$SID'")" "FV2027-0001,FV2027-0002"

q "delete from public.service_memberships where service_id = '$SID'; delete from auth.users where id = '$U'" >/dev/null 2>&1
uklid
exit $chyba
