-- Testy migrace 20270120100000_eet.sql (EET 2.0).
--
-- Běží proti LOKÁLNÍ databázi se všemi migracemi, NIKDY proti produkci
-- (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1). Vše v transakci
-- s rollbackem. Nic se neodesílá – odesílání dělá edge funkce eet.
--
-- Hlídá:
--   - výchozí stav: bez nastavení / ve stavu vypnuto se nic neeviduje,
--   - co se eviduje: hotovost, karta, převod jen „na provozovně“, dýško podle volby,
--     výdaje, vklady, převody mezi pokladnami ne,
--   - firma platby: firma faktury > firma zakázky > hlavní firma; firma v režimu
--     externi se v Jobi neeviduje,
--   - historické platby (před zapnutím) se neevidují,
--   - storno a částečná vratka = záporná tržba, bez dvojí evidence,
--   - idempotence platby (stejný klíč = stejný pohyb a jediná tržba),
--   - faktura firmy s EET nejde označit „zaplaceno hotově“ mimo pokladnu,
--   - izolace: cizí servis nevidí nastavení, tržby ani pokusy, certifikát
--     nevidí nikdo z klientů, cizí nastavení nezmění,
--   - práva: nastavení mění jen majitel/správce, data odeslané tržby jsou neměnná.

\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create schema if not exists testy;
grant usage on schema testy to authenticated, anon;

create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text)
returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then
    raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je;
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

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000ee701', 'eet-vlastnik@example.com'),
  ('00000000-0000-0000-0000-0000000ee702', 'eet-technik@example.com'),
  ('00000000-0000-0000-0000-0000000ee703', 'eet-cizi@example.com')
on conflict do nothing;

set client_min_messages = notice;

begin;

-- ── Data ─────────────────────────────────────────────────────────────────
-- Servis A: hlavní firma + firma F1 (Firma Alfa) a F2 (externí EET), pobočka P,
-- pokladna K (pobočka P), zakázky Z0 (hlavní firma), Z1 (F1), Z2 (F2), faktura FA1 (F1).
-- Servis B: vlastník C, pokladna KB, vlastní nastavení EET.
set local session_replication_role = replica;
insert into public.services (id, name, active) values
  ('ee000000-0000-4000-8000-00000000000a', 'EET test A', true),
  ('ee000000-0000-4000-8000-00000000000b', 'EET test B', true);
insert into public.service_entitlements (service_id, module, zdroj) values
  ('ee000000-0000-4000-8000-00000000000a', 'access', 'rucne'),
  ('ee000000-0000-4000-8000-00000000000a', 'branches', 'rucne'),
  ('ee000000-0000-4000-8000-00000000000a', 'invoices', 'rucne'),
  ('ee000000-0000-4000-8000-00000000000b', 'access', 'rucne');
insert into public.branches (id, service_id, name) values
  ('ee000000-0000-4000-8000-0000000000b1', 'ee000000-0000-4000-8000-00000000000a', 'Praha');
-- Pobočka 2 s vlastním IČO = samostatný poplatník (jako na dokladech).
insert into public.branches (id, service_id, name, ico, dic) values
  ('ee000000-0000-4000-8000-0000000000b2', 'ee000000-0000-4000-8000-00000000000a', 'Pobočka 2', '45678901', 'CZ45678901');
insert into public.service_memberships (service_id, user_id, role, capabilities) values
  ('ee000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000ee701', 'owner', '{}'::jsonb),
  ('ee000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000ee702', 'member', '{}'::jsonb),
  ('ee000000-0000-4000-8000-00000000000b', '00000000-0000-0000-0000-0000000ee703', 'owner', '{}'::jsonb);
insert into public.firmy (id, service_id, nazev, kod, ico, dic) values
  ('ee000000-0000-4000-8000-0000000000f1', 'ee000000-0000-4000-8000-00000000000a', 'Firma Alfa s.r.o.', 'FA', '12345679', 'CZ12345679'),
  ('ee000000-0000-4000-8000-0000000000f2', 'ee000000-0000-4000-8000-00000000000a', 'Firma Beta s.r.o.', 'FB', '76543218', 'CZ76543218');
insert into public.pokladny (id, service_id, branch_id, nazev) values
  ('ee000000-0000-4000-8000-0000000000c1', 'ee000000-0000-4000-8000-00000000000a', 'ee000000-0000-4000-8000-0000000000b1', 'Praha'),
  ('ee000000-0000-4000-8000-0000000000c2', 'ee000000-0000-4000-8000-00000000000a', 'ee000000-0000-4000-8000-0000000000b1', 'Praha 2'),
  ('ee000000-0000-4000-8000-0000000000c3', 'ee000000-0000-4000-8000-00000000000a', 'ee000000-0000-4000-8000-0000000000b2', 'Pobočka 2'),
  ('ee000000-0000-4000-8000-0000000000cb', 'ee000000-0000-4000-8000-00000000000b', null, 'B');
insert into public.tickets (id, service_id, code, branch_id, firma_id) values
  ('ee000000-0000-4000-8000-0000000000d0', 'ee000000-0000-4000-8000-00000000000a', 'EET-Z0', 'ee000000-0000-4000-8000-0000000000b1', null),
  ('ee000000-0000-4000-8000-0000000000d1', 'ee000000-0000-4000-8000-00000000000a', 'EET-Z1', 'ee000000-0000-4000-8000-0000000000b1', 'ee000000-0000-4000-8000-0000000000f1'),
  ('ee000000-0000-4000-8000-0000000000d2', 'ee000000-0000-4000-8000-00000000000a', 'EET-Z2', 'ee000000-0000-4000-8000-0000000000b1', 'ee000000-0000-4000-8000-0000000000f2'),
  ('ee000000-0000-4000-8000-0000000000d3', 'ee000000-0000-4000-8000-00000000000a', 'EET-Z3', 'ee000000-0000-4000-8000-0000000000b1', 'ee000000-0000-4000-8000-0000000000f1'),
  ('ee000000-0000-4000-8000-0000000000db', 'ee000000-0000-4000-8000-00000000000b', 'EET-ZB', null, null);
insert into public.invoices (id, service_id, number, status, firma_id, ticket_id, total) values
  ('ee000000-0000-4000-8000-0000000000e1', 'ee000000-0000-4000-8000-00000000000a', 'FVAA-EET-1', 'issued', 'ee000000-0000-4000-8000-0000000000f1', null, 500),
  ('ee000000-0000-4000-8000-0000000000e2', 'ee000000-0000-4000-8000-00000000000a', 'FVAA-EET-2', 'issued', 'ee000000-0000-4000-8000-0000000000f1', null, 700),
  ('ee000000-0000-4000-8000-0000000000e3', 'ee000000-0000-4000-8000-00000000000a', 'FV-EET-3', 'issued', null, null, 300);
set local session_replication_role = origin;

set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000ee701');

-- ── 1) Výchozí stav: nic se neeviduje ────────────────────────────────────
select public.pokladna_zaplatit('ee000000-0000-4000-8000-0000000000c1', 'zakazka', 1000, 'cash', 'ee000000-0000-4000-8000-0000000000d0');
select testy.rovno((select count(*)::int from public.eet_trzby where service_id = 'ee000000-0000-4000-8000-00000000000a'), 0,
  '1 bez nastavení EET se platba neeviduje');
select testy.rovno((select count(*)::int from public.eet_nastaveni where service_id = 'ee000000-0000-4000-8000-00000000000a'), 0,
  '1 EET není u žádné firmy zapnuté');

-- ── 2) Nastavení: jen majitel/správce, EIČ povinné pro režim jobi ────────
select testy.prihlas('00000000-0000-0000-0000-0000000ee702');
select testy.rovno(testy.chyba($$select public.eet_nastaveni_uloz('ee000000-0000-4000-8000-00000000000a', null, 'jobi', 'playground', 'CZ00000019')$$),
  'EET nastavuje majitel nebo správce servisu.', '2 technik EET nezapne');
select testy.prihlas('00000000-0000-0000-0000-0000000ee701');
select testy.rovno(testy.chyba($$select public.eet_nastaveni_uloz('ee000000-0000-4000-8000-00000000000a', null, 'jobi', 'playground', null)$$),
  'Pro evidenci v Jobi vyplňte EIČ firmy.', '2 režim jobi bez EIČ neprojde');
select testy.rovno(testy.chyba($$select public.eet_nastaveni_uloz('ee000000-0000-4000-8000-00000000000a', null, 'jobi', 'playground', '12345')$$),
  'EIČ musí mít tvar CZ a 8–10 číslic (obvykle DIČ).', '2 EIČ ve špatném tvaru neprojde');
select testy.rovno(testy.chyba($$select public.eet_nastaveni_uloz('ee000000-0000-4000-8000-00000000000a', 'ee000000-0000-4000-8000-0000000000fb', 'jobi', 'playground', 'CZ00000019')$$),
  'Firma nepatří tomuto servisu.', '2 cizí firmu nastavit nejde');

-- Hlavní firma: dýško patří zaměstnancům (neevidovat); ostatní firmy výchozí = evidovat.
select public.eet_nastaveni_uloz('ee000000-0000-4000-8000-00000000000a', null, 'jobi', 'playground', 'cz 000 000 19', null, false);
select public.eet_nastaveni_uloz('ee000000-0000-4000-8000-00000000000a', 'ee000000-0000-4000-8000-0000000000f1', 'jobi', 'playground', 'CZ12345679');
select public.eet_nastaveni_uloz('ee000000-0000-4000-8000-00000000000a', 'ee000000-0000-4000-8000-0000000000f2', 'externi', 'playground', null, 'Pokladna XY');
select testy.rovno((select eic from public.eet_nastaveni where service_id = 'ee000000-0000-4000-8000-00000000000a' and firma_id is null and branch_id is null), 'CZ00000019',
  '2 EIČ se normalizuje (mezery, velká písmena)');
select public.eet_jednotka_uloz((select id from public.eet_nastaveni where service_id = 'ee000000-0000-4000-8000-00000000000a' and firma_id is null and branch_id is null),
  'ee000000-0000-4000-8000-0000000000b1', '11');
select testy.rovno(testy.chyba($$select public.eet_jednotka_uloz((select id from public.eet_nastaveni where service_id = 'ee000000-0000-4000-8000-00000000000a' and firma_id is null and branch_id is null), null, 'abc')$$),
  'Číslo evidenční jednotky je číslo z DIS+ (1–999999999).', '2 nečíselná jednotka neprojde');

-- ── 3) Co se eviduje ─────────────────────────────────────────────────────
-- Platba z kroku 1 vznikla před zapnutím → zůstane neevidovaná (historická).
select testy.rovno((select count(*)::int from public.eet_trzby where service_id = 'ee000000-0000-4000-8000-00000000000a'), 0,
  '3 platba z doby před zapnutím se dodatečně neeviduje');

select public.pokladna_zaplatit('ee000000-0000-4000-8000-0000000000c1', 'zaloha', 500, 'cash', 'ee000000-0000-4000-8000-0000000000d0', null, 0, null, 'ee000000-0000-4000-8000-000000000a01');
select testy.rovno((select t.druh || '|' || t.eic || '|' || t.id_jednotky || '|' || t.celk_trzba::text || '|' || t.stav || '|' || t.prostredi
  from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'ee000000-0000-4000-8000-000000000a01'),
  'trzba|CZ00000019|11|500.00|ceka|playground', '3 záloha hotově → tržba hlavní firmy s jednotkou pobočky');
select testy.rovno((select t.porad_cis ~ '^\d{4}/1$' and id_pokl ~ '^JOBI-[0-9A-F]{8}$' and dat_trzby ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$'
  from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'ee000000-0000-4000-8000-000000000a01'), true,
  '3 pořadové číslo, pokladní zařízení a čas ve tvaru EET');

-- Idempotence: stejný klíč = žádná druhá platba ani tržba.
select public.pokladna_zaplatit('ee000000-0000-4000-8000-0000000000c1', 'zaloha', 500, 'cash', 'ee000000-0000-4000-8000-0000000000d0', null, 0, null, 'ee000000-0000-4000-8000-000000000a01');
select testy.rovno((select count(*)::int from public.pokladna_pohyby where klic = 'ee000000-0000-4000-8000-000000000a01'), 1,
  '3 opakované odeslání téže platby (stejný klíč) nezapíše druhý pohyb');
select testy.rovno((select count(*)::int from public.eet_trzby where service_id = 'ee000000-0000-4000-8000-00000000000a'), 1,
  '3 … ani druhou tržbu EET');

-- Karta = kontaktní platba (terminál na provozovně).
select public.pokladna_zaplatit('ee000000-0000-4000-8000-0000000000c1', 'zakazka', 249.5, 'card', 'ee000000-0000-4000-8000-0000000000d0', null, 0, null, 'ee000000-0000-4000-8000-000000000a02');
-- Převod: bez volby se neeviduje (dálková platba), s volbou „na provozovně“ ano.
select public.pokladna_zaplatit('ee000000-0000-4000-8000-0000000000c1', 'zaloha', 100, 'transfer', 'ee000000-0000-4000-8000-0000000000d0', null, 0, null, 'ee000000-0000-4000-8000-000000000a03');
select public.pokladna_zaplatit('ee000000-0000-4000-8000-0000000000c1', 'zaloha', 120, 'transfer', 'ee000000-0000-4000-8000-0000000000d0', null, 0, null, 'ee000000-0000-4000-8000-000000000a04', true);
-- Hotovost, kterou obsluha výslovně označí jako neevidovanou.
select public.pokladna_zaplatit('ee000000-0000-4000-8000-0000000000c1', 'zaloha', 130, 'cash', 'ee000000-0000-4000-8000-0000000000d0', null, 0, null, 'ee000000-0000-4000-8000-000000000a05', false);
select testy.rovno((select string_agg(h.klic::text || '=' || (t.id is not null)::text, ',' order by h.klic)
  from public.pokladna_pohyby h left join public.eet_trzby t on t.pohyb_id = h.id
  where h.klic in ('ee000000-0000-4000-8000-000000000a02', 'ee000000-0000-4000-8000-000000000a03', 'ee000000-0000-4000-8000-000000000a04', 'ee000000-0000-4000-8000-000000000a05')),
  'ee000000-0000-4000-8000-000000000a02=true,ee000000-0000-4000-8000-000000000a03=false,ee000000-0000-4000-8000-000000000a04=true,ee000000-0000-4000-8000-000000000a05=false',
  '3 karta ano, dálkový převod ne, převod na provozovně ano, ručně vyřazená hotovost ne');
select testy.rovno((select t.celk_trzba from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'ee000000-0000-4000-8000-000000000a02'), 249.50::numeric,
  '3 karta se eviduje na haléře');

-- Ruční pohyby: příjem ano, dýško podle volby (výchozí ne), výdaj/vklad/převod ne.
select public.pokladna_zapis('ee000000-0000-4000-8000-0000000000c1', 'prijem', 90, 'cash', 'Prodej příslušenství', null, 'ee000000-0000-4000-8000-000000000b01');
select public.pokladna_zapis('ee000000-0000-4000-8000-0000000000c1', 'prijem', 20, 'cash', 'Dýško', null, 'ee000000-0000-4000-8000-000000000b02');
select public.pokladna_zapis('ee000000-0000-4000-8000-0000000000c1', 'vydej', 50, 'cash', 'Díly', null, 'ee000000-0000-4000-8000-000000000b03');
select public.pokladna_zapis('ee000000-0000-4000-8000-0000000000c1', 'vklad', 1000, 'cash', null, null, 'ee000000-0000-4000-8000-000000000b04');
select public.pokladna_prevod('ee000000-0000-4000-8000-0000000000c1', 'ee000000-0000-4000-8000-0000000000c2', 100);
select testy.rovno((select string_agg(h.kategorie || '=' || (t.id is not null)::text, ',' order by h.klic)
  from public.pokladna_pohyby h left join public.eet_trzby t on t.pohyb_id = h.id
  where h.klic in ('ee000000-0000-4000-8000-000000000b01', 'ee000000-0000-4000-8000-000000000b02', 'ee000000-0000-4000-8000-000000000b03')),
  'Prodej příslušenství=true,Dýško=false,Díly=false', '3 ruční příjem ano, dýško zaměstnanců ne, výdaj ne');
select testy.rovno((select count(*)::int from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id
  where h.druh in ('vklad', 'prevod') and h.service_id = 'ee000000-0000-4000-8000-00000000000a'), 0, '3 vklad a převod mezi pokladnami se neevidují');

-- ── 4) Firma platby ──────────────────────────────────────────────────────
select public.pokladna_zaplatit('ee000000-0000-4000-8000-0000000000c1', 'zakazka', 800, 'cash', 'ee000000-0000-4000-8000-0000000000d1', null, 0, null, 'ee000000-0000-4000-8000-000000000c01');
select public.pokladna_zaplatit('ee000000-0000-4000-8000-0000000000c1', 'zakazka', 900, 'cash', 'ee000000-0000-4000-8000-0000000000d2', null, 0, null, 'ee000000-0000-4000-8000-000000000c02');
select public.pokladna_zaplatit('ee000000-0000-4000-8000-0000000000c1', 'faktura', 500, 'card', null, 'ee000000-0000-4000-8000-0000000000e1', 0, null, 'ee000000-0000-4000-8000-000000000c03');
select testy.rovno((select t.eic || '|' || (t.id_jednotky is null)::text || '|' || (t.porad_cis ~ '^\d{4}/1$')::text from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id
  where h.klic = 'ee000000-0000-4000-8000-000000000c01'), 'CZ12345679|true|true',
  '4 zakázka firmy F1 → EIČ F1, vlastní řada pořadových čísel, jednotka zatím chybí');
select testy.rovno((select count(*)::int from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id
  where h.klic = 'ee000000-0000-4000-8000-000000000c02'), 0, '4 firma s externím EET → Jobi neeviduje');
select testy.rovno((select t.eic from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id
  where h.klic = 'ee000000-0000-4000-8000-000000000c03'), 'CZ12345679', '4 platba faktury → firma faktury');

-- Ruční příjem s vybranou firmou → firma příjmu; dýško firmy s výchozím nastavením se eviduje.
select public.pokladna_zapis('ee000000-0000-4000-8000-0000000000c1', 'prijem', 40, 'cash', 'Dýško', null, 'ee000000-0000-4000-8000-000000000c04', null, 'ee000000-0000-4000-8000-0000000000f1');
select testy.rovno((select t.eic from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id
  where h.klic = 'ee000000-0000-4000-8000-000000000c04'), 'CZ12345679', '4 ruční příjem s vybranou firmou → EIČ firmy; dýško firmy (výchozí) se eviduje');
select testy.rovno((select dysko_evidovat from public.eet_nastaveni where firma_id = 'ee000000-0000-4000-8000-0000000000f1'), true,
  '4 výchozí: dýško se eviduje (bezpečnější volba)');

-- Dýško k platbě zakázky firmy F1 → patří F1 (ne hlavní firmě).
select public.pokladna_zapis('ee000000-0000-4000-8000-0000000000c1', 'prijem', 30, 'cash', 'Dýško', 'EET-Z1', 'ee000000-0000-4000-8000-000000000c08', null, null,
  (select id from public.pokladna_pohyby where klic = 'ee000000-0000-4000-8000-000000000c01'));
select testy.rovno((select t.eic from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id
  where h.klic = 'ee000000-0000-4000-8000-000000000c08'), 'CZ12345679', '4 dýško k platbě zakázky F1 → firma F1');

-- Pobočka s vlastním IČO (pobočka 2): samostatný poplatník, platby z její pokladny nejdou pod hlavní firmu.
select testy.rovno(testy.chyba($$select public.eet_nastaveni_uloz('ee000000-0000-4000-8000-00000000000a', null, 'jobi', 'playground', 'CZ00000019', null, true, 'ee000000-0000-4000-8000-0000000000b1')$$),
  'Samostatně se EET nastavuje jen pobočce s vlastním IČO.', '4 pobočka bez vlastního IČO nemá vlastní EET');
select public.pokladna_zaplatit('ee000000-0000-4000-8000-0000000000c3', 'zakazka', 333, 'cash', 'ee000000-0000-4000-8000-0000000000d0', null, 0, null, 'ee000000-0000-4000-8000-000000000c05');
select testy.rovno((select count(*)::int from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id
  where h.klic = 'ee000000-0000-4000-8000-000000000c05'), 0, '4 pokladna pobočky s IČO bez nastavení pobočky → neeviduje se pod hlavní firmou');
select public.eet_nastaveni_uloz('ee000000-0000-4000-8000-00000000000a', null, 'jobi', 'playground', 'CZ45678901', null, false, 'ee000000-0000-4000-8000-0000000000b2');
select public.pokladna_zaplatit('ee000000-0000-4000-8000-0000000000c3', 'zakazka', 444, 'card', 'ee000000-0000-4000-8000-0000000000d0', null, 0, null, 'ee000000-0000-4000-8000-000000000c06');
select public.pokladna_zaplatit('ee000000-0000-4000-8000-0000000000c3', 'zakazka', 555, 'cash', 'ee000000-0000-4000-8000-0000000000d3', null, 0, null, 'ee000000-0000-4000-8000-000000000c07');
select testy.rovno((select string_agg(h.klic::text || '=' || t.eic, ',' order by h.klic) from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id
  where h.klic in ('ee000000-0000-4000-8000-000000000c06', 'ee000000-0000-4000-8000-000000000c07')),
  'ee000000-0000-4000-8000-000000000c06=CZ45678901,ee000000-0000-4000-8000-000000000c07=CZ12345679',
  '4 pobočka s IČO: platba z její pokladny → IČO pobočky; zakázka firmy F1 → F1');

-- Doplnění jednotky se propíše do čekajících tržeb firmy.
select public.eet_jednotka_uloz((select id from public.eet_nastaveni where firma_id = 'ee000000-0000-4000-8000-0000000000f1'), null, '21');
select testy.rovno((select string_agg(distinct t.id_jednotky, ',') from public.eet_trzby t where t.firma_id = 'ee000000-0000-4000-8000-0000000000f1'), '21',
  '4 výchozí jednotka firmy doplněna do čekajících tržeb');

-- ── 5) Storno a vratka ───────────────────────────────────────────────────
-- Částečná vratka evidované platby (800) → −300; víc, než zbývá, nejde; storno platby s vratkou nejde.
select public.pokladna_vratit((select id from public.pokladna_pohyby where klic = 'ee000000-0000-4000-8000-000000000c01'), 300, 'reklamace', 'ee000000-0000-4000-8000-000000000d01');
select public.pokladna_vratit((select id from public.pokladna_pohyby where klic = 'ee000000-0000-4000-8000-000000000c01'), 300, 'reklamace', 'ee000000-0000-4000-8000-000000000d01');
select testy.rovno((select t.druh || '|' || t.celk_trzba::text || '|' || (t.puvodni_id is not null)::text from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id
  where h.klic = 'ee000000-0000-4000-8000-000000000d01'), 'vratka|-300.00|true', '5 vratka 300 → záporná tržba −300 (jednou i při dvojím odeslání)');
select testy.rovno(testy.chyba($$select public.pokladna_vratit((select id from public.pokladna_pohyby where klic = 'ee000000-0000-4000-8000-000000000c01'), 600)$$),
  'Vrátit jde nejvýš 500.00 Kč.', '5 vrátit víc, než zbývá, nejde');
select testy.rovno(testy.chyba($$select public.pokladna_storno((select id from public.pokladna_pohyby where klic = 'ee000000-0000-4000-8000-000000000c01'))$$),
  'Z platby už se část vrátila. Nejdřív stornujte vratku, nebo vraťte zbytek.', '5 platbu s vratkou nejde stornovat celou');
-- Storno vratky → kladná tržba +300; pak storno platby → −800.
select public.pokladna_storno((select id from public.pokladna_pohyby where klic = 'ee000000-0000-4000-8000-000000000d01'), 'omyl');
select public.pokladna_storno((select id from public.pokladna_pohyby where klic = 'ee000000-0000-4000-8000-000000000c01'), 'omyl');
select testy.rovno((select string_agg(t.druh || ':' || t.celk_trzba::text, ',' order by t.celk_trzba)
  from public.eet_trzby t where t.firma_id = 'ee000000-0000-4000-8000-0000000000f1' and t.ticket_id = 'ee000000-0000-4000-8000-0000000000d1'),
  'storno:-800.00,vratka:-300.00,storno:300.00,trzba:800.00', '5 storno vratky = +300, storno platby = −800 (součet 0)');
select testy.rovno((select sum(celk_trzba) from public.eet_trzby where ticket_id = 'ee000000-0000-4000-8000-0000000000d1'), 0.00::numeric,
  '5 po vratce, jejím stornu a stornu platby je evidováno 0');
-- Storno neevidované platby (dálkový převod) nevytvoří tržbu.
select public.pokladna_storno((select id from public.pokladna_pohyby where klic = 'ee000000-0000-4000-8000-000000000a03'));
select testy.rovno((select count(*)::int from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id
  where h.storno_id = (select id from public.pokladna_pohyby where klic = 'ee000000-0000-4000-8000-000000000a03')), 0,
  '5 storno neevidované platby se neeviduje');

-- ── 6) Faktura mimo pokladnu ─────────────────────────────────────────────
select testy.rovno(testy.chyba($$update public.invoices set status = 'paid', paid_at = now(), payment_method = 'cash' where id = 'ee000000-0000-4000-8000-0000000000e2'$$),
  'Firma eviduje tržby v EET: platbu hotově nebo kartou zapište v Pokladně, faktura se označí jako zaplacená sama. Platby v Pokladně zatím pokrývají 0,00 z 700,00 Kč.',
  '6 faktura firmy s EET nejde zaplatit hotově mimo pokladnu');
update public.invoices set status = 'paid', paid_at = now(), payment_method = 'transfer' where id = 'ee000000-0000-4000-8000-0000000000e2';
select testy.rovno((select status from public.invoices where id = 'ee000000-0000-4000-8000-0000000000e2'), 'paid', '6 převodem ji označit jde');

-- ── 7) Historické platby a vypnutí ───────────────────────────────────────
reset role;
update public.eet_nastaveni set aktivni_od = now() + interval '1 day'
 where service_id = 'ee000000-0000-4000-8000-00000000000a' and firma_id is null and branch_id is null;
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000ee701');
select public.pokladna_zaplatit('ee000000-0000-4000-8000-0000000000c1', 'zaloha', 10, 'cash', 'ee000000-0000-4000-8000-0000000000d0', null, 0, null, 'ee000000-0000-4000-8000-000000000e01');
select testy.rovno((select count(*)::int from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'ee000000-0000-4000-8000-000000000e01'), 0,
  '7 platba starší než začátek evidence se neeviduje');
select public.eet_nastaveni_uloz('ee000000-0000-4000-8000-00000000000a', null, 'vypnuto', 'playground', 'CZ00000019');
select testy.rovno((select aktivni_od from public.eet_nastaveni where service_id = 'ee000000-0000-4000-8000-00000000000a' and firma_id is null and branch_id is null), null::timestamptz,
  '7 vypnutím se začátek evidence zapomene');
select public.pokladna_zaplatit('ee000000-0000-4000-8000-0000000000c1', 'zaloha', 11, 'cash', 'ee000000-0000-4000-8000-0000000000d0', null, 0, null, 'ee000000-0000-4000-8000-000000000e02');
select testy.rovno((select count(*)::int from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'ee000000-0000-4000-8000-000000000e02'), 0,
  '7 při vypnuté EET se neeviduje');

-- ── 8) Klient nemění tržby ani certifikáty ───────────────────────────────
select testy.rovno(testy.chyba($$update public.eet_trzby set celk_trzba = 1$$) is not null, true, '8 vlastník tržbu ručně nepřepíše');
select testy.rovno(testy.chyba($$delete from public.eet_trzby$$) is not null, true, '8 vlastník tržby nesmaže');
select testy.rovno(testy.chyba($$insert into public.eet_certifikaty (nastaveni_id, service_id, sifra) select id, service_id, 'x' from public.eet_nastaveni limit 1$$) is not null, true,
  '8 vlastník certifikát přímo nevloží');
select testy.rovno(testy.chyba($$select count(*) from public.eet_certifikaty$$) is not null, true, '8 vlastník tabulku certifikátů nečte');
select testy.rovno(testy.chyba($$select public.eet_uloz_certifikat((select id from public.eet_nastaveni limit 1), 'x', 'CZ1', now(), now(), 'x', null)$$) is not null, true,
  '8 klient nevolá uložení certifikátu (jen edge funkce)');
select testy.rovno(testy.chyba($$select * from public.eet_vezmi_k_odeslani(10)$$) is not null, true, '8 klient nebere tržby z fronty');
select testy.rovno(testy.chyba($$select public.eet_zapis_vysledek((select id from public.eet_trzby limit 1), gen_random_uuid(), true, 'potvrzeno')$$) is not null, true,
  '8 klient nezapíše výsledek (falešný POK)');

-- ── 9) Fronta a výsledek (jako edge funkce) ──────────────────────────────
reset role;
insert into public.eet_certifikaty (nastaveni_id, service_id, sifra)
select id, service_id, '{"v":1,"iv":"x","data":"y"}' from public.eet_nastaveni where firma_id = 'ee000000-0000-4000-8000-0000000000f1';
create temp table vzato on commit drop as select * from public.eet_vezmi_k_odeslani(50, null, 'ee000000-0000-4000-8000-00000000000a');
select testy.rovno((select count(*)::int from vzato) > 0, true, '9 fronta vydá čekající tržby');
select testy.rovno((select count(*)::int from public.eet_vezmi_k_odeslani(50, null, 'ee000000-0000-4000-8000-00000000000a')), 0,
  '9 druhé volání nevezme tytéž tržby (zámek)');
select public.eet_zapis_vysledek((select id from vzato where firma_id = 'ee000000-0000-4000-8000-0000000000f1' order by porad_cis limit 1), gen_random_uuid(), true, 'timeout', null, 'Bez odpovědi do 5 s.');
select testy.rovno((select stav || '|' || (prvni_odeslano_at is not null)::text || '|' || (dalsi_pokus_at > now())::text from public.eet_trzby
  where id = (select id from vzato where firma_id = 'ee000000-0000-4000-8000-0000000000f1' order by porad_cis limit 1)), 'chyba_docasna|true|true', '9 timeout → dočasná chyba, příště prvni_zaslani=false');
select testy.rovno(testy.chyba($$update public.eet_trzby set celk_trzba = celk_trzba + 1 where id = (select id from vzato where firma_id = 'ee000000-0000-4000-8000-0000000000f1' order by porad_cis limit 1)$$),
  'Data už odeslané tržby EET nejde změnit.', '9 data odeslané tržby jsou neměnná');
select public.eet_zapis_vysledek((select id from vzato where firma_id = 'ee000000-0000-4000-8000-0000000000f1' order by porad_cis limit 1), gen_random_uuid(), false, 'potvrzeno', null, null,
  '9f4d95ca-3709-4f5e-bbc7-986a62bc2ad9-ff', true);
select testy.rovno((select stav || '|' || pok from public.eet_trzby where id = (select id from vzato where firma_id = 'ee000000-0000-4000-8000-0000000000f1' order by porad_cis limit 1)),
  'potvrzeno|9f4d95ca-3709-4f5e-bbc7-986a62bc2ad9-ff', '9 potvrzení uloží POK');
select testy.rovno((select count(*)::int from public.eet_pokusy where trzba_id = (select id from vzato where firma_id = 'ee000000-0000-4000-8000-0000000000f1' order by porad_cis limit 1)), 2,
  '9 každý pokus je v logu');
select testy.rovno(testy.chyba($$update public.eet_trzby set stav = 'ceka' where id = (select id from vzato where firma_id = 'ee000000-0000-4000-8000-0000000000f1' order by porad_cis limit 1)$$),
  'Potvrzenou tržbu EET nejde vrátit do fronty.', '9 potvrzenou tržbu nejde poslat znovu');

-- Vyřazení: jen neodeslaná tržba, jen správce, s důvodem.
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000ee702');
select testy.rovno(testy.chyba($$select public.eet_vyradit((select id from public.eet_trzby where stav <> 'potvrzeno' and prvni_odeslano_at is null limit 1), 'omyl')$$),
  'Vyřadit tržbu z EET může majitel nebo správce servisu.', '9 technik tržbu nevyřadí');
select testy.prihlas('00000000-0000-0000-0000-0000000ee701');
select testy.rovno(testy.chyba($$select public.eet_vyradit((select id from public.eet_trzby where stav = 'potvrzeno' limit 1), 'omyl')$$),
  'Tržba už se odesílala do EET – opravte ji stornem platby.', '9 odeslanou tržbu vyřadit nejde');

-- Přepnutí firmy do produkce: neodeslané tržby z Playgroundu se neodešlou do ostré EET.
select testy.rovno((select count(*)::int from public.eet_trzby where firma_id = 'ee000000-0000-4000-8000-0000000000f1' and prvni_odeslano_at is null and stav <> 'zruseno') > 0, true,
  '9 firma F1 má neodeslané tržby z Playgroundu');
-- Ostrou evidenci zapíná eet_zapnout_ostrou (zkouší eet_zapnuti_ostre.sql); tady jen samotné přepnutí.
reset role;
select public.eet_prepni_do_ostre((select id from public.eet_nastaveni where service_id = 'ee000000-0000-4000-8000-00000000000a' and firma_id = 'ee000000-0000-4000-8000-0000000000f1'), now());
set local role authenticated;
select testy.rovno((select count(*)::int from public.eet_trzby where firma_id = 'ee000000-0000-4000-8000-0000000000f1'
  and (prostredi = 'produkce' or (prvni_odeslano_at is null and stav <> 'zruseno'))), 0,
  '9 po přepnutí do produkce se testovací tržby zruší, žádná se nepřesune do produkce');
select testy.rovno((select count(*)::int from public.eet_trzby where firma_id = 'ee000000-0000-4000-8000-0000000000f1' and stav = 'potvrzeno'), 1,
  '9 potvrzená testovací tržba zůstane, jak byla');
select public.eet_nastaveni_uloz('ee000000-0000-4000-8000-00000000000a', 'ee000000-0000-4000-8000-0000000000f1', 'vypnuto', 'playground', 'CZ12345679');

-- ── 10) Izolace servisů ──────────────────────────────────────────────────
select testy.prihlas('00000000-0000-0000-0000-0000000ee703');
select public.eet_nastaveni_uloz('ee000000-0000-4000-8000-00000000000b', null, 'jobi', 'playground', 'CZ683555118');
select public.pokladna_zaplatit('ee000000-0000-4000-8000-0000000000cb', 'zakazka', 50, 'cash', 'ee000000-0000-4000-8000-0000000000db');
select testy.rovno((select count(*)::int from public.eet_nastaveni where service_id = 'ee000000-0000-4000-8000-00000000000a'), 0, '10 cizí servis nevidí nastavení EET');
select testy.rovno((select count(*)::int from public.eet_trzby where service_id = 'ee000000-0000-4000-8000-00000000000a'), 0, '10 cizí servis nevidí tržby');
select testy.rovno((select count(*)::int from public.eet_pokusy where service_id = 'ee000000-0000-4000-8000-00000000000a'), 0, '10 cizí servis nevidí pokusy');
select testy.rovno((select count(*)::int from public.eet_jednotky where service_id = 'ee000000-0000-4000-8000-00000000000a'), 0, '10 cizí servis nevidí jednotky');
select testy.rovno(testy.chyba($$select count(*) from public.eet_certifikaty$$) is not null, true, '10 cizí servis certifikáty nečte');
select testy.rovno((select cekajici from public.eet_stav('ee000000-0000-4000-8000-00000000000a')), 0, '10 přehled cizího servisu je prázdný');
select testy.rovno(testy.chyba($$select public.eet_nastaveni_uloz('ee000000-0000-4000-8000-00000000000a', null, 'vypnuto', 'playground', null)$$),
  'EET nastavuje majitel nebo správce servisu.', '10 cizí servis EET servisu A nezmění');
select testy.rovno(testy.chyba($$select public.eet_jednotka_uloz((select id from public.eet_nastaveni where eic = 'CZ683555118'), 'ee000000-0000-4000-8000-0000000000b1', '31')$$),
  'Pobočka nepatří servisu.', '10 jednotka na cizí pobočku nejde');
select testy.rovno(testy.chyba($$select public.pokladna_zaplatit('ee000000-0000-4000-8000-0000000000cb', 'zaloha', 500, 'cash', 'ee000000-0000-4000-8000-0000000000db', null, 0, null, 'ee000000-0000-4000-8000-000000000a01')$$),
  'Pohyb nenalezen.', '10 cizí idempotenční klíč nevrátí pohyb servisu A');
select testy.rovno((select count(*)::int from public.eet_trzby), 1, '10 servis B vidí jen svou tržbu');
select testy.rovno(testy.chyba($$select public.pokladna_vratit((select id from public.pokladna_pohyby where klic = 'ee000000-0000-4000-8000-000000000a02'), 1)$$) is not null, true,
  '10 cizí servis nevrací platby servisu A');

reset role;
select testy.rovno((select count(*)::int from public.eet_trzby where service_id = 'ee000000-0000-4000-8000-00000000000b'), 1, '10 tržba B patří B');
select testy.rovno(public.eet_cas('2027-01-09 15:45:36.7+00'), '2027-01-09T16:45:36+01:00', '11 čas v zimě +01:00');
select testy.rovno(public.eet_cas('2027-06-09 03:25:28+00'), '2027-06-09T05:25:28+02:00', '11 čas v létě +02:00');

rollback;
