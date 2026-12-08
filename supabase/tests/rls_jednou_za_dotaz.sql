-- Test migrace 20261213090000_rls_jednou_za_dotaz.sql: RLS po optimalizaci
-- pustí každého uživatele ke STEJNÝM řádkům jako původní pravidla.
--   psql … -f supabase/tests/rls_jednou_za_dotaz.sql   (DB ze všech migrací)
-- Vše v transakci s rollbackem – databázi to nezmění.
--
-- Původní pravidla (před migrací) pro čtení tickets / warranty_claims /
-- invoices: člen servisu AND pobočka podle zakazka_viditelna_podle_mista /
-- pobocka_povolena AND servis není ve vypnute_servisy(). Test je vyhodnotí
-- přímo voláním těch funkcí (bez RLS, jako postgres s nastaveným
-- auth.uid()) a porovná se skutečně viditelnými řádky pod RLS (role
-- authenticated) – pro vlastníka, admina, člena s množinou poboček, člena
-- „jen domovská pobočka“, člena bez omezení, pozastaveného člena, cizího
-- uživatele a vypnutý servis.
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

set local session_replication_role = origin;

-- Porovnání pro každého uživatele a tabulku.
create temp table vysledky (uzivatel text, tabulka text, cekam text, vidi text) on commit drop;
grant all on vysledky to authenticated;

do $$
declare
  u record;
  v_cekam text;
  v_vidi text;
begin
  for u in select id, email from auth.users where email like '%@rls.test' order by email loop
    perform testy.prihlas(u.id);

    -- Původní pravidla, vyhodnocená přímo (postgres obchází RLS).
    select string_agg(code, ',' order by code) into v_cekam from public.tickets t
     where t.service_id::text like '5e000000%'
       and exists (select 1 from public.service_memberships m where m.service_id = t.service_id and m.user_id = auth.uid())
       and public.zakazka_viditelna_podle_mista(t.service_id, t.branch_id, t.location_branch_id)
       and not (t.service_id = any (public.vypnute_servisy()));
    insert into vysledky values (u.email, 'tickets', coalesce(v_cekam, '-'), null);

    select string_agg(code, ',' order by code) into v_cekam from public.warranty_claims w
     where w.service_id::text like '5e000000%'
       and exists (select 1 from public.service_memberships m where m.service_id = w.service_id and m.user_id = auth.uid())
       and public.pobocka_povolena(w.service_id, w.branch_id)
       and not (w.service_id = any (public.vypnute_servisy()));
    insert into vysledky values (u.email, 'warranty_claims', coalesce(v_cekam, '-'), null);

    select string_agg(right(id::text, 1), ',' order by id) into v_cekam from public.invoices f
     where f.service_id::text like '5e000000%'
       and exists (select 1 from public.service_memberships m where m.service_id = f.service_id and m.user_id = auth.uid())
       and public.pobocka_povolena(f.service_id, f.branch_id)
       and not (f.service_id = any (public.vypnute_servisy()));
    insert into vysledky values (u.email, 'invoices', coalesce(v_cekam, '-'), null);

    -- Skutečně pod RLS.
    execute 'set local role authenticated';
    select string_agg(code, ',' order by code) into v_vidi from public.tickets where service_id::text like '5e000000%';
    update vysledky set vidi = coalesce(v_vidi, '-') where uzivatel = u.email and tabulka = 'tickets';
    select string_agg(code, ',' order by code) into v_vidi from public.warranty_claims where service_id::text like '5e000000%';
    update vysledky set vidi = coalesce(v_vidi, '-') where uzivatel = u.email and tabulka = 'warranty_claims';
    select string_agg(right(id::text, 1), ',' order by id) into v_vidi from public.invoices where service_id::text like '5e000000%';
    update vysledky set vidi = coalesce(v_vidi, '-') where uzivatel = u.email and tabulka = 'invoices';
    execute 'reset role';
  end loop;
end;
$$;

select testy.rovno(v.cekam, v.vidi, v.uzivatel || ' ' || v.tabulka || ' (vidí ' || v.vidi || ')')
  from vysledky v order by v.uzivatel, v.tabulka;

-- Kontrola samotného testu: pravidla opravdu rozlišují (jinak by srovnání nic nedokazovalo).
select testy.rovno('T1,T2,T3,T4,T5', (select cekam from vysledky where uzivatel = 'vlastnik@rls.test' and tabulka = 'tickets'), 'vlastník vidí vše z A, nic z vypnutého B');
select testy.rovno('T1,T3,T4,T5', (select cekam from vysledky where uzivatel = 'mnozina@rls.test' and tabulka = 'tickets'), 'člen s množinou {A1} vidí A1, bez pobočky a zakázky fyzicky na A1');
select testy.rovno('T2,T3,T4,T5', (select cekam from vysledky where uzivatel = 'domovska@rls.test' and tabulka = 'tickets'), 'člen „jen domovská A2“ vidí A2 a zakázky fyzicky na A2');
select testy.rovno('T1,T2,T3,T4,T5', (select cekam from vysledky where uzivatel = 'admin@rls.test' and tabulka = 'tickets'), 'admin vidí všechny pobočky i s vyplněnou množinou (role má přednost)');
select testy.rovno('T1,T2,T3,T4,T5', (select cekam from vysledky where uzivatel = 'volny@rls.test' and tabulka = 'tickets'), 'člen bez omezení vidí všechny pobočky');
select testy.rovno('-', (select cekam from vysledky where uzivatel = 'pozastaveny@rls.test' and tabulka = 'tickets'), 'pozastavený člen nevidí nic');
select testy.rovno('-', (select cekam from vysledky where uzivatel = 'cizi@rls.test' and tabulka = 'tickets'), 'cizí uživatel nevidí nic');
rollback;
