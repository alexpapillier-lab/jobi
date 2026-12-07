-- Testy úklidu po E2E (migrace 20261209100000_e2e_uklid.sql).
--   psql … -f supabase/tests/e2e_uklid.sql   (na DB postavené ze všech migrací)
-- Vše v transakcích s rollbackem – databázi to nezmění.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;

create schema if not exists testy;
create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text)
returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je; end if;
  raise notice 'ok  %', p_popis;
end $$;
create or replace function testy.ma_selhat(p_sql text, p_vzor text, p_popis text)
returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlerrm not ilike '%' || p_vzor || '%' then raise exception 'FAIL %: čekal jsem „%“, přišla „%“', p_popis, p_vzor, sqlerrm; end if;
    raise notice 'ok  %', p_popis; return;
  end;
  raise exception 'FAIL %: mělo selhat, prošlo', p_popis;
end $$;

-- 0. Bez E2E servisu se nic neděje.
begin;
select testy.rovno('E2E servis v této databázi není', public.e2e_uklid() ->> 'preskoceno', '0 bez E2E servisu přeskočeno');
rollback;

-- Společná příprava: E2E servis, testovací účty, cizí servis se stejnými daty.
begin;
insert into auth.users (id, email) select public.root_owner_id(), 'root@example.com'
  where not exists (select 1 from auth.users where id = public.root_owner_id());
insert into auth.users (id, email) values
  ('e2e00000-0000-0000-0000-000000000001', 'e2e@jobi.test'),
  ('e2e00000-0000-0000-0000-000000000002', 'e2e-technik@jobi.test'),
  ('e2e00000-0000-0000-0000-000000000003', 'zakaznik@example.com');
insert into public.services (id, name) values
  ('882beee7-4564-4d10-8ac6-16dc19240b57', 'E2E testovaci servis'),
  ('c1200000-0000-0000-0000-000000000001', 'Cizí servis');
insert into public.service_memberships (service_id, user_id, role) values
  ('882beee7-4564-4d10-8ac6-16dc19240b57', 'e2e00000-0000-0000-0000-000000000001', 'owner'),
  ('882beee7-4564-4d10-8ac6-16dc19240b57', 'e2e00000-0000-0000-0000-000000000002', 'member'),
  ('c1200000-0000-0000-0000-000000000001', 'e2e00000-0000-0000-0000-000000000003', 'owner');
insert into public.service_statuses (service_id, key, label, order_index) values
  ('882beee7-4564-4d10-8ac6-16dc19240b57', 'received', 'Přijato', 0),
  ('c1200000-0000-0000-0000-000000000001', 'received', 'Přijato', 0)
  on conflict do nothing;

-- Data: v každém servisu stará (3 dny) a čerstvá (1 h) zakázka a zákazník.
insert into public.customers (id, service_id, name, created_at) values
  ('c0000000-0000-0000-0000-0000000000a1', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Souběh mtoj31r5', now() - interval '3 days'),
  ('c0000000-0000-0000-0000-0000000000a2', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Souběh mxd0mnjv', now() - interval '1 hour'),
  ('c0000000-0000-0000-0000-0000000000b1', 'c1200000-0000-0000-0000-000000000001', 'Skutečný zákazník', now() - interval '3 days'),
  ('c0000000-0000-0000-0000-0000000000f1', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Zákazník fixtury', now() - interval '30 days');
insert into public.tickets (id, service_id, title, status, customer_id, created_at) values
  ('70000000-0000-0000-0000-0000000000a1', '882beee7-4564-4d10-8ac6-16dc19240b57', 'stará', 'received', 'c0000000-0000-0000-0000-0000000000a1', now() - interval '3 days'),
  ('70000000-0000-0000-0000-0000000000a2', '882beee7-4564-4d10-8ac6-16dc19240b57', 'čerstvá', 'received', 'c0000000-0000-0000-0000-0000000000a2', now() - interval '1 hour'),
  ('70000000-0000-0000-0000-0000000000b1', 'c1200000-0000-0000-0000-000000000001', 'cizí stará', 'received', 'c0000000-0000-0000-0000-0000000000b1', now() - interval '3 days'),
  -- Trvalá fixtura (e2e/README.md) – stará, ale úklid ji nesmí smazat.
  ('70000000-0000-0000-0000-0000000000f1', '882beee7-4564-4d10-8ac6-16dc19240b57', 'FIXTURE zakazka bez cisla', 'received', 'c0000000-0000-0000-0000-0000000000f1', now() - interval '30 days'),
  -- 5 h stará: mimo 24 h výchozího ponechání, ale pod 6h minimem.
  ('70000000-0000-0000-0000-0000000000a5', '882beee7-4564-4d10-8ac6-16dc19240b57', 'pět hodin', 'received', null, now() - interval '5 hours');
insert into public.ticket_comments (ticket_id, service_id, content)
  select '70000000-0000-0000-0000-0000000000a1', '882beee7-4564-4d10-8ac6-16dc19240b57', 'komentář';
insert into public.repairs (service_id, name, created_at) values
  ('882beee7-4564-4d10-8ac6-16dc19240b57', 'Oprava E2E mtq41mm9 upraveno', now() - interval '3 days'),
  ('882beee7-4564-4d10-8ac6-16dc19240b57', 'Výměna baterie', now() - interval '3 days');
insert into public.device_brands (service_id, name, created_at) values
  ('882beee7-4564-4d10-8ac6-16dc19240b57', 'E2E-API mv28dedt (uklizeno mv28dfa1)', now() - interval '3 days'),
  ('882beee7-4564-4d10-8ac6-16dc19240b57', 'Apple QA', now() - interval '3 days');

-- 1. Úklid
select public.e2e_uklid() ? 'zakazky';
select testy.rovno(0::bigint, (select count(*) from public.tickets where id = '70000000-0000-0000-0000-0000000000a1'), '1 stará zakázka E2E smazaná');
select testy.rovno(0::bigint, (select count(*) from public.ticket_comments where ticket_id = '70000000-0000-0000-0000-0000000000a1'), '1 komentář smazán kaskádou');
select testy.rovno(1::bigint, (select count(*) from public.tickets where id = '70000000-0000-0000-0000-0000000000a2'), '1 čerstvá zakázka zůstala');
select testy.rovno(0::bigint, (select count(*) from public.customers where id = 'c0000000-0000-0000-0000-0000000000a1'), '1 starý zákazník smazán');
select testy.rovno(1::bigint, (select count(*) from public.customers where id = 'c0000000-0000-0000-0000-0000000000a2'), '1 čerstvý zákazník zůstal');
select testy.rovno(1::bigint, (select count(*) from public.tickets where id = '70000000-0000-0000-0000-0000000000b1'), '1 cizí servis nedotčen (zakázka)');
select testy.rovno(1::bigint, (select count(*) from public.customers where id = 'c0000000-0000-0000-0000-0000000000b1'), '1 cizí servis nedotčen (zákazník)');
select testy.rovno(array['Výměna baterie'], (select array_agg(name) from public.repairs where service_id = '882beee7-4564-4d10-8ac6-16dc19240b57'), '1 ceník: zůstala jen netestovací položka');
select testy.rovno(array['Apple QA'], (select array_agg(name) from public.device_brands where service_id = '882beee7-4564-4d10-8ac6-16dc19240b57'), '1 katalog: zůstala jen netestovací značka');
select testy.rovno(2::bigint, (select count(*) from public.service_memberships where service_id = '882beee7-4564-4d10-8ac6-16dc19240b57' and user_id::text like 'e2e%'), '1 členové zůstali');
select testy.rovno(1::bigint, (select count(*) from public.service_statuses where service_id = '882beee7-4564-4d10-8ac6-16dc19240b57'), '1 statusy zůstaly');
select testy.rovno(1::bigint, (select count(*) from public.tickets where id = '70000000-0000-0000-0000-0000000000f1'), '1 fixtura FIXTURE… zůstala');
select testy.rovno(1::bigint, (select count(*) from public.customers where id = 'c0000000-0000-0000-0000-0000000000f1'), '1 zákazník fixtury zůstal');
-- Ponechání se nedá stáhnout pod 6 hodin (nejdelší E2E běh ~2 h).
select public.e2e_uklid(interval '0');
select testy.rovno(1::bigint, (select count(*) from public.tickets where id = '70000000-0000-0000-0000-0000000000a2'), '1 ani s 0 se nesmaže hodinu stará zakázka');
select testy.rovno(1::bigint, (select count(*) from public.tickets where id = '70000000-0000-0000-0000-0000000000a5'), '1 ani s 0 se nesmaže pět hodin stará zakázka');

-- Běžící E2E běh (zakázka před 5 minutami): úklid se přeskočí, nic nesmaže.
savepoint bezi;
insert into public.tickets (id, service_id, title, status, created_at) values
  ('70000000-0000-0000-0000-0000000000e1', '882beee7-4564-4d10-8ac6-16dc19240b57', 'stará během běhu', 'received', now() - interval '3 days'),
  ('70000000-0000-0000-0000-0000000000e2', '882beee7-4564-4d10-8ac6-16dc19240b57', 'právě založená', 'received', now() - interval '5 minutes');
select testy.rovno(true, (public.e2e_uklid() ->> 'preskoceno') like '%běží testy%', '1 během E2E běhu se úklid přeskočí');
select testy.rovno(1::bigint, (select count(*) from public.tickets where id = '70000000-0000-0000-0000-0000000000e1'), '1 během E2E běhu nic nesmazáno');
rollback to savepoint bezi;

-- 2. Pojistky
savepoint p;
update public.services set name = 'Přejmenovaný' where id = '882beee7-4564-4d10-8ac6-16dc19240b57';
select testy.ma_selhat($$select public.e2e_uklid()$$, 'nejmenuje', '2 jiný název → odmítnuto');
rollback to savepoint p;
insert into public.service_memberships (service_id, user_id, role) values
  ('882beee7-4564-4d10-8ac6-16dc19240b57', 'e2e00000-0000-0000-0000-000000000003', 'member');
select testy.ma_selhat($$select public.e2e_uklid()$$, 'není testovací účet', '2 netestovací člen → odmítnuto');
rollback to savepoint p;
update auth.users set email = 'jiny@example.com' where id = 'e2e00000-0000-0000-0000-000000000001';
select testy.ma_selhat($$select public.e2e_uklid()$$, 'vlastník', '2 jiný vlastník → odmítnuto');
rollback to savepoint p;

-- 3. Práva: přihlášený uživatel ani anon funkci nezavolá.
select testy.rovno(false, has_function_privilege('authenticated', 'public.e2e_uklid(interval)', 'execute'), '3 authenticated nesmí');
select testy.rovno(false, has_function_privilege('anon', 'public.e2e_uklid(interval)', 'execute'), '3 anon nesmí');
select testy.rovno(true, has_function_privilege('service_role', 'public.e2e_uklid(interval)', 'execute'), '3 service_role smí');
rollback;

\echo 'e2e_uklid: vše prošlo'
