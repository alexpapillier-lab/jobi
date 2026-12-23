-- Testy migrace 20270130100000_fakturace_dodavatel_a_pravo.sql (část 2).
--
-- Běží proti LOKÁLNÍ databázi se všemi migracemi, NIKDY proti produkci
-- (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1). Vše v transakci
-- s rollbackem.
--
--   P1 člen bez nastaveného práva fakturuje jako dosud (chybějící klíč = ano),
--   P2 člen s odebraným právem faktury čte, ale nezaloží, nezmění ani nesmaže
--      fakturu, položku ani vazbu na zakázku,
--   P3 majitel fakturuje vždy; Pokladna označí fakturu zaplacenou i členovi
--      bez práva (funkce serveru),
--   P4 právo jde členovi uložit (seznam povolených práv ho zná).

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
  ('00000000-0000-0000-0000-0000000fe401', 'fp-vlastnik@example.com'),
  ('00000000-0000-0000-0000-0000000fe402', 'fp-clen@example.com'),
  ('00000000-0000-0000-0000-0000000fe403', 'fp-bez-prava@example.com')
on conflict do nothing;

set client_min_messages = notice;

begin;

set local session_replication_role = replica;
insert into public.services (id, name, active) values ('fe400000-0000-4000-8000-00000000000a', 'Firma Théta', true);
insert into public.service_entitlements (service_id, module, zdroj) values
  ('fe400000-0000-4000-8000-00000000000a', 'access', 'rucne'),
  ('fe400000-0000-4000-8000-00000000000a', 'invoices', 'rucne');
insert into public.service_memberships (service_id, user_id, role, capabilities) values
  ('fe400000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000fe401', 'owner', '{}'::jsonb),
  ('fe400000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000fe402', 'member', '{}'::jsonb),
  ('fe400000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000fe403', 'member', '{"can_manage_invoices": false, "can_use_pokladna": true}'::jsonb);
insert into public.pokladny (id, service_id, branch_id, nazev) values
  ('fe400000-0000-4000-8000-0000000000c1', 'fe400000-0000-4000-8000-00000000000a', null, 'Hlavní');
insert into public.tickets (id, service_id, code) values
  ('fe400000-0000-4000-8000-0000000000d1', 'fe400000-0000-4000-8000-00000000000a', 'P-T1');
insert into public.invoices (id, service_id, number, status, total) values
  ('fe400000-0000-4000-8000-0000000000e1', 'fe400000-0000-4000-8000-00000000000a', 'FV-P-1', 'draft', 100),
  ('fe400000-0000-4000-8000-0000000000e2', 'fe400000-0000-4000-8000-00000000000a', 'FV-P-2', 'issued', 200);
insert into public.invoice_items (id, invoice_id, sort_order, name, qty, unit, unit_price, vat_rate, line_total) values
  ('fe400000-0000-4000-8000-0000000000f1', 'fe400000-0000-4000-8000-0000000000e1', 0, 'Oprava', 1, 'ks', 100, 0, 100);
set local session_replication_role = origin;

-- ── P1) Člen bez nastaveného práva ───────────────────────────────────────
select testy.prihlas('00000000-0000-0000-0000-0000000fe402');
set local role authenticated;
insert into public.invoices (id, service_id, number, status, total) values
  ('fe400000-0000-4000-8000-0000000000e3', 'fe400000-0000-4000-8000-00000000000a', 'FV-P-3', 'draft', 50);
insert into public.invoice_items (invoice_id, sort_order, name, qty, unit, unit_price, vat_rate, line_total) values
  ('fe400000-0000-4000-8000-0000000000e3', 0, 'Díl', 1, 'ks', 50, 0, 50);
update public.invoices set total = 60 where id = 'fe400000-0000-4000-8000-0000000000e3';
select testy.rovno((select total::int from public.invoices where id = 'fe400000-0000-4000-8000-0000000000e3'), 60, 'P1 člen bez nastaveného práva fakturuje jako dosud');

-- ── P2) Člen s odebraným právem ──────────────────────────────────────────
reset role;
select testy.prihlas('00000000-0000-0000-0000-0000000fe403');
set local role authenticated;
select testy.rovno((select count(*)::int from public.invoices where service_id = 'fe400000-0000-4000-8000-00000000000a'), 3, 'P2 faktury čte');
select testy.rovno((select count(*)::int from public.invoice_items where invoice_id = 'fe400000-0000-4000-8000-0000000000e1'), 1, 'P2 i jejich položky');
select testy.rovno(testy.chyba($$insert into public.invoices (service_id, number, status, total) values ('fe400000-0000-4000-8000-00000000000a', 'FV-P-9', 'draft', 1)$$) is not null, true, 'P2 fakturu nezaloží');
select testy.rovno(testy.chyba($$insert into public.invoice_items (invoice_id, sort_order, name, qty, unit, unit_price, vat_rate, line_total)
  values ('fe400000-0000-4000-8000-0000000000e1', 1, 'Navíc', 1, 'ks', 1, 0, 1)$$) is not null, true, 'P2 položku nepřidá');
select testy.rovno(testy.chyba($$insert into public.invoice_tickets (invoice_id, ticket_id, castka, service_id)
  values ('fe400000-0000-4000-8000-0000000000e1', 'fe400000-0000-4000-8000-0000000000d1', 100, 'fe400000-0000-4000-8000-00000000000a')$$) is not null, true, 'P2 vazbu na zakázku nezapíše');
update public.invoices set total = 999, status = 'cancelled' where service_id = 'fe400000-0000-4000-8000-00000000000a';
update public.invoice_items set unit_price = 999 where id = 'fe400000-0000-4000-8000-0000000000f1';
delete from public.invoice_items where id = 'fe400000-0000-4000-8000-0000000000f1';
delete from public.invoices where id = 'fe400000-0000-4000-8000-0000000000e1';
select testy.rovno((select string_agg(number || '=' || status || '/' || total::int, ',' order by number) from public.invoices where service_id = 'fe400000-0000-4000-8000-00000000000a'),
  'FV-P-1=draft/100,FV-P-2=issued/200,FV-P-3=draft/60', 'P2 změna ani smazání faktury se neprovede');
select testy.rovno((select unit_price::int from public.invoice_items where id = 'fe400000-0000-4000-8000-0000000000f1'), 100, 'P2 změna ani smazání položky se neprovede');

-- ── P3) Pokladna a majitel ───────────────────────────────────────────────
select public.pokladna_zaplatit('fe400000-0000-4000-8000-0000000000c1', 'faktura', 200, 'cash', null, 'fe400000-0000-4000-8000-0000000000e2');
select testy.rovno((select status from public.invoices where id = 'fe400000-0000-4000-8000-0000000000e2'), 'paid', 'P3 platba v Pokladně fakturu zaplatí i členovi bez práva fakturovat');
reset role;
select testy.prihlas('00000000-0000-0000-0000-0000000fe401');
set local role authenticated;
update public.invoices set total = 70 where id = 'fe400000-0000-4000-8000-0000000000e3';
select testy.rovno((select total::int from public.invoices where id = 'fe400000-0000-4000-8000-0000000000e3'), 70, 'P3 majitel fakturuje vždy');

-- ── P4) Seznam práv ──────────────────────────────────────────────────────
select testy.rovno('can_manage_invoices' = any (public.povolene_capability()), true, 'P4 právo je v seznamu povolených');
select testy.rovno(array_length(public.povolene_capability(), 1), 16, 'P4 ostatní práva v seznamu zůstala');

rollback;
