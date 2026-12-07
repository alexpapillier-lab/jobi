-- Testy Feedback Center (migrace 20261224110000_owner_feedback.sql).
-- Jen LOKÁLNÍ databáze, vše v transakci s ROLLBACK:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/owner_rust_feedback.sql
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null
begin;
create schema if not exists testy;
create or replace function testy.ma_selhat(p_sql text, p_vzor text, p_popis text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then
    if sqlerrm not ilike '%' || p_vzor || '%' then raise exception 'FAIL %: čekal jsem „%“, přišla „%“', p_popis, p_vzor, sqlerrm; end if;
    raise notice 'ok  %', p_popis; return; end;
  raise exception 'FAIL %: mělo selhat, prošlo.', p_popis;
end $$;
create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text) returns void language plpgsql as $$
begin if p_ma is distinct from p_je then raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je; end if; raise notice 'ok  %', p_popis; end $$;
create or replace function testy.jako(p uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true); end $$;
grant usage on schema testy to authenticated, anon; grant execute on all functions in schema testy to authenticated, anon;

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1', 'root@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'vlastnik@test.local') on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1') on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name) values ('eeeeeeee-0000-0000-0000-000000000001', 'Feedback A'), ('eeeeeeee-0000-0000-0000-000000000002', 'Feedback B');
insert into public.service_memberships (service_id, user_id, role) values ('eeeeeeee-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000b1', 'owner');

-- ── Oprávnění ──
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000b1');
select testy.ma_selhat($$select public.rust_feedback_uloz(null, '{"typ":"funkce","nazev":"X"}'::jsonb)$$, 'Jen majitel', 'vlastník servisu nezaloží požadavek');
select testy.ma_selhat($$insert into public.feedback_pozadavky (typ, nazev) values ('funkce', 'X')$$, 'permission denied', 'přímý zápis do tabulky zakázán');
reset role; set local role anon;
select testy.ma_selhat($$select * from public.feedback_pozadavky$$, 'permission denied', 'anon nic nečte');
select testy.ma_selhat($$select public.rust_feedback_rozdelit(gen_random_uuid())$$, 'permission denied', 'anon nespustí RPC');
reset role;

-- ── Majitel Jobi ──
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select public.rust_feedback_uloz(null, '{"typ":"funkce","nazev":"Export do Excelu","priorita":"vysoka"}'::jsonb, 'fb-test-0001');
select testy.rovno(public.rust_feedback_uloz(null, '{"typ":"funkce","nazev":"Export do Excelu"}'::jsonb, 'fb-test-0001'),
  (select id from public.feedback_pozadavky where klic = 'fb-test-0001'), 'stejný klíč = stejný požadavek (dvojklik)');
select testy.rovno((select count(*)::int from public.feedback_pozadavky where nazev = 'Export do Excelu'), 1, 'jen jeden záznam');
select public.rust_feedback_uloz(null, '{"typ":"funkce","nazev":"Export XLSX"}'::jsonb, 'fb-test-0002');
select testy.ma_selhat($$select public.rust_feedback_uloz(null, '{"typ":"funkce","nazev":"X","github_url":"https://evil.example/x"}'::jsonb)$$, 'check', 'odkaz jen na GitHub issue/PR');
select public.rust_feedback_uloz((select id from public.feedback_pozadavky where klic = 'fb-test-0001'), '{"github_url":"https://github.com/jobi/jobi/issues/123","stav":"planovano","roadmapa":"dalsi"}'::jsonb);
select testy.rovno((select stav || '/' || roadmapa from public.feedback_pozadavky where klic = 'fb-test-0001'), 'planovano/dalsi', 'úprava stavu a roadmapy');
select testy.rovno((select priorita from public.feedback_pozadavky where klic = 'fb-test-0001'), 'vysoka', 'úprava nemaže neuvedená pole');

select public.rust_feedback_zdroj((select id from public.feedback_pozadavky where klic = 'fb-test-0001'), 'eeeeeeee-0000-0000-0000-000000000001', null, 'email', '2026-12-01', null, 'fb-zdroj-0001');
select public.rust_feedback_zdroj((select id from public.feedback_pozadavky where klic = 'fb-test-0002'), 'eeeeeeee-0000-0000-0000-000000000002', null, 'telefon', '2026-12-02', null, 'fb-zdroj-0002');
select public.rust_feedback_zdroj((select id from public.feedback_pozadavky where klic = 'fb-test-0002'), null, 'Zájemce Novák', 'osobne', '2026-12-03', null, 'fb-zdroj-0003');
select testy.ma_selhat($$select public.rust_feedback_zdroj((select id from public.feedback_pozadavky where klic = 'fb-test-0001'), 'eeeeeeee-0000-0000-0000-000000000001', null, 'chat', null, null)$$, 'už je u požadavku', 'stejný servis u požadavku jen jednou');
select testy.ma_selhat($$select public.rust_feedback_zdroj((select id from public.feedback_pozadavky where klic = 'fb-test-0001'), null, null, 'chat', null, null)$$, 'check', 'zdroj potřebuje servis nebo jméno');

-- Sloučení: původ zůstává u původního požadavku.
select public.rust_feedback_sloucit((select id from public.feedback_pozadavky where klic = 'fb-test-0002'), (select id from public.feedback_pozadavky where klic = 'fb-test-0001'), 'Stejný požadavek');
select testy.rovno((select count(*)::int from public.feedback_zdroje where pozadavek_id = (select id from public.feedback_pozadavky where klic = 'fb-test-0002')), 2, 'zdroje zůstaly u sloučeného požadavku');
select testy.ma_selhat($$select public.rust_feedback_sloucit((select id from public.feedback_pozadavky where klic = 'fb-test-0001'), (select id from public.feedback_pozadavky where klic = 'fb-test-0002'))$$, 'sám sloučený', 'nelze slučovat do sloučeného');
select testy.ma_selhat($$select public.rust_feedback_sloucit((select id from public.feedback_pozadavky where klic = 'fb-test-0001'), (select id from public.feedback_pozadavky where klic = 'fb-test-0001'))$$, 'sám se sebou', 'nelze sloučit sám se sebou');
select public.rust_feedback_rozdelit((select id from public.feedback_pozadavky where klic = 'fb-test-0002'));
select testy.rovno((select sloucen_do from public.feedback_pozadavky where klic = 'fb-test-0002'), null::uuid, 'rozdělení vrátí samostatný požadavek');
select testy.ma_selhat($$select public.rust_feedback_zdroj_zrus((select id from public.feedback_zdroje where klic = 'fb-zdroj-0003'), '')$$, 'důvod', 'zrušení zdroje bez důvodu');
select public.rust_feedback_zdroj_zrus((select id from public.feedback_zdroje where klic = 'fb-zdroj-0003'), 'Omylem zapsáno');
select testy.rovno((select zruseno_duvod from public.feedback_zdroje where klic = 'fb-zdroj-0003'), 'Omylem zapsáno', 'zdroj zrušen s důvodem, záznam zůstává');
select testy.rovno((select count(*)::int from public.feedback_audit where zaznam = (select id from public.feedback_pozadavky where klic = 'fb-test-0002')), 3, 'audit: založení, sloučení, rozdělení');
select testy.ma_selhat($$delete from public.feedback_pozadavky$$, 'permission denied', 'mazat nejde ani majitel');

reset role;
rollback;
\o
\echo 'owner_rust_feedback: vše prošlo'
