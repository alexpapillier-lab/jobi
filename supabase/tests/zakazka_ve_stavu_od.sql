-- Testy tickets.status_changed_at – kdy zakázka přešla do aktuálního stavu
-- (migrace 20261230100000_zakazka_ve_stavu_od.sql, štítek „V tomto stavu N dní“).
--
-- Běží proti LOKÁLNÍ databázi se stuby Supabase a všemi migracemi, NIKDY
-- proti produkci (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1).
-- Každý scénář je vlastní transakce s ROLLBACK. now() je v transakci stálé,
-- proto mají zakázky created_at v minulosti.

\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create schema if not exists testy;
grant usage on schema testy to authenticated, anon;

create or replace function testy.projde(p_sql text, p_popis text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise notice 'ok  %', p_popis;
exception when others then
  raise exception 'FAIL %: %', p_popis, sqlerrm;
end $$;

create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text)
returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then
    raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je;
  end if;
  raise notice 'ok  %', p_popis;
end $$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d1', 'vestavu-vlastnik@example.com'),
  ('00000000-0000-0000-0000-0000000000d2', 'vestavu-technik@example.com')
on conflict do nothing;

set client_min_messages = notice;

create or replace function testy.vestavu_servis() returns void language plpgsql as $$
begin
  insert into public.services (id, name) values ('d1000000-0000-0000-0000-000000000001', 'Servis ve stavu');
  insert into public.service_memberships (service_id, user_id, role) values
    ('d1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d1', 'owner'),
    ('d1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d2', 'member');
  update public.service_memberships set capabilities = '{"can_change_ticket_status": true}'::jsonb
   where service_id = 'd1000000-0000-0000-0000-000000000001' and user_id = '00000000-0000-0000-0000-0000000000d2';
  insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
    ('d1000000-0000-0000-0000-000000000001', 'access', null, null, 'rucne');
  insert into public.service_statuses (service_id, key, label, is_final, order_index) values
    ('d1000000-0000-0000-0000-000000000001', 'received', 'Přijato', false, 0),
    ('d1000000-0000-0000-0000-000000000001', 'done', 'Dokončeno', false, 1),
    ('d1000000-0000-0000-0000-000000000001', 'ready', 'Připraveno k vyzvednutí', false, 2)
  on conflict do nothing;
  insert into public.tickets (id, service_id, code, title, status, created_at) values
    ('d1000000-0000-0000-0000-0000000000a1', 'd1000000-0000-0000-0000-000000000001', 'VS1', 'Telefon', 'done', now() - interval '7 days');
end $$;

create or replace function testy.vestavu_jako(p_uzivatel uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_uzivatel::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
end $$;
grant execute on all functions in schema testy to authenticated, anon;

-- ════════════════════════════════════════════════════════════════════════
-- 1. Založení: ve stavu od založení, hodnotu od klienta databáze ignoruje
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.vestavu_servis();
select testy.rovno((select status_changed_at = created_at from public.tickets where id = 'd1000000-0000-0000-0000-0000000000a1'),
  true, '1 při založení = created_at');
insert into public.tickets (id, service_id, code, title, status, status_changed_at) values
  ('d1000000-0000-0000-0000-0000000000a2', 'd1000000-0000-0000-0000-000000000001', 'VS2', 'Telefon', 'received', '2020-01-01');
select testy.rovno((select status_changed_at = created_at from public.tickets where id = 'd1000000-0000-0000-0000-0000000000a2'),
  true, '1 podstrčená hodnota při založení se ignoruje');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 2. Úprava bez změny stavu čas nemění, ani když ho klient pošle
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.vestavu_servis();
update public.tickets set notes = 'jiná poznámka' where id = 'd1000000-0000-0000-0000-0000000000a1';
select testy.rovno((select now()::date - status_changed_at::date from public.tickets where id = 'd1000000-0000-0000-0000-0000000000a1'),
  7, '2 úprava poznámky čas nemění');
set local role authenticated;
select testy.vestavu_jako('00000000-0000-0000-0000-0000000000d1');
select testy.projde($$update public.tickets set status_changed_at = now(), notes = 'x' where id = 'd1000000-0000-0000-0000-0000000000a1'$$,
  '2 uložení celé zakázky (s časem) projde');
reset role;
select testy.rovno((select now()::date - status_changed_at::date from public.tickets where id = 'd1000000-0000-0000-0000-0000000000a1'),
  7, '2 podstrčený čas se ignoruje');
-- Uložení se stejným stavem není změna stavu.
update public.tickets set status = 'done' where id = 'd1000000-0000-0000-0000-0000000000a1';
select testy.rovno((select now()::date - status_changed_at::date from public.tickets where id = 'd1000000-0000-0000-0000-0000000000a1'),
  7, '2 stejný stav čas nemění');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 3. Změna stavu přes RPC (technik) i přímým UPDATE (automatizace)
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.vestavu_servis();
set local role authenticated;
select testy.vestavu_jako('00000000-0000-0000-0000-0000000000d2');
select testy.projde($$select public.change_ticket_status('d1000000-0000-0000-0000-0000000000a1', 'ready')$$, '3 technik přepne stav');
reset role;
select testy.rovno((select status_changed_at from public.tickets where id = 'd1000000-0000-0000-0000-0000000000a1'),
  now(), '3 změna stavu přes RPC = teď');
rollback;

begin;
select testy.vestavu_servis();
-- Automatizace automations-run mění stav přímým UPDATE pod service_role (bez auth.uid()).
update public.tickets set status = 'ready' where id = 'd1000000-0000-0000-0000-0000000000a1';
select testy.rovno((select status_changed_at from public.tickets where id = 'd1000000-0000-0000-0000-0000000000a1'),
  now(), '3 přímý UPDATE stavu = teď');
rollback;

-- Člen, který smí jen přepínat stav, čas sám zapsat nesmí (brána základních úprav).
begin;
select testy.vestavu_servis();
set local role authenticated;
select testy.vestavu_jako('00000000-0000-0000-0000-0000000000d2');
do $$
begin
  update public.tickets set status_changed_at = '2020-01-01' where id = 'd1000000-0000-0000-0000-0000000000a1';
  raise exception 'FAIL 3 technik zapsal čas změny stavu';
exception when insufficient_privilege then
  raise notice 'ok  3 technik čas změny stavu sám nezapíše';
end $$;
reset role;
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 4. Seznam na serveru vrací čas v řádku stránky
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.vestavu_servis();
set local role authenticated;
select testy.vestavu_jako('00000000-0000-0000-0000-0000000000d1');
select testy.rovno(
  (select (radek ->> 'status_changed_at')::timestamptz = (now() - interval '7 days')
     from public.zakazky_seznam('d1000000-0000-0000-0000-000000000001', null, 'all', null, null,
       array['received', 'done', 'ready'], 'received', array[]::text[], array[]::text[], null, false, now(), false, 'all', 0, 50)
    where id = 'd1000000-0000-0000-0000-0000000000a1'),
  true, '4 zakazky_seznam vrací status_changed_at');
reset role;
rollback;
