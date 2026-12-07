-- Testy připomínek pravidelného servisu (migrace 20261217100000_pripominky_servisu.sql).
--
-- Běží proti LOKÁLNÍ databázi se stuby Supabase a všemi migracemi, NIKDY
-- proti produkci (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1).
-- Každý scénář je vlastní transakce s ROLLBACK.

\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create schema if not exists testy;
grant usage on schema testy to authenticated, anon;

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
  raise exception 'FAIL %: mělo selhat, prošlo (%).', p_popis, p_sql;
end $$;

create or replace function testy.projde(p_sql text, p_popis text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise notice 'ok  %', p_popis;
exception when others then
  raise exception 'FAIL %: %', p_popis, sqlerrm;
end $$;

create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text)
returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then
    raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je;
  end if;
  raise notice 'ok  %', p_popis;
end $$;

grant execute on all functions in schema testy to authenticated, anon;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e5', 'pripominka-vlastnik@example.com'),
  ('00000000-0000-0000-0000-0000000000e6', 'pripominka-cizi@example.com')
on conflict do nothing;

set client_min_messages = notice;

create or replace function testy.pripominka_servis(p_zapnuto boolean) returns void language plpgsql as $$
begin
  insert into public.services (id, name) values ('e5000000-0000-0000-0000-000000000001', 'Servis E5');
  insert into public.service_memberships (service_id, user_id, role) values
    ('e5000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e5', 'owner');
  insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
    ('e5000000-0000-0000-0000-000000000001', 'access', null, null, 'rucne');
  insert into public.service_statuses (service_id, key, label, is_final, order_index) values
    ('e5000000-0000-0000-0000-000000000001', 'received', 'Přijato', false, 0)
  on conflict do nothing;
  insert into public.service_settings (service_id, config) values
    ('e5000000-0000-0000-0000-000000000001', jsonb_build_object('pripominkyServisu', jsonb_build_object('zapnuto', p_zapnuto)))
  on conflict (service_id) do update set config = excluded.config;
  insert into public.tickets (id, service_id, code, title, status, device_label, device_serial, customer_name) values
    ('e5000000-0000-0000-0000-0000000000a1', 'e5000000-0000-0000-0000-000000000001', 'E5A', 'Kolo', 'received', 'Kolo', 'WTU 123', 'Jan'),
    ('e5000000-0000-0000-0000-0000000000a2', 'e5000000-0000-0000-0000-000000000001', 'E5B', 'Kolo', 'received', 'Kolo', 'wtu123', 'Jan'),
    ('e5000000-0000-0000-0000-0000000000a3', 'e5000000-0000-0000-0000-000000000001', 'E5C', 'Pila', 'received', 'Pila', null, 'Eva');
  insert into public.tickets (id, service_id, code, title, status, device_label, customer_name, ukazka) values
    ('e5000000-0000-0000-0000-0000000000a4', 'e5000000-0000-0000-0000-000000000001', 'E5D', 'Ukázka', 'received', 'Ukázka', 'Ukázka – X', true);
end $$;

create or replace function testy.pripominka_jako(p_uzivatel uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_uzivatel::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
end $$;
grant execute on all functions in schema testy to authenticated, anon;

-- ════════════════════════════════════════════════════════════════════════
-- 1. Výchozí vypnuto, oprávnění, ukázka
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.pripominka_servis(false);
set local role authenticated;
select testy.pripominka_jako('00000000-0000-0000-0000-0000000000e5');
select testy.ma_selhat($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a1', current_date + 365, 'sms', 'Servis')$$,
  'vypnuté', '1 vypnuté připomínky nic nenaplánují');
rollback;

begin;
select testy.pripominka_servis(true);
set local role authenticated;
select testy.pripominka_jako('00000000-0000-0000-0000-0000000000e6');
select testy.ma_selhat($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a1', current_date + 365, 'sms', 'Servis')$$,
  'oprávnění', '1 cizí uživatel nenaplánuje');
select testy.rovno((select count(*) from public.pripominky_servisu), 0::bigint, '1 cizí uživatel nic nevidí');
select testy.ma_selhat($$insert into public.pripominky_servisu (service_id, ticket_id, klic, datum, kanal, text)
  values ('e5000000-0000-0000-0000-000000000001', 'e5000000-0000-0000-0000-0000000000a1', 'x', current_date + 1, 'sms', 'x')$$,
  'permission denied', '1 přímý zápis do tabulky neprojde');
select testy.pripominka_jako('00000000-0000-0000-0000-0000000000e5');
select testy.ma_selhat($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a4', current_date + 365, 'sms', 'Servis')$$,
  'Ukázkové', '1 ukázka připomínku nedostane');
select testy.ma_selhat($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a1', current_date, 'sms', 'Servis')$$,
  'v budoucnu', '1 datum musí být v budoucnu');
select testy.ma_selhat($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a1', current_date + 30, 'posta', 'Servis')$$,
  'Kanál', '1 neznámý kanál neprojde');
select testy.ma_selhat($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a1', current_date + 30, 'sms', '   ')$$,
  '640', '1 prázdný text neprojde');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 2. Bez duplicit při opakované opravě, změna a zrušení
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.pripominka_servis(true);
set local role authenticated;
select testy.pripominka_jako('00000000-0000-0000-0000-0000000000e5');
select testy.projde($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a1', current_date + 365, 'sms', 'Servis kola')$$, '2 první připomínka');
select testy.projde($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a2', current_date + 200, 'email', 'Znovu')$$, '2 další oprava téhož kola');
select testy.rovno((select count(*) from public.pripominky_servisu where stav = 'planovano'), 1::bigint, '2 stejné SN (jiný zápis) = jedna připomínka');
select testy.rovno((select ticket_id::text from public.pripominky_servisu where stav = 'planovano'), 'e5000000-0000-0000-0000-0000000000a2', '2 připomínka se přesunula na novou zakázku');
select testy.rovno((select kanal from public.pripominky_servisu where stav = 'planovano'), 'email', '2 změna kanálu');
select testy.projde($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a3', current_date + 100, 'sms', 'Pila')$$, '2 jiné zařízení');
select testy.rovno((select count(*) from public.pripominky_servisu where stav = 'planovano'), 2::bigint, '2 jiné zařízení má vlastní připomínku');
select testy.projde($$select public.pripominka_zrusit((select id from public.pripominky_servisu where ticket_id = 'e5000000-0000-0000-0000-0000000000a3'))$$, '2 zrušení');
select testy.ma_selhat($$select public.pripominka_zrusit((select id from public.pripominky_servisu where ticket_id = 'e5000000-0000-0000-0000-0000000000a3'))$$,
  'nejde zrušit', '2 zrušenou nejde zrušit znovu');
select testy.projde($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a3', current_date + 100, 'sms', 'Pila znovu')$$, '2 po zrušení jde naplánovat znovu');
select testy.rovno((select count(*) from public.pripominky_servisu where ticket_id = 'e5000000-0000-0000-0000-0000000000a3'), 2::bigint, '2 historie zrušené zůstává');
rollback;
