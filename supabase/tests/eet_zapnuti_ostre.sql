-- EET: zapnutí ostré evidence z aplikace – hned, nebo od zadaného času
-- (migrace 20270217100000_eet_zapnuti_ostre.sql).
--
-- Běží proti LOKÁLNÍ databázi se všemi migracemi, NIKDY proti produkci
-- (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1). Vše v transakci
-- s rollbackem. Nic se neodesílá. Firmy a EIČ jsou smyšlené.
--
--   O1 kdo smí a co musí být připraveno (certifikát firmy, EIČ, provozovna),
--   O2 naplánování: do zadaného času se nic neeviduje, plán jde zrušit,
--   O3 hranice: platba před časem zapnutí se neeviduje (ani zapsaná později),
--      platba přesně v čase zapnutí ano; půlnoc 1. 1. 2027 pražského času,
--   O4 víc firem na jedné pobočce: každá podle svého stavu,
--   O5 storno a vratka přes hranici přepnutí,
--   O6 zapnutí hned, hromadné zapnutí, uložení nastavení prostředí nevrací,
--   O7 čas zapnutí nastal, ale certifikát mezitím chybí nebo je testovací.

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

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000eec01', 'eeto-vlastnik@example.com'), ('00000000-0000-0000-0000-0000000eec02', 'eeto-technik@example.com') on conflict do nothing;

set client_min_messages = notice;

begin;

-- Čtyři poplatníci na jedné pobočce a pokladně:
--   hlavní firma – ostrý certifikát, vše připraveno,
--   firma A      – ostrý certifikát, vše připraveno,
--   firma B      – testovací certifikát (zkušební provoz),
--   firma C      – ostrý certifikát, ale bez čísla provozovny.
set local session_replication_role = replica;
insert into public.services (id, name, active) values ('ec000000-0000-4000-8000-00000000000a', 'EET ostrá evidence', true);
insert into public.service_settings (service_id, config) values ('ec000000-0000-4000-8000-00000000000a', '{"companyData": {"name": "Hlavní opravna s.r.o.", "ico": "11111111"}}'::jsonb)
  on conflict (service_id) do update set config = excluded.config;
insert into public.service_entitlements (service_id, module, zdroj) values
  ('ec000000-0000-4000-8000-00000000000a', 'access', 'rucne'), ('ec000000-0000-4000-8000-00000000000a', 'vice_ico', 'rucne'), ('ec000000-0000-4000-8000-00000000000a', 'branches', 'rucne'), ('ec000000-0000-4000-8000-00000000000a', 'invoices', 'rucne');
insert into public.service_memberships (service_id, user_id, role, capabilities) values
  ('ec000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000eec01', 'owner', '{}'::jsonb), ('ec000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000eec02', 'member', '{"can_use_pokladna": true}'::jsonb);
insert into public.firmy (id, service_id, nazev, kod, ico) values
  ('ec000000-0000-4000-8000-0000000000f1', 'ec000000-0000-4000-8000-00000000000a', 'Jablečná opravna s.r.o.', 'JA', '22222222'), ('ec000000-0000-4000-8000-0000000000f2', 'ec000000-0000-4000-8000-00000000000a', 'Hrušková opravna s.r.o.', 'HR', '33333333'), ('ec000000-0000-4000-8000-0000000000f3', 'ec000000-0000-4000-8000-00000000000a', 'Švestková opravna s.r.o.', 'SV', '44444444');
insert into public.branches (id, service_id, name) values ('ec000000-0000-4000-8000-0000000000b1', 'ec000000-0000-4000-8000-00000000000a', 'Praha');
insert into public.pokladny (id, service_id, branch_id, nazev) values ('ec000000-0000-4000-8000-0000000000c1', 'ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000b1', 'Praha');
insert into public.eet_nastaveni (id, service_id, firma_id, rezim, prostredi, eic, aktivni_od, cert_cn, cert_platny_od, cert_platny_do, cert_otisk, cert_nahran_at) values
  ('ec000000-0000-4000-8000-0000000000a0', 'ec000000-0000-4000-8000-00000000000a', null,   'jobi', 'playground', 'CZ11111111', now() - interval '5 days', 'CZ11111111', now() - interval '1 day', now() + interval '300 days', 'o0', now()),
  ('ec000000-0000-4000-8000-0000000000a1', 'ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000f1', 'jobi', 'playground', 'CZ22222222', now() - interval '5 days', 'CZ22222222', now() - interval '1 day', now() + interval '300 days', 'o1', now()),
  ('ec000000-0000-4000-8000-0000000000a2', 'ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000f2', 'jobi', 'playground', 'CZ33333333', now() - interval '5 days', 'CZ00000019', now() - interval '1 day', now() + interval '300 days', 'o2', now()),
  ('ec000000-0000-4000-8000-0000000000a3', 'ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000f3', 'jobi', 'playground', 'CZ44444444', now() - interval '5 days', 'CZ44444444', now() - interval '1 day', now() + interval '300 days', 'o3', now());
insert into public.eet_certifikaty (nastaveni_id, service_id, sifra) values ('ec000000-0000-4000-8000-0000000000a0', 'ec000000-0000-4000-8000-00000000000a', '{"v":1}'), ('ec000000-0000-4000-8000-0000000000a1', 'ec000000-0000-4000-8000-00000000000a', '{"v":1}'), ('ec000000-0000-4000-8000-0000000000a2', 'ec000000-0000-4000-8000-00000000000a', '{"v":1}'), ('ec000000-0000-4000-8000-0000000000a3', 'ec000000-0000-4000-8000-00000000000a', '{"v":1}');
insert into public.eet_jednotky (service_id, nastaveni_id, branch_id, id_jednotky) values ('ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000a0', null, '11'), ('ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000a1', null, '21'), ('ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000a2', null, '31');
-- Dřívější potvrzená zkušební tržba firmy A (z doby testovacího certifikátu).
insert into public.pokladna_pohyby (id, service_id, pokladna_id, smer, druh, zpusob, castka, firma_id, klic, created_at)
  values ('ec000000-0000-4000-8000-000000000e01', 'ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000c1', 'prijem', 'prijem', 'cash', 90, 'ec000000-0000-4000-8000-0000000000f1', 'ec000000-0000-4000-8000-000000000901', now() - interval '3 days');
insert into public.eet_trzby (service_id, nastaveni_id, firma_id, pohyb_id, pokladna_id, branch_id, druh, prostredi, eic, id_jednotky, id_pokl, porad_cis, dat_trzby, dat_trzby_at, celk_trzba, stav, pok, prvni_odeslano_at)
  values ('ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000a1', 'ec000000-0000-4000-8000-0000000000f1', 'ec000000-0000-4000-8000-000000000e01', 'ec000000-0000-4000-8000-0000000000c1', 'ec000000-0000-4000-8000-0000000000b1', 'trzba', 'playground', 'CZ00000019', '21', 'P1', 'Z/1', '2026-12-20T10:00:00+01:00', now() - interval '3 days', 90, 'potvrzeno', 'zkusebni-pok', now() - interval '3 days');
set local session_replication_role = origin;

-- ── O1) Kdo smí a co musí být připraveno ─────────────────────────────────
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eec02');
select testy.rovno(testy.chyba($$select * from public.eet_zapnout_ostrou('ec000000-0000-4000-8000-00000000000a', array['ec000000-0000-4000-8000-0000000000a1'::uuid])$$),
  'Ostrou evidenci zapíná majitel nebo správce servisu.', 'O1 technik ostrou evidenci nezapne');
select testy.rovno(testy.chyba($$select public.eet_zrusit_plan_ostre('ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000a1')$$),
  'Ostrou evidenci nastavuje majitel nebo správce servisu.', 'O1 technik plán nezruší');
select testy.prihlas('00000000-0000-0000-0000-0000000eec01');
select testy.rovno((select zapnuto::text || '|' || duvod from public.eet_zapnout_ostrou('ec000000-0000-4000-8000-00000000000a', array['ec000000-0000-4000-8000-0000000000a2'::uuid])),
  'false|Nahraný je testovací certifikát – nahrajte certifikát firmy z DIS+.', 'O1 s testovacím certifikátem to nejde');
select testy.rovno((select zapnuto::text || '|' || duvod from public.eet_zapnout_ostrou('ec000000-0000-4000-8000-00000000000a', array['ec000000-0000-4000-8000-0000000000a3'::uuid])),
  'false|Chybí číslo provozovny.', 'O1 bez čísla provozovny to nejde');
select testy.rovno(testy.chyba($$select * from public.eet_zapnout_ostrou('ec000000-0000-4000-8000-00000000000a', array[gen_random_uuid()])$$),
  'Nastavení EET nepatří tomuto servisu.', 'O1 cizí nastavení zapnout nejde');
select testy.rovno(testy.chyba($$select * from public.eet_zapnout_ostrou('ec000000-0000-4000-8000-00000000000a', null, now() + interval '2 years')$$),
  'Zapnutí jde naplánovat nejvýš rok dopředu.', 'O1 plán nejvýš rok dopředu');
reset role;
select testy.rovno(public.eet_ostra_prekazka((select n from public.eet_nastaveni n where id = 'ec000000-0000-4000-8000-0000000000a1'), now() + interval '2 years'),
  'Certifikát vypršel nebo vyprší dřív, než má ostrá evidence začít.', 'O1 certifikát musí platit i v čase zapnutí');
update public.eet_nastaveni set eic = 'CZ99999999' where id = 'ec000000-0000-4000-8000-0000000000a3';
select testy.rovno(public.eet_ostra_prekazka((select n from public.eet_nastaveni n where id = 'ec000000-0000-4000-8000-0000000000a3')),
  'Certifikát patří jinému EIČ, než má firma vyplněné.', 'O1 certifikát musí patřit EIČ firmy');
update public.eet_nastaveni set eic = 'CZ44444444' where id = 'ec000000-0000-4000-8000-0000000000a3';
select testy.rovno((select count(*)::int from public.eet_nastaveni where service_id = 'ec000000-0000-4000-8000-00000000000a' and (prostredi = 'produkce' or ostry_od is not null)), 0,
  'O1 odmítnuté pokusy nic nezměnily');

-- ── O2) Naplánování všech připravených najednou ──────────────────────────
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eec01');
select testy.rovno((select string_agg(zapnuto::text, ',' order by nastaveni_id) from public.eet_zapnout_ostrou('ec000000-0000-4000-8000-00000000000a', null, now() + interval '8 days')),
  'true,true,false,false', 'O2 hromadně se naplánují jen připravení (hlavní firma a A)');
select testy.rovno((select count(*)::int from public.eet_nastaveni where service_id = 'ec000000-0000-4000-8000-00000000000a' and prostredi = 'playground' and ostry_od > now() and ostry_zapnul = '00000000-0000-0000-0000-0000000eec01'), 2,
  'O2 naplánováno, zatím zkušební režim');
select public.pokladna_zapis('ec000000-0000-4000-8000-0000000000c1', 'prijem', 100, 'cash', 'Prodej', null, 'ec000000-0000-4000-8000-000000000902', null, 'ec000000-0000-4000-8000-0000000000f1');
select testy.rovno((select count(*)::int from public.eet_trzby t where t.pohyb_id = (select id from public.pokladna_pohyby where klic = 'ec000000-0000-4000-8000-000000000902')), 0, 'O2 do zapnutí se platba neeviduje');
select testy.rovno((select count(*)::int from public.eet_neevidovano('ec000000-0000-4000-8000-00000000000a')), 0, 'O2 Pokladna si nestěžuje');
select testy.rovno(public.eet_zrusit_plan_ostre('ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000a0'), true, 'O2 plán jde zrušit');
select testy.rovno((select ostry_od is null from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a0'), true, 'O2 … a je pryč');
select testy.rovno(public.eet_zrusit_plan_ostre('ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000a0'), false, 'O2 zrušit není co');
-- Uložení nastavení (zastaralý formulář) plán ani prostředí nemění.
select public.eet_nastaveni_uloz('ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000f1', 'jobi', 'produkce', 'CZ22222222');
reset role;
select testy.rovno((select prostredi || '|' || (ostry_od > now())::text from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a1'), 'playground|true',
  'O2 eet_nastaveni_uloz prostředí nepřepíná (ani na produkci)');

-- ── O3) Hranice zapnutí ───────────────────────────────────────────────────
-- Čas zapnutí nastal před 10 minutami (v testu čas neposuneme, posuneme plán).
update public.eet_nastaveni set ostry_od = date_trunc('second', now() - interval '10 minutes') where id = 'ec000000-0000-4000-8000-0000000000a1';
-- Platba z doby před zapnutím, zapsaná až po něm (výpadek): neeviduje se.
insert into public.pokladna_pohyby (service_id, pokladna_id, smer, druh, zpusob, castka, firma_id, klic, cas_platby)
  values ('ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000c1', 'prijem', 'prijem', 'cash', 100, 'ec000000-0000-4000-8000-0000000000f1', 'ec000000-0000-4000-8000-000000000903', (select ostry_od - interval '1 second' from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a1'));
select testy.rovno((select count(*)::int from public.eet_trzby t where t.pohyb_id = (select id from public.pokladna_pohyby where klic = 'ec000000-0000-4000-8000-000000000903')), 0, 'O3 platba vteřinu před zapnutím se neeviduje, i když se zapsala po něm');
select testy.rovno((select prostredi || '|' || (aktivni_od = ostry_od)::text from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a1'), 'produkce|true',
  'O3 první platba po čase zapnutí poplatníka přepnula (nikdo neklikal)');
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eec01');
reset role;
insert into public.pokladna_pohyby (service_id, pokladna_id, smer, druh, zpusob, castka, firma_id, klic, cas_platby)
  values ('ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000c1', 'prijem', 'prijem', 'cash', 100, 'ec000000-0000-4000-8000-0000000000f1', 'ec000000-0000-4000-8000-000000000904', (select ostry_od from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a1'));
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eec01');
select public.pokladna_zapis('ec000000-0000-4000-8000-0000000000c1', 'prijem', 100, 'cash', 'Prodej', null, 'ec000000-0000-4000-8000-000000000905', null, 'ec000000-0000-4000-8000-0000000000f1');
reset role;
select testy.rovno((select stav || '|' || prostredi from public.eet_trzby t where t.pohyb_id = (select id from public.pokladna_pohyby where klic = 'ec000000-0000-4000-8000-000000000904')), 'ceka|produkce', 'O3 platba přesně v čase zapnutí je ostrá tržba');
select testy.rovno((select stav || '|' || prostredi || '|' || eic || '|' || id_jednotky from public.eet_trzby t where t.pohyb_id = (select id from public.pokladna_pohyby where klic = 'ec000000-0000-4000-8000-000000000905')), 'ceka|produkce|CZ22222222|21', 'O3 další platba je ostrá, pod EIČ a provozovnou firmy');
-- Půlnoc 1. 1. 2027 pražského času = 31. 12. 2026 23:00 UTC; tržba nese pražský čas.
select testy.rovno(('2027-01-01 00:00:00 Europe/Prague'::timestamptz = '2026-12-31 23:00:00+00'::timestamptz)::text, 'true', 'O3 půlnoc v Praze je 23:00 UTC');
select testy.rovno(public.eet_cas('2026-12-31 23:00:00+00'::timestamptz), '2027-01-01T00:00:00+01:00', 'O3 tržba o půlnoci má datum 1. 1. 2027');
select testy.rovno(public.eet_cas('2026-12-31 22:59:59+00'::timestamptz), '2026-12-31T23:59:59+01:00', 'O3 vteřinu předtím je ještě 31. 12. 2026');
-- Minutový tik přepne i poplatníka, u kterého zatím nikdo neplatil.
update public.eet_nastaveni set ostry_od = now() - interval '1 minute' where id = 'ec000000-0000-4000-8000-0000000000a0';
select testy.rovno(public.eet_ostry_tick(), 1, 'O3 tik přepne poplatníka, kterému nastal čas');
select testy.rovno(public.eet_ostry_tick(), 0, 'O3 … a podruhé už nic');
select testy.rovno((select prostredi from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a0'), 'produkce', 'O3 hlavní firma běží ostře');

-- ── O4) Víc firem na jedné pobočce ───────────────────────────────────────
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eec01');
select public.pokladna_zapis('ec000000-0000-4000-8000-0000000000c1', 'prijem', 100, 'cash', 'Prodej', null, 'ec000000-0000-4000-8000-000000000906', null);
select public.pokladna_zapis('ec000000-0000-4000-8000-0000000000c1', 'prijem', 100, 'cash', 'Prodej', null, 'ec000000-0000-4000-8000-000000000907', null, 'ec000000-0000-4000-8000-0000000000f2');
select public.pokladna_zapis('ec000000-0000-4000-8000-0000000000c1', 'prijem', 100, 'cash', 'Prodej', null, 'ec000000-0000-4000-8000-000000000908', null, 'ec000000-0000-4000-8000-0000000000f3');
reset role;
select testy.rovno((select stav || '|' || prostredi from public.eet_trzby t where t.pohyb_id = (select id from public.pokladna_pohyby where klic = 'ec000000-0000-4000-8000-000000000906')), 'ceka|produkce', 'O4 hlavní firma: ostrá tržba');
select testy.rovno((select stav || '|' || prostredi from public.eet_trzby t where t.pohyb_id = (select id from public.pokladna_pohyby where klic = 'ec000000-0000-4000-8000-000000000907')), 'ceka|playground', 'O4 firma se zkušebním provozem na téže pokladně: zkušební tržba');
select testy.rovno((select count(*)::int from public.eet_trzby t where t.pohyb_id = (select id from public.pokladna_pohyby where klic = 'ec000000-0000-4000-8000-000000000908')), 0, 'O4 firma jen připravená (bez provozovny, nezapnutá): nic');

-- ── O5) Storno a vratka přes hranici ──────────────────────────────────────
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eec01');
select testy.rovno(testy.chyba($$select public.pokladna_storno((select id from public.pokladna_pohyby where klic = 'ec000000-0000-4000-8000-000000000902'), 'omyl')$$), null, 'O5 storno platby z doby před zapnutím projde');
select testy.rovno(testy.chyba($$select public.pokladna_vratit((select id from public.pokladna_pohyby where klic = 'ec000000-0000-4000-8000-000000000901'), 30, 'sleva', 'ec000000-0000-4000-8000-000000000909')$$), null, 'O5 vratka k dřívější zkušební tržbě projde');
select testy.rovno(testy.chyba($$select public.pokladna_vratit((select id from public.pokladna_pohyby where klic = 'ec000000-0000-4000-8000-000000000905'), 40, 'sleva', 'ec000000-0000-4000-8000-000000000910')$$), null, 'O5 vratka k ostré tržbě projde');
reset role;
select testy.rovno((select count(*)::int from public.eet_trzby where nastaveni_id = 'ec000000-0000-4000-8000-0000000000a1' and druh in ('storno', 'vratka') and puvodni_id is distinct from (select id from public.eet_trzby t where t.pohyb_id = (select id from public.pokladna_pohyby where klic = 'ec000000-0000-4000-8000-000000000905'))), 0,
  'O5 storno neevidované platby ani vratka zkušební tržby do ostré evidence nejdou');
select testy.rovno((select druh || '|' || prostredi || '|' || celk_trzba::text from public.eet_trzby where puvodni_id = (select id from public.eet_trzby t where t.pohyb_id = (select id from public.pokladna_pohyby where klic = 'ec000000-0000-4000-8000-000000000905'))), 'vratka|produkce|-40.00',
  'O5 vratka ostré tržby je ostrá');
select testy.rovno((select stav from public.eet_trzby where pohyb_id = 'ec000000-0000-4000-8000-000000000e01'), 'potvrzeno', 'O5 dřívější potvrzená zkušební tržba zůstává');

-- ── O6) Zapnutí hned ──────────────────────────────────────────────────────
insert into public.eet_jednotky (service_id, nastaveni_id, branch_id, id_jednotky) values ('ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000a3', null, '41');
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eec01');
select testy.rovno((select zapnuto::text || '|' || (od <= now())::text from public.eet_zapnout_ostrou('ec000000-0000-4000-8000-00000000000a', array['ec000000-0000-4000-8000-0000000000a3'::uuid])), 'true|true', 'O6 připravenou firmu jde zapnout hned');
select testy.rovno((select duvod from public.eet_zapnout_ostrou('ec000000-0000-4000-8000-00000000000a', array['ec000000-0000-4000-8000-0000000000a3'::uuid])), 'Ostrá evidence už běží.', 'O6 podruhé už běží');
select public.pokladna_zapis('ec000000-0000-4000-8000-0000000000c1', 'prijem', 100, 'cash', 'Prodej', null, 'ec000000-0000-4000-8000-000000000911', null, 'ec000000-0000-4000-8000-0000000000f3');
select public.eet_nastaveni_uloz('ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000f3', 'jobi', 'playground', 'CZ44444444');
reset role;
select testy.rovno((select stav || '|' || prostredi from public.eet_trzby t where t.pohyb_id = (select id from public.pokladna_pohyby where klic = 'ec000000-0000-4000-8000-000000000911')), 'ceka|produkce', 'O6 platba po zapnutí je ostrá tržba');
select testy.rovno((select prostredi from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a3'), 'produkce', 'O6 uložení nastavení ostrou evidenci nevrací do zkušební');
select testy.rovno((select count(*)::int from public.eet_zapnout_ostrou('ec000000-0000-4000-8000-00000000000a')), 1, 'O6 hromadně zbývá jen firma se zkušebním certifikátem');

-- ── O7) Čas zapnutí nastal, ale certifikát mezitím zmizel ────────────────
-- Firma B měla naplánováno; certifikát pak někdo smazal. Povinnost platí:
-- přepne se i tak, tržba čeká ve frontě (nejde odeslat, dokud certifikát chybí).
select public.eet_uloz_certifikat('ec000000-0000-4000-8000-0000000000a2', null, null, null, null, null, null);
update public.eet_nastaveni set ostry_od = now() - interval '1 minute' where id = 'ec000000-0000-4000-8000-0000000000a2';
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eec01');
select public.pokladna_zapis('ec000000-0000-4000-8000-0000000000c1', 'prijem', 100, 'cash', 'Prodej', null, 'ec000000-0000-4000-8000-000000000912', null, 'ec000000-0000-4000-8000-0000000000f2');
reset role;
select testy.rovno((select prostredi || '|' || coalesce(cert_cn, 'bez certifikátu') from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a2'), 'produkce|bez certifikátu',
  'O7 bez certifikátu se v naplánovaný čas přepne i tak');
select testy.rovno((select stav || '|' || prostredi || '|' || eic from public.eet_trzby where pohyb_id = (select id from public.pokladna_pohyby where klic = 'ec000000-0000-4000-8000-000000000912')), 'ceka|produkce|CZ33333333',
  'O7 platba po zapnutí je ostrá tržba a čeká na certifikát');
select testy.rovno((select stav from public.eet_trzby where pohyb_id = (select id from public.pokladna_pohyby where klic = 'ec000000-0000-4000-8000-000000000907')), 'zruseno', 'O7 čekající zkušební tržba se při přepnutí zrušila');
-- Místo certifikátu firmy někdo nahraje testovací: evidence zůstává ostrá,
-- EIČ firmy se nepřepíše a tržba dál čeká na certifikát firmy.
select public.eet_uloz_certifikat('ec000000-0000-4000-8000-0000000000a2', '{"v":1}', 'CZ00000019', now(), now() + interval '1 year', 'otisk-test', null);
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eec01');
select public.pokladna_zapis('ec000000-0000-4000-8000-0000000000c1', 'prijem', 100, 'cash', 'Prodej', null, 'ec000000-0000-4000-8000-000000000913', null, 'ec000000-0000-4000-8000-0000000000f2');
reset role;
select testy.rovno((select prostredi || '|' || eic || '|' || cert_cn from public.eet_nastaveni where id = 'ec000000-0000-4000-8000-0000000000a2'), 'produkce|CZ33333333|CZ00000019',
  'O7 testovací certifikát ostrou evidenci nevrací a EIČ firmy nemění');
select testy.rovno((select string_agg(stav || '|' || prostredi || '|' || eic, ',') from public.eet_trzby where pohyb_id in ((select id from public.pokladna_pohyby where klic = 'ec000000-0000-4000-8000-000000000912'), (select id from public.pokladna_pohyby where klic = 'ec000000-0000-4000-8000-000000000913'))),
  'ceka|produkce|CZ33333333,ceka|produkce|CZ33333333', 'O7 obě tržby čekají v ostré frontě pod EIČ firmy');
select testy.rovno((select count(*)::int from public.eet_neevidovano('ec000000-0000-4000-8000-00000000000a')), 0, 'O7 nic se neztrácí mimo evidenci');

rollback;
