-- Test migrace 20261221120000_owner_audit_spravy (zápis auditu správních akcí profilu servisu).
--
-- Jen LOKÁLNÍ databáze se všemi migracemi, nikdy produkce:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/owner_crm_audit.sql
-- Vše v jedné transakci s ROLLBACK.

\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null
begin;

create schema if not exists testy;
create or replace function testy.ma_selhat(p_sql text, p_vzor text, p_popis text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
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
begin perform set_config('request.jwt.claims', json_build_object('sub', p_uzivatel, 'role', 'authenticated', 'email', 'test@test.local')::text, true); end $$;
grant usage on schema testy to authenticated, anon;
grant execute on all functions in schema testy to authenticated, anon;

insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-0000000000a1', 'root@test.local'),
 ('00000000-0000-0000-0000-0000000000b1', 'vlastnik@test.local'),
 ('00000000-0000-0000-0000-0000000000c1', 'clen@test.local')
on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1')
on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name) values ('dddddddd-0000-0000-0000-0000000000a5', 'Servis Audit Správy');
insert into public.service_memberships (service_id, user_id, role) values
 ('dddddddd-0000-0000-0000-0000000000a5', '00000000-0000-0000-0000-0000000000b1', 'owner'),
 ('dddddddd-0000-0000-0000-0000000000a5', '00000000-0000-0000-0000-0000000000c1', 'member');
create temp table pocet_pred as select count(*)::int as n from public.owner_audit;
grant select on pocet_pred to authenticated;

-- ── Odmítnutí: anon, člen, vlastník servisu ────────────────────────────────
set local role anon;
select testy.ma_selhat($$select public.owner_audit_zapis('dddddddd-0000-0000-0000-0000000000a5'::uuid, 'narok.grant', null::jsonb, '{}'::jsonb)$$, 'permission denied', 'anon: zápis auditu odmítnut');
reset role;
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000c1');
select testy.ma_selhat($$select public.owner_audit_zapis('dddddddd-0000-0000-0000-0000000000a5'::uuid, 'narok.grant', null::jsonb, '{}'::jsonb)$$, 'Jen majitel', 'člen servisu: zápis auditu odmítnut');
select testy.jako('00000000-0000-0000-0000-0000000000b1');
select testy.ma_selhat($$select public.owner_audit_zapis('dddddddd-0000-0000-0000-0000000000a5'::uuid, 'tym.role', '"member"'::jsonb, '"admin"'::jsonb)$$, 'Jen majitel', 'vlastník servisu: zápis auditu odmítnut');
select testy.ma_selhat($$select public.owner_audit_zapis('dddddddd-0000-0000-0000-0000000000a5'::uuid, null::uuid, 'crm_zakaznik', null, 'zmenen', null, null, null, 'klic-podvrh-0001')$$, 'permission denied', 'vnitřní zápis auditu klient nespustí');

-- ── Root ───────────────────────────────────────────────────────────────────
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno((select public.owner_audit_zapis('dddddddd-0000-0000-0000-0000000000a5'::uuid, 'narok.grant', null::jsonb,
  '{"module":"sms","telo":{"api_key":"tajne","valid_until":null},"seznam":[{"token":"x","ok":1}]}'::jsonb, 'zkušební měsíc') is not null), true, 'root: zápis auditu prošel');
select testy.rovno((select nove from public.owner_audit where service_id = 'dddddddd-0000-0000-0000-0000000000a5' and entita = 'narok' and akce = 'grant'),
  '{"module":"sms","telo":{"valid_until":null},"seznam":[{"ok":1}]}'::jsonb, 'tajemství odstraněna i ve vnořených hodnotách');
select testy.rovno((select duvod || '|' || kdo::text || '|' || vratitelne::text from public.owner_audit where service_id = 'dddddddd-0000-0000-0000-0000000000a5' and akce = 'grant'),
  'zkušební měsíc|00000000-0000-0000-0000-0000000000a1|false', 'důvod, autor, nevratné');
select testy.rovno((select public.owner_audit_zapis('dddddddd-0000-0000-0000-0000000000a5'::uuid, 'tym.role', '"member"'::jsonb, '"admin"'::jsonb, null, 'klic-sprava-0001')),
                   (select public.owner_audit_zapis('dddddddd-0000-0000-0000-0000000000a5'::uuid, 'tym.role', '"member"'::jsonb, '"admin"'::jsonb, null, 'klic-sprava-0001')), 'stejný klíč zapíše jednou');
select testy.rovno((select count(*)::int from public.owner_audit where klic = 'klic-sprava-0001'), 1, 'idempotence: jeden záznam');
select testy.ma_selhat($$select public.owner_audit_zapis('dddddddd-0000-0000-0000-0000000000a5'::uuid, 'crm_zakaznik.zmenen', null::jsonb, null::jsonb)$$, 'sem nepatří', 'CRM záznam přes správní zápis nejde podvrhnout');
select testy.ma_selhat($$select public.owner_audit_zapis('dddddddd-0000-0000-0000-0000000000a5'::uuid, 'Narok grant', null::jsonb, null::jsonb)$$, 'Neplatný typ', 'neplatný typ odmítnut');
select testy.ma_selhat($$select public.owner_audit_zapis('dddddddd-0000-0000-0000-0000000000a5'::uuid, 'servis.export', null::jsonb, jsonb_build_object('x', repeat('a', 21000)))$$, 'příliš velký', 'příliš velký záznam odmítnut');
select testy.rovno((select public.owner_audit_zapis('dddddddd-0000-0000-0000-0000000000a5'::uuid, 'servis.smazani', '{"nazev":"Servis Audit Správy"}'::jsonb, null::jsonb) is not null), true, 'servis.smazani zapsán');
select testy.rovno((select count(*)::int from public.owner_audit) - (select n from pocet_pred), 3, 'přibyly přesně 3 záznamy');
select testy.ma_selhat($$select public.owner_audit_vrat((select max(id) from public.owner_audit where entita = 'tym'), 'zpět', 'klic-vrat-sprava-01')$$, 'nelze bezpečně vrátit', 'správní záznam nejde vrátit');
reset role;

\o
select 'owner_crm_audit.sql: vše prošlo' as vysledek;
rollback;
