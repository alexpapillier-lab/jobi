-- Testy typu zařízení a vlastních polí (migrace 20261215100000_pole_zarizeni.sql).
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
  ('00000000-0000-0000-0000-0000000000f1', 'pole-vlastnik@example.com')
on conflict do nothing;

set client_min_messages = notice;

create or replace function testy.pole_servis() returns void language plpgsql as $$
begin
  insert into public.services (id, name) values ('f1000000-0000-0000-0000-000000000001', 'Cyklo servis');
  insert into public.service_memberships (service_id, user_id, role) values
    ('f1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f1', 'owner');
  insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
    ('f1000000-0000-0000-0000-000000000001', 'access', null, null, 'rucne');
  insert into public.service_statuses (service_id, key, label, is_final, order_index) values
    ('f1000000-0000-0000-0000-000000000001', 'received', 'Přijato', false, 0)
  on conflict do nothing;
  insert into public.service_settings (service_id, config) values ('f1000000-0000-0000-0000-000000000001', $j${
    "typyZarizeni": [
      {"id": "elektrokolo", "nazev": "Elektrokolo", "pole": [
        {"id": "typ_kola", "nazev": "Typ kola", "typ": "vyber", "moznosti": ["Horské", "Městské"], "viditelnost": {"portal": true, "zakazkovyList": true, "protokol": true}},
        {"id": "sn_baterie", "nazev": "SN baterie", "typ": "text", "povinne": true, "viditelnost": {"portal": false, "zakazkovyList": true, "protokol": true}},
        {"id": "najeto", "nazev": "Najeto", "typ": "cislo", "jednotka": "km", "viditelnost": {"portal": false, "zakazkovyList": true, "protokol": true}},
        {"id": "kod_zamku", "nazev": "Kód zámku", "typ": "text", "citlive": true, "viditelnost": {"portal": false, "zakazkovyList": false, "protokol": false}},
        {"id": "stare", "nazev": "Staré pole", "typ": "text", "archivovano": true, "viditelnost": {"portal": false, "zakazkovyList": true, "protokol": true}},
        {"id": "elektricka", "nazev": "Elektrická", "typ": "ano_ne", "viditelnost": {"portal": false, "zakazkovyList": true, "protokol": true}},
        {"id": "sn_motoru", "nazev": "SN motoru", "typ": "text", "povinne": true, "kdyz": {"pole": "elektricka", "je": "ano"}, "viditelnost": {"portal": false, "zakazkovyList": true, "protokol": true}}
      ]},
      {"id": "stary_typ", "nazev": "Starý typ", "archivovano": true, "pole": []}
    ]
  }$j$::jsonb)
  on conflict (service_id) do update set config = excluded.config;
end $$;

create or replace function testy.pole_prihlasit() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000f1', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
end $$;

-- ════════════════════════════════════════════════════════════════════════
-- 1. Založení zakázky s typem a poli
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.pole_servis();
select testy.pole_prihlasit();
set local role authenticated;

select testy.projde($$insert into public.tickets (service_id, title, status, customer_name)
  values ('f1000000-0000-0000-0000-000000000001', 'Bez typu', 'received', 'Jan')$$,
  '1 zakázka bez typu projde jako dosud');
select testy.ma_selhat($$insert into public.tickets (service_id, title, status, customer_name, device_type)
  values ('f1000000-0000-0000-0000-000000000001', 'X', 'received', 'Jan', 'neexistuje')$$,
  'neexistuje', '1 neznámý typ neprojde');
select testy.ma_selhat($$insert into public.tickets (service_id, title, status, customer_name, device_type)
  values ('f1000000-0000-0000-0000-000000000001', 'X', 'received', 'Jan', 'stary_typ')$$,
  'archivovaný', '1 archivovaný typ nejde vybrat');
select testy.ma_selhat($$insert into public.tickets (service_id, title, status, customer_name, device_type)
  values ('f1000000-0000-0000-0000-000000000001', 'X', 'received', 'Jan', 'elektrokolo')$$,
  'SN baterie', '1 chybí povinné pole');
select testy.projde($$insert into public.tickets (id, service_id, title, status, customer_name, device_type, device_fields)
  values ('f1000000-0000-0000-0000-0000000000a1', 'f1000000-0000-0000-0000-000000000001', 'Elektrokolo', 'received', 'Jan', 'elektrokolo',
  '{"sn_baterie": {"v": null, "n": "SN baterie", "t": "text", "neznamo": true}}')$$,
  '1 povinné pole splní „zákazník neví“');
select testy.ma_selhat($$insert into public.tickets (service_id, title, status, customer_name, device_type, device_fields)
  values ('f1000000-0000-0000-0000-000000000001', 'X', 'received', 'Jan', 'elektrokolo',
  '{"sn_baterie": {"v": "B1", "n": "SN baterie", "t": "text"}, "elektricka": {"v": true, "n": "Elektrická", "t": "ano_ne"}}')$$,
  'SN motoru', '1 podmíněné povinné pole se hlídá, když platí podmínka');
select testy.projde($$insert into public.tickets (service_id, title, status, customer_name, device_type, device_fields)
  values ('f1000000-0000-0000-0000-000000000001', 'X', 'received', 'Jan', 'elektrokolo',
  '{"sn_baterie": {"v": "B1", "n": "SN baterie", "t": "text"}, "elektricka": {"v": false, "n": "Elektrická", "t": "ano_ne"}}')$$,
  '1 podmíněné povinné pole se nehlídá, když podmínka neplatí');
select testy.ma_selhat($$insert into public.tickets (service_id, title, status, customer_name, device_type, device_fields)
  values ('f1000000-0000-0000-0000-000000000001', 'X', 'received', 'Jan', 'elektrokolo',
  '{"sn_baterie": {"v": "B1", "n": "SN baterie", "t": "text"}, "najeto": {"v": "hodně", "n": "Najeto", "t": "cislo"}}')$$,
  'musí být číslo', '1 text do číselného pole neprojde');
select testy.ma_selhat($$insert into public.tickets (service_id, title, status, customer_name, device_type, device_fields)
  values ('f1000000-0000-0000-0000-000000000001', 'X', 'received', 'Jan', 'elektrokolo',
  '{"sn_baterie": {"v": "B1", "n": "SN baterie", "t": "text"}, "typ_kola": {"v": "Plážové", "n": "Typ kola", "t": "vyber"}}')$$,
  'z nabídky', '1 hodnota mimo nabídku neprojde');
select testy.ma_selhat($$insert into public.tickets (service_id, title, status, customer_name, device_type, device_fields)
  values ('f1000000-0000-0000-0000-000000000001', 'X', 'received', 'Jan', 'elektrokolo',
  '{"sn_baterie": {"v": "B1", "n": "SN baterie", "t": "text"}, "cizi": {"v": "x", "n": "Cizí", "t": "text"}}')$$,
  'neexistuje', '1 pole mimo definici typu neprojde');
select testy.ma_selhat($$insert into public.tickets (service_id, title, status, customer_name, device_type, device_fields)
  values ('f1000000-0000-0000-0000-000000000001', 'X', 'received', 'Jan', 'elektrokolo',
  '{"sn_baterie": {"v": "B1", "n": "SN baterie", "t": "text"}, "stare": {"v": "x", "n": "Staré pole", "t": "text"}}')$$,
  'archivované', '1 do archivovaného pole nejde zapsat');
select testy.ma_selhat($$insert into public.tickets (service_id, title, status, customer_name, device_type, device_fields)
  values ('f1000000-0000-0000-0000-000000000001', 'X', 'received', 'Jan', 'elektrokolo',
  '{"sn_baterie": {"v": "2026-01-01", "n": "SN baterie", "t": "datum"}}')$$,
  'jiný typ', '1 nesouhlasí typ s nastavením');
select testy.ma_selhat($$insert into public.tickets (service_id, title, status, customer_name, device_fields)
  values ('f1000000-0000-0000-0000-000000000001', 'X', 'received', 'Jan', '{"a": {"v": "x", "n": "A", "t": "text"}}')$$,
  'neexistuje', '1 pole bez typu zařízení neprojde');
select testy.ma_selhat($$insert into public.tickets (service_id, title, status, customer_name, device_fields)
  values ('f1000000-0000-0000-0000-000000000001', 'X', 'received', 'Jan', '[1]')$$,
  'tvar', '1 pole jako pole JSON neprojde');
select testy.ma_selhat($$insert into public.tickets (service_id, title, status, customer_name, device_type, device_fields)
  values ('f1000000-0000-0000-0000-000000000001', 'X', 'received', 'Jan', 'elektrokolo',
  jsonb_build_object('sn_baterie', jsonb_build_object('v', repeat('x', 501), 'n', 'SN baterie', 't', 'text')))$$,
  '500 znaků', '1 příliš dlouhá hodnota neprojde');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 2. Hledání bez citlivých polí, text plní jen databáze
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.pole_servis();
select testy.pole_prihlasit();
set local role authenticated;
insert into public.tickets (id, service_id, title, status, customer_name, device_type, device_fields)
values ('f1000000-0000-0000-0000-0000000000b1', 'f1000000-0000-0000-0000-000000000001', 'Kolo', 'received', 'Jan', 'elektrokolo',
  '{"sn_baterie": {"v": "BAT-77", "n": "SN baterie", "t": "text"}, "typ_kola": {"v": "Horské", "n": "Typ kola", "t": "vyber"},
    "kod_zamku": {"v": "4321", "n": "Kód zámku", "t": "text"}, "najeto": {"v": 1200, "n": "Najeto", "t": "cislo", "j": "km"}}');
select testy.rovno((select device_fields_hledani from public.tickets where id = 'f1000000-0000-0000-0000-0000000000b1'),
  '1200 Horské BAT-77', '2 hledání obsahuje necitlivé hodnoty');
select testy.rovno((select device_fields_hledani like '%4321%' from public.tickets where id = 'f1000000-0000-0000-0000-0000000000b1'),
  false, '2 kód zámku se do hledání nedostane');
update public.tickets set device_fields_hledani = 'podvrh', title = 'Kolo 2' where id = 'f1000000-0000-0000-0000-0000000000b1';
select testy.rovno((select device_fields_hledani from public.tickets where id = 'f1000000-0000-0000-0000-0000000000b1'),
  '1200 Horské BAT-77', '2 klient text pro hledání nepřepíše');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 3. Historie: změna nastavení nerozbije starou zakázku
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.pole_servis();
insert into public.tickets (id, service_id, title, status, customer_name, device_type, device_fields)
values ('f1000000-0000-0000-0000-0000000000c1', 'f1000000-0000-0000-0000-000000000001', 'Kolo', 'received', 'Jan', 'elektrokolo',
  '{"sn_baterie": {"v": "BAT-1", "n": "SN baterie", "t": "text"}, "typ_kola": {"v": "Horské", "n": "Typ kola", "t": "vyber"}}');
-- Majitel pole přejmenuje, změní nabídku, archivuje typ a odebere pole.
update public.service_settings set config = jsonb_set(config, '{typyZarizeni,0}', $j${"id": "elektrokolo", "nazev": "E-kolo", "archivovano": true, "pole": [
  {"id": "sn_baterie", "nazev": "Číslo baterie", "typ": "text", "viditelnost": {"portal": false, "zakazkovyList": true, "protokol": true}},
  {"id": "najeto", "nazev": "Najeto", "typ": "cislo", "jednotka": "km", "viditelnost": {"portal": false, "zakazkovyList": true, "protokol": true}}
]}$j$::jsonb) where service_id = 'f1000000-0000-0000-0000-000000000001';
select testy.pole_prihlasit();
set local role authenticated;
select testy.projde($$update public.tickets set title = 'Kolo upraveno', status = 'received' where id = 'f1000000-0000-0000-0000-0000000000c1'$$,
  '3 úprava jiných údajů staré zakázky projde');
select testy.projde($$update public.tickets set device_fields = device_fields || '{"najeto": {"v": 50, "n": "Najeto", "t": "cislo", "j": "km"}}'
  where id = 'f1000000-0000-0000-0000-0000000000c1'$$,
  '3 doplnění pole u archivovaného typu projde, odebrané pole zůstane');
select testy.rovno((select device_fields -> 'typ_kola' ->> 'n' from public.tickets where id = 'f1000000-0000-0000-0000-0000000000c1'),
  'Typ kola', '3 hodnota odebraného pole zůstává se svým názvem');
select testy.ma_selhat($$update public.tickets set device_fields = jsonb_set(device_fields, '{typ_kola,v}', '"Městské"')
  where id = 'f1000000-0000-0000-0000-0000000000c1'$$,
  'neexistuje', '3 změna hodnoty odebraného pole neprojde');
rollback;
