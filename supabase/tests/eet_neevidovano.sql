-- EET a víc firem: neevidované platby poplatníka bez nastavené EET
-- (migrace 20270203100000_eet_neevidovano.sql).
--
-- Běží proti LOKÁLNÍ databázi se všemi migracemi, NIKDY proti produkci
-- (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1). Vše v transakci
-- s rollbackem. Nic se neodesílá. Firmy jsou smyšlené.
--
--   N1 servis, kde jobi neeviduje za nikoho: žádné varování (beze změny),
--   N2 hlavní firma eviduje, firma bez nastavení: její hotovost je ve varování,
--   N3 pobočka s vlastním IČO bez nastavení je samostatný poplatník,
--   N4 nepočítá se převod, storno, „Jiný systém“ a platby před zapnutím EET,
--   N5 po nastavení EET firmy varování zmizí a nové platby se evidují,
--   N6 cizí člověk a člen bez pokladny nevidí nic,
--   N7 hranice roku: platba 31. 12. 23:59 a 1. 1. 00:00 (pražský čas) jde
--      pod firmu, kterou má zakázka – poplatníka určuje zakázka, ne datum.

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
grant execute on all functions in schema testy to authenticated;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000eea01', 'eetn-vlastnik@example.com'),
  ('00000000-0000-0000-0000-0000000eea02', 'eetn-bez-pokladny@example.com'),
  ('00000000-0000-0000-0000-0000000eea03', 'eetn-cizi@example.com')
on conflict do nothing;

set client_min_messages = notice;

begin;

set local session_replication_role = replica;
insert into public.services (id, name, active) values ('eb000000-0000-4000-8000-00000000000a', 'EET neevidováno', true);
insert into public.service_entitlements (service_id, module, zdroj) values
  ('eb000000-0000-4000-8000-00000000000a', 'access', 'rucne'),
  ('eb000000-0000-4000-8000-00000000000a', 'branches', 'rucne'),
  ('eb000000-0000-4000-8000-00000000000a', 'invoices', 'rucne');
insert into public.branches (id, service_id, name, ico, company_name) values
  ('eb000000-0000-4000-8000-0000000000b1', 'eb000000-0000-4000-8000-00000000000a', 'Praha', null, null),
  ('eb000000-0000-4000-8000-0000000000b2', 'eb000000-0000-4000-8000-00000000000a', 'Brno', '22222222', 'Brněnská opravna s.r.o.');
insert into public.service_memberships (service_id, user_id, role, capabilities) values
  ('eb000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000eea01', 'owner', '{}'::jsonb),
  ('eb000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000eea02', 'member', '{"can_use_pokladna": false}'::jsonb);
insert into public.firmy (id, service_id, nazev, kod, ico, dic) values
  ('eb000000-0000-4000-8000-0000000000f1', 'eb000000-0000-4000-8000-00000000000a', 'Jablečná opravna s.r.o.', 'JA', '12345679', null),
  ('eb000000-0000-4000-8000-0000000000f2', 'eb000000-0000-4000-8000-00000000000a', 'Zásilková opravna s.r.o.', 'ZA', '76543218', null);
insert into public.pokladny (id, service_id, branch_id, nazev) values
  ('eb000000-0000-4000-8000-0000000000c1', 'eb000000-0000-4000-8000-00000000000a', 'eb000000-0000-4000-8000-0000000000b1', 'Praha'),
  ('eb000000-0000-4000-8000-0000000000c2', 'eb000000-0000-4000-8000-00000000000a', 'eb000000-0000-4000-8000-0000000000b2', 'Brno');
insert into public.tickets (id, service_id, code, branch_id, firma_id) values
  ('eb000000-0000-4000-8000-0000000000d0', 'eb000000-0000-4000-8000-00000000000a', 'N-Z0', 'eb000000-0000-4000-8000-0000000000b1', null),
  ('eb000000-0000-4000-8000-0000000000d1', 'eb000000-0000-4000-8000-00000000000a', 'N-Z1', 'eb000000-0000-4000-8000-0000000000b1', 'eb000000-0000-4000-8000-0000000000f1'),
  ('eb000000-0000-4000-8000-0000000000d2', 'eb000000-0000-4000-8000-00000000000a', 'N-Z2', 'eb000000-0000-4000-8000-0000000000b1', 'eb000000-0000-4000-8000-0000000000f2'),
  ('eb000000-0000-4000-8000-0000000000d3', 'eb000000-0000-4000-8000-00000000000a', 'N-Z3', 'eb000000-0000-4000-8000-0000000000b2', null);
set local session_replication_role = origin;

set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eea01');

-- ── N1) Jobi neeviduje za nikoho ─────────────────────────────────────────
select public.pokladna_zaplatit('eb000000-0000-4000-8000-0000000000c1', 'zakazka', 100, 'cash', 'eb000000-0000-4000-8000-0000000000d1', null, 0, null, 'eb000000-0000-4000-8000-000000000101');
select testy.rovno((select count(*)::int from public.eet_neevidovano('eb000000-0000-4000-8000-00000000000a')), 0,
  'N1 servis bez EET v jobi: žádné varování');
select testy.rovno((select count(*)::int from public.eet_trzby where service_id = 'eb000000-0000-4000-8000-00000000000a'), 0,
  'N1 servis bez EET v jobi: žádná tržba');
-- V transakci stojí now(); platba N1 se posune o hodinu zpět, aby byla před zapnutím EET.
reset role;
set local session_replication_role = replica;
update public.pokladna_pohyby set created_at = now() - interval '1 hour' where klic = 'eb000000-0000-4000-8000-000000000101';
set local session_replication_role = origin;
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eea01');

-- ── N2) Hlavní firma eviduje, firma Jablečná ne ──────────────────────────
select public.eet_nastaveni_uloz('eb000000-0000-4000-8000-00000000000a', null, 'jobi', 'playground', 'CZ00000019');
select public.eet_jednotka_uloz(id, null, '11') from public.eet_nastaveni where service_id = 'eb000000-0000-4000-8000-00000000000a';
select testy.rovno((select count(*)::int from public.eet_neevidovano('eb000000-0000-4000-8000-00000000000a')), 0,
  'N2 platba z doby před zapnutím EET v servisu se nepočítá');
select public.pokladna_zaplatit('eb000000-0000-4000-8000-0000000000c1', 'zakazka', 250, 'cash', 'eb000000-0000-4000-8000-0000000000d0', null, 0, null, 'eb000000-0000-4000-8000-000000000201');
select public.pokladna_zaplatit('eb000000-0000-4000-8000-0000000000c1', 'zakazka', 300, 'cash', 'eb000000-0000-4000-8000-0000000000d1', null, 0, null, 'eb000000-0000-4000-8000-000000000202');
select public.pokladna_zaplatit('eb000000-0000-4000-8000-0000000000c1', 'zakazka', 200, 'card', 'eb000000-0000-4000-8000-0000000000d1', null, 0, null, 'eb000000-0000-4000-8000-000000000203');
select testy.rovno((select count(*)::int from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'eb000000-0000-4000-8000-000000000201'), 1,
  'N2 platba hlavní firmy se eviduje');
select testy.rovno((select count(*)::int from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id
  where h.klic in ('eb000000-0000-4000-8000-000000000202', 'eb000000-0000-4000-8000-000000000203')), 0,
  'N2 platba firmy bez nastavení tržbu nevytvoří (stávající chování)');
select testy.rovno((select firma_id::text || '|' || coalesce(branch_id::text, '-') || '|' || pocet || '|' || castka from public.eet_neevidovano('eb000000-0000-4000-8000-00000000000a')),
  'eb000000-0000-4000-8000-0000000000f1|-|2|500.00', 'N2 varování: firma bez nastavení, 2 platby za 500 Kč');

-- ── N3) Pobočka s vlastním IČO je samostatný poplatník ───────────────────
select public.pokladna_zaplatit('eb000000-0000-4000-8000-0000000000c2', 'zakazka', 150, 'cash', 'eb000000-0000-4000-8000-0000000000d3', null, 0, null, 'eb000000-0000-4000-8000-000000000301');
select testy.rovno((select pocet || '|' || castka from public.eet_neevidovano('eb000000-0000-4000-8000-00000000000a') where branch_id = 'eb000000-0000-4000-8000-0000000000b2' and firma_id is null),
  '1|150.00', 'N3 varování: pobočka s vlastním IČO bez nastavení');

-- ── N4) Co se nepočítá ───────────────────────────────────────────────────
-- Převod na účet se neeviduje.
select public.pokladna_zaplatit('eb000000-0000-4000-8000-0000000000c1', 'zakazka', 900, 'transfer', 'eb000000-0000-4000-8000-0000000000d1', null, 0, null, 'eb000000-0000-4000-8000-000000000401');
-- Stornovaná platba.
select public.pokladna_zaplatit('eb000000-0000-4000-8000-0000000000c1', 'zakazka', 70, 'cash', 'eb000000-0000-4000-8000-0000000000d1', null, 0, null, 'eb000000-0000-4000-8000-000000000402');
select public.pokladna_storno((select id from public.pokladna_pohyby where klic = 'eb000000-0000-4000-8000-000000000402'), 'omyl');
-- Firma Zásilková eviduje v jiném systému.
select public.eet_nastaveni_uloz('eb000000-0000-4000-8000-00000000000a', 'eb000000-0000-4000-8000-0000000000f2', 'externi', 'playground', null, 'Jiná pokladna');
select public.pokladna_zaplatit('eb000000-0000-4000-8000-0000000000c1', 'zakazka', 400, 'cash', 'eb000000-0000-4000-8000-0000000000d2', null, 0, null, 'eb000000-0000-4000-8000-000000000403');
select testy.rovno((select pocet || '|' || castka from public.eet_neevidovano('eb000000-0000-4000-8000-00000000000a') where firma_id = 'eb000000-0000-4000-8000-0000000000f1'),
  '2|500.00', 'N4 převod a stornovaná platba se nepočítají');
select testy.rovno((select count(*)::int from public.eet_neevidovano('eb000000-0000-4000-8000-00000000000a') where firma_id = 'eb000000-0000-4000-8000-0000000000f2'), 0,
  'N4 firma s „Jiným systémem“ ve varování není');
select testy.rovno((select count(*)::int from public.eet_neevidovano('eb000000-0000-4000-8000-00000000000a') where firma_id is null and branch_id is null), 0,
  'N4 hlavní firma, která eviduje, ve varování není');

-- ── N6) Kdo varování vidí ────────────────────────────────────────────────
select testy.prihlas('00000000-0000-0000-0000-0000000eea02');
select testy.rovno((select count(*)::int from public.eet_neevidovano('eb000000-0000-4000-8000-00000000000a')), 0, 'N6 člen bez pokladny nevidí nic');
select testy.prihlas('00000000-0000-0000-0000-0000000eea03');
select testy.rovno((select count(*)::int from public.eet_neevidovano('eb000000-0000-4000-8000-00000000000a')), 0, 'N6 cizí člověk nevidí nic');
select testy.prihlas('00000000-0000-0000-0000-0000000eea01');

-- ── N7) Hranice roku (pražský čas) ───────────────────────────────────────
-- Poplatníka určuje firma zakázky, ne datum platby. Dvě platby zakázky
-- firmy bez EET – jedna 31. 12. 23:59:59, druhá 1. 1. 00:00:00 – jsou obě
-- ve varování téže firmy; platba zakázky hlavní firmy z 1. 1. 00:00 zůstává
-- evidovaná pod hlavní firmou.
select public.pokladna_zaplatit('eb000000-0000-4000-8000-0000000000c1', 'zakazka', 11, 'cash', 'eb000000-0000-4000-8000-0000000000d1', null, 0, null, 'eb000000-0000-4000-8000-000000000701');
select public.pokladna_zaplatit('eb000000-0000-4000-8000-0000000000c1', 'zakazka', 12, 'cash', 'eb000000-0000-4000-8000-0000000000d1', null, 0, null, 'eb000000-0000-4000-8000-000000000702');
select public.pokladna_zaplatit('eb000000-0000-4000-8000-0000000000c1', 'zakazka', 13, 'cash', 'eb000000-0000-4000-8000-0000000000d0', null, 0, null, 'eb000000-0000-4000-8000-000000000703');
reset role;
set local session_replication_role = replica;
update public.pokladna_pohyby set created_at = '2026-12-31T22:59:59Z' where klic = 'eb000000-0000-4000-8000-000000000701';
update public.pokladna_pohyby set created_at = '2026-12-31T23:00:00Z' where klic in ('eb000000-0000-4000-8000-000000000702', 'eb000000-0000-4000-8000-000000000703');
update public.eet_nastaveni set aktivni_od = '2026-12-01T00:00:00Z' where service_id = 'eb000000-0000-4000-8000-00000000000a' and firma_id is null and branch_id is null;
set local session_replication_role = origin;
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eea01');
-- >= : platba N1 má čas spuštění testu, od 1. 1. 2027 je tedy poslední ona.
select testy.rovno((select pocet || '|' || castka || '|' || (posledni >= '2026-12-31T23:00:00Z')::text from public.eet_neevidovano('eb000000-0000-4000-8000-00000000000a') where firma_id = 'eb000000-0000-4000-8000-0000000000f1'),
  '5|623.00|true', 'N7 platby firmy bez EET z 31. 12. 23:59 i 1. 1. 00:00 jsou ve varování téže firmy (s platbou N1, která je teď po zapnutí EET)');
select testy.rovno((select count(*)::int from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'eb000000-0000-4000-8000-000000000703' and t.firma_id is null), 1,
  'N7 platba zakázky hlavní firmy z 1. 1. 00:00 je evidovaná pod hlavní firmou');
select testy.rovno((select count(*)::int from public.eet_neevidovano('eb000000-0000-4000-8000-00000000000a') where firma_id is null and branch_id is null), 0,
  'N7 hlavní firma ve varování není ani po přelomu roku');
reset role;
set local session_replication_role = replica;
update public.pokladna_pohyby set created_at = now() where klic in ('eb000000-0000-4000-8000-000000000701', 'eb000000-0000-4000-8000-000000000702', 'eb000000-0000-4000-8000-000000000703');
set local session_replication_role = origin;
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eea01');

-- ── N5) Po nastavení EET firmy varování zmizí ────────────────────────────
select public.eet_nastaveni_uloz('eb000000-0000-4000-8000-00000000000a', 'eb000000-0000-4000-8000-0000000000f1', 'jobi', 'playground', 'CZ12345679');
reset role;
set local session_replication_role = replica;
update public.eet_nastaveni set aktivni_od = now() + interval '1 second' where firma_id = 'eb000000-0000-4000-8000-0000000000f1';
set local session_replication_role = origin;
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eea01');
select testy.rovno((select count(*)::int from public.eet_neevidovano('eb000000-0000-4000-8000-00000000000a') where firma_id = 'eb000000-0000-4000-8000-0000000000f1'), 0,
  'N5 firma s nastavenou EET ve varování není (starší platby byly před zapnutím)');
reset role;
set local session_replication_role = replica;
update public.eet_nastaveni set aktivni_od = now() where firma_id = 'eb000000-0000-4000-8000-0000000000f1';
update public.pokladna_pohyby set created_at = now() - interval '1 minute' where service_id = 'eb000000-0000-4000-8000-00000000000a' and ticket_id = 'eb000000-0000-4000-8000-0000000000d1';
set local session_replication_role = origin;
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000eea01');
select public.pokladna_zaplatit('eb000000-0000-4000-8000-0000000000c1', 'zakazka', 60, 'cash', 'eb000000-0000-4000-8000-0000000000d1', null, 0, null, 'eb000000-0000-4000-8000-000000000501');
select testy.rovno((select count(*)::int from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'eb000000-0000-4000-8000-000000000501' and t.firma_id = 'eb000000-0000-4000-8000-0000000000f1'), 1,
  'N5 nová platba firmy se eviduje pod firmou');

rollback;
