-- Testy migrace 20270128100000_fakturace_zamek_dokladu.sql.
--
-- Běží proti LOKÁLNÍ databázi se všemi migracemi, NIKDY proti produkci
-- (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1). Vše v transakci
-- s rollbackem.
--
--   Z1 koncept jde měnit i smazat; vystavením se zapíše vystaveno_at,
--   Z2 vystavený doklad: obsah, číslo ani odběratele klient nezmění, nevrátí
--      ho do konceptu, nesmaže ani nedá do koše; stav, úhradu a interní
--      poznámku změnit jde; neznámý stav neprojde; storno je konečné,
--   Z3 položky jdou měnit jen u konceptu (a krátce po vystavení kvůli starší
--      verzi aplikace),
--   Z4 funkce serveru zámkem procházejí (Pokladna označí fakturu zaplacenou),
--   Z5 číselná řada: přímý zápis ne, cizí řada a vzdálený rok ne.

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

create or replace function testy.prihlas(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal1')::text, true),
         set_config('request.jwt.claim.sub', p_uid::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true);
$$;

create or replace function testy.chyba(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;
grant execute on all functions in schema testy to authenticated;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000fe101', 'fz-vlastnik@example.com'),
  ('00000000-0000-0000-0000-0000000fe102', 'fz-technik@example.com')
on conflict do nothing;

set client_min_messages = notice;

begin;

set local session_replication_role = replica;
insert into public.services (id, name, active) values ('fe100000-0000-4000-8000-00000000000a', 'Firma Epsilon', true);
insert into public.service_entitlements (service_id, module, zdroj) values
  ('fe100000-0000-4000-8000-00000000000a', 'access', 'rucne'),
  ('fe100000-0000-4000-8000-00000000000a', 'invoices', 'rucne');
insert into public.service_memberships (service_id, user_id, role, capabilities) values
  ('fe100000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000fe101', 'owner', '{}'::jsonb),
  ('fe100000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000fe102', 'member', '{}'::jsonb);
insert into public.pokladny (id, service_id, branch_id, nazev) values
  ('fe100000-0000-4000-8000-0000000000c1', 'fe100000-0000-4000-8000-00000000000a', null, 'Hlavní');
insert into public.invoices (id, service_id, number, status, total, customer_name, vystaveno_at) values
  ('fe100000-0000-4000-8000-0000000000e1', 'fe100000-0000-4000-8000-00000000000a', 'FV-Z-1', 'draft',     100, 'Jan', null),
  ('fe100000-0000-4000-8000-0000000000e2', 'fe100000-0000-4000-8000-00000000000a', 'FV-Z-2', 'issued',    1000, 'Jan', now() - interval '1 day'),
  ('fe100000-0000-4000-8000-0000000000e3', 'fe100000-0000-4000-8000-00000000000a', 'FV-Z-3', 'paid',      500, 'Jan', now() - interval '1 day'),
  ('fe100000-0000-4000-8000-0000000000e4', 'fe100000-0000-4000-8000-00000000000a', 'FV-Z-4', 'cancelled', 500, 'Jan', now() - interval '1 day'),
  ('fe100000-0000-4000-8000-0000000000e5', 'fe100000-0000-4000-8000-00000000000a', 'FV-Z-5', 'draft',     300, 'Jan', null),
  ('fe100000-0000-4000-8000-0000000000e6', 'fe100000-0000-4000-8000-00000000000a', 'FV-Z-6', 'issued',    200, 'Jan', now() - interval '1 day');
insert into public.invoice_items (id, invoice_id, sort_order, name, qty, unit, unit_price, vat_rate, line_total) values
  ('fe100000-0000-4000-8000-0000000000f1', 'fe100000-0000-4000-8000-0000000000e1', 0, 'Oprava', 1, 'ks', 100, 0, 100),
  ('fe100000-0000-4000-8000-0000000000f2', 'fe100000-0000-4000-8000-0000000000e2', 0, 'Oprava', 1, 'ks', 1000, 0, 1000);
set local session_replication_role = origin;

-- Technik (běžný člen) přímým zápisem přes REST.
select testy.prihlas('00000000-0000-0000-0000-0000000fe102');
set local role authenticated;

-- ── Z1) Koncept ──────────────────────────────────────────────────────────
update public.invoices set total = 150, customer_name = 'Jana' where id = 'fe100000-0000-4000-8000-0000000000e1';
update public.invoice_items set unit_price = 150, line_total = 150 where id = 'fe100000-0000-4000-8000-0000000000f1';
select testy.rovno((select total::int from public.invoices where id = 'fe100000-0000-4000-8000-0000000000e1'), 150, 'Z1 koncept jde upravit');
select testy.rovno((select vystaveno_at is null from public.invoices where id = 'fe100000-0000-4000-8000-0000000000e1'), true, 'Z1 koncept nemá vystaveno_at');
update public.invoices set status = 'issued' where id = 'fe100000-0000-4000-8000-0000000000e1';
select testy.rovno((select vystaveno_at is not null from public.invoices where id = 'fe100000-0000-4000-8000-0000000000e1'), true, 'Z1 vystavením se zapíše vystaveno_at');
-- Starší verze aplikace zapisuje položky hned po vystavení.
insert into public.invoice_items (invoice_id, sort_order, name, qty, unit, unit_price, vat_rate, line_total)
  values ('fe100000-0000-4000-8000-0000000000e1', 1, 'Díl', 1, 'ks', 10, 0, 10);
select testy.rovno((select count(*)::int from public.invoice_items where invoice_id = 'fe100000-0000-4000-8000-0000000000e1'), 2, 'Z1 položky jdou zapsat těsně po vystavení');
update public.invoices set deleted_at = now() where id = 'fe100000-0000-4000-8000-0000000000e5';
select testy.rovno((select deleted_at is not null from public.invoices where id = 'fe100000-0000-4000-8000-0000000000e5'), true, 'Z1 koncept jde dát do koše');

-- ── Z2) Vystavený doklad ─────────────────────────────────────────────────
select testy.rovno(testy.chyba($$update public.invoices set total = 1 where id = 'fe100000-0000-4000-8000-0000000000e2'$$) like 'Vystavený doklad FV-Z-2 je zamčený, změnit nejde: total%',
  true, 'Z2 částku vystaveného dokladu změnit nejde');
select testy.rovno(testy.chyba($$update public.invoices set number = 'FV-X', customer_name = 'Někdo jiný', issue_date = current_date - 30 where id = 'fe100000-0000-4000-8000-0000000000e2'$$) like '%změnit nejde: customer_name, issue_date, number%',
  true, 'Z2 číslo, odběratele ani datum změnit nejde');
select testy.rovno(testy.chyba($$update public.invoices set status = 'draft' where id = 'fe100000-0000-4000-8000-0000000000e3'$$) like '%nejde vrátit do konceptu%',
  true, 'Z2 zaplacený doklad nejde vrátit do konceptu');
select testy.rovno(testy.chyba($$update public.invoices set status = 'banan' where id = 'fe100000-0000-4000-8000-0000000000e2'$$) is not null,
  true, 'Z2 neznámý stav neprojde');
select testy.rovno(testy.chyba($$delete from public.invoices where id = 'fe100000-0000-4000-8000-0000000000e2'$$) like 'Vystavený doklad FV-Z-2 nejde smazat%',
  true, 'Z2 vystavený doklad nejde smazat');
select testy.rovno(testy.chyba($$update public.invoices set deleted_at = now() where id = 'fe100000-0000-4000-8000-0000000000e2'$$) like '%nejde smazat%',
  true, 'Z2 vystavený doklad nejde dát do koše');
select testy.rovno(testy.chyba($$update public.invoices set status = 'cancelled' where id = 'fe100000-0000-4000-8000-0000000000e3'$$) like 'Zaplacený doklad FV-Z-3 nejde stornovat%',
  true, 'Z2 zaplacený doklad nejde stornovat');
select testy.rovno(testy.chyba($$update public.invoices set status = 'issued' where id = 'fe100000-0000-4000-8000-0000000000e4'$$) like 'Stornovaný doklad FV-Z-4 už nejde měnit%',
  true, 'Z2 storno je konečné');
-- Co jde: stav, úhrada, odeslání, interní poznámka.
update public.invoices set status = 'sent', sent_at = now(), internal_note = 'volat po 14. hodině' where id = 'fe100000-0000-4000-8000-0000000000e2';
update public.invoices set status = 'paid', paid_at = now(), payment_method = 'transfer' where id = 'fe100000-0000-4000-8000-0000000000e2';
update public.invoices set status = 'sent', paid_at = null, payment_method = null where id = 'fe100000-0000-4000-8000-0000000000e2';
select testy.rovno((select status from public.invoices where id = 'fe100000-0000-4000-8000-0000000000e2'), 'sent', 'Z2 stav, úhradu a její vrácení změnit jde');
select testy.rovno((select count(*)::int from public.invoices where id = 'fe100000-0000-4000-8000-0000000000e2'), 1, 'Z2 doklad po pokusech o smazání existuje');

-- ── Z3) Položky ──────────────────────────────────────────────────────────
select testy.rovno(testy.chyba($$update public.invoice_items set unit_price = 1 where id = 'fe100000-0000-4000-8000-0000000000f2'$$) like 'Doklad FV-Z-2 je vystavený, položky už měnit nejde%',
  true, 'Z3 položku vystaveného dokladu změnit nejde');
select testy.rovno(testy.chyba($$delete from public.invoice_items where id = 'fe100000-0000-4000-8000-0000000000f2'$$) is not null, true, 'Z3 ani smazat');
select testy.rovno(testy.chyba($$insert into public.invoice_items (invoice_id, sort_order, name, qty, unit, unit_price, vat_rate, line_total)
  values ('fe100000-0000-4000-8000-0000000000e2', 5, 'Navíc', 1, 'ks', 5, 0, 5)$$) is not null, true, 'Z3 ani přidat');
select testy.rovno((select unit_price::int from public.invoice_items where id = 'fe100000-0000-4000-8000-0000000000f2'), 1000, 'Z3 položka zůstala');

-- ── Z4) Funkce serveru ───────────────────────────────────────────────────
select public.pokladna_zaplatit('fe100000-0000-4000-8000-0000000000c1', 'faktura', 200, 'cash', null, 'fe100000-0000-4000-8000-0000000000e6');
select testy.rovno((select status from public.invoices where id = 'fe100000-0000-4000-8000-0000000000e6'), 'paid', 'Z4 Pokladna označí fakturu zaplacenou');
select testy.rovno((select count(*)::int from public.invoice_events where invoice_id = 'fe100000-0000-4000-8000-0000000000e6'), 1, 'Z4 a zapíše to do historie');
select testy.rovno(testy.chyba($$update public.invoice_events set payload = '{}'::jsonb where invoice_id = 'fe100000-0000-4000-8000-0000000000e6'$$) is not null, true, 'Z4 historii klient nepřepíše');
select testy.rovno(testy.chyba($$delete from public.invoice_events where invoice_id = 'fe100000-0000-4000-8000-0000000000e6'$$) is not null, true, 'Z4 ani nesmaže');

-- ── Z5) Číselná řada ─────────────────────────────────────────────────────
select testy.rovno(public.next_invoice_number('fe100000-0000-4000-8000-00000000000a', 'FV', extract(year from now())::int) like 'FV%-0001', true, 'Z5 číslo z vlastní řady');
select testy.rovno(testy.chyba($$select public.next_invoice_number('fe100000-0000-4000-8000-00000000000a', 'XYZ', extract(year from now())::int)$$) like 'Neznámá číselná řada%',
  true, 'Z5 vymyšlená řada neprojde');
select testy.rovno(testy.chyba($$select public.next_invoice_number('fe100000-0000-4000-8000-00000000000a', 'FVQ', extract(year from now())::int)$$) like 'Neznámá číselná řada%',
  true, 'Z5 řada firmy, kterou servis nemá, neprojde');
select testy.rovno(testy.chyba($$select public.next_invoice_number('fe100000-0000-4000-8000-00000000000a', 'FV', 2099)$$) like 'Číslo dokladu jde vzít jen%',
  true, 'Z5 vzdálený rok neprojde');
select testy.rovno(testy.chyba($$update public.invoice_series set next_value = 1 where service_id = 'fe100000-0000-4000-8000-00000000000a'$$) is not null,
  true, 'Z5 počitadlo řady klient nepřepíše');
select testy.rovno(testy.chyba($$insert into public.invoice_series (service_id, prefix, year, next_value) values ('fe100000-0000-4000-8000-00000000000a', 'FV', 2031, 50)$$) is not null,
  true, 'Z5 ani nezaloží');
select testy.rovno(public.next_invoice_number('fe100000-0000-4000-8000-00000000000a', 'FV', extract(year from now())::int) like 'FV%-0002', true, 'Z5 řada pokračuje');

-- Backend (bez přihlášeného uživatele) smí i jinou řadu – API a automat.
reset role;
select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'service_role', true);
update public.invoices set total = 999 where id = 'fe100000-0000-4000-8000-0000000000e6';
select testy.rovno((select total::int from public.invoices where id = 'fe100000-0000-4000-8000-0000000000e6'), 999, 'Z4 funkce serveru zámkem prochází');

rollback;
