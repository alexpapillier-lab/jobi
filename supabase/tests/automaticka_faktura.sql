-- Automatická faktura při změně stavu zakázky (migrace 20270122100000_automaticka_faktura.sql).
--
-- Hlídá: výchozí vypnuto, nastavení mění jen majitel/správce (RLS), fronta
-- vzniká jen ve zvoleném stavu a jen jednou na zakázku (i po návratu stavu
-- a znovu), faktura na firmu zakázky s její řadou, žádná druhá faktura
-- (ruční, souhrnná, opakované volání), přeskočení 0 Kč, storna, reklamace
-- a souhrnného zákazníka (kartou i IČO), napojení na pokladnu (platba před
-- i po vzniku faktury, koncept), měsíční souhrnný koncept jen jednou,
-- a že klient nic z toho nezavolá ani nepodvrhne zdroj „auto“.
-- Souběh (víc volání najednou) hlídá soubeh_automaticka_faktura.sh.
--
-- Běží proti LOKÁLNÍ databázi (scripts/test-migrace-na-cisto.sh, SQL_TESTY=1).
-- Vše v jedné transakci s ROLLBACK.

\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create schema if not exists testy;
grant usage on schema testy to authenticated, anon;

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

-- Servis A: majitel a1, člen a2. Servis B: cizí.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000af0a1', 'autofaktura-majitel@example.com'),
  ('00000000-0000-0000-0000-0000000af0a2', 'autofaktura-clen@example.com')
on conflict do nothing;
insert into public.services (id, name) values
  ('af100000-0000-0000-0000-00000000000a', 'Auto faktura A'),
  ('af100000-0000-0000-0000-00000000000b', 'Auto faktura B');
insert into public.service_memberships (service_id, user_id, role) values
  ('af100000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000af0a1', 'owner'),
  ('af100000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000af0a2', 'member');
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
  ('af100000-0000-0000-0000-00000000000a', 'access', null, null, 'rucne'),
  ('af100000-0000-0000-0000-00000000000a', 'invoices', null, null, 'rucne');
insert into public.firmy (id, service_id, nazev, kod) values
  ('af100000-0000-0000-0000-0000000000f1', 'af100000-0000-0000-0000-00000000000a', 'Firma Beta s.r.o.', 'B');
insert into public.service_statuses (service_id, key, label, is_final, order_index) values
  ('af100000-0000-0000-0000-00000000000a', 'received', 'Přijato', false, 1),
  ('af100000-0000-0000-0000-00000000000a', 'done', 'Hotovo', false, 2),
  ('af100000-0000-0000-0000-00000000000a', 'issued', 'Vydáno', true, 3),
  ('af100000-0000-0000-0000-00000000000a', 'cancelled', 'Storno', true, 4);
insert into public.customers (id, service_id, name, ico, souhrnna_faktura_mesicne) values
  ('af100000-0000-0000-0000-0000000000c1', 'af100000-0000-0000-0000-00000000000a', 'Jan Novák', null, false),
  ('af100000-0000-0000-0000-0000000000c2', 'af100000-0000-0000-0000-00000000000a', 'Alza (B2B)', '27082440', true);

-- Zakázky: d1 běžná (firma B), d2 má ruční fakturu, d3 za 0 Kč, d4 souhrnný zákazník kartou,
-- d5 souhrnný zákazník jen IČO, d6 záruční oprava, d7 zaplacená předem v pokladně,
-- d8 zaplatí se až po faktuře, d9 koncept + zaplaceno.
insert into public.tickets (id, service_id, title, status, code, customer_id, customer_name, customer_ico, firma_id, warranty_claim, performed_repairs) values
  ('af100000-0000-0000-0000-0000000000d1', 'af100000-0000-0000-0000-00000000000a', 'iPhone 13', 'received', 'A-1', 'af100000-0000-0000-0000-0000000000c1', 'Jan Novák', null, 'af100000-0000-0000-0000-0000000000f1', null, '[{"name":"Výměna displeje","price":2490}]'),
  ('af100000-0000-0000-0000-0000000000d2', 'af100000-0000-0000-0000-00000000000a', 'iPhone 12', 'received', 'A-2', null, 'Petr', null, null, null, '[{"name":"Baterie","price":990}]'),
  ('af100000-0000-0000-0000-0000000000d3', 'af100000-0000-0000-0000-00000000000a', 'iPad', 'received', 'A-3', null, 'Eva', null, null, null, '[]'),
  ('af100000-0000-0000-0000-0000000000d4', 'af100000-0000-0000-0000-00000000000a', 'MacBook', 'received', 'A-4', 'af100000-0000-0000-0000-0000000000c2', 'Alza (B2B)', '27082440', null, null, '[{"name":"Klávesnice","price":3000}]'),
  ('af100000-0000-0000-0000-0000000000d5', 'af100000-0000-0000-0000-00000000000a', 'iPhone 14', 'received', 'A-5', null, 'Alza – pobočka', '2708 2440', null, null, '[{"name":"Sklíčko","price":500}]'),
  ('af100000-0000-0000-0000-0000000000d6', 'af100000-0000-0000-0000-00000000000a', 'iPhone 15', 'received', 'A-6', null, 'Záruka', null, null, true, '[{"name":"Displej","price":4000}]'),
  ('af100000-0000-0000-0000-0000000000d7', 'af100000-0000-0000-0000-00000000000a', 'Pixel', 'received', 'A-7', null, 'Platič', null, null, null, '[{"name":"Konektor","price":1249.50}]'),
  ('af100000-0000-0000-0000-0000000000d8', 'af100000-0000-0000-0000-00000000000a', 'Galaxy', 'received', 'A-8', null, 'Pozdní', null, null, null, '[{"name":"Baterie","price":800}]'),
  ('af100000-0000-0000-0000-0000000000d9', 'af100000-0000-0000-0000-00000000000a', 'Xperia', 'received', 'A-9', null, 'Koncept', null, null, null, '[{"name":"Čištění","price":300}]');

insert into public.pokladny (id, service_id, nazev) values
  ('af100000-0000-0000-0000-0000000000a0', 'af100000-0000-0000-0000-00000000000a', 'Pult');

create temp table v (klic text primary key, hodnota jsonb);
-- Hlavička a položka, jak je složí edge funkce (ceny a součty ze sdíleného TS kódu).
create or replace function pg_temp.telo(p_total numeric, p_zakaznik text default 'Jan Novák')
returns jsonb language sql as $$
  select jsonb_build_object('customer_name', p_zakaznik, 'supplier_name', 'Servis A', 'issue_date', '2027-01-15',
    'due_date', '2027-01-29', 'taxable_date', '2027-01-15', 'subtotal', p_total, 'vat_amount', 0, 'total', p_total, 'rounding', 0)
$$;
create or replace function pg_temp.polozky(p_total numeric)
returns jsonb language sql as $$
  select case when p_total > 0
    then jsonb_build_array(jsonb_build_object('sort_order', 0, 'name', 'Oprava', 'qty', 1, 'unit', 'ks', 'unit_price', p_total, 'vat_rate', 0, 'line_total', p_total))
    else '[]'::jsonb end
$$;
create or replace function pg_temp.fronta(p_ticket uuid) returns text language sql as $$
  select stav || coalesce(':' || duvod, '') from public.faktury_auto_zakazky where ticket_id = p_ticket
$$;
create or replace function pg_temp.vydej(p_ticket uuid) returns void language sql as $$
  update public.tickets set status = 'issued' where id = p_ticket
$$;

-- ── 1. Výchozí vypnuto ───────────────────────────────────────────────────────
select pg_temp.vydej('af100000-0000-0000-0000-0000000000d1');
select testy.rovno(null::text, pg_temp.fronta('af100000-0000-0000-0000-0000000000d1'), '1 bez nastavení se zakázka do fronty nezařadí');
update public.tickets set status = 'received' where id = 'af100000-0000-0000-0000-0000000000d1';

-- ── 2. Nastavení: jen majitel/správce ────────────────────────────────────────
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000af0a2', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
do $$
begin
  insert into public.faktury_auto_nastaveni (service_id, zapnuto, stav_key) values ('af100000-0000-0000-0000-00000000000a', true, 'issued');
  raise exception 'FAIL 2 člen zapnul automatickou fakturu';
exception when insufficient_privilege then
  raise notice 'ok  2 člen (ne správce) nastavení nezapíše';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000af0a1', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
insert into public.faktury_auto_nastaveni (service_id, zapnuto, stav_key, rezim) values ('af100000-0000-0000-0000-00000000000a', true, 'issued', 'vystavit');
select testy.rovno('00000000-0000-0000-0000-0000000af0a1'::uuid, (select updated_by from public.faktury_auto_nastaveni where service_id = 'af100000-0000-0000-0000-00000000000a'), '2 majitel nastavení uloží (s autorem)');
do $$
begin
  insert into public.faktury_auto_nastaveni (service_id, zapnuto, stav_key) values ('af100000-0000-0000-0000-00000000000b', true, 'issued');
  raise exception 'FAIL 2 majitel A zapnul automatiku v servisu B';
exception when insufficient_privilege then
  raise notice 'ok  2 cizí servis nastavit nejde';
end $$;
-- Klient nesmí volat serverové funkce ani psát do fronty.
do $$
begin
  perform public.faktura_auto_vytvor('af100000-0000-0000-0000-0000000000d1', '{}', '[]');
  raise exception 'FAIL 2 klient zavolal faktura_auto_vytvor';
exception when insufficient_privilege then
  raise notice 'ok  2 klient faktura_auto_vytvor nezavolá';
end $$;
do $$
begin
  perform public.faktura_auto_souhrn_vytvor('af100000-0000-0000-0000-00000000000a', 'af100000-0000-0000-0000-0000000000c2', null, '2027-01', '{}', '[]', '[]');
  raise exception 'FAIL 2 klient zavolal faktura_auto_souhrn_vytvor';
exception when insufficient_privilege then
  raise notice 'ok  2 klient faktura_auto_souhrn_vytvor nezavolá';
end $$;
do $$
begin
  insert into public.faktury_auto_zakazky (ticket_id, service_id) values ('af100000-0000-0000-0000-0000000000d2', 'af100000-0000-0000-0000-00000000000a');
  raise exception 'FAIL 2 klient zapsal do fronty';
exception when insufficient_privilege then
  raise notice 'ok  2 klient do fronty nezapíše';
end $$;
-- Podvržený zdroj „auto“ klient nezapíše.
insert into public.invoices (id, service_id, number, zdroj) values ('af100000-0000-0000-0000-000000000099', 'af100000-0000-0000-0000-00000000000a', 'RUCNE-AUTO', 'auto');
select testy.rovno('app', (select zdroj from public.invoices where id = 'af100000-0000-0000-0000-000000000099'), '2 klient nevloží zdroj auto');
reset role;
select set_config('request.jwt.claim.role', 'service_role', true), set_config('request.jwt.claim.sub', '', true);
delete from public.invoices where id = 'af100000-0000-0000-0000-000000000099';

-- ── 3. Fronta: jen zvolený stav, jen jednou ──────────────────────────────────
update public.tickets set status = 'done' where id = 'af100000-0000-0000-0000-0000000000d1';
select testy.rovno(null::text, pg_temp.fronta('af100000-0000-0000-0000-0000000000d1'), '3 jiný stav frontu nezaloží');
select pg_temp.vydej('af100000-0000-0000-0000-0000000000d1');
select testy.rovno('ceka', pg_temp.fronta('af100000-0000-0000-0000-0000000000d1'), '3 Vydáno → ve frontě');
update public.tickets set status = 'done' where id = 'af100000-0000-0000-0000-0000000000d1';
select pg_temp.vydej('af100000-0000-0000-0000-0000000000d1');
select testy.rovno(1::bigint, (select count(*) from public.faktury_auto_zakazky where ticket_id = 'af100000-0000-0000-0000-0000000000d1'), '3 návrat stavu a znovu = pořád jeden řádek');

-- ── 4. Faktura na firmu zakázky ──────────────────────────────────────────────
select testy.rovno(1::bigint, (select count(*) from public.faktura_auto_vezmi(10, 'af100000-0000-0000-0000-0000000000d1')), '4 edge funkce řádek převezme');
select testy.rovno(0::bigint, (select count(*) from public.faktura_auto_vezmi(10, 'af100000-0000-0000-0000-0000000000d1')), '4 podruhé už ne (zpracovává se)');
insert into v select 'd1', public.faktura_auto_vytvor('af100000-0000-0000-0000-0000000000d1', pg_temp.telo(2490), pg_temp.polozky(2490));
select testy.rovno('hotovo', (select hodnota->>'stav' from v where klic = 'd1'), '4 faktura vytvořena');
select testy.rovno('FVB2027-0001', (select hodnota->>'cislo' from v where klic = 'd1'), '4 číslo z řady firmy zakázky (FVB)');
select testy.rovno('af100000-0000-0000-0000-0000000000f1'::uuid, (select firma_id from public.invoices where number = 'FVB2027-0001'), '4 faktura na firmu zakázky');
select testy.rovno('auto', (select zdroj from public.invoices where number = 'FVB2027-0001'), '4 zdroj auto');
select testy.rovno('issued', (select status from public.invoices where number = 'FVB2027-0001'), '4 režim vystavit → vystavená');
select testy.rovno('af100000-0000-0000-0000-0000000000c1'::uuid, (select customer_id from public.invoices where number = 'FVB2027-0001'), '4 zákazník zakázky');
select testy.rovno(true, (select aktivni from public.invoice_tickets where ticket_id = 'af100000-0000-0000-0000-0000000000d1'), '4 vazba invoice_tickets');
select testy.rovno('hotovo:vystaveno', pg_temp.fronta('af100000-0000-0000-0000-0000000000d1'), '4 fronta hotovo');
select testy.rovno(1::bigint, (select count(*) from public.invoice_items it join public.invoices i on i.id = it.invoice_id where i.number = 'FVB2027-0001'), '4 položky uložené');
-- Opakované volání (souběh, pád funkce po zápisu) druhou fakturu nevytvoří.
select testy.rovno('hotovo', public.faktura_auto_vytvor('af100000-0000-0000-0000-0000000000d1', pg_temp.telo(2490), pg_temp.polozky(2490))->>'stav', '4 opakované volání vrátí hotovo');
-- Návrat stavu zpět a znovu Vydáno: hotový řádek se do fronty nevrátí.
update public.tickets set status = 'done' where id = 'af100000-0000-0000-0000-0000000000d1';
select pg_temp.vydej('af100000-0000-0000-0000-0000000000d1');
select testy.rovno('hotovo:vystaveno', pg_temp.fronta('af100000-0000-0000-0000-0000000000d1'), '4 znovu Vydáno → zůstává hotovo');
select testy.rovno(1::bigint, (select count(*) from public.invoices where ticket_id = 'af100000-0000-0000-0000-0000000000d1'), '4 pořád jedna faktura');
-- I když se někdo pokusí řádek vrátit do fronty ručně, druhá faktura nevznikne.
update public.faktury_auto_zakazky set stav = 'ceka' where ticket_id = 'af100000-0000-0000-0000-0000000000d1';
select testy.rovno('preskoceno', public.faktura_auto_vytvor('af100000-0000-0000-0000-0000000000d1', pg_temp.telo(2490), pg_temp.polozky(2490))->>'stav', '4 vrácený řádek → přeskočeno');
select testy.rovno('preskoceno:vyfakturovano', pg_temp.fronta('af100000-0000-0000-0000-0000000000d1'), '4 důvod: už má fakturu');
select testy.rovno(1::bigint, (select count(*) from public.invoices where ticket_id = 'af100000-0000-0000-0000-0000000000d1'), '4 pořád jedna faktura i po vrácení do fronty');

-- ── 5. Zakázka s ruční fakturou ──────────────────────────────────────────────
insert into public.invoices (service_id, number, ticket_id, status) values ('af100000-0000-0000-0000-00000000000a', 'FV2027-0900', 'af100000-0000-0000-0000-0000000000d2', 'draft');
select pg_temp.vydej('af100000-0000-0000-0000-0000000000d2');
select testy.rovno('preskoceno', public.faktura_auto_vytvor('af100000-0000-0000-0000-0000000000d2', pg_temp.telo(990), pg_temp.polozky(990))->>'stav', '5 zakázka s fakturou se přeskočí');
select testy.rovno(1::bigint, (select count(*) from public.invoices where ticket_id = 'af100000-0000-0000-0000-0000000000d2'), '5 žádná druhá faktura');
-- I stornovaná faktura je „nějaká faktura“: automatika ji nenahrazuje.
update public.invoices set status = 'cancelled' where number = 'FV2027-0900';
update public.faktury_auto_zakazky set stav = 'ceka' where ticket_id = 'af100000-0000-0000-0000-0000000000d2';
select testy.rovno('vyfakturovano', public.faktura_auto_vytvor('af100000-0000-0000-0000-0000000000d2', pg_temp.telo(990), pg_temp.polozky(990))->>'duvod', '5 ani po stornu ruční faktury');

-- ── 6. Přeskočení: 0 Kč, souhrnný zákazník (karta, IČO), reklamace, storno ───
select pg_temp.vydej('af100000-0000-0000-0000-0000000000d3');
select testy.rovno('nula', public.faktura_auto_vytvor('af100000-0000-0000-0000-0000000000d3', pg_temp.telo(0), pg_temp.polozky(0))->>'duvod', '6 zakázka za 0 Kč se přeskočí');
select pg_temp.vydej('af100000-0000-0000-0000-0000000000d4');
select testy.rovno('souhrnna', public.faktura_auto_vytvor('af100000-0000-0000-0000-0000000000d4', pg_temp.telo(3000), pg_temp.polozky(3000))->>'duvod', '6 souhrnný zákazník (karta) se přeskočí');
select pg_temp.vydej('af100000-0000-0000-0000-0000000000d5');
select testy.rovno('souhrnna', public.faktura_auto_vytvor('af100000-0000-0000-0000-0000000000d5', pg_temp.telo(500), pg_temp.polozky(500))->>'duvod', '6 souhrnný zákazník podle IČO (s mezerou) se přeskočí');
select pg_temp.vydej('af100000-0000-0000-0000-0000000000d6');
select testy.rovno('reklamace', public.faktura_auto_vytvor('af100000-0000-0000-0000-0000000000d6', pg_temp.telo(4000), pg_temp.polozky(4000))->>'duvod', '6 záruční oprava (reklamace) se přeskočí');
select testy.rovno(0::bigint, (select count(*) from public.invoices where ticket_id in ('af100000-0000-0000-0000-0000000000d3', 'af100000-0000-0000-0000-0000000000d4', 'af100000-0000-0000-0000-0000000000d5', 'af100000-0000-0000-0000-0000000000d6')), '6 žádná faktura u přeskočených');
-- Přeskočená zakázka za 0 Kč dostane cenu → při dalším vydání se zkusí znovu.
update public.tickets set status = 'done', performed_repairs = '[{"name":"Diagnostika","price":200}]' where id = 'af100000-0000-0000-0000-0000000000d3';
select pg_temp.vydej('af100000-0000-0000-0000-0000000000d3');
select testy.rovno('ceka', pg_temp.fronta('af100000-0000-0000-0000-0000000000d3'), '6 přeskočená se po dalším vydání vrátí do fronty');
-- Storno: stav zvolený jako „Storno“ se nikdy nefakturuje.
update public.faktury_auto_nastaveni set stav_key = 'cancelled' where service_id = 'af100000-0000-0000-0000-00000000000a';
update public.tickets set status = 'cancelled' where id = 'af100000-0000-0000-0000-0000000000d8';
select testy.rovno('storno', public.faktura_auto_vytvor('af100000-0000-0000-0000-0000000000d8', pg_temp.telo(800), pg_temp.polozky(800))->>'duvod', '6 storno se přeskočí');
update public.faktury_auto_nastaveni set stav_key = 'issued' where service_id = 'af100000-0000-0000-0000-00000000000a';
-- Zakázka mezitím změnila stav → nic.
update public.tickets set status = 'done' where id = 'af100000-0000-0000-0000-0000000000d3';
select testy.rovno('stav_zmenen', public.faktura_auto_vytvor('af100000-0000-0000-0000-0000000000d3', pg_temp.telo(200), pg_temp.polozky(200))->>'duvod', '6 zakázka mezitím odešla ze stavu');
-- Vypnuto mezi zařazením a zpracováním → nic.
update public.tickets set status = 'received' where id = 'af100000-0000-0000-0000-0000000000d8';
delete from public.faktury_auto_zakazky where ticket_id = 'af100000-0000-0000-0000-0000000000d8';
select pg_temp.vydej('af100000-0000-0000-0000-0000000000d8');
update public.faktury_auto_nastaveni set zapnuto = false where service_id = 'af100000-0000-0000-0000-00000000000a';
select testy.rovno('vypnuto', public.faktura_auto_vytvor('af100000-0000-0000-0000-0000000000d8', pg_temp.telo(800), pg_temp.polozky(800))->>'duvod', '6 vypnuto mezi zařazením a zpracováním');
update public.faktury_auto_nastaveni set zapnuto = true where service_id = 'af100000-0000-0000-0000-00000000000a';

-- Tisk po zaplacení je volba, ve výchozím stavu vypnutá.
select testy.rovno(false, (select tisk_po_zaplaceni from public.faktury_auto_nastaveni where service_id = 'af100000-0000-0000-0000-00000000000a'), '6 tisk po zaplacení je bez zásahu vypnutý');

-- Platí až od zvoleného dne: dřívější vydání se nezařadí, od toho dne ano.
delete from public.faktury_auto_zakazky where ticket_id = 'af100000-0000-0000-0000-0000000000d8';
update public.tickets set status = 'done' where id = 'af100000-0000-0000-0000-0000000000d8';
update public.faktury_auto_nastaveni set platne_od = public.jobi_dnes() + 1 where service_id = 'af100000-0000-0000-0000-00000000000a';
select pg_temp.vydej('af100000-0000-0000-0000-0000000000d8');
select testy.rovno(0::bigint, (select count(*) from public.faktury_auto_zakazky where ticket_id = 'af100000-0000-0000-0000-0000000000d8'), '6 před začátkem platnosti se nic nezařadí');
update public.tickets set status = 'done' where id = 'af100000-0000-0000-0000-0000000000d8';
update public.faktury_auto_nastaveni set platne_od = public.jobi_dnes() where service_id = 'af100000-0000-0000-0000-00000000000a';
select pg_temp.vydej('af100000-0000-0000-0000-0000000000d8');
select testy.rovno('ceka', pg_temp.fronta('af100000-0000-0000-0000-0000000000d8'), '6 v den začátku platnosti se zařadí');

-- ── 7. Pokladna: platba před fakturou ────────────────────────────────────────
insert into public.pokladna_pohyby (service_id, pokladna_id, smer, castka, zpusob, druh, ticket_id, zaokrouhleni) values
  ('af100000-0000-0000-0000-00000000000a', 'af100000-0000-0000-0000-0000000000a0', 'prijem', 1250, 'card', 'zakazka', 'af100000-0000-0000-0000-0000000000d7', 0.50);
select pg_temp.vydej('af100000-0000-0000-0000-0000000000d7');
-- Faktura v korunách: 1 249,50 → 1 250 (zaokrouhlení CZK).
insert into v select 'd7', public.faktura_auto_vytvor('af100000-0000-0000-0000-0000000000d7', pg_temp.telo(1250, 'Platič'), pg_temp.polozky(1250));
select testy.rovno('paid', (select status from public.invoices where id = (select (hodnota->>'invoice_id')::uuid from v where klic = 'd7')), '7 zaplaceno v pokladně → faktura uhrazená');
select testy.rovno('card', (select payment_method from public.invoices where id = (select (hodnota->>'invoice_id')::uuid from v where klic = 'd7')), '7 způsob platby z pokladny');
select testy.rovno((select (hodnota->>'invoice_id')::uuid from v where klic = 'd7'), (select invoice_id from public.pokladna_pohyby where ticket_id = 'af100000-0000-0000-0000-0000000000d7'), '7 pohyb dostal invoice_id');
select testy.rovno(1::bigint, (select count(*) from public.pokladna_pohyby where ticket_id = 'af100000-0000-0000-0000-0000000000d7'), '7 faktura nezaložila žádný pohyb');

-- ── 8. Pokladna: platba až po faktuře ────────────────────────────────────────
-- Po zapnutí se zakázka (přeskočená „vypnuto“) dalším vydáním vrátí do fronty.
update public.tickets set status = 'done' where id = 'af100000-0000-0000-0000-0000000000d8';
select pg_temp.vydej('af100000-0000-0000-0000-0000000000d8');
insert into v select 'd8', public.faktura_auto_vytvor('af100000-0000-0000-0000-0000000000d8', pg_temp.telo(800, 'Pozdní'), pg_temp.polozky(800));
select testy.rovno('issued', (select status from public.invoices where id = (select (hodnota->>'invoice_id')::uuid from v where klic = 'd8')), '8 bez platby vystavená');
insert into public.pokladna_pohyby (service_id, pokladna_id, smer, castka, zpusob, druh, ticket_id) values
  ('af100000-0000-0000-0000-00000000000a', 'af100000-0000-0000-0000-0000000000a0', 'prijem', 800, 'cash', 'zakazka', 'af100000-0000-0000-0000-0000000000d8');
select testy.rovno('paid', (select status from public.invoices where id = (select (hodnota->>'invoice_id')::uuid from v where klic = 'd8')), '8 platba po faktuře → uhrazená');
select testy.rovno('cash', (select payment_method from public.invoices where id = (select (hodnota->>'invoice_id')::uuid from v where klic = 'd8')), '8 způsob hotově');
select testy.rovno((select (hodnota->>'invoice_id')::uuid from v where klic = 'd8'), (select invoice_id from public.pokladna_pohyby where ticket_id = 'af100000-0000-0000-0000-0000000000d8'), '8 zpětně propojený pohyb');

-- ── 9. Koncept + platba → při vystavení uhrazená ─────────────────────────────
update public.faktury_auto_nastaveni set rezim = 'koncept' where service_id = 'af100000-0000-0000-0000-00000000000a';
insert into public.pokladna_pohyby (service_id, pokladna_id, smer, castka, zpusob, druh, ticket_id) values
  ('af100000-0000-0000-0000-00000000000a', 'af100000-0000-0000-0000-0000000000a0', 'prijem', 300, 'transfer', 'zakazka', 'af100000-0000-0000-0000-0000000000d9');
select pg_temp.vydej('af100000-0000-0000-0000-0000000000d9');
insert into v select 'd9', public.faktura_auto_vytvor('af100000-0000-0000-0000-0000000000d9', pg_temp.telo(300, 'Koncept'), pg_temp.polozky(300));
select testy.rovno('draft', (select status from public.invoices where id = (select (hodnota->>'invoice_id')::uuid from v where klic = 'd9')), '9 režim koncept → koncept');
select testy.rovno('hotovo:koncept', pg_temp.fronta('af100000-0000-0000-0000-0000000000d9'), '9 fronta hotovo, koncept');
select testy.rovno('transfer', (select payment_method from public.invoices where id = (select (hodnota->>'invoice_id')::uuid from v where klic = 'd9')), '9 koncept má předvyplněný způsob platby');
update public.invoices set status = 'issued' where id = (select (hodnota->>'invoice_id')::uuid from v where klic = 'd9');
select testy.rovno('paid', (select status from public.invoices where id = (select (hodnota->>'invoice_id')::uuid from v where klic = 'd9')), '9 vystavení zaplaceného konceptu → uhrazená');

-- ── 10. Souhrnná faktura za měsíc ────────────────────────────────────────────
insert into v select 's1', public.faktura_auto_souhrn_vytvor('af100000-0000-0000-0000-00000000000a', 'af100000-0000-0000-0000-0000000000c2', null, '2027-01',
  pg_temp.telo(3500, 'Alza (B2B)') || '{"notes":"Souhrnná faktura za 2 zakázky"}',
  pg_temp.polozky(3500),
  '[{"ticket_id":"af100000-0000-0000-0000-0000000000d4","castka":3000},{"ticket_id":"af100000-0000-0000-0000-0000000000d5","castka":500}]');
select testy.rovno('hotovo', (select hodnota->>'stav' from v where klic = 's1'), '10 souhrnný koncept vytvořen');
select testy.rovno('draft', (select status from public.invoices where id = (select (hodnota->>'invoice_id')::uuid from v where klic = 's1')), '10 souhrnná je koncept');
select testy.rovno(2::bigint, (select count(*) from public.invoice_tickets where invoice_id = (select (hodnota->>'invoice_id')::uuid from v where klic = 's1')), '10 kryje obě zakázky');
select testy.rovno('existuje', public.faktura_auto_souhrn_vytvor('af100000-0000-0000-0000-00000000000a', 'af100000-0000-0000-0000-0000000000c2', null, '2027-01',
  pg_temp.telo(3500, 'Alza (B2B)'), pg_temp.polozky(3500),
  '[{"ticket_id":"af100000-0000-0000-0000-0000000000d4","castka":3000}]')->>'stav', '10 podruhé za stejný měsíc nic nevznikne');
select testy.rovno(1::bigint, (select count(*) from public.invoices where customer_id = 'af100000-0000-0000-0000-0000000000c2'), '10 pořád jedna souhrnná faktura');
-- Zakázka už vyfakturovaná jinde: chyba, žádný koncept, číslo z řady se nespálí.
select testy.rovno('chyba', public.faktura_auto_souhrn_vytvor('af100000-0000-0000-0000-00000000000a', 'af100000-0000-0000-0000-0000000000c2', null, '2027-02',
  pg_temp.telo(2490, 'Alza (B2B)'), pg_temp.polozky(2490),
  '[{"ticket_id":"af100000-0000-0000-0000-0000000000d1","castka":2490}]')->>'stav', '10 zakázka s fakturou → chyba');
select testy.rovno('chyba', (select stav from public.faktury_auto_souhrny where mesic = '2027-02'), '10 chyba je vidět');
select testy.rovno(1::bigint, (select count(*) from public.invoices where customer_id = 'af100000-0000-0000-0000-0000000000c2'), '10 při chybě žádná faktura');
-- Zakázka cizího servisu do souhrnu nepatří.
insert into public.service_statuses (service_id, key, label, is_final, order_index) values ('af100000-0000-0000-0000-00000000000b', 'received', 'Přijato', false, 1);
insert into public.tickets (id, service_id, title, status, code) values ('af100000-0000-0000-0000-0000000000e1', 'af100000-0000-0000-0000-00000000000b', 'Cizí', 'received', 'B-1');
select testy.rovno('chyba', public.faktura_auto_souhrn_vytvor('af100000-0000-0000-0000-00000000000a', 'af100000-0000-0000-0000-0000000000c2', null, '2027-03',
  pg_temp.telo(100, 'Alza (B2B)'), pg_temp.polozky(100),
  '[{"ticket_id":"af100000-0000-0000-0000-0000000000e1","castka":100}]')->>'stav', '10 zakázka servisu B → chyba');
select testy.rovno(0::bigint, (select count(*) from public.invoice_tickets where ticket_id = 'af100000-0000-0000-0000-0000000000e1'), '10 zakázka B nepropojená');

-- ── 11. Člen vidí výsledek, cizí ne ──────────────────────────────────────────
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000af0a2', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select testy.rovno(true, (select count(*) > 0 from public.faktury_auto_zakazky), '11 člen servisu vidí výsledky automatiky');
do $$
begin
  update public.faktury_auto_nastaveni set zapnuto = false where service_id = 'af100000-0000-0000-0000-00000000000a';
  if exists (select 1 from public.faktury_auto_nastaveni where service_id = 'af100000-0000-0000-0000-00000000000a' and not zapnuto) then
    raise exception 'FAIL 11 člen vypnul automatiku';
  end if;
  raise notice 'ok  11 člen nastavení nezmění';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000af0b9', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select testy.rovno(0::bigint, (select count(*) from public.faktury_auto_zakazky), '11 cizí uživatel nevidí nic');
select testy.rovno(0::bigint, (select count(*) from public.faktury_auto_nastaveni), '11 cizí uživatel nevidí nastavení');
reset role;

rollback;
