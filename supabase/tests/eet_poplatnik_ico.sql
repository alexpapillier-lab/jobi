-- EET: jeden poplatník (IČO) = jedno nastavení
-- (migrace 20270211100000_eet_poplatnik_podle_ico.sql).
--
-- Běží proti LOKÁLNÍ databázi se všemi migracemi, NIKDY proti produkci
-- (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1). Vše v transakci
-- s rollbackem. Nic se neodesílá. Firmy a IČO jsou smyšlené.
--
--   I1 poplatník podle IČO: pobočka se shodným IČO eviduje pod firmou / hlavní firmou,
--   I2 sloučení dřív uložených nastavení: nic se nemaže, vítěz podle certifikátu,
--   I3 po sloučení: prodej bez zakázky i zakázka s firmou jdou pod jedno
--      nastavení a jednu řadu čísel, provozovna podle pobočky pokladny,
--   I4 pobočce se shodným IČO nejde založit vlastní nastavení,
--   I5 pobočka s IČO, které nikdo jiný nemá, zůstává samostatným poplatníkem,
--   I6 opakované spuštění sloučení nic nezmění; servis bez poboček s IČO beze změny,
--   I8 shoda IČO vzniklá později (nová firma, změna IČO) se sloučí hned a řada pokračuje,
--   I9 odložené nastavení nejde znovu zapnout ani mu nahrát certifikát,
--   I7 EIČ se doplní z certifikátu (migrace 20270212100000_eet_eic_z_certifikatu.sql).

\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create schema if not exists testy;
grant usage on schema testy to authenticated, anon;

create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text)
returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then
    raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_je, p_ma;
  end if;
  raise notice 'ok  %', p_popis;
end $$;

create or replace function testy.prihlas(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal1')::text, true),
         set_config('request.jwt.claim.sub', p_uid::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true);
$$;

create or replace function testy.chyba(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;
grant execute on all functions in schema testy to authenticated;

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000eec01', 'eeti-vlastnik@example.com') on conflict do nothing;

set client_min_messages = notice;

begin;

-- ── Data: stav před opravou ──────────────────────────────────────────────
-- Hlavní firma IČO 11111111, firma F IČO 22222222. Pobočky: B1 (IČO hlavní
-- firmy, zapsané s mezerami), B2 (IČO firmy F), B3 (vlastní IČO 33333333),
-- B4 (bez IČO). Uložená nastavení jako před opravou:
--   hlavní firma: vypnuto, bez certifikátu, jednotka 10
--   pobočka B1:   jobi, certifikát, 5 odeslaných čísel, jednotka 11 („celý poplatník“)
--   firma F:      jobi, certifikát Playground (starší), jednotka 20 pro B4
--   pobočka B2:   jobi, certifikát v ostrém prostředí (novější), jednotka 21
--   pobočka B3:   jobi, jednotka 31
set local session_replication_role = replica;
insert into public.services (id, name, active) values ('ec000000-0000-4000-8000-00000000000a', 'EET poplatník podle IČO', true);
insert into public.service_settings (service_id, config) values ('ec000000-0000-4000-8000-00000000000a', '{"companyData": {"name": "Hlavní opravna s.r.o.", "ico": "11111111"}}'::jsonb)
  on conflict (service_id) do update set config = excluded.config;
insert into public.service_entitlements (service_id, module, zdroj) values
  ('ec000000-0000-4000-8000-00000000000a', 'access', 'rucne'), ('ec000000-0000-4000-8000-00000000000a', 'vice_ico', 'rucne'), ('ec000000-0000-4000-8000-00000000000a', 'branches', 'rucne'), ('ec000000-0000-4000-8000-00000000000a', 'invoices', 'rucne');
insert into public.service_memberships (service_id, user_id, role, capabilities) values ('ec000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000eec01', 'owner', '{}'::jsonb);
insert into public.firmy (id, service_id, nazev, kod, ico) values ('ec000000-0000-4000-8000-0000000000f1', 'ec000000-0000-4000-8000-00000000000a', 'Jablečná opravna s.r.o.', 'JA', '22222222');
insert into public.branches (id, service_id, name, ico) values
  ('ec000000-0000-4000-8000-0000000000b1', 'ec000000-0000-4000-8000-00000000000a', 'Praha', '111 11 111'), ('ec000000-0000-4000-8000-0000000000b2', 'ec000000-0000-4000-8000-00000000000a', 'Brno', '22222222'), ('ec000000-0000-4000-8000-0000000000b3', 'ec000000-0000-4000-8000-00000000000a', 'Plzeň', '33333333'), ('ec000000-0000-4000-8000-0000000000b4', 'ec000000-0000-4000-8000-00000000000a', 'Ostrava', null);
insert into public.pokladny (id, service_id, branch_id, nazev) values
  ('ec000000-0000-4000-8000-0000000000c1', 'ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000b1', 'Praha'), ('ec000000-0000-4000-8000-0000000000c2', 'ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000b2', 'Brno'), ('ec000000-0000-4000-8000-0000000000c3', 'ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000b3', 'Plzeň'), ('ec000000-0000-4000-8000-0000000000c4', 'ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000b4', 'Ostrava');
insert into public.eet_nastaveni (id, service_id, firma_id, branch_id, rezim, prostredi, eic, aktivni_od, cert_otisk, cert_nahran_at, porad_rok, porad_posledni, created_at) values
  ('ec000000-0000-4000-8000-0000000000a0',  'ec000000-0000-4000-8000-00000000000a', null, null,   'vypnuto', 'playground', 'CZ11111111', null, null, null, null, 0, now() - interval '5 days'),
  ('ec000000-0000-4000-8000-0000000000a1', 'ec000000-0000-4000-8000-00000000000a', null, 'ec000000-0000-4000-8000-0000000000b1', 'jobi', 'playground', 'CZ11111111', now() - interval '1 day', 'otisk-b1', now() - interval '2 days', extract(year from now())::int, 5, now() - interval '4 days'),
  ('ec000000-0000-4000-8000-0000000000a2',  'ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000f1', null,  'jobi', 'playground', 'CZ22222222', now() - interval '1 day', 'otisk-f', now() - interval '3 days', null, 0, now() - interval '3 days'),
  ('ec000000-0000-4000-8000-0000000000a3', 'ec000000-0000-4000-8000-00000000000a', null, 'ec000000-0000-4000-8000-0000000000b2', 'jobi', 'produkce',   'CZ22222222', now() - interval '1 day', 'otisk-b2', now() - interval '1 day', null, 0, now() - interval '2 days'),
  ('ec000000-0000-4000-8000-0000000000a4', 'ec000000-0000-4000-8000-00000000000a', null, 'ec000000-0000-4000-8000-0000000000b3', 'jobi', 'playground', 'CZ33333333', now() - interval '1 day', null, null, null, 0, now() - interval '1 day');
insert into public.eet_jednotky (service_id, nastaveni_id, branch_id, id_jednotky) values
  ('ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000a0', null, '10'), ('ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000a1', null, '11'), ('ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000a2', 'ec000000-0000-4000-8000-0000000000b4', '20'), ('ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000a3', null, '21'), ('ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000a4', null, '31');
insert into public.eet_certifikaty (nastaveni_id, service_id, sifra) values
  ('ec000000-0000-4000-8000-0000000000a1', 'ec000000-0000-4000-8000-00000000000a', '{"v":1}'), ('ec000000-0000-4000-8000-0000000000a2', 'ec000000-0000-4000-8000-00000000000a', '{"v":1}'), ('ec000000-0000-4000-8000-0000000000a3', 'ec000000-0000-4000-8000-00000000000a', '{"v":1}');
insert into public.tickets (id, service_id, code, branch_id, firma_id) values
  ('ec000000-0000-4000-8000-0000000000d1', 'ec000000-0000-4000-8000-00000000000a', 'I-Z1', 'ec000000-0000-4000-8000-0000000000b2', 'ec000000-0000-4000-8000-0000000000f1'),
  ('ec000000-0000-4000-8000-0000000000d2', 'ec000000-0000-4000-8000-00000000000a', 'I-Z2', 'ec000000-0000-4000-8000-0000000000b2', null),
  ('ec000000-0000-4000-8000-0000000000d3', 'ec000000-0000-4000-8000-00000000000a', 'I-Z3', 'ec000000-0000-4000-8000-0000000000b1', null);
insert into public.invoices (id, service_id, number, status, firma_id, branch_id) values ('ec000000-0000-4000-8000-0000000000e9', 'ec000000-0000-4000-8000-00000000000a', 'I-FAKTURA', 'draft', 'ec000000-0000-4000-8000-0000000000f1', 'ec000000-0000-4000-8000-0000000000b1');
set local session_replication_role = origin;

-- ── I1) Poplatník podle IČO ──────────────────────────────────────────────
select testy.rovno((select coalesce(firma_id::text, '-') || '|' || coalesce(branch_id::text, '-') from public.eet_subjekt(null, null, null, 'ec000000-0000-4000-8000-0000000000b1')), '-|-',
  'I1 pobočka s IČO hlavní firmy (i zapsaným s mezerami) eviduje pod hlavní firmou');
select testy.rovno((select coalesce(firma_id::text, '-') || '|' || coalesce(branch_id::text, '-') from public.eet_subjekt(null, null, null, 'ec000000-0000-4000-8000-0000000000b2')), 'ec000000-0000-4000-8000-0000000000f1|-',
  'I1 pobočka s IČO firmy eviduje pod tou firmou (prodej bez zakázky)');
select testy.rovno((select coalesce(firma_id::text, '-') || '|' || coalesce(branch_id::text, '-') from public.eet_subjekt(null, 'ec000000-0000-4000-8000-0000000000d2', null, 'ec000000-0000-4000-8000-0000000000b2')), 'ec000000-0000-4000-8000-0000000000f1|-',
  'I1 starší zakázka pobočky bez firmy → táž firma');
select testy.rovno((select coalesce(firma_id::text, '-') || '|' || coalesce(branch_id::text, '-') from public.eet_subjekt(null, 'ec000000-0000-4000-8000-0000000000d1', null, 'ec000000-0000-4000-8000-0000000000b2')), 'ec000000-0000-4000-8000-0000000000f1|-',
  'I1 zakázka s firmou → firma (beze změny)');
select testy.rovno((select coalesce(firma_id::text, '-') || '|' || coalesce(branch_id::text, '-') from public.eet_subjekt(null, null, null, 'ec000000-0000-4000-8000-0000000000b3')), '-|ec000000-0000-4000-8000-0000000000b3',
  'I5 pobočka s IČO, které nikdo jiný nemá, zůstává samostatným poplatníkem');
select testy.rovno((select coalesce(firma_id::text, '-') || '|' || coalesce(branch_id::text, '-') from public.eet_subjekt(null, null, null, 'ec000000-0000-4000-8000-0000000000b4')), '-|-',
  'I1 pobočka bez IČO → hlavní firma (beze změny)');

-- Okno platby ukazuje tutéž firmu, pod kterou se tržba zaeviduje (platba_firma). Pokladnu platby hlídá pokladny_podle_firem.sql.
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eec01');
select testy.rovno(public.platba_firma('ec000000-0000-4000-8000-0000000000c2', 'ec000000-0000-4000-8000-0000000000d1') - '{pokladna_id,pokladna_nazev,pokladna_sedi}'::text[], '{"nazev":"Jablečná opravna s.r.o.","kod":"JA","eet":true}'::jsonb, 'I1 okno platby: firma zakázky');
select testy.rovno(public.platba_firma('ec000000-0000-4000-8000-0000000000c2', 'ec000000-0000-4000-8000-0000000000d2') - '{pokladna_id,pokladna_nazev,pokladna_sedi}'::text[], '{"nazev":"Jablečná opravna s.r.o.","kod":"JA","eet":true}'::jsonb, 'I1 okno platby: starší zakázka pobočky bez firmy ukáže firmu pobočky, ne hlavní');
select testy.rovno(public.platba_firma('ec000000-0000-4000-8000-0000000000c1', 'ec000000-0000-4000-8000-0000000000d3') - '{pokladna_id,pokladna_nazev,pokladna_sedi}'::text[], '{"nazev":"Hlavní opravna s.r.o.","kod":null,"eet":false}'::jsonb, 'I1 okno platby: hlavní firma bez EET');
select testy.rovno(public.platba_firma('ec000000-0000-4000-8000-0000000000c1', 'ec000000-0000-4000-8000-0000000000d3', 'ec000000-0000-4000-8000-0000000000e9')->>'kod', 'JA', 'I1 okno platby: rozhoduje firma faktury');
select testy.prihlas('00000000-0000-0000-0000-00000000dead');
select testy.rovno(testy.chyba($$select public.platba_firma('ec000000-0000-4000-8000-0000000000c1', 'ec000000-0000-4000-8000-0000000000d3')$$), 'Pokladna nepatří vašemu servisu.', 'I1 okno platby: cizí uživatel firmu nezjistí');
reset role;
select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'service_role', true);

-- ── I2) Sloučení uložených nastavení ─────────────────────────────────────
select testy.rovno(public.eet_sloucit_poplatniky(), 2, 'I2 sloučila se dvě nastavení poboček');
select testy.rovno((select count(*)::int from public.eet_nastaveni where service_id = 'ec000000-0000-4000-8000-00000000000a'), 5, 'I2 žádný řádek nastavení se nesmazal');
select testy.rovno((select coalesce(firma_id::text, '-') || '|' || coalesce(branch_id::text, '-') || '|' || cert_otisk || '|' || porad_posledni from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a1'),
  '-|-|otisk-b1|5', 'I2 nastavení pobočky s certifikátem je teď nastavením hlavní firmy (id, certifikát i řada zůstaly)');
select testy.rovno((select coalesce(firma_id::text, '-') || '|' || coalesce(branch_id::text, '-') || '|' || rezim || '|' || (odlozeno_at is not null)::text from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a0'),
  '-|ec000000-0000-4000-8000-0000000000b1|vypnuto|true', 'I2 prázdné nastavení hlavní firmy je odložené, ne smazané');
select testy.rovno((select coalesce(firma_id::text, '-') || '|' || coalesce(branch_id::text, '-') || '|' || prostredi from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a3'),
  'ec000000-0000-4000-8000-0000000000f1|-|produkce', 'I2 oba certifikáty: platí nastavení v ostrém prostředí (uložené u pobočky)');
select testy.rovno((select coalesce(firma_id::text, '-') || '|' || coalesce(branch_id::text, '-') || '|' || rezim || '|' || coalesce(aktivni_od::text, '-') || '|' || coalesce(cert_otisk, '-') from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a2'),
  '-|ec000000-0000-4000-8000-0000000000b2|vypnuto|-|-', 'I2 starší nastavení firmy je odložené a vypnuté; certifikát bez tržeb se smaže (platné nastavení má vlastní)');
select testy.rovno((select count(*)::int from public.eet_certifikaty where nastaveni_id in ('ec000000-0000-4000-8000-0000000000a2', 'ec000000-0000-4000-8000-0000000000a3')) || '|' || (select count(*)::int from public.eet_certifikaty where nastaveni_id = 'ec000000-0000-4000-8000-0000000000a3'),
  '1|1', 'I2 šifrovaná kopie certifikátu zůstala jen u platného nastavení');
select testy.rovno((select (odlozeny_radek ->> 'cert_otisk') || '|' || (odlozeny_radek -> 'jednotky' -> 0 ->> 'id_jednotky') || '|' || (duvod like '%Certifikát odloženého nastavení byl smazán%')::text
    from public.eet_nastaveni_slouceni where odlozeny_id = 'ec000000-0000-4000-8000-0000000000a2'), 'otisk-f|20|true', 'I2 záznam drží, co odložený řádek měl a že se certifikát smazal');
select testy.rovno((select string_agg(coalesce(branch_id::text, 'null') || '=' || id_jednotky, ',' order by id_jednotky) from public.eet_jednotky where nastaveni_id = 'ec000000-0000-4000-8000-0000000000a1'),
  'ec000000-0000-4000-8000-0000000000b1=11', 'I2 provozovna pobočky zůstala u pobočky; výchozí číslo odloženého řádku se nepřenáší');
select testy.rovno((select string_agg(coalesce(branch_id::text, 'null') || '=' || id_jednotky, ',' order by id_jednotky) from public.eet_jednotky where nastaveni_id = 'ec000000-0000-4000-8000-0000000000a3'),
  'ec000000-0000-4000-8000-0000000000b4=20,ec000000-0000-4000-8000-0000000000b2=21', 'I2 provozovny firmy: Brno z pobočky, Ostrava z původního nastavení firmy');
select testy.rovno((select count(*)::int || '|' || count(odlozeny_radek)::int || '|' || bool_and(odlozeny_radek ? 'cert_otisk')::text from public.eet_nastaveni_slouceni where service_id = 'ec000000-0000-4000-8000-00000000000a'),
  '2|2|true', 'I2 každé sloučení má záznam s kopií odloženého řádku');
select testy.rovno((select count(*)::int from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a4' and branch_id = 'ec000000-0000-4000-8000-0000000000b3'), 1, 'I5 nastavení samostatné pobočky se nezměnilo');

-- ── I3) Po sloučení: jedno nastavení, jedna řada ─────────────────────────
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eec01');
-- Brno: prodej bez zakázky, zakázka s firmou, starší zakázka bez firmy.
select public.pokladna_zapis('ec000000-0000-4000-8000-0000000000c2', 'prijem', 100, 'cash', 'Prodej', null, 'ec000000-0000-4000-8000-000000000901');
select public.pokladna_zaplatit('ec000000-0000-4000-8000-0000000000c2', 'zakazka', 200, 'cash', 'ec000000-0000-4000-8000-0000000000d1', null, 0, null, 'ec000000-0000-4000-8000-000000000902');
select public.pokladna_zaplatit('ec000000-0000-4000-8000-0000000000c2', 'zakazka', 300, 'cash', 'ec000000-0000-4000-8000-0000000000d2', null, 0, null, 'ec000000-0000-4000-8000-000000000903');
-- Ostrava (pobočka bez IČO): ruční příjem pro firmu F.
select public.pokladna_zapis('ec000000-0000-4000-8000-0000000000c4', 'prijem', 400, 'cash', 'Prodej', null, 'ec000000-0000-4000-8000-000000000904', null, 'ec000000-0000-4000-8000-0000000000f1');
-- Praha: prodej bez zakázky a zakázka bez firmy.
select public.pokladna_zapis('ec000000-0000-4000-8000-0000000000c1', 'prijem', 500, 'cash', 'Prodej', null, 'ec000000-0000-4000-8000-000000000905');
select public.pokladna_zaplatit('ec000000-0000-4000-8000-0000000000c1', 'zakazka', 600, 'cash', 'ec000000-0000-4000-8000-0000000000d3', null, 0, null, 'ec000000-0000-4000-8000-000000000906');
-- Ostrava: hlavní firma tam číslo provozovny nemá.
select public.pokladna_zapis('ec000000-0000-4000-8000-0000000000c4', 'prijem', 700, 'cash', 'Prodej', null, 'ec000000-0000-4000-8000-000000000907');
reset role;
select testy.rovno((select count(distinct t.nastaveni_id)::int || '|' || min(t.nastaveni_id::text) || '|' || count(*)::int || '|' || count(distinct t.porad_cis)::int
    from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic in ('ec000000-0000-4000-8000-000000000901', 'ec000000-0000-4000-8000-000000000902', 'ec000000-0000-4000-8000-000000000903', 'ec000000-0000-4000-8000-000000000904')),
  '1|ec000000-0000-4000-8000-0000000000a3|4|4', 'I3 firma: prodej bez zakázky, zakázka s firmou i bez ní → jedno nastavení, jedna řada čísel');
select testy.rovno((select string_agg(t.id_jednotky, ',' order by h.castka) from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id
    where h.klic in ('ec000000-0000-4000-8000-000000000901', 'ec000000-0000-4000-8000-000000000904')), '21,20', 'I3 číslo provozovny podle pobočky pokladny (Brno 21, Ostrava 20)');
select testy.rovno((select count(distinct t.nastaveni_id)::int || '|' || min(t.nastaveni_id::text) || '|' || string_agg(t.id_jednotky, ',' order by h.castka)
    from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic in ('ec000000-0000-4000-8000-000000000905', 'ec000000-0000-4000-8000-000000000906')),
  '1|ec000000-0000-4000-8000-0000000000a1|11,11', 'I3 hlavní firma: platby na pobočce se shodným IČO jdou pod jedno nastavení');
select testy.rovno((select porad_posledni from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a1'), 8, 'I3 řada pořadových čísel pokračuje (5 → 8), nezačíná znovu');
select testy.rovno((select t.nastaveni_id::text || '|' || coalesce(t.id_jednotky, 'chybí') from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'ec000000-0000-4000-8000-000000000907'),
  'ec000000-0000-4000-8000-0000000000a1|chybí', 'I3 pobočka bez čísla provozovny nedostane číslo jiné pobočky – tržba čeká na doplnění');
select testy.rovno((select count(*)::int from public.eet_trzby where nastaveni_id in ('ec000000-0000-4000-8000-0000000000a0', 'ec000000-0000-4000-8000-0000000000a2')), 0, 'I3 pod odložená nastavení nejde žádná nová tržba');

-- ── I4) Pobočce se shodným IČO nejde založit vlastní nastavení ───────────
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eec01');
reset role;
set local session_replication_role = replica;
insert into public.branches (id, service_id, name, ico) values ('ec000000-0000-4000-8000-0000000000b5', 'ec000000-0000-4000-8000-00000000000a', 'Liberec', '2222 2222');
set local session_replication_role = origin;
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eec01');
select testy.rovno(testy.chyba($$select public.eet_nastaveni_uloz('ec000000-0000-4000-8000-00000000000a', null, 'jobi', 'playground', 'CZ22222222', null, true, 'ec000000-0000-4000-8000-0000000000b5')$$),
  'Pobočka má stejné IČO jako firma servisu – EET se nastavuje u té firmy, ne zvlášť u pobočky.', 'I4 pobočce se shodným IČO nejde založit vlastní nastavení');
select testy.rovno((select rezim from public.eet_nastaveni_uloz('ec000000-0000-4000-8000-00000000000a', null, 'jobi', 'playground', 'CZ33333333', null, true, 'ec000000-0000-4000-8000-0000000000b3')), 'jobi',
  'I5 samostatná pobočka se dál nastavuje zvlášť');
reset role;

-- ── I6) Opakované spuštění a servis bez poboček s IČO ────────────────────
select testy.rovno(public.eet_sloucit_poplatniky(), 0, 'I6 druhé spuštění nic nesloučí');
select testy.rovno((select coalesce(firma_id::text, '-') || '|' || coalesce(branch_id::text, '-') from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a1'), '-|-', 'I6 … a nic nepřehodí zpět');
select testy.rovno((select count(*)::int from public.eet_nastaveni_slouceni where service_id = 'ec000000-0000-4000-8000-00000000000a'), 2, 'I6 … ani nepřidá záznam');
select testy.rovno((select count(*)::int from pg_indexes where schemaname = 'public' and indexname = 'eet_nastaveni_subjekt_uniq'), 1, 'I6 unikátní index nastavení je zpět');

-- ── I8) Shoda IČO vznikne až později ─────────────────────────────────────
-- Samostatná pobočka Plzeň (IČO 33333333) eviduje a má vydaná čísla. Pak se
-- založí firma se stejným IČO: nastavení pobočky se stane nastavením firmy.
update public.eet_nastaveni set rezim = 'jobi', aktivni_od = now() - interval '1 hour', eic = 'CZ33333333', porad_rok = extract(year from now())::int, porad_posledni = 40 where id = 'ec000000-0000-4000-8000-0000000000a4';
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eec01');
insert into public.firmy (id, service_id, nazev, kod, ico) values ('ec000000-0000-4000-8000-0000000000f3', 'ec000000-0000-4000-8000-00000000000a', 'Plzeňská opravna s.r.o.', 'PL', '333 33 333');
reset role;
select testy.rovno((select coalesce(firma_id::text, '-') || '|' || coalesce(branch_id::text, '-') || '|' || rezim || '|' || porad_posledni from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a4'),
  'ec000000-0000-4000-8000-0000000000f3|-|jobi|40', 'I8 nová firma se stejným IČO: nastavení pobočky přešlo na firmu i s řadou');
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eec01');
select public.pokladna_zapis('ec000000-0000-4000-8000-0000000000c3', 'prijem', 800, 'cash', 'Prodej', null, 'ec000000-0000-4000-8000-000000000908');
reset role;
select testy.rovno((select t.nastaveni_id::text || '|' || t.porad_cis || '|' || t.id_jednotky from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'ec000000-0000-4000-8000-000000000908'),
  'ec000000-0000-4000-8000-0000000000a4|' || extract(year from now())::int || '/41|31', 'I8 platba na pobočce se dál eviduje a řada pokračuje (41)');
-- Pobočka Liberec dostane vlastní IČO a nastavení; firma F4 už nastavení má.
-- Když pobočka převezme IČO firmy, řada vítěze přeskočí čísla druhého řádku.
set local session_replication_role = replica;
insert into public.firmy (id, service_id, nazev, kod, ico) values ('ec000000-0000-4000-8000-0000000000f4', 'ec000000-0000-4000-8000-00000000000a', 'Liberecká opravna s.r.o.', 'LI', '44444444');
update public.branches set ico = '55555555' where id = 'ec000000-0000-4000-8000-0000000000b5';
insert into public.eet_nastaveni (id, service_id, firma_id, branch_id, rezim, prostredi, eic, aktivni_od, cert_otisk, cert_nahran_at, porad_rok, porad_posledni) values
  ('ec000000-0000-4000-8000-0000000000a6', 'ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000f4', null, 'jobi', 'playground', 'CZ44444444', now(), 'otisk-f4', now(), extract(year from now())::int, 3),
  ('ec000000-0000-4000-8000-0000000000a5', 'ec000000-0000-4000-8000-00000000000a', null, 'ec000000-0000-4000-8000-0000000000b5', 'jobi', 'playground', 'CZ44444444', now(), null, null, extract(year from now())::int, 9);
set local session_replication_role = origin;
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eec01');
update public.branches set ico = '44444444' where id = 'ec000000-0000-4000-8000-0000000000b5';
reset role;
select testy.rovno((select coalesce(firma_id::text, '-') || '|' || porad_posledni || '|' || rezim from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a6'),
  'ec000000-0000-4000-8000-0000000000f4|9|jobi', 'I8 změna IČO pobočky: platí nastavení firmy a řada pokračuje za čísly pobočky (3 → 9)');
select testy.rovno((select coalesce(branch_id::text, '-') || '|' || rezim || '|' || (odlozeno_at is not null)::text from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a5'),
  'ec000000-0000-4000-8000-0000000000b5|vypnuto|true', 'I8 … a nastavení pobočky je odložené');
-- Změna IČO hlavní firmy: pobočka Plzeň má po přejmenování firmy F3 zase vlastní IČO → nic se neslučuje.
update public.service_settings set config = jsonb_set(config, '{companyData,ico}', '"11111111"') where service_id = 'ec000000-0000-4000-8000-00000000000a';
select testy.rovno((select count(*)::int from public.eet_nastaveni_slouceni where service_id = 'ec000000-0000-4000-8000-00000000000a'), 4, 'I8 každé pozdější sloučení má záznam (2 z migrace + 2)');

-- ── I9) Odložené nastavení nejde znovu zapnout ───────────────────────────
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eec01');
select testy.rovno(testy.chyba($$select public.eet_nastaveni_uloz('ec000000-0000-4000-8000-00000000000a', null, 'jobi', 'playground', 'CZ22222222', null, true, 'ec000000-0000-4000-8000-0000000000b2')$$),
  'Pobočka má stejné IČO jako firma servisu – EET se nastavuje u té firmy, ne zvlášť u pobočky.', 'I9 starší aplikace odložené nastavení pobočky nezapne');
reset role;
select testy.rovno(testy.chyba($$select public.eet_uloz_certifikat('ec000000-0000-4000-8000-0000000000a2', '{"v":1}', 'CZ22222222', now(), now() + interval '1 year', 'otisk-novy', null)$$),
  'Pobočka má stejné IČO jako firma servisu – EET se nastavuje u té firmy, ne zvlášť u pobočky.', 'I9 … ani mu nenahraje certifikát');
select testy.rovno((select count(*)::int from public.eet_certifikaty where nastaveni_id = 'ec000000-0000-4000-8000-0000000000a2'), 0, 'I9 … a šifra se neuloží');
update public.eet_nastaveni set porad_posledni = porad_posledni + 1 where id = 'ec000000-0000-4000-8000-0000000000a2';
select testy.rovno((select rezim || '|' || (odlozeno_at is not null)::text from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a2'), 'vypnuto|true', 'I9 pořadové číslo storna dřívější tržby odloženému řádku zapsat jde');

-- ── I7) EIČ z certifikátu (migrace 20270212100000) ───────────────────────
-- Volá jen edge funkce (service_role); tady jako postgres.
update public.eet_nastaveni set eic = null, rezim = 'vypnuto' where id = 'ec000000-0000-4000-8000-0000000000a4';
select public.eet_uloz_certifikat('ec000000-0000-4000-8000-0000000000a4', '{"v":1}', 'CZ33333333', now(), now() + interval '1 year', 'otisk-i7', null, 'CZ33333333');
select testy.rovno((select eic || '|' || cert_cn || '|' || rezim from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a4'), 'CZ33333333|CZ33333333|vypnuto',
  'I7 certifikát jde nahrát bez EIČ – doplní se z něj (a EET se tím nezapne)');
select public.eet_uloz_certifikat('ec000000-0000-4000-8000-0000000000a4', '{"v":1}', 'CZ00000019', now(), now() + interval '1 year', 'otisk-i7b', null);
select testy.rovno((select eic || '|' || cert_cn from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a4'), 'CZ33333333|CZ00000019',
  'I7 bez p_eic (testovací certifikát, starší verze funkce) se EIČ nemění');
select testy.rovno(testy.chyba($$select public.eet_uloz_certifikat('ec000000-0000-4000-8000-0000000000a4', '{"v":1}', 'CZ1', now(), now(), 'x', null, 'CZ1')$$),
  'EIČ musí mít tvar CZ a 8–10 číslic (obvykle DIČ).', 'I7 neplatné EIČ se neuloží');
-- Přepsání EIČ: neodeslané tržby převezmou nové, odeslané zůstávají.
update public.eet_trzby set stav = 'ceka', prvni_odeslano_at = null where nastaveni_id = 'ec000000-0000-4000-8000-0000000000a3';
update public.eet_trzby set prvni_odeslano_at = now() where id = (select id from public.eet_trzby where nastaveni_id = 'ec000000-0000-4000-8000-0000000000a3' order by porad_cis limit 1);
select public.eet_uloz_certifikat('ec000000-0000-4000-8000-0000000000a3', '{"v":1}', 'CZ22222229', now(), now() + interval '1 year', 'otisk-i7c', null, 'CZ22222229');
select testy.rovno((select string_agg(distinct eic, ',' order by eic) filter (where prvni_odeslano_at is null) || '|' || string_agg(distinct eic, ',') filter (where prvni_odeslano_at is not null)
    from public.eet_trzby where nastaveni_id = 'ec000000-0000-4000-8000-0000000000a3'), 'CZ22222229|CZ22222222', 'I7 neodeslané tržby převezmou nové EIČ, už odeslané ne');
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eec01');
select testy.rovno(testy.chyba($$select public.eet_uloz_certifikat('ec000000-0000-4000-8000-0000000000a4', 'x', 'CZ33333333', now(), now(), 'x', null, 'CZ33333333')$$) is not null, true,
  'I7 klient uložení certifikátu nevolá (jen edge funkce)');
reset role;

rollback;
