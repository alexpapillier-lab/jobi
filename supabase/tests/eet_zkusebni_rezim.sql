-- EET: zkušební režim s ostrým certifikátem netvoří tržby
-- (migrace 20270214100010_eet_zkusebni_bez_trzeb.sql).
--
-- Běží proti LOKÁLNÍ databázi se všemi migracemi, NIKDY proti produkci
-- (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1). Vše v transakci
-- s rollbackem. Nic se neodesílá. Firmy a EIČ jsou smyšlené.
--
--   Z1 zkušební provoz s testovacím certifikátem: tržba vzniká (beze změny),
--   Z2 ostrý certifikát ve zkušebním režimu: platba se zapíše, tržba nevznikne,
--      Pokladna si na neevidované platby nestěžuje,
--   Z3 dvě firmy na jedné pobočce a pokladně: každá podle svého certifikátu,
--   Z4 storno a vratka dřívější potvrzené zkušební tržby neskončí chybou,
--   Z5 nahrání ostrého certifikátu čekající zkušební tržby zruší,
--   Z6 bez certifikátu tržba čeká jako dřív; ostrý provoz beze změny.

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

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000eed01', 'eetz-vlastnik@example.com') on conflict do nothing;

set client_min_messages = notice;

begin;

-- Hlavní firma: zkušební režim bez certifikátu. Firma A: testovací certifikát.
-- Firma B: zatím testovací certifikát (ostrý dostane v Z2). Jedna pobočka, jedna pokladna.
set local session_replication_role = replica;
insert into public.services (id, name, active) values ('ed000000-0000-4000-8000-00000000000a', 'EET zkušební režim', true);
insert into public.service_settings (service_id, config) values ('ed000000-0000-4000-8000-00000000000a', '{"companyData": {"name": "Hlavní opravna s.r.o.", "ico": "11111111"}}'::jsonb)
  on conflict (service_id) do update set config = excluded.config;
insert into public.service_entitlements (service_id, module, zdroj) values
  ('ed000000-0000-4000-8000-00000000000a', 'access', 'rucne'), ('ed000000-0000-4000-8000-00000000000a', 'vice_ico', 'rucne'), ('ed000000-0000-4000-8000-00000000000a', 'branches', 'rucne'), ('ed000000-0000-4000-8000-00000000000a', 'invoices', 'rucne');
insert into public.service_memberships (service_id, user_id, role, capabilities) values ('ed000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000eed01', 'owner', '{}'::jsonb);
insert into public.firmy (id, service_id, nazev, kod, ico) values
  ('ed000000-0000-4000-8000-0000000000f1', 'ed000000-0000-4000-8000-00000000000a', 'Jablečná opravna s.r.o.', 'JA', '22222222'), ('ed000000-0000-4000-8000-0000000000f2', 'ed000000-0000-4000-8000-00000000000a', 'Hrušková opravna s.r.o.', 'HR', '33333333');
insert into public.branches (id, service_id, name) values ('ed000000-0000-4000-8000-0000000000b1', 'ed000000-0000-4000-8000-00000000000a', 'Praha');
insert into public.pokladny (id, service_id, branch_id, nazev) values ('ed000000-0000-4000-8000-0000000000c1', 'ed000000-0000-4000-8000-00000000000a', 'ed000000-0000-4000-8000-0000000000b1', 'Praha');
insert into public.eet_nastaveni (id, service_id, firma_id, rezim, prostredi, eic, aktivni_od, cert_cn, cert_otisk, cert_nahran_at) values
  ('ed000000-0000-4000-8000-0000000000a0', 'ed000000-0000-4000-8000-00000000000a', null,   'jobi', 'playground', 'CZ11111111', now() - interval '1 day', null, null, null),
  ('ed000000-0000-4000-8000-0000000000a1', 'ed000000-0000-4000-8000-00000000000a', 'ed000000-0000-4000-8000-0000000000f1', 'jobi', 'playground', 'CZ22222222', now() - interval '1 day', 'CZ00000019', 'otisk-a', now()),
  ('ed000000-0000-4000-8000-0000000000a2', 'ed000000-0000-4000-8000-00000000000a', 'ed000000-0000-4000-8000-0000000000f2', 'jobi', 'playground', 'CZ33333333', now() - interval '1 day', 'CZ00000019', 'otisk-b', now());
insert into public.eet_certifikaty (nastaveni_id, service_id, sifra) values ('ed000000-0000-4000-8000-0000000000a1', 'ed000000-0000-4000-8000-00000000000a', '{"v":1}'), ('ed000000-0000-4000-8000-0000000000a2', 'ed000000-0000-4000-8000-00000000000a', '{"v":1}');
insert into public.eet_jednotky (service_id, nastaveni_id, branch_id, id_jednotky) values ('ed000000-0000-4000-8000-00000000000a', 'ed000000-0000-4000-8000-0000000000a0', null, '11'), ('ed000000-0000-4000-8000-00000000000a', 'ed000000-0000-4000-8000-0000000000a1', null, '21'), ('ed000000-0000-4000-8000-00000000000a', 'ed000000-0000-4000-8000-0000000000a2', null, '31');
set local session_replication_role = origin;

-- ── Z1) Testovací certifikát: beze změny ─────────────────────────────────
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eed01');
select public.pokladna_zapis('ed000000-0000-4000-8000-0000000000c1', 'prijem', 100, 'cash', 'Prodej', null, 'ed000000-0000-4000-8000-000000000901', null, 'ed000000-0000-4000-8000-0000000000f1');
select public.pokladna_zapis('ed000000-0000-4000-8000-0000000000c1', 'prijem', 110, 'cash', 'Prodej', null, 'ed000000-0000-4000-8000-000000000902', null, 'ed000000-0000-4000-8000-0000000000f2');
select public.pokladna_zapis('ed000000-0000-4000-8000-0000000000c1', 'prijem', 120, 'cash', 'Prodej', null, 'ed000000-0000-4000-8000-000000000903', null, 'ed000000-0000-4000-8000-0000000000f2');
reset role;
select testy.rovno((select count(*)::int || '|' || min(stav) || '|' || min(prostredi) from public.eet_trzby where nastaveni_id in ('ed000000-0000-4000-8000-0000000000a1', 'ed000000-0000-4000-8000-0000000000a2')), '3|ceka|playground',
  'Z1 zkušební provoz s testovacím certifikátem tržby zakládá');
-- První tržba firmy B je potvrzená (zkušební), druhá čeká.
update public.eet_trzby set stav = 'potvrzeno', pok = 'zkusebni-pok', prvni_odeslano_at = now() where pohyb_id = (select id from public.pokladna_pohyby where klic = 'ed000000-0000-4000-8000-000000000902');

-- ── Z5) Nahrání ostrého certifikátu zruší čekající zkušební tržby ────────
select public.eet_uloz_certifikat('ed000000-0000-4000-8000-0000000000a2', '{"v":1}', 'CZ33333333', now(), now() + interval '1 year', 'otisk-b-ostry', null);
select testy.rovno((select stav || '|' || (zruseno_duvod like 'Zkušební tržba%')::text from public.eet_trzby where pohyb_id = (select id from public.pokladna_pohyby where klic = 'ed000000-0000-4000-8000-000000000903')), 'zruseno|true',
  'Z5 čekající zkušební tržba se po nahrání ostrého certifikátu zruší (nezařadí se znovu)');
select testy.rovno((select stav from public.eet_trzby where pohyb_id = (select id from public.pokladna_pohyby where klic = 'ed000000-0000-4000-8000-000000000902')), 'potvrzeno', 'Z5 potvrzená zkušební tržba zůstává');
select testy.rovno((select stav from public.eet_trzby where pohyb_id = (select id from public.pokladna_pohyby where klic = 'ed000000-0000-4000-8000-000000000901')), 'ceka', 'Z5 tržby jiné firmy se to netýká');

-- ── Z2) Ostrý certifikát ve zkušebním režimu: žádná tržba ────────────────
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eed01');
select public.pokladna_zapis('ed000000-0000-4000-8000-0000000000c1', 'prijem', 200, 'cash', 'Prodej', null, 'ed000000-0000-4000-8000-000000000904', null, 'ed000000-0000-4000-8000-0000000000f2');
select public.pokladna_zapis('ed000000-0000-4000-8000-0000000000c1', 'prijem', 210, 'card', 'Prodej', null, 'ed000000-0000-4000-8000-000000000905', null, 'ed000000-0000-4000-8000-0000000000f2');
select testy.rovno((select count(*)::int from public.pokladna_pohyby where klic in ('ed000000-0000-4000-8000-000000000904', 'ed000000-0000-4000-8000-000000000905')), 2, 'Z2 platby se do pokladny zapíšou');
select testy.rovno((select count(*)::int from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'ed000000-0000-4000-8000-000000000904') + (select count(*)::int from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'ed000000-0000-4000-8000-000000000905'), 0, 'Z2 … ale tržba EET nevznikne (nic, co by nešlo odeslat)');
select testy.rovno((select count(*)::int from public.eet_neevidovano('ed000000-0000-4000-8000-00000000000a')), 0, 'Z2 Pokladna si na neevidované platby nestěžuje');
-- ── Z3) Dvě firmy na jedné pobočce a pokladně ────────────────────────────
select public.pokladna_zapis('ed000000-0000-4000-8000-0000000000c1', 'prijem', 300, 'cash', 'Prodej', null, 'ed000000-0000-4000-8000-000000000906', null, 'ed000000-0000-4000-8000-0000000000f1');
select testy.rovno((select count(*)::int from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'ed000000-0000-4000-8000-000000000906'), 1, 'Z3 firma s testovacím certifikátem na téže pokladně eviduje zkušebně dál');
-- ── Z4) Storno a vratka dřívější potvrzené zkušební tržby ────────────────
select testy.rovno(testy.chyba($$select public.pokladna_vratit((select id from public.pokladna_pohyby where klic = 'ed000000-0000-4000-8000-000000000902'), 50, 'sleva', 'ed000000-0000-4000-8000-000000000907')$$), null, 'Z4 vratka k potvrzené zkušební tržbě projde');
select testy.rovno(testy.chyba($$select public.pokladna_storno((select id from public.pokladna_pohyby where klic = 'ed000000-0000-4000-8000-000000000904'), 'omyl')$$), null, 'Z4 storno platby bez tržby projde');
reset role;
select testy.rovno((select count(*)::int from public.eet_trzby where nastaveni_id = 'ed000000-0000-4000-8000-0000000000a2' and druh in ('storno', 'vratka')), 0, 'Z4 storno ani vratka zkušební tržby se neposílá');
select testy.rovno((select count(*)::int from public.eet_trzby where nastaveni_id = 'ed000000-0000-4000-8000-0000000000a2' and stav in ('ceka', 'chyba', 'chyba_docasna', 'odesila')), 0,
  'Z4 u připraveného poplatníka nezůstává nic k řešení');
-- Vratka u firmy s testovacím certifikátem se eviduje jako dřív.
update public.eet_trzby set stav = 'potvrzeno', pok = 'zkusebni-pok-a', prvni_odeslano_at = now() where pohyb_id = (select id from public.pokladna_pohyby where klic = 'ed000000-0000-4000-8000-000000000901');
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eed01');
select public.pokladna_vratit((select id from public.pokladna_pohyby where klic = 'ed000000-0000-4000-8000-000000000901'), 40, 'sleva', 'ed000000-0000-4000-8000-000000000908');
reset role;
select testy.rovno((select count(*)::int from public.eet_trzby where nastaveni_id = 'ed000000-0000-4000-8000-0000000000a1' and druh = 'vratka'), 1, 'Z4 vratka ve zkušebním provozu s testovacím certifikátem se eviduje dál');

-- ── Z6) Bez certifikátu a ostrý provoz: beze změny ───────────────────────
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eed01');
select public.pokladna_zapis('ed000000-0000-4000-8000-0000000000c1', 'prijem', 400, 'cash', 'Prodej', null, 'ed000000-0000-4000-8000-000000000909');
reset role;
select testy.rovno((select stav || '|' || prostredi from public.eet_trzby where pohyb_id = (select id from public.pokladna_pohyby where klic = 'ed000000-0000-4000-8000-000000000909')), 'ceka|playground', 'Z6 zkušební režim bez certifikátu: tržba čeká jako dřív');
update public.eet_nastaveni set prostredi = 'produkce' where id = 'ed000000-0000-4000-8000-0000000000a2';
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eed01');
select public.pokladna_zapis('ed000000-0000-4000-8000-0000000000c1', 'prijem', 500, 'cash', 'Prodej', null, 'ed000000-0000-4000-8000-000000000910', null, 'ed000000-0000-4000-8000-0000000000f2');
reset role;
select testy.rovno((select stav || '|' || prostredi || '|' || eic from public.eet_trzby where pohyb_id = (select id from public.pokladna_pohyby where klic = 'ed000000-0000-4000-8000-000000000910')), 'ceka|produkce|CZ33333333', 'Z6 ostrý provoz zakládá ostrou tržbu');
-- Hromadné zrušení (běží v migraci): jen zkušební nepotvrzené tržby připravených poplatníků.
update public.eet_nastaveni set prostredi = 'playground' where id = 'ed000000-0000-4000-8000-0000000000a2';
select testy.rovno(public.eet_zrus_zkusebni_neodeslane(), 0, 'Z6 úklid nesahá na ostrou tržbu ani na zkušební provoz jiných firem');
select testy.rovno((select string_agg(stav, ',' order by stav) from public.eet_trzby where pohyb_id in ((select id from public.pokladna_pohyby where klic = 'ed000000-0000-4000-8000-000000000910'), (select id from public.pokladna_pohyby where klic = 'ed000000-0000-4000-8000-000000000906'), (select id from public.pokladna_pohyby where klic = 'ed000000-0000-4000-8000-000000000909'))), 'ceka,ceka,ceka', 'Z6 … všechny tři dál čekají');

rollback;
