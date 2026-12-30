-- Faktura z okna platby (migrace 20270308100000_faktura_z_okna_platby.sql).
--
-- Hlídá: kdo fakturu smí vyžádat, že vznikne bez změny stavu a vydání k ní
-- nepřidá druhou, firma a její řada, záloha předem, úhrada, chybějící jméno
-- bez spotřeby čísla, souhrnný zákazník, vypnutá automatika a „Platí od“.
-- Souběh hlídá soubeh_faktura_z_okna_platby.sh.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;
create schema if not exists testy;
grant usage on schema testy to authenticated, anon;
create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text)
returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je; end if;
end $$;
grant execute on all functions in schema testy to authenticated, anon;

begin;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000af7a1', 'okno-majitel@example.com'),
  ('00000000-0000-0000-0000-0000000af7a2', 'okno-clen@example.com'),
  ('00000000-0000-0000-0000-0000000af7a3', 'okno-bez-pokladny@example.com'),
  ('00000000-0000-0000-0000-0000000af7a4', 'okno-cizi@example.com');
insert into public.services (id, name) values
  ('af700000-0000-0000-0000-00000000000a', 'Okno A'), ('af700000-0000-0000-0000-00000000000b', 'Okno B');
insert into public.service_memberships (service_id, user_id, role, capabilities) values
  ('af700000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000af7a1', 'owner', '{}'),
  ('af700000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000af7a2', 'member', '{}'),
  ('af700000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000af7a3', 'member', '{"can_use_pokladna": false}'),
  ('af700000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000af7a4', 'owner', '{}');
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj)
select s::uuid, m, null, null, 'rucne' from unnest(array['af700000-0000-0000-0000-00000000000a', 'af700000-0000-0000-0000-00000000000b']) s, unnest(array['access', 'invoices']) m;
insert into public.firmy (id, service_id, nazev, kod) values ('af700000-0000-0000-0000-0000000000f1', 'af700000-0000-0000-0000-00000000000a', 'Firma Beta', 'B');
insert into public.service_statuses (service_id, key, label, is_final, order_index) values
  ('af700000-0000-0000-0000-00000000000a', 'received', 'Přijato', false, 1), ('af700000-0000-0000-0000-00000000000a', 'issued', 'Vydáno', true, 2);
insert into public.customers (id, service_id, name, souhrnna_faktura_mesicne) values ('af700000-0000-0000-0000-0000000000c1', 'af700000-0000-0000-0000-00000000000a', 'Souhrnný', true);
insert into public.tickets (id, service_id, title, status, code, customer_id, customer_name, firma_id, performed_repairs)
select ('af700000-0000-0000-0000-0000000000d' || i)::uuid, 'af700000-0000-0000-0000-00000000000a', 'Telefon', 'received', 'O-' || i,
       case i when 3 then 'af700000-0000-0000-0000-0000000000c1'::uuid end, 'Zákazník', case i when 1 then 'af700000-0000-0000-0000-0000000000f1'::uuid end, '[{"name":"Displej","price":1000}]'
  from generate_series(1, 6) i;
insert into public.pokladny (id, service_id, nazev) values ('af700000-0000-0000-0000-0000000000a0', 'af700000-0000-0000-0000-00000000000a', 'Pult');

create or replace function pg_temp.kdo(p text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', case when p = '' then '' else '00000000-0000-0000-0000-0000000af7a' || p end, true),
         set_config('request.jwt.claim.role', case when p = '' then 'service_role' else 'authenticated' end, true) $$;
create or replace function pg_temp.t(i int) returns uuid language sql as $$ select ('af700000-0000-0000-0000-0000000000d' || i)::uuid $$;
-- Totéž, co udělá edge funkce: složená hlavička a položky.
create or replace function pg_temp.vytvor(i int, p_jmeno text default 'Zákazník') returns jsonb language sql as $$
  select public.faktura_auto_vytvor(pg_temp.t(i),
    jsonb_build_object('customer_name', p_jmeno, 'supplier_name', 'Servis', 'issue_date', '2027-01-15', 'subtotal', 1000, 'vat_amount', 0, 'total', 1000, 'rounding', 0),
    '[{"sort_order":0,"name":"Displej","qty":1,"unit":"ks","unit_price":1000,"vat_rate":0,"line_total":1000}]') $$;

-- 1. Vypnutá automatika, režim koncept a „Platí od“ v budoucnu: nic se nezařadí.
select pg_temp.kdo('2');
select testy.rovno('vypnuto', public.faktura_auto_pred_platbou(pg_temp.t(1)) ->> 'duvod', '1 bez nastavení');
select pg_temp.kdo('');
insert into public.faktury_auto_nastaveni (service_id, zapnuto, stav_key, rezim) values ('af700000-0000-0000-0000-00000000000a', true, 'issued', 'koncept');
select pg_temp.kdo('2');
select testy.rovno('vypnuto', public.faktura_auto_pred_platbou(pg_temp.t(1)) ->> 'duvod', '1 režim koncept');
select pg_temp.kdo('');
update public.faktury_auto_nastaveni set rezim = 'vystavit', platne_od = public.jobi_dnes() + 1 where service_id = 'af700000-0000-0000-0000-00000000000a';
select pg_temp.kdo('2');
select testy.rovno('vypnuto', public.faktura_auto_pred_platbou(pg_temp.t(1)) ->> 'duvod', '1 platí až od zítřka');
select testy.rovno(0::bigint, (select count(*) from public.faktury_auto_zakazky where service_id = 'af700000-0000-0000-0000-00000000000a'), '1 fronta prázdná');
select pg_temp.kdo('');
update public.faktury_auto_nastaveni set platne_od = public.jobi_dnes() where service_id = 'af700000-0000-0000-0000-00000000000a';

-- 2. Práva: bez pokladny, cizí servis, nepřihlášený.
do $$
declare k text;
begin
  foreach k in array array['3', '4'] loop
    perform pg_temp.kdo(k);
    begin
      perform public.faktura_auto_pred_platbou(pg_temp.t(1));
      raise exception 'FAIL 2 fakturu vyžádal uživatel %', k;
    exception when insufficient_privilege then null; end;
  end loop;
end $$;
select testy.rovno(false, has_function_privilege('anon', 'public.faktura_auto_pred_platbou(uuid)', 'execute'), '2 anon nesmí');
select testy.rovno(false, has_function_privilege('authenticated', 'public.faktura_auto_vytvor(uuid, jsonb, jsonb)', 'execute'), '2 samotné vytvoření zůstává serveru');

-- 3. Faktura vznikne bez změny stavu, na firmu zakázky a v její řadě.
select pg_temp.kdo('2');
select testy.rovno('ceka', public.faktura_auto_pred_platbou(pg_temp.t(1)) ->> 'stav', '3 zařazeno');
select testy.rovno('ceka', public.faktura_auto_pred_platbou(pg_temp.t(1)) ->> 'stav', '3 druhé klepnutí nic nezmění');
select pg_temp.kdo('');
select testy.rovno('issued', pg_temp.vytvor(1) ->> 'status', '3 vystavena');
select testy.rovno('FVB2027-0001', (select number from public.invoices where ticket_id = pg_temp.t(1)), '3 řada firmy');
select testy.rovno('received', (select status from public.tickets where id = pg_temp.t(1)), '3 stav zakázky zůstal');
select pg_temp.kdo('2');
select testy.rovno('FVB2027-0001', public.faktura_auto_pred_platbou(pg_temp.t(1)) ->> 'cislo', '3 další vyžádání vrátí hotovou');

-- 4. Zaplacení a vydání: faktura uhrazená, druhá nevznikne.
select testy.rovno(true, (public.pokladna_zaplatit('af700000-0000-0000-0000-0000000000a0', 'faktura', 1000, 'card', pg_temp.t(1), (select id from public.invoices where ticket_id = pg_temp.t(1)), p_zaplaceno_dosud => 0)).id is not null, '4 zaplaceno');
select pg_temp.kdo('');
update public.tickets set status = 'issued' where id = pg_temp.t(1);
select testy.rovno('hotovo', (select stav from public.faktury_auto_zakazky where ticket_id = pg_temp.t(1)), '4 fronta zůstala hotová');
select testy.rovno('hotovo', pg_temp.vytvor(1) ->> 'stav', '4 zpracování po vydání vrátí tutéž');
select testy.rovno('paid', (select string_agg(status, ',') from public.invoices where ticket_id = pg_temp.t(1)), '4 jedna faktura, zaplacená');

-- 5. Chybí jméno: žádný koncept, číslo se nespotřebuje. Vydání připraví koncept jako dosud.
select pg_temp.kdo('2');
select public.faktura_auto_pred_platbou(pg_temp.t(2)) \g /dev/null
select pg_temp.kdo('');
select testy.rovno('neuplne', pg_temp.vytvor(2, '') ->> 'duvod', '5 bez jména');
select testy.rovno(0::bigint, (select count(*) from public.invoices where ticket_id = pg_temp.t(2)), '5 nic nevzniklo');
update public.tickets set status = 'issued' where id = pg_temp.t(2);
select testy.rovno(false, (select pred_platbou from public.faktury_auto_zakazky where ticket_id = pg_temp.t(2)), '5 vydání = běžná automatika');
select testy.rovno('draft', pg_temp.vytvor(2, '') ->> 'status', '5 vydání připraví koncept');
select testy.rovno('FV2027-0001', (select number from public.invoices where ticket_id = pg_temp.t(2)), '5 první číslo řady');

-- 6. Souhrnný zákazník: vysvětlí se, faktura nevznikne.
select pg_temp.kdo('2');
select public.faktura_auto_pred_platbou(pg_temp.t(3)) \g /dev/null
select pg_temp.kdo('');
select testy.rovno('souhrnna', pg_temp.vytvor(3) ->> 'duvod', '6 souhrnná');

-- 7. Záloha přijatá předem se k faktuře připojí, doplatek ji uhradí.
select pg_temp.kdo('2');
select public.pokladna_zaplatit('af700000-0000-0000-0000-0000000000a0', 'zaloha', 300, 'cash', pg_temp.t(4)) \g /dev/null
select public.faktura_auto_pred_platbou(pg_temp.t(4)) \g /dev/null
select pg_temp.kdo('');
select testy.rovno('issued', pg_temp.vytvor(4) ->> 'status', '7 se zálohou zůstává k úhradě');
select testy.rovno(true, (select invoice_id is not null from public.pokladna_pohyby where ticket_id = pg_temp.t(4)), '7 záloha připojená');
select pg_temp.kdo('2');
select public.pokladna_zaplatit('af700000-0000-0000-0000-0000000000a0', 'faktura', 700, 'card', pg_temp.t(4), (select id from public.invoices where ticket_id = pg_temp.t(4)), p_zaplaceno_dosud => 300) \g /dev/null
select testy.rovno('paid', (select status from public.invoices where ticket_id = pg_temp.t(4)), '7 doplatek uhradil');

-- 8. Zaplaceno dřív, než faktura vznikla (pomalá odpověď): vznikne už uhrazená.
select public.faktura_auto_pred_platbou(pg_temp.t(5)) \g /dev/null
select public.pokladna_zaplatit('af700000-0000-0000-0000-0000000000a0', 'zakazka', 1000, 'card', pg_temp.t(5)) \g /dev/null
select pg_temp.kdo('');
update public.tickets set status = 'issued' where id = pg_temp.t(5);
select testy.rovno('paid', pg_temp.vytvor(5) ->> 'status', '8 rovnou uhrazená');
select testy.rovno(1::bigint, (select count(*) from public.invoices where ticket_id = pg_temp.t(5)), '8 jen jedna');

-- 9. Storno a nové vyžádání: vznikne druhá faktura, změna stavu po stornu sama nic.
select pg_temp.kdo('2');
select public.faktura_auto_pred_platbou(pg_temp.t(6)) \g /dev/null
select pg_temp.kdo('');
select testy.rovno('issued', pg_temp.vytvor(6) ->> 'status', '9 první');
select pg_temp.kdo('2');
select testy.rovno('hotovo', public.faktura_auto_pred_platbou(pg_temp.t(6)) ->> 'stav', '9 platná faktura se nenahradí');
select pg_temp.kdo('');
update public.invoices set status = 'cancelled' where ticket_id = pg_temp.t(6);
update public.tickets set status = 'issued' where id = pg_temp.t(6);
select testy.rovno('hotovo', (select stav from public.faktury_auto_zakazky where ticket_id = pg_temp.t(6)), '9 automatika po stornu nic nezařadí');
update public.tickets set status = 'received' where id = pg_temp.t(6);
select pg_temp.kdo('2');
select testy.rovno('ceka|', (select (x ->> 'stav') || '|' || coalesce(x ->> 'cislo', '') from public.faktura_auto_pred_platbou(pg_temp.t(6)) x), '9 zařazeno znovu, staré číslo se neukáže');
select pg_temp.kdo('');
select testy.rovno('issued', pg_temp.vytvor(6) ->> 'status', '9 druhá');
select testy.rovno('cancelled,issued', (select string_agg(status, ',' order by status) from public.invoices where ticket_id = pg_temp.t(6)), '9 stornovaná a nová');
select testy.rovno('hotovo', pg_temp.vytvor(6) ->> 'stav', '9 opakované zpracování vrátí tutéž');
rollback;
