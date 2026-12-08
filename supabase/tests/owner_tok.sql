-- Integrační test Owner 2.0: jeden souvislý průchod majitele Jobi (bod 35 zadání,
-- jobi-interni:docs/OWNER_2_ZADANI_E5-8.md). Kroky 1–19 navazují na sebe – každý pracuje s daty
-- předchozích (zájemce → servis → tarif → nárok → platby → faktura → provize → náklady
-- → ekonomika → CRM → diagnostika → incident → audit → negativní scénáře).
--
-- Jen LOKÁLNÍ / čistá databáze, nikdy produkce. Vše v jedné transakci s ROLLBACK.
-- Edge funkce se nevolají (žádné e-maily, SMS ani odeslané faktury): místo edge funkcí
-- se zapisuje stejně jako ony (service_role), co dělá klient, jde přes RPC/RLS jako root.
--   PGPORT_TEST=55448 SQL_TESTY=1 bash scripts/test-migrace-na-cisto.sh
--   nebo: psql -d <lokalni_db> -f supabase/tests/owner_tok.sql
-- Výsledky a pokrytí: jobi-interni:docs/OWNER_2_TESTY.md.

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
-- Odmítnuto oprávněním: 42501 (permission denied, RLS, „Jen majitel“), nebo zápis přes RLS nic nezměnil.
create or replace function testy.odmitnuto(p_sql text, p_popis text) returns void language plpgsql as $$
declare n bigint;
begin
  begin
    execute p_sql;
    get diagnostics n = row_count;
  exception when others then
    if sqlstate = '42501' or sqlerrm ~* '(permission denied|row-level security|Jen majitel)' then raise notice 'ok  %', p_popis; return; end if;
    raise exception 'FAIL %: čekal jsem odmítnutí oprávněním, přišla „%“ (%)', p_popis, sqlerrm, sqlstate;
  end;
  if p_sql ~* '^\s*(update|delete)' and n = 0 then raise notice 'ok  % (RLS: 0 řádků)', p_popis; return; end if;
  raise exception 'FAIL %: mělo být odmítnuto, prošlo (% řádků).', p_popis, n;
end $$;
-- Čtení: buď permission denied, nebo 0 řádků přes RLS.
create or replace function testy.necte(p_tabulka text, p_popis text) returns void language plpgsql as $$
declare n bigint;
begin
  begin execute format('select count(*) from %s', p_tabulka) into n;
  exception when insufficient_privilege then raise notice 'ok  % (permission denied)', p_popis; return;
  end;
  if n <> 0 then raise exception 'FAIL %: vidí % řádků z %', p_popis, n, p_tabulka; end if;
  raise notice 'ok  % (0 řádků)', p_popis;
end $$;
-- Nastavuje obě podoby JWT (claims i claim.role/sub): skript test-migrace-na-cisto.sh pouští
-- testy s PGOPTIONS request.jwt.claim.role=service_role a auth.role() dává claim.role přednost –
-- bez přepsání by „klient“ prošel kontrolami jako backend.
create or replace function testy.jako(p_uzivatel uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uzivatel, 'role', 'authenticated', 'email', 'tok@test.local')::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', p_uzivatel::text, true);
end $$;
create or replace function testy.anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('request.jwt.claim.role', 'anon', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;
create or replace function testy.server() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;
grant usage on schema testy to authenticated, anon;
grant execute on all functions in schema testy to authenticated, anon;

-- Sdílené hodnoty mezi kroky (id zájemce, faktury…) – temp tabulka čitelná i pod rolí authenticated.
create temp table tok (klic text primary key, hodnota text);
grant select, insert, update on tok to authenticated;
create or replace function pg_temp.v(p text) returns text language sql as $$ select hodnota from tok where klic = p $$;

-- ── Lidé ───────────────────────────────────────────────────────────────────
-- a1 = majitel Jobi (root), b1 = vlastník servisu, c1 = admin servisu, d1 = běžný člen, e1 = cizí uživatel.
insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-0000000000a1', 'root@test.local'),
 ('70c00000-0000-4000-8000-0000000000b1', 'tok-vlastnik@test.local'),
 ('70c00000-0000-4000-8000-0000000000c1', 'tok-admin@test.local'),
 ('70c00000-0000-4000-8000-0000000000d1', 'tok-clen@test.local'),
 ('70c00000-0000-4000-8000-0000000000e1', 'tok-cizi@test.local')
on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1')
on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.platby_prijem (id, ucet) values (true, '123456789/0100') on conflict (id) do update set ucet = excluded.ucet;

-- ════════════════════════════════════════════════════════════════════════
-- 1. Zájemce v CRM
-- ════════════════════════════════════════════════════════════════════════
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
insert into tok select 'zajemce', public.crm_zajemce_uloz(null,
  '{"nazev":"Tok Mobil Servis","ico":"87654321","zdroj":"doporuceni","hodnota_mesicne":1490,"dalsi_krok":"Ukázka Jobi","kontakt":{"jmeno":"Eva Testová","email":"eva@example.cz"}}',
  null, false, 'tok-zajemce-0001') ->> 'id';
select testy.rovno((select count(*)::int from public.crm_zajemci where id = pg_temp.v('zajemce')::uuid and faze = 'novy'), 1, '1 zájemce založen ve fázi Nový');
select testy.rovno((select count(*)::int from public.crm_kontakty where zajemce_id = pg_temp.v('zajemce')::uuid and hlavni), 1, '1 zájemce má hlavní kontakt');
select testy.rovno((public.crm_zajemce_uloz(null, '{"nazev":"Tok Mobil Servis","ico":"87654321"}', null, false, 'tok-zajemce-0001') ->> 'opakovani')::boolean, true, '1 dvojklik (stejný klíč) nezaloží druhého zájemce');
select testy.rovno((public.crm_zajemce_uloz(pg_temp.v('zajemce')::uuid, '{"faze":"zkusebni"}', 1, false, 'tok-zajemce-0002') ->> 'verze')::int, 2, '1 posun do fáze Zkušební období');
reset role;

-- ════════════════════════════════════════════════════════════════════════
-- 2. Testovací servis (jako edge invite_create/stock: services + členství, bez e-mailu)
-- ════════════════════════════════════════════════════════════════════════
insert into public.services (id, name) values ('70c00000-0000-4000-8000-000000000001', 'Tok Mobil Servis');
insert into public.service_memberships (service_id, user_id, role) values
 ('70c00000-0000-4000-8000-000000000001', '70c00000-0000-4000-8000-0000000000b1', 'owner'),
 ('70c00000-0000-4000-8000-000000000001', '70c00000-0000-4000-8000-0000000000c1', 'admin'),
 ('70c00000-0000-4000-8000-000000000001', '70c00000-0000-4000-8000-0000000000d1', 'member');
select testy.rovno((select count(*)::int from public.service_memberships where service_id = '70c00000-0000-4000-8000-000000000001' and user_id = public.root_owner_id() and skryty), 1, '2 root je skrytým členem nového servisu (trigger)');

-- ════════════════════════════════════════════════════════════════════════
-- 3. Propojení zájemce se servisem
-- ════════════════════════════════════════════════════════════════════════
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno((public.crm_zajemce_propojit(pg_temp.v('zajemce')::uuid, '70c00000-0000-4000-8000-000000000001', 'tok-propoj-0001') ->> 'ok')::boolean, true, '3 zájemce propojen se servisem');
select testy.rovno((select service_id::text from public.crm_zajemci where id = pg_temp.v('zajemce')::uuid), '70c00000-0000-4000-8000-000000000001', '3 zájemce nese vazbu na servis');
select testy.rovno((select zdroj from public.crm_zakaznici where service_id = '70c00000-0000-4000-8000-000000000001'), 'doporuceni', '3 CRM profil servisu převzal zdroj zájemce');
select testy.rovno((select count(*)::int from public.service_entitlements where service_id = '70c00000-0000-4000-8000-000000000001'), 0, '3 propojení nezměnilo nároky');

-- ════════════════════════════════════════════════════════════════════════
-- 4. Tarif (platby_nastaveni přes RLS jako klient ulozPredplatne + audit predplatne.*)
-- ════════════════════════════════════════════════════════════════════════
insert into public.platby_nastaveni (service_id, tarif, cena_mesicne, aktivni, rocne, doplnky)
values ('70c00000-0000-4000-8000-000000000001', 'starter', 789, true, false, '{web}');
select testy.rovno(public.owner_audit_zapis('70c00000-0000-4000-8000-000000000001', 'predplatne.zmena', null,
  '{"tarif":"starter","cena_mesicne":789,"doplnky":["web"]}', 'Nový zákazník z CRM', 'tok-tarif-00001') is not null, true, '4 změna předplatného zapsaná do auditu');
select testy.rovno((select array_agg(cena_mesicne order by id) from public.platby_ceny where service_id = '70c00000-0000-4000-8000-000000000001'), array[789]::numeric[], '4 historie cen má snímek nového předplatného');
-- Úprava ceny (např. sleva) = nový snímek, starý zůstává.
update public.platby_nastaveni set cena_mesicne = 990, doplnky = '{web}', pobocky_navic = 0, sms_balicky = 0 where service_id = '70c00000-0000-4000-8000-000000000001';
select testy.rovno((select array_agg(cena_mesicne order by id) from public.platby_ceny where service_id = '70c00000-0000-4000-8000-000000000001'), array[789, 990]::numeric[], '4 změna ceny = druhý snímek');

-- ════════════════════════════════════════════════════════════════════════
-- 5. Aktivace a konfigurace modulu (zápis jako edge entitlements-manage, audit narok.grant, skupina flagů)
-- ════════════════════════════════════════════════════════════════════════
reset role;
select testy.server();
insert into public.service_entitlements (service_id, module, active, valid_until, note, quota, zdroj, updated_at)
values ('70c00000-0000-4000-8000-000000000001', 'sms', true, null, 'Zkušební SMS pro tok', 200, 'rucne', now())
on conflict (service_id, module) do update set active = true, quota = excluded.quota, zdroj = 'rucne', updated_at = now();
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno(public.owner_audit_zapis('70c00000-0000-4000-8000-000000000001', 'narok.grant', null,
  '{"module":"sms","quota":200,"api_key":"tajne-123","nastaveni":{"token":"xyz","limit":200}}', 'Aktivace SMS', 'tok-narok-00001') is not null, true, '5 udělení nároku zapsané do auditu');
select testy.rovno((select nove from public.owner_audit where klic = 'tok-narok-00001'), '{"module":"sms","quota":200,"nastaveni":{"limit":200}}'::jsonb, '5 audit nároku bez tajemství (i vnořených)');
select testy.rovno((public.owner_flag_skupina('70c00000-0000-4000-8000-000000000001', 'beta', 'tok-skupina-0001') ->> 'ok')::boolean, true, '5 konfigurace: servis zařazen do beta skupiny funkcí');
select testy.ma_selhat($$select public.owner_audit_zapis('70c00000-0000-4000-8000-000000000001', 'crm_zakaznik.vztah', null, '{}', null, null)$$, 'sem nepatří', '5 klient nepodvrhne CRM záznam přes obecný audit');
reset role;
set local role authenticated;
select testy.jako('70c00000-0000-4000-8000-0000000000d1');
select testy.rovno(public.ma_modul('70c00000-0000-4000-8000-000000000001', 'sms'), true, '5 člen servisu vidí aktivní nárok SMS');
reset role;

-- ════════════════════════════════════════════════════════════════════════
-- 6. Evidence platby (klient: insert do platby jako root) + oprava s důvodem
-- ════════════════════════════════════════════════════════════════════════
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
insert into public.platby (service_id, obdobi, castka, zaplaceno_at, poznamka) values ('70c00000-0000-4000-8000-000000000001', '2026-10', 990, '2026-10-05 10:00+02', null);
select testy.rovno((select akce || ':' || zdroj from public.platby_audit where service_id = '70c00000-0000-4000-8000-000000000001' and obdobi = '2026-10'), 'vlozeni:tabulka', '6 zápis platby je v auditu plateb');
select testy.rovno((public.owner_oprav_platbu('70c00000-0000-4000-8000-000000000001', '2026-10', 900, '2026-10-06', 'Servis poslal 900 Kč (výpis)', 'tok-oprava-0001') ->> 'ok')::boolean, true, '6 oprava platby s důvodem');
select testy.rovno((select castka from public.platby where service_id = '70c00000-0000-4000-8000-000000000001' and obdobi = '2026-10'), 900::numeric, '6 částka opravena');
select testy.rovno((select (puvodni ->> 'castka') || '>' || (nove ->> 'castka') || '|' || duvod from public.platby_audit where klic = 'tok-oprava-0001'), '990>900|Servis poslal 900 Kč (výpis)', '6 audit opravy: původní, nová, důvod');

-- ════════════════════════════════════════════════════════════════════════
-- 7. Částečná platba a její oprava
-- ════════════════════════════════════════════════════════════════════════
select testy.rovno((public.owner_platba_cast('70c00000-0000-4000-8000-000000000001', '2026-11', 500, '2026-11-05', 'První část', 'tok-cast-00001') ->> 'zbyva')::numeric, 490::numeric, '7 první část 500 – zbývá 490');
select testy.rovno((public.owner_platba_cast('70c00000-0000-4000-8000-000000000001', '2026-11', 200, '2026-11-10', 'Omyl – jiný servis', 'tok-cast-00002') ->> 'zaplaceno')::boolean, false, '7 chybná část 200');
select testy.rovno((select (public.owner_platba_cast_zrus(id, 'Platba patřila jinému servisu') ->> 'ok')::boolean from public.platby_casti where klic = 'tok-cast-00002'), true, '7 oprava: chybná část zrušena s důvodem');
select testy.rovno((select count(*)::int from public.platby where service_id = '70c00000-0000-4000-8000-000000000001' and obdobi = '2026-11'), 0, '7 po zrušení měsíc stále nezaplacený');
select testy.rovno((public.owner_platba_cast('70c00000-0000-4000-8000-000000000001', '2026-11', 490, '2026-11-20', 'Doplatek', 'tok-cast-00003') ->> 'zaplaceno')::boolean, true, '7 doplatek 490 uzavře měsíc');
select testy.rovno((select castka || '|' || poznamka from public.platby where service_id = '70c00000-0000-4000-8000-000000000001' and obdobi = '2026-11'), '990.00|Částečné platby (2)', '7 platba měsíce = součet platných částí (bez zrušené)');
select testy.rovno((select count(*)::int from public.platby_casti where service_id = '70c00000-0000-4000-8000-000000000001' and zruseno_at is null and uzavreno_platba_id is null), 0, '7 žádná otevřená část (nezapočte se podruhé)');

-- ════════════════════════════════════════════════════════════════════════
-- 8. Testovací faktura bez odeslání (jen DB: jobi_faktura_vystav, rozpis z triggeru)
-- ════════════════════════════════════════════════════════════════════════
insert into tok select 'faktura', (public.jobi_faktura_vystav('70c00000-0000-4000-8000-000000000001', '2026-12')).id::text;
select testy.rovno((select castka || '|' || stav || '|' || druh from public.jobi_faktury where id = pg_temp.v('faktura')::uuid), '990.00|vystavena|predplatne', '8 faktura za prosinec vystavena (nic se neodeslalo)');
select testy.rovno((select count(*)::int from public.jobi_faktury where id = pg_temp.v('faktura')::uuid and odeslano_at is null), 1, '8 faktura nemá čas odeslání');
select testy.rovno((select sum(castka) from public.jobi_faktury_rozpis where faktura_id = pg_temp.v('faktura')::uuid), 990::numeric, '8 rozpis faktury (trigger) dá součet = částka předplatného');
select testy.rovno((select string_agg(slozka || coalesce(':' || kod, ''), ' ' order by id) from public.jobi_faktury_rozpis where faktura_id = pg_temp.v('faktura')::uuid), 'tarif:starter doplnek:web uprava', '8 rozpis: tarif, doplněk Web, individuální úprava');
select testy.ma_selhat($$select public.jobi_faktura_vystav('70c00000-0000-4000-8000-000000000001', '2026-12')$$, 'už je faktura', '8 druhá faktura za stejný měsíc odmítnuta');

-- ════════════════════════════════════════════════════════════════════════
-- 9. Přijatá provize (ruční položka → vyúčtování → doložený příjem)
-- ════════════════════════════════════════════════════════════════════════
insert into public.provize_polozky (service_id, zakazka_kod, poradi, zaklad, sazba, provize, status)
values ('70c00000-0000-4000-8000-000000000001', 'RUCNI-TOK-1', 0, 0, null, 600, 'Ruční položka');
select testy.rovno((public.provize_vyuctuj('70c00000-0000-4000-8000-000000000001', 'Tok 11/2026') ->> 'pocet')::int, 1, '9 vyúčtování provize');
insert into tok select 'vyuctovani', id::text from public.provize_vyuctovani where service_id = '70c00000-0000-4000-8000-000000000001' and oznaceni = 'Tok 11/2026';
insert into public.provize_prijmy (vyuctovani_id, prijato, castka, zdroj, klic) values (pg_temp.v('vyuctovani')::bigint, '2026-12-03', 400, 'ucet', 'tok-provize-0001');
insert into public.provize_prijmy (vyuctovani_id, prijato, castka, zdroj, klic) values (pg_temp.v('vyuctovani')::bigint, '2026-12-04', 999, 'ucet', 'tok-provize-0002');
update public.provize_prijmy set zruseno_at = now(), zruseno_duvod = 'Překlep v částce' where klic = 'tok-provize-0002';
insert into public.provize_prijmy (vyuctovani_id, prijato, castka, zdroj, faktura_id, klic) values (pg_temp.v('vyuctovani')::bigint, '2026-12-05', 200, 'faktura', pg_temp.v('faktura')::uuid, 'tok-provize-0003');
select testy.rovno((select sum(castka) from public.provize_prijmy where vyuctovani_id = pg_temp.v('vyuctovani')::bigint and zruseno_at is null), 600::numeric, '9 doloženo 600 = součet vyúčtování (zrušený příjem se nepočítá)');
select testy.ma_selhat($$insert into public.provize_prijmy (vyuctovani_id, prijato, castka, zdroj, klic) select id, current_date, 400, 'ucet', 'tok-provize-0001' from public.provize_vyuctovani where oznaceni = 'Tok 11/2026'$$, 'duplicate', '9 stejný klíč = žádný druhý příjem');

-- ════════════════════════════════════════════════════════════════════════
-- 10. Náklad v cizí měně
-- ════════════════════════════════════════════════════════════════════════
insert into public.naklady_dodavatele (nazev) values ('Tok Twilio');
insert into public.naklady (kategorie_id, dodavatel_id, nazev, castka, mena, castka_czk, kurz, kurz_zdroj, kurz_datum, obdobi_od, obdobi_do, stav, uhrazeno, service_id, klic)
select k.id, d.id, 'SMS Tok servis', 40, 'EUR', 1004.00, 25.10, 'cnb', '2026-11-30', '2026-11-01', '2026-11-30', 'uhrazeny', '2026-12-01', '70c00000-0000-4000-8000-000000000001', 'tok-naklad-0001'
  from public.naklady_kategorie k, public.naklady_dodavatele d where k.kod = 'sms' and d.nazev = 'Tok Twilio';
select testy.rovno((select castka || ' ' || mena || ' = ' || castka_czk || ' Kč (' || kurz_zdroj || ')' from public.naklady where klic = 'tok-naklad-0001'), '40.00 EUR = 1004.00 Kč (cnb)', '10 náklad v EUR s korunovou částkou a zdrojem kurzu');
select testy.ma_selhat($$insert into public.naklady (kategorie_id, nazev, castka, mena, castka_czk, obdobi_od, obdobi_do) select id, 'USD bez kurzu', 10, 'USD', 240, '2026-11-01', '2026-11-30' from public.naklady_kategorie where kod = 'sms'$$, 'check', '10 cizí měna s Kč bez zdroje kurzu odmítnuta');
select testy.rovno((select akce from public.naklady_audit a join public.naklady n on n.id = a.naklad_id where n.klic = 'tok-naklad-0001'), 'vytvoren', '10 náklad je v auditu nákladů');

-- ════════════════════════════════════════════════════════════════════════
-- 11. Potvrzení pravidelného nákladu
-- ════════════════════════════════════════════════════════════════════════
insert into public.naklady_pravidelne (kategorie_id, nazev, perioda, castka, mena, dalsi_platba, service_id)
select id, 'Tok číslo Twilio', 'mesic', 2, 'USD', '2026-11-03', '70c00000-0000-4000-8000-000000000001' from public.naklady_kategorie where kod = 'sms';
select testy.rovno(public.naklady_pripravit_ocekavane('2026-11-30') >= 1, true, '11 z pravidelného nákladu vznikla očekávaná položka');
select testy.rovno((select stav || ':' || coalesce(castka_czk::text, '-') from public.naklady where nazev = 'Tok číslo Twilio' and obdobi_od = '2026-11-01'), 'ocekavany:-', '11 očekávaná položka není zaplacená ani v Kč');
update public.naklady set stav = 'uhrazeny', castka = 2, castka_czk = 47.10, kurz = 23.55, kurz_zdroj = 'banka', uhrazeno = '2026-11-04'
 where nazev = 'Tok číslo Twilio' and obdobi_od = '2026-11-01';
select testy.rovno((select stav || ':' || castka_czk from public.naklady where nazev = 'Tok číslo Twilio' and obdobi_od = '2026-11-01'), 'uhrazeny:47.10', '11 potvrzení: uhrazeno s částkou z výpisu');
select testy.rovno((select count(*)::int from public.naklady_audit a join public.naklady n on n.id = a.naklad_id where n.nazev = 'Tok číslo Twilio' and n.obdobi_od = '2026-11-01'), 2, '11 vytvoření i potvrzení jsou v auditu');
select testy.rovno(public.naklady_pripravit_ocekavane('2026-11-30'), 0, '11 opakovaná příprava potvrzenou položku nezdvojí');

-- ════════════════════════════════════════════════════════════════════════
-- 12. Ekonomika servisu – podklady, ze kterých počítá klient (src/admin/ekonomika/data.ts)
-- ════════════════════════════════════════════════════════════════════════
-- Peněžní pohled: platby (Kč podle data) + doložené provize (bez „faktura“) − uhrazené náklady.
select testy.rovno((select sum(castka) from public.platby where service_id = '70c00000-0000-4000-8000-000000000001'), 1890::numeric, '12 platby servisu: 900 (říjen, opraveno) + 990 (listopad z částí)');
select testy.rovno((select sum(castka) from public.platby_casti where service_id = '70c00000-0000-4000-8000-000000000001' and zruseno_at is null), 990::numeric, '12 části listopadu = řádek platby (klient počítá peníze po částech, ne obojí)');
select testy.rovno((select sum(castka) from public.provize_prijmy p join public.provize_vyuctovani v on v.id = p.vyuctovani_id
  where v.service_id = '70c00000-0000-4000-8000-000000000001' and p.zruseno_at is null and p.zdroj <> 'faktura'), 400::numeric, '12 provize jako příjem jen doložená mimo fakturu (400)');
select testy.rovno((select sum(castka_czk) from public.naklady where service_id = '70c00000-0000-4000-8000-000000000001' and stav = 'uhrazeny'), 1051.10::numeric, '12 přímé náklady servisu v Kč (1004 + 47,10)');
-- Manažerský pohled: předpis (faktura / cena), historie cen, složení.
select testy.rovno((select cena_mesicne || '|' || tarif || '|' || array_to_string(doplnky, ',') from public.platby_nastaveni where service_id = '70c00000-0000-4000-8000-000000000001'), '990|starter|web', '12 složení předplatného pro rozdělení příjmu');
select testy.rovno((select count(*)::int from public.platby_ceny where service_id = '70c00000-0000-4000-8000-000000000001'), 2, '12 historie cen (MRR) má oba snímky');
select testy.rovno((select count(*)::int from public.jobi_faktury_polozky p join public.jobi_faktury f on f.id = p.faktura_id where f.service_id = '70c00000-0000-4000-8000-000000000001' and p.druh in ('jednorazova', 'oprava')), 0, '12 faktura nemá jednorázové položky (nezapočte se navíc k předpisu)');
select testy.rovno((select soucet_provize from public.provize_vyuctovani where id = pg_temp.v('vyuctovani')::bigint), 600::numeric, '12 vyúčtovaná provize (manažersky) 600');
select testy.rovno((select count(*)::int from public.owner_spotreba_servisu('2026-11-01', '2026-12-01') where service_id = '70c00000-0000-4000-8000-000000000001'), 1, '12 spotřeba servisu za období (RPC) vrací řádek');

-- ════════════════════════════════════════════════════════════════════════
-- 13. Poznámka a úkol
-- ════════════════════════════════════════════════════════════════════════
insert into tok select 'poznamka', public.crm_poznamka_uloz(null, '{"service_id":"70c00000-0000-4000-8000-000000000001","typ":"telefonat","text":"Domluvena ukázka SMS modulu, citlivý text."}', 'tok-poznamka-01') ->> 'id';
select testy.rovno((select typ || ':' || autor::text from public.crm_poznamky where id = pg_temp.v('poznamka')::uuid), 'telefonat:00000000-0000-0000-0000-0000000000a1', '13 poznámka s typem a autorem');
select testy.rovno((select nove::text not like '%citlivý%' from public.owner_audit where klic = 'tok-poznamka-01'), true, '13 text poznámky není v auditu');
insert into tok select 'ukol', public.crm_ukol_uloz(null, '{"nazev":"Zavolat po zkušebním období","termin":"2026-12-20","priorita":"vysoka","service_id":"70c00000-0000-4000-8000-000000000001"}', 'tok-ukol-000001') ->> 'id';
select testy.rovno((public.crm_ukol_uloz(pg_temp.v('ukol')::uuid, '{"stav":"hotovo"}', 'tok-ukol-000002') ->> 'ok')::boolean, true, '13 úkol dokončen');
select testy.rovno((select stav || ':' || (dokonceno_at is not null)::text from public.crm_ukoly where id = pg_temp.v('ukol')::uuid), 'hotovo:true', '13 úkol má stav a čas dokončení');

-- ════════════════════════════════════════════════════════════════════════
-- 14. Obchodní příležitost
-- ════════════════════════════════════════════════════════════════════════
insert into tok select 'prilezitost', public.crm_prilezitost_uloz(null, '{"nazev":"Přechod na Business","typ":"tarif","mrr_navyseni":700,"service_id":"70c00000-0000-4000-8000-000000000001"}', null, 'tok-prilez-0001') ->> 'id';
select testy.rovno((select stav from public.crm_prilezitosti where id = pg_temp.v('prilezitost')::uuid), 'otevrena', '14 příležitost založena jako otevřená');
select testy.rovno((select cena_mesicne from public.platby_nastaveni where service_id = '70c00000-0000-4000-8000-000000000001'), 990::numeric, '14 příležitost nezměnila cenu (do MRR se nepočítá)');
select testy.ma_selhat($$select public.crm_prilezitost_uloz((select hodnota::uuid from tok where klic = 'prilezitost'), '{"stav":"prohrana"}', 1, 'tok-prilez-0002')$$, 'důvod', '14 prohra bez důvodu odmítnuta');

-- ════════════════════════════════════════════════════════════════════════
-- 15. Diagnostický report
-- ════════════════════════════════════════════════════════════════════════
insert into tok select 'diag', public.owner_diagnostika_servisu('70c00000-0000-4000-8000-000000000001')::text;
select testy.rovno((pg_temp.v('diag')::jsonb -> 'servis' ->> 'nazev'), 'Tok Mobil Servis', '15 diagnostika: servis');
select testy.rovno((pg_temp.v('diag')::jsonb -> 'predplatne' ->> 'tarif'), 'starter', '15 diagnostika: předplatné');
select testy.rovno((select count(*)::int from jsonb_array_elements(pg_temp.v('diag')::jsonb -> 'moduly') m where m ->> 'modul' = 'sms' and (m ->> 'platny')::boolean), 1, '15 diagnostika: aktivní modul SMS');
select testy.rovno(((pg_temp.v('diag')::jsonb -> 'clenove' ->> 'celkem')::int), 3, '15 diagnostika: 3 viditelní členové (skrytý root se nepočítá)');
select testy.rovno((select count(*)::int > 0 from jsonb_array_elements(pg_temp.v('diag')::jsonb -> 'zmeny') z where z ->> 'zdroj' = 'platby'), true, '15 diagnostika: nedávné změny plateb');
select testy.rovno(pg_temp.v('diag') !~* '(api_key|token|heslo|tajne-123|citlivý)', true, '15 diagnostika neobsahuje tajemství ani text poznámek');
select testy.ma_selhat($$select public.owner_diagnostika_servisu('70c00000-0000-4000-8000-0000000000ff')$$, 'neexistuje', '15 neexistující servis');

-- ════════════════════════════════════════════════════════════════════════
-- 16. Testovací incident
-- ════════════════════════════════════════════════════════════════════════
insert into tok select 'incident', public.owner_incident_uloz(null, '{"nazev":"Tok: zpožděné SMS","zavaznost":"stredni","casti":["sms"],"servisy":["70c00000-0000-4000-8000-000000000001"]}', 'tok-incident-01')::text;
select testy.rovno(public.owner_incident_uloz(null, '{"nazev":"Tok: zpožděné SMS"}', 'tok-incident-01')::text, pg_temp.v('incident'), '16 dvojklik nezaloží druhý incident');
select testy.ma_selhat($$select public.owner_incident_uloz((select hodnota::uuid from tok where klic = 'incident'), '{"stav":"vyresen","konec":null}', 'tok-incident-02')$$, 'check', '16 vyřešený incident bez konce odmítnut');
select public.owner_incident_uloz(pg_temp.v('incident')::uuid, jsonb_build_object('stav', 'vyresen', 'konec', now(), 'pricina', 'Fronta u poskytovatele', 'reseni', 'Opakované odeslání'), 'tok-incident-03');
select testy.rovno((select stav from public.owner_incidenty where id = pg_temp.v('incident')::uuid), 'vyresen', '16 incident vyřešen');
select testy.rovno((select string_agg(akce, ',' order by id) from public.owner_provoz_audit where objekt = 'incident' and objekt_id = pg_temp.v('incident')), 'zalozen,upraven', '16 incident má auditní stopu (založení, vyřešení)');
select testy.rovno((select count(*)::int from jsonb_array_elements(public.owner_diagnostika_servisu('70c00000-0000-4000-8000-000000000001') -> 'incidenty') i where i ->> 'id' = pg_temp.v('incident')), 1, '16 incident se ukáže v diagnostice servisu');

-- ════════════════════════════════════════════════════════════════════════
-- 17. Auditní historie
-- ════════════════════════════════════════════════════════════════════════
select testy.rovno((select string_agg(distinct entita || '.' || akce, ',' order by entita || '.' || akce) from public.owner_audit where klic like 'tok-%'),
  'crm_poznamka.vytvoren,crm_prilezitost.vytvoren,crm_ukol.stav,crm_ukol.vytvoren,crm_zajemce.faze,crm_zajemce.propojen,crm_zajemce.vytvoren,narok.grant,predplatne.zmena',
  '17 owner_audit má záznamy kroků 1, 3, 4, 5, 13, 14');
select testy.rovno((select bool_and(kdo = '00000000-0000-0000-0000-0000000000a1') from public.owner_audit where klic like 'tok-%'), true, '17 každý záznam má autora (root)');
select testy.rovno((select count(*)::int from public.owner_audit where klic like 'tok-%' and (coalesce(puvodni, '{}')::text || coalesce(nove, '{}')::text) ~* '(api_key|"token"|heslo|password|tajne-123|eva@example)'), 0, '17 audit neobsahuje tajemství ani osobní údaje kontaktů');
select testy.rovno((select count(*)::int from public.platby_audit where service_id = '70c00000-0000-4000-8000-000000000001'), (select count(*)::int from public.platby_audit where service_id = '70c00000-0000-4000-8000-000000000001' and akce in ('vlozeni', 'uprava', 'smazani'))
  , '17 platby_audit: vložení i opravy');
select testy.rovno((select count(*)::int > 0 from public.owner_provoz_audit where klic like 'tok-%' and objekt = 'skupina'), true, '17 provozní audit: změna skupiny flagů');
select testy.ma_selhat($$update public.owner_audit set duvod = 'x' where klic like 'tok-%'$$, 'permission denied', '17 root audit neupraví');
select testy.ma_selhat($$delete from public.platby_audit$$, 'permission denied', '17 root nesmaže audit plateb');
reset role;

-- ════════════════════════════════════════════════════════════════════════
-- 18. Export dat
-- ════════════════════════════════════════════════════════════════════════
-- Export servisu dělá edge funkce service-manage (action=export, service_role) – v SQL
-- není. Tady se ověří jen databázová podmínka exportu: tabulky se service_id, které
-- export čte, mají data tohoto servisu a root k nim má přístup jen přes edge funkci.
-- Exportní funkce Owneru v DB: jobi_fakturace_export (faktury za období, jen root).
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno((select count(*)::int > 0 from public.jobi_fakturace_export('2026-12-01', '2026-12-31')), true, '18 export faktur (jobi_fakturace_export) obsahuje fakturu z kroku 8');
reset role;

-- ════════════════════════════════════════════════════════════════════════
-- 19. Negativní scénáře: vlastník / admin / člen servisu / cizí uživatel / anon
-- ════════════════════════════════════════════════════════════════════════
-- Otisk dat Owneru před pokusy (porovná se na konci jako vlastník DB, bez RLS).
create or replace function pg_temp.otisk() returns text language sql as $$
  select md5(concat_ws('#',
    (select string_agg(t::text, '|' order by t.service_id) from public.platby_nastaveni t),
    (select string_agg(t::text, '|' order by t.id) from public.service_entitlements t),
    (select string_agg(t::text, '|' order by t.service_id, t.obdobi) from public.platby t),
    (select string_agg(t::text, '|' order by t.id) from public.platby_casti t),
    (select string_agg(t::text, '|' order by t.id) from public.jobi_faktury t),
    (select string_agg(t::text, '|' order by t.id) from public.provize_vyuctovani t),
    (select string_agg(t::text, '|' order by t.id) from public.provize_prijmy t),
    (select string_agg(t::text, '|' order by t.id) from public.naklady t),
    (select string_agg(t::text, '|' order by t.id) from public.crm_zajemci t),
    (select string_agg(t::text, '|' order by t.service_id) from public.crm_zakaznici t),
    (select string_agg(t::text, '|' order by t.id) from public.crm_poznamky t),
    (select string_agg(t::text, '|' order by t.id) from public.crm_ukoly t),
    (select string_agg(t::text, '|' order by t.id) from public.crm_prilezitosti t),
    (select string_agg(t::text, '|' order by t.id) from public.owner_incidenty t),
    (select string_agg(t::text, '|' order by t.service_id) from public.feature_skupiny_servisu t),
    (select count(*)::text from public.owner_audit), (select count(*)::text from public.owner_provoz_audit),
    (select count(*)::text from public.platby_audit), (select count(*)::text from public.naklady_audit)))
$$;
insert into tok values ('otisk', pg_temp.otisk());

create temp table neg (poradi int, popis text, prikaz text);
grant select on neg to authenticated, anon;
insert into neg values
 (1, 'zájemce', $$select public.crm_zajemce_uloz(null, '{"nazev":"Podvrh"}', null, true, 'neg-zajemce-001')$$),
 (2, 'propojení zájemce', $$select public.crm_zajemce_propojit((select id from public.crm_zajemci limit 1), '70c00000-0000-4000-8000-000000000001', 'neg-propoj-0001')$$),
 (3, 'CRM profil', $$select public.crm_zakaznik_uloz('70c00000-0000-4000-8000-000000000001', '{"vztah":"riziko"}', null, null, 'neg-crm-000001')$$),
 (4, 'tarif (insert)', $$insert into public.platby_nastaveni (service_id, tarif, cena_mesicne) values ('70c00000-0000-4000-8000-0000000000ff', 'enterprise', 1)$$),
 (4, 'tarif (update)', $$update public.platby_nastaveni set cena_mesicne = 1 where service_id = '70c00000-0000-4000-8000-000000000001'$$),
 (4, 'audit předplatného', $$select public.owner_audit_zapis('70c00000-0000-4000-8000-000000000001', 'predplatne.zmena', null, '{}', null, null)$$),
 (5, 'nárok (insert)', $$insert into public.service_entitlements (service_id, module, active) values ('70c00000-0000-4000-8000-000000000001', 'api_catalog', true)$$),
 (5, 'nárok (update)', $$update public.service_entitlements set quota = 99999 where service_id = '70c00000-0000-4000-8000-000000000001'$$),
 (5, 'skupina flagů', $$select public.owner_flag_skupina('70c00000-0000-4000-8000-000000000001', 'interni', 'neg-skupina-001')$$),
 (6, 'platba (insert)', $$insert into public.platby (service_id, obdobi, castka) values ('70c00000-0000-4000-8000-000000000001', '2026-12', 990)$$),
 (6, 'oprava platby', $$select public.owner_oprav_platbu('70c00000-0000-4000-8000-000000000001', '2026-10', 1, null, 'podvrh', 'neg-oprava-0001')$$),
 (7, 'částečná platba', $$select public.owner_platba_cast('70c00000-0000-4000-8000-000000000001', '2026-12', 1, current_date, null, 'neg-cast-00001')$$),
 (7, 'zrušení části', $$select public.owner_platba_cast_zrus((select id from public.platby_casti limit 1), 'podvrh')$$),
 (8, 'vystavení faktury', $$select public.jobi_faktura_vystav('70c00000-0000-4000-8000-000000000001', '2027-01')$$),
 (9, 'vyúčtování provize', $$select public.provize_vyuctuj('70c00000-0000-4000-8000-000000000001', 'neg')$$),
 (9, 'příjem provize', $$insert into public.provize_prijmy (vyuctovani_id, prijato, castka, zdroj) values (1, current_date, 1, 'ucet')$$),
 (10, 'náklad', $$insert into public.naklady (kategorie_id, nazev, castka, obdobi_od, obdobi_do) select gen_random_uuid(), 'neg', 1, current_date, current_date$$),
 (11, 'příprava očekávaných nákladů', $$select public.naklady_pripravit_ocekavane('2026-12-31')$$),
 (11, 'potvrzení nákladu', $$update public.naklady set stav = 'storno' where service_id = '70c00000-0000-4000-8000-000000000001'$$),
 (12, 'spotřeba servisů', $$select public.owner_spotreba_servisu('2026-11-01', '2026-12-01')$$),
 (12, 'profil servisu', $$select public.owner_servis_profil('70c00000-0000-4000-8000-000000000001')$$),
 (13, 'poznámka', $$select public.crm_poznamka_uloz(null, '{"service_id":"70c00000-0000-4000-8000-000000000001","text":"x"}', 'neg-pozn-00001')$$),
 (13, 'úkol', $$select public.crm_ukol_uloz(null, '{"nazev":"x"}', 'neg-ukol-00001')$$),
 (14, 'příležitost', $$select public.crm_prilezitost_uloz(null, '{"nazev":"x","service_id":"70c00000-0000-4000-8000-000000000001"}', null, 'neg-prilez-001')$$),
 (15, 'diagnostika', $$select public.owner_diagnostika_servisu('70c00000-0000-4000-8000-000000000001')$$),
 (16, 'incident', $$select public.owner_incident_uloz(null, '{"nazev":"Podvrh incidentu"}', 'neg-incident-01')$$),
 (17, 'vrácení změny z auditu', $$select public.owner_audit_vrat((select max(id) from public.owner_audit), 'podvrh', 'neg-vrat-000001')$$),
 (18, 'export faktur', $$select public.jobi_fakturace_export('2026-12-01', '2026-12-31')$$);
create temp table neg_cteni (poradi int, tabulka text);
grant select on neg_cteni to authenticated, anon;
insert into neg_cteni values
 (1, 'public.crm_zajemci'), (1, 'public.crm_kontakty'), (3, 'public.crm_zakaznici'), (4, 'public.platby_nastaveni'), (4, 'public.platby_ceny'),
 (6, 'public.platby'), (6, 'public.platby_audit'), (7, 'public.platby_casti'), (8, 'public.jobi_faktury_rozpis'),
 (9, 'public.provize_vyuctovani'), (9, 'public.provize_prijmy'), (9, 'public.provize_polozky'),
 (10, 'public.naklady'), (10, 'public.naklady_audit'), (11, 'public.naklady_pravidelne'),
 (13, 'public.crm_poznamky'), (13, 'public.crm_ukoly'), (14, 'public.crm_prilezitosti'),
 (16, 'public.owner_incidenty'), (16, 'public.owner_provoz_audit'), (17, 'public.owner_audit'), (5, 'public.feature_skupiny_servisu');

do $$
declare
  u record; r record;
begin
  for u in select * from (values
      ('70c00000-0000-4000-8000-0000000000b1'::uuid, 'vlastník servisu'),
      ('70c00000-0000-4000-8000-0000000000c1'::uuid, 'admin servisu'),
      ('70c00000-0000-4000-8000-0000000000d1'::uuid, 'člen servisu'),
      ('70c00000-0000-4000-8000-0000000000e1'::uuid, 'cizí uživatel')) x(id, kdo)
  loop
    perform testy.jako(u.id);
    set local role authenticated;
    for r in select * from neg order by poradi loop
      perform testy.odmitnuto(r.prikaz, format('19 %s: krok %s – %s', u.kdo, r.poradi, r.popis));
    end loop;
    for r in select * from neg_cteni order by poradi loop
      perform testy.necte(r.tabulka, format('19 %s: nečte %s', u.kdo, r.tabulka));
    end loop;
    reset role;
  end loop;

  set local role anon;
  perform testy.anon();
  for r in select * from neg order by poradi loop
    perform testy.odmitnuto(r.prikaz, format('19 anon: krok %s – %s', r.poradi, r.popis));
  end loop;
  for r in select * from neg_cteni order by poradi loop
    perform testy.necte(r.tabulka, format('19 anon: nečte %s', r.tabulka));
  end loop;
  reset role;
end $$;

-- Výjimky „podle návrhu“: vlastník a admin servisu vidí VLASTNÍ fakturu od Jobi (zákaznická
-- faktura v aplikaci), člen ani cizí ne; nárok svého servisu vidí každý člen (aplikace podle
-- něj zapíná funkce). Rozpis faktury, platby, audit ani nic z Owneru nevidí nikdo z nich.
set local role authenticated;
select testy.jako('70c00000-0000-4000-8000-0000000000c1');
select testy.rovno((select count(*)::int from public.jobi_faktury where service_id = '70c00000-0000-4000-8000-000000000001'), 1, '19 admin servisu vidí vlastní fakturu od Jobi (zákaznický pohled, podle návrhu)');
select testy.jako('70c00000-0000-4000-8000-0000000000d1');
select testy.rovno((select count(*)::int from public.jobi_faktury), 0, '19 člen servisu faktury nevidí');
select testy.jako('70c00000-0000-4000-8000-0000000000e1');
select testy.rovno((select count(*)::int from public.jobi_faktury) + (select count(*)::int from public.service_entitlements where service_id = '70c00000-0000-4000-8000-000000000001'), 0, '19 cizí uživatel nevidí faktury ani nároky servisu');
reset role;

-- Nic z negativních pokusů nic nezměnilo.
select testy.rovno((select cena_mesicne from public.platby_nastaveni where service_id = '70c00000-0000-4000-8000-000000000001'), 990::numeric, '19 cena beze změny');
select testy.rovno((select count(*)::int from public.owner_audit where klic like 'neg-%') + (select count(*)::int from public.owner_provoz_audit where klic like 'neg-%') + (select count(*)::int from public.crm_zajemci where nazev = 'Podvrh'), 0, '19 žádný podvržený záznam');
select testy.rovno(pg_temp.otisk(), pg_temp.v('otisk'), '19 data Owneru (předplatné, nároky, platby, faktury, provize, náklady, CRM, incidenty, audity) beze změny');

\o
select 'owner_tok.sql: všech 19 kroků prošlo' as vysledek;
rollback;
