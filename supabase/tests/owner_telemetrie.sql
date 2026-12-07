-- Testy minimální telemetrie Owneru (migrace 20261218110000_owner_telemetrie.sql).
--
-- Běží proti LOKÁLNÍ databázi se všemi migracemi (npx supabase db start), NIKDY proti produkci:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/owner_telemetrie.sql
-- Vše v jedné transakci s ROLLBACK – po testu v databázi nic nezůstane.

\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null

begin;

create schema if not exists testy;
create or replace function testy.ma_selhat(p_sql text, p_vzor text, p_popis text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm not ilike '%' || p_vzor || '%' then
      raise exception 'FAIL %: čekal jsem chybu „%“, přišla „%“', p_popis, p_vzor, sqlerrm;
    end if;
    raise notice 'ok  %', p_popis;
    return;
  end;
  raise exception 'FAIL %: mělo selhat, prošlo.', p_popis;
end $$;
create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text)
returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je; end if;
  raise notice 'ok  %', p_popis;
end $$;
create or replace function testy.jako(p_uzivatel uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uzivatel, 'role', 'authenticated')::text, true);
end $$;
grant usage on schema testy to authenticated, anon;
grant execute on all functions in schema testy to authenticated, anon;

-- ── Data ───────────────────────────────────────────────────────────────────
insert into auth.users (id, email, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1', 'root@test.local', 'authenticated', 'authenticated'),
 ('00000000-0000-0000-0000-0000000000b1', 'vlastnik@test.local', 'authenticated', 'authenticated'),
 ('00000000-0000-0000-0000-0000000000c1', 'clen@test.local', 'authenticated', 'authenticated')
on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1')
on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name) values
 ('aaaaaaaa-0000-0000-0000-000000000001', 'Test A'),
 ('aaaaaaaa-0000-0000-0000-000000000002', 'Test B (prázdný)');
insert into public.service_memberships (service_id, user_id, role) values
 ('aaaaaaaa-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000b1', 'owner'),
 ('aaaaaaaa-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'member');
insert into public.service_statuses (service_id, key, label) values ('aaaaaaaa-0000-0000-0000-000000000001', 'prijato', 'Přijato');

-- ── Zápis aktivity ─────────────────────────────────────────────────────────
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000c1');
select public.telemetrie_aktivita('aaaaaaaa-0000-0000-0000-000000000001', 'macos', '2.14.0');
select public.telemetrie_aktivita('aaaaaaaa-0000-0000-0000-000000000001', 'macos', '2.14.0');
select public.telemetrie_aktivita('aaaaaaaa-0000-0000-0000-000000000002', 'web', '2.14.0');   -- není členem
select public.telemetrie_onboarding('aaaaaaaa-0000-0000-0000-000000000001', array['firma', 'zkratka', 'nesmysl']);
reset role;
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000b1');
select testy.rovno((select count(*)::int from public.clen_aktivita), 0, 'vlastník servisu telemetrii nevidí');
select testy.rovno((select count(*)::int from public.onboarding_kroky), 0, 'vlastník servisu nevidí ani onboarding');
select testy.ma_selhat($$insert into public.clen_aktivita (service_id, user_id, den) values ('aaaaaaaa-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000b1', current_date)$$, 'permission denied', 'přímý zápis do tabulky zakázán');
select testy.ma_selhat($$update public.onboarding_kroky set hotovo_at = now()$$, 'permission denied', 'přepsání času kroku zakázáno');
reset role;
set local role anon;
select testy.ma_selhat($$select public.telemetrie_aktivita('aaaaaaaa-0000-0000-0000-000000000001', 'web', '1')$$, 'permission denied', 'anon nezapisuje');
reset role;

-- Majitel Jobi jako člen (podpora) se nezapisuje.
select set_config('request.jwt.claims', '', true);  -- příprava dat jako správce, mimo bránu zápisu
insert into public.service_memberships (service_id, user_id, role) values ('aaaaaaaa-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'admin') on conflict do nothing;
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select public.telemetrie_aktivita('aaaaaaaa-0000-0000-0000-000000000001', 'web', '2.14.0');
select testy.rovno((select count(*)::int from public.clen_aktivita), 1, 'majitel Jobi vidí; zapsán jen člen, ne podpora ani cizí servis');
select testy.rovno((select row(platforma, verze, den = (now() at time zone 'Europe/Prague')::date)::text from public.clen_aktivita), '(macos,2.14.0,t)', 'platforma, verze, pražský den');
select testy.rovno((select string_agg(krok, ',' order by krok) from public.onboarding_kroky), 'firma,zkratka', 'kroky mimo seznam se ignorují');
reset role;

-- Nejvýš jednou denně: stejný den bez změny verze nepřepíše čas.
select set_config('request.jwt.claims', '', true);  -- příprava dat jako správce, mimo bránu zápisu
update public.clen_aktivita set zmeneno_at = now() - interval '1 hour';
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000c1');
select public.telemetrie_aktivita('aaaaaaaa-0000-0000-0000-000000000001', 'macos', '2.14.0');
reset role;
select testy.rovno((select zmeneno_at < now() - interval '30 minutes' from public.clen_aktivita), true, 'stejný den: žádný nový zápis');
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000c1');
select public.telemetrie_aktivita('aaaaaaaa-0000-0000-0000-000000000001', 'macos', '2.15.0');
select public.telemetrie_onboarding('aaaaaaaa-0000-0000-0000-000000000001', array['firma']);
reset role;
select testy.rovno((select verze from public.clen_aktivita), '2.15.0', 'nová verze se zapíše hned');

-- První splnění kroku zůstává.
select set_config('request.jwt.claims', '', true);  -- příprava dat jako správce, mimo bránu zápisu
update public.onboarding_kroky set hotovo_at = '2026-01-01T00:00:00Z' where krok = 'firma';
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000b1');
select public.telemetrie_onboarding('aaaaaaaa-0000-0000-0000-000000000001', array['firma']);
reset role;
select testy.rovno((select hotovo_at from public.onboarding_kroky where krok = 'firma'), '2026-01-01T00:00:00Z'::timestamptz, 'čas prvního splnění se nepřepisuje');

-- Retence.
select set_config('request.jwt.claims', '', true);  -- příprava dat jako správce, mimo bránu zápisu
delete from public.service_memberships where user_id = '00000000-0000-0000-0000-0000000000c1';
select testy.rovno((select count(*)::int from public.clen_aktivita), 0, 'odchod ze servisu maže aktivitu člena');
insert into public.clen_aktivita (service_id, user_id, den) values ('aaaaaaaa-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000b1', current_date - 401);
select public.telemetrie_uklid();
select testy.rovno((select count(*)::int from public.clen_aktivita), 0, 'úklid maže záznamy starší 400 dní');

select testy.rovno(
  (select bool_and(p.prosecdef and p.proconfig @> array['search_path=public'] and not has_function_privilege('anon', p.oid, 'execute'))
     from pg_proc p where p.proname in ('telemetrie_aktivita', 'telemetrie_onboarding', 'telemetrie_uklid')),
  true, 'security definer, pevný search_path, anon nemá execute');
select testy.rovno(has_function_privilege('authenticated', 'public.telemetrie_uklid()', 'execute'), false, 'úklid nespustí běžný uživatel');

rollback;
\o
\echo 'owner_telemetrie: vše prošlo'
