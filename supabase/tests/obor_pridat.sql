-- Testy přidání oboru (migrace 20261216100000_obor_pridat.sql).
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
  ('00000000-0000-0000-0000-0000000000f3', 'obor-vlastnik@example.com')
on conflict do nothing;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f4', 'obor-technik@example.com'),
  ('00000000-0000-0000-0000-0000000000f5', 'obor-cizi@example.com')
on conflict do nothing;

set client_min_messages = notice;

create or replace function testy.obor_servis() returns void language plpgsql as $$
begin
  insert into public.services (id, name) values ('f3000000-0000-0000-0000-000000000001', 'Servis E3');
  insert into public.service_memberships (service_id, user_id, role) values
    ('f3000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f3', 'owner'),
    ('f3000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f4', 'member');
  insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
    ('f3000000-0000-0000-0000-000000000001', 'access', null, null, 'rucne');
  insert into public.service_statuses (service_id, key, label, is_final, order_index) values
    ('f3000000-0000-0000-0000-000000000001', 'received', 'Moje přijato', false, 0),
    ('f3000000-0000-0000-0000-000000000001', 'completed', 'Vydáno', true, 1)
  on conflict do nothing;
  insert into public.service_settings (service_id, config) values
    ('f3000000-0000-0000-0000-000000000001', '{"companyData": {"name": "Servis E3"}, "typyUkonu": ["Můj úkon"]}')
  on conflict (service_id) do update set config = excluded.config;
end $$;

create or replace function testy.obor_jako(p_uzivatel uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_uzivatel::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
end $$;
grant execute on all functions in schema testy to authenticated, anon;

-- ════════════════════════════════════════════════════════════════════════
-- 1. Oprávnění
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.obor_servis();
set local role authenticated;
select testy.obor_jako('00000000-0000-0000-0000-0000000000f4');
select testy.ma_selhat($$select * from public.nastaveni_otisk('f3000000-0000-0000-0000-000000000001')$$, 'vlastník nebo správce', '1 technik náhled nedostane');
select testy.ma_selhat($$select public.obor_pridat('f3000000-0000-0000-0000-000000000001', 'x', '[]', '{}')$$, 'vlastník nebo správce', '1 technik obor nepřidá');
select testy.obor_jako('00000000-0000-0000-0000-0000000000f5');
select testy.ma_selhat($$select public.obor_pridat('f3000000-0000-0000-0000-000000000001', 'x', '[]', '{}')$$, 'vlastník nebo správce', '1 cizí uživatel obor nepřidá');
reset role;
select set_config('request.jwt.claim.role', 'service_role', true);
update public.service_memberships set pozastaveno = true
 where service_id = 'f3000000-0000-0000-0000-000000000001' and user_id = '00000000-0000-0000-0000-0000000000f3';
set local role authenticated;
select testy.obor_jako('00000000-0000-0000-0000-0000000000f3');
select testy.ma_selhat($$select * from public.nastaveni_otisk('f3000000-0000-0000-0000-000000000001')$$, 'pozastavené', '1 pozastavený vlastník náhled nedostane');
select testy.ma_selhat($$select public.obor_pridat('f3000000-0000-0000-0000-000000000001', 'x', '[]', '{}')$$, 'pozastavené', '1 pozastavený vlastník obor nepřidá');
reset role;
select set_config('request.jwt.claim.role', 'service_role', true);
update public.service_memberships set pozastaveno = false
 where service_id = 'f3000000-0000-0000-0000-000000000001' and user_id = '00000000-0000-0000-0000-0000000000f3';
update public.services set active = false where id = 'f3000000-0000-0000-0000-000000000001';
set local role authenticated;
select testy.obor_jako('00000000-0000-0000-0000-0000000000f3');
select testy.ma_selhat($$select * from public.nastaveni_otisk('f3000000-0000-0000-0000-000000000001')$$, 'vypnutý', '1 vlastník vypnutého servisu náhled nedostane');
select testy.ma_selhat($$select public.obor_pridat('f3000000-0000-0000-0000-000000000001', 'x', '[]', '{}')$$, 'vypnutý', '1 vlastník vypnutého servisu obor nepřidá');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 2. Jen přidává, otisk chrání před přepsáním
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.obor_servis();
set local role authenticated;
select testy.obor_jako('00000000-0000-0000-0000-0000000000f3');
select testy.rovno((select cardinality(klice_stavu) from public.nastaveni_otisk('f3000000-0000-0000-0000-000000000001')), 2, '2 náhled vrací stavy');
select testy.ma_selhat($$select public.obor_pridat('f3000000-0000-0000-0000-000000000001', 'stary', '[]', '{"typyUkonu": ["A"]}')$$,
  'mezitím změnilo', '2 zastaralý otisk neprojde');
select testy.ma_selhat($$select public.obor_pridat('f3000000-0000-0000-0000-000000000001',
  (select otisk from public.nastaveni_otisk('f3000000-0000-0000-0000-000000000001')), '[]', '{"companyData": {"name": "X"}}')$$,
  'nesmí měnit', '2 šablona nesmí měnit firemní údaje');
select testy.ma_selhat($$select public.obor_pridat('f3000000-0000-0000-0000-000000000001',
  (select otisk from public.nastaveni_otisk('f3000000-0000-0000-0000-000000000001')), '[{"key": "Špatně!", "label": "X"}]', '{}')$$,
  'Neplatný stav', '2 neplatný klíč stavu neprojde');
select testy.projde($$select public.obor_pridat('f3000000-0000-0000-0000-000000000001',
  (select otisk from public.nastaveni_otisk('f3000000-0000-0000-0000-000000000001')),
  '[{"key": "received", "label": "Přijato", "bg": "#000", "fg": "#fff", "isFinal": false}, {"key": "waiting_part", "label": "Čeká na díl", "bg": "#f97316", "fg": "#fff", "isFinal": false}]',
  '{"typyUkonu": ["Můj úkon", "Seřízení brzd"], "obory": [{"obor": "kola", "verze": 1}]}')$$, '2 platný náhled projde');
select testy.rovno((select label from public.service_statuses where service_id = 'f3000000-0000-0000-0000-000000000001' and key = 'received'),
  'Moje přijato', '2 existující stav se nepřejmenuje');
select testy.rovno((select order_index from public.service_statuses where service_id = 'f3000000-0000-0000-0000-000000000001' and key = 'waiting_part'),
  2, '2 nový stav jde na konec');
select testy.rovno((select config #>> '{companyData,name}' from public.service_settings where service_id = 'f3000000-0000-0000-0000-000000000001'),
  'Servis E3', '2 ostatní nastavení zůstane');
select testy.rovno((select jsonb_array_length(config -> 'typyUkonu') from public.service_settings where service_id = 'f3000000-0000-0000-0000-000000000001'),
  2, '2 typy úkonů doplněné');
rollback;
