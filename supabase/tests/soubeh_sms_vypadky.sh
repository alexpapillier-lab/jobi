#!/bin/bash
# Souběžné běhy hlídání výpadku iPhonu: jeden výpadek, jeden e-mail.
# Spouští se proti LOKÁLNÍ testovací DB se všemi migracemi, nikdy proti produkci.
set -u
: "${PSQL:?Nastav PSQL na příkaz psql k lokální testovací DB}"
q() { PGOPTIONS='--client-min-messages=warning -c request.jwt.claim.role=service_role' $PSQL -qAtX -v ON_ERROR_STOP=1 -c "$1"; }
S=5c000000-0000-0000-0000-000000000001
B=5c000000-0000-0000-0000-0000000000f1
chyba=0
uklid() { q "set session_replication_role = replica; delete from public.sms_brana_vypadky where service_id = '$S'; delete from public.sms_brana_fronta where service_id = '$S'; delete from public.sms_brany where service_id = '$S'; delete from public.service_entitlements where service_id = '$S'; delete from public.service_memberships where service_id = '$S'; delete from public.services where id = '$S';" >/dev/null; }
uklid
q "insert into auth.users (id, email) values ('f3b27eb3-7059-48e0-839f-de1eb988fe70', 'root@example.com') on conflict do nothing;
   insert into public.services (id, name) values ('$S', 'Souběh výpadku');
   insert into public.service_entitlements (service_id, module, zdroj) values ('$S', 'access', 'rucne'), ('$S', 'sms', 'rucne')
     on conflict (service_id, module) do update set active = true, quota = null, valid_until = null;
   insert into public.sms_brany (id, service_id, cislo, token_otisk, naposledy_at) values ('$B', '$S', '+420601000192', 'otisk-soubeh', now() - interval '20 minutes');
   insert into public.sms_brana_fronta (service_id, brana_id, rezervace_id, sid, telefon, text, created_at) values ('$S', '$B', gen_random_uuid(), 'iph_soubeh', '+420601000001', 'x', now() - interval '15 minutes');" >/dev/null || chyba=1
over() { if [ "$2" = "$3" ]; then echo "ok  $1 ($2)"; else echo "FAIL $1: čekal jsem $3, je $2"; chyba=1; fi; }
T="$(mktemp -d)"
for i in $(seq 1 10); do q "select public.sms_vypadky_hlidej(true)" > "$T/h$i" 2>&1 & done; wait
over "Souběžné hlídání: ohlášeno jednou" "$(cat "$T"/h* | grep -c '^1$')" 1
over "Souběžné hlídání: jeden výpadek" "$(q "select count(*) from public.sms_brana_vypadky where brana_id = '$B'")" 1
for i in $(seq 1 10); do q "select jsonb_array_length(public.sms_vypadky_vyzvedni_maily())" > "$T/m$i" 2>&1 & done; wait
over "Souběžné rozesílání: e-mail dostane jeden běh" "$(cat "$T"/m* | sort | uniq -c | awk '{printf "%s:%s ", $2, $1}')" "0:9 1:1 "
rm -rf "$T"; uklid
exit $chyba
