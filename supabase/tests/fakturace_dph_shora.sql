-- Testy migrace 20270201100000_fakturace_opravne_doklady_a_dph.sql (část 2).
--
-- Běží proti LOKÁLNÍ databázi se všemi migracemi, NIKDY proti produkci
-- (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1). Vše v transakci
-- s rollbackem.
--
--   D1 funkce serveru zakládající fakturu zapisují i cenu s daní.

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
  ('00000000-0000-0000-0000-0000000fe601', 'fd-vlastnik@example.com')
on conflict do nothing;

set client_min_messages = notice;

begin;

set local session_replication_role = replica;
insert into public.services (id, name, active) values ('fe600000-0000-4000-8000-00000000000a', 'Firma Kappa', true);
insert into public.service_entitlements (service_id, module, zdroj) values ('fe600000-0000-4000-8000-00000000000a', 'access', 'rucne'), ('fe600000-0000-4000-8000-00000000000a', 'invoices', 'rucne');
insert into public.service_memberships (service_id, user_id, role, capabilities) values
  ('fe600000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000fe601', 'owner', '{}'::jsonb);
insert into public.invoices (id, service_id, number, status, total, created_at, issue_date, due_date, taxable_date) values
  ('fe600000-0000-4000-8000-0000000000e1', 'fe600000-0000-4000-8000-00000000000a', 'FD-1', 'draft', 100, now() - interval '10 days', current_date - 10, current_date + 4, current_date - 10),
  ('fe600000-0000-4000-8000-0000000000e2', 'fe600000-0000-4000-8000-00000000000a', 'FD-2', 'draft', 100, now() - interval '10 days', current_date - 30, current_date - 16, current_date - 30),
  ('fe600000-0000-4000-8000-0000000000e3', 'fe600000-0000-4000-8000-00000000000a', 'FD-3', 'draft', 100, now() - interval '10 days', current_date + 5, current_date + 19, current_date),
  ('fe600000-0000-4000-8000-0000000000e4', 'fe600000-0000-4000-8000-00000000000a', 'FD-4', 'draft', 100, now() - interval '10 days', current_date - 10, current_date + 4, current_date - 10),
  ('fe600000-0000-4000-8000-0000000000e5', 'fe600000-0000-4000-8000-00000000000a', 'FD-5', 'draft', 100, now() - interval '10 days', current_date - 10, current_date + 4, current_date - 10),
  ('fe600000-0000-4000-8000-0000000000e6', 'fe600000-0000-4000-8000-00000000000a', 'FD-6', 'draft', 100, now(), current_date, current_date + 14, current_date);
insert into public.invoice_items (invoice_id, sort_order, name, qty, unit, unit_price, vat_rate, line_total, unit_price_gross)
select i.id, 0, 'Oprava', 1, 'ks', 82.64, 21, 82.64, 100 from public.invoices i where i.service_id = 'fe600000-0000-4000-8000-00000000000a';
set local session_replication_role = origin;

-- ── D1) Funkce serveru ───────────────────────────────────────────────────
select testy.rovno((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('api_vystav_fakturu', 'faktura_auto_vytvor', 'faktura_auto_souhrn_vytvor') and p.prosrc like '%x.unit_price_gross%'), 3,
  'D1 API, automatická i souhrnná faktura zapisují cenu s daní');
select testy.rovno((select unit_price_gross::int from public.invoice_items where invoice_id = 'fe600000-0000-4000-8000-0000000000e1'), 100, 'D1 sloupec drží cenu s daní');

rollback;
