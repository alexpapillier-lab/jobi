-- Testy migrace 20270112100000_zakaznici_slouceni_export_stitky.sql
-- (customer_tags, customer_tag_links, zakaznik_slouceni_nahled,
-- zakaznik_sloucit, zakaznici_export).
--
-- Běží proti LOKÁLNÍ databázi se všemi migracemi, NIKDY proti produkci
-- (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1).
-- Vše v transakci s rollbackem. Data jsou vymyšlená.
--
-- Hlídá:
--   - izolaci servisů (cizí štítky nečte, cizí kartu nesloučí ani neoštítkuje,
--     cizí servis neexportuje),
--   - právo „Správa zákazníků“ (štítky a sloučení), u přesunu zakázek
--     i právo upravovat zakázky,
--   - export jen pro vlastníka a správce (člen ani s právem na zákazníky ne),
--   - že sloučení přesune zakázky, faktury, reklamace, žádosti o recenzi,
--     historii i štítky, ponechá vybraná pole, zapíše do historie kdo a kdy,
--     převezme odvolání SMS souhlasů a smaže zdrojovou kartu – vše naráz.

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
grant execute on all functions in schema testy to authenticated, anon;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000e601', 'zk-vlastnik@example.com'),
  ('00000000-0000-0000-0000-00000000e602', 'zk-spravce@example.com'),
  ('00000000-0000-0000-0000-00000000e603', 'zk-recepce@example.com'),
  ('00000000-0000-0000-0000-00000000e604', 'zk-technik@example.com'),
  ('00000000-0000-0000-0000-00000000e605', 'zk-jen-zakaznici@example.com'),
  ('00000000-0000-0000-0000-00000000e606', 'zk-cizi@example.com')
on conflict do nothing;

set client_min_messages = notice;

begin;

-- ── Data ─────────────────────────────────────────────────────────────────
-- Servis A: O vlastník, D správce, R člen se zákazníky i zakázkami,
--   T člen bez práva na zákazníky, J člen jen se zákazníky.
-- Servis B: vlastník C, karta KB, štítek SB.
-- Karty A: K1 (cíl, +420700000001), K2 (zdroj, +420700000002), K3 (bez čísla).
set local session_replication_role = replica;
insert into public.services (id, name, active) values
  ('e6000000-0000-4000-8000-00000000000a', 'Zákazníci test A', true),
  ('e6000000-0000-4000-8000-00000000000b', 'Zákazníci test B', true);
insert into public.service_entitlements (service_id, module, zdroj) values
  ('e6000000-0000-4000-8000-00000000000a', 'access', 'rucne'),
  ('e6000000-0000-4000-8000-00000000000b', 'access', 'rucne');
insert into public.service_memberships (service_id, user_id, role, capabilities) values
  ('e6000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-00000000e601', 'owner', '{}'::jsonb),
  ('e6000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-00000000e602', 'admin', '{}'::jsonb),
  ('e6000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-00000000e603', 'member',
     '{"can_manage_customers": true, "can_manage_tickets_basic": true}'::jsonb),
  ('e6000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-00000000e604', 'member',
     '{"can_manage_customers": false, "can_manage_tickets_basic": true}'::jsonb),
  ('e6000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-00000000e605', 'member',
     '{"can_manage_customers": true, "can_manage_tickets_basic": false}'::jsonb),
  ('e6000000-0000-4000-8000-00000000000b', '00000000-0000-0000-0000-00000000e606', 'owner', '{}'::jsonb);
insert into public.customers (id, service_id, name, phone, phone_norm, email, note, info, company, neposilat_zadost_o_recenzi) values
  ('e6000000-0000-4000-8000-0000000000c1', 'e6000000-0000-4000-8000-00000000000a', 'Testovací Novák', '+420 700 000 001', '+420700000001', null, 'Poznámka cíle', null, null, false),
  ('e6000000-0000-4000-8000-0000000000c2', 'e6000000-0000-4000-8000-00000000000a', 'T. Novák', '+420 700 000 002', '+420700000002', 'novak@example.com', 'Poznámka zdroje', 'Info zdroje', 'Novák s.r.o.', true),
  ('e6000000-0000-4000-8000-0000000000c3', 'e6000000-0000-4000-8000-00000000000a', 'Bez Čísla', null, null, null, null, null, null, false),
  ('e6000000-0000-4000-8000-0000000000cb', 'e6000000-0000-4000-8000-00000000000b', 'Cizí Zákazník', '+420700000009', '+420700000009', null, null, null, null, false);
insert into public.tickets (id, service_id, code, customer_id) values
  ('e6000000-0000-4000-8000-0000000000d1', 'e6000000-0000-4000-8000-00000000000a', 'ZK-T1', 'e6000000-0000-4000-8000-0000000000c2'),
  ('e6000000-0000-4000-8000-0000000000d2', 'e6000000-0000-4000-8000-00000000000a', 'ZK-T2', 'e6000000-0000-4000-8000-0000000000c2'),
  ('e6000000-0000-4000-8000-0000000000d3', 'e6000000-0000-4000-8000-00000000000a', 'ZK-T3', 'e6000000-0000-4000-8000-0000000000c1'),
  ('e6000000-0000-4000-8000-0000000000db', 'e6000000-0000-4000-8000-00000000000b', 'ZK-TB', 'e6000000-0000-4000-8000-0000000000cb');
insert into public.invoices (id, service_id, number, customer_id) values
  ('e6000000-0000-4000-8000-0000000000f1', 'e6000000-0000-4000-8000-00000000000a', 'ZK-F1', 'e6000000-0000-4000-8000-0000000000c2');
insert into public.warranty_claims (id, service_id, code, customer_id) values
  ('e6000000-0000-4000-8000-0000000000a1', 'e6000000-0000-4000-8000-00000000000a', 'ZK-R1', 'e6000000-0000-4000-8000-0000000000c2');
insert into public.zadosti_o_recenzi (service_id, customer_id, kanal) values
  ('e6000000-0000-4000-8000-00000000000a', 'e6000000-0000-4000-8000-0000000000c2', 'sms');
insert into public.customer_history (customer_id, service_id, change_type, diff) values
  ('e6000000-0000-4000-8000-0000000000c2', 'e6000000-0000-4000-8000-00000000000a', 'update', '{}'::jsonb);
insert into public.customer_tags (id, service_id, name, color) values
  ('e6000000-0000-4000-8000-0000000000bb', 'e6000000-0000-4000-8000-00000000000b', 'Cizí štítek', 'modra');
-- Zdrojové číslo odvolalo marketing i servisní SMS; ponechané číslo marketing povolilo.
insert into public.sms_souhlasy (service_id, customer_phone, druh, udelen, zpusob, zneni) values
  ('e6000000-0000-4000-8000-00000000000a', '+420700000001', 'marketing', true, 'karta_zakaznika', 'Souhlas s novinkami'),
  ('e6000000-0000-4000-8000-00000000000a', '+420700000002', 'marketing', false, 'sms_stop', null),
  ('e6000000-0000-4000-8000-00000000000a', '+420700000002', 'servisni', false, 'sms_stop', null);
set local session_replication_role = origin;

set local role authenticated;

-- ── 1) Štítky: právo a izolace ───────────────────────────────────────────
select testy.prihlas('00000000-0000-0000-0000-00000000e603');
insert into public.customer_tags (id, service_id, name, color) values
  ('e6000000-0000-4000-8000-0000000000b1', 'e6000000-0000-4000-8000-00000000000a', 'VIP', 'zluta'),
  ('e6000000-0000-4000-8000-0000000000b2', 'e6000000-0000-4000-8000-00000000000a', 'Firma', 'modra');
insert into public.customer_tag_links (customer_id, tag_id, service_id) values
  ('e6000000-0000-4000-8000-0000000000c2', 'e6000000-0000-4000-8000-0000000000b1', 'e6000000-0000-4000-8000-00000000000a'),
  ('e6000000-0000-4000-8000-0000000000c2', 'e6000000-0000-4000-8000-0000000000b2', 'e6000000-0000-4000-8000-00000000000a'),
  ('e6000000-0000-4000-8000-0000000000c1', 'e6000000-0000-4000-8000-0000000000b1', 'e6000000-0000-4000-8000-00000000000a');
select testy.rovno((select count(*)::int from public.customer_tags), 2, '1 člen se Správou zákazníků založí štítky a vidí jen svoje');
select testy.rovno(testy.chyba($$insert into public.customer_tags (service_id, name) values ('e6000000-0000-4000-8000-00000000000a', ' vip ')$$) like '%customer_tags_nazev_uq%', true,
  '1 stejný název štítku podruhé (bez ohledu na velikost a mezery) neprojde');
select testy.rovno(testy.chyba($$insert into public.customer_tags (service_id, name, color) values ('e6000000-0000-4000-8000-00000000000a', 'X', 'neonova')$$) is not null, true,
  '1 neznámá barva neprojde');
select testy.rovno(testy.chyba($$insert into public.customer_tag_links (customer_id, tag_id, service_id) values
  ('e6000000-0000-4000-8000-0000000000c3', 'e6000000-0000-4000-8000-0000000000bb', 'e6000000-0000-4000-8000-00000000000a')$$),
  'Štítek nebo zákazník nepatří do tohoto servisu.', '1 cizí štítek na vlastní kartu nejde');
select testy.rovno(testy.chyba($$insert into public.customer_tag_links (customer_id, tag_id, service_id) values
  ('e6000000-0000-4000-8000-0000000000cb', 'e6000000-0000-4000-8000-0000000000b1', 'e6000000-0000-4000-8000-00000000000a')$$),
  'Štítek nebo zákazník nepatří do tohoto servisu.', '1 vlastní štítek na cizí kartu nejde');
select testy.rovno(testy.chyba($$insert into public.customer_tags (service_id, name) values ('e6000000-0000-4000-8000-00000000000b', 'Podvrh')$$) is not null, true,
  '1 štítek do cizího servisu nejde založit');

select testy.prihlas('00000000-0000-0000-0000-00000000e604');
select testy.rovno((select count(*)::int from public.customer_tag_links), 3, '1 technik štítky čte');
select testy.rovno(testy.chyba($$insert into public.customer_tags (service_id, name) values ('e6000000-0000-4000-8000-00000000000a', 'Technikův')$$) is not null, true,
  '1 technik bez Správy zákazníků štítek nezaloží');
update public.customer_tags set color = 'cervena' where id = 'e6000000-0000-4000-8000-0000000000b1';
delete from public.customer_tag_links where tag_id = 'e6000000-0000-4000-8000-0000000000b1';
select testy.rovno((select color || ':' || (select count(*) from public.customer_tag_links) from public.customer_tags where id = 'e6000000-0000-4000-8000-0000000000b1'),
  'zluta:3', '1 technik štítek nezmění a nesundá');

select testy.prihlas('00000000-0000-0000-0000-00000000e606');
select testy.rovno((select count(*)::int from public.customer_tags), 1, '1 cizí vlastník vidí jen svůj štítek');
select testy.rovno((select count(*)::int from public.customer_tag_links), 0, '1 cizí vlastník nevidí přiřazení servisu A');
delete from public.customer_tags where id = 'e6000000-0000-4000-8000-0000000000b1';
reset role;
select testy.rovno((select count(*)::int from public.customer_tags where id = 'e6000000-0000-4000-8000-0000000000b1'), 1, '1 cizí vlastník štítek A nesmaže');
set local role authenticated;

-- ── 2) Sloučení: kdo smí ─────────────────────────────────────────────────
select testy.prihlas('00000000-0000-0000-0000-00000000e604');
select testy.rovno(testy.chyba($$select public.zakaznik_sloucit('e6000000-0000-4000-8000-00000000000a',
  'e6000000-0000-4000-8000-0000000000c1', 'e6000000-0000-4000-8000-0000000000c2')$$),
  'Nemáte oprávnění „Správa zákazníků“.', '2 technik bez Správy zákazníků nesloučí');
select testy.rovno(testy.chyba($$select public.zakaznik_slouceni_nahled('e6000000-0000-4000-8000-00000000000a',
  'e6000000-0000-4000-8000-0000000000c1', 'e6000000-0000-4000-8000-0000000000c2')$$),
  'Nemáte oprávnění „Správa zákazníků“.', '2 technik ani náhled nedostane');

select testy.prihlas('00000000-0000-0000-0000-00000000e605');
select testy.rovno(testy.chyba($$select public.zakaznik_sloucit('e6000000-0000-4000-8000-00000000000a',
  'e6000000-0000-4000-8000-0000000000c1', 'e6000000-0000-4000-8000-0000000000c2')$$),
  'Sloučení přesouvá zakázky – potřebujete i oprávnění upravovat zakázky.', '2 člen bez práva na zakázky nepřesune zakázky');
-- Karta bez zakázek se sloučit dá (K3 → K1), ověřeno níž až po hlavním sloučení.

select testy.prihlas('00000000-0000-0000-0000-00000000e606');
select testy.rovno(testy.chyba($$select public.zakaznik_sloucit('e6000000-0000-4000-8000-00000000000a',
  'e6000000-0000-4000-8000-0000000000c1', 'e6000000-0000-4000-8000-0000000000c2')$$),
  'Zákazník nenalezen', '2 cizí vlastník do servisu A nesáhne');
select testy.rovno(testy.chyba($$select public.zakaznik_sloucit('e6000000-0000-4000-8000-00000000000b',
  'e6000000-0000-4000-8000-0000000000cb', 'e6000000-0000-4000-8000-0000000000c2')$$),
  'Zákazník nenalezen', '2 cizí vlastník si kartu A do svého servisu nepřitáhne');

select testy.prihlas('00000000-0000-0000-0000-00000000e603');
select testy.rovno(testy.chyba($$select public.zakaznik_sloucit('e6000000-0000-4000-8000-00000000000a',
  'e6000000-0000-4000-8000-0000000000c1', 'e6000000-0000-4000-8000-0000000000cb')$$),
  'Zákazník nenalezen', '2 kartu jiného servisu nejde přisloučit');
select testy.rovno(testy.chyba($$select public.zakaznik_sloucit('e6000000-0000-4000-8000-00000000000a',
  'e6000000-0000-4000-8000-0000000000c1', 'e6000000-0000-4000-8000-0000000000c1')$$),
  'Vyberte dvě různé karty zákazníka.', '2 karta sama se sebou ne');
select testy.rovno(testy.chyba($$select public.zakaznik_sloucit('e6000000-0000-4000-8000-00000000000a',
  'e6000000-0000-4000-8000-0000000000c1', 'e6000000-0000-4000-8000-0000000000c2', '{"heslo": "cil"}')$$),
  'Neznámé pole heslo', '2 neznámé pole neprojde');

-- Náhled.
select testy.rovno((select public.zakaznik_slouceni_nahled('e6000000-0000-4000-8000-00000000000a',
  'e6000000-0000-4000-8000-0000000000c1', 'e6000000-0000-4000-8000-0000000000c2')->'zdroj'),
  '{"zakazky": 2, "faktury": 1, "reklamace": 1, "zadosti_o_recenzi": 1, "historie": 1, "stitky": 2}'::jsonb,
  '2 náhled spočítá, co se přesune');

-- Souhrnnou fakturu a B2B má jen mizející karta.
reset role;
update public.customers set souhrnna_faktura_mesicne = true, b2b = true where id = 'e6000000-0000-4000-8000-0000000000c2';
set local role authenticated;

-- ── 3) Sloučení K2 → K1 ──────────────────────────────────────────────────
-- Jméno a telefon z cíle, e-mail a firma ze zdroje (cíl je nemá), poznámky obě.
select public.zakaznik_sloucit('e6000000-0000-4000-8000-00000000000a',
  'e6000000-0000-4000-8000-0000000000c1', 'e6000000-0000-4000-8000-0000000000c2',
  '{"name": "cil", "phone": "cil", "note": "oba"}');

reset role;
select testy.rovno((select count(*)::int from public.customers where id = 'e6000000-0000-4000-8000-0000000000c2'), 0, '3 zdrojová karta je smazaná');
select testy.rovno((select count(*)::int from public.tickets where customer_id = 'e6000000-0000-4000-8000-0000000000c1'), 3, '3 zakázky zdroje jsou na cíli');
select testy.rovno((select customer_id from public.invoices where id = 'e6000000-0000-4000-8000-0000000000f1'), 'e6000000-0000-4000-8000-0000000000c1'::uuid, '3 faktura je na cíli');
select testy.rovno((select customer_id from public.warranty_claims where id = 'e6000000-0000-4000-8000-0000000000a1'), 'e6000000-0000-4000-8000-0000000000c1'::uuid, '3 reklamace je na cíli');
select testy.rovno((select count(*)::int from public.zadosti_o_recenzi where customer_id = 'e6000000-0000-4000-8000-0000000000c1'), 1, '3 žádost o recenzi je na cíli');
select testy.rovno((select count(*)::int from public.customer_tag_links where customer_id = 'e6000000-0000-4000-8000-0000000000c1'), 2, '3 štítky sjednocené bez zdvojení');
select testy.rovno((select name || '|' || phone_norm || '|' || email || '|' || company || '|' || neposilat_zadost_o_recenzi::text
  from public.customers where id = 'e6000000-0000-4000-8000-0000000000c1'),
  'Testovací Novák|+420700000001|novak@example.com|Novák s.r.o.|true', '3 pole: jméno a telefon z cíle, e-mail a firma ze zdroje, odmítnutí recenzí zůstává');
select testy.rovno((select souhrnna_faktura_mesicne and b2b from public.customers where id = 'e6000000-0000-4000-8000-0000000000c1'), true, '3 souhrnná faktura a B2B se neztratí');
select testy.rovno((select note from public.customers where id = 'e6000000-0000-4000-8000-0000000000c1'),
  E'Poznámka cíle\n\nPoznámka zdroje\n\nDalší telefon (sloučená karta): +420 700 000 002', '3 poznámky spojené a druhé číslo zapsané');
select testy.rovno((select change_type || ':' || changed_by::text || ':' || (diff->'slouceno_z'->>'id') || ':' || (diff->'presunuto'->>'zakazky')
  from public.customer_history where customer_id = 'e6000000-0000-4000-8000-0000000000c1' and change_type = 'merge'),
  'merge:00000000-0000-0000-0000-00000000e603:e6000000-0000-4000-8000-0000000000c2:2', '3 historie: kdo sloučil, odkud a co se přesunulo');
select testy.rovno((select count(*)::int from public.customer_history where customer_id = 'e6000000-0000-4000-8000-0000000000c1'), 2, '3 historie zdroje je na cíli');
-- Odvolání ze zdrojového čísla platí i pro ponechané číslo.
select testy.rovno((select string_agg(druh || '=' || udelen::text, ',' order by druh) from (
    select distinct on (druh) druh, udelen from public.sms_souhlasy
     where service_id = 'e6000000-0000-4000-8000-00000000000a' and customer_phone = '+420700000001'
     order by druh, poradi desc) x),
  'marketing=false,servisni=false', '3 odvolání marketingu i servisních SMS převzaté na ponechané číslo');
select testy.rovno((select count(*)::int from public.customers where id = 'e6000000-0000-4000-8000-0000000000cb'), 1, '3 karta servisu B beze změny');
select testy.rovno((select customer_id from public.tickets where id = 'e6000000-0000-4000-8000-0000000000db'), 'e6000000-0000-4000-8000-0000000000cb'::uuid, '3 zakázka servisu B beze změny');

-- Telefon ze zdroje: K3 (bez čísla) jako cíl, K1 jako zdroj → číslo přejde
-- (unikátní číslo v servisu nevadí, zdroj se maže dřív). Člen bez práva na
-- zakázky to nesmí (K1 má zakázky), vlastník ano.
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-00000000e601');
select public.zakaznik_sloucit('e6000000-0000-4000-8000-00000000000a',
  'e6000000-0000-4000-8000-0000000000c3', 'e6000000-0000-4000-8000-0000000000c1', '{}');
reset role;
select testy.rovno((select name || '|' || phone_norm from public.customers where id = 'e6000000-0000-4000-8000-0000000000c3'),
  'Bez Čísla|+420700000001', '3 prázdný telefon cíle se doplní ze zdroje');

-- ── 4) Export ────────────────────────────────────────────────────────────
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-00000000e603');
select testy.rovno(testy.chyba($$select * from public.zakaznici_export('e6000000-0000-4000-8000-00000000000a')$$),
  'Export zákazníků smí jen vlastník nebo správce servisu.', '4 člen ani se Správou zákazníků neexportuje');
select testy.prihlas('00000000-0000-0000-0000-00000000e606');
select testy.rovno(testy.chyba($$select * from public.zakaznici_export('e6000000-0000-4000-8000-00000000000a')$$),
  'Export zákazníků smí jen vlastník nebo správce servisu.', '4 cizí vlastník neexportuje servis A');
select testy.prihlas('00000000-0000-0000-0000-00000000e602');
select testy.rovno((select string_agg(jmeno || ':' || coalesce(stitky, '') || ':' || pocet_zakazek || ':' || celkem, ';') from public.zakaznici_export('e6000000-0000-4000-8000-00000000000a')),
  'Bez Čísla:Firma, VIP:3:1', '4 správce exportuje svůj servis se štítky, počtem zakázek a celkem');
select testy.prihlas('00000000-0000-0000-0000-00000000e601');
select testy.rovno((select count(*)::int from public.zakaznici_export('e6000000-0000-4000-8000-00000000000a')), 1, '4 vlastník exportuje');

reset role;
set local role anon;
select testy.rovno(testy.chyba($$select * from public.zakaznici_export('e6000000-0000-4000-8000-00000000000a')$$) like '%permission denied%', true,
  '4 anonym funkci nezavolá');
select testy.rovno(testy.chyba($$select public.zakaznik_sloucit('e6000000-0000-4000-8000-00000000000a',
  'e6000000-0000-4000-8000-0000000000c3', 'e6000000-0000-4000-8000-0000000000cb')$$) like '%permission denied%', true,
  '4 anonym nesloučí');
select testy.rovno(testy.chyba($$select * from public.customer_tags$$) like '%permission denied%', true, '4 anonym štítky nečte');

rollback;
