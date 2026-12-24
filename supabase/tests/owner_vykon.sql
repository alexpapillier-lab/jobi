-- Testy výkonových migrací Owneru (bod 34): 20261227800000_owner_vykon,
-- 20261227800100_owner_vykon_rls, 20261227800200_owner_vykon_rls_provize_polozky,
-- 20261227800300_owner_vykon_rls_jobi_faktury.
-- Ověřují, že se změnila jen rychlost, ne výsledek ani oprávnění.
-- Jen LOKÁLNÍ databáze, vše v transakci s ROLLBACK:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/owner_vykon.sql
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null
begin;
create schema if not exists testy;
create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text) returns void language plpgsql as $$
begin if p_ma is distinct from p_je then raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je; end if; raise notice 'ok  %', p_popis; end $$;
create or replace function testy.jako(p uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true); end $$;
grant usage on schema testy to authenticated, anon; grant execute on all functions in schema testy to authenticated, anon;

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1', 'root@test.local'),
  ('7e1c0000-0000-4000-8000-0000000000b1', 'vykon-vlastnik@test.local') on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1') on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name) values
  ('7e1c0000-0000-4000-8000-00000000a001', 'Výkon A'), ('7e1c0000-0000-4000-8000-00000000a002', 'Výkon B');
insert into public.service_memberships (service_id, user_id, role) values
  ('7e1c0000-0000-4000-8000-00000000a001', '7e1c0000-0000-4000-8000-0000000000b1', 'owner');

-- Stejná chyba (otisk) v období u A a 20 dní předtím u B; testovací výskyt ještě dřív.
insert into public.error_logs (service_id, user_id, code, message, context, app_version, platform, created_at) values
  ('7e1c0000-0000-4000-8000-00000000a001', null, 'vykon.test', 'Selhalo 1', '{}', '1.0', 'web', now() - interval '1 hour'),
  ('7e1c0000-0000-4000-8000-00000000a001', null, 'vykon.test', 'Selhalo 2', '{}', '1.0', 'web', now() - interval '2 hours'),
  ('7e1c0000-0000-4000-8000-00000000a002', null, 'vykon.test', 'Selhalo 3', '{}', '1.0', 'web', now() - interval '20 days'),
  ('7e1c0000-0000-4000-8000-00000000a002', null, 'vykon.test', 'Selhalo 4', '{"automat":true}', '1.0', 'web', now() - interval '25 days');

-- ── Index ──
select testy.rovno((select indisvalid from pg_index where indexrelid = 'public.error_logs_otisk_cas'::regclass), true, 'index error_logs_otisk_cas existuje a je platný');
set local enable_seqscan = off;
select testy.rovno((select count(*) > 0 from (select 1 from public.error_logs e where public._chyba_otisk(e.code, e.message) = public._chyba_otisk('vykon.test', 'Selhalo 9') order by e.created_at desc limit 30) x), true, 'čtení podle otisku funguje');
create temp table plan_t (r text);
do $$ declare r record; begin
  for r in explain select 1 from public.error_logs e where public._chyba_otisk(e.code, e.message) = 'abcdef0123456789' order by e.created_at desc limit 30 loop
    insert into plan_t values (r."QUERY PLAN"); end loop; end $$;
select testy.rovno((select bool_or(r like '%error_logs_otisk_cas%') from plan_t), true, 'výskyty podle otisku jdou indexem');
reset enable_seqscan;

-- ── owner_chyby_skupiny: „první výskyt vůbec“ se počítá z celé evidence ──
select testy.jako('00000000-0000-0000-0000-0000000000a1');
set local role authenticated;
create temp table sk as select x from jsonb_array_elements(public.owner_chyby_skupiny(now() - interval '1 day')) x where x->>'kod' = 'vykon.test';
select testy.rovno((select count(*)::int from sk), 1, 'skupiny: jedna skupina v období');
select testy.rovno((select (x->>'pocet')::int from sk), 2, 'skupiny: počet jen v období');
select testy.rovno((select (x->>'servisuVubec')::int from sk), 2, 'skupiny: servisů vůbec včetně staršího výskytu');
select testy.rovno((select (x->>'prvniVubec')::timestamptz < now() - interval '19 days' and (x->>'prvniVubec')::timestamptz > now() - interval '21 days' from sk), true, 'skupiny: první výskyt vůbec = starší netestovací');
select testy.rovno((select (x->>'prvniVubec')::timestamptz < now() - interval '24 days' from jsonb_array_elements(public.owner_chyby_skupiny(now() - interval '1 day', now(), null, null, null, null, true)) x where x->>'kod' = 'vykon.test'), true, 'skupiny: s testy i testovací výskyt');
select testy.rovno((select count(*)::int from jsonb_array_elements(public.owner_chyby_skupiny(now() - interval '1 day', now(), '7e1c0000-0000-4000-8000-00000000a002')) x where x->>'kod' = 'vykon.test'), 0, 'skupiny: filtr servisu B v období nic');
reset role;

-- ── RLS: politiky převedené na (select je_root_owner()) ──
select testy.rovno((select count(*)::int from pg_policy p join pg_class c on c.oid = p.polrelid
   where c.relnamespace = 'public'::regnamespace
     and c.relname in ('naklady', 'crm_zajemci', 'crm_kontakty', 'crm_poznamky', 'owner_audit', 'platby_ceny', 'provize_prijmy', 'provize_polozky', 'feedback_pozadavky')
     and (coalesce(pg_get_expr(p.polqual, p.polrelid), '') ~ '^\(?(public\.)?je_root_owner\(\)\)?$'
          or coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') ~ '^\(?(public\.)?je_root_owner\(\)\)?$')), 0, 'RLS: žádná politika Owneru nevolá je_root_owner() po řádcích');
select testy.rovno((select pg_get_expr(polqual, polrelid) ~* 'select' from pg_policy where polname = 'provize_polozky_root'), true, 'RLS: provize_polozky převedena');

insert into public.provize_polozky (service_id, zakazka_kod, zaklad, provize) values ('7e1c0000-0000-4000-8000-00000000a001', 'VYKON-1', 100, 10);
insert into public.jobi_faktury (cislo, rok, poradi, vs, service_id, obdobi, popis, castka, odberatel, dodavatel, ucet, vystaveno, splatnost)
values ('VYKON-A', 2099, 1, '2099001', '7e1c0000-0000-4000-8000-00000000a001', '2099-01', 'Test', 100, '{}', '{}', '1/0100', '2099-01-01', '2099-01-15'),
       ('VYKON-B', 2099, 2, '2099002', '7e1c0000-0000-4000-8000-00000000a002', '2099-01', 'Test', 100, '{}', '{}', '1/0100', '2099-01-01', '2099-01-15');
select testy.rovno((select pg_get_expr(polqual, polrelid) ~* 'select je_root_owner' and pg_get_expr(polqual, polrelid) ~* 'select auth.uid' from pg_policy where polname = 'jobi_faktury_cteni'), true, 'RLS: jobi_faktury_cteni převedena');
insert into public.crm_zakaznici (service_id) values ('7e1c0000-0000-4000-8000-00000000a001') on conflict do nothing;

select testy.jako('7e1c0000-0000-4000-8000-0000000000b1');
set local role authenticated;
select testy.rovno((select count(*)::int from public.provize_polozky), 0, 'RLS: vlastník servisu provize nevidí');
select testy.rovno((select count(*)::int from public.crm_zakaznici), 0, 'RLS: vlastník servisu CRM nevidí');
select testy.rovno((select string_agg(cislo, ',' order by cislo) from public.jobi_faktury where cislo like 'VYKON-%'), 'VYKON-A', 'RLS: vlastník vidí jen fakturu svého servisu');
reset role;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
set local role authenticated;
select testy.rovno((select count(*)::int from public.provize_polozky where zakazka_kod = 'VYKON-1'), 1, 'RLS: root provize vidí');
select testy.rovno((select count(*)::int from public.crm_zakaznici where service_id = '7e1c0000-0000-4000-8000-00000000a001'), 1, 'RLS: root CRM vidí');
select testy.rovno((select count(*)::int from public.jobi_faktury where cislo like 'VYKON-%'), 2, 'RLS: root vidí obě faktury');
reset role;

-- Zápis chyby přihlášeným: index volá _chyba_otisk právy toho, kdo zapisuje.
select testy.jako('7e1c0000-0000-4000-8000-0000000000b1');
set local role authenticated;
insert into public.error_logs (service_id, user_id, code, message, context, platform) values
  ('7e1c0000-0000-4000-8000-00000000a001', '7e1c0000-0000-4000-8000-0000000000b1', 'vykon.zapis', 'Selhalo 3', '{}', 'web');
reset role;
select testy.rovno(1::bigint, (select count(*) from public.error_logs where code = 'vykon.zapis'), 'přihlášený zapíše chybu do protokolu');

-- Totéž obecně: žádný index ani kontrola na tabulce, kam smí přihlášený
-- zapisovat, nesmí volat funkci, na kterou nemá právo.
select testy.rovno(null::text, (
  select string_agg(distinct x.tab || ' → ' || x.fce, ', ')
    from (
      select i.indrelid::regclass::text as tab, i.indrelid as rel, d.refobjid::regprocedure::text as fce, d.refobjid as f
        from pg_index i join pg_depend d on d.classid = 'pg_class'::regclass and d.objid = i.indexrelid and d.refclassid = 'pg_proc'::regclass
      union all
      select k.conrelid::regclass::text, k.conrelid, d.refobjid::regprocedure::text, d.refobjid
        from pg_constraint k join pg_depend d on d.classid = 'pg_constraint'::regclass and d.objid = k.oid and d.refclassid = 'pg_proc'::regclass
       where k.contype = 'c' and k.conrelid <> 0
    ) x
    join pg_class c on c.oid = x.rel
   where c.relnamespace = 'public'::regnamespace
     and (has_table_privilege('authenticated', x.rel, 'INSERT') or has_table_privilege('authenticated', x.rel, 'UPDATE'))
     and exists (select 1 from pg_policy p where p.polrelid = x.rel and p.polcmd in ('a', 'w', '*'))
     and not has_function_privilege('authenticated', x.f, 'EXECUTE')
), 'indexy a kontroly nevolají funkce bez práva zapisujícího');

rollback;
\o
\echo 'owner_vykon.sql: vše OK'
