-- Testy migrace 20270125120000_konflikt_pt409.sql: konflikt souběhu vrací
-- SQLSTATE PT409 (PostgREST → HTTP 409 s hláškou), nikdy 40001.
--
-- 40001 (serialization_failure) PostgREST opakuje jako konflikt serializace
-- donekonečna a požadavek z aplikace nikdy neodpoví.
--
-- Jen LOKÁLNÍ databáze se všemi migracemi, nikdy produkce:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/konflikt_pt409.sql
-- Vše v jedné transakci s ROLLBACK.

\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null
begin;

create schema if not exists testy;
-- Spustí p_sql, které musí selhat s daným SQLSTATE a hláškou.
create or replace function testy.konflikt(p_sql text, p_kod text, p_vzor text, p_popis text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlstate <> p_kod then raise exception 'FAIL %: čekal jsem SQLSTATE %, přišel % („%“)', p_popis, p_kod, sqlstate, sqlerrm; end if;
    if sqlerrm not ilike '%' || p_vzor || '%' then raise exception 'FAIL %: čekal jsem chybu „%“, přišla „%“', p_popis, p_vzor, sqlerrm; end if;
    raise notice 'ok  %', p_popis; return;
  end;
  raise exception 'FAIL %: mělo selhat, prošlo.', p_popis;
end $$;
create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text) returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je; end if;
  raise notice 'ok  %', p_popis;
end $$;
create or replace function testy.jako(p_uzivatel uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uzivatel, 'role', 'authenticated', 'email', 'test@test.local')::text, true);
  perform set_config('request.jwt.claim.sub', p_uzivatel::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
end $$;
grant usage on schema testy to authenticated, anon;
grant execute on all functions in schema testy to authenticated, anon;

-- ── Katalog: žádná funkce nevyhazuje 40001 ─────────────────────────────────
-- Hlídá i budoucí migrace: kdo napíše errcode = '40001', test spadne.
select testy.rovno(
  (select string_agg(n.nspname || '.' || p.proname, ', ' order by 1)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname not in ('pg_catalog', 'information_schema')
      and (p.prosrc ~* $r$errcode\s*=\s*'(40001|serialization_failure)'$r$
        or p.prosrc ~* $r$raise\s+(exception\s+)?serialization_failure$r$)),
  null::text, 'žádná funkce nevyhazuje 40001 / serialization_failure');
select testy.rovno(
  (select count(*)::int from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('obor_pridat', 'pripominka_ulozit', '_crm_zakaznik_zapis', '_crm_zajemce_zapis',
                        'crm_prilezitost_uloz', 'owner_audit_vrat', 'rust_oznameni_zverejnit')
      and p.prosrc like '%''PT409''%'),
  7, 'všech 7 funkcí hlásí konflikt jako PT409');
-- Signatury a oprávnění zůstaly (create or replace nesmí vyrobit přetížení).
select testy.rovno(
  (select count(*)::int from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('obor_pridat', 'pripominka_ulozit', '_crm_zakaznik_zapis', '_crm_zajemce_zapis',
                        'crm_prilezitost_uloz', 'owner_audit_vrat', 'rust_oznameni_zverejnit')),
  7, 'žádné nové přetížení');
select testy.rovno(has_function_privilege('anon', 'public.obor_pridat(uuid, text, jsonb, jsonb)', 'execute'), false, 'anon obor_pridat dál nespustí');
select testy.rovno(has_function_privilege('authenticated', 'public.obor_pridat(uuid, text, jsonb, jsonb)', 'execute'), true, 'authenticated obor_pridat dál spustí');

-- ── Data ───────────────────────────────────────────────────────────────────
insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-0000000004a1', 'pt409-root@test.local'),
 ('00000000-0000-0000-0000-0000000004b1', 'pt409-vlastnik@test.local')
on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000004a1')
on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name) values ('f4090000-0000-0000-0000-000000000001', 'Servis PT409');
insert into public.service_memberships (service_id, user_id, role) values
 ('f4090000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000004b1', 'owner');
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
 ('f4090000-0000-0000-0000-000000000001', 'access', null, null, 'rucne');
insert into public.service_settings (service_id, config) values
 ('f4090000-0000-0000-0000-000000000001', '{"typyUkonu": ["Můj úkon"]}')
on conflict (service_id) do update set config = excluded.config;

-- ── obor_pridat: zastaralý otisk ───────────────────────────────────────────
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000004b1');
select testy.konflikt($$select public.obor_pridat('f4090000-0000-0000-0000-000000000001', 'stary', '[]', '{"typyUkonu": ["A"]}')$$,
  'PT409', 'mezitím změnilo', 'obor_pridat: zastaralý otisk → PT409');

-- ── CRM: zastaralá verze ───────────────────────────────────────────────────
select testy.jako('00000000-0000-0000-0000-0000000004a1');
select testy.rovno((public.crm_zakaznik_uloz('f4090000-0000-0000-0000-000000000001', '{"vztah":"aktivni"}', null, null, 'pt409-crm-0001') ->> 'ok')::boolean,
  true, 'CRM profil uložen');
select testy.konflikt($$select public.crm_zakaznik_uloz('f4090000-0000-0000-0000-000000000001', '{"vztah":"riziko"}', 0, null, 'pt409-crm-0002')$$,
  'PT409', 'mezitím', 'crm_zakaznik_uloz: zastaralá verze → PT409');
select testy.rovno((public.crm_zajemce_uloz(null, '{"nazev":"Zájemce PT409 Delta"}', null, true, 'pt409-zaj-0001') ->> 'verze')::int,
  1, 'zájemce založen');
select testy.konflikt($$select public.crm_zajemce_uloz((select id from public.crm_zajemci where nazev = 'Zájemce PT409 Delta'), '{"faze":"zkusebni"}', 7, false, 'pt409-zaj-0002')$$,
  'PT409', 'mezitím', 'crm_zajemce_uloz: zastaralá verze → PT409');
reset role;

\o
\echo konflikt_pt409: ok
rollback;
