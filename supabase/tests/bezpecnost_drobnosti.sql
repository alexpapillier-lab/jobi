-- Testy migrace 20261231090000_bezpecnost_drobnosti.sql (bezpečnostní test 8. 12. 2026).
--
-- Běží proti LOKÁLNÍ databázi se stuby Supabase a všemi migracemi, NIKDY
-- proti produkci (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1).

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

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e1', 'drob-a-vlastnik@example.com'),
  ('00000000-0000-0000-0000-0000000000e2', 'drob-a-technik@example.com'),
  ('00000000-0000-0000-0000-0000000000e3', 'drob-b-cizi@example.com')
on conflict do nothing;

set client_min_messages = notice;

create or replace function testy.drob_servisy() returns void language plpgsql as $$
begin
  insert into public.services (id, name) values
    ('e1000000-0000-0000-0000-000000000001', 'Servis A'),
    ('e1000000-0000-0000-0000-000000000002', 'Servis B');
  insert into public.service_memberships (service_id, user_id, role) values
    ('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', 'owner'),
    ('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e2', 'member'),
    ('e1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000e3', 'owner');
  update public.service_memberships set capabilities = '{"can_manage_documents": true}'::jsonb
   where service_id = 'e1000000-0000-0000-0000-000000000001' and user_id = '00000000-0000-0000-0000-0000000000e2';
end $$;

create or replace function testy.drob_jako(p_uzivatel uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_uzivatel::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
end $$;
grant execute on all functions in schema testy to authenticated, anon;

-- 1. Bucket s fotkami je neveřejný
select testy.rovno((select public from storage.buckets where id = 'diagnostic-photos'), false, '1 diagnostic-photos je neveřejný');

-- 2. Oprávnění: na sebe a na vlastní servis ano, na cizí servis ne
begin;
select testy.drob_servisy();
set local role authenticated;
select testy.drob_jako('00000000-0000-0000-0000-0000000000e2');
select testy.rovno(public.has_capability('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e2', 'can_manage_documents'), true, '2 technik: vlastní oprávnění');
select testy.rovno(public.has_capability('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', 'can_manage_documents'), true, '2 technik: kolega ve vlastním servisu');
select testy.rovno(public.chat_je_clen('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1'), true, '2 chat: kolega ve vlastním servisu');
select testy.drob_jako('00000000-0000-0000-0000-0000000000e3');
select testy.rovno(public.has_capability('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', 'can_manage_documents'), false, '2 cizí: oprávnění v cizím servisu nezjistí');
select testy.rovno(public.has_any_capability('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e2', array['can_manage_documents']), false, '2 cizí: has_any_capability v cizím servisu nezjistí');
select testy.rovno(public.chat_je_clen('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1'), false, '2 cizí: členství v cizím servisu nezjistí');
select testy.rovno(public.has_capability('e1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000e3', 'can_manage_documents'), true, '2 cizí: na sebe ve svém servisu ano');
reset role;
-- bez JWT (service_role / cron) beze změny
select set_config('request.jwt.claim.sub', '', true);
select testy.rovno(public.has_capability('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e2', 'can_manage_documents'), true, '2 bez JWT beze změny');
rollback;

-- 3. Výpis obrázků produktů: anonym nic, člen jen svou složku
begin;
select testy.drob_servisy();
insert into storage.objects (bucket_id, name) values
  ('product-images', 'e1000000-0000-0000-0000-000000000001/a.webp'),
  ('product-images', 'e1000000-0000-0000-0000-000000000002/b.webp');
set local role anon;
select testy.rovno((select count(*) from storage.objects where bucket_id = 'product-images'), 0::bigint, '3 anonym výpis nevidí');
reset role;
set local role authenticated;
select testy.drob_jako('00000000-0000-0000-0000-0000000000e1');
select testy.rovno((select count(*) from storage.objects where bucket_id = 'product-images'), 1::bigint, '3 člen vidí jen složku svého servisu');
reset role;
rollback;
