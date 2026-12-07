-- Testy oznámení zákazníkům (migrace 20261224120000_owner_oznameni.sql).
-- Jen LOKÁLNÍ databáze, vše v transakci s ROLLBACK – nic se skutečně nezveřejní:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/owner_rust_oznameni.sql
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
  ('00000000-0000-0000-0000-0000000000b1', 'clen-a@test.local'), ('00000000-0000-0000-0000-0000000000b2', 'clen-b@test.local') on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1') on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name) values ('ffffffff-0000-0000-0000-000000000001', 'Oznámení A'), ('ffffffff-0000-0000-0000-000000000002', 'Oznámení B');
insert into public.service_memberships (service_id, user_id, role) values
 ('ffffffff-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000b1', 'owner'),
 ('ffffffff-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000b2', 'owner');

-- ── Oprávnění ──
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000b1');
select testy.ma_selhat($$select public.rust_oznameni_uloz(null, '{"typ":"novinka","nazev":"X","text":"Y","cil":"vsichni","zobrazit_od":"2026-12-01","zobrazit_do":"2026-12-31"}'::jsonb)$$, 'Jen majitel', 'člen servisu nezaloží oznámení');
select testy.ma_selhat($$insert into public.oznameni (typ, nazev, text, cil, zobrazit_od, zobrazit_do) values ('novinka', 'X', 'Y', 'vsichni', now(), now() + interval '1 day')$$, 'permission denied', 'přímý zápis zakázán');
reset role; set local role anon;
select testy.ma_selhat($$select id from public.oznameni$$, 'permission denied', 'anon nic nečte');
reset role;

-- ── Koncept a náhled ──
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select public.rust_oznameni_uloz(null, jsonb_build_object('typ', 'novinka', 'nazev', 'Test vybraným', 'text', 'Text', 'cil', 'vybrane',
  'cil_servisy', jsonb_build_array('ffffffff-0000-0000-0000-000000000001'), 'zobrazit_od', now() - interval '1 hour', 'zobrazit_do', now() + interval '7 days'), 'ozn-test-0001');
select testy.rovno((select stav from public.rust_oznameni_seznam() where klic = 'ozn-test-0001'), 'koncept', 'nové oznámení je koncept');
select testy.rovno((select count(*)::int from public.rust_oznameni_prijemci((select id from public.rust_oznameni_seznam() where klic = 'ozn-test-0001'))), 1, 'náhled: přesně jeden příjemce');
select testy.ma_selhat($$select public.rust_oznameni_uloz(null, jsonb_build_object('typ','novinka','nazev','X','text','Y','cil','vsichni','zobrazit_od', now(), 'zobrazit_do', now() + interval '200 days'))$$, 'check', 'období nejvýš 180 dní');

-- Člen cílového servisu koncept nevidí.
select testy.jako('00000000-0000-0000-0000-0000000000b1');
select testy.rovno((select count(*)::int from public.oznameni), 0, 'koncept členům neviditelný');
select testy.jako('00000000-0000-0000-0000-0000000000a1');

-- Zveřejnění jen výslovnou akcí s přesným počtem.
reset role;
select testy.ma_selhat($$update public.oznameni set stav = 'zverejneno', zverejneno_at = now(), prijemcu = 1 where klic = 'ozn-test-0001'$$, 'výslovnou akcí', 'ani přímý update stavu (bez RPC) nezveřejní');
select testy.ma_selhat($$insert into public.oznameni_prijemci select id, 'ffffffff-0000-0000-0000-000000000002' from public.oznameni where klic = 'ozn-test-0001'$$, 'jen zveřejnění', 'příjemce nejde přidat mimo zveřejnění');
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.ma_selhat($$select public.rust_oznameni_zverejnit((select id from public.rust_oznameni_seznam() where klic = 'ozn-test-0001'), 1, 'ano')$$, 'výslovné potvrzení', 'bez potvrzovacího textu nezveřejní');
select testy.ma_selhat($$select public.rust_oznameni_zverejnit((select id from public.rust_oznameni_seznam() where klic = 'ozn-test-0001'), 2, 'ZVEŘEJNIT')$$, 'Rozsah příjemců se změnil', 'nesouhlasí počet příjemců → nezveřejní');
select testy.rovno(public.rust_oznameni_zverejnit((select id from public.rust_oznameni_seznam() where klic = 'ozn-test-0001'), 1, 'ZVEŘEJNIT'), 1, 'zveřejnění s potvrzeným počtem');
select testy.ma_selhat($$select public.rust_oznameni_uloz((select id from public.rust_oznameni_seznam() where klic = 'ozn-test-0001'), jsonb_build_object('typ','novinka','nazev','Změna','text','Y','cil','vsichni','zobrazit_od', now(), 'zobrazit_do', now() + interval '1 day'))$$, 'jen koncept', 'zveřejněné nejde upravit');

-- Čtení členy: jen cílový servis, jen veřejné sloupce.
select testy.jako('00000000-0000-0000-0000-0000000000b1');
select testy.rovno((select count(*)::int from public.oznameni), 1, 'člen cílového servisu vidí zveřejněné');
select testy.ma_selhat($$select cil_servisy from public.oznameni$$, 'permission denied', 'člen nevidí cílení');
select testy.jako('00000000-0000-0000-0000-0000000000b2');
select testy.rovno((select count(*)::int from public.oznameni), 0, 'člen jiného servisu nevidí');
-- Aplikace: jen pro otevřený servis (člen A i B vidí oznámení pro A jen v A).
reset role;
insert into public.service_memberships (service_id, user_id, role) values ('ffffffff-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000b1', 'member');
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000b1');
select testy.rovno((select count(*)::int from public.oznameni_pro_servis('ffffffff-0000-0000-0000-000000000001')), 1, 'člen A+B: v servisu A oznámení vidí');
select testy.rovno((select count(*)::int from public.oznameni_pro_servis('ffffffff-0000-0000-0000-000000000002')), 0, 'člen A+B: v servisu B oznámení pro A nevidí');
select testy.jako('00000000-0000-0000-0000-0000000000b2');
select testy.ma_selhat($$select * from public.oznameni_pro_servis('ffffffff-0000-0000-0000-000000000001')$$, 'Nejste členem', 'cizí servis přes funkci nečte');
reset role;
delete from public.service_memberships where service_id = 'ffffffff-0000-0000-0000-000000000002' and user_id = '00000000-0000-0000-0000-0000000000b1';
set local role authenticated;

-- Stažení.
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.ma_selhat($$select public.rust_oznameni_stahnout((select id from public.rust_oznameni_seznam() where klic = 'ozn-test-0001'), '')$$, 'důvod', 'stažení potřebuje důvod');
select public.rust_oznameni_stahnout((select id from public.rust_oznameni_seznam() where klic = 'ozn-test-0001'), 'Test');
select testy.jako('00000000-0000-0000-0000-0000000000b1');
select testy.rovno((select count(*)::int from public.oznameni), 0, 'stažené oznámení člen nevidí');

-- Modul: cílení podle aktivního nároku.
select testy.jako('00000000-0000-0000-0000-0000000000a1');
reset role;
insert into public.service_entitlements (service_id, module, active) values ('ffffffff-0000-0000-0000-000000000002', 'sms', true);
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select public.rust_oznameni_uloz(null, jsonb_build_object('typ', 'zmena', 'nazev', 'SMS', 'text', 'Text', 'cil', 'modul', 'cil_modul', 'sms',
  'zobrazit_od', now(), 'zobrazit_do', now() + interval '7 days'), 'ozn-test-0002');
select testy.rovno((select count(*)::int from public.rust_oznameni_prijemci((select id from public.rust_oznameni_seznam() where klic = 'ozn-test-0002'))),
  (select count(*)::int from public.service_entitlements e join public.services s on s.id = e.service_id where e.module = 'sms' and e.active and s.active is distinct from false and (e.valid_until is null or e.valid_until > now())),
  'modul: příjemci = servisy s aktivním nárokem');

reset role;
rollback;
\o
\echo 'owner_rust_oznameni: vše prošlo'
