-- Testy migrace 20270123100000_eet_platby_soubeh.sql.
--
-- Běží proti LOKÁLNÍ databázi se všemi migracemi, NIKDY proti produkci
-- (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1). Vše v transakci
-- s rollbackem. Nic se neodesílá. Skutečný souběh dvou spojení zkouší
-- soubeh_plateb.sh.
--
--   P1 okno platby s neaktuálním „zaplaceno dosud“ (mezitím platilo jiné
--      zařízení) se odmítne; aktuální projde; starý klient bez údaje projde,
--   P2 fakturu nejde označit „zaplaceno hotově“ mimo Pokladnu, dokud ji
--      platby v Pokladně nepokryjí celou; platba faktury v Pokladně projde,
--   P3 skutečný čas platby: ne do budoucnosti, nejvýš 48 h zpátky, jde do
--      EET jako datum tržby, dýško a faktura ho přebírají.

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
grant execute on all functions in schema testy to authenticated;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000ee901', 'eetp-vlastnik@example.com')
on conflict do nothing;

set client_min_messages = notice;

begin;

-- ── Data ─────────────────────────────────────────────────────────────────
-- Servis Firma Gama: pokladna, zakázky T1–T5, faktury k T2 (1 000 Kč),
-- T3 (500 Kč), T4 (100 Kč), T5 (200 Kč).
set local session_replication_role = replica;
insert into public.services (id, name, active) values ('ef100000-0000-4000-8000-00000000000a', 'Firma Gama', true);
insert into public.service_entitlements (service_id, module, zdroj) values
  ('ef100000-0000-4000-8000-00000000000a', 'access', 'rucne'),
  ('ef100000-0000-4000-8000-00000000000a', 'invoices', 'rucne');
insert into public.service_memberships (service_id, user_id, role, capabilities) values
  ('ef100000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000ee901', 'owner', '{}'::jsonb);
insert into public.pokladny (id, service_id, branch_id, nazev) values
  ('ef100000-0000-4000-8000-0000000000c1', 'ef100000-0000-4000-8000-00000000000a', null, 'Hlavní');
insert into public.tickets (id, service_id, code) values
  ('ef100000-0000-4000-8000-0000000000d1', 'ef100000-0000-4000-8000-00000000000a', 'P-T1'),
  ('ef100000-0000-4000-8000-0000000000d2', 'ef100000-0000-4000-8000-00000000000a', 'P-T2'),
  ('ef100000-0000-4000-8000-0000000000d3', 'ef100000-0000-4000-8000-00000000000a', 'P-T3'),
  ('ef100000-0000-4000-8000-0000000000d4', 'ef100000-0000-4000-8000-00000000000a', 'P-T4'),
  ('ef100000-0000-4000-8000-0000000000d5', 'ef100000-0000-4000-8000-00000000000a', 'P-T5'),
  ('ef100000-0000-4000-8000-0000000000d6', 'ef100000-0000-4000-8000-00000000000a', 'P-T6');
insert into public.invoices (id, service_id, number, status, ticket_id, total) values
  ('ef100000-0000-4000-8000-0000000000e2', 'ef100000-0000-4000-8000-00000000000a', 'FV-P-2', 'issued', 'ef100000-0000-4000-8000-0000000000d2', 1000),
  ('ef100000-0000-4000-8000-0000000000e3', 'ef100000-0000-4000-8000-00000000000a', 'FV-P-3', 'issued', 'ef100000-0000-4000-8000-0000000000d3', 500),
  ('ef100000-0000-4000-8000-0000000000e4', 'ef100000-0000-4000-8000-00000000000a', 'FV-P-4', 'issued', 'ef100000-0000-4000-8000-0000000000d4', 100),
  ('ef100000-0000-4000-8000-0000000000e5', 'ef100000-0000-4000-8000-00000000000a', 'FV-P-5', 'issued', 'ef100000-0000-4000-8000-0000000000d5', 200),
  ('ef100000-0000-4000-8000-0000000000e6', 'ef100000-0000-4000-8000-00000000000a', 'FV-P-6', 'issued', 'ef100000-0000-4000-8000-0000000000d6', 300);
set local session_replication_role = origin;

set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000ee901');
select public.eet_nastaveni_uloz('ef100000-0000-4000-8000-00000000000a', null, 'jobi', 'playground', 'CZ00000019', null, false);
select public.eet_jednotka_uloz(id, null, '11') from public.eet_nastaveni where service_id = 'ef100000-0000-4000-8000-00000000000a';

-- ── P1) Souběh: neaktuální „zaplaceno dosud“ ─────────────────────────────
-- Zařízení A i B otevřou okno při zaplaceno 0. A zaplatí 400.
select public.pokladna_zaplatit('ef100000-0000-4000-8000-0000000000c1', 'zakazka', 400, 'cash', 'ef100000-0000-4000-8000-0000000000d1', null, 0, null,
  'ef100000-0000-4000-8000-000000000101', null, 0);
-- B posílá stále 0 → odmítnuto, žádný pohyb ani tržba navíc.
select testy.rovno(testy.chyba($$select public.pokladna_zaplatit('ef100000-0000-4000-8000-0000000000c1', 'zakazka', 400, 'card', 'ef100000-0000-4000-8000-0000000000d1', null, 0, null,
  'ef100000-0000-4000-8000-000000000102', null, 0)$$),
  'Zakázku mezitím zaplatil někdo jiný (zaplaceno je teď 400,00 Kč). Zkontrolujte částku a zaplaťte znovu.',
  'P1 druhé zařízení s neaktuálním součtem platbu nezapíše');
select testy.rovno((select count(*)::int from public.pokladna_pohyby where ticket_id = 'ef100000-0000-4000-8000-0000000000d1'), 1,
  'P1 na zakázce zůstala jedna platba');
select testy.rovno((select count(*)::int from public.eet_trzby where ticket_id = 'ef100000-0000-4000-8000-0000000000d1'), 1,
  'P1 a jedna tržba EET');
-- Opakované odeslání téhož okna A (stejný klíč, teď už „neaktuální“ součet) vrátí zapsanou platbu, ne chybu.
select testy.rovno((public.pokladna_zaplatit('ef100000-0000-4000-8000-0000000000c1', 'zakazka', 400, 'cash', 'ef100000-0000-4000-8000-0000000000d1', null, 0, null,
  'ef100000-0000-4000-8000-000000000101', null, 0)).castka, 400::numeric(12,2), 'P1 opakované odeslání stejného okna vrátí zapsanou platbu');
-- Po obnovení okna (dosud 400) doplatek projde.
select public.pokladna_zaplatit('ef100000-0000-4000-8000-0000000000c1', 'zakazka', 100, 'cash', 'ef100000-0000-4000-8000-0000000000d1', null, 0, null,
  'ef100000-0000-4000-8000-000000000103', null, 400);
select testy.rovno(public.pokladna_zaplaceno_zakazky('ef100000-0000-4000-8000-0000000000d1'), 500::numeric, 'P1 aktuální součet projde (zaplaceno 500)');
-- Zaokrouhlení se nepočítá (1 250 za 1 249,50 → zaplaceno 1 249,50), jako v klientovi.
select public.pokladna_zaplatit('ef100000-0000-4000-8000-0000000000c1', 'zakazka', 50, 'cash', 'ef100000-0000-4000-8000-0000000000d1', null, 0.5, null,
  'ef100000-0000-4000-8000-000000000104', null, 500);
select testy.rovno(public.pokladna_zaplaceno_zakazky('ef100000-0000-4000-8000-0000000000d1'), 549.5::numeric, 'P1 zaokrouhlení není platba za zakázku');
-- Storno platby se odečte.
select public.pokladna_storno((select id from public.pokladna_pohyby where klic = 'ef100000-0000-4000-8000-000000000103'), 'omyl');
select testy.rovno(public.pokladna_zaplaceno_zakazky('ef100000-0000-4000-8000-0000000000d1'), 449.5::numeric, 'P1 storno se odečte');
-- Starý klient bez údaje projde jako dřív.
select public.pokladna_zaplatit('ef100000-0000-4000-8000-0000000000c1', 'zakazka', 10, 'cash', 'ef100000-0000-4000-8000-0000000000d1', null, 0, null,
  'ef100000-0000-4000-8000-000000000105');
select testy.rovno(public.pokladna_zaplaceno_zakazky('ef100000-0000-4000-8000-0000000000d1'), 459.5::numeric, 'P1 klient bez „zaplaceno dosud“ projde');

-- ── P2) Hlídač faktur s částečnou platbou ────────────────────────────────
-- Zakázka T2 (faktura 1 000 Kč): záloha 300 v Pokladně, pak „zaplaceno hotově“ ve Fakturách.
select public.pokladna_zaplatit('ef100000-0000-4000-8000-0000000000c1', 'zaloha', 300, 'cash', 'ef100000-0000-4000-8000-0000000000d2', null, 0, null,
  'ef100000-0000-4000-8000-000000000201');
select testy.rovno(testy.chyba($$update public.invoices set status = 'paid', paid_at = now(), payment_method = 'cash' where id = 'ef100000-0000-4000-8000-0000000000e2'$$),
  'Firma eviduje tržby v EET: platbu hotově nebo kartou zapište v Pokladně, faktura se označí jako zaplacená sama. Platby v Pokladně zatím pokrývají 300,00 z 1000,00 Kč.',
  'P2 záloha 300 z 1 000 nestačí na „zaplaceno hotově“ mimo Pokladnu');
-- Storno platby se nepočítá.
select public.pokladna_zaplatit('ef100000-0000-4000-8000-0000000000c1', 'zakazka', 700, 'cash', 'ef100000-0000-4000-8000-0000000000d2', null, 0, null,
  'ef100000-0000-4000-8000-000000000202');
select public.pokladna_storno((select id from public.pokladna_pohyby where klic = 'ef100000-0000-4000-8000-000000000202'), 'omyl');
select testy.rovno(testy.chyba($$update public.invoices set status = 'paid', paid_at = now(), payment_method = 'cash' where id = 'ef100000-0000-4000-8000-0000000000e2'$$) is not null, true,
  'P2 stornovaný doplatek se nepočítá');
-- Doplatek 699,50 (tolerance pod 1 Kč) → označit jde.
select public.pokladna_zaplatit('ef100000-0000-4000-8000-0000000000c1', 'zakazka', 699.5, 'cash', 'ef100000-0000-4000-8000-0000000000d2', null, 0, null,
  'ef100000-0000-4000-8000-000000000203');
select testy.rovno(testy.chyba($$update public.invoices set status = 'paid', paid_at = now(), payment_method = 'cash' where id = 'ef100000-0000-4000-8000-0000000000e2'$$), null::text,
  'P2 plně pokrytou fakturu (tolerance pod 1 Kč) jde označit zaplacenou');
-- Převodem na účet jde označit vždy (nejde do EET).
select testy.rovno(testy.chyba($$update public.invoices set status = 'paid', paid_at = now(), payment_method = 'transfer' where id = 'ef100000-0000-4000-8000-0000000000e4'$$), null::text,
  'P2 platba převodem jde označit bez Pokladny');
-- Částečná platba faktury přímo v Pokladně ji nezaplatí (20270127100000): faktura
-- na 500 Kč zůstane po platbě 200 Kč vystavená, zaplacená je až po doplatku.
select public.pokladna_zaplatit('ef100000-0000-4000-8000-0000000000c1', 'faktura', 200, 'cash', 'ef100000-0000-4000-8000-0000000000d3', 'ef100000-0000-4000-8000-0000000000e3', 0, null,
  'ef100000-0000-4000-8000-000000000204');
select testy.rovno((select status from public.invoices where id = 'ef100000-0000-4000-8000-0000000000e3'), 'issued', 'P2 částečná platba faktury v Pokladně ji nezaplatí');
select public.pokladna_zaplatit('ef100000-0000-4000-8000-0000000000c1', 'faktura', 300, 'cash', 'ef100000-0000-4000-8000-0000000000d3', 'ef100000-0000-4000-8000-0000000000e3', 0, null,
  'ef100000-0000-4000-8000-000000000206');
select testy.rovno((select status from public.invoices where id = 'ef100000-0000-4000-8000-0000000000e3'), 'paid', 'P2 doplatek faktury v Pokladně ji označí zaplacenou');
-- Výjimka platí jen pro tu fakturu: jiná v téže transakci hlídač dál drží.
select testy.rovno(testy.chyba($$update public.invoices set status = 'paid', paid_at = now(), payment_method = 'card' where id = 'ef100000-0000-4000-8000-0000000000e5'$$) is not null, true,
  'P2 výjimka z Pokladny se nepřenese na jinou fakturu');

-- Vratka části platby fakturu „neodplatí“ – počítá se stejně jako automatická
-- faktura (jinak by hlídač zastavil její označení za uhrazenou).
select public.pokladna_zaplatit('ef100000-0000-4000-8000-0000000000c1', 'zakazka', 300, 'cash', 'ef100000-0000-4000-8000-0000000000d6', null, 0, null,
  'ef100000-0000-4000-8000-000000000205');
select public.pokladna_vratit((select id from public.pokladna_pohyby where klic = 'ef100000-0000-4000-8000-000000000205'), 100, 'sleva');
select testy.rovno(testy.chyba($$update public.invoices set status = 'paid', paid_at = now(), payment_method = 'cash' where id = 'ef100000-0000-4000-8000-0000000000e6'$$), null::text,
  'P2 vratka po plné platbě označení faktury nebrání (shodně s automatickou fakturou)');

-- ── P3) Skutečný čas platby ──────────────────────────────────────────────
select testy.rovno(testy.chyba($$select public.pokladna_zaplatit('ef100000-0000-4000-8000-0000000000c1', 'zakazka', 10, 'cash', 'ef100000-0000-4000-8000-0000000000d4', null, 0, null,
  'ef100000-0000-4000-8000-000000000301', null, null, now() + interval '10 minutes')$$),
  'Čas platby nemůže být v budoucnosti.', 'P3 čas v budoucnosti odmítnut');
select testy.rovno(testy.chyba($$select public.pokladna_zaplatit('ef100000-0000-4000-8000-0000000000c1', 'zakazka', 10, 'cash', 'ef100000-0000-4000-8000-0000000000d4', null, 0, null,
  'ef100000-0000-4000-8000-000000000302', null, null, now() - interval '49 hours')$$),
  'Čas platby může být nejvýš 48 hodin zpátky.', 'P3 čas starší než 48 h odmítnut');
-- Platba po výpadku: zákazník platil před 3 h, zapisuje se teď.
create temp table p3 (cas timestamptz);
insert into p3 values (date_trunc('second', now() - interval '3 hours'));
grant select on p3 to authenticated;
select public.pokladna_zaplatit('ef100000-0000-4000-8000-0000000000c1', 'faktura', 200, 'card', 'ef100000-0000-4000-8000-0000000000d5', 'ef100000-0000-4000-8000-0000000000e5', 0, null,
  'ef100000-0000-4000-8000-000000000303', null, 0, (select cas from p3) + interval '400 milliseconds');
select testy.rovno((select cas_platby from public.pokladna_pohyby where klic = 'ef100000-0000-4000-8000-000000000303'), (select cas from p3),
  'P3 pohyb nese skutečný čas platby (na sekundy)');
select testy.rovno((select created_at = now() from public.pokladna_pohyby where klic = 'ef100000-0000-4000-8000-000000000303'), true,
  'P3 a vedle něj čas zápisu');
select testy.rovno((select t.dat_trzby_at from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'ef100000-0000-4000-8000-000000000303'),
  (select cas from p3), 'P3 EET: datum tržby = skutečný čas platby');
select testy.rovno((select t.dat_trzby from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'ef100000-0000-4000-8000-000000000303'),
  public.eet_cas((select cas from p3)), 'P3 EET: dat_trzby ve formátu EET z času platby');
select testy.rovno((select paid_at from public.invoices where id = 'ef100000-0000-4000-8000-0000000000e5'), (select cas from p3),
  'P3 faktura: datum úhrady = skutečný čas platby');
-- Dýško k platbě přebírá její čas.
select public.pokladna_zapis('ef100000-0000-4000-8000-0000000000c1', 'prijem', 20, 'card', 'Dýško', 'P-T5', 'ef100000-0000-4000-8000-000000000304', null, null,
  (select id from public.pokladna_pohyby where klic = 'ef100000-0000-4000-8000-000000000303'));
select testy.rovno((select cas_platby from public.pokladna_pohyby where klic = 'ef100000-0000-4000-8000-000000000304'), (select cas from p3),
  'P3 dýško k platbě má stejný čas platby');
-- Bez zadaného času se nic nemění.
select testy.rovno((select cas_platby from public.pokladna_pohyby where klic = 'ef100000-0000-4000-8000-000000000101'), null::timestamptz,
  'P3 platba bez času: cas_platby prázdný, platí čas zápisu');
select testy.rovno((select t.dat_trzby_at = date_trunc('second', h.created_at) from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'ef100000-0000-4000-8000-000000000101'),
  true, 'P3 a datum tržby je čas zápisu');

rollback;
