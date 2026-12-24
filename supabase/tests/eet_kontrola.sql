-- Testy z nezávislé kontroly EET 2.0 (migrace 20270120110000_eet_opravy_kontrola.sql).
--
-- Běží proti LOKÁLNÍ databázi se všemi migracemi, NIKDY proti produkci
-- (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1). Vše v transakci
-- s rollbackem. Nic se neodesílá.
--
-- Každý blok je scénář, který před opravou dával špatný výsledek:
--   K1 storno testovací tržby po přepnutí do produkce šlo do ostré EET,
--   K2 totéž u vratky,
--   K3 storno ostré tržby po přepnutí zpět na Playground šlo na Playground,
--   K4 přepnutí produkce → Playground zahodilo neodeslané ostré tržby,
--   K5 platba faktury hlavní firmy k zakázce jiné firmy šla pod firmu zakázky,
--   K6 dýško zaměstnanců placené převodem „na provozovně“ se evidovalo,
--   K7 zpráva mohla odejít, ale Jobi to nevědělo (pád mezi odesláním a zápisem):
--      tržbu šlo vyřadit / změnit jí jednotku a poslat s jinými Daty,
--   K8 odeslat smí jen držitel zámku; zápis výsledku cizím (prošlým) zámkem stav nepřepíše,
--   K9 „odlozeno“ (produkce nepovolená, výpadek) a kód 8 se opakují samy,
--   K10 storno storna nejde, vratka nad platbu nejde, dvojí klíč = jedna tržba (pojistky).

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
  ('00000000-0000-0000-0000-0000000ee801', 'eetk-vlastnik@example.com')
on conflict do nothing;

set client_min_messages = notice;

begin;

-- ── Data ─────────────────────────────────────────────────────────────────
-- Servis K: hlavní firma, firma F1 a F2, pobočka Praha, pokladna P, zakázky
-- Z0 (hlavní), Z1 (F1), faktura hlavní firmy FH k zakázce Z1.
set local session_replication_role = replica;
insert into public.services (id, name, active) values ('ef000000-0000-4000-8000-00000000000a', 'EET kontrola', true);
insert into public.service_entitlements (service_id, module, zdroj) values
  ('ef000000-0000-4000-8000-00000000000a', 'access', 'rucne'),
  ('ef000000-0000-4000-8000-00000000000a', 'branches', 'rucne'),
  ('ef000000-0000-4000-8000-00000000000a', 'invoices', 'rucne');
insert into public.branches (id, service_id, name) values
  ('ef000000-0000-4000-8000-0000000000b1', 'ef000000-0000-4000-8000-00000000000a', 'Praha');
insert into public.service_memberships (service_id, user_id, role, capabilities) values
  ('ef000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000ee801', 'owner', '{}'::jsonb);
insert into public.firmy (id, service_id, nazev, kod, ico, dic) values
  ('ef000000-0000-4000-8000-0000000000f1', 'ef000000-0000-4000-8000-00000000000a', 'Firma Alfa', 'FA', '12345679', 'CZ12345679'),
  ('ef000000-0000-4000-8000-0000000000f2', 'ef000000-0000-4000-8000-00000000000a', 'Firma Beta', 'FB', '76543218', 'CZ76543218');
insert into public.pokladny (id, service_id, branch_id, nazev) values
  ('ef000000-0000-4000-8000-0000000000c1', 'ef000000-0000-4000-8000-00000000000a', 'ef000000-0000-4000-8000-0000000000b1', 'Praha');
insert into public.tickets (id, service_id, code, branch_id, firma_id) values
  ('ef000000-0000-4000-8000-0000000000d0', 'ef000000-0000-4000-8000-00000000000a', 'K-Z0', 'ef000000-0000-4000-8000-0000000000b1', null),
  ('ef000000-0000-4000-8000-0000000000d1', 'ef000000-0000-4000-8000-00000000000a', 'K-Z1', 'ef000000-0000-4000-8000-0000000000b1', 'ef000000-0000-4000-8000-0000000000f1'),
  ('ef000000-0000-4000-8000-0000000000d2', 'ef000000-0000-4000-8000-00000000000a', 'K-Z2', 'ef000000-0000-4000-8000-0000000000b1', 'ef000000-0000-4000-8000-0000000000f2'),
  ('ef000000-0000-4000-8000-0000000000d3', 'ef000000-0000-4000-8000-00000000000a', 'K-Z3', 'ef000000-0000-4000-8000-0000000000b1', 'ef000000-0000-4000-8000-0000000000f1');
insert into public.invoices (id, service_id, number, status, firma_id, ticket_id, total) values
  ('ef000000-0000-4000-8000-0000000000e1', 'ef000000-0000-4000-8000-00000000000a', 'FV-K-1', 'issued', null, 'ef000000-0000-4000-8000-0000000000d1', 600),
  ('ef000000-0000-4000-8000-0000000000e2', 'ef000000-0000-4000-8000-00000000000a', 'FV-K-2', 'issued', null, 'ef000000-0000-4000-8000-0000000000d3', 650);
set local session_replication_role = origin;

set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000ee801');

-- Hlavní firma: Playground, dýško zaměstnanců (neevidovat). F1: Playground. F2: produkce.
select public.eet_nastaveni_uloz('ef000000-0000-4000-8000-00000000000a', null, 'jobi', 'playground', 'CZ00000019', null, false);
select public.eet_nastaveni_uloz('ef000000-0000-4000-8000-00000000000a', 'ef000000-0000-4000-8000-0000000000f1', 'jobi', 'playground', 'CZ12345679');
select public.eet_nastaveni_uloz('ef000000-0000-4000-8000-00000000000a', 'ef000000-0000-4000-8000-0000000000f2', 'jobi', 'playground', 'CZ76543218');
-- Ostrou evidenci zapíná eet_zapnout_ostrou (zkouší eet_zapnuti_ostre.sql); tady jen samotné přepnutí.
reset role;
select public.eet_prepni_do_ostre((select id from public.eet_nastaveni where service_id = 'ef000000-0000-4000-8000-00000000000a' and firma_id = 'ef000000-0000-4000-8000-0000000000f2'), now());
set local role authenticated;
select public.eet_jednotka_uloz(id, null, '11') from public.eet_nastaveni where service_id = 'ef000000-0000-4000-8000-00000000000a';

-- ── K5) Faktura hlavní firmy k zakázce firmy F1 → poplatník hlavní firma ──
-- Platba zakázky Z1 (firma F1) s její fakturou FV-K-1 vystavenou hlavní firmou.
select public.pokladna_zaplatit('ef000000-0000-4000-8000-0000000000c1', 'zakazka', 600, 'cash', 'ef000000-0000-4000-8000-0000000000d1', 'ef000000-0000-4000-8000-0000000000e1', 0, null, 'ef000000-0000-4000-8000-000000000501');
select testy.rovno((select t.eic from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'ef000000-0000-4000-8000-000000000501'),
  'CZ00000019', 'K5 platba faktury hlavní firmy (zakázka F1) → EIČ hlavní firmy jako dodavatel na faktuře');
-- Ani hlídač faktur se nesmí řídit firmou zakázky: hlavní firma eviduje → „zaplaceno hotově“ mimo pokladnu nejde.
reset role;
update public.eet_nastaveni set rezim = 'vypnuto', aktivni_od = null where firma_id = 'ef000000-0000-4000-8000-0000000000f1';
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000ee801');
select testy.rovno(testy.chyba($$update public.invoices set status = 'paid', paid_at = now(), payment_method = 'cash' where id = 'ef000000-0000-4000-8000-0000000000e2'$$),
  'Firma eviduje tržby v EET: platbu hotově nebo kartou zapište v Pokladně, faktura se označí jako zaplacená sama. Platby v Pokladně zatím pokrývají 0,00 z 650,00 Kč.',
  'K5 faktura hlavní firmy (zakázka firmy bez EET) nejde zaplatit hotově mimo pokladnu');
reset role;
update public.eet_nastaveni set rezim = 'jobi', aktivni_od = now() - interval '1 minute' where firma_id = 'ef000000-0000-4000-8000-0000000000f1';
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000ee801');

-- ── K6) Dýško zaměstnanců převodem na provozovně ─────────────────────────
select public.pokladna_zapis('ef000000-0000-4000-8000-0000000000c1', 'prijem', 50, 'transfer', 'Dýško', null, 'ef000000-0000-4000-8000-000000000601', true);
select testy.rovno((select count(*)::int from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'ef000000-0000-4000-8000-000000000601'), 0,
  'K6 dýško zaměstnanců (QR na provozovně) se neeviduje');
select testy.rovno(public.eet_ma_evidovat('prijem', 'prijem', 'transfer', 'Dýško', true, true), true, 'K6 dýško firmy převodem na provozovně se eviduje');
select testy.rovno(public.eet_ma_evidovat('prijem', 'prijem', 'cash', 'Dýško', null, false), false, 'K6 dýško zaměstnanců hotově se neeviduje');

-- ── K1) Storno testovací tržby po přepnutí do produkce ───────────────────
select public.pokladna_zaplatit('ef000000-0000-4000-8000-0000000000c1', 'zakazka', 1000, 'cash', 'ef000000-0000-4000-8000-0000000000d1', null, 0, null, 'ef000000-0000-4000-8000-000000000101');
select public.pokladna_zaplatit('ef000000-0000-4000-8000-0000000000c1', 'zakazka', 400, 'card', 'ef000000-0000-4000-8000-0000000000d1', null, 0, null, 'ef000000-0000-4000-8000-000000000201');
-- Obě testovací tržby Playground potvrdí (jako edge funkce).
reset role;
select public.eet_zapis_vysledek(t.id, gen_random_uuid(), true, 'potvrzeno', null, null, '9f4d95ca-3709-4f5e-bbc7-986a62bc2ad9-ff', true)
  from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id
 where h.klic in ('ef000000-0000-4000-8000-000000000101', 'ef000000-0000-4000-8000-000000000201');
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000ee801');
-- Ostrou evidenci zapíná eet_zapnout_ostrou (zkouší eet_zapnuti_ostre.sql); tady jen samotné přepnutí.
reset role;
select public.eet_prepni_do_ostre((select id from public.eet_nastaveni where service_id = 'ef000000-0000-4000-8000-00000000000a' and firma_id = 'ef000000-0000-4000-8000-0000000000f1'), now());
set local role authenticated;
select public.pokladna_storno((select id from public.pokladna_pohyby where klic = 'ef000000-0000-4000-8000-000000000101'), 'testovací platba');
select testy.rovno((select count(*)::int from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id
  where h.storno_id = (select id from public.pokladna_pohyby where klic = 'ef000000-0000-4000-8000-000000000101') and t.prostredi = 'produkce'), 0,
  'K1 storno testovací tržby (Playground) po přepnutí do produkce nejde do ostré EET');

-- ── K2) Vratka testovací tržby po přepnutí do produkce ───────────────────
select public.pokladna_vratit((select id from public.pokladna_pohyby where klic = 'ef000000-0000-4000-8000-000000000201'), 100, 'reklamace', 'ef000000-0000-4000-8000-000000000202');
select testy.rovno((select count(*)::int from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id
  where h.klic = 'ef000000-0000-4000-8000-000000000202' and t.prostredi = 'produkce'), 0,
  'K2 vratka testovací tržby po přepnutí do produkce nejde do ostré EET');

-- ── K3 + K4) Ostré tržby F2 a přepnutí na Playground ─────────────────────
select public.pokladna_zaplatit('ef000000-0000-4000-8000-0000000000c1', 'zakazka', 700, 'cash', 'ef000000-0000-4000-8000-0000000000d2', null, 0, null, 'ef000000-0000-4000-8000-000000000301');
select public.pokladna_zaplatit('ef000000-0000-4000-8000-0000000000c1', 'zakazka', 300, 'cash', 'ef000000-0000-4000-8000-0000000000d2', null, 0, null, 'ef000000-0000-4000-8000-000000000302');
reset role;
-- 301 je v produkci potvrzená, 302 ještě neodešla (třeba produkce není povolená).
select public.eet_zapis_vysledek(t.id, gen_random_uuid(), true, 'potvrzeno', null, null, '1f4d95ca-3709-4f5e-bbc7-986a62bc2ad9-01', false)
  from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'ef000000-0000-4000-8000-000000000301';
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000ee801');
select public.eet_nastaveni_uloz('ef000000-0000-4000-8000-00000000000a', 'ef000000-0000-4000-8000-0000000000f2', 'jobi', 'playground', 'CZ76543218');
select testy.rovno((select t.stav || '|' || t.prostredi from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'ef000000-0000-4000-8000-000000000302'),
  'ceka|produkce', 'K4 přepnutí zpět na Playground nezahodí neodeslanou ostrou tržbu');
select public.pokladna_storno((select id from public.pokladna_pohyby where klic = 'ef000000-0000-4000-8000-000000000301'), 'omyl');
select testy.rovno((select t.prostredi || '|' || t.celk_trzba::text from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id
  where h.storno_id = (select id from public.pokladna_pohyby where klic = 'ef000000-0000-4000-8000-000000000301')),
  'produkce|-700.00', 'K3 storno ostré tržby jde do produkce, i když je firma teď na Playgroundu');

-- ── K7 + K8) Odeslání: zámek a „zpráva mohla odejít“ ─────────────────────
-- Nová platba hlavní firmy, edge funkce ji vezme z fronty.
select public.pokladna_zaplatit('ef000000-0000-4000-8000-0000000000c1', 'zakazka', 250, 'cash', 'ef000000-0000-4000-8000-0000000000d0', null, 0, null, 'ef000000-0000-4000-8000-000000000701');
reset role;
create temp table k7 on commit drop as
  select * from public.eet_vezmi_k_odeslani(1, (select t.id from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'ef000000-0000-4000-8000-000000000701'));
grant select on k7 to authenticated;
select testy.rovno((select count(*)::int from k7 where zamek_id is not null), 1, 'K8 fronta vydá tržbu s identitou zámku');
-- Cizí zámek odeslat nesmí.
select testy.rovno(public.eet_odesilam(k7.id, gen_random_uuid(), k7.prostredi, k7.eic, k7.id_jednotky, k7.id_pokl, k7.porad_cis, k7.dat_trzby, k7.celk_trzba), false,
  'K8 s cizím zámkem se neodesílá') from k7;
-- Jiná Data (např. jednotka změněná mezitím) odeslat nejde.
select testy.rovno(public.eet_odesilam(k7.id, k7.zamek_id, k7.prostredi, k7.eic, '99', k7.id_pokl, k7.porad_cis, k7.dat_trzby, k7.celk_trzba), false,
  'K7 se změněnými Daty se neodesílá') from k7;
-- Držitel zámku odešle → zpráva „mohla odejít“ ještě před odpovědí.
select testy.rovno(public.eet_odesilam(k7.id, k7.zamek_id, k7.prostredi, k7.eic, k7.id_jednotky, k7.id_pokl, k7.porad_cis, k7.dat_trzby, k7.celk_trzba), true,
  'K7 držitel zámku smí odeslat') from k7;
select testy.rovno((select prvni_odeslano_at is not null from public.eet_trzby where id = (select id from k7)), true,
  'K7 před odesláním se zapíše, že zpráva mohla odejít');
-- Edge funkce spadne (výsledek se nezapíše). Obsluha zkusí tržbu vyřadit a změnit jednotku.
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000ee801');
select testy.rovno(testy.chyba($$select public.eet_vyradit((select id from k7), 'visí')$$) is not null, true,
  'K7 tržbu, která mohla odejít, nejde vyřadit');
select public.eet_jednotka_uloz((select nastaveni_id from k7), null, '21');
select testy.rovno((select id_jednotky from public.eet_trzby where id = (select id from k7)), '11',
  'K7 změna jednotky se nepropíše do tržby, která mohla odejít (opakování nese stejná Data)');
reset role;
-- Zámek vyprší, tržbu vezme další běh; starý běh pak zapíše výsledek – stav nepřepíše.
update public.eet_trzby set zamek_do = now() - interval '1 second' where id = (select id from k7);
create temp table k8 on commit drop as select * from public.eet_vezmi_k_odeslani(1, (select id from k7));
grant select on k8 to authenticated;
select testy.rovno((select count(*)::int from k8 where zamek_id <> (select zamek_id from k7)), 1, 'K8 prošlý zámek převezme další běh s novou identitou');
select public.eet_zapis_vysledek((select id from k7), gen_random_uuid(), true, 'timeout', null, 'starý běh', null, null, null, null, null, null, null, (select zamek_id from k7));
select testy.rovno((select stav || '|' || (zamek_id = (select zamek_id from k8))::text from public.eet_trzby where id = (select id from k7)), 'odesila|true',
  'K8 výsledek starého běhu nepřepíše stav ani zámek nového běhu');
-- Nový běh posílá opakovaně (prvni_zaslani=false) se stejnými Daty.
select testy.rovno(public.eet_odesilam(k8.id, k8.zamek_id, k8.prostredi, k8.eic, k8.id_jednotky, k8.id_pokl, k8.porad_cis, k8.dat_trzby, k8.celk_trzba), true,
  'K8 nový běh odešle se stejnými Daty') from k8;
select public.eet_zapis_vysledek((select id from k8), gen_random_uuid(), false, 'potvrzeno', null, null, '2f4d95ca-3709-4f5e-bbc7-986a62bc2ad9-ff', true, null, null, null, null, null, (select zamek_id from k8));
select testy.rovno((select stav from public.eet_trzby where id = (select id from k7)), 'potvrzeno', 'K8 potvrzení nového běhu platí');

-- Vyřazení během odesílání (zámek platí) nejde; po vyřazení ve frontě se zpráva neodešle.
select public.pokladna_zaplatit('ef000000-0000-4000-8000-0000000000c1', 'zakazka', 260, 'cash', 'ef000000-0000-4000-8000-0000000000d0', null, 0, null, 'ef000000-0000-4000-8000-000000000702')
  from (select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-0000000ee801', 'role', 'authenticated', 'aal', 'aal1')::text, true),
               set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000ee801', true)) x;
create temp table k9 on commit drop as
  select * from public.eet_vezmi_k_odeslani(1, (select t.id from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'ef000000-0000-4000-8000-000000000702'));
grant select on k9 to authenticated;
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000ee801');
select testy.rovno(testy.chyba($$select public.eet_vyradit((select id from k9), 'omyl')$$),
  'Tržba se právě odesílá do EET – zkuste to za minutu.', 'K7 tržbu, která se právě odesílá, nejde vyřadit');
select testy.rovno((select (public.eet_znovu((select id from k9))).stav), 'odesila', 'K7 „Odeslat znovu“ nesahá na tržbu, která se právě odesílá');
reset role;
update public.eet_trzby set zamek_do = now() - interval '1 second' where id = (select id from k9);
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000ee801');
select public.eet_vyradit((select id from k9), 'platba nebyla kontaktní');
reset role;
select testy.rovno(public.eet_odesilam(k9.id, k9.zamek_id, k9.prostredi, k9.eic, k9.id_jednotky, k9.id_pokl, k9.porad_cis, k9.dat_trzby, k9.celk_trzba), false,
  'K7 vyřazená tržba neodejde, i když ji měl běh vzatou') from k9;

-- ── K9) Odloženo a kód 8 se opakují samy ─────────────────────────────────
select public.pokladna_zaplatit('ef000000-0000-4000-8000-0000000000c1', 'zakazka', 270, 'cash', 'ef000000-0000-4000-8000-0000000000d2', null, 0, null, 'ef000000-0000-4000-8000-000000000901')
  from (select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-0000000ee801', 'role', 'authenticated', 'aal', 'aal1')::text, true),
               set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000ee801', true)) x;
create temp table k10 on commit drop as
  select * from public.eet_vezmi_k_odeslani(5, null, 'ef000000-0000-4000-8000-00000000000a');
grant select on k10 to authenticated;
select public.eet_zapis_vysledek(t.id, gen_random_uuid(), true, 'odlozeno', null, 'Odesílání do ostré EET zatím není v Jobi zapnuté – tržba počká.',
  null, null, null, null, null, null, null, t.zamek_id)
  from k10 t where t.prostredi = 'produkce' and t.celk_trzba = 300;
select testy.rovno((select stav || '|' || (prvni_odeslano_at is null)::text from public.eet_trzby t
  where t.id = (select id from k10 where prostredi = 'produkce' and celk_trzba = 300)), 'chyba_docasna|true',
  'K9 nepovolená produkce = odloženo: zkusí se samo, nic neodešlo');
select public.eet_zapis_vysledek(t.id, gen_random_uuid(), true, 'chyba', 8, 'Datova zprava nebyla zpracovana kvuli technicke chybe', null, null, null, 500, null, null, null, t.zamek_id)
  from k10 t where t.celk_trzba = -700;
select testy.rovno((select stav from public.eet_trzby t where t.id = (select id from k10 where celk_trzba = -700)), 'chyba_docasna',
  'K9 kód 8 (technická chyba EET) se zkusí znovu');

-- ── K10) Pojistky, které platily už před opravou ─────────────────────────
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000ee801');
select testy.rovno(testy.chyba($$select public.pokladna_storno((select id from public.pokladna_pohyby where storno_id = (select id from public.pokladna_pohyby where klic = 'ef000000-0000-4000-8000-000000000301')))$$),
  'Storno se nestornuje.', 'K10 storno storna nejde');
select testy.rovno(testy.chyba($$select public.pokladna_vratit((select id from public.pokladna_pohyby where klic = 'ef000000-0000-4000-8000-000000000302'), 300.01)$$),
  'Vrátit jde nejvýš 300.00 Kč.', 'K10 vratka větší než platba nejde');
select public.pokladna_zaplatit('ef000000-0000-4000-8000-0000000000c1', 'zakazka', 80, 'cash', 'ef000000-0000-4000-8000-0000000000d0', null, 0, null, 'ef000000-0000-4000-8000-000000000a01');
select public.pokladna_zaplatit('ef000000-0000-4000-8000-0000000000c1', 'zakazka', 80, 'cash', 'ef000000-0000-4000-8000-0000000000d0', null, 0, null, 'ef000000-0000-4000-8000-000000000a01');
select testy.rovno((select count(*)::int from public.eet_trzby t join public.pokladna_pohyby h on h.id = t.pohyb_id where h.klic = 'ef000000-0000-4000-8000-000000000a01'), 1,
  'K10 dvojklik (stejný klíč) = jedna tržba');

rollback;
