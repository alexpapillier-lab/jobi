-- Testy migrace 20270130100000_fakturace_dodavatel_a_pravo.sql (část 1).
--
-- Běží proti LOKÁLNÍ databázi se všemi migracemi, NIKDY proti produkci
-- (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1). Vše v transakci
-- s rollbackem.
--
--   M1 při vystavení se do dokladu zapíše plátcovství a zápis v rejstříku
--      (servis, firma dokladu), koncept je nemá,
--   M2 pozdější změna nastavení vystavený doklad nezmění a klient zapsané
--      údaje nepřepíše,
--   M3 dobropis se řídí fakturou, kterou opravuje.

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
  ('00000000-0000-0000-0000-0000000fe301', 'fm-vlastnik@example.com')
on conflict do nothing;

set client_min_messages = notice;

begin;

set local session_replication_role = replica;
insert into public.services (id, name, active, vat_payer) values ('fe300000-0000-4000-8000-00000000000a', 'Firma Eta', true, true);
insert into public.service_settings (service_id, config) values
  ('fe300000-0000-4000-8000-00000000000a', '{"companyData": {"registration": "  C 111 hlavní  "}}'::jsonb)
on conflict (service_id) do update set config = excluded.config;
insert into public.service_entitlements (service_id, module, zdroj) values
  ('fe300000-0000-4000-8000-00000000000a', 'access', 'rucne'),
  ('fe300000-0000-4000-8000-00000000000a', 'invoices', 'rucne');
insert into public.service_memberships (service_id, user_id, role, capabilities) values
  ('fe300000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000fe301', 'owner', '{}'::jsonb);
insert into public.firmy (id, service_id, kod, nazev, platce_dph, zapis_rejstrik) values
  ('fe300000-0000-4000-8000-0000000000b1', 'fe300000-0000-4000-8000-00000000000a', 'B', 'Neplátce', false, 'C 222 druhá'),
  ('fe300000-0000-4000-8000-0000000000b2', 'fe300000-0000-4000-8000-00000000000a', 'C', 'Plátce', true, null);
insert into public.invoices (id, service_id, number, status, kind, total, firma_id, related_invoice_id) values
  ('fe300000-0000-4000-8000-0000000000e1', 'fe300000-0000-4000-8000-00000000000a', 'FV-M-1', 'draft', 'invoice', 100, null, null),
  ('fe300000-0000-4000-8000-0000000000e2', 'fe300000-0000-4000-8000-00000000000a', 'FV-M-2', 'draft', 'invoice', 100, 'fe300000-0000-4000-8000-0000000000b1', null),
  ('fe300000-0000-4000-8000-0000000000e3', 'fe300000-0000-4000-8000-00000000000a', 'FV-M-3', 'draft', 'invoice', 100, 'fe300000-0000-4000-8000-0000000000b2', null),
  ('fe300000-0000-4000-8000-0000000000e4', 'fe300000-0000-4000-8000-00000000000a', 'DB-M-4', 'draft', 'credit_note', -10, null, 'fe300000-0000-4000-8000-0000000000e1');
insert into public.invoice_items (invoice_id, sort_order, name, qty, unit, unit_price, vat_rate, line_total)
select i.id, 0, 'Oprava', 1, 'ks', case when i.kind = 'credit_note' then -10 else 100 end, 0, case when i.kind = 'credit_note' then -10 else 100 end
  from public.invoices i where i.service_id = 'fe300000-0000-4000-8000-00000000000a';
set local session_replication_role = origin;

select testy.prihlas('00000000-0000-0000-0000-0000000fe301');
set local role authenticated;

-- ── M1) Zápis při vystavení ──────────────────────────────────────────────
select testy.rovno((select supplier_vat_payer is null and supplier_registration is null from public.invoices where id = 'fe300000-0000-4000-8000-0000000000e1'), true, 'M1 koncept zapsané údaje nemá');
update public.invoices set status = 'issued' where id in ('fe300000-0000-4000-8000-0000000000e1', 'fe300000-0000-4000-8000-0000000000e2', 'fe300000-0000-4000-8000-0000000000e3');
select testy.rovno((select supplier_vat_payer::text || '/' || supplier_registration from public.invoices where id = 'fe300000-0000-4000-8000-0000000000e1'), 'true/C 111 hlavní', 'M1 hlavní firma: plátce podle servisu, rejstřík z nastavení');
select testy.rovno((select supplier_vat_payer::text || '/' || supplier_registration from public.invoices where id = 'fe300000-0000-4000-8000-0000000000e2'), 'false/C 222 druhá', 'M1 firma neplátce v servisu plátce');
select testy.rovno((select supplier_vat_payer::text || '/' || supplier_registration || '.' from public.invoices where id = 'fe300000-0000-4000-8000-0000000000e3'), 'true/.', 'M1 firma plátce bez zápisu v rejstříku');

-- ── M2) Pozdější změna nastavení ─────────────────────────────────────────
reset role;
update public.services set vat_payer = false where id = 'fe300000-0000-4000-8000-00000000000a';
update public.firmy set platce_dph = true, zapis_rejstrik = 'C 999 nový' where id = 'fe300000-0000-4000-8000-0000000000b1';
set local role authenticated;
update public.invoices set status = 'sent', sent_at = now() where id = 'fe300000-0000-4000-8000-0000000000e1';
select testy.rovno((select supplier_vat_payer::text || '/' || supplier_registration from public.invoices where id = 'fe300000-0000-4000-8000-0000000000e1'), 'true/C 111 hlavní', 'M2 změna nastavení vystavený doklad nezmění');
select testy.rovno((select supplier_vat_payer::text || '/' || supplier_registration from public.invoices where id = 'fe300000-0000-4000-8000-0000000000e2'), 'false/C 222 druhá', 'M2 ani doklad druhé firmy');
select testy.rovno(testy.chyba($$update public.invoices set supplier_vat_payer = false, supplier_registration = 'jiný' where id = 'fe300000-0000-4000-8000-0000000000e1'$$) like '%změnit nejde: supplier_registration, supplier_vat_payer%',
  true, 'M2 klient zapsané údaje nepřepíše');

-- ── M3) Dobropis ─────────────────────────────────────────────────────────
update public.invoices set status = 'issued' where id = 'fe300000-0000-4000-8000-0000000000e4';
select testy.rovno((select supplier_vat_payer from public.invoices where id = 'fe300000-0000-4000-8000-0000000000e4'), true, 'M3 dobropis se řídí původní fakturou, ne dnešním nastavením');

rollback;
