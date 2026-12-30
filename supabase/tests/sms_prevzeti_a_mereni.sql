-- Potvrzené převzetí SMS, měření buzení a sestavení aplikace
-- (migrace 20270316100000_sms_prevzeti_a_mereni.sql). Souběh: soubeh_sms_prevzeti.sh.
-- Běží proti LOKÁLNÍ databázi, nikdy proti produkci. Vše končí ROLLBACK.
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
    return;
  end;
  raise exception 'FAIL %: mělo selhat, prošlo (%).', p_popis, p_sql;
end $$;
create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text)
returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je; end if;
end $$;
grant execute on all functions in schema testy to authenticated, anon;

begin;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000003a1', 'prevzeti-majitel@example.com');
insert into public.services (id, name) values
  ('c1000000-0000-0000-0000-000000000001', 'Servis Převzetí'),
  ('c2000000-0000-0000-0000-000000000001', 'Servis Druhý');
insert into public.service_memberships (service_id, user_id, role) values ('c1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000003a1', 'owner');
insert into public.service_entitlements (service_id, module, active, quota, zdroj)
select s.id, m, true, null, 'rucne' from public.services s cross join unnest(array['access', 'sms']) m where s.name in ('Servis Převzetí', 'Servis Druhý')
  on conflict (service_id, module) do update set active = true, quota = null, valid_until = null;
insert into public.sms_brany (id, service_id, cislo, token_otisk, sparovano_at, naposledy_at, pripraveno) values
  ('c1000000-0000-0000-0000-0000000000f1', 'c1000000-0000-0000-0000-000000000001', '+420601000061', public._sms_brana_otisk(repeat('p', 64)), now(), now(), true),
  ('c2000000-0000-0000-0000-0000000000f1', 'c2000000-0000-0000-0000-000000000001', '+420601000062', public._sms_brana_otisk(repeat('q', 64)), now(), now(), true);
insert into public.sms_conversations (id, service_id, customer_phone) values ('c1000000-0000-0000-0000-0000000000c1', 'c1000000-0000-0000-0000-000000000001', '+420609000061');

-- Zpráva č. n ve frontě i v chatu, stará p_stari.
create function pg_temp.zprava(n integer, p_stari interval default '1 minute') returns void language plpgsql as $$
declare v_sid text := 'iph_prevzeti_' || n;
begin
  insert into public.sms_brana_fronta (id, service_id, brana_id, rezervace_id, sid, telefon, text, created_at)
  values (pg_temp.f(n), 'c1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-0000000000f1', gen_random_uuid(), v_sid, '+420609000061', 'Text ' || n, now() - p_stari);
  insert into public.sms_messages (id, conversation_id, direction, body, twilio_sid, status)
  values (pg_temp.m(n), 'c1000000-0000-0000-0000-0000000000c1', 'outbound', 'Text ' || n, v_sid, 'accepted');
end $$;
create function pg_temp.f(n integer) returns uuid language sql immutable as $$ select ('c1000000-0000-0000-0001-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.m(n integer) returns uuid language sql immutable as $$ select ('c1000000-0000-0000-0002-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.stav(n integer) returns text language sql security definer as
$$ select f.stav || ' ' || m.status || ' ' || coalesce(m.chyba_kod, '-') from public.sms_brana_fronta f join public.sms_messages m on m.twilio_sid = f.sid where f.id = pg_temp.f(n) $$;
create function pg_temp.nabidka(p_klic text default repeat('p', 64)) returns text language sql as
$$ select coalesce(string_agg(x ->> 'text', ', ' order by o), '') from jsonb_array_elements(public.sms_brana_vyzvedni2(p_klic, true, '1.1') -> 'zpravy') with ordinality t(x, o) $$;
create function pg_temp.prevzato(p_klic text, variadic n integer[]) returns text language sql as
$$ select public.sms_brana_prevzato(p_klic, (select array_agg(pg_temp.f(i)) from unnest(n) i))::text $$;
create function pg_temp.ids(variadic n integer[]) returns text language sql as $$ select coalesce(jsonb_agg(pg_temp.f(i) order by o), '[]')::text from unnest(n) with ordinality t(i, o) $$;
create function pg_temp.jako_majitel(p text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000003a1","role":"authenticated"}', true),
          set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000003a1', true), set_config('request.jwt.claim.role', 'authenticated', true);
  execute p into v;
  perform set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'service_role', true);
  return v;
end $$;

-- ── Práva: telefon volá jako anon s klíčem, měření zapisuje jen server ──
set local role anon;
select testy.ma_selhat($$select public.sms_brana_vyzvedni2('nesmysl', true, '1')$$, 'není spárovaný', 'nabídka jen s klíčem');
select testy.ma_selhat($$select public.sms_brana_prevzato('nesmysl', '{}')$$, 'není spárovaný', 'převzetí jen s klíčem');
select testy.ma_selhat($$select public.sms_brana_probuzeno('nesmysl', gen_random_uuid(), now())$$, 'není spárovaný', 'probuzení jen s klíčem');
select testy.ma_selhat($$select public.sms_brana_sestaveni('nesmysl', '1', null)$$, 'není spárovaný', 'sestavení jen s klíčem');
select testy.ma_selhat($$select public.sms_brana_buzeni_apple(gen_random_uuid(), 200, 'x', null)$$, 'permission denied', 'odpověď Applu zapisuje jen server');
select testy.ma_selhat($$select public.sms_brana_buzeni_uklid()$$, 'permission denied', 'úklid jen server');
select testy.ma_selhat($$select * from public.sms_brana_buzeni$$, 'permission denied', 'měření není čitelné');
reset role;

-- ── Ztracená odpověď na nabídku: zpráva čeká dál a nabídne se znovu ──
select pg_temp.zprava(1, '4 minutes'), pg_temp.zprava(2, '3 minutes'), pg_temp.zprava(3, '2 minutes'), pg_temp.zprava(4, '1 minute');
set local role anon;
select testy.rovno(0, jsonb_array_length(public.sms_brana_vyzvedni2(repeat('p', 64), false, '1.1') -> 'zpravy'), 'nepřipravený telefon nic nedostane');
select testy.rovno('Text 1, Text 2, Text 3', pg_temp.nabidka(), 'nejvýš tři nejstarší');
select testy.rovno('Text 1, Text 2, Text 3', pg_temp.nabidka(), 'nepotvrzené se nabídnou znovu');
select testy.rovno('', pg_temp.nabidka(repeat('q', 64)), 'cizí telefon je nedostane');
select testy.rovno('[]', pg_temp.prevzato(repeat('q', 64), 1, 2), 'cizí telefon je nepřevezme');
select public.sms_brana_vysledek(repeat('p', 64), pg_temp.f(1), true);
reset role;
select testy.rovno('ceka accepted -', pg_temp.stav(1), 'bez potvrzení zpráva čeká a výsledek se nepřijme');
select testy.rovno(true, (select nabidnuto_at is not null and vydano_at is null from public.sms_brana_fronta where id = pg_temp.f(1)), 'ví se, že byla nabídnutá');

-- ── Převzetí a ztracená odpověď na něj ──
set local role anon;
select testy.rovno(pg_temp.ids(1, 2), pg_temp.prevzato(repeat('p', 64), 2, 1), 'telefon smí odeslat');
select testy.rovno(pg_temp.ids(1, 2), pg_temp.prevzato(repeat('p', 64), 1, 2), 'opakovaný dotaz vrátí totéž');
select testy.rovno('[]', public.sms_brana_prevzato(repeat('p', 64), '{}')::text, 'prázdný seznam');
select testy.rovno('[]', public.sms_brana_prevzato(repeat('p', 64), null)::text, 'chybějící seznam');
select testy.rovno('[]', public.sms_brana_prevzato(repeat('p', 64), array[gen_random_uuid()])::text, 'neznámé id');
select testy.rovno('Text 3, Text 4', pg_temp.nabidka(), 'převzaté se už nenabízejí');
reset role;
select testy.rovno('vydano accepted -', pg_temp.stav(1), 'převzatá = vydaná');
-- Opakovaný dotaz posune čtvrthodinu do nejistoty: telefon teprve teď smí odeslat.
update public.sms_brana_fronta set vydano_at = now() - interval '14 minutes' where id = pg_temp.f(1);
select testy.rovno(pg_temp.ids(1), pg_temp.prevzato(repeat('p', 64), 1), 'pozdní opakování ještě platí');
select testy.rovno(true, (select vydano_at = now() from public.sms_brana_fronta where id = pg_temp.f(1)), 'lhůta běží od posledního dotazu');
select public.sms_brana_vysledek(repeat('p', 64), pg_temp.f(1), true);
select testy.rovno('odeslano sent -', pg_temp.stav(1), 'výsledek po převzetí');
select testy.rovno('[]', pg_temp.prevzato(repeat('p', 64), 1), 'odeslaná se už nevydá');
-- Bez výsledku po čtvrthodině nejistá a dál nedostupná.
update public.sms_brana_fronta set vydano_at = now() - interval '16 minutes' where id = pg_temp.f(2);
select testy.rovno(1, public.sms_brana_uklid(), 'úklid uzavře převzatou bez výsledku');
select testy.rovno('nejiste failed iphone_nejiste', pg_temp.stav(2), 'nejistá');
select testy.rovno('[]', pg_temp.prevzato(repeat('p', 64), 2), 'nejistá se nevydá');

-- ── Stažení ──
select testy.rovno('stazeno', pg_temp.jako_majitel(format('select public.sms_brana_stahni(%L)', pg_temp.m(3))), 'nabídnutou jde stáhnout');
select testy.rovno(pg_temp.ids(4), pg_temp.prevzato(repeat('p', 64), 3, 4), 'stažená mezi nabídkou a potvrzením chybí');
select testy.rovno('propadlo canceled iphone_stazeno', pg_temp.stav(3), 'stažená zůstala stažená');
select testy.rovno('nejde', pg_temp.jako_majitel(format('select public.sms_brana_stahni(%L)', pg_temp.m(4))), 'převzatou stáhnout nejde');
-- Kdo si stav přečetl před převzetím, nesmí z převzaté udělat jistě neodeslanou.
select public._sms_brana_uzavri(pg_temp.f(4), 'propadlo', 'iphone_odpojen');
select testy.rovno('nejiste failed iphone_nejiste', pg_temp.stav(4), 'převzatá nikdy „propadlo“');

-- ── Propadnutí po dvou hodinách ──
select pg_temp.zprava(5, '119 minutes');
select testy.rovno('Text 5', pg_temp.nabidka(), 'těsně před lhůtou se nabídne');
update public.sms_brana_fronta set created_at = now() - interval '121 minutes' where id = pg_temp.f(5);
select testy.rovno('[]', pg_temp.prevzato(repeat('p', 64), 5), 'po dvou hodinách už převzít nejde');
select testy.rovno('', pg_temp.nabidka(), 'ani nabídnout');
select testy.rovno(1, public.sms_brana_uklid(), 'úklid ji nechá propadnout');
select testy.rovno('propadlo failed iphone_offline', pg_temp.stav(5), 'nepotvrzená propadla jako čekající');

-- ── Starší aplikace vedle nové ──
select pg_temp.zprava(6);
select testy.rovno('Text 6', pg_temp.nabidka(), 'nabídka');
select testy.rovno(1, jsonb_array_length(public.sms_brana_vyzvedni(repeat('p', 64), true) -> 'zpravy'), 'stará cesta zprávu vydá');
select testy.rovno('[]', pg_temp.prevzato(repeat('p', 64), 6), 'vydaná starou cestou se podruhé nepotvrdí');
select public.sms_brana_vysledek(repeat('p', 64), pg_temp.f(6), true);
select testy.rovno('odeslano sent -', pg_temp.stav(6), 'stará cesta funguje beze změny');
select pg_temp.zprava(7);
select testy.rovno(pg_temp.ids(7), pg_temp.prevzato(repeat('p', 64), 7), 'převzetí');
select testy.rovno(0, jsonb_array_length(public.sms_brana_vyzvedni(repeat('p', 64), true) -> 'zpravy'), 'převzatou stará cesta nevydá');

-- ── Upozornění: telefon se hlásí, ale nabídnutou zprávu nepotvrzuje ──
create function pg_temp.online() returns boolean language sql as $$ select public._sms_brana_online(b) from public.sms_brany b where b.id = 'c1000000-0000-0000-0000-0000000000f1' $$;
select pg_temp.zprava(8, '10 minutes');
select testy.rovno(true, pg_temp.online(), 'dlouhá fronta sama není potíž');
select testy.rovno('Text 8', pg_temp.nabidka(), 'nabídka');
select testy.rovno(true, pg_temp.online(), 'čerstvá nabídka není potíž');
update public.sms_brana_fronta set nabidnuto_at = now() - interval '4 minutes' where id = pg_temp.f(8);
select testy.rovno(false, pg_temp.online(), 'nepotvrzuje = potíž');
select testy.rovno(pg_temp.ids(8), pg_temp.prevzato(repeat('p', 64), 8), 'potvrzení');
select testy.rovno(true, pg_temp.online(), 'po potvrzení v pořádku');

-- ── Zamčený servis ──
select pg_temp.zprava(9);
select testy.rovno('Text 9', pg_temp.nabidka(), 'nabídka před zamčením');
update public.service_entitlements set active = false where service_id = 'c1000000-0000-0000-0000-000000000001' and module = 'access';
select testy.rovno(true, coalesce(public.servis_zamceni_duvod('c1000000-0000-0000-0000-000000000001'), '') <> '', 'servis je zamčený');
select testy.rovno('', pg_temp.nabidka(), 'zamčený servis SMS nenabízí');
select testy.rovno(pg_temp.ids(8), pg_temp.prevzato(repeat('p', 64), 8, 9), 'zamčený nepřevezme nic nového, rozdělanou dokončí');
update public.service_entitlements set active = true where service_id = 'c1000000-0000-0000-0000-000000000001' and module = 'access';
select testy.rovno(pg_temp.ids(9), pg_temp.prevzato(repeat('p', 64), 9), 'po odemčení zase');

-- ── Sestavení aplikace, nové spárování a odpojení ──
set local role anon;
select public.sms_brana_sestaveni(repeat('p', 64), '10', '2099-01-01');
reset role;
select testy.rovno(true, (select sestaveni = '10' and testflight_do is null from public.sms_brany where cislo = '+420601000061'), 'nesmyslné datum se zahodí');
select public.sms_brana_sestaveni(repeat('p', 64), '11', now() + interval '80 days');
create function pg_temp.prehled() returns jsonb language sql as $$ select pg_temp.jako_majitel($q$select public.sms_brany_prehled('c1000000-0000-0000-0000-000000000001') -> 0$q$)::jsonb $$;
select testy.rovno(true, (select x ->> 'sestaveni' = '11' and (x ->> 'testflight_do')::timestamptz = now() + interval '80 days' and x ->> 'cislo' = '+420601000061' from pg_temp.prehled() x), 'web vidí sestavení a platnost');
select public.sms_brana_sestaveni(repeat('p', 64), '<b>', null);
select testy.rovno(true, (select x ? 'sestaveni' and x ->> 'sestaveni' is null and x ->> 'testflight_do' is null from pg_temp.prehled() x), 'mimo TestFlight null');
select public.sms_brana_sestaveni(repeat('p', 64), '11', now() + interval '80 days');
select pg_temp.zprava(10), pg_temp.zprava(11);
select testy.rovno(pg_temp.ids(10), pg_temp.prevzato(repeat('p', 64), 10), 'převzala stará instalace');
update public.sms_brany set token_otisk = public._sms_brana_otisk(repeat('r', 64)) where cislo = '+420601000061';
select testy.rovno(true, (select sestaveni is null and testflight_do is null from public.sms_brany where cislo = '+420601000061'), 'nový telefon nemá platnost předchozího');
select testy.ma_selhat($$select public.sms_brana_prevzato(repeat('p', 64), '{}')$$, 'není spárovaný', 'starý klíč');
select testy.rovno(pg_temp.ids(11), pg_temp.prevzato(repeat('r', 64), 10, 11), 'převzatou jiným telefonem nedostane, čekající ano');
select pg_temp.zprava(12);
select testy.rovno('Text 12', pg_temp.nabidka(repeat('r', 64)), 'nabídka před odpojením');

-- ── Měření buzení (pg_net tu není, proto náhražka) ──
create temp table volani (telo jsonb) on commit drop;
create schema if not exists net;
create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds integer) returns bigint language sql as $$ insert into volani values (body); select 1::bigint $$;
create or replace function public.automations_cron_secret() returns text language sql as $$ select 'tajne'::text $$;
set local allow_system_table_mods = on;
insert into pg_extension (oid, extname, extowner, extnamespace, extrelocatable, extversion)
select 987654, 'pg_net', 10, 'net'::regnamespace, false, 'test' where not exists (select 1 from pg_extension where extname = 'pg_net');
select public._sms_brana_probud('c1000000-0000-0000-0000-0000000000f1', 'sms');
select testy.rovno(0::bigint, (select count(*) from volani) + (select count(*) from public.sms_brana_buzeni), 'mimo režim server se nebudí ani neměří');
update public.sms_brany set rezim = 'server', push_token = repeat('ab', 32) where cislo = '+420601000061';
select public._sms_brana_probud('c1000000-0000-0000-0000-0000000000f1', 'sms');
select testy.rovno(true, (select v.telo ->> 'budik' = z.id::text and v.telo ->> 'druh' = 'sms' and z.druh = 'sms' and z.zadano_at is not null from volani v, public.sms_brana_buzeni z), 'budík nese id měření');
create function pg_temp.budik() returns uuid language sql security definer as $$ select id from public.sms_brana_buzeni $$;
select public.sms_brana_buzeni_apple(pg_temp.budik(), 200, 'APNS-1', null);
select public.sms_brana_buzeni_apple(pg_temp.budik(), 500, 'APNS-2', 'x');
set local role anon;
select public.sms_brana_probuzeno(repeat('q', 64), pg_temp.budik(), now());
reset role;
select testy.rovno(true, (select probuzeno_at is null from public.sms_brana_buzeni), 'cizí telefon hlášení nezapíše');
set local role anon;
select public.sms_brana_probuzeno(repeat('r', 64), pg_temp.budik(), now() - interval '2 seconds');
select public.sms_brana_probuzeno(repeat('r', 64), pg_temp.budik(), now() + interval '9 seconds');
select public.sms_brana_probuzeno(repeat('r', 64), gen_random_uuid(), now());
reset role;
select testy.rovno(true, (select apple_http = 200 and apple_id = 'APNS-1' and apple_at is not null and probuzeno_at = now() and probuzeno_telefon_at = now() - interval '2 seconds' from public.sms_brana_buzeni), 'celá cesta, platí první hlášení');
-- Porucha měření buzení nezastaví.
delete from volani;
alter table public.sms_brana_buzeni add constraint porucha check (druh <> 'upominka');
select public._sms_brana_probud('c1000000-0000-0000-0000-0000000000f1', 'upominka');
select testy.rovno(true, (select telo ->> 'druh' = 'upominka' and telo ->> 'budik' is null from volani), 'bez měření se budí dál');
update public.sms_brana_buzeni set zadano_at = now() - interval '31 days';
select public._sms_brana_probud('c1000000-0000-0000-0000-0000000000f1', 'kontrola');
select public.sms_brana_buzeni_uklid();
select testy.rovno('kontrola', (select string_agg(druh, ',') from public.sms_brana_buzeni), 'po 30 dnech se maže');

-- Odpojení: převzatá je nejistá, jen nabídnutá jistě neodešla, měření zmizí.
select public.sms_brana_konec(repeat('r', 64));
select testy.rovno('nejiste failed iphone_nejiste', pg_temp.stav(11), 'odpojení: převzatá nejistá');
select testy.rovno('propadlo failed iphone_odpojen', pg_temp.stav(12), 'odpojení: nabídnutá propadla');
select testy.rovno(0::bigint, (select count(*) from public.sms_brana_buzeni), 'odpojením zmizí i měření');
rollback;
