-- Testy provozního centra Owneru (migrace 20261223100000_owner_provoz.sql).
-- Jen LOKÁLNÍ databáze, vše v transakci s ROLLBACK:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/owner_provoz.sql
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null
begin;
create schema if not exists testy;
create or replace function testy.ma_selhat(p_sql text, p_vzor text, p_popis text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then
    if sqlerrm not ilike '%' || p_vzor || '%' then raise exception 'FAIL %: čekal jsem „%“, přišla „%“', p_popis, p_vzor, sqlerrm; end if;
    raise notice 'ok  %', p_popis; return; end;
  raise exception 'FAIL %: mělo selhat, prošlo.', p_popis;
end $$;
create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text) returns void language plpgsql as $$
begin if p_ma is distinct from p_je then raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je; end if; raise notice 'ok  %', p_popis; end $$;
create or replace function testy.jako(p uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true); end $$;
create or replace function testy.server() returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', '{"role":"service_role"}', true); perform set_config('request.jwt.claim.role', 'service_role', true); end $$;
grant usage on schema testy to authenticated, anon; grant execute on all functions in schema testy to authenticated, anon;

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1', 'root@test.local'),
  ('c0de0000-0000-4000-8000-0000000000b1', 'provoz-vlastnik@test.local'),
  ('c0de0000-0000-4000-8000-0000000000b2', 'provoz-cizi@test.local'),
  ('3e2e0000-1111-4222-8333-444455556666', 'e2e@jobi.test') on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1') on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name) values
  ('c0de0000-0000-4000-8000-00000000a001', 'Provoz test A'),
  ('c0de0000-0000-4000-8000-00000000a002', 'Provoz test B'),
  ('c0de0000-0000-4000-8000-00000000a003', 'Provoz test C');
insert into public.service_memberships (service_id, user_id, role) values
  ('c0de0000-0000-4000-8000-00000000a001', 'c0de0000-0000-4000-8000-0000000000b1', 'owner'),
  ('c0de0000-0000-4000-8000-00000000a002', 'c0de0000-0000-4000-8000-0000000000b2', 'owner');

-- Chyby: stejná chyba s jinými čísly, ID a e-mailem = jedna skupina; jiný kód = jiná skupina.
insert into public.error_logs (service_id, user_id, code, message, stack, context, app_version, platform, created_at) values
  ('c0de0000-0000-4000-8000-00000000a001', 'c0de0000-0000-4000-8000-0000000000b1', 'orders.save_failed', 'Uložení zakázky 123 selhalo (HTTP 500) pro jan@firma.cz, id 3f2b1c4d-1111-2222-3333-444455556666', 'Error at token=abc.def eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.sig', '{"ticket_id":"t-1","telefon":"+420 777 123 456"}', '0.9.0', 'macos', now() - interval '2 hours'),
  ('c0de0000-0000-4000-8000-00000000a002', 'c0de0000-0000-4000-8000-0000000000b2', 'orders.save_failed', 'Uložení zakázky 98765 selhalo (HTTP 503) pro eva@jina.cz, id 9a9b1c4d-1111-2222-3333-444455556666', null, '{}', '0.8.0', 'web', now() - interval '1 hour'),
  ('c0de0000-0000-4000-8000-00000000a001', 'c0de0000-0000-4000-8000-0000000000b1', 'sms.send_failed', 'Odeslání SMS selhalo', null, '{}', '0.9.0', 'macos', now() - interval '30 minutes'),
  -- testovací účet a automat: bez p_vcetne_testu se nepočítají
  ('c0de0000-0000-4000-8000-00000000a001', '3e2e0000-1111-4222-8333-444455556666', 'e2e.only', 'Testovací chyba', null, '{}', '0.9.0', 'web', now() - interval '10 minutes'),
  ('c0de0000-0000-4000-8000-00000000a001', 'c0de0000-0000-4000-8000-0000000000b1', 'e2e.only', 'Testovací chyba', null, '{"automat":true}', '0.9.0', 'web', now() - interval '9 minutes');

-- ── Sanitizace a otisk (bez role) ──
select testy.rovno(public._provoz_sanitizuj('Bearer abcdefghijklmnop'), 'Bearer [token]', 'sanitizace: bearer token');
select testy.rovno(public._provoz_sanitizuj('x eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.sig y'), 'x [jwt] y', 'sanitizace: JWT');
select testy.rovno(public._provoz_sanitizuj('mail jan.novak+x@firma.cz'), 'mail [email]', 'sanitizace: e-mail');
select testy.rovno(public._provoz_sanitizuj('tel +420 777 123 456 a 777123456'), 'tel [cislo] a [cislo]', 'sanitizace: telefony');
select testy.rovno(public._provoz_sanitizuj('password=Tajne123 "api_key": "abc" heslo: x'), 'password=[skryto] "api_key": "[skryto]" heslo: [skryto]', 'sanitizace: hesla a klíče');
select testy.rovno(public._provoz_sanitizuj('klic sk_live_ABCDEFGHIJKLMNOPQR konec'), 'klic [klic] konec', 'sanitizace: Stripe klíč');
select testy.rovno(public._provoz_sanitizuj('HTTP 500 po 3 pokusech'), 'HTTP 500 po 3 pokusech', 'sanitizace: běžná čísla zůstanou');
select testy.rovno(public._chyba_otisk('a.b', 'Zakázka 1 pro x@y.cz'), public._chyba_otisk('A.B', 'zakázka 22 pro z@w.com'), 'otisk: čísla, e-maily a velikost písmen nerozhodují');
select testy.rovno(public._chyba_otisk('a.b', 'x') = public._chyba_otisk('a.c', 'x'), false, 'otisk: jiný kód = jiná skupina');
select testy.rovno(public._chyba_otisk('sms.x', 'Číslo +420777123456 token=abc1'), public._chyba_otisk('sms.x', 'Číslo +420 777 999 888 token=zz'), 'otisk: telefon s mezerami a hodnota tajemství nerozhodují');
select testy.rovno(public._chyba_normalizace('Authorization: Bearer abc.def password=Tajne1') ~ '(abc|tajne)', false, 'normalizace: bez hodnot tajemství');
select testy.rovno(public._chyba_otisk('a.b', 'tajne@x.cz') ~ '^[0-9a-f]{16}$', true, 'otisk: 16 hex znaků, nic z hlášky');
select testy.rovno(public._chyba_testovaci(null, '{}'), false, 'testovací: chyba bez uživatele není testovací');

-- ── Nepřihlášený ──
set local role anon;
select testy.ma_selhat($$select * from public.owner_incidenty$$, 'permission denied', 'anon: incidenty');
select testy.ma_selhat($$select * from public.feature_flagy$$, 'permission denied', 'anon: flagy');
select testy.ma_selhat($$select public.owner_provoz_stav()$$, 'permission denied', 'anon: stav Jobi');
select testy.ma_selhat($$select public.feature_flagy_servisu('c0de0000-0000-4000-8000-00000000a001')$$, 'permission denied', 'anon: čtečka flagů');
reset role;

-- ── Vlastník servisu (není root) ──
set local role authenticated;
select testy.jako('c0de0000-0000-4000-8000-0000000000b1');
select testy.ma_selhat($$select public.owner_chyby_skupiny(now() - interval '1 day')$$, 'Jen majitel', 'vlastník: skupiny chyb');
select testy.ma_selhat($$select public.owner_chyby_vyskyty('0123456789abcdef')$$, 'Jen majitel', 'vlastník: výskyty');
select testy.ma_selhat($$select public.owner_chyba_nastav_stav('0123456789abcdef', 'vyresen', null, 'klic-test-0001')$$, 'Jen majitel', 'vlastník: stav chyby');
select testy.ma_selhat($$select public.owner_incident_uloz(null, '{"nazev":"X X X","zavaznost":"nizka"}', 'klic-test-0002')$$, 'Jen majitel', 'vlastník: incident');
select testy.ma_selhat($$select public.owner_flag_uloz('novy_modul', 'Nový modul', null, 'vsichni', 'Spuštění pro všechny', '{}', null, null, 'klic-test-0003')$$, 'Jen majitel', 'vlastník: flag');
select testy.ma_selhat($$select public.owner_flag_skupina('c0de0000-0000-4000-8000-00000000a001', 'interni', 'klic-test-0004')$$, 'Jen majitel', 'vlastník: skupina');
select testy.ma_selhat($$select public.owner_provoz_stav()$$, 'Jen majitel', 'vlastník: stav Jobi');
select testy.ma_selhat($$select public.owner_verze()$$, 'Jen majitel', 'vlastník: verze');
select testy.ma_selhat($$select public.owner_diagnostika_servisu('c0de0000-0000-4000-8000-00000000a001')$$, 'Jen majitel', 'vlastník: diagnostika vlastního servisu');
select testy.ma_selhat($$select public.owner_spotreba_doplnek()$$, 'Jen majitel', 'vlastník: spotřeba');
select testy.ma_selhat($$select public.owner_sms_doruceni(30)$$, 'Jen majitel', 'vlastník: doručení SMS');
select testy.ma_selhat($$select public.owner_kontroly_integrity()$$, 'Jen majitel', 'vlastník: integrita');
select testy.ma_selhat($$insert into public.owner_incidenty (nazev, zavaznost, zacatek) values ('Přímý zápis', 'nizka', now())$$, 'permission denied', 'vlastník: přímý zápis incidentu');
select testy.ma_selhat($$insert into public.feature_skupiny_servisu (service_id, skupina) values ('c0de0000-0000-4000-8000-00000000a001', 'interni')$$, 'permission denied', 'vlastník: přímý zápis do skupiny');
select testy.rovno((select count(*)::int from public.owner_provoz_audit), 0, 'vlastník: audit nevidí');
select testy.ma_selhat($$select public._provoz_sanitizuj('x')$$, 'permission denied', 'vlastník: pomocné funkce nevolá');
reset role;

-- ── Majitel Jobi: chyby ──
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
create temp table sk as select x from jsonb_array_elements(public.owner_chyby_skupiny(now() - interval '1 day')) x;
select testy.rovno((select count(*)::int from sk where x->>'kod' like 'c0de%' or x->>'kod' in ('orders.save_failed', 'sms.send_failed', 'e2e.only')), 2, 'root: 2 skupiny (testovací vynechané)');
select testy.rovno((select (x->>'pocet')::int from sk where x->>'kod' = 'orders.save_failed'), 2, 'root: stejná chyba s jinými čísly = 1 skupina × 2');
select testy.rovno((select (x->>'servisu')::int from sk where x->>'kod' = 'orders.save_failed'), 2, 'root: dotčené servisy');
select testy.rovno((select x->>'ukazka' from sk where x->>'kod' = 'orders.save_failed') like '%@%', false, 'root: ukázka bez e-mailu');
select testy.rovno((select x->>'stav' from sk where x->>'kod' = 'orders.save_failed'), 'novy', 'root: výchozí stav nový');
select testy.rovno((select count(*)::int from jsonb_array_elements(public.owner_chyby_skupiny(now() - interval '1 day', now(), null, null, null, null, true)) x where x->>'kod' = 'e2e.only'), 1, 'root: s testy je vidět i testovací');
select testy.rovno(jsonb_array_length(public.owner_chyby_skupiny(now() - interval '1 day', now(), 'c0de0000-0000-4000-8000-00000000a002')), 1, 'root: filtr servisu');
select testy.rovno(jsonb_array_length(public.owner_chyby_skupiny(now() - interval '1 day', now(), null, 'macos', '0.9.0')) >= 2, true, 'root: filtr platformy a verze');
select testy.ma_selhat($$select public.owner_chyby_skupiny(now() - interval '60 days')$$, '31 dní', 'root: období nejvýš 31 dní');

create temp table ot as select x->>'otisk' as otisk from sk where x->>'kod' = 'orders.save_failed';
grant select on ot, sk to authenticated;
select testy.rovno((select bool_and(not (v::text ~ '(eyJ|jan@|777 123|token=abc)')) from jsonb_array_elements(public.owner_chyby_vyskyty((select otisk from ot))) v), true, 'root: výskyty vyčištěné (JWT, e-mail, telefon, token)');
select testy.rovno((select count(*)::int from jsonb_array_elements(public.owner_chyby_vyskyty((select otisk from ot))) v where v ? 'userId' or v::text like '%c0de0000-0000-4000-8000-0000000000b1%'), 0, 'root: výskyty bez user_id');

select testy.ma_selhat(format($$select public.owner_chyba_nastav_stav(%L, 'ignorovan', 'x', 'klic-test-0101')$$, (select otisk from ot)), 'důvod', 'root: ignorování bez důvodu');
select public.owner_chyba_nastav_stav((select otisk from ot), 'vyresen', null, 'klic-test-0102');
select public.owner_chyba_nastav_stav((select otisk from ot), 'vyresen', null, 'klic-test-0102');
select testy.rovno((select count(*)::int from public.owner_provoz_audit where objekt = 'chyba'), 1, 'root: stejný klíč = jeden zápis');
reset role;
insert into public.error_logs (service_id, user_id, code, message, platform, created_at)
values ('c0de0000-0000-4000-8000-00000000a003', null, 'orders.save_failed', 'Uložení zakázky 5 selhalo (HTTP 500) pro x@y.cz, id 1a9b1c4d-1111-2222-3333-444455556666', 'web', now() + interval '1 second');
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno((select (x->>'opakujeSe')::boolean from jsonb_array_elements(public.owner_chyby_skupiny(now() - interval '1 day', now() + interval '1 minute')) x where x->>'otisk' = (select otisk from ot)), true, 'root: vyřešená chyba se znovu objevila');
select public.owner_chyba_nastav_stav((select otisk from ot), 'resi_se', null, 'klic-test-0103');
select testy.rovno((select akce from public.owner_provoz_audit where klic = 'klic-test-0103'), 'znovu_otevrena', 'root: znovuotevření v auditu');
select public.owner_chyba_nastav_stav((select otisk from ot), 'ignorovan', 'Známá chyba Twilia', 'klic-test-0104');
select testy.rovno((select duvod from public.owner_chyby_stav where otisk = (select otisk from ot)), 'Známá chyba Twilia', 'root: ignorováno s důvodem');

-- ── Incidenty ──
create temp table inc (id uuid); grant all on inc to authenticated;
insert into inc select public.owner_incident_uloz(null, jsonb_build_object('nazev', 'Výpadek SMS', 'zavaznost', 'vysoka', 'casti', jsonb_build_array('sms'),
  'servisy', jsonb_build_array('c0de0000-0000-4000-8000-00000000a001'), 'zacatek', now() - interval '1 hour', 'otisky', jsonb_build_array((select otisk from ot), 'neplatny')), 'klic-test-0201');
select testy.rovno(public.owner_incident_uloz(null, '{"nazev":"Výpadek SMS"}', 'klic-test-0201'), (select id from inc), 'incident: stejný klíč = stejný incident');
select testy.rovno((select cardinality(otisky) from public.owner_incidenty where id = (select id from inc)), 1, 'incident: neplatný otisk se zahodí');
select testy.ma_selhat(format($$select public.owner_incident_uloz(%L, '{"stav":"vyresen"}', 'klic-test-0202')$$, (select id from inc)), 'check', 'incident: vyřešený potřebuje konec');
select testy.ma_selhat(format($$select public.owner_incident_uloz(%L, jsonb_build_object('konec', now() - interval '2 hours'), 'klic-test-0203')$$, (select id from inc)), 'check', 'incident: konec před začátkem');
select testy.ma_selhat($$select public.owner_incident_uloz(null, '{"nazev":"X","casti":["neznamy"]}', 'klic-test-0204')$$, 'check', 'incident: neznámá část / krátký název');
select public.owner_incident_uloz((select id from inc), jsonb_build_object('stav', 'vyresen', 'konec', now(), 'pricina', 'Twilio', 'reseni', 'Restart', 'prevence', 'Hlídač'), 'klic-test-0205');
select testy.rovno((select stav from public.owner_incidenty where id = (select id from inc)), 'vyresen', 'incident: vyřešen');
select testy.rovno((select puvodni->>'stav' from public.owner_provoz_audit where klic = 'klic-test-0205'), 'otevreny', 'incident: audit drží původní stav');
select testy.rovno(jsonb_array_length(public.owner_diagnostika_servisu('c0de0000-0000-4000-8000-00000000a001')->'incidenty') >= 1, true, 'incident: vidět v diagnostice servisu');

-- ── Feature flags ──
select testy.ma_selhat($$select public.owner_flag_uloz('platby_novy', 'Platby nově', null, 'vypnuto', 'Pokus o jméno', '{}', null, null, 'klic-test-0301')$$, 'check', 'flag: zakázané jméno (platby)');
select testy.ma_selhat($$select public.owner_flag_uloz('rls_vypnout', 'RLS vypnout', null, 'vypnuto', 'Pokus o jméno', '{}', null, null, 'klic-test-0302')$$, 'check', 'flag: zakázané jméno (rls)');
select testy.ma_selhat($$select public.owner_flag_uloz('kalendar_v2', 'Kalendář 2', null, 'interni', 'x', '{}', null, null, 'klic-test-0303')$$, 'důvod', 'flag: změna bez důvodu');
select public.owner_flag_uloz('kalendar_v2', 'Kalendář 2', 'Nový kalendář', 'interni', 'Zkouška na interním servisu', '{}', null, null, 'klic-test-0304');
select public.owner_flag_skupina('c0de0000-0000-4000-8000-00000000a001', 'interni', 'klic-test-0305');
select public.owner_flag_skupina('c0de0000-0000-4000-8000-00000000a002', 'beta', 'klic-test-0306');
select testy.rovno(public.feature_flagy_servisu('c0de0000-0000-4000-8000-00000000a001'), array['kalendar_v2'], 'flag interní: interní servis ano');
select testy.rovno(public.feature_flagy_servisu('c0de0000-0000-4000-8000-00000000a002'), '{}'::text[], 'flag interní: beta servis ne');
select public.owner_flag_uloz('kalendar_v2', 'Kalendář 2', 'Nový kalendář', 'beta', 'Rozšíření na beta testery', '{}', null, null, 'klic-test-0307');
select testy.rovno(public.feature_flagy_servisu('c0de0000-0000-4000-8000-00000000a002'), array['kalendar_v2'], 'flag beta: beta servis ano');
select testy.rovno(public.feature_flagy_servisu('c0de0000-0000-4000-8000-00000000a003'), '{}'::text[], 'flag beta: ostatní ne');
select public.owner_flag_uloz('kalendar_v2', 'Kalendář 2', 'Nový kalendář', 'vybrane', 'Jen vybraný servis C', '{}', null, array['c0de0000-0000-4000-8000-00000000a003']::uuid[], 'klic-test-0308');
select testy.rovno(public.feature_flagy_servisu('c0de0000-0000-4000-8000-00000000a003'), array['kalendar_v2'], 'flag vybrané: vybraný ano');
select testy.rovno(public.feature_flagy_servisu('c0de0000-0000-4000-8000-00000000a002'), '{}'::text[], 'flag vybrané: beta už ne');
-- Placený modul: flag bez nároku nic nezpřístupní.
select public.owner_flag_uloz('sms_sablony_v2', 'SMS šablony 2', null, 'vsichni', 'Pro všechny se SMS', '{}', 'sms', null, 'klic-test-0309');
select testy.rovno('sms_sablony_v2' = any (public.feature_flagy_servisu('c0de0000-0000-4000-8000-00000000a003')), false, 'flag + modul: bez nároku vypnuto');
reset role;
select testy.server();
insert into public.service_entitlements (service_id, module, active) values ('c0de0000-0000-4000-8000-00000000a003', 'sms', true);
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno('sms_sablony_v2' = any (public.feature_flagy_servisu('c0de0000-0000-4000-8000-00000000a003')), true, 'flag + modul: s nárokem zapnuto');
-- Závislosti
select public.owner_flag_uloz('kalendar_sdileni', 'Sdílení kalendáře', null, 'vsichni', 'Navazuje na kalendář 2', array['kalendar_v2'], null, null, 'klic-test-0310');
select testy.rovno('kalendar_sdileni' = any (public.feature_flagy_servisu('c0de0000-0000-4000-8000-00000000a002')), false, 'flag: vypnutá závislost = vypnuto');
select testy.rovno('kalendar_sdileni' = any (public.feature_flagy_servisu('c0de0000-0000-4000-8000-00000000a003')), true, 'flag: zapnutá závislost = zapnuto');
select testy.ma_selhat($$select public.owner_flag_uloz('kalendar_v2', 'Kalendář 2', null, 'vybrane', 'Pokus o cyklus', array['kalendar_sdileni'], null, null, 'klic-test-0311')$$, 'cyklus', 'flag: cyklus odmítnut');
select testy.ma_selhat($$select public.owner_flag_uloz('xyz_flag', 'Xyz', null, 'vsichni', 'Neexistující závislost', array['neni_takovy'], null, null, 'klic-test-0312')$$, 'neexistuje', 'flag: neexistující závislost');
select testy.rovno((select count(*)::int from public.owner_provoz_audit where objekt = 'flag' and objekt_id = 'kalendar_v2'), 3, 'flag: historie změn');
reset role;

-- Člen servisu: čtečka jen pro vlastní servis.
set local role authenticated;
select testy.jako('c0de0000-0000-4000-8000-0000000000b1');
select testy.rovno(public.feature_flagy_servisu('c0de0000-0000-4000-8000-00000000a003'), '{}'::text[], 'čtečka: cizí servis = nic');
select testy.rovno((select count(*)::int from public.feature_flagy), 0, 'čtečka: tabulku flagů člen nevidí');
reset role;

-- ── Diagnostika: bez tajemství, telefonů a obsahu ──
select testy.server();
insert into public.service_integrations (service_id, provider, config, active, last_error)
values ('c0de0000-0000-4000-8000-00000000a001', 'idoklad', '{"client_id":"id","client_secret":"TAJNE-SECRET-123"}', true, 'Chyba pro jan@firma.cz +420777123456');
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno(public.owner_diagnostika_servisu('c0de0000-0000-4000-8000-00000000a001')::text ~ '(TAJNE-SECRET|jan@firma|777123456|client_secret)', false, 'diagnostika: bez konfigurace integrací, e-mailů a telefonů');
select testy.rovno((public.owner_diagnostika_servisu('c0de0000-0000-4000-8000-00000000a001')->'integrace'->0->>'chyba')::boolean, true, 'diagnostika: chyba integrace jen jako příznak');
select testy.ma_selhat($$select public.owner_diagnostika_servisu('c0de0000-0000-4000-8000-0000000fffff')$$, 'neexistuje', 'diagnostika: neexistující servis');

-- ── Stav, verze, spotřeba, SMS ──
select testy.rovno(public.owner_provoz_stav() ? 'databaze', true, 'stav: odpověď databáze');
select testy.rovno((select count(*)::int from jsonb_array_elements(public.owner_provoz_stav()->'chyby24h') x where x->>'platforma' = 'macos') >= 1, true, 'stav: chyby podle platformy');
select testy.rovno((select count(*)::int from jsonb_array_elements(public.owner_verze()->'chyby') x where x->>'verze' = '0.8.0' and x->>'platforma' = 'web') >= 1, true, 'verze: chybovost podle verze');
select testy.rovno((select (x->>'clenu')::int from jsonb_array_elements(public.owner_spotreba_doplnek()->'servisy') x where x->>'serviceId' = 'c0de0000-0000-4000-8000-00000000a001'), 1, 'spotřeba: členové bez skrytého majitele');
select testy.rovno(public.owner_sms_doruceni(30) ? 'servisy', true, 'SMS doručení: odpověď');

-- ── Integrita: najde a nic nezmění ──
reset role;
select testy.server();
insert into public.jobi_platby_prijate (prijato, castka, zdroj, service_id, stav, klic) values
  (current_date, 990, 'rucne', 'c0de0000-0000-4000-8000-00000000a001', 'nesparovana', 'test-provoz-dup-1'),
  (current_date, 990, 'rucne', 'c0de0000-0000-4000-8000-00000000a001', 'nesparovana', 'test-provoz-dup-2');
create temp table otisk_dat as select md5(coalesce(string_agg(x::text, ',' order by x::text), '')) as h from (
  select row(p.*)::text from public.jobi_platby_prijate p union all select row(e.*)::text from public.service_entitlements e union all select row(s.*)::text from public.services s) t(x);
grant select on otisk_dat to authenticated;
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno((select count(*)::int from jsonb_array_elements(public.owner_kontroly_integrity()->'nalezy') x where x->>'kontrola' = 'duplicitni_platby' and x->>'serviceId' = 'c0de0000-0000-4000-8000-00000000a001'), 1, 'integrita: duplicitní platba nalezena');
select testy.rovno((select count(*)::int from jsonb_array_elements(public.owner_kontroly_integrity()->'nalezy') x where x->>'kontrola' = 'povinne_udaje' and x->>'popis' like '%vlastníka%' and x->>'serviceId' = 'c0de0000-0000-4000-8000-00000000a003'), 1, 'integrita: servis bez vlastníka nalezen');
reset role;
select testy.rovno((select md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from (
  select row(p.*)::text from public.jobi_platby_prijate p union all select row(e.*)::text from public.service_entitlements e union all select row(s.*)::text from public.services s) t(x)), (select h from otisk_dat), 'integrita: data se nezměnila');

rollback;
\o
\echo 'owner_provoz: vše prošlo'
