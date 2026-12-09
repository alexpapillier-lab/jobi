-- Testy dvoufázového ověření na serveru (migrace 20261231230000_mfa_na_serveru.sql).
--
-- Uživatel s ověřeným faktorem a relací aal1 (jen heslo) nic nepřečte ani
-- nezapíše, s aal2 ano. Uživatel bez faktoru (a s faktorem neověřeným) beze
-- změny. Bez JWT a service_role beze změny.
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

-- Příkaz musí spadnout na oprávnění: 42501 (RLS) nebo PT403 (PostgREST
-- pre-request → HTTP 403). Jiná chyba nebo průchod = FAIL.
create or replace function testy.odmitne(p_sql text, p_popis text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when insufficient_privilege or sqlstate 'PT403' then
    raise notice 'ok  %', p_popis;
    return;
  end;
  raise exception 'FAIL %: prošlo, mělo být odmítnuto', p_popis;
end $$;

create or replace function testy.projde(p_sql text, p_popis text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise notice 'ok  %', p_popis;
exception when others then
  raise exception 'FAIL %: %', p_popis, sqlerrm;
end $$;

-- Relace uživatele: role authenticated, sub a úroveň ověření (aal) v JWT.
create or replace function testy.mfa_jako(p_uzivatel uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', p_uzivatel::text, true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uzivatel, 'role', 'authenticated', 'aal', p_aal)::text, true);
end $$;

grant execute on all functions in schema testy to authenticated, anon;

-- e1 vlastník s ověřeným faktorem, e2 technik bez faktoru,
-- e3 technik s faktorem rozpracovaným (unverified) – ten se nepočítá.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e1', 'mfa-vlastnik@example.com'),
  ('00000000-0000-0000-0000-0000000000e2', 'mfa-technik@example.com'),
  ('00000000-0000-0000-0000-0000000000e3', 'mfa-rozpracovany@example.com')
on conflict do nothing;

set client_min_messages = notice;

create or replace function testy.mfa_servis() returns void language plpgsql as $$
begin
  insert into public.services (id, name) values ('e1000000-0000-0000-0000-000000000001', 'Servis MFA');
  insert into public.service_memberships (service_id, user_id, role) values
    ('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', 'owner'),
    ('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e2', 'admin'),
    ('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e3', 'member');
  insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
    ('e1000000-0000-0000-0000-000000000001', 'access', null, null, 'rucne');
  insert into public.service_statuses (service_id, key, label, is_final, order_index) values
    ('e1000000-0000-0000-0000-000000000001', 'received', 'Přijato', false, 0)
  on conflict do nothing;
  insert into public.tickets (id, service_id, code, title, status) values
    ('e1000000-0000-0000-0000-0000000000a1', 'e1000000-0000-0000-0000-000000000001', 'MFA1', 'Telefon', 'received');
  insert into public.customers (id, service_id, name) values
    ('e1000000-0000-0000-0000-0000000000c1', 'e1000000-0000-0000-0000-000000000001', 'Zákazník MFA');
  insert into auth.mfa_factors (user_id, friendly_name, status) values
    ('00000000-0000-0000-0000-0000000000e1', 'Telefon', 'verified'),
    ('00000000-0000-0000-0000-0000000000e3', 'Rozpracovaný', 'unverified');
end $$;

-- ════════════════════════════════════════════════════════════════════════
-- 1. Faktor + aal1: nic nepřečte, nic nezapíše, PostgREST ho odmítne
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.mfa_servis();
set local role authenticated;
select testy.mfa_jako('00000000-0000-0000-0000-0000000000e1', 'aal1');
select testy.rovno(public._mfa_splneno(), false, '1 aal1 s faktorem: pravidlo nesplněno');
select testy.rovno((select count(*)::int from public.tickets), 0, '1 aal1 s faktorem nevidí zakázky');
select testy.rovno((select count(*)::int from public.customers), 0, '1 aal1 s faktorem nevidí zákazníky');
select testy.rovno((select count(*)::int from public.service_memberships), 0, '1 aal1 s faktorem nevidí členství');
select testy.rovno((select count(*)::int from public.services), 0, '1 aal1 s faktorem nevidí servis');
select testy.rovno(cardinality(public.servisy_kde_smim_pracovat()), 0, '1 servisy_kde_smim_pracovat je prázdné');
reset role;
select testy.rovno(public._smim_pracovat_v('e1000000-0000-0000-0000-000000000001'), false, '1 zápisová brána nepustí');
set local role authenticated;
select testy.odmitne($$insert into public.customers (service_id, name)
  values ('e1000000-0000-0000-0000-000000000001', 'Cizí zápis')$$, '1 aal1 s faktorem nezaloží zákazníka');
select testy.odmitne($$insert into public.service_memberships (service_id, user_id, role)
  values ('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e2', 'owner')$$, '1 aal1 s faktorem nezapíše členství');
select testy.odmitne($$select public._pred_pozadavkem()$$, '1 PostgREST pre-request odmítne (403)');
reset role;
select testy.rovno((select title from public.tickets where id = 'e1000000-0000-0000-0000-0000000000a1'), 'Telefon', '1 data zůstala');
rollback;

-- Update i delete s aal1: RLS je tiše vyfiltruje (0 řádků), data se nezmění.
begin;
select testy.mfa_servis();
set local role authenticated;
select testy.mfa_jako('00000000-0000-0000-0000-0000000000e1', 'aal1');
update public.tickets set title = 'Přepsáno' where id = 'e1000000-0000-0000-0000-0000000000a1';
delete from public.customers where id = 'e1000000-0000-0000-0000-0000000000c1';
reset role;
select testy.rovno((select title from public.tickets where id = 'e1000000-0000-0000-0000-0000000000a1'), 'Telefon', '1 aal1 s faktorem zakázku nepřepíše');
select testy.rovno((select count(*)::int from public.customers where id = 'e1000000-0000-0000-0000-0000000000c1'), 1, '1 aal1 s faktorem zákazníka nesmaže');
rollback;

-- Bez aal v JWT (starý token) se bere jako aal1.
begin;
select testy.mfa_servis();
set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e1', true),
       set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);
select testy.rovno((select count(*)::int from public.tickets), 0, '1 token bez aal = aal1');
reset role;
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 2. Faktor + aal2: vše jako dřív
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.mfa_servis();
set local role authenticated;
select testy.mfa_jako('00000000-0000-0000-0000-0000000000e1', 'aal2');
select testy.rovno(public._mfa_splneno(), true, '2 aal2: pravidlo splněno');
select testy.rovno((select count(*)::int from public.tickets), 1, '2 aal2 vidí zakázku');
select testy.rovno((select count(*)::int from public.customers), 1, '2 aal2 vidí zákazníka');
select testy.rovno((select count(*)::int from public.service_memberships), 3, '2 aal2 vidí členy');
select testy.projde($$insert into public.tickets (service_id, code, title, status)
  values ('e1000000-0000-0000-0000-000000000001', 'MFA2', 'Nová', 'received')$$, '2 aal2 založí zakázku');
select testy.projde($$update public.tickets set title = 'Upraveno' where id = 'e1000000-0000-0000-0000-0000000000a1'$$, '2 aal2 upraví zakázku');
select testy.projde($$select public._pred_pozadavkem()$$, '2 PostgREST pre-request pustí');
reset role;
select testy.rovno((select title from public.tickets where id = 'e1000000-0000-0000-0000-0000000000a1'), 'Upraveno', '2 úprava se uložila');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 3. Bez faktoru (a s neověřeným faktorem) beze změny, i s aal1
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.mfa_servis();
set local role authenticated;
select testy.mfa_jako('00000000-0000-0000-0000-0000000000e2', 'aal1');
select testy.rovno((select count(*)::int from public.tickets), 1, '3 bez faktoru vidí zakázku');
select testy.projde($$insert into public.tickets (service_id, code, title, status)
  values ('e1000000-0000-0000-0000-000000000001', 'MFA3', 'Technik', 'received')$$, '3 bez faktoru založí zakázku');
select testy.projde($$select public._pred_pozadavkem()$$, '3 bez faktoru pre-request pustí');
select testy.mfa_jako('00000000-0000-0000-0000-0000000000e3', 'aal1');
select testy.rovno((select count(*)::int from public.tickets), 2, '3 neověřený faktor se nepočítá');
reset role;
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 4. Bez JWT, anon a service_role: pravidlo se netýká
-- ════════════════════════════════════════════════════════════════════════
begin;
select set_config('request.jwt.claim.role', '', true), set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true);
select testy.rovno(public._mfa_splneno(), true, '4 bez JWT (cron) splněno');
select set_config('request.jwt.claim.role', 'service_role', true);
select testy.rovno(public._mfa_splneno(), true, '4 service_role splněno');
select set_config('request.jwt.claim.role', 'anon', true);
select testy.rovno(public._mfa_splneno(), true, '4 anon splněno');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 5. Root owner s faktorem: s aal1 není root owner (neobejde bránu)
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.mfa_servis();
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000e1')
  on conflict (klic) do update set hodnota = excluded.hodnota;
set local role authenticated;
select testy.mfa_jako('00000000-0000-0000-0000-0000000000e1', 'aal1');
select testy.rovno(public.je_root_owner(), false, '5 root owner s aal1 není root owner');
select testy.mfa_jako('00000000-0000-0000-0000-0000000000e1', 'aal2');
select testy.rovno(public.je_root_owner(), true, '5 root owner s aal2 ano');
reset role;
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 6. Pokrytí kanálů mimo PostgREST a nastavení PostgREST
-- ════════════════════════════════════════════════════════════════════════
select testy.rovno(
  (select string_agg(format('%I.%I', t.schemaname, t.tablename), ', ' order by t.tablename)
     from pg_publication_tables t
    where t.pubname = 'supabase_realtime'
      and not exists (select 1 from pg_policies p
                       where p.schemaname = t.schemaname and p.tablename = t.tablename
                         and p.policyname = 'mfa_vyzadovano' and p.permissive = 'RESTRICTIVE')),
  null::text,
  '6 každá tabulka v Realtime má politiku mfa_vyzadovano (nová tabulka: select public._mfa_politika(''public.x''))');
select testy.rovno(
  (select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'mfa_vyzadovano'),
  1, '6 storage.objects má politiku mfa_vyzadovano');
select testy.rovno(
  (select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'service_memberships' and policyname = 'mfa_vyzadovano'),
  1, '6 service_memberships má politiku mfa_vyzadovano');
select testy.rovno(
  (select bool_or(c = 'pgrst.db_pre_request=public._pred_pozadavkem')
     from pg_db_role_setting s join pg_roles r on r.oid = s.setrole, unnest(s.setconfig) c
    where r.rolname = 'authenticator'),
  true, '6 authenticator má pgrst.db_pre_request');
select testy.rovno(provolatile, 's'::"char", '6 _mfa_splneno je STABLE')
  from pg_proc where oid = 'public._mfa_splneno()'::regprocedure;
