-- Testy přepravy PPL ze Zásilek (migrace 20270121100000_zasilky_ppl.sql).
-- Jen LOKÁLNÍ databáze, vše v transakci s ROLLBACK:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/zasilky_ppl.sql
--
-- Hlídá: nastavení a secret zapisuje jen majitel aplikace, secret čte jen
-- service_role, objednávky PPL čte jen člen servisu (cizí servis ani anonym ne),
-- klient do nich nezapíše, koncept s živou zásilkou PPL nejde smazat,
-- jedna živá zásilka PPL na zásilku a příznak svozu pobočky mění správce.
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

-- Vault v testovací DB není (bootstrap-test.sql) – stub jen pro tuhle transakci.
do $$
begin
  if not exists (select 1 from pg_namespace where nspname = 'vault') then
    create schema vault;
    create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, secret text, description text, created_at timestamptz default now());
    create view vault.decrypted_secrets as select id, name, secret as decrypted_secret, created_at from vault.secrets;
    create function vault.create_secret(p_secret text, p_name text, p_desc text) returns uuid language sql as
      $f$ insert into vault.secrets (name, secret, description) values (p_name, p_secret, p_desc) returning id $f$;
    create function vault.update_secret(p_id uuid, p_secret text) returns void language sql as
      $f$ update vault.secrets set secret = p_secret where id = p_id $f$;
  end if;
end $$;

-- Fixtury bez triggerů (tarif poboček, výchozí pobočka); testy pak s nimi.
set local session_replication_role = replica;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'root@test.local'),
  ('00000000-0000-0000-0000-00000000c001', 'ppl-vlastnik@test.local'),
  ('00000000-0000-0000-0000-00000000c002', 'ppl-technik@test.local'),
  ('00000000-0000-0000-0000-00000000c003', 'ppl-cizi@test.local')
on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1')
  on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name) values
  ('cccccccc-0000-0000-0000-0000000000a1', 'PPL servis A'),
  ('cccccccc-0000-0000-0000-0000000000b1', 'PPL servis B');
insert into public.service_memberships (service_id, user_id, role) values
  ('cccccccc-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000c001', 'owner'),
  ('cccccccc-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000c002', 'member'),
  ('cccccccc-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000c003', 'owner')
on conflict do nothing;
insert into public.branches (id, service_id, name, is_default) values
  ('cccccccc-0000-0000-0000-00000000b0a1', 'cccccccc-0000-0000-0000-0000000000a1', 'Praha', true),
  ('cccccccc-0000-0000-0000-00000000b0a2', 'cccccccc-0000-0000-0000-0000000000a1', 'Brno', false);
insert into public.ticket_shipments (id, service_id, cislo, from_branch_id, to_branch_id) values
  ('cccccccc-0000-0000-0000-00000000d001', 'cccccccc-0000-0000-0000-0000000000a1', 1, 'cccccccc-0000-0000-0000-00000000b0a1', 'cccccccc-0000-0000-0000-00000000b0a2'),
  ('cccccccc-0000-0000-0000-00000000d002', 'cccccccc-0000-0000-0000-0000000000a1', 2, 'cccccccc-0000-0000-0000-00000000b0a1', 'cccccccc-0000-0000-0000-00000000b0a2');
insert into public.service_entitlements (service_id, module, active) values
  ('cccccccc-0000-0000-0000-0000000000a1', 'access', true), ('cccccccc-0000-0000-0000-0000000000a1', 'branches', true),
  ('cccccccc-0000-0000-0000-0000000000b1', 'access', true);
set local session_replication_role = origin;

-- Výchozí hodnota příznaku svozu.
select testy.rovno((select ppl_svoz from public.branches where id = 'cccccccc-0000-0000-0000-00000000b0a2'), false, 'nová pobočka nemá svoz PPL');

-- Zásilky PPL zapisuje edge funkce (service_role) – tady jako postgres.
insert into public.ticket_shipment_ppl (service_id, shipment_id, parcels, produkt, reference, status, shipment_numbers, label_pdf)
values ('cccccccc-0000-0000-0000-0000000000a1', 'cccccccc-0000-0000-0000-00000000d001', 2, 'PRIV', 'JOBI-Z0001-TEST', 'created', array['40990000001'], 'JVBERi0=');
select testy.ma_selhat($$insert into public.ticket_shipment_ppl (service_id, shipment_id, parcels, produkt, reference, status)
  values ('cccccccc-0000-0000-0000-0000000000a1', 'cccccccc-0000-0000-0000-00000000d001', 1, 'PRIV', 'JOBI-Z0001-DRUHA', 'pending')$$,
  'ticket_shipment_ppl_jedna_ziva', 'druhá živá zásilka PPL ke stejné zásilce neprojde');
select testy.ma_selhat($$insert into public.ticket_shipment_ppl (service_id, shipment_id, parcels, produkt, reference, status)
  values ('cccccccc-0000-0000-0000-0000000000a1', 'cccccccc-0000-0000-0000-00000000d002', 21, 'PRIV', 'X', 'pending')$$,
  'check', 'víc než 20 balíků neprojde');
select testy.ma_selhat($$insert into public.ticket_shipment_ppl (service_id, shipment_id, parcels, produkt, reference, status)
  values ('cccccccc-0000-0000-0000-0000000000a1', 'cccccccc-0000-0000-0000-00000000d002', 1, 'PRIV', 'X', 'objednano')$$,
  'check', 'neznámý stav neprojde');
-- Odmítnutá (error) a zrušená zásilka novou nebrání.
insert into public.ticket_shipment_ppl (service_id, shipment_id, parcels, produkt, reference, status)
values ('cccccccc-0000-0000-0000-0000000000a1', 'cccccccc-0000-0000-0000-00000000d002', 1, 'PRIV', 'JOBI-Z0002-A', 'error'),
       ('cccccccc-0000-0000-0000-0000000000a1', 'cccccccc-0000-0000-0000-00000000d002', 1, 'PRIV', 'JOBI-Z0002-B', 'cancelled'),
       ('cccccccc-0000-0000-0000-0000000000a1', 'cccccccc-0000-0000-0000-00000000d002', 1, 'PRIV', 'JOBI-Z0002-C', 'pending');

set local role authenticated;

-- ── Čtení ──
select testy.jako('00000000-0000-0000-0000-00000000c002');
select testy.rovno((select count(*)::int from public.ticket_shipment_ppl), 4, 'člen servisu vidí zásilky PPL svého servisu');
select testy.jako('00000000-0000-0000-0000-00000000c003');
select testy.rovno((select count(*)::int from public.ticket_shipment_ppl), 0, 'cizí servis zásilky PPL nevidí');
select testy.rovno((select count(*)::int from public.preprava_ppl where service_id = 'cccccccc-0000-0000-0000-0000000000a1'), 0, 'cizí servis nastavení PPL nevidí');

-- ── Zápis klientem ──
select testy.jako('00000000-0000-0000-0000-00000000c001');
select testy.ma_selhat($$insert into public.ticket_shipment_ppl (service_id, shipment_id, parcels, produkt, reference, status)
  values ('cccccccc-0000-0000-0000-0000000000a1', 'cccccccc-0000-0000-0000-00000000d002', 1, 'PRIV', 'HACK', 'pending')$$,
  'permission denied', 'vlastník servisu zásilku PPL přímo nezapíše');
select testy.ma_selhat($$update public.ticket_shipment_ppl set status = 'delivered' where service_id = 'cccccccc-0000-0000-0000-0000000000a1'$$,
  'permission denied', 'vlastník servisu stav zásilky PPL nezmění');
select testy.ma_selhat($$delete from public.ticket_shipment_ppl where service_id = 'cccccccc-0000-0000-0000-0000000000a1'$$,
  'permission denied', 'vlastník servisu zásilku PPL nesmaže');
select testy.ma_selhat($$insert into public.preprava_ppl (service_id, zapnuto, client_id) values ('cccccccc-0000-0000-0000-0000000000a1', true, 'X')$$,
  'permission denied', 'vlastník servisu nastavení PPL přímo nezapíše');
select testy.ma_selhat($$select public.preprava_ppl_nastav('cccccccc-0000-0000-0000-0000000000a1', true, 'X', 'PRIV', 'hack')$$,
  'jen majitel aplikace', 'vlastník servisu si PPL nezapne ani nevloží secret');
select testy.ma_selhat($$select public.preprava_ppl_secret('cccccccc-0000-0000-0000-0000000000a1')$$,
  'permission denied', 'přihlášený secret PPL nepřečte');
select testy.ma_selhat($$select public.preprava_ppl_cron_secret()$$,
  'permission denied', 'přihlášený tajemství cronu nepřečte');
select testy.ma_selhat($$select public.preprava_ppl_tick()$$,
  'permission denied', 'přihlášený tik nespustí');

-- Koncept s živou zásilkou PPL nejde smazat.
select testy.ma_selhat($$delete from public.ticket_shipments where id = 'cccccccc-0000-0000-0000-00000000d001'$$,
  'přepravu PPL', 'koncept se založenou přepravou PPL nejde smazat');

-- Příznak svozu u pobočky mění správce servisu, cizí ne.
update public.branches set ppl_svoz = true where id = 'cccccccc-0000-0000-0000-00000000b0a2';
select testy.rovno((select ppl_svoz from public.branches where id = 'cccccccc-0000-0000-0000-00000000b0a2'), true, 'vlastník označí pobočku se svozem PPL');
select testy.jako('00000000-0000-0000-0000-00000000c003');
update public.branches set ppl_svoz = false where id = 'cccccccc-0000-0000-0000-00000000b0a2';
reset role;
select testy.rovno((select ppl_svoz from public.branches where id = 'cccccccc-0000-0000-0000-00000000b0a2'), true, 'cizí servis příznak svozu nezmění');
set local role authenticated;

-- ── Majitel aplikace ──
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select public.preprava_ppl_nastav('cccccccc-0000-0000-0000-0000000000a1', true, ' I0000001 ', 'priv', 'TAJNY-SECRET');
select testy.rovno((select client_id from public.preprava_ppl where service_id = 'cccccccc-0000-0000-0000-0000000000a1'), 'I0000001', 'client_id oříznutý');
select testy.rovno((select produkt from public.preprava_ppl where service_id = 'cccccccc-0000-0000-0000-0000000000a1'), 'PRIV', 'produkt velkými písmeny');
select testy.rovno((select ma_klic from public.preprava_ppl where service_id = 'cccccccc-0000-0000-0000-0000000000a1'), true, 'secret uložený, v tabulce jen příznak');
select testy.rovno((select position('TAJNY' in row_to_json(p)::text) from public.preprava_ppl p where service_id = 'cccccccc-0000-0000-0000-0000000000a1'), 0, 'v tabulce není hodnota secretu');
-- Bez nového secretu zůstává starý.
select public.preprava_ppl_nastav('cccccccc-0000-0000-0000-0000000000a1', false, 'I0000001', 'BUSS', null);
select testy.rovno((select ma_klic from public.preprava_ppl where service_id = 'cccccccc-0000-0000-0000-0000000000a1'), true, 'prázdný secret nechá uložený');
select testy.ma_selhat($$select public.preprava_ppl_nastav('cccccccc-0000-0000-0000-0000000000a1', true, 'I0000001', 'P R I V!', null)$$,
  'Neplatný typ produktu', 'neplatný produkt neprojde');
select testy.ma_selhat($$select public.preprava_ppl_nastav('cccccccc-0000-0000-0000-0000000000ff', true, 'X', 'PRIV', null)$$,
  'Servis neexistuje', 'neexistující servis');
select testy.rovno((select count(*)::int from public.preprava_ppl), 1, 'majitel aplikace vidí nastavení všech servisů');

-- Člen servisu vidí, že je PPL nastavené (tlačítko v Zásilkách).
select testy.jako('00000000-0000-0000-0000-00000000c002');
select testy.rovno((select zapnuto from public.preprava_ppl where service_id = 'cccccccc-0000-0000-0000-0000000000a1'), false, 'člen vidí stav nastavení svého servisu');

reset role;
select testy.rovno((select public.preprava_ppl_secret('cccccccc-0000-0000-0000-0000000000a1')), 'TAJNY-SECRET', 'backend (service_role) secret přečte');
select testy.rovno((select has_function_privilege('anon', 'public.preprava_ppl_nastav(uuid, boolean, text, text, text)', 'execute')), false, 'anon nastavení nespustí');
select testy.rovno((select has_table_privilege('anon', 'public.ticket_shipment_ppl', 'select')), false, 'anon zásilky PPL nečte');
select testy.rovno((select has_table_privilege('anon', 'public.preprava_ppl', 'select')), false, 'anon nastavení PPL nečte');
select testy.rovno((select count(*)::int from pg_trigger where tgname = 'trg_brana_zapisu' and tgrelid in ('public.preprava_ppl'::regclass, 'public.ticket_shipment_ppl'::regclass)), 2, 'obě tabulky mají zápisovou bránu');

-- Zrušená zásilka smazání konceptu nebrání (zrušené řádky jdou se zásilkou pryč).
update public.ticket_shipment_ppl set status = 'cancelled' where shipment_id = 'cccccccc-0000-0000-0000-00000000d001';
delete from public.ticket_shipments where id = 'cccccccc-0000-0000-0000-00000000d001';
select testy.rovno((select count(*)::int from public.ticket_shipment_ppl where shipment_id = 'cccccccc-0000-0000-0000-00000000d001'), 0, 'po smazání konceptu nezůstanou zrušené řádky PPL');
rollback;
\o
\echo 'zasilky_ppl: vše prošlo'
