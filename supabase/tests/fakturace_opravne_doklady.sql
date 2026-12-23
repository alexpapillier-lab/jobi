-- Testy migrace 20270201100000_fakturace_opravne_doklady_a_dph.sql (část 1).
--
-- Běží proti LOKÁLNÍ databázi se všemi migracemi, NIKDY proti produkci
-- (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1). Vše v transakci
-- s rollbackem.
--
--   O1 odeslanou fakturu klient nestornuje (podle sent_at i podle stavu),
--      neodeslanou a zálohovou ano,
--   O2 uzamčení období je bez nastavení vypnuté,
--   O3 se zapnutým uzamčením nejde vystavit ani stornovat doklad s datem
--      vystavení do zvoleného dne včetně; pozdější ano, úhrada ano,
--   O4 nesmyslná hodnota v nastavení nic nezamyká.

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
  ('00000000-0000-0000-0000-0000000fe501', 'fo-vlastnik@example.com')
on conflict do nothing;

set client_min_messages = notice;

begin;

set local session_replication_role = replica;
insert into public.services (id, name, active) values ('fe500000-0000-4000-8000-00000000000a', 'Firma Ióta', true);
insert into public.service_entitlements (service_id, module, zdroj) values ('fe500000-0000-4000-8000-00000000000a', 'access', 'rucne'), ('fe500000-0000-4000-8000-00000000000a', 'invoices', 'rucne');
insert into public.service_memberships (service_id, user_id, role, capabilities) values
  ('fe500000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000fe501', 'owner', '{}'::jsonb);
insert into public.invoices (id, service_id, number, status, kind, total, issue_date, sent_at) values
  ('fe500000-0000-4000-8000-0000000000e1', 'fe500000-0000-4000-8000-00000000000a', 'FO-1', 'issued', 'invoice', 100, '2027-03-10', null),
  ('fe500000-0000-4000-8000-0000000000e2', 'fe500000-0000-4000-8000-00000000000a', 'FO-2', 'sent', 'invoice', 100, '2027-03-10', now()),
  ('fe500000-0000-4000-8000-0000000000e3', 'fe500000-0000-4000-8000-00000000000a', 'FO-3', 'overdue', 'invoice', 100, '2027-03-10', now()),
  ('fe500000-0000-4000-8000-0000000000e4', 'fe500000-0000-4000-8000-00000000000a', 'FO-4', 'sent', 'proforma', 100, '2027-03-10', now()),
  ('fe500000-0000-4000-8000-0000000000e5', 'fe500000-0000-4000-8000-00000000000a', 'FO-5', 'draft', 'invoice', 100, '2027-01-31', null),
  ('fe500000-0000-4000-8000-0000000000e6', 'fe500000-0000-4000-8000-00000000000a', 'FO-6', 'draft', 'invoice', 100, '2027-02-01', null),
  ('fe500000-0000-4000-8000-0000000000e7', 'fe500000-0000-4000-8000-00000000000a', 'FO-7', 'issued', 'invoice', 100, '2027-01-15', null),
  ('fe500000-0000-4000-8000-0000000000e8', 'fe500000-0000-4000-8000-00000000000a', 'FO-8', 'issued', 'invoice', 100, '2027-01-20', null),
  ('fe500000-0000-4000-8000-0000000000e9', 'fe500000-0000-4000-8000-00000000000a', 'FO-9', 'draft', 'invoice', 100, '2027-01-10', null);
insert into public.invoice_items (invoice_id, sort_order, name, qty, unit, unit_price, vat_rate, line_total)
select i.id, 0, 'Oprava', 1, 'ks', 100, 0, 100 from public.invoices i where i.service_id = 'fe500000-0000-4000-8000-00000000000a';
set local session_replication_role = origin;

select testy.prihlas('00000000-0000-0000-0000-0000000fe501');
set local role authenticated;

-- ── O1) Storno odeslané faktury ──────────────────────────────────────────
select testy.rovno(testy.chyba($$update public.invoices set status = 'cancelled' where id = 'fe500000-0000-4000-8000-0000000000e2'$$),
  'Fakturu FO-2 už jste odeslali zákazníkovi, stornovat ji nejde. Vystavte k ní dobropis.', 'O1 odeslanou fakturu stornovat nejde');
select testy.rovno(testy.chyba($$update public.invoices set status = 'cancelled' where id = 'fe500000-0000-4000-8000-0000000000e3'$$) is not null, true, 'O1 ani odeslanou, která je po splatnosti');
update public.invoices set status = 'cancelled' where id in ('fe500000-0000-4000-8000-0000000000e1', 'fe500000-0000-4000-8000-0000000000e4');
select testy.rovno((select string_agg(number || '=' || status, ',' order by number) from public.invoices where id in ('fe500000-0000-4000-8000-0000000000e1', 'fe500000-0000-4000-8000-0000000000e4')),
  'FO-1=cancelled,FO-4=cancelled', 'O1 neodeslanou fakturu a zálohovou fakturu stornovat jde');

-- ── O2) Bez nastavení ────────────────────────────────────────────────────
select testy.rovno(public.faktura_uzamceno_do('fe500000-0000-4000-8000-00000000000a') is null, true, 'O2 uzamčení je bez nastavení vypnuté');
update public.invoices set status = 'issued' where id = 'fe500000-0000-4000-8000-0000000000e9';
select testy.rovno((select status from public.invoices where id = 'fe500000-0000-4000-8000-0000000000e9'), 'issued', 'O2 starý doklad jde vystavit');

-- ── O3) Uzamčeno do 31. 1. 2027 ──────────────────────────────────────────
reset role;
insert into public.service_settings (service_id, config) values ('fe500000-0000-4000-8000-00000000000a', '{"fakturaUzamcenoDo": "2027-01-31"}'::jsonb)
  on conflict (service_id) do update set config = excluded.config;
set local role authenticated;
select testy.rovno(public.faktura_uzamceno_do('fe500000-0000-4000-8000-00000000000a'), '2027-01-31'::date, 'O3 uzamčení se čte z nastavení');
select testy.rovno(testy.chyba($$update public.invoices set status = 'issued' where id = 'fe500000-0000-4000-8000-0000000000e5'$$),
  'Období do 31. 1. 2027 je uzamčené, doklad s datem vystavení 31. 1. 2027 vystavit nejde. Změňte datum vystavení, nebo období odemkněte v Nastavení.', 'O3 doklad s datem v uzamčeném období vystavit nejde');
select testy.rovno(testy.chyba($$insert into public.invoices (service_id, number, status, total, issue_date) values ('fe500000-0000-4000-8000-00000000000a', 'FO-X', 'issued', 1, '2027-01-05')$$) is not null, true, 'O3 ani založit rovnou vystavený');
select testy.rovno(testy.chyba($$update public.invoices set status = 'cancelled' where id = 'fe500000-0000-4000-8000-0000000000e7'$$),
  'Období do 31. 1. 2027 je uzamčené, doklad FO-7 stornovat nejde. Opravte ho dobropisem, nebo období odemkněte v Nastavení.', 'O3 doklad z uzamčeného období stornovat nejde');
update public.invoices set status = 'issued' where id = 'fe500000-0000-4000-8000-0000000000e6';
update public.invoices set status = 'paid', paid_at = now() where id = 'fe500000-0000-4000-8000-0000000000e8';
select testy.rovno((select string_agg(number || '=' || status, ',' order by number) from public.invoices where id in ('fe500000-0000-4000-8000-0000000000e6', 'fe500000-0000-4000-8000-0000000000e8')),
  'FO-6=issued,FO-8=paid', 'O3 den po uzamčení vystavit jde, úhrada dokladu z uzamčeného období také');
update public.invoices set total = 150 where id = 'fe500000-0000-4000-8000-0000000000e5';
select testy.rovno((select total::int from public.invoices where id = 'fe500000-0000-4000-8000-0000000000e5'), 150, 'O3 koncept jde dál upravovat');

-- ── O4) Nesmysl v nastavení ──────────────────────────────────────────────
reset role;
update public.service_settings set config = '{"fakturaUzamcenoDo": "2027-13-45"}'::jsonb where service_id = 'fe500000-0000-4000-8000-00000000000a';
select testy.rovno(public.faktura_uzamceno_do('fe500000-0000-4000-8000-00000000000a') is null, true, 'O4 neplatné datum nic nezamyká');
update public.service_settings set config = '{"fakturaUzamcenoDo": null}'::jsonb where service_id = 'fe500000-0000-4000-8000-00000000000a';
set local role authenticated;
update public.invoices set status = 'issued', issue_date = '2027-01-31' where id = 'fe500000-0000-4000-8000-0000000000e5';
select testy.rovno((select status from public.invoices where id = 'fe500000-0000-4000-8000-0000000000e5'), 'issued', 'O4 po vypnutí jde doklad vystavit');

rollback;
