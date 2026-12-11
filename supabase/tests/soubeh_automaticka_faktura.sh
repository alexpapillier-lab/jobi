#!/bin/bash
# Automatická faktura: souběh nevyrobí druhou fakturu k zakázce.
#   – změna stavu ze dvou (dvanácti) zařízení najednou → jeden řádek fronty,
#   – dvanáct souběžných zpracování téže zakázky (cron + šťouchnutí z aplikace)
#     → jedna faktura, jedno číslo z řady,
#   – ruční faktura souběžně s automatickou → nanejvýš jedna aktivní,
#   – souhrnný koncept za měsíc souběžně dvanáctkrát → jeden.
# Spouští se proti LOKÁLNÍ testovací DB se všemi migracemi, nikdy proti produkci:
#   PSQL="psql -h ... -p ... -U postgres -d jobi_t" supabase/tests/soubeh_automaticka_faktura.sh
set -u
: "${PSQL:?Nastav PSQL na příkaz psql k lokální testovací DB}"
q() { PGOPTIONS='--client-min-messages=warning' $PSQL -qAtX -v ON_ERROR_STOP=1 -c "$1"; }
SID=af200000-0000-0000-0000-00000000000a
T1=af200000-0000-0000-0000-0000000000d1
T2=af200000-0000-0000-0000-0000000000d2
T3=af200000-0000-0000-0000-0000000000d3
CID=af200000-0000-0000-0000-0000000000c1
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

# 1) Dvanáct zařízení přepne zakázku do Vydáno a zpět najednou.
for i in $(seq 1 $N); do
  if [ $((i % 2)) = 0 ]; then
    q "update public.tickets set status = 'issued' where id = '$T1'" >/dev/null 2>&1 &
  else
    q "update public.tickets set status = 'received' where id = '$T1'; update public.tickets set status = 'issued' where id = '$T1'" >/dev/null 2>&1 &
  fi
done; wait
over "Změna stavu souběžně = jeden řádek fronty" "$(q "select count(*) from public.faktury_auto_zakazky where ticket_id = '$T1'")" 1

# 2) Dvanáct souběžných zpracování (převzetí z fronty i přímé volání).
for i in $(seq 1 $N); do
  if [ $((i % 2)) = 0 ]; then
    q "select public.faktura_auto_vytvor('$T1', $TELO, $POLOZKY)" >/dev/null 2>&1 &
  else
    q "select public.faktura_auto_vezmi(1, '$T1'); select public.faktura_auto_vytvor('$T1', $TELO, $POLOZKY)" >/dev/null 2>&1 &
  fi
done; wait
over "Zpracování souběžně = jedna faktura" "$(q "select count(*) from public.invoices where ticket_id = '$T1' and deleted_at is null")" 1
over "Jedno číslo z řady (žádná díra)" "$(q "select string_agg(number, ',') from public.invoices where service_id = '$SID'")" "FV2027-0001"
over "Fronta hotovo" "$(q "select stav from public.faktury_auto_zakazky where ticket_id = '$T1'")" hotovo

# 3) Ruční faktura ze zakázky souběžně s automatickou: aktivní nanejvýš jedna.
q "update public.tickets set status = 'issued' where id = '$T2'" >/dev/null
for i in $(seq 1 $N); do
  if [ $((i % 2)) = 0 ]; then
    q "select public.faktura_auto_vytvor('$T2', $TELO, $POLOZKY)" >/dev/null 2>&1 &
  else
    q "insert into public.invoices (service_id, number, ticket_id, status) values ('$SID', 'RUCNI-$i', '$T2', 'draft')" >/dev/null 2>&1 &
  fi
done; wait
over "Ruční a automatická souběžně = jedna aktivní vazba" "$(q "select count(*) from public.invoice_tickets where ticket_id = '$T2' and aktivni")" 1

# 4) Souhrnný koncept za měsíc dvanáctkrát najednou (cron + tlačítko).
for i in $(seq 1 $N); do
  q "select public.faktura_auto_souhrn_vytvor('$SID', '$CID', null, '2027-01', $TELO, $POLOZKY, '[{\"ticket_id\":\"$T3\",\"castka\":700}]')" >/dev/null 2>&1 &
done; wait
over "Souhrn souběžně = jeden koncept" "$(q "select count(*) from public.invoices where customer_id = '$CID'")" 1
over "Souhrn: zakázka na jedné faktuře" "$(q "select count(*) from public.invoice_tickets where ticket_id = '$T3' and aktivni")" 1

uklid
exit $chyba
