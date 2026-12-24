-- Test migrací 20270213100000–08 a 20270214100000–06 (rls_clenstvi_*): po přepsání čtecích politik
-- vidí každý uživatel STEJNÉ řádky jako s původním zněním.
--   psql … -f supabase/tests/rls_clenstvi_seznamy.sql   (DB ze všech migrací)
-- Vše v transakci s rollbackem. Napřed se přečte, co kdo vidí s nynějšími
-- politikami, pak se v téže transakci vrátí původní znění a čte se znovu.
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

-- Přihlásí uživatele pro auth.uid() (nový i starý tvar nastavení).
create or replace function testy.prihlas(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_uid::text, true);
$$;

begin;
set local session_replication_role = replica;

insert into public.services (id, name, active) values
  ('5e000000-0000-4000-8000-000000000001', 'RLS test A', true),
  ('5e000000-0000-4000-8000-000000000002', 'RLS test B (vypnutý)', false);
insert into public.branches (id, service_id, name) values
  ('b0000000-0000-4000-8000-0000000000a1', '5e000000-0000-4000-8000-000000000001', 'A1'),
  ('b0000000-0000-4000-8000-0000000000a2', '5e000000-0000-4000-8000-000000000001', 'A2');

insert into auth.users (id, email) values
  ('c1000000-0000-4000-8000-000000000001', 'vlastnik@rls.test'),
  ('c1000000-0000-4000-8000-000000000002', 'admin@rls.test'),
  ('c1000000-0000-4000-8000-000000000003', 'mnozina@rls.test'),
  ('c1000000-0000-4000-8000-000000000004', 'domovska@rls.test'),
  ('c1000000-0000-4000-8000-000000000005', 'volny@rls.test'),
  ('c1000000-0000-4000-8000-000000000006', 'pozastaveny@rls.test'),
  ('c1000000-0000-4000-8000-000000000007', 'cizi@rls.test');

insert into public.service_memberships (service_id, user_id, role, capabilities, home_branch_id, branch_ids, pozastaveno) values
  ('5e000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001', 'owner',  '{}', null, null, false),
  ('5e000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000002', 'admin',  '{"branch_only":"true"}', 'b0000000-0000-4000-8000-0000000000a2', array['b0000000-0000-4000-8000-0000000000a2'::uuid], false),
  ('5e000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000003', 'member', '{}', null, array['b0000000-0000-4000-8000-0000000000a1'::uuid], false),
  ('5e000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000004', 'member', '{"branch_only":"true"}', 'b0000000-0000-4000-8000-0000000000a2', null, false),
  ('5e000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000005', 'member', '{"branch_only":"false"}', 'b0000000-0000-4000-8000-0000000000a1', null, false),
  ('5e000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000006', 'member', '{}', null, null, true),
  -- Vlastník je i ve vypnutém servisu B – jeho data vidět nesmí.
  ('5e000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000001', 'owner',  '{}', null, null, false),
  -- „domovská“ je v B členem bez omezení – B je ale vypnutý.
  ('5e000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000004', 'member', '{}', null, null, false);

-- Zakázky: na A1, na A2, bez pobočky, z A1 fyzicky na A2 (location), z A2 na A1; a v B.
insert into public.tickets (id, service_id, code, status, branch_id, location_branch_id, created_at) values
  ('d1000000-0000-4000-8000-000000000001', '5e000000-0000-4000-8000-000000000001', 'T1', 'received', 'b0000000-0000-4000-8000-0000000000a1', null, now()),
  ('d1000000-0000-4000-8000-000000000002', '5e000000-0000-4000-8000-000000000001', 'T2', 'received', 'b0000000-0000-4000-8000-0000000000a2', null, now()),
  ('d1000000-0000-4000-8000-000000000003', '5e000000-0000-4000-8000-000000000001', 'T3', 'received', null, null, now()),
  ('d1000000-0000-4000-8000-000000000004', '5e000000-0000-4000-8000-000000000001', 'T4', 'received', 'b0000000-0000-4000-8000-0000000000a1', 'b0000000-0000-4000-8000-0000000000a2', now()),
  ('d1000000-0000-4000-8000-000000000005', '5e000000-0000-4000-8000-000000000001', 'T5', 'received', 'b0000000-0000-4000-8000-0000000000a2', 'b0000000-0000-4000-8000-0000000000a1', now()),
  ('d1000000-0000-4000-8000-000000000006', '5e000000-0000-4000-8000-000000000002', 'T6', 'received', null, null, now());

insert into public.warranty_claims (id, service_id, code, status, notes, branch_id) values
  ('e1000000-0000-4000-8000-000000000001', '5e000000-0000-4000-8000-000000000001', 'R1', 'received', '', 'b0000000-0000-4000-8000-0000000000a1'),
  ('e1000000-0000-4000-8000-000000000002', '5e000000-0000-4000-8000-000000000001', 'R2', 'received', '', 'b0000000-0000-4000-8000-0000000000a2'),
  ('e1000000-0000-4000-8000-000000000003', '5e000000-0000-4000-8000-000000000001', 'R3', 'received', '', null),
  ('e1000000-0000-4000-8000-000000000004', '5e000000-0000-4000-8000-000000000002', 'R4', 'received', '', null);

insert into public.invoices (id, service_id, branch_id, number)
select ('f1000000-0000-4000-8000-00000000000' || i)::uuid,
       case when i = 4 then '5e000000-0000-4000-8000-000000000002'::uuid else '5e000000-0000-4000-8000-000000000001'::uuid end,
       case i when 1 then 'b0000000-0000-4000-8000-0000000000a1'::uuid when 2 then 'b0000000-0000-4000-8000-0000000000a2'::uuid else null end, 'F' || i
  from generate_series(1, 4) i;



insert into public.customers (service_id, name) values ('5e000000-0000-4000-8000-000000000001', 'K1'), ('5e000000-0000-4000-8000-000000000001', 'K2'), ('5e000000-0000-4000-8000-000000000002', 'K3');
insert into public.repairs (service_id, name) values ('5e000000-0000-4000-8000-000000000001', 'O1'), ('5e000000-0000-4000-8000-000000000001', 'O2'), ('5e000000-0000-4000-8000-000000000002', 'O3');
insert into public.device_models (service_id, category_id, name) values ('5e000000-0000-4000-8000-000000000001', gen_random_uuid(), 'M1'), ('5e000000-0000-4000-8000-000000000002', gen_random_uuid(), 'M2');
insert into public.api_read_hits (service_id, klic, minuta, endpoint) values ('5e000000-0000-4000-8000-000000000001', 'k1', now(), 'e'), ('5e000000-0000-4000-8000-000000000002', 'k2', now(), 'e');
insert into public.web_objednavky (service_id, externi_cislo, branch_id, ticket_id) values
  ('5e000000-0000-4000-8000-000000000001', 'W1', 'b0000000-0000-4000-8000-0000000000a1', null), ('5e000000-0000-4000-8000-000000000001', 'W2', 'b0000000-0000-4000-8000-0000000000a2', null),
  ('5e000000-0000-4000-8000-000000000001', 'W3', null, null), ('5e000000-0000-4000-8000-000000000001', 'W4', null, 'd1000000-0000-4000-8000-000000000002'), ('5e000000-0000-4000-8000-000000000002', 'W5', null, null);
insert into public.ticket_history (ticket_id, service_id, action) select id, service_id, 'updated' from public.tickets where service_id::text like '5e000000%';
insert into public.ticket_comments (ticket_id, service_id, content) select id, service_id, code from public.tickets where service_id::text like '5e000000%';
insert into public.warranty_claim_history (warranty_claim_id, service_id, action) select id, service_id, 'updated' from public.warranty_claims where service_id::text like '5e000000%';
insert into public.service_statuses (service_id, key, label) values ('5e000000-0000-4000-8000-000000000001', 'rls_test', 'RLS test'), ('5e000000-0000-4000-8000-000000000002', 'rls_test', 'RLS test');
insert into public.inventory_products (service_id, name) values ('5e000000-0000-4000-8000-000000000001', 'P'), ('5e000000-0000-4000-8000-000000000002', 'P');
insert into public.inventory_stock (product_id, warehouse_id, service_id) values (gen_random_uuid(), gen_random_uuid(), '5e000000-0000-4000-8000-000000000001'), (gen_random_uuid(), gen_random_uuid(), '5e000000-0000-4000-8000-000000000002');
insert into public.automation_rules (service_id, trigger, action) values ('5e000000-0000-4000-8000-000000000001', '{"type":"manual"}', '{"type":"notify"}'), ('5e000000-0000-4000-8000-000000000002', '{"type":"manual"}', '{"type":"notify"}');
insert into public.service_entitlements (service_id, module) values ('5e000000-0000-4000-8000-000000000001', 'rls_test'), ('5e000000-0000-4000-8000-000000000002', 'rls_test');
insert into public.ticket_portal_events (ticket_id, service_id, type) select id, service_id, 'opened' from public.tickets where service_id::text like '5e000000%';

set local session_replication_role = origin;

create temp table vysledky (kdy text, uzivatel text, tabulka text, radku int, otisk text) on commit drop;

create or replace function testy.precti(p_kdy text) returns void language plpgsql as $$
declare u record; t text; v_n int; v_o text;
begin
  for u in select id, email from auth.users where email like '%@rls.test' loop
    perform testy.prihlas(u.id);
    foreach t in array array['customers', 'web_objednavky', 'ticket_history', 'repairs', 'invoices', 'ticket_comments', 'warranty_claim_history', 'device_models', 'api_read_hits', 'service_statuses', 'inventory_products', 'inventory_stock', 'ticket_portal_events', 'automation_rules', 'branches', 'service_entitlements'] loop
      execute 'set local role authenticated';
      execute format('select count(*), md5(coalesce(string_agg(x::text, ''|'' order by x::text), '''')) from public.%I x where x.service_id::text like ''5e000000%%''', t) into v_n, v_o;
      execute 'reset role';
      insert into vysledky values (p_kdy, u.email, t, v_n, v_o);
    end loop;
  end loop;
end $$;

select testy.precti('ted');

-- Původní znění politik (před migracemi).
alter policy customers_select on public.customers using (exists (
  select 1 from public.service_memberships m where m.service_id = customers.service_id and m.user_id = auth.uid()));
alter policy web_objednavky_select_clenove on public.web_objednavky using (exists (
  select 1 from public.service_memberships m where m.service_id = web_objednavky.service_id and m.user_id = auth.uid()) and public.pobocka_povolena(service_id, branch_id));
alter policy ticket_history_select_service_members on public.ticket_history using (exists (
  select 1 from public.service_memberships m where m.service_id = ticket_history.service_id and m.user_id = auth.uid()));
alter policy repairs_select_members on public.repairs using (exists (
  select 1 from public.service_memberships m where m.service_id = repairs.service_id and m.user_id = auth.uid()));
alter policy invoices_select on public.invoices using (exists (
  select 1 from public.service_memberships m where m.service_id = invoices.service_id and m.user_id = auth.uid()));
alter policy ticket_comments_select_service_members on public.ticket_comments using (exists (
  select 1 from public.service_memberships m where m.service_id = ticket_comments.service_id and m.user_id = auth.uid()));
alter policy warranty_claim_history_select_members on public.warranty_claim_history using (exists (
  select 1 from public.service_memberships m where m.service_id = warranty_claim_history.service_id and m.user_id = auth.uid()));
alter policy device_models_select_members on public.device_models using (exists (
  select 1 from public.service_memberships m where m.service_id = device_models.service_id and m.user_id = auth.uid()));
alter policy api_read_hits_select_members on public.api_read_hits using (exists (
  select 1 from public.service_memberships m where m.service_id = api_read_hits.service_id and m.user_id = auth.uid()));

alter policy service_statuses_select_by_membership on public.service_statuses using (exists (
  select 1 from public.service_memberships m where m.service_id = service_statuses.service_id and m.user_id = auth.uid()));
alter policy inventory_products_select_members on public.inventory_products using (exists (
  select 1 from public.service_memberships m where m.service_id = inventory_products.service_id and m.user_id = auth.uid()));
alter policy inventory_stock_select_members on public.inventory_stock using (exists (
  select 1 from public.service_memberships m where m.service_id = inventory_stock.service_id and m.user_id = auth.uid()));
alter policy ticket_portal_events_select_service_members on public.ticket_portal_events using (exists (
  select 1 from public.service_memberships m where m.service_id = ticket_portal_events.service_id and m.user_id = auth.uid()));
alter policy automation_rules_select_service_members on public.automation_rules using (exists (
  select 1 from public.service_memberships m where m.service_id = automation_rules.service_id and m.user_id = auth.uid()));
alter policy branches_select_by_membership on public.branches using (exists (
  select 1 from public.service_memberships m where m.service_id = branches.service_id and m.user_id = auth.uid()));
alter policy service_entitlements_select_members on public.service_entitlements using (exists (
  select 1 from public.service_memberships m where m.service_id = service_entitlements.service_id and m.user_id = auth.uid()));

select testy.precti('puvodne');

select testy.rovno(p.radku || ' ' || p.otisk, n.radku || ' ' || n.otisk, n.uzivatel || ' ' || n.tabulka || ' (' || n.radku || ' řádků)')
  from vysledky n join vysledky p using (uzivatel, tabulka)
 where n.kdy = 'ted' and p.kdy = 'puvodne' order by n.tabulka, n.uzivatel;

-- Kontrola samotného testu: pravidla opravdu rozlišují.
select testy.rovno(112, (select count(*)::int from vysledky where kdy = 'ted'), '7 uživatelů × 16 tabulek');
select testy.rovno(2, (select radku from vysledky where kdy = 'ted' and uzivatel = 'vlastnik@rls.test' and tabulka = 'customers'), 'vlastník vidí zákazníky A, ne vypnutého B');
select testy.rovno(0, (select sum(radku)::int from vysledky where kdy = 'ted' and uzivatel = 'cizi@rls.test'), 'cizí uživatel nevidí nic');
select testy.rovno(4, (select radku from vysledky where kdy = 'ted' and uzivatel = 'vlastnik@rls.test' and tabulka = 'web_objednavky'), 'vlastník vidí objednávky všech poboček');
select testy.rovno(true, (select radku < 4 from vysledky where kdy = 'ted' and uzivatel = 'domovska@rls.test' and tabulka = 'web_objednavky'), 'člen jen s domovskou pobočkou jich vidí méně');
select testy.rovno(0, (select count(*)::int from (select tabulka from vysledky where kdy = 'ted' group by 1 having max(radku) = 0) x), 'v každé tabulce někdo něco vidí');
rollback;
