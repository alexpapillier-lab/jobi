-- Testy migrace 20270127100000_fakturace_opravy_etapa0.sql.
--
-- Běží proti LOKÁLNÍ databázi se všemi migracemi, NIKDY proti produkci
-- (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1). Vše v transakci
-- s rollbackem.
--
--   F1 Pokladna: částečná platba fakturu nezaplatí, doplatek ano; stornovaná
--      faktura, dobropis a faktura v cizí měně se neplatí; platba zakázky se
--      stornovanou fakturou projde bez odkazu na ni; koncept zůstane
--      konceptem a zaplaceným se stane při vystavení; storno zálohy vrátí
--      fakturu mezi vystavené; platba zakázky bez faktury projde,
--   F2 dobropisy nepřesáhnou částku faktury; fakturu s dobropisem nejde
--      stornovat; položka dobropisu má kladné množství a zápornou cenu,
--   F3 zakázky podle IČO bez ohledu na mezery.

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
  ('00000000-0000-0000-0000-0000000fe001', 'fe0-vlastnik@example.com')
on conflict do nothing;

set client_min_messages = notice;

begin;

set local session_replication_role = replica;
insert into public.services (id, name, active) values ('fe000000-0000-4000-8000-00000000000a', 'Firma Delta', true);
insert into public.service_entitlements (service_id, module, zdroj) values
  ('fe000000-0000-4000-8000-00000000000a', 'access', 'rucne'),
  ('fe000000-0000-4000-8000-00000000000a', 'invoices', 'rucne');
insert into public.service_memberships (service_id, user_id, role, capabilities) values
  ('fe000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000fe001', 'owner', '{}'::jsonb);
insert into public.pokladny (id, service_id, branch_id, nazev) values
  ('fe000000-0000-4000-8000-0000000000c1', 'fe000000-0000-4000-8000-00000000000a', null, 'Hlavní');
insert into public.tickets (id, service_id, code, customer_ico) values
  ('fe000000-0000-4000-8000-0000000000d1', 'fe000000-0000-4000-8000-00000000000a', 'F-T1', '123 45 678'),
  ('fe000000-0000-4000-8000-0000000000d2', 'fe000000-0000-4000-8000-00000000000a', 'F-T2', null),
  ('fe000000-0000-4000-8000-0000000000d3', 'fe000000-0000-4000-8000-00000000000a', 'F-T3', null),
  ('fe000000-0000-4000-8000-0000000000d4', 'fe000000-0000-4000-8000-00000000000a', 'F-T4', '87654321');
insert into public.invoices (id, service_id, number, status, kind, currency, ticket_id, total) values
  ('fe000000-0000-4000-8000-0000000000e1', 'fe000000-0000-4000-8000-00000000000a', 'FV-F-1', 'issued',    'invoice', 'CZK', null, 1000),
  ('fe000000-0000-4000-8000-0000000000e2', 'fe000000-0000-4000-8000-00000000000a', 'FV-F-2', 'cancelled', 'invoice', 'CZK', null, 500),
  ('fe000000-0000-4000-8000-0000000000e3', 'fe000000-0000-4000-8000-00000000000a', 'FV-F-3', 'issued',    'invoice', 'EUR', null, 100),
  ('fe000000-0000-4000-8000-0000000000e4', 'fe000000-0000-4000-8000-00000000000a', 'FV-F-4', 'draft',     'invoice', 'CZK', 'fe000000-0000-4000-8000-0000000000d1', 300),
  ('fe000000-0000-4000-8000-0000000000e5', 'fe000000-0000-4000-8000-00000000000a', 'FV-F-5', 'issued',    'invoice', 'CZK', 'fe000000-0000-4000-8000-0000000000d2', 1000),
  ('fe000000-0000-4000-8000-0000000000e6', 'fe000000-0000-4000-8000-00000000000a', 'FV-F-6', 'issued',    'invoice', 'CZK', null, 121),
  ('fe000000-0000-4000-8000-0000000000e7', 'fe000000-0000-4000-8000-00000000000a', 'FV-F-7', 'cancelled', 'invoice', 'CZK', 'fe000000-0000-4000-8000-0000000000d3', 200),
  ('fe000000-0000-4000-8000-0000000000e8', 'fe000000-0000-4000-8000-00000000000a', 'DB-F-8', 'issued',    'credit_note', 'CZK', null, -50);
-- Koncept, který se v testu vystavuje, má položku (bez ní ho vystavit nejde).
insert into public.invoice_items (invoice_id, sort_order, name, qty, unit, unit_price, vat_rate, line_total) values
  ('fe000000-0000-4000-8000-0000000000e4', 0, 'Oprava', 1, 'ks', 300, 0, 300);
set local session_replication_role = origin;

select testy.prihlas('00000000-0000-0000-0000-0000000fe001');
set local role authenticated;

-- ── F1) Pokladna ─────────────────────────────────────────────────────────
select public.pokladna_zaplatit('fe000000-0000-4000-8000-0000000000c1', 'faktura', 100, 'cash', null, 'fe000000-0000-4000-8000-0000000000e1');
select testy.rovno((select status from public.invoices where id = 'fe000000-0000-4000-8000-0000000000e1'), 'issued', 'F1 platba 100 z 1 000 fakturu nezaplatí');
select public.pokladna_zaplatit('fe000000-0000-4000-8000-0000000000c1', 'faktura', 900, 'card', null, 'fe000000-0000-4000-8000-0000000000e1');
select testy.rovno((select status || '/' || payment_method from public.invoices where id = 'fe000000-0000-4000-8000-0000000000e1'), 'paid/card', 'F1 doplatek fakturu zaplatí');

select testy.rovno(testy.chyba($$select public.pokladna_zaplatit('fe000000-0000-4000-8000-0000000000c1', 'faktura', 500, 'cash', null, 'fe000000-0000-4000-8000-0000000000e2')$$),
  'Faktura je stornovaná.', 'F1 stornovaná faktura se neplatí');
select testy.rovno((select status from public.invoices where id = 'fe000000-0000-4000-8000-0000000000e2'), 'cancelled', 'F1 a zůstane stornovaná');
select testy.rovno(testy.chyba($$select public.pokladna_zaplatit('fe000000-0000-4000-8000-0000000000c1', 'faktura', 100, 'cash', null, 'fe000000-0000-4000-8000-0000000000e3')$$) like 'Faktura je v měně EUR%',
  true, 'F1 faktura v cizí měně se v pokladně neplatí');
select testy.rovno(testy.chyba($$select public.pokladna_zaplatit('fe000000-0000-4000-8000-0000000000c1', 'faktura', 50, 'cash', null, 'fe000000-0000-4000-8000-0000000000e8')$$) like 'Dobropis se v Pokladně neplatí%',
  true, 'F1 dobropis se v pokladně neplatí');

-- Zakázka se stornovanou fakturou (starší klient posílá i její id): platba projde bez odkazu.
select testy.rovno((public.pokladna_zaplatit('fe000000-0000-4000-8000-0000000000c1', 'zakazka', 200, 'cash', 'fe000000-0000-4000-8000-0000000000d3', 'fe000000-0000-4000-8000-0000000000e7')).invoice_id,
  null::uuid, 'F1 platba zakázky se stornovanou fakturou projde bez odkazu na ni');
select testy.rovno((select status from public.invoices where id = 'fe000000-0000-4000-8000-0000000000e7'), 'cancelled', 'F1 stornovaná faktura zakázky se neoživí');

-- Platba zakázky bez faktury.
select testy.rovno((public.pokladna_zaplatit('fe000000-0000-4000-8000-0000000000c1', 'zakazka', 50, 'cash', 'fe000000-0000-4000-8000-0000000000d4', null)).castka,
  50::numeric(12,2), 'F1 platba zakázky bez faktury projde');

-- Koncept: zůstane konceptem, zaplaceným se stane při vystavení (způsob z platby).
select public.pokladna_zaplatit('fe000000-0000-4000-8000-0000000000c1', 'zakazka', 300, 'card', 'fe000000-0000-4000-8000-0000000000d1', 'fe000000-0000-4000-8000-0000000000e4');
select testy.rovno((select status from public.invoices where id = 'fe000000-0000-4000-8000-0000000000e4'), 'draft', 'F1 platba koncept nezaplatí');
update public.invoices set status = 'issued' where id = 'fe000000-0000-4000-8000-0000000000e4';
select testy.rovno((select status || '/' || payment_method from public.invoices where id = 'fe000000-0000-4000-8000-0000000000e4'), 'paid/card', 'F1 zaplacený koncept je po vystavení uhrazený');

-- Záloha 400 + platba 600 = zaplaceno; storno zálohy vrátí fakturu mezi vystavené.
select public.pokladna_zaplatit('fe000000-0000-4000-8000-0000000000c1', 'zaloha', 400, 'cash', 'fe000000-0000-4000-8000-0000000000d2', null, 0, null, 'fe000000-0000-4000-8000-000000000101');
select public.pokladna_zaplatit('fe000000-0000-4000-8000-0000000000c1', 'zakazka', 600, 'cash', 'fe000000-0000-4000-8000-0000000000d2', 'fe000000-0000-4000-8000-0000000000e5');
select testy.rovno((select status from public.invoices where id = 'fe000000-0000-4000-8000-0000000000e5'), 'paid', 'F1 záloha a doplatek fakturu zaplatí');
select public.pokladna_storno((select id from public.pokladna_pohyby where klic = 'fe000000-0000-4000-8000-000000000101'), 'omyl');
select testy.rovno((select status from public.invoices where id = 'fe000000-0000-4000-8000-0000000000e5'), 'issued', 'F1 storno zálohy vrátí fakturu mezi vystavené');

-- ── F2) Dobropisy ────────────────────────────────────────────────────────
insert into public.invoices (id, service_id, number, status, kind, issue_date, due_date, total, related_invoice_id) values
  ('fe000000-0000-4000-8000-0000000000f1', 'fe000000-0000-4000-8000-00000000000a', 'DB-F-1', 'draft', 'credit_note', current_date, current_date, -121, 'fe000000-0000-4000-8000-0000000000e6');
insert into public.invoice_items (invoice_id, sort_order, name, qty, unit, unit_price, vat_rate, line_total) values
  ('fe000000-0000-4000-8000-0000000000f1', 0, 'Oprava', 1, 'ks', -100, 21, -100);
select testy.rovno((select count(*)::int from public.invoice_items where invoice_id = 'fe000000-0000-4000-8000-0000000000f1'), 1, 'F2 položka dobropisu: kladné množství, záporná cena');
select testy.rovno(testy.chyba($$insert into public.invoice_items (invoice_id, sort_order, name, qty, unit, unit_price, vat_rate, line_total)
  values ('fe000000-0000-4000-8000-0000000000f1', 1, 'Oprava', -1, 'ks', 100, 21, -100)$$) is not null, true, 'F2 záporné množství databáze dál odmítá');
select testy.rovno(testy.chyba($$insert into public.invoices (service_id, number, status, kind, issue_date, due_date, total, related_invoice_id)
  values ('fe000000-0000-4000-8000-00000000000a', 'DB-F-2', 'draft', 'credit_note', current_date, current_date, -10, 'fe000000-0000-4000-8000-0000000000e6')$$) like 'Dobropis přesahuje částku faktury FV-F-6%',
  true, 'F2 druhý dobropis nad částku faktury neprojde');
select testy.rovno(testy.chyba($$update public.invoices set total = -6050 where id = 'fe000000-0000-4000-8000-0000000000f1'$$) like 'Dobropis přesahuje%',
  true, 'F2 dobropis nejde zvednout nad částku faktury');
select testy.rovno(testy.chyba($$update public.invoices set status = 'cancelled' where id = 'fe000000-0000-4000-8000-0000000000e6'$$) like 'Faktura má dobropis DB-F-1%',
  true, 'F2 fakturu s dobropisem nejde stornovat');
update public.invoices set status = 'cancelled' where id = 'fe000000-0000-4000-8000-0000000000f1';
select testy.rovno(testy.chyba($$update public.invoices set status = 'cancelled' where id = 'fe000000-0000-4000-8000-0000000000e6'$$), null::text,
  'F2 po stornu dobropisu fakturu stornovat jde');

-- ── F3) Zakázky podle IČO ────────────────────────────────────────────────
select testy.rovno((select count(*)::int from public.zakazky_ids_podle_ico('fe000000-0000-4000-8000-00000000000a', array['12345678'], now() - interval '1 day')), 1,
  'F3 IČO zapsané s mezerami se najde');
select testy.rovno((select count(*)::int from public.zakazky_ids_podle_ico('fe000000-0000-4000-8000-00000000000a', array['12345678', '87654321'], now() - interval '1 day')), 2,
  'F3 víc IČO najednou');

rollback;
