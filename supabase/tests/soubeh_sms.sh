#!/bin/bash
# Souběžné požadavky na sdíleném SMS čísle: vazby, webhooky, přidělení čísla.
# Spouští se proti LOKÁLNÍ testovací DB se všemi migracemi, nikdy proti produkci:
#   PSQL="psql -h ... -p ... -U postgres -d jobi_t" supabase/tests/soubeh_sms.sh
set -u
: "${PSQL:?Nastav PSQL na příkaz psql k lokální testovací DB}"
q() { PGOPTIONS='--client-min-messages=warning' $PSQL -qAtX -v ON_ERROR_STOP=1 -c "$1"; }
N=12
CISLO='+420700000077'
chyba=0

uklid() {
  q "set session_replication_role = replica;
     delete from public.sms_vazby where twilio_number = '$CISLO';
     delete from public.sms_kolize where twilio_number = '$CISLO';
     delete from public.sms_neprirazene where twilio_number = '$CISLO';
     delete from public.sms_webhooky where message_sid like 'SMSOUBEH%';
     delete from public.service_phone_numbers where service_id::text like '5b000000-%';
     delete from public.services where id::text like '5b000000-%';
     delete from public.sms_cisla where twilio_number = '$CISLO';
     update public.sms_cisla set prijima_nove = true where prijima_nove = false and poznamka = 'soubeh';
     update public.sms_pool_nastaveni set kapacita = 20;" >/dev/null
}
uklid
# Ostatní čísla poolu dočasně nepřijímají nové servisy, ať se plní jen testovací.
q "insert into auth.users (id, email) values ('f3b27eb3-7059-48e0-839f-de1eb988fe70', 'root@example.com') on conflict do nothing;
   update public.sms_cisla set prijima_nove = false, poznamka = 'soubeh' where prijima_nove;
   insert into public.sms_cisla (twilio_number) values ('$CISLO');
   insert into public.services (id, name) select ('5b000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid, 'Souběh ' || i from generate_series(1, $N) i;
   update public.sms_pool_nastaveni set kapacita = 5;" >/dev/null

over() { if [ "$2" = "$3" ]; then echo "ok  $1 ($2)"; else echo "FAIL $1: čekal jsem $3, je $2"; chyba=1; fi; }
sid() { echo "5b000000-0000-0000-0000-$(printf %012d $1)"; }

# Přidělení: 12 servisů souběžně, kapacita 5.
for i in $(seq 1 $N); do
  q "select public.sms_pridel_cislo('$(sid $i)')->>'stav'" > /dev/null 2>&1 &
done; wait
over "Přidělení: souběžně nejvýš kapacita" "$(q "select count(*) from public.service_phone_numbers where twilio_number = '$CISLO' and active")" 5

# Vazba: 5 servisů čísla píše souběžně stejnému telefonu → jedna vazba, 4 kolize.
for i in $(seq 1 5); do
  s=$(q "select service_id from public.service_phone_numbers where twilio_number = '$CISLO' order by service_id offset $((i-1)) limit 1")
  q "select public.sms_vazba_pro_odeslani('$s', '$CISLO', '+420609000001')->>'stav'" > /dev/null 2>&1 &
done; wait
over "Vazba: souběžně jen jedna" "$(q "select count(*) from public.sms_vazby where twilio_number = '$CISLO' and customer_phone = '+420609000001'")" 1
over "Vazba: ostatní mají kolizi" "$(q "select count(*) from public.sms_kolize where twilio_number = '$CISLO' and customer_phone = '+420609000001'")" 4

# Webhook: stejný MessageSid 12× souběžně → jedna zadržená zpráva.
for i in $(seq 1 $N); do
  q "select public.sms_prijmi('SMSOUBEH1', '$CISLO', '+420609000002', 'ahoj')->>'vysledek'" > /dev/null 2>&1 &
done; wait
over "Webhook: souběžné opakování = 1 záznam" "$(q "select count(*) from public.sms_neprirazene where message_sid = 'SMSOUBEH1'")" 1

uklid
[ $chyba = 0 ] && echo "soubeh_sms: vše prošlo" || { echo "soubeh_sms: SELHALO"; exit 1; }
