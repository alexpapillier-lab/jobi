-- Pojistky SMS a e-mailů, bezpečnostní audit a hlídání hlídače
-- (migrace 20261229100000_pojistky_a_bezpecnostni_audit.sql).
--
-- Hlídá: vypínač zastaví SMS i e-maily (poplach majiteli ne), denní strop
-- platformy i servisu a minutový strop, výjimku servisu, zápis zastavených
-- odeslání, audit změn rolí / tokenů / nároků (append-only, bez hashe tokenu),
-- podklady poplachů a to, že nastavení mění jen majitel aplikace.
--
-- Běží proti LOKÁLNÍ databázi se stuby Supabase a všemi migracemi, NIKDY
-- proti produkci (scripts/test-migrace-na-cisto.sh, SQL_TESTY=1).
-- Vše v jedné transakci s ROLLBACK.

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
grant execute on all functions in schema testy to authenticated, anon;

begin;
set client_min_messages = warning;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f0', 'pojistky-root@example.com'),
  ('00000000-0000-0000-0000-0000000000f1', 'pojistky-a@example.com'),
  ('00000000-0000-0000-0000-0000000000f2', 'pojistky-b@example.com')
on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000f0')
  on conflict (klic) do update set hodnota = excluded.hodnota;
-- Servis A existuje „dlouho“ (nový admin v něm je poplach), B vzniká teď.
insert into public.services (id, name, created_at) values
  ('f1000000-0000-0000-0000-000000000001', 'Pojistky A', now() - interval '30 days'),
  ('f2000000-0000-0000-0000-000000000001', 'Pojistky B', now());
insert into public.service_memberships (service_id, user_id, role) values
  ('f1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f1', 'owner'),
  ('f2000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f2', 'owner');
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
  ('f1000000-0000-0000-0000-000000000001', 'sms', null, 1000, 'rucne'),
  ('f2000000-0000-0000-0000-000000000001', 'sms', null, 1000, 'rucne');

set client_min_messages = notice;
select set_config('request.jwt.claim.role', 'service_role', true);

-- Malé stropy, ať se dají ověřit pár odesláními.
update public.pojistky_odesilani set strop_den_platforma = 5, strop_den_servis = 3, strop_minuta_platforma = 100, strop_minuta_servis = 100
 where kanal in ('sms', 'email');

-- ── 1. SMS: denní strop servisu, pak platformy
select testy.rovno('rezervovano', public.sms_rezervuj('f1000000-0000-0000-0000-000000000001', 2, 'k1') ->> 'vysledek', '1 první SMS projde');
select testy.rovno('rezervovano', public.sms_rezervuj('f1000000-0000-0000-0000-000000000001', 1, 'k2') ->> 'vysledek', '1 druhá SMS (3 segmenty) projde');
select testy.rovno('strop_den_servis', public.sms_rezervuj('f1000000-0000-0000-0000-000000000001', 1, 'k3') ->> 'duvod', '1 čtvrtý segment servisu A zastaví strop servisu');
select testy.rovno('rezervovano', public.sms_rezervuj('f2000000-0000-0000-0000-000000000001', 2, 'k4') ->> 'vysledek', '1 servis B projde (platforma 5)');
select testy.rovno('strop_den_platforma', public.sms_rezervuj('f2000000-0000-0000-0000-000000000001', 1, 'k5') ->> 'duvod', '1 šestý segment zastaví strop platformy');
select testy.rovno(2::bigint, (select count(*) from public.pojistky_udalosti where kanal = 'sms'), '1 obě zastavení jsou v logu');
select testy.rovno(0::bigint, (select count(*) from public.sms_rezervace where klic in ('k3', 'k5')), '1 zastavená SMS nemá rezervaci');

-- ── 2. Opakovaný požadavek na odeslanou zprávu projde i nad stropem (nic neodešle)
select public.sms_rezervace_dokonci((select id from public.sms_rezervace where klic = 'k1'), 'odeslano', 'SM1', null);
select testy.rovno('uz_odeslano', public.sms_rezervuj('f1000000-0000-0000-0000-000000000001', 2, 'k1') ->> 'vysledek', '2 opakování vrátí uz_odeslano');

-- ── 3. Výjimka servisu přebíjí výchozí strop servisu
update public.pojistky_odesilani set strop_den_platforma = null where kanal = 'sms';
insert into public.pojistky_servis (service_id, kanal, strop_den) values ('f1000000-0000-0000-0000-000000000001', 'sms', 10);
select testy.rovno('rezervovano', public.sms_rezervuj('f1000000-0000-0000-0000-000000000001', 1, 'k6') ->> 'vysledek', '3 výjimka 10 pustí servis A dál');

-- ── 4. Minutový strop servisu
update public.pojistky_odesilani set strop_minuta_servis = 3 where kanal = 'sms';
select testy.rovno('strop_minuta_servis', public.sms_rezervuj('f1000000-0000-0000-0000-000000000001', 1, 'k7') ->> 'duvod', '4 čtvrtá zpráva servisu za minutu neprojde');

-- ── 5. Vypínač SMS
update public.pojistky_odesilani set strop_minuta_servis = null, vypnuto = true where kanal = 'sms';
select testy.rovno('vypnuto', public.sms_rezervuj('f2000000-0000-0000-0000-000000000001', 1, 'k8') ->> 'duvod', '5 vypnuté SMS neodejdou');
select testy.rovno('pojistka', public.sms_rezervuj('f2000000-0000-0000-0000-000000000001', 1, 'k8') ->> 'vysledek', '5 výsledek je pojistka');
-- Chybějící nastavení = vypnuto (fail closed).
delete from public.pojistky_odesilani where kanal = 'sms';
select testy.rovno('vypnuto', public.sms_rezervuj('f2000000-0000-0000-0000-000000000001', 1, 'k9') ->> 'duvod', '5 bez řádku nastavení SMS neodejdou');

-- ── 6. E-maily: stropy, vypínač, poplach projde vždy
select testy.rovno(true, (public.email_rezervuj('f1000000-0000-0000-0000-000000000001', 'faktura', 2) ->> 'ok')::boolean, '6 e-mail projde');
select testy.rovno('strop_den_servis', public.email_rezervuj('f1000000-0000-0000-0000-000000000001', 'faktura', 2) ->> 'duvod', '6 strop servisu u e-mailů');
select testy.rovno(true, (public.email_rezervuj(null, 'pozvanka', 3) ->> 'ok')::boolean, '6 e-mail bez servisu projde (platforma 5)');
select testy.rovno('strop_den_platforma', public.email_rezervuj(null, 'pozvanka', 1) ->> 'duvod', '6 strop platformy u e-mailů');
update public.pojistky_odesilani set vypnuto = true where kanal = 'email';
select testy.rovno('vypnuto', public.email_rezervuj(null, 'reset_hesla', 1) ->> 'duvod', '6 vypnuté e-maily neodejdou');
select testy.rovno(true, (public.email_rezervuj(null, 'poplach', 1) ->> 'ok')::boolean, '6 poplach majiteli projde i při vypnutí');
select testy.rovno(3::bigint, (select count(*) from public.email_odeslane), '6 počítadlo má jen odeslané e-maily');

-- ── 7. Bezpečnostní audit: role, token, nárok bez stropu
insert into public.service_memberships (service_id, user_id, role) values
  ('f1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f2', 'owner');
update public.service_memberships set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000f1';
update public.service_memberships set capabilities = '{}'::jsonb where user_id = '00000000-0000-0000-0000-0000000000f2' and service_id = 'f1000000-0000-0000-0000-000000000001';
select testy.rovno(1::bigint, (select count(*) from public.bezpecnostni_audit where tabulka = 'service_memberships' and akce = 'update'), '7 změna role je v auditu, změna capabilities ne');
select testy.rovno('service_role', (select kdo_role from public.bezpecnostni_audit where tabulka = 'service_memberships' and akce = 'update'), '7 audit zná roli volajícího');
insert into public.api_tokens (service_id, name, token_hash, scopes) values
  ('f1000000-0000-0000-0000-000000000001', 'Web', 'tajny-hash-0123456789', array['read']);
select testy.rovno(false, (select po::text like '%tajny-hash%' from public.bezpecnostni_audit where tabulka = 'api_tokens'), '7 hash tokenu v auditu není');
update public.service_entitlements set quota = null where service_id = 'f2000000-0000-0000-0000-000000000001' and module = 'sms';

do $$
begin
  update public.bezpecnostni_audit set kdo_role = 'x';
  raise exception 'FAIL 7: audit jde upravit';
exception when insufficient_privilege then
  raise notice 'ok  7 audit nejde upravit';
end $$;
do $$
begin
  delete from public.bezpecnostni_audit;
  raise exception 'FAIL 7: audit jde smazat';
exception when insufficient_privilege then
  raise notice 'ok  7 audit nejde smazat';
end $$;

-- ── 8. Podklady poplachů
select public.hlidac_zapis_beh('hlidac', 0, 1, false);
-- A: owner f1 při přípravě (servis A je starý), změna owner→admin, nový owner f2.
-- Zakladatel B (servis vznikl teď) ani skrytý root owner se nepočítají.
select testy.rovno(3, jsonb_array_length(public.bezpecnost_podnety(now() - interval '1 hour') -> 'role'),
  '8 poplach: nové role admin/owner jen ve starém servisu, bez roota');
select testy.rovno(1, jsonb_array_length(public.bezpecnost_podnety(now() - interval '1 hour') -> 'api_tokeny'), '8 poplach: nový API token');
select testy.rovno(1, jsonb_array_length(public.bezpecnost_podnety(now() - interval '1 hour') -> 'sms_bez_stropu'), '8 poplach: SMS bez stropu');
select testy.rovno(true, (public.bezpecnost_podnety(now() - interval '1 hour') -> 'hlidac' ->> 'posledni') is not null, '8 heartbeat hlídače');
select testy.rovno(true, jsonb_array_length(public.bezpecnost_podnety(now() - interval '1 hour') -> 'zablokovano') >= 4, '8 souhrn zastavených odeslání');

-- ── 9. Klient: čte jen majitel aplikace, nastavuje jen majitel aplikace
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000f1', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select testy.rovno(0::bigint, (select count(*) from public.bezpecnostni_audit), '9 člen servisu audit nevidí');
select testy.rovno(0::bigint, (select count(*) from public.pojistky_odesilani), '9 člen servisu nastavení nevidí');
do $$
begin
  perform public.owner_pojistka_nastav('email', '{"vypnuto": false}', 'zkouska zapnuti', 'klic-12345678');
  raise exception 'FAIL 9: člen servisu přepnul vypínač';
exception when insufficient_privilege then
  raise notice 'ok  9 člen servisu vypínač nepřepne';
end $$;
do $$
begin
  perform public.email_rezervuj(null, 'x', 1);
  raise exception 'FAIL 9: klient volá email_rezervuj';
exception when insufficient_privilege then
  raise notice 'ok  9 klient email_rezervuj nezavolá';
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000f0', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select testy.rovno(false, (public.owner_pojistka_nastav('email', '{"vypnuto": false, "strop_den_servis": null}', 'zase zapnout', 'klic-12345678') ->> 'opakovani')::boolean, '9 root zapne e-maily');
select testy.rovno(true, (public.owner_pojistka_nastav('email', '{"vypnuto": true}', 'zase zapnout', 'klic-12345678') ->> 'opakovani')::boolean, '9 stejný klíč = jedna operace');
select testy.rovno(false, (select vypnuto from public.pojistky_odesilani where kanal = 'email'), '9 e-maily jsou zapnuté');
select testy.rovno(true, (select strop_den_servis is null from public.pojistky_odesilani where kanal = 'email'), '9 null = bez stropu');
select testy.rovno('zapnuto', (select akce from public.owner_provoz_audit where objekt = 'pojistka' and klic = 'klic-12345678'), '9 změna je v historii');
select testy.rovno(false, (public.owner_pojistka_nastav('sms', '{"vypnuto": true}', 'nouzove vypnuti', 'klic-sms-0000001') ->> 'opakovani')::boolean, '9 root vypne SMS i bez řádku nastavení');
do $$
begin
  perform public.owner_pojistka_nastav('sms', '{"strop_den_servis": -1}', 'spatny strop', 'klic-sms-0000002');
  raise exception 'FAIL 9: záporný strop prošel';
exception when sqlstate '22023' then
  raise notice 'ok  9 záporný strop neprojde';
end $$;
do $$
begin
  perform public.owner_pojistka_nastav('sms', '{"vypnuto": true}', 'x', 'klic-sms-0000003');
  raise exception 'FAIL 9: změna bez důvodu prošla';
exception when sqlstate '22023' then
  raise notice 'ok  9 bez důvodu neprojde';
end $$;
select testy.rovno(false, (public.owner_pojistka_servis('f1000000-0000-0000-0000-000000000001', 'sms', null, 'zrusit vyjimku', 'klic-vyj-0000001') ->> 'opakovani')::boolean, '9 root zruší výjimku');
select testy.rovno(0::bigint, (select count(*) from public.pojistky_servis), '9 výjimka je pryč');
select testy.rovno(false, (public.owner_hlidani_nastav(90, 'pomaly cron', 'klic-hli-0000001') ->> 'opakovani')::boolean, '9 root nastaví hlídání');
select testy.rovno(true, (public.owner_pojistky_stav() -> 'kanaly') is not null and jsonb_array_length(public.owner_pojistky_stav() -> 'kanaly') = 2, '9 stav pojistek pro Owner');
select testy.rovno(true, (select count(*) from public.bezpecnostni_audit) > 0, '9 root audit čte');
reset role;

rollback;
