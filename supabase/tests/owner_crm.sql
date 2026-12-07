-- Testy migrací 20261221100000_owner_audit a 20261221110000_owner_crm
-- (Owner Audit Trail, CRM zákazníků, zájemci, kontakty, poznámky, úkoly, příležitosti).
--
-- Jen LOKÁLNÍ databáze se všemi migracemi, nikdy produkce:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/owner_crm.sql
-- Vše v jedné transakci s ROLLBACK.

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
create or replace function testy.jako(p_uzivatel uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', p_uzivatel, 'role', 'authenticated', 'email', 'test@test.local')::text, true); end $$;
grant usage on schema testy to authenticated, anon;
grant execute on all functions in schema testy to authenticated, anon;

-- ── Data ───────────────────────────────────────────────────────────────────
insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-0000000000a1', 'root@test.local'),
 ('00000000-0000-0000-0000-0000000000b1', 'vlastnik@test.local'),
 ('00000000-0000-0000-0000-0000000000c1', 'clen@test.local')
on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1')
on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name) values
 ('dddddddd-0000-0000-0000-000000000001', 'Servis CRM Alfa'),
 ('dddddddd-0000-0000-0000-000000000002', 'Opravna Beta s.r.o.');
insert into public.service_memberships (service_id, user_id, role) values
 ('dddddddd-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000b1', 'owner'),
 ('dddddddd-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'member');
insert into public.platby_nastaveni (service_id, cena_mesicne, tarif) values ('dddddddd-0000-0000-0000-000000000001', 1490, 'business');

create temp table stav_pred as
  select (select md5(coalesce(string_agg(t::text, '|' order by t.service_id), '')) from public.platby_nastaveni t) as platby_nastaveni,
         (select md5(coalesce(string_agg(t::text, '|' order by t.id), '')) from public.service_entitlements t) as naroky,
         (select md5(coalesce(string_agg(t::text, '|' order by t.service_id, t.user_id), '')) from public.service_memberships t) as clenstvi,
         (select count(*) from public.platby) as platby;
grant select on stav_pred to authenticated;

-- ── Oprávnění: vlastník servisu, člen, anon ────────────────────────────────
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000b1');
select testy.ma_selhat($$select public.crm_zakaznik_uloz('dddddddd-0000-0000-0000-000000000001', '{"vztah":"riziko"}', null, null, 'klic-vlastnik-01')$$, 'Jen majitel', 'vlastník servisu: CRM profil odmítnut');
select testy.ma_selhat($$select public.crm_zajemce_uloz(null, '{"nazev":"Cizí zájemce"}', null, false, 'klic-vlastnik-02')$$, 'Jen majitel', 'vlastník servisu: zájemce odmítnut');
select testy.ma_selhat($$select public.crm_poznamka_uloz(null, '{"service_id":"dddddddd-0000-0000-0000-000000000001","text":"x"}', 'klic-vlastnik-03')$$, 'Jen majitel', 'vlastník servisu: poznámka odmítnuta');
select testy.ma_selhat($$select public.crm_ukol_uloz(null, '{"nazev":"x"}', 'klic-vlastnik-04')$$, 'Jen majitel', 'vlastník servisu: úkol odmítnut');
select testy.ma_selhat($$select * from public.crm_zajemce_duplicity('Alfa', null, null)$$, 'Jen majitel', 'vlastník servisu: kontrola duplicit odmítnuta');
select testy.ma_selhat($$insert into public.crm_zakaznici (service_id) values ('dddddddd-0000-0000-0000-000000000001')$$, 'permission denied', 'vlastník servisu: přímý zápis CRM odmítnut');
select testy.rovno((select count(*)::int from public.owner_audit), 0, 'vlastník servisu: audit nevidí');
reset role;
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000c1');
select testy.ma_selhat($$select public.crm_zakaznik_uloz('dddddddd-0000-0000-0000-000000000001', '{"vztah":"riziko"}', null, null, 'klic-clen-0001')$$, 'Jen majitel', 'člen servisu: CRM profil odmítnut');
select testy.ma_selhat($$select public.owner_audit_vrat(1, 'x', 'klic-clen-0002')$$, 'Jen majitel', 'člen servisu: vrácení změny odmítnuto');
reset role;
set local role anon;
select testy.ma_selhat($$select public.crm_zakaznik_uloz('dddddddd-0000-0000-0000-000000000001', '{"vztah":"riziko"}', null, null, 'klic-anon-001')$$, 'permission denied', 'anon: bez práva spustit');
select testy.ma_selhat($$select count(*) from public.crm_zajemci$$, 'permission denied', 'anon: tabulky nečte');
select testy.ma_selhat($$select count(*) from public.owner_audit$$, 'permission denied', 'anon: audit nečte');
reset role;
select testy.rovno((select bool_and(p.prosecdef and p.proconfig @> array['search_path=public'] and not has_function_privilege('anon', p.oid, 'execute'))
  from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'crm\_%' or p.proname in ('owner_audit_vrat', 'owner_audit_zapis'))), true, 'security definer, pevný search_path, anon nemá execute');
select testy.rovno(has_function_privilege('authenticated', 'public.owner_audit_zapis(uuid, uuid, text, text, text, jsonb, jsonb, text, text, boolean, bigint)', 'execute'), false, 'audit nejde zapsat přímo z klienta');

-- ── Root: zájemci, duplicity, idempotence ──────────────────────────────────
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno((public.crm_zajemce_uloz(null, '{"nazev":"Mobil Gama","ico":"12345678","zdroj":"doporuceni","hodnota_mesicne":1490,"dalsi_krok":"Zavolat","kontakt":{"jmeno":"Jan Novák","telefon":"+420 777 000 111"}}', null, false, 'klic-zajemce-01') ->> 'ok')::boolean, true, 'root: zájemce založen i s kontaktem');
select testy.rovno((public.crm_zajemce_uloz(null, '{"nazev":"Mobil Gama","ico":"12345678"}', null, false, 'klic-zajemce-01') ->> 'opakovani')::boolean, true, 'opakované odeslání se stejným klíčem nic nezdvojí');
select testy.rovno((select count(*)::int from public.crm_zajemci where nazev = 'Mobil Gama'), 1, 'jeden zájemce');
select testy.rovno((select count(*)::int from public.crm_kontakty k join public.crm_zajemci z on z.id = k.zajemce_id where z.nazev = 'Mobil Gama' and k.hlavni), 1, 'hlavní kontakt zájemce');
select testy.ma_selhat($$select public.crm_zajemce_uloz(null, '{"nazev":"Úplně jiný název","ico":"12345678"}', null, true, 'klic-zajemce-02')$$, 'Možná duplicita', 'stejné IČO odmítnuto i s potvrzením');
select testy.ma_selhat($$select public.crm_zajemce_uloz(null, '{"nazev":"MOBIL  gama"}', null, false, 'klic-zajemce-03')$$, 'Možná duplicita', 'stejný normalizovaný název bez potvrzení odmítnut');
select testy.ma_selhat($$select public.crm_zajemce_uloz(null, '{"nazev":"Opravna Beta"}', null, false, 'klic-zajemce-04')$$, 'servis „Opravna Beta s.r.o.“', 'shoda s názvem servisu (bez právní formy) odmítnuta');
select testy.rovno((public.crm_zajemce_uloz(null, '{"nazev":"Mobil gama"}', null, true, 'klic-zajemce-05') ->> 'ok')::boolean, true, 'podobný název s výslovným potvrzením projde (žádné slučování)');
select testy.rovno((select count(*)::int from public.crm_zajemci where lower(replace(nazev, ' ', '')) = 'mobilgama'), 2, 'dva samostatné záznamy, nic se nesloučilo');
select testy.rovno((select count(*)::int from public.crm_zajemce_duplicity('Gama', null, null)), 0, 'krátký podřetězec se nehlásí');
select testy.rovno((select count(*)::int from public.crm_zajemce_duplicity('Mobil Gama Plzeň', null, null)), 2, 'podobné názvy se nabídnou jako možné duplicity');
select testy.ma_selhat($$select public.crm_zajemce_uloz(null, '{"nazev":"X","tarif":"enterprise"}', null, false, 'klic-zajemce-06')$$, 'Neznámé pole', 'neznámé pole odmítnuto');
select testy.ma_selhat($$select public.crm_zajemce_uloz(null, '{"nazev":"Y"}', null, false, 'kratky')$$, 'klíč', 'chybějící/krátký klíč odmítnut');

-- Fáze: audit, konflikt verze, důvod neúspěchu
select testy.rovno((public.crm_zajemce_uloz((select id from public.crm_zajemci where ico = '12345678'), '{"faze":"zkusebni"}', 1, false, 'klic-faze-0001') ->> 'verze')::int, 2, 'změna fáze zvedne verzi');
select testy.rovno((select akce || ':' || (puvodni ->> 'faze') || '>' || (nove ->> 'faze') from public.owner_audit where klic = 'klic-faze-0001'), 'faze:novy>zkusebni', 'audit změny fáze');
select testy.ma_selhat($$select public.crm_zajemce_uloz((select id from public.crm_zajemci where ico = '12345678'), '{"faze":"platici"}', 1, false, 'klic-faze-0002')$$, 'mezitím', 'zastaralá verze odmítnuta');
select testy.ma_selhat($$select public.crm_zajemce_uloz((select id from public.crm_zajemci where ico = '12345678'), '{"faze":"neuspesna"}', null, false, 'klic-faze-0003')$$, 'důvod', 'neúspěch bez důvodu odmítnut');
select testy.rovno((public.crm_zajemce_uloz((select id from public.crm_zajemci where ico = '12345678'), '{"faze":"platici"}', 2, false, 'klic-faze-0004') ->> 'ok')::boolean, true, 'fáze Platící zákazník');

-- Propojení se servisem
select testy.rovno((public.crm_zajemce_propojit((select id from public.crm_zajemci where ico = '12345678'), 'dddddddd-0000-0000-0000-000000000001', 'klic-propoj-01') ->> 'ok')::boolean, true, 'výslovné propojení zájemce se servisem');
select testy.rovno((select vztah || ':' || zdroj from public.crm_zakaznici where service_id = 'dddddddd-0000-0000-0000-000000000001'), 'novy:doporuceni', 'CRM profil založen ze zájemce');
select testy.ma_selhat($$select public.crm_zajemce_propojit((select id from public.crm_zajemci where nazev = 'Mobil gama'), 'dddddddd-0000-0000-0000-000000000001', 'klic-propoj-02')$$, 'propojený se zájemcem', 'servis nejde propojit s druhým zájemcem');
select testy.ma_selhat($$select public.crm_zajemce_propojit((select id from public.crm_zajemci where ico = '12345678'), 'dddddddd-0000-0000-0000-000000000002', 'klic-propoj-03')$$, 'už je propojený', 'zájemce nejde propojit s druhým servisem');
select testy.ma_selhat($$select public.crm_zajemce_odpojit((select id from public.crm_zajemci where ico = '12345678'), '', 'klic-odpoj-001')$$, 'důvod', 'odpojení bez důvodu odmítnuto');

-- ── CRM profil servisu a vrácení změny ─────────────────────────────────────
select testy.rovno((public.crm_zakaznik_uloz('dddddddd-0000-0000-0000-000000000001', '{"vztah":"aktivni","zacatek_spoluprace":"2026-11-01","stitky":["VIP"," vip2 ","VIP"],"podminky":"Sleva 10 % do 2027","dalsi_kontakt":"2026-12-20"}', 1, null, 'klic-crm-00001') ->> 'verze')::int, 2, 'CRM profil uložen');
select testy.rovno((select array_to_string(stitky, ',') from public.crm_zakaznici where service_id = 'dddddddd-0000-0000-0000-000000000001'), 'VIP,vip2', 'štítky očištěné a bez duplicit');
select testy.rovno((select vratitelne and akce = 'vztah' and (puvodni ->> 'vztah') = 'novy' and (nove ->> 'podminky') = 'Sleva 10 % do 2027' from public.owner_audit where klic = 'klic-crm-00001'), true, 'audit s původní a novou hodnotou, vratitelný');
select testy.rovno((public.crm_zakaznik_uloz('dddddddd-0000-0000-0000-000000000001', '{"vztah":"aktivni"}', 2, null, 'klic-crm-00002') ->> 'bezeZmeny')::boolean, true, 'beze změny se nic nezapíše');
select testy.rovno((select count(*)::int from public.owner_audit where klic = 'klic-crm-00002'), 0, 'beze změny bez auditu');
select testy.ma_selhat($$select public.crm_zakaznik_uloz('dddddddd-0000-0000-0000-000000000001', '{"vztah":"ukonceny"}', null, null, 'klic-crm-00003')$$, 'crm_zakaznici_check', 'ukončení bez důvodu odmítnuto');
select testy.ma_selhat($$select public.crm_zakaznik_uloz('dddddddd-0000-0000-0000-000000000001', '{"cena_mesicne":1}', null, null, 'klic-crm-00004')$$, 'Neznámé pole', 'cizí pole (cena) odmítnuto');
select testy.ma_selhat($$select public.crm_zakaznik_uloz('dddddddd-0000-0000-0000-000000000001', '{"vztah":"riziko"}', 1, null, 'klic-crm-00005')$$, 'mezitím', 'souběžná změna (stará verze) odmítnuta');
select testy.rovno((public.owner_audit_vrat((select id from public.owner_audit where klic = 'klic-crm-00001'), 'Omyl', 'klic-vrat-0001') ->> 'ok')::boolean, true, 'vrácení změny CRM');
select testy.rovno((select vztah || ':' || coalesce(podminky, '-') || ':' || cardinality(stitky) from public.crm_zakaznici where service_id = 'dddddddd-0000-0000-0000-000000000001'), 'novy:-:0', 'hodnoty vráceny');
select testy.rovno((select akce || ':' || (vraci_id is not null)::text || ':' || duvod from public.owner_audit where klic = 'klic-vrat-0001'), 'vraceni:true:Omyl', 'vrácení je nový auditní záznam s důvodem');
select testy.ma_selhat($$select public.owner_audit_vrat((select id from public.owner_audit where klic = 'klic-crm-00001'), 'Znovu', 'klic-vrat-0002')$$, 'už byla vrácena', 'dvojí vrácení odmítnuto');
select public.crm_zakaznik_uloz('dddddddd-0000-0000-0000-000000000001', '{"vztah":"riziko"}', null, null, 'klic-crm-00006');
select public.crm_zakaznik_uloz('dddddddd-0000-0000-0000-000000000001', '{"vztah":"aktivni"}', null, null, 'klic-crm-00007');
select testy.ma_selhat($$select public.owner_audit_vrat((select id from public.owner_audit where klic = 'klic-crm-00006'), 'Starší', 'klic-vrat-0003')$$, 'změnilo', 'vrácení přepsané změny odmítnuto');
select testy.ma_selhat($$select public.owner_audit_vrat((select id from public.owner_audit where klic = 'klic-propoj-01'), 'x', 'klic-vrat-0004')$$, 'nelze bezpečně vrátit', 'propojení nejde vrátit obecným vrácením');

-- ── Kontakty, poznámky, úkoly, příležitosti ────────────────────────────────
select public.crm_kontakt_uloz(null, 'dddddddd-0000-0000-0000-000000000001', null, '{"jmeno":"Petra Malá","email":"petra@example.cz","hlavni":true}', 'klic-kontakt-01');
select testy.rovno((select (nove -> 'pole') ? 'email' and not (nove ? 'email') and puvodni is null from public.owner_audit where klic = 'klic-kontakt-01'), true, 'audit kontaktu bez osobních údajů');
select testy.ma_selhat($$select public.crm_kontakt_uloz(null, 'dddddddd-0000-0000-0000-000000000001', (select id from public.crm_zajemci limit 1), '{"jmeno":"Dvojí"}', 'klic-kontakt-02')$$, 'crm_kontakty_check', 'kontakt patří právě k jednomu cíli');
select public.crm_poznamka_uloz(null, '{"service_id":"dddddddd-0000-0000-0000-000000000001","typ":"telefonat","text":"Volal kvůli SMS limitu, zájem o Enterprise."}', 'klic-pozn-0001');
select testy.rovno((select autor || ':' || autor_email || ':' || typ from public.crm_poznamky where text like 'Volal%'), '00000000-0000-0000-0000-0000000000a1:test@test.local:telefonat', 'poznámka má autora a typ');
select testy.rovno((select nove::text not like '%Enterprise%' from public.owner_audit where klic = 'klic-pozn-0001'), true, 'text poznámky není v auditu');
select public.crm_poznamka_uloz((select id from public.crm_poznamky where text like 'Volal%'), '{"pripnuto":true}', 'klic-pozn-0002');
select testy.rovno((select akce from public.owner_audit where klic = 'klic-pozn-0002'), 'pripnuta', 'připnutí v auditu');
select public.crm_poznamka_archivuj((select id from public.crm_poznamky where text like 'Volal%'), 'klic-pozn-0003');
select testy.rovno((select archivovano_at is not null and not pripnuto from public.crm_poznamky where text like 'Volal%'), true, 'archivace místo smazání');
select public.crm_ukol_uloz(null, '{"nazev":"Zavolat kvůli prodloužení","termin":"2026-12-01","priorita":"vysoka","service_id":"dddddddd-0000-0000-0000-000000000001"}', 'klic-ukol-0001');
select public.crm_ukol_uloz((select id from public.crm_ukoly where nazev like 'Zavolat%'), '{"stav":"hotovo"}', 'klic-ukol-0002');
select testy.rovno((select stav || ':' || (dokonceno_at is not null)::text from public.crm_ukoly where nazev like 'Zavolat%'), 'hotovo:true', 'úkol dokončen s časem');
select testy.rovno((select (puvodni ->> 'stav') || '>' || (nove ->> 'stav') from public.owner_audit where klic = 'klic-ukol-0002'), 'otevreny>hotovo', 'audit stavu úkolu');
select public.crm_prilezitost_uloz(null, '{"nazev":"Přechod na Enterprise","typ":"tarif","signal":"sms-limit","mrr_navyseni":1000,"service_id":"dddddddd-0000-0000-0000-000000000001"}', null, 'klic-prilez-01');
select testy.rovno((public.crm_prilezitost_uloz((select id from public.crm_prilezitosti where nazev like 'Přechod%'), '{"stav":"vyhrana"}', 1, 'klic-prilez-02') ->> 'verze')::int, 2, 'příležitost vyhrána');
select testy.ma_selhat($$select public.crm_prilezitost_uloz((select id from public.crm_prilezitosti where nazev like 'Přechod%'), '{"stav":"prohrana"}', 2, 'klic-prilez-03')$$, 'důvod', 'prohra bez důvodu odmítnuta');

-- Nic z toho nezměnilo tarif, nároky, členství ani platby (porovnání bez RLS, jako vlastník DB).
reset role;
select testy.rovno((select platby_nastaveni from stav_pred), (select md5(coalesce(string_agg(t::text, '|' order by t.service_id), '')) from public.platby_nastaveni t), 'tarif a cena beze změny');
select testy.rovno((select naroky from stav_pred), (select md5(coalesce(string_agg(t::text, '|' order by t.id), '')) from public.service_entitlements t), 'nároky beze změny');
select testy.rovno((select clenstvi from stav_pred), (select md5(coalesce(string_agg(t::text, '|' order by t.service_id, t.user_id), '')) from public.service_memberships t), 'členství beze změny');
select testy.rovno((select platby from stav_pred), (select count(*) from public.platby), 'platby beze změny');
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');

-- ── Audit je jen pro zápis ─────────────────────────────────────────────────
select testy.ma_selhat($$insert into public.owner_audit (entita, akce) values ('crm_zakaznik', 'podvrh')$$, 'permission denied', 'root nezapíše audit přímo');
select testy.ma_selhat($$update public.owner_audit set duvod = 'x'$$, 'permission denied', 'root audit neupraví');
select testy.ma_selhat($$delete from public.owner_audit$$, 'permission denied', 'root audit nesmaže');
select testy.rovno((select count(*)::int > 10 from public.owner_audit), true, 'root audit čte');
reset role;
select testy.ma_selhat($$update public.owner_audit set duvod = 'x'$$, 'nelze upravit', 'ani vlastník tabulky audit neupraví (trigger)');
select testy.ma_selhat($$delete from public.owner_audit$$, 'nelze upravit', 'ani vlastník tabulky audit nesmaže (trigger)');
select testy.rovno(public._owner_audit_bez_tajemstvi('{"api_key":"x","Token":"y","heslo":"z","nazev":"ok"}'), '{"nazev":"ok"}'::jsonb, 'tajemství se do auditu nedostanou');

-- ── Smazání servisu: CRM kaskádou pryč, audit zůstává, zájemce jen ztratí vazbu ──
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select public.delete_service_for_root('dddddddd-0000-0000-0000-000000000001');
select testy.rovno((select count(*)::int from public.crm_zakaznici where service_id = 'dddddddd-0000-0000-0000-000000000001')
  + (select count(*)::int from public.crm_poznamky where service_id = 'dddddddd-0000-0000-0000-000000000001')
  + (select count(*)::int from public.crm_ukoly where service_id = 'dddddddd-0000-0000-0000-000000000001')
  + (select count(*)::int from public.crm_kontakty where service_id = 'dddddddd-0000-0000-0000-000000000001'), 0, 'smazání servisu smaže jeho CRM záznamy');
select testy.rovno((select service_id is null from public.crm_zajemci where ico = '12345678'), true, 'zájemce zůstal bez vazby');
select testy.rovno((select count(*)::int > 0 from public.owner_audit where service_id = 'dddddddd-0000-0000-0000-000000000001'), true, 'audit smazání servisu přežije');

\o
select 'owner_crm.sql: vše prošlo' as vysledek;
rollback;
