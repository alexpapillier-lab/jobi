-- Testy bezpečného směrování SMS (migrace 20261211100000_sms_bezpecne_smerovani.sql).
--
-- Běží proti LOKÁLNÍ databázi se stuby Supabase a všemi migracemi, NIKDY
-- proti produkci:
--   psql -d <lokalni_db> -f supabase/tests/sms_smerovani.sql
--   PSQL="psql -d <lokalni_db>" supabase/tests/soubeh_sms.sh      (souběh)
--
-- Vše v jedné transakci s ROLLBACK. Selhání assertu ukončí skript s chybou.

\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create schema if not exists testy;
grant usage on schema testy to authenticated, anon;

create or replace function testy.ma_selhat(p_sql text, p_vzor text, p_popis text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm not ilike '%' || p_vzor || '%' then
      raise exception 'FAIL %: čekal jsem chybu „%“, přišla „%“', p_popis, p_vzor, sqlerrm;
    end if;
    raise notice 'ok  %', p_popis;
    return;
  end;
  raise exception 'FAIL %: mělo selhat, prošlo (%).', p_popis, p_sql;
end $$;

create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text)
returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then
    raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je;
  end if;
  raise notice 'ok  %', p_popis;
end $$;
grant execute on all functions in schema testy to authenticated, anon;

begin;
set client_min_messages = warning;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'vlastnik@example.com'),
  ('f3b27eb3-7059-48e0-839f-de1eb988fe70', 'root@example.com')
on conflict do nothing;

-- Sdílené číslo N1: servisy A, B, C. Číslo N2: jen servis D.
insert into public.sms_cisla (twilio_number) values ('+420700000001'), ('+420700000002') on conflict do nothing;
insert into public.services (id, name) values
  ('a0000000-0000-0000-0000-000000000001', 'Servis A'),
  ('b0000000-0000-0000-0000-000000000001', 'Servis B'),
  ('c0000000-0000-0000-0000-000000000001', 'Servis C'),
  ('d0000000-0000-0000-0000-000000000001', 'Servis D'),
  ('e0000000-0000-0000-0000-000000000001', 'Servis E'),
  ('f0000000-0000-0000-0000-000000000001', 'Servis F');
insert into public.service_memberships (service_id, user_id, role) values
  ('b0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'owner');
insert into public.service_phone_numbers (service_id, twilio_number, is_pool_primary) values
  ('a0000000-0000-0000-0000-000000000001', '+420700000001', true),
  ('b0000000-0000-0000-0000-000000000001', '+420700000001', false),
  ('c0000000-0000-0000-0000-000000000001', '+420700000001', false),
  ('d0000000-0000-0000-0000-000000000001', '+420700000002', true);
-- Telefon P je zákazník A i B, B má s ním zakázku i starou konverzaci (jen příchozí).
insert into public.customers (service_id, name, phone, phone_norm) values
  ('a0000000-0000-0000-0000-000000000001', 'Pavel u A', '+420601000001', '+420601000001'),
  ('b0000000-0000-0000-0000-000000000001', 'Pavel u B', '+420601000001', '+420601000001');
insert into public.service_statuses (service_id, key, label) values ('b0000000-0000-0000-0000-000000000001', 'received', 'Přijato') on conflict do nothing;
insert into public.tickets (service_id, customer_phone) values ('b0000000-0000-0000-0000-000000000001', '+420601000001');
insert into public.sms_conversations (service_id, customer_phone) values ('b0000000-0000-0000-0000-000000000001', '+420601000001');

set client_min_messages = notice;

-- ── 1. Sdílené číslo bez vazby: zadržet, i když zákazník/konverzace existují
select testy.rovno('zadrzeno', public.sms_prijmi('SM1', '+420700000001', '+420601000001', 'Dobrý den') ->> 'vysledek',
  '1 bez vazby na sdíleném čísle → zadrženo (žádný odhad podle zákazníka, zakázky ani konverzace)');
select testy.rovno(0::bigint, (select count(*) from public.sms_messages where twilio_sid = 'SM1'), '1 zpráva se nedostala k žádnému servisu');
select testy.rovno('bez_vazby', (select duvod from public.sms_neprirazene where message_sid = 'SM1'), '1 důvod bez_vazby');
-- tvar s mezerami / bez + se normalizuje na číslo z poolu
select testy.rovno('zadrzeno', public.sms_prijmi('SM1b', '420 700 000 001', '+420601000001', 'x') ->> 'vysledek', '1 To bez + a s mezerami se najde v poolu');

-- ── 2. Opakované doručení webhooku
select testy.rovno('duplicitni', public.sms_prijmi('SM1', '+420700000001', '+420601000001', 'Dobrý den') ->> 'vysledek', '2 stejný MessageSid podruhé → duplicitni');
select testy.rovno(1::bigint, (select count(*) from public.sms_neprirazene where message_sid = 'SM1'), '2 zadržená jen jednou');

-- ── 3. Odchozí: první servis vytvoří vazbu, druhý narazí na kolizi
select testy.rovno('ok', public.sms_vazba_pro_odeslani('a0000000-0000-0000-0000-000000000001', '+420700000001', '+420601000001') ->> 'stav', '3 A píše P → ok');
select testy.rovno('true', public.sms_vazba_pro_odeslani('a0000000-0000-0000-0000-000000000001', '+420700000001', '+420601000002') ->> 'nova', '3 nová vazba hlásí nova=true');
select testy.rovno('ok', public.sms_vazba_pro_odeslani('a0000000-0000-0000-0000-000000000001', '+420700000001', '+420601000001') ->> 'stav', '3 A píše P podruhé → ok');
select testy.rovno('{"stav": "kolize"}'::jsonb, public.sms_vazba_pro_odeslani('b0000000-0000-0000-0000-000000000001', '+420700000001', '+420601000001'),
  '3 B píše P → kolize, odpověď neobsahuje nic o servisu A');
select public.sms_vazba_pro_odeslani('b0000000-0000-0000-0000-000000000001', '+420700000001', '+420601000001');
select testy.rovno(2, (select pocet from public.sms_kolize where service_id = 'b0000000-0000-0000-0000-000000000001' and vyreseno_at is null), '3 opakovaný pokus se sečte do jedné kolize');
select testy.rovno('a0000000-0000-0000-0000-000000000001'::uuid, (select service_id from public.sms_vazby where customer_phone = '+420601000001'), '3 vazba zůstala servisu A');

-- ── 4. Příchozí podle vazby
select testy.rovno('a0000000-0000-0000-0000-000000000001', public.sms_prijmi('SM2', '+420700000001', '+420601000001', 'Díky') ->> 'service_id', '4 odpověď P jde servisu A');
select testy.rovno('Pavel u A', (select customer_name from public.sms_conversations where service_id = 'a0000000-0000-0000-0000-000000000001' and customer_phone = '+420601000001'),
  '4 jméno zákazníka jen z kartotéky servisu A');
select testy.rovno(0::bigint, (select count(*) from public.sms_messages m join public.sms_conversations c on c.id = m.conversation_id
  where c.service_id = 'b0000000-0000-0000-0000-000000000001'), '4 servis B nedostal nic');
select testy.rovno(null::uuid, (select ticket_id from public.sms_conversations where service_id = 'a0000000-0000-0000-0000-000000000001' and customer_phone = '+420601000001'),
  '4 konverzace A se nepřipojila k zakázce servisu B');

-- ── 5. STOP / START
select testy.rovno('odhlasit', public.sms_prijmi('SM3', '+420700000001', '+420601000001', ' stop ') ->> 'klicove_slovo', '5 „ stop “ = odhlášení');
select testy.rovno(1::bigint, (select count(*) from public.sms_messages where twilio_sid = 'SM3'), '5 STOP se doručí servisu s vazbou (vidí, proč zákazník mlčí)');
select testy.rovno('odhlaseno', public.sms_vazba_pro_odeslani('a0000000-0000-0000-0000-000000000001', '+420700000001', '+420601000001') ->> 'stav', '5 po STOP A nesmí psát');
select testy.rovno('kolize', public.sms_vazba_pro_odeslani('b0000000-0000-0000-0000-000000000001', '+420700000001', '+420601000001') ->> 'stav',
  '5 B dostane kolizi, ne informaci o odhlášení u cizího servisu');
select public.sms_prijmi('SM4', '+420700000001', '+420601000001', 'START');
select testy.rovno('ok', public.sms_vazba_pro_odeslani('a0000000-0000-0000-0000-000000000001', '+420700000001', '+420601000001') ->> 'stav', '5 po START A zase smí');
-- STOP bez vazby: zadrží se, ale odhlášení platí pro všechny servisy čísla
select public.sms_prijmi('SM5', '+420700000001', '+420601000009', 'Unsubscribe');
select testy.rovno('odhlaseno', public.sms_vazba_pro_odeslani('c0000000-0000-0000-0000-000000000001', '+420700000001', '+420601000009') ->> 'stav', '5 STOP bez vazby blokuje všechny servisy čísla');
-- 21610 od Twilia
select public.sms_zaznamenej_odhlaseni('+420700000001', '+420601000002');
select testy.rovno('odhlaseno', public.sms_vazba_pro_odeslani('a0000000-0000-0000-0000-000000000001', '+420700000001', '+420601000002') ->> 'stav', '5 chyba 21610 = odhlášeno');
-- STOP na jiném čísle, ze kterého servis telefonu psal, platí i pro nové číslo
insert into public.sms_vazby (twilio_number, customer_phone, service_id, zdroj) values ('+420700000002', '+420601000003', 'a0000000-0000-0000-0000-000000000001', 'rucne');
insert into public.sms_odhlaseni (twilio_number, customer_phone, odhlaseno) values ('+420700000002', '+420601000003', true);
select testy.rovno('odhlaseno', public.sms_vazba_pro_odeslani('a0000000-0000-0000-0000-000000000001', '+420700000001', '+420601000003') ->> 'stav', '5 jiné číslo neobejde odhlášení');
delete from public.sms_vazby where customer_phone = '+420601000003';

-- ── 6. Twilio jistě odmítl / nejistý výsledek
select public.sms_vazba_pro_odeslani('c0000000-0000-0000-0000-000000000001', '+420700000001', '+420601000004');
select testy.rovno(true, public.sms_vazba_zrus_novou('c0000000-0000-0000-0000-000000000001', '+420700000001', '+420601000004'), '6 odmítnutá první zpráva → vazba zrušena');
select testy.rovno('ok', public.sms_vazba_pro_odeslani('b0000000-0000-0000-0000-000000000001', '+420700000001', '+420601000004') ->> 'stav', '6 telefon zůstal volný pro jiný servis');
-- vazba, ze které už odešla zpráva, se nezruší
insert into public.sms_conversations (service_id, customer_phone) values ('b0000000-0000-0000-0000-000000000001', '+420601000004');
insert into public.sms_messages (conversation_id, direction, body) select id, 'outbound', 'x' from public.sms_conversations
  where service_id = 'b0000000-0000-0000-0000-000000000001' and customer_phone = '+420601000004';
select testy.rovno(false, public.sms_vazba_zrus_novou('b0000000-0000-0000-0000-000000000001', '+420700000001', '+420601000004'), '6 vazba s odeslanou zprávou se nezruší');

-- ── 7. Číslo s jediným servisem, neznámé číslo, smazaný servis
select testy.rovno('d0000000-0000-0000-0000-000000000001', public.sms_prijmi('SM6', '+420700000002', '+420601000005', 'Ahoj') ->> 'service_id', '7 číslo s jediným servisem → doručeno');
select testy.rovno('nezname_cislo', public.sms_prijmi('SM7', '+420799999999', '+420601000005', 'x') ->> 'duvod', '7 číslo mimo pool → zadrženo');
insert into public.sms_vazby (twilio_number, customer_phone, service_id, zdroj) values ('+420700000001', '+420601000006', '99999999-0000-0000-0000-000000000001', 'odchozi');
select testy.rovno('servis_neexistuje', public.sms_prijmi('SM8', '+420700000001', '+420601000006', 'x') ->> 'duvod', '7 vazba na smazaný servis → zadrženo');
select testy.rovno('kolize', public.sms_vazba_pro_odeslani('c0000000-0000-0000-0000-000000000001', '+420700000001', '+420601000006') ->> 'stav', '7 vazba smazaného servisu se nepřevádí');

-- ── 8. Převod existujících dat podle skutečných odchozích zpráv
insert into public.sms_conversations (service_id, customer_phone) values
  ('a0000000-0000-0000-0000-000000000001', '+420602000001'),
  ('b0000000-0000-0000-0000-000000000001', '+420602000002'),
  ('c0000000-0000-0000-0000-000000000001', '+420602000002'),
  ('c0000000-0000-0000-0000-000000000001', '+420602000003');
insert into public.sms_messages (conversation_id, direction, body)
select id, 'outbound', 'odchozí' from public.sms_conversations where customer_phone in ('+420602000001', '+420602000002')
union all
select id, 'inbound', 'jen příchozí' from public.sms_conversations where customer_phone = '+420602000003';
select public.sms_prevod_vazeb();
select testy.rovno('a0000000-0000-0000-0000-000000000001'::uuid, (select service_id from public.sms_vazby where customer_phone = '+420602000001'), '8 jediný servis s odchozí → vazba');
select testy.rovno(0::bigint, (select count(*) from public.sms_vazby where customer_phone = '+420602000002'), '8 víc servisů s odchozí → bez vazby');
select testy.rovno(2::bigint, (select count(*) from public.sms_kolize where customer_phone = '+420602000002' and typ = 'historicka'), '8 … a historická kolize pro oba');
select testy.rovno(0::bigint, (select count(*) from public.sms_vazby where customer_phone = '+420602000003'), '8 jen příchozí konverzace vazbu nedá');
select testy.rovno('kolize', public.sms_prijmi('SM9', '+420700000001', '+420602000002', 'x') ->> 'duvod', '8 příchozí z kolizního telefonu → zadrženo');
select testy.rovno('kolize', public.sms_vazba_pro_odeslani('a0000000-0000-0000-0000-000000000001', '+420700000001', '+420602000002') ->> 'stav', '8 odchozí na kolizní telefon blokované i pro třetí servis');
select testy.rovno(2::bigint, (select count(*) from public.sms_messages m join public.sms_conversations c on c.id = m.conversation_id where c.customer_phone = '+420602000002'), '8 historie zpráv nedotčená');
select public.sms_prevod_vazeb();
select testy.rovno(1::bigint, (select count(*) from public.sms_vazby where customer_phone = '+420602000001'), '8 převod je idempotentní');

-- ── 9. Kapacita a přidělení čísla (žádný nákup)
update public.sms_pool_nastaveni set kapacita = 4;
select testy.rovno('+420700000001', public.sms_pridel_cislo('e0000000-0000-0000-0000-000000000001') ->> 'twilio_number', '9 nový servis na nejplnější číslo pod kapacitou');
select testy.rovno('existuje', public.sms_pridel_cislo('e0000000-0000-0000-0000-000000000001') ->> 'stav', '9 podruhé vrátí existující');
update public.sms_cisla set prijima_nove = false where twilio_number = '+420700000002';
select testy.rovno('bez_kapacity', public.sms_pridel_cislo('f0000000-0000-0000-0000-000000000001') ->> 'stav', '9 plný pool → bez_kapacity (žádný nákup)');
select testy.ma_selhat($$insert into public.service_phone_numbers (service_id, twilio_number) values ('f0000000-0000-0000-0000-000000000001', '+420700000001')$$,
  'plně obsazené', '9 trigger nepustí přímý zápis nad kapacitu');
select testy.rovno(1, jsonb_array_length(public.sms_pool_podnety() -> 'plna'), '9 číslo na 100 % je v podnětech pro upozornění');
update public.sms_pool_nastaveni set kapacita = 5;
select testy.rovno(1, jsonb_array_length(public.sms_pool_podnety() -> 'plna'), '9 4 z 5 = 80 % → upozornit');
update public.sms_pool_nastaveni set kapacita = 6;
select testy.rovno(0, jsonb_array_length(public.sms_pool_podnety() -> 'plna'), '9 4 z 6 < 80 % → ne');
update public.sms_pool_nastaveni set kapacita = 20;

-- ── 10. Oprávnění: člen servisu nevidí vazby ani nepřepíše číslo
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true), set_config('request.jwt.claim.role', 'authenticated', true);
select testy.ma_selhat('select * from public.sms_vazby', 'permission denied', '10 vazby nejsou čitelné pro členy');
select testy.ma_selhat('select * from public.sms_neprirazene', 'permission denied', '10 zadržené zprávy nejsou čitelné pro členy');
select testy.ma_selhat($$update public.service_phone_numbers set twilio_number = '+420700000002' where service_id = 'b0000000-0000-0000-0000-000000000001'$$,
  'permission denied', '10 člen nepřepíše číslo servisu');
select testy.ma_selhat($$select public.sms_vazba_pro_odeslani('b0000000-0000-0000-0000-000000000001', '+420700000001', '+420601000001')$$,
  'permission denied', '10 člen nevolá serverové funkce');
select testy.ma_selhat('select public.sms_owner_prehled()', 'majitele aplikace', '10 přehled jen pro majitele aplikace');
select testy.ma_selhat($$select public.sms_owner_nastav(30)$$, 'majitele aplikace', '10 kapacitu mění jen majitel aplikace');
reset role;

-- ── 11. Owner panel
create temp table t_id as select message_sid, id from public.sms_neprirazene;
create temp table t_kol as select distinct customer_phone, md5(twilio_number || '|' || customer_phone) klic from public.sms_kolize;
grant select on t_id, t_kol to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub', 'f3b27eb3-7059-48e0-839f-de1eb988fe70', true);
select testy.rovno(false, public.sms_owner_prehled()::text like '%601000001%', '11 přehled nevypisuje celé telefony');
select testy.rovno(true, jsonb_array_length(public.sms_owner_prehled() -> 'neprirazene') >= 4, '11 přehled ukazuje zadržené zprávy');
select testy.rovno(true, jsonb_array_length(public.sms_owner_prehled() -> 'kolize') >= 2, '11 přehled ukazuje kolize');
select testy.rovno(4, (select (c ->> 'obsazeno')::int from jsonb_array_elements(public.sms_owner_prehled() -> 'cisla') c where c ->> 'twilio_number' = '+420700000001'), '11 obsazenost čísla');
select testy.rovno('+420601000001', public.sms_owner_odhal('neprirazena', (select id::text from t_id where message_sid = 'SM1')) ->> 'telefon', '11 odhalení telefonu');
select testy.rovno(1::bigint, (select count(*) from jsonb_array_elements(public.sms_owner_prehled() -> 'audit') a where a ->> 'akce' = 'zobrazeni'), '11 odhalení se zapsalo do auditu');
select testy.ma_selhat($$select public.sms_owner_prirad((select id from t_id where message_sid = 'SM1'), 'a0000000-0000-0000-0000-000000000001', '')$$,
  'jak bylo', '11 přiřazení bez poznámky o ověření nejde');
select testy.ma_selhat($$select public.sms_owner_prirad((select id from t_id where message_sid = 'SM1'), 'b0000000-0000-0000-0000-000000000001', 'Ověřeno telefonátem')$$,
  'vazbu na jiný servis', '11 přiřazení proti existující vazbě nejde');
select public.sms_owner_prirad((select id from t_id where message_sid = 'SM1'), 'a0000000-0000-0000-0000-000000000001', 'Ověřeno telefonátem se zákazníkem');
select testy.rovno(0::bigint, (select count(*) from jsonb_array_elements(public.sms_owner_prehled() -> 'neprirazene') n where n ->> 'id' = (select id::text from t_id where message_sid = 'SM1')), '11 přiřazená zpráva zmizela z fronty');
select public.sms_owner_zahod((select id from t_id where message_sid = 'SM7'), 'Číslo mimo pool, spam');
select testy.rovno('zahozeno', (select 'zahozeno'::text where not exists (select 1 from jsonb_array_elements(public.sms_owner_prehled() -> 'neprirazene') n where n ->> 'id' = (select id::text from t_id where message_sid = 'SM7'))), '11 zahozená zpráva zmizela z fronty');
select public.sms_owner_vyres_kolizi((select klic from t_kol where customer_phone = '+420602000002'),
  'c0000000-0000-0000-0000-000000000001', 'Zákazník potvrdil servis C');
reset role;
select testy.rovno(1::bigint, (select count(*) from public.sms_messages where twilio_sid = 'SM1'), '11 přiřazená zpráva je v konverzaci A');
select testy.rovno('zahozeno', (select vysledek from public.sms_neprirazene where message_sid = 'SM7'), '11 zahozená zpráva zůstává uložená (historie)');
select testy.rovno('c0000000-0000-0000-0000-000000000001', public.sms_prijmi('SM10', '+420700000001', '+420602000002', 'x') ->> 'service_id', '11 po rozhodnutí kolize jde příchozí servisu C');
select testy.rovno('kolize', public.sms_vazba_pro_odeslani('b0000000-0000-0000-0000-000000000001', '+420700000001', '+420602000002') ->> 'stav', '11 B dál nesmí');
select testy.rovno(4::bigint, (select count(*) from public.sms_owner_audit), '11 audit: zobrazení, přiřazení, zahození, kolize');

rollback;
\echo 'sms_smerovani: vše prošlo'
