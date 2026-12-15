-- Testy tarifů a doplňků (migrace 20261210100000_tarify_doplnky.sql).
--
-- Běží proti LOKÁLNÍ databázi se stuby Supabase a všemi migracemi, NIKDY proti produkci:
--   psql -d <lokalni_db> -f supabase/tests/tarify_doplnky.sql
-- Každý scénář je vlastní transakce s ROLLBACK. Selhání ukončí skript (ON_ERROR_STOP).
-- Stejné ceny ověřuje src/lib/cenik.test.ts pro aplikaci a web.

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
  ('00000000-0000-0000-0000-0000000000d1', 'majitel-servisu@example.com'),
  ('00000000-0000-0000-0000-0000000000d2', 'technik-servisu@example.com'),
  ('f3b27eb3-7059-48e0-839f-de1eb988fe70', 'root@example.com')
on conflict do nothing;

set client_min_messages = notice;

-- ════════════════════════════════════════════════════════════════════════
-- 1. Ceny (zadání, bod 11) – stejné jako src/lib/cenik.test.ts
-- ════════════════════════════════════════════════════════════════════════
select testy.rovno(590::numeric, public.jobi_predplatne_cena('starter'), '1 Starter bez doplňků 590');
select testy.rovno(789::numeric, public.jobi_predplatne_cena('starter', 0, 0, array['web']), '1 Starter + Jobi Web 789');
select testy.rovno(789::numeric, public.jobi_predplatne_cena('starter', 0, 0, array['ucetni']), '1 Starter + účetní 789');
select testy.rovno(988::numeric, public.jobi_predplatne_cena('starter', 0, 0, array['web', 'ucetni']), '1 Starter + web + účetní 988');
select testy.rovno(1490::numeric, public.jobi_predplatne_cena('business'), '1 Business 1490');
select testy.rovno(1980::numeric, public.jobi_predplatne_cena('business', 0, 0, array['api']), '1 Business + API 1980');
select testy.rovno(2490::numeric, public.jobi_predplatne_cena('enterprise'), '1 Enterprise 2490');
-- Dvojí fakturace: doplněk v ceně tarifu se neúčtuje.
select testy.rovno(1490::numeric, public.jobi_predplatne_cena('business', 0, 0, array['web', 'ucetni']), '1 Business: Jobi Web a účetní v ceně');
select testy.rovno(2490::numeric, public.jobi_predplatne_cena('enterprise', 0, 0, array['web', 'ucetni', 'api']), '1 Enterprise: všechny doplňky v ceně');
select testy.rovno(590::numeric, public.jobi_predplatne_cena('starter', 0, 0, array['api']), '1 Starter: API se nedokupuje, neúčtuje se');
select testy.rovno(590::numeric, public.jobi_predplatne_cena('starter', 3, 0), '1 Starter: pobočky navíc nejdou');
select testy.rovno(590::numeric, public.jobi_predplatne_cena('starter', 0, 0, array['web'], array['web']), '1 doplněk zdarma se neúčtuje');
select testy.rovno((1490 + 2 * 490 + 3 * 249 + 490)::numeric, public.jobi_predplatne_cena('business', 2, 3, array['api', 'api']), '1 Business + 2 pobočky + 3× SMS + API');
select testy.rovno(2490::numeric + 249, public.jobi_predplatne_cena('enterprise', 0, 1), '1 Enterprise + 100 SMS');
select testy.rovno(839::numeric, public.jobi_predplatne_cena('starter', 0, 1), '1 Starter + 100 SMS: 839');
select testy.rovno(8558::numeric, public.jobi_cena_rocni(839::numeric), '1 Starter + 100 SMS ročně: 8558');
select testy.rovno(public.jobi_tarif_cena('business', 1, 1), public.jobi_predplatne_cena('business', 1, 1), '1 původní jobi_tarif_cena = tarif bez doplňků');
-- Roční sleva 15 % i z příplatků, zaokrouhluje se až součet.
select testy.rovno(6018::numeric, public.jobi_cena_rocni(590), '1 roční Starter 6018');
select testy.rovno(8048::numeric, public.jobi_cena_rocni(789), '1 roční Starter + web 8048');
select testy.rovno(10078::numeric, public.jobi_cena_rocni(988), '1 roční Starter + web + účetní 10078');
select testy.rovno(20196::numeric, public.jobi_cena_rocni(1980), '1 roční Business + API 20196');
select testy.rovno(25398::numeric, public.jobi_cena_rocni(2490), '1 roční Enterprise 25398');

-- ════════════════════════════════════════════════════════════════════════
-- 2. Nároky tarifů a doplňků
-- ════════════════════════════════════════════════════════════════════════
select testy.rovno('{"access": null, "invoices": null, "members": 1}'::jsonb, public.jobi_tarif_naroky('starter', 0, 0, '{}'), '2 Starter: přístup, faktury, 1 uživatel');
select testy.rovno(true, public.jobi_tarif_naroky('starter', 0, 0, array['web']) ?& array['web_formulare', 'web_cenik', 'rezervace_ceny'], '2 Starter + Jobi Web: tři webové nároky');
select testy.rovno(false, public.jobi_tarif_naroky('starter', 0, 0, array['web']) ?| array['api_catalog', 'api_inventory', 'accounting'], '2 Jobi Web nedává API ani účetní');
select testy.rovno(true, public.jobi_tarif_naroky('starter', 0, 0, array['ucetni']) ? 'accounting', '2 Starter + účetní: accounting');
select testy.rovno(false, public.jobi_tarif_naroky('starter', 0, 0, array['web', 'ucetni']) ?| array['tym', 'vice_ico', 'pdf_reporty', 'consolidated'], '2 Starter nemá týmové funkce');
select testy.rovno(100, (public.jobi_tarif_naroky('starter', 0, 1, '{}') ->> 'sms')::int, '2 Starter + 100 SMS');
select testy.rovno(true, public.jobi_tarif_naroky('business', 0, 0, '{}') ?& array['accounting', 'web_formulare', 'web_cenik', 'rezervace_ceny', 'tym', 'vice_ico', 'pdf_reporty'], '2 Business: účetní, Jobi Web, tým, IČO, reporty');
select testy.rovno(false, public.jobi_tarif_naroky('business', 0, 0, '{}') ?| array['api_catalog', 'api_inventory', 'consolidated'], '2 Business bez API a souhrnných statistik');
select testy.rovno('null'::jsonb, public.jobi_tarif_naroky('business', 0, 0, '{}') -> 'members', '2 Business: uživatelé bez omezení');
select testy.rovno(300, (public.jobi_tarif_naroky('business', 0, 0, '{}') ->> 'sms')::int, '2 Business 300 SMS');
select testy.rovno(1, (public.jobi_tarif_naroky('business', 0, 0, '{}') ->> 'branches')::int, '2 Business 1 pobočka');
select testy.rovno(true, public.jobi_tarif_naroky('business', 0, 0, array['api']) ?& array['api_catalog', 'api_inventory'], '2 Business + API');
select testy.rovno(true, public.jobi_tarif_naroky('enterprise', 0, 0, '{}') ?& array['api_catalog', 'api_inventory', 'consolidated', 'web_cenik', 'tym', 'accounting'], '2 Enterprise: vše');
select testy.rovno(600, (public.jobi_tarif_naroky('enterprise', 0, 0, '{}') ->> 'sms')::int, '2 Enterprise 600 SMS');
select testy.rovno(3, (public.jobi_tarif_naroky('enterprise', 1, 0, '{}') ->> 'branches')::int, '2 Enterprise 2 + 1 pobočka');
select testy.rovno(public.jobi_tarif_naroky('enterprise', 0, 0, '{}'), public.jobi_tarif_naroky('enterprise', 0, 0, array['api', 'web']), '2 Enterprise: doplněk v ceně nic nemění');
select testy.rovno(public.jobi_tarif_naroky('business', 1, 2, '{}'), public.jobi_tarif_naroky('business', 1, 2), '2 původní podpis = bez doplňků');
-- Zkušební období: vše kromě SMS a souhrnných statistik.
select testy.rovno(true, public.jobi_zkusebni_moduly() @> array['access', 'invoices', 'accounting', 'branches', 'api_catalog', 'api_inventory', 'web_formulare', 'web_cenik', 'rezervace_ceny', 'tym', 'vice_ico', 'pdf_reporty'], '2 zkušební: Jobi Web, účetní, API, tým');
select testy.rovno(false, public.jobi_zkusebni_moduly() && array['sms', 'consolidated'], '2 zkušební bez SMS a souhrnných statistik');

-- ════════════════════════════════════════════════════════════════════════
-- 3. Doplňky u předplatného: nic se neúčtuje dvakrát
-- ════════════════════════════════════════════════════════════════════════
begin;
insert into public.services (id, name) values ('70000000-0000-0000-0000-000000000001', 'Doplňky');
insert into public.platby_nastaveni (service_id, tarif, cena_mesicne, aktivni, doplnky, doplnky_zdarma)
  values ('70000000-0000-0000-0000-000000000001', 'business', 1980, true, array['web', 'api', 'api'], array['web']);
select testy.rovno(array['api'], (select doplnky from public.platby_nastaveni where service_id = '70000000-0000-0000-0000-000000000001'), '3 Business: Jobi Web v ceně se nezapíše, API ano');
select testy.rovno('{}'::text[], (select doplnky_zdarma from public.platby_nastaveni where service_id = '70000000-0000-0000-0000-000000000001'), '3 zdarma jen z dokoupených');
update public.platby_nastaveni set tarif = 'enterprise' where service_id = '70000000-0000-0000-0000-000000000001';
select testy.rovno('{}'::text[], (select doplnky from public.platby_nastaveni where service_id = '70000000-0000-0000-0000-000000000001'), '3 přechod na Enterprise: API už v ceně, z doplňků zmizí');
update public.platby_nastaveni set tarif = 'starter', doplnky = array['web', 'ucetni', 'api'], doplnky_zdarma = array['ucetni'] where service_id = '70000000-0000-0000-0000-000000000001';
select testy.rovno(array['ucetni', 'web'], (select doplnky from public.platby_nastaveni where service_id = '70000000-0000-0000-0000-000000000001'), '3 Starter: web a účetní, API k němu nejde');
select testy.rovno(array['ucetni'], (select doplnky_zdarma from public.platby_nastaveni where service_id = '70000000-0000-0000-0000-000000000001'), '3 účetní zdarma zůstává');
select testy.ma_selhat($$update public.platby_nastaveni set doplnky = array['eshop'] where service_id = '70000000-0000-0000-0000-000000000001'$$, 'doplnky_check', '3 neznámý doplněk databáze nepřijme');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 4. Žádost servisu o tarif s doplňky
-- ════════════════════════════════════════════════════════════════════════
begin;
insert into public.services (id, name) values ('70000000-0000-0000-0000-000000000002', 'Žádost');
insert into public.service_memberships (service_id, user_id, role) values
  ('70000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000d1', 'owner');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select public.jobi_predplatne_pozadat('70000000-0000-0000-0000-000000000002', 'starter', null, 0, 0, false, array['web', 'ucetni']);
reset role;
select testy.rovno(988::numeric, (select cena_mesicne from public.platby_nastaveni where service_id = '70000000-0000-0000-0000-000000000002'), '4 Starter + web + účetní: 988');
set local role authenticated;
select testy.ma_selhat($$select public.jobi_predplatne_pozadat('70000000-0000-0000-0000-000000000002', 'starter', null, 0, 0, false, array['api'])$$, 'nelze k tarifu Starter', '4 API ke Starteru nejde');
select testy.ma_selhat($$select public.jobi_predplatne_pozadat('70000000-0000-0000-0000-000000000002', 'starter', null, 0, 0, false, array['eshop'])$$, 'Neznámý doplněk', '4 neznámý doplněk');
-- Starší klient doplňky neposílá: zůstanou.
select public.jobi_predplatne_pozadat('70000000-0000-0000-0000-000000000002', 'starter', null, 0, 1, true);
reset role;
select testy.rovno(array['ucetni', 'web'], (select doplnky from public.platby_nastaveni where service_id = '70000000-0000-0000-0000-000000000002'), '4 starší klient bez doplňků: doplňky zůstaly');
select testy.rovno(988::numeric + 249, (select cena_mesicne from public.platby_nastaveni where service_id = '70000000-0000-0000-0000-000000000002'), '4 + SMS balíček přepočítal cenu');
-- Individuální cena majitele zůstává, dokud se nezmění tarif nebo doplňky.
update public.platby_nastaveni set cena_mesicne = 700 where service_id = '70000000-0000-0000-0000-000000000002';
set local role authenticated;
select public.jobi_predplatne_pozadat('70000000-0000-0000-0000-000000000002', 'starter', null, 0, 1, false, array['web', 'ucetni']);
reset role;
select testy.rovno(700::numeric, (select cena_mesicne from public.platby_nastaveni where service_id = '70000000-0000-0000-0000-000000000002'), '4 individuální cena zůstala (jen jiná platba)');
-- Individuální cena zůstává i při změně doplňků a tarifu (přepočet schvaluje majitel).
set local role authenticated;
select public.jobi_predplatne_pozadat('70000000-0000-0000-0000-000000000002', 'starter', null, 0, 1, false, array['web']);
reset role;
select testy.rovno(700::numeric, (select cena_mesicne from public.platby_nastaveni where service_id = '70000000-0000-0000-0000-000000000002'), '4 individuální cena zůstala po odebrání doplňku');
set local role authenticated;
select public.jobi_predplatne_pozadat('70000000-0000-0000-0000-000000000002', 'business', null, 0, 0, false, array['web', 'api']);
reset role;
select testy.rovno(700::numeric, (select cena_mesicne from public.platby_nastaveni where service_id = '70000000-0000-0000-0000-000000000002'), '4 individuální cena zůstala po změně tarifu');
-- Majitel schválí přepočet (Owner panel zapíše cenu podle ceníku), pak už platí ceník.
update public.platby_nastaveni set cena_mesicne = public.jobi_predplatne_cena(tarif, pobocky_navic, sms_balicky, doplnky, doplnky_zdarma)
 where service_id = '70000000-0000-0000-0000-000000000002';
set local role authenticated;
select public.jobi_predplatne_pozadat('70000000-0000-0000-0000-000000000002', 'business', null, 0, 0, false, array['api']);
reset role;
select testy.rovno(1980::numeric, (select cena_mesicne from public.platby_nastaveni where service_id = '70000000-0000-0000-0000-000000000002'), '4 Business + API (Jobi Web v ceně): 1980');
select testy.rovno(array['api'], (select doplnky from public.platby_nastaveni where service_id = '70000000-0000-0000-0000-000000000002'), '4 Jobi Web v Businessu se neeviduje');
set local role authenticated;
select testy.rovno(1980::numeric, (public.jobi_predplatne_moje('70000000-0000-0000-0000-000000000002') ->> 'cenaCenik')::numeric, '4 přehled servisu: cena podle ceníku');
reset role;
-- Servis bez tarifu s dohodnutou cenou (jako MajkaPajka 400 Kč): výběr tarifu cenu nemění.
update public.platby_nastaveni set tarif = null, doplnky = '{}', cena_mesicne = 400 where service_id = '70000000-0000-0000-0000-000000000002';
set local role authenticated;
select public.jobi_predplatne_pozadat('70000000-0000-0000-0000-000000000002', 'business', null, 0, 0, false, array['api']);
reset role;
select testy.rovno(400::numeric, (select cena_mesicne from public.platby_nastaveni where service_id = '70000000-0000-0000-0000-000000000002'), '4 servis bez tarifu: dohodnutá cena 400 zůstala');

-- Limity: nejvýš 50 dalších poboček a 20 SMS balíčků, výš jen s výjimkou majitele.
set local role authenticated;
select testy.ma_selhat($$select public.jobi_predplatne_pozadat('70000000-0000-0000-0000-000000000002', 'business', null, 51, 0, false, null)$$, 'nejvýš 50', '4 žádost: 51 poboček nejde');
select testy.ma_selhat($$select public.jobi_predplatne_pozadat('70000000-0000-0000-0000-000000000002', 'business', null, 0, 21, false, null)$$, 'nejvýš 50', '4 žádost: 21 SMS balíčků nejde');
select testy.projde($$select public.jobi_predplatne_pozadat('70000000-0000-0000-0000-000000000002', 'business', null, 50, 20, false, null)$$, '4 žádost: 50 poboček a 20 SMS jde');
reset role;
select testy.ma_selhat($$update public.platby_nastaveni set pobocky_navic = 51 where service_id = '70000000-0000-0000-0000-000000000002'$$, 'platby_nastaveni_limity_check', '4 tabulka: 51 poboček bez výjimky nejde');
select testy.ma_selhat($$update public.platby_nastaveni set sms_balicky = 21 where service_id = '70000000-0000-0000-0000-000000000002'$$, 'platby_nastaveni_limity_check', '4 tabulka: 21 SMS bez výjimky nejde');
select testy.projde($$update public.platby_nastaveni set vyjimka_limitu = true, pobocky_navic = 60, sms_balicky = 30 where service_id = '70000000-0000-0000-0000-000000000002'$$, '4 výjimka majitele: 60 poboček a 30 SMS jde');
set local role authenticated;
select testy.projde($$select public.jobi_predplatne_pozadat('70000000-0000-0000-0000-000000000002', 'business', null, 60, 30, false, null)$$, '4 výjimka: servis si ponechá svůj počet');
select testy.ma_selhat($$select public.jobi_predplatne_pozadat('70000000-0000-0000-0000-000000000002', 'business', null, 61, 30, false, null)$$, 'nejvýš 50', '4 výjimka: sám si nad limit nepřidá');
reset role;
select testy.rovno(1490::numeric + 60 * 490 + 30 * 249, public.jobi_predplatne_cena('business', 60, 30), '4 cena s výjimkou se počítá bez ořezu');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 5. Faktury s doplňky: vystavení, odebrání, vyšší tarif, storno, nezaplacení
-- ════════════════════════════════════════════════════════════════════════
begin;
insert into public.platby_prijem (id, ucet) values (true, '123456789/0100') on conflict (id) do update set ucet = excluded.ucet;
insert into public.services (id, name, zkusebni_do) values ('70000000-0000-0000-0000-000000000003', 'Fakturace doplňků', null);
insert into public.platby_nastaveni (service_id, tarif, cena_mesicne, aktivni, doplnky)
  values ('70000000-0000-0000-0000-000000000003', 'starter', 789, true, array['web']);
-- Faktura za minulý měsíc kryje jen do jeho konce + splatnost (14 dní = do 15.).
-- Delší splatnost, ať test nezávisí na dni v měsíci.
update public.jobi_fakturace set splatnost_dni = 45;
select set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claim.sub', 'f3b27eb3-7059-48e0-839f-de1eb988fe70', true);
select public.jobi_faktura_vystav('70000000-0000-0000-0000-000000000003', to_char(now() - interval '1 month', 'YYYY-MM'));
select testy.rovno(789::numeric, (select castka from public.jobi_faktury where service_id = '70000000-0000-0000-0000-000000000003'), '5 faktura Starter + web 789');
select testy.rovno(true, (select popis like '%Jobi Web%' from public.jobi_faktury where service_id = '70000000-0000-0000-0000-000000000003'), '5 doplněk v popisu faktury');
select testy.rovno(true, public.has_entitlement('70000000-0000-0000-0000-000000000003', 'web_cenik'), '5 web_cenik z faktury platí');
select testy.rovno(false, public.has_entitlement('70000000-0000-0000-0000-000000000003', 'api_catalog'), '5 Jobi Web nedává API');
select testy.rovno(false, public.has_entitlement('70000000-0000-0000-0000-000000000003', 'tym'), '5 Starter nemá týmové funkce');
select testy.rovno(
  (select valid_until from public.service_entitlements where service_id = '70000000-0000-0000-0000-000000000003' and module = 'access'),
  (select valid_until from public.service_entitlements where service_id = '70000000-0000-0000-0000-000000000003' and module = 'web_formulare'),
  '5 nezaplacená faktura: doplněk platí stejně jako přístup (splatnost + tolerance)');
select public.jobi_faktura_nastav_stav((select id from public.jobi_faktury where service_id = '70000000-0000-0000-0000-000000000003'), 'zaplacena');

-- Odebrání doplňku: nová faktura bez Jobi Webu ho ukončí začátkem svého období.
update public.platby_nastaveni set doplnky = '{}', cena_mesicne = 590 where service_id = '70000000-0000-0000-0000-000000000003';
select public.jobi_faktura_vystav('70000000-0000-0000-0000-000000000003', to_char(now(), 'YYYY-MM'));
select testy.rovno(false, public.has_entitlement('70000000-0000-0000-0000-000000000003', 'web_cenik'), '5 odebraný doplněk končí začátkem nového období');
select testy.rovno(true, public.has_entitlement('70000000-0000-0000-0000-000000000003', 'access'), '5 přístup trvá');
-- Storno faktury vrátí stav z předchozí (zaplacené) faktury, včetně doplňku.
select public.jobi_faktura_nastav_stav((select id from public.jobi_faktury where service_id = '70000000-0000-0000-0000-000000000003' and obdobi = to_char(now(), 'YYYY-MM')), 'stornovana');
select testy.rovno(true, public.has_entitlement('70000000-0000-0000-0000-000000000003', 'web_cenik'), '5 storno: doplněk z předchozí zaplacené faktury platí dál');

-- Přechod na tarif, který doplněk obsahuje: Business má Jobi Web v ceně.
update public.platby_nastaveni set tarif = 'business', doplnky = array['web'], cena_mesicne = 1490 where service_id = '70000000-0000-0000-0000-000000000003';
select testy.rovno('{}'::text[], (select doplnky from public.platby_nastaveni where service_id = '70000000-0000-0000-0000-000000000003'), '5 Business: Jobi Web se neúčtuje');
select public.jobi_faktura_vystav('70000000-0000-0000-0000-000000000003', to_char(now(), 'YYYY-MM'));
select testy.rovno(1490::numeric, (select castka from public.jobi_faktury where service_id = '70000000-0000-0000-0000-000000000003' and stav <> 'stornovana' and obdobi = to_char(now(), 'YYYY-MM')), '5 faktura Business bez příplatku za Jobi Web');
select testy.rovno(true, public.has_entitlement('70000000-0000-0000-0000-000000000003', 'web_cenik') and public.has_entitlement('70000000-0000-0000-0000-000000000003', 'tym'), '5 Business: Jobi Web i tým');
select testy.rovno(0::bigint, (select count(*) from public.service_entitlements where service_id = '70000000-0000-0000-0000-000000000003' and module = 'members' and active and (valid_until is null or valid_until > now())), '5 Business: limit uživatelů zmizel');
rollback;

begin;
-- Roční faktura Business + API, pak přechod na Enterprise (API v ceně).
insert into public.platby_prijem (id, ucet) values (true, '123456789/0100') on conflict (id) do update set ucet = excluded.ucet;
insert into public.services (id, name, zkusebni_do) values ('70000000-0000-0000-0000-000000000004', 'Roční API', null);
insert into public.platby_nastaveni (service_id, tarif, cena_mesicne, aktivni, doplnky, rocne)
  values ('70000000-0000-0000-0000-000000000004', 'business', 1980, true, array['api'], true);
select set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claim.sub', 'f3b27eb3-7059-48e0-839f-de1eb988fe70', true);
select public.jobi_faktura_vystav('70000000-0000-0000-0000-000000000004', to_char(now(), 'YYYY-MM'));
select testy.rovno(20196::numeric, (select castka from public.jobi_faktury where service_id = '70000000-0000-0000-0000-000000000004'), '5b roční Business + API: 20196 (−15 % i z doplňku)');
select testy.rovno(true, public.has_entitlement('70000000-0000-0000-0000-000000000004', 'api_catalog'), '5b API z faktury');
select testy.rovno(true, (select popis like '%API a webhooky%' from public.jobi_faktury where service_id = '70000000-0000-0000-0000-000000000004'), '5b API v popisu');
-- Nezaplacená faktura po splatnosti + toleranci: doplněk i přístup vyprší samy.
set local jobi.uprava_dokladu = 'test';
update public.jobi_faktury set splatnost = current_date - 30 where service_id = '70000000-0000-0000-0000-000000000004';
select public.jobi_naroky_prepocitej('70000000-0000-0000-0000-000000000004');
select testy.rovno(false, public.has_entitlement('70000000-0000-0000-0000-000000000004', 'api_catalog'), '5b nezaplaceno po toleranci: API neplatí');
select testy.rovno(false, public.has_entitlement('70000000-0000-0000-0000-000000000004', 'access'), '5b nezaplaceno po toleranci: přístup neplatí');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 6. Vynucení na serveru: tým, víc IČO, PIN
-- ════════════════════════════════════════════════════════════════════════
begin;
insert into public.services (id, name) values ('70000000-0000-0000-0000-000000000005', 'Starter bez týmu');
insert into public.service_memberships (service_id, user_id, role) values
  ('70000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000d1', 'owner'),
  ('70000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000d2', 'member');
insert into public.service_entitlements (service_id, module, zdroj) values
  ('70000000-0000-0000-0000-000000000005', 'access', 'rucne');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select testy.ma_selhat($$insert into public.chat_messages (service_id, sender_id, text) values ('70000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000d1', 'ahoj')$$, 'není v tarifu', '6 chat bez nároku tym nejde');
select testy.ma_selhat($$insert into public.firmy (service_id, nazev, kod) values ('70000000-0000-0000-0000-000000000005', 'Druhá firma', 'DF')$$, 'více IČO', '6 druhá firma bez nároku vice_ico nejde');
select testy.rovno(false, public.stejny_servis_jako('00000000-0000-0000-0000-0000000000d2'), '6 PIN: přepnout na kolegu bez nároku tym nejde');
select testy.rovno(true, public.stejny_servis_jako('00000000-0000-0000-0000-0000000000d1'), '6 PIN: vlastní účet ano');
select testy.ma_selhat($$insert into public.odmeny_vyplaty (service_id, user_id, obdobi, castka) values ('70000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000d2', '2026-11', 100)$$, 'není v tarifu', '6 výplata odměny bez nároku tym nejde');
select testy.ma_selhat($$insert into public.odmeny_auto_schvaleni (service_id, user_id) values ('70000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000d2')$$, 'není v tarifu', '6 automatické schvalování odměn bez nároku tym nejde');
select testy.ma_selhat($$select public.set_member_capabilities('70000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000d2', '{"can_manage_documents": true}'::jsonb)$$, 'Business', '6 přidat oprávnění přes RPC bez nároku tym nejde');
reset role;
-- Dřív udělené oprávnění jde bez Businessu vždy odebrat.
select set_config('request.jwt.claim.role', 'service_role', true);
update public.service_memberships set capabilities = '{"can_manage_documents": true}'
 where service_id = '70000000-0000-0000-0000-000000000005' and user_id = '00000000-0000-0000-0000-0000000000d2';
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select testy.projde($$select public.set_member_capabilities('70000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000d2', '{"can_manage_documents": false}'::jsonb)$$, '6 odebrat oprávnění jde i bez nároku tym');
reset role;
select testy.rovno(false, coalesce((select (capabilities ->> 'can_manage_documents')::boolean from public.service_memberships where service_id = '70000000-0000-0000-0000-000000000005' and user_id = '00000000-0000-0000-0000-0000000000d2'), false), '6 oprávnění odebráno');
insert into public.service_entitlements (service_id, module, zdroj) values
  ('70000000-0000-0000-0000-000000000005', 'tym', 'rucne'),
  ('70000000-0000-0000-0000-000000000005', 'vice_ico', 'rucne');
set local role authenticated;
select testy.projde($$insert into public.chat_messages (service_id, sender_id, text) values ('70000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000d1', 'ahoj')$$, '6 chat s nárokem tym jde');
select testy.projde($$insert into public.firmy (service_id, nazev, kod) values ('70000000-0000-0000-0000-000000000005', 'Druhá firma', 'DF')$$, '6 firma s nárokem vice_ico jde');
select testy.rovno(true, public.stejny_servis_jako('00000000-0000-0000-0000-0000000000d2'), '6 PIN s nárokem tym jde');
select testy.projde($$insert into public.odmeny_vyplaty (service_id, user_id, obdobi, castka) values ('70000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000d2', '2026-11', 100)$$, '6 výplata odměny s nárokem tym jde');
select testy.projde($$select public.set_member_capabilities('70000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000d2', '{"can_manage_documents": true}'::jsonb)$$, '6 přidat oprávnění s nárokem tym jde');
reset role;
-- Vypršení nároku: existující data zůstávají upravitelná, nový zápis ne.
update public.service_entitlements set valid_until = now() - interval '1 minute'
 where service_id = '70000000-0000-0000-0000-000000000005' and module in ('tym', 'vice_ico');
set local role authenticated;
select testy.projde($$update public.firmy set nazev = 'Druhá firma s.r.o.' where service_id = '70000000-0000-0000-0000-000000000005'$$, '6 vypršelo více IČO: existující firmu jde upravit');
select testy.ma_selhat($$insert into public.firmy (service_id, nazev, kod) values ('70000000-0000-0000-0000-000000000005', 'Třetí', 'TR')$$, 'více IČO', '6 vypršelo více IČO: novou firmu ne');
select testy.ma_selhat($$update public.odmeny_vyplaty set castka = 200 where service_id = '70000000-0000-0000-0000-000000000005'$$, 'není v tarifu', '6 vypršel tým: výplatu odměny měnit nejde');
select testy.ma_selhat($$insert into public.chat_messages (service_id, sender_id, text) values ('70000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000d1', 'po konci')$$, 'není v tarifu', '6 vypršel tým: chat nejde');
select testy.rovno(false, public.stejny_servis_jako('00000000-0000-0000-0000-0000000000d2'), '6 vypršel tým: PIN přepnutí nejde');
reset role;
-- Majitel aplikace (root) bránou projde.
select set_config('request.jwt.claim.sub', 'f3b27eb3-7059-48e0-839f-de1eb988fe70', true);
select testy.projde($$insert into public.firmy (service_id, nazev, kod) values ('70000000-0000-0000-0000-000000000005', 'Od majitele', 'OM')$$, '6 root bránou projde');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 7. Přechod existujících servisů (stejná funkce jako v migraci)
-- ════════════════════════════════════════════════════════════════════════
begin;
insert into public.services (id, name) values
  ('70000000-0000-0000-0000-000000000011', 'Ruční trvalý'),
  ('70000000-0000-0000-0000-000000000012', 'Ruční dočasný'),
  ('70000000-0000-0000-0000-000000000013', 'Zkušební'),
  ('70000000-0000-0000-0000-000000000014', 'Bez API');
insert into public.service_entitlements (service_id, module, valid_until, zdroj) values
  ('70000000-0000-0000-0000-000000000011', 'access', null, 'rucne'),
  ('70000000-0000-0000-0000-000000000011', 'api_catalog', null, 'rucne'),
  ('70000000-0000-0000-0000-000000000012', 'access', now() + interval '20 days', 'rucne'),
  ('70000000-0000-0000-0000-000000000012', 'api_catalog', now() + interval '10 days', 'faktura'),
  ('70000000-0000-0000-0000-000000000013', 'access', now() + interval '5 days', 'zkusebni'),
  ('70000000-0000-0000-0000-000000000013', 'api_catalog', now() + interval '5 days', 'zkusebni'),
  ('70000000-0000-0000-0000-000000000014', 'access', null, 'rucne'),
  ('70000000-0000-0000-0000-000000000014', 'api_inventory', null, 'rucne');
select public._jobi_prevod_doplnky_2026();
select testy.rovno(true, public.has_entitlement('70000000-0000-0000-0000-000000000011', 'web_cenik') and public.has_entitlement('70000000-0000-0000-0000-000000000011', 'tym'), '7 ruční servis s API: Jobi Web i tým');
select testy.rovno(null::timestamptz, (select valid_until from public.service_entitlements where service_id = '70000000-0000-0000-0000-000000000011' and module = 'web_formulare'), '7 trvalý zůstává trvalý');
select testy.rovno(
  (select valid_until from public.service_entitlements where service_id = '70000000-0000-0000-0000-000000000012' and module = 'api_catalog'),
  (select valid_until from public.service_entitlements where service_id = '70000000-0000-0000-0000-000000000012' and module = 'rezervace_ceny'),
  '7 dočasný nárok zůstává dočasný (stejný konec)');
select testy.rovno('rucne', (select zdroj from public.service_entitlements where service_id = '70000000-0000-0000-0000-000000000012' and module = 'rezervace_ceny'), '7 z faktury se převádí jako ruční se stejným koncem');
select testy.rovno('zkusebni', (select zdroj from public.service_entitlements where service_id = '70000000-0000-0000-0000-000000000013' and module = 'tym'), '7 zkušební zůstává zkušební');
select testy.rovno(false, public.has_entitlement('70000000-0000-0000-0000-000000000014', 'web_cenik'), '7 servis bez api_catalog Jobi Web nedostane (dosud ho neměl)');
select testy.rovno(true, public.has_entitlement('70000000-0000-0000-0000-000000000014', 'api_inventory') and public.has_entitlement('70000000-0000-0000-0000-000000000014', 'vice_ico'), '7 servis bez api_catalog: sklad API i IČO zůstávají');
select testy.rovno(0, public._jobi_prevod_doplnky_2026(), '7 druhé spuštění nic nepřidá');
rollback;

\echo 'tarify_doplnky.sql: vše prošlo'
