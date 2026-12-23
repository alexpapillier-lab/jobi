-- Více firem: zámek firmy vydaným dokladem a firma objednávky ke dni souhlasu
-- (migrace 20270202100000_firmy_zamek_dokladem.sql).
--
-- Hlídá:
--   * hranici roku u zakázky: 31. 12. 23:59:59 pražského času = bez pravidel,
--     1. 1. 00:00:00 = pravidla,
--   * vydaný doklad (tisk / export) firmu zamkne proti automatické změně,
--     ruční změna jde dál a poslední záznam ukáže, že doklad je na jinou firmu,
--   * záznam o dokladu zapíše jen člen servisu, který zakázku vidí; přímo do
--     tabulky nezapíše nikdo, cizí servis nic nečte,
--   * objednávka z webu: o firmě rozhoduje den souhlasu zákazníka (ne den
--     vzniku ani den převodu), hranice roku na vteřinu,
--   * odsouhlasená firma se po souhlasu nemění; nový souhlas ji přepočítá,
--   * souhlas.company_id: platí firma, kterou zákazník podepsal; rozdíl proti
--     pravidlům ke dni souhlasu se zapíše jako neshoda (nic se tiše
--     nepřepíše), firma cizí / archivovaná / ještě nevystavující zápis odmítne,
--   * převod: zakázka převezme firmu objednávky se souhlasem i přes hranici
--     roku; bez souhlasu platí den vzniku zakázky,
--   * servis bez dalších firem a bez pravidel nepozná změnu.
--
--   SQL_TESTY=1 bash scripts/test-migrace-na-cisto.sh
-- Vše v jedné transakci s ROLLBACK. Firmy a osoby jsou smyšlené.

\set ON_ERROR_STOP 1
\set QUIET 1
\o /dev/null
set client_min_messages = warning;

begin;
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
create or replace function testy.zamek_ma_selhat(p_sql text, p_popis text, p_vzor text default null) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if p_vzor is not null and position(p_vzor in sqlerrm) = 0 then
      raise exception 'FAIL %: selhalo jinak, než mělo (%)', p_popis, sqlerrm;
    end if;
    raise notice 'ok  % (%)', p_popis, sqlerrm;
    return;
  end;
  raise exception 'FAIL %: mělo selhat, prošlo.', p_popis;
end $$;
create or replace function testy.pocet(p_sql text) returns bigint language plpgsql as $$
declare n bigint; begin execute p_sql into n; return n; end $$;
create or replace function testy.jako(p_uzivatel uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', p_uzivatel, 'role', 'authenticated')::text, true); end $$;
grant execute on all functions in schema testy to authenticated, anon;

set client_min_messages = warning;

-- ── Data ──
insert into auth.users (id, email) values
  ('fa000000-0000-0000-0000-0000000000a1', 'zamek-vlastnik@example.com'),
  ('fa000000-0000-0000-0000-0000000000a3', 'zamek-clen@example.com'),
  ('fa000000-0000-0000-0000-0000000000b1', 'zamek-bez-firem@example.com')
on conflict do nothing;
insert into auth.users (id, email) select public.root_owner_id(), 'root-zamek@example.com'
 where public.root_owner_id() is not null on conflict do nothing;
insert into public.services (id, name) values
  ('fa000000-0000-0000-0000-00000000000a', 'Zámek A (víc firem)'),
  ('fa000000-0000-0000-0000-00000000000b', 'Zámek B (bez firem)');
insert into public.service_memberships (service_id, user_id, role) values
  ('fa000000-0000-0000-0000-00000000000a', 'fa000000-0000-0000-0000-0000000000a1', 'owner'),
  ('fa000000-0000-0000-0000-00000000000a', 'fa000000-0000-0000-0000-0000000000a3', 'member'),
  ('fa000000-0000-0000-0000-00000000000b', 'fa000000-0000-0000-0000-0000000000b1', 'owner');
-- Člen smí tisknout a exportovat (výchozí právo z pozvánky).
update public.service_memberships set capabilities = '{"can_print_export": true}'::jsonb
 where service_id = 'fa000000-0000-0000-0000-00000000000a' and user_id = 'fa000000-0000-0000-0000-0000000000a3';
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
  ('fa000000-0000-0000-0000-00000000000a', 'access', null, null, 'rucne'),
  ('fa000000-0000-0000-0000-00000000000b', 'access', null, null, 'rucne');
insert into public.firmy (id, service_id, nazev, kod, ico, platna_od) values
  ('fa000000-0000-0000-0000-0000000000f2', 'fa000000-0000-0000-0000-00000000000a', 'Jablečná opravna s.r.o.', 'JO', '22222222', null),
  ('fa000000-0000-0000-0000-0000000000f3', 'fa000000-0000-0000-0000-00000000000a', 'Zásilková opravna s.r.o.', 'ZO', '33333333', '2027-01-01');
insert into public.service_statuses (service_id, key, label, is_final, order_index) values
  ('fa000000-0000-0000-0000-00000000000a', 'received', 'Přijato', false, 0),
  ('fa000000-0000-0000-0000-00000000000b', 'received', 'Přijato', false, 0);
insert into public.firmy_prirazeni (service_id, platne_od) values ('fa000000-0000-0000-0000-00000000000a', '2027-01-01');
insert into public.firmy_pravidla (id, service_id, poradi, nazev, zarizeni, predani, firma_id) values
  ('fa000000-0000-0000-0000-000000000e01', 'fa000000-0000-0000-0000-00000000000a', 1, 'Apple', array['apple'], '{}', 'fa000000-0000-0000-0000-0000000000f2'),
  ('fa000000-0000-0000-0000-000000000e02', 'fa000000-0000-0000-0000-00000000000a', 2, 'Pošta', '{}', array['posta'], 'fa000000-0000-0000-0000-0000000000f3');

-- ── 1) Hranice roku u zakázky (pražský čas) ──
insert into public.tickets (id, service_id, code, title, device_label, handoff_method, status, created_at) values
  ('fa000000-0000-0000-0000-000000000101', 'fa000000-0000-0000-0000-00000000000a', 'Z1', 'iPhone 13', 'iPhone 13', 'Osobně', 'received', '2026-12-31 23:59:59+01'),
  ('fa000000-0000-0000-0000-000000000102', 'fa000000-0000-0000-0000-00000000000a', 'Z2', 'iPhone 13', 'iPhone 13', 'Osobně', 'received', '2027-01-01 00:00:00+01'),
  -- Totéž zapsané v UTC (jak čas posílá aplikace).
  ('fa000000-0000-0000-0000-000000000103', 'fa000000-0000-0000-0000-00000000000a', 'Z3', 'iPhone 13', 'iPhone 13', 'Osobně', 'received', '2026-12-31T22:59:59Z'),
  ('fa000000-0000-0000-0000-000000000104', 'fa000000-0000-0000-0000-00000000000a', 'Z4', 'iPhone 13', 'iPhone 13', 'Osobně', 'received', '2026-12-31T23:00:00Z');
select testy.rovno(null::uuid, (select firma_id from public.tickets where id = 'fa000000-0000-0000-0000-000000000101'), '1 zakázka 31. 12. 23:59:59 → hlavní firma (pravidla ještě neplatí)');
select testy.rovno('fa000000-0000-0000-0000-0000000000f2'::uuid, (select firma_id from public.tickets where id = 'fa000000-0000-0000-0000-000000000102'), '1 zakázka 1. 1. 00:00:00 → firma podle pravidel');
select testy.rovno(null::uuid, (select firma_id from public.tickets where id = 'fa000000-0000-0000-0000-000000000103'), '1 zakázka 22:59:59 UTC = 23:59:59 Praha → hlavní firma');
select testy.rovno('fa000000-0000-0000-0000-0000000000f2'::uuid, (select firma_id from public.tickets where id = 'fa000000-0000-0000-0000-000000000104'), '1 zakázka 23:00:00 UTC = 1. 1. 00:00 Praha → firma podle pravidel');

-- ── 2) Vydaný doklad firmu zamkne ──
insert into public.tickets (id, service_id, code, title, device_label, handoff_method, status, created_at) values
  ('fa000000-0000-0000-0000-000000000111', 'fa000000-0000-0000-0000-00000000000a', 'Z11', 'iPhone 13', 'iPhone 13', 'Osobně', 'received', '2027-01-05 10:00+01'),
  ('fa000000-0000-0000-0000-000000000112', 'fa000000-0000-0000-0000-00000000000a', 'Z12', 'iPhone 13', 'iPhone 13', 'Osobně', 'received', '2027-01-05 10:00+01'),
  ('fa000000-0000-0000-0000-000000000201', 'fa000000-0000-0000-0000-00000000000b', 'B1', 'iPhone 13', 'iPhone 13', 'Poštou', 'received', '2027-01-05 10:00+01');

set local role authenticated;
select testy.jako('fa000000-0000-0000-0000-0000000000b1');
select testy.zamek_ma_selhat($$select public.zakazka_doklad_vydan('fa000000-0000-0000-0000-000000000111', 'zakazkovy_list', 'tisk', 'fa000000-0000-0000-0000-0000000000f2')$$,
  '2 cizí servis doklad k zakázce nezapíše', 'nemáte přístup');
select testy.jako('fa000000-0000-0000-0000-0000000000a3');
select testy.zamek_ma_selhat($$insert into public.zakazky_vydane_doklady (ticket_id, druh, zpusob) values ('fa000000-0000-0000-0000-000000000111', 'zakazkovy_list', 'tisk')$$,
  '2 člen do tabulky přímo nezapíše');
select testy.zamek_ma_selhat($$select public.zakazka_doklad_vydan('fa000000-0000-0000-0000-000000000111', 'faktura', 'tisk', null)$$, '2 neznámý druh dokladu', 'Neznámý druh');
select testy.zamek_ma_selhat($$select public.zakazka_doklad_vydan('fa000000-0000-0000-0000-000000000111', 'zakazkovy_list', 'fax', null)$$, '2 neznámý způsob vydání', 'Neznámý způsob');
select testy.zamek_ma_selhat($$select public.zakazka_doklad_vydan('fa000000-0000-0000-0000-000000000111', 'zakazkovy_list', 'tisk', gen_random_uuid())$$, '2 firma z jiného servisu', 'Firma nepatří');
select testy.rovno(0::bigint, testy.pocet('select count(*) from public.zakazky_vydane_doklady'), '2 neúspěšné pokusy nic nezapsaly');
select testy.rovno('{"shoda": true, "firma_id": "fa000000-0000-0000-0000-0000000000f2"}'::jsonb,
  public.zakazka_doklad_vydan('fa000000-0000-0000-0000-000000000111', 'zakazkovy_list', 'tisk', 'fa000000-0000-0000-0000-0000000000f2'),
  '2 člen zapíše vytištěný zakázkový list');
select testy.rovno(1::bigint, testy.pocet('select count(*) from public.zakazky_vydane_doklady'), '2 člen záznam o dokladu čte');
select testy.zamek_ma_selhat($$update public.zakazky_vydane_doklady set firma_id = null$$, '2 člen záznam nezmění');
select testy.zamek_ma_selhat($$delete from public.zakazky_vydane_doklady$$, '2 člen záznam nesmaže');
select testy.rovno(1::bigint, testy.pocet($$select count(*) from public.zakazky_vydane_doklady where firma_id = 'fa000000-0000-0000-0000-0000000000f2'$$), '2 záznam zůstal beze změny');
select testy.jako('fa000000-0000-0000-0000-0000000000b1');
select testy.rovno(0::bigint, testy.pocet('select count(*) from public.zakazky_vydane_doklady'), '2 cizí servis záznamy nevidí');
set local role anon;
select testy.zamek_ma_selhat($$select count(*) from public.zakazky_vydane_doklady$$, '2 anonym záznamy nečte');
select testy.zamek_ma_selhat($$select public.zakazka_doklad_vydan('fa000000-0000-0000-0000-000000000111', 'zakazkovy_list', 'tisk', null)$$, '2 anonym doklad nezapíše');
reset role;
select set_config('request.jwt.claims', '', true) \g /dev/null

-- Oprava zařízení a způsobu předání po tisku: firma zůstává.
update public.tickets set device_label = 'Dyson Airwrap', title = 'Dyson Airwrap', handoff_method = 'Poštou', customer_name = 'Jiný zákazník'
 where id = 'fa000000-0000-0000-0000-000000000111';
select testy.rovno('fa000000-0000-0000-0000-0000000000f2'::uuid, (select firma_id from public.tickets where id = 'fa000000-0000-0000-0000-000000000111'),
  '3 po tisku zakázkového listu oprava zařízení a předání firmu nezmění');
select testy.rovno(false, (select firma_rucne from public.tickets where id = 'fa000000-0000-0000-0000-000000000111'), '3 zámek tiskem není ruční výběr');
-- Bez dokladu se firma dál přepočítává (kontrola, že nezamyká nic jiného).
update public.tickets set device_label = 'Dyson Airwrap', title = 'Dyson Airwrap', handoff_method = 'Poštou' where id = 'fa000000-0000-0000-0000-000000000112';
select testy.rovno('fa000000-0000-0000-0000-0000000000f3'::uuid, (select firma_id from public.tickets where id = 'fa000000-0000-0000-0000-000000000112'),
  '3 bez vydaného dokladu se firma přepočítá');

-- Ruční změna zůstává možná; poslední doklad pak ukáže rozdíl.
set local role authenticated;
select testy.jako('fa000000-0000-0000-0000-0000000000a3');
select testy.zamek_ma_selhat($$update public.tickets set firma_id = 'fa000000-0000-0000-0000-0000000000f3', firma_rucne = true where id = 'fa000000-0000-0000-0000-000000000111'$$,
  '4 člen bez oprávnění k zakázkám firmu nezmění');
select testy.jako('fa000000-0000-0000-0000-0000000000a1');
update public.tickets set firma_id = 'fa000000-0000-0000-0000-0000000000f3', firma_rucne = true where id = 'fa000000-0000-0000-0000-000000000111';
select testy.rovno('fa000000-0000-0000-0000-0000000000f3'::uuid, (select firma_id from public.tickets where id = 'fa000000-0000-0000-0000-000000000111'),
  '4 ruční změna firmy po tisku projde');
select testy.rovno(true, (select t.firma_id is distinct from d.firma_id
    from public.tickets t
    join lateral (select firma_id from public.zakazky_vydane_doklady x where x.ticket_id = t.id order by vydano_at desc, id limit 1) d on true
   where t.id = 'fa000000-0000-0000-0000-000000000111'), '4 poslední doklad je na jinou firmu než zakázka → je potřeba nový list');
select testy.rovno(true, (public.zakazka_doklad_vydan('fa000000-0000-0000-0000-000000000111', 'zakazkovy_list', 'export', 'fa000000-0000-0000-0000-0000000000f3') ->> 'shoda')::boolean,
  '4 nový list na novou firmu');
select testy.rovno(false, (public.zakazka_doklad_vydan('fa000000-0000-0000-0000-000000000111', 'zarucni_list', 'tisk', null) ->> 'shoda')::boolean,
  '4 doklad vytištěný se starými údaji (hlavní firma) hlásí neshodu');
-- Zpět na pravidla: výslovná volba, přepočítá i zakázku s dokladem.
update public.tickets set firma_rucne = false where id = 'fa000000-0000-0000-0000-000000000111';
reset role;
select set_config('request.jwt.claims', '', true) \g /dev/null
select testy.rovno('fa000000-0000-0000-0000-0000000000f3'::uuid, (select firma_id from public.tickets where id = 'fa000000-0000-0000-0000-000000000111'),
  '4 zpět na pravidla přepočítá (Airwrap poštou → zásilková firma)');

-- ── 5) Objednávka z webu: rozhoduje den souhlasu ──
insert into public.web_objednavky (id, service_id, externi_cislo, zarizeni, doprava_tam, zakaznik_jmeno, souhlas, created_at) values
  -- Podpis 31. 12. 23:59:59 Praha.
  ('fa000000-0000-0000-0000-000000000301', 'fa000000-0000-0000-0000-00000000000a', 'W-1', 'iPhone 13', 'Osobně', 'Petr Testovací',
   '{"id":"s1","signed_at":"2026-12-31T22:59:59.000Z","method":"checkbox"}', '2026-12-31 23:59:59+01'),
  -- Podpis 1. 1. 00:00:00 Praha.
  ('fa000000-0000-0000-0000-000000000302', 'fa000000-0000-0000-0000-00000000000a', 'W-2', 'iPhone 13', 'Osobně', 'Petr Testovací',
   '{"id":"s2","signed_at":"2026-12-31T23:00:00.000Z","method":"checkbox"}', '2027-01-01 00:00:00+01'),
  -- Objednávka založená v prosinci, podepsaná až v lednu.
  ('fa000000-0000-0000-0000-000000000303', 'fa000000-0000-0000-0000-00000000000a', 'W-3', 'iPhone 13', 'Osobně', 'Petr Testovací',
   '{"id":"s3","signed_at":"2027-01-02T09:00:00.000Z","method":"checkbox"}', '2026-12-30 12:00+01'),
  -- Objednávka založená v lednu (web ji poslal se zpožděním), podepsaná v prosinci.
  ('fa000000-0000-0000-0000-000000000304', 'fa000000-0000-0000-0000-00000000000a', 'W-4', 'iPhone 13', 'Osobně', 'Petr Testovací',
   '{"id":"s4","signed_at":"2026-12-31T20:00:00.000Z","method":"checkbox"}', '2027-01-01 00:05:00+01'),
  -- Bez souhlasu, prosinec.
  ('fa000000-0000-0000-0000-000000000305', 'fa000000-0000-0000-0000-00000000000a', 'W-5', 'iPhone 13', 'Osobně', 'Petr Testovací', null, '2026-12-31 12:00+01');
select testy.rovno('false/', (select firma_urcena || '/' || coalesce(firma_id::text, '') from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000301'),
  '5 podpis 31. 12. 23:59:59 → hlavní firma (pravidla neplatí)');
select testy.rovno('true/fa000000-0000-0000-0000-0000000000f2', (select firma_urcena || '/' || coalesce(firma_id::text, '') from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000302'),
  '5 podpis 1. 1. 00:00:00 → firma podle pravidel');
select testy.rovno('true/fa000000-0000-0000-0000-0000000000f2', (select firma_urcena || '/' || coalesce(firma_id::text, '') from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000303'),
  '5 objednávka z prosince podepsaná v lednu → firma podle pravidel');
select testy.rovno('false/', (select firma_urcena || '/' || coalesce(firma_id::text, '') from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000304'),
  '5 objednávka doručená v lednu, podepsaná v prosinci → hlavní firma');
select testy.rovno('2026-12-31T22:59:59Z'::timestamptz, (select firma_souhlas_at from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000301'),
  '5 objednávka nese čas souhlasu');
select testy.rovno(null::timestamptz, (select firma_souhlas_at from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000305'), '5 bez souhlasu bez času');

-- Odsouhlasená firma se nemění: změna dat, doplnění podpisu, změna pravidel.
update public.web_objednavky set zarizeni = 'Dyson Airwrap', doprava_tam = 'DPD' where id = 'fa000000-0000-0000-0000-000000000302';
update public.web_objednavky set souhlas = souhlas || '{"signature_url":"https://example.com/p.png"}' where id = 'fa000000-0000-0000-0000-000000000302';
update public.firmy_pravidla set aktivni = false where id = 'fa000000-0000-0000-0000-000000000e01';
update public.web_objednavky set zakaznik_jmeno = 'Petr Zkušební' where id = 'fa000000-0000-0000-0000-000000000302';
update public.firmy_pravidla set aktivni = true where id = 'fa000000-0000-0000-0000-000000000e01';
select testy.rovno('fa000000-0000-0000-0000-0000000000f2/fa000000-0000-0000-0000-000000000e01',
  (select firma_id || '/' || firma_pravidlo_id from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000302'),
  '6 po souhlasu se firma objednávky nemění (data, podpis, pravidla)');
-- Nový souhlas (jiné id) firmu určí znovu podle nových dat.
update public.web_objednavky set souhlas = '{"id":"s2b","signed_at":"2027-01-03T10:00:00.000Z","method":"checkbox"}' where id = 'fa000000-0000-0000-0000-000000000302';
select testy.rovno('fa000000-0000-0000-0000-0000000000f3'::uuid, (select firma_id from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000302'),
  '6 nový souhlas → firma podle aktuálních dat (Airwrap s dopravou)');
-- Bez souhlasu se firma dál řídí daty (beze změny chování).
update public.web_objednavky set doprava_tam = 'DPD', created_at = '2027-01-05 10:00+01' where id = 'fa000000-0000-0000-0000-000000000305';
select testy.rovno('fa000000-0000-0000-0000-0000000000f2'::uuid, (select firma_id from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000305'),
  '6 objednávka bez souhlasu se přepočítává s daty');
update public.web_objednavky set doprava_tam = 'Osobně', created_at = '2026-12-31 12:00+01' where id = 'fa000000-0000-0000-0000-000000000305';

-- ── 7) souhlas.company_id: platí firma, kterou zákazník podepsal ──
-- Web ukázal hlavní firmu, pravidla k 5. 1. určí jinou (např. se mezi podpisem
-- a odesláním změnila): objednávka jde na odsouhlasenou firmu, rozdíl se zapíše.
insert into public.web_objednavky (id, service_id, externi_cislo, zarizeni, doprava_tam, zakaznik_jmeno, souhlas) values
  ('fa000000-0000-0000-0000-000000000306', 'fa000000-0000-0000-0000-00000000000a', 'W-7a', 'iPhone 13', 'Osobně', 'Petr Testovací',
   '{"id":"s7a","signed_at":"2027-01-05T10:00:00.000Z","method":"checkbox","company_id":"main"}'),
  -- Web ukázal firmu z pravidel, pravidla k 5. 1. (zásilka) určí jinou.
  ('fa000000-0000-0000-0000-000000000307', 'fa000000-0000-0000-0000-00000000000a', 'W-7b', 'Dyson V15', 'DPD', 'Petr Testovací',
   '{"id":"s7b","signed_at":"2027-01-05T10:00:00.000Z","method":"checkbox","company_id":"FA000000-0000-0000-0000-0000000000F2"}');
select testy.rovno('true///{"den": "2027-01-05", "zdroj": "souhlas", "podle_pravidel": "fa000000-0000-0000-0000-0000000000f2"}',
  (select firma_urcena || '/' || coalesce(firma_id::text, '') || '/' || coalesce(firma_pravidlo_id::text, '') || '/' || firma_neshoda::text from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000306'),
  '7 odsouhlasená hlavní firma platí, i když pravidla určují jinou; neshoda zapsaná');
select testy.rovno('fa000000-0000-0000-0000-0000000000f2/fa000000-0000-0000-0000-0000000000f3',
  (select firma_id || '/' || (firma_neshoda ->> 'podle_pravidel') from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000307'),
  '7 odsouhlasená firma platí místo firmy podle pravidel; neshoda zapsaná');
-- Tentýž souhlas poslaný znovu (i s jinými daty) nic nezmění.
update public.web_objednavky set doprava_tam = 'DPD', zakaznik_jmeno = 'Petr Zkušební' where id = 'fa000000-0000-0000-0000-000000000306';
select testy.rovno(true, (select firma_id is null and firma_neshoda is not null from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000306'),
  '7 opakované odeslání téhož souhlasu firmu ani neshodu nemění');
-- Firmy, které zákazník podepsat nemohl, zápis odmítnou.
select testy.zamek_ma_selhat($$insert into public.web_objednavky (service_id, externi_cislo, zarizeni, doprava_tam, zakaznik_jmeno, souhlas) values
  ('fa000000-0000-0000-0000-00000000000a', 'W-7x', 'iPhone 13', 'Osobně', 'Petr Testovací', '{"id":"s7x","signed_at":"2026-12-31T22:59:59.000Z","method":"checkbox","company_id":"fa000000-0000-0000-0000-0000000000f3"}')$$,
  '7 firma, která 31. 12. ještě nevystavuje (platí od 1. 1.), neprojde', 'ještě nevystavuje');
select testy.zamek_ma_selhat($$insert into public.web_objednavky (service_id, externi_cislo, zarizeni, doprava_tam, zakaznik_jmeno, souhlas) values
  ('fa000000-0000-0000-0000-00000000000a', 'W-7y', 'iPhone 13', 'Osobně', 'Petr Testovací', '{"id":"s7y","signed_at":"2027-01-05T10:00:00.000Z","method":"checkbox","company_id":"fb000000-0000-0000-0000-0000000000f9"}')$$,
  '7 firma cizího servisu neprojde', 'k tomuto servisu nepatří');
select testy.zamek_ma_selhat($$insert into public.web_objednavky (service_id, externi_cislo, zarizeni, doprava_tam, zakaznik_jmeno, souhlas) values
  ('fa000000-0000-0000-0000-00000000000a', 'W-7z', 'iPhone 13', 'Osobně', 'Petr Testovací', '{"id":"s7z","signed_at":"2027-01-05T10:00:00.000Z","method":"checkbox","company_id":"Firma s.r.o."}')$$,
  '7 nesmyslná hodnota neprojde', 'musí být');
update public.firmy set archivovana = true where id = 'fa000000-0000-0000-0000-0000000000f3';
select testy.zamek_ma_selhat($$insert into public.web_objednavky (service_id, externi_cislo, zarizeni, doprava_tam, zakaznik_jmeno, souhlas) values
  ('fa000000-0000-0000-0000-00000000000a', 'W-7w', 'iPhone 13', 'Osobně', 'Petr Testovací', '{"id":"s7w","signed_at":"2027-01-05T10:00:00.000Z","method":"checkbox","company_id":"fa000000-0000-0000-0000-0000000000f3"}')$$,
  '7 archivovaná firma neprojde', 'archivovaná');
update public.firmy set archivovana = false where id = 'fa000000-0000-0000-0000-0000000000f3';
select testy.rovno(0::bigint, testy.pocet($$select count(*) from public.web_objednavky where externi_cislo in ('W-7x', 'W-7y', 'W-7z', 'W-7w')$$), '7 odmítnuté objednávky se neuložily');

-- Shoda: bez neshody, firma i pravidlo podle pravidel.
insert into public.web_objednavky (id, service_id, externi_cislo, zarizeni, doprava_tam, zakaznik_jmeno, souhlas) values
  ('fa000000-0000-0000-0000-000000000311', 'fa000000-0000-0000-0000-00000000000a', 'W-8a', 'iPhone 13', 'Osobně', 'Petr Testovací',
   '{"id":"s8a","signed_at":"2027-01-05T10:00:00.000Z","method":"checkbox","company_id":"FA000000-0000-0000-0000-0000000000F2"}'),
  ('fa000000-0000-0000-0000-000000000312', 'fa000000-0000-0000-0000-00000000000a', 'W-8b', 'iPhone 13', 'Osobně', 'Petr Testovací',
   '{"id":"s8b","signed_at":"2026-12-31T22:59:59.000Z","method":"checkbox","company_id":"main"}');
select testy.rovno('fa000000-0000-0000-0000-0000000000f2/fa000000-0000-0000-0000-000000000e01/',
  (select firma_id || '/' || firma_pravidlo_id || '/' || coalesce(firma_neshoda::text, '') from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000311'),
  '8 shodná firma z pravidel: bez neshody (velikost písmen nerozhoduje)');
select testy.rovno(true, (select firma_id is null and not firma_urcena and firma_neshoda is null from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000312'),
  '8 hlavní firma odsouhlasená 31. 12.: bez neshody, jako dřív');
-- Hranice roku s neshodou: web ukázal firmu z pravidel, ale podpis je z 31. 12. 23:59:59 → platí podpis.
insert into public.web_objednavky (id, service_id, externi_cislo, zarizeni, doprava_tam, zakaznik_jmeno, souhlas) values
  ('fa000000-0000-0000-0000-000000000313', 'fa000000-0000-0000-0000-00000000000a', 'W-8c', 'iPhone 13', 'Osobně', 'Petr Testovací',
   '{"id":"s8c","signed_at":"2026-12-31T22:59:59.000Z","method":"checkbox","company_id":"fa000000-0000-0000-0000-0000000000f2"}'),
  ('fa000000-0000-0000-0000-000000000314', 'fa000000-0000-0000-0000-00000000000a', 'W-8d', 'iPhone 13', 'Osobně', 'Petr Testovací',
   '{"id":"s8d","signed_at":"2026-12-31T23:00:00.000Z","method":"checkbox","company_id":"main"}');
select testy.rovno('fa000000-0000-0000-0000-0000000000f2/main/2026-12-31',
  (select firma_id || '/' || (firma_neshoda ->> 'podle_pravidel') || '/' || (firma_neshoda ->> 'den') from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000313'),
  '8 podpis 31. 12. 23:59:59 na list firmy z pravidel: platí podpis, neshoda k 31. 12.');
select testy.rovno('/fa000000-0000-0000-0000-0000000000f2/2027-01-01',
  (select coalesce(firma_id::text, '') || '/' || (firma_neshoda ->> 'podle_pravidel') || '/' || (firma_neshoda ->> 'den') from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000314'),
  '8 podpis 1. 1. 00:00:00 na list hlavní firmy: platí podpis, neshoda k 1. 1.');
-- Doplnění souhlasu k existující objednávce bez souhlasu.
update public.web_objednavky set souhlas = '{"id":"s5","signed_at":"2026-12-31T22:59:59.000Z","method":"checkbox","company_id":"main"}' where id = 'fa000000-0000-0000-0000-000000000305';
select testy.rovno(true, (select firma_id is null and firma_neshoda is null and firma_souhlas_at is not null from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000305'),
  '8 později doplněný souhlas určí firmu ke dni podpisu');
update public.web_objednavky set souhlas = null where id = 'fa000000-0000-0000-0000-000000000305';
select testy.rovno(true, (select souhlas is null and firma_souhlas_at is null from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000305'), '8 smazaný souhlas zámek firmy objednávky uvolní');

-- ── 9) Převod přes hranici roku ──
-- Zakázky vznikají v lednu (aplikace je zakládá při převodu) – samy by dostaly firmu podle pravidel.
insert into public.tickets (id, service_id, code, title, device_label, handoff_method, status, created_at) values
  ('fa000000-0000-0000-0000-000000000121', 'fa000000-0000-0000-0000-00000000000a', 'Z21', 'iPhone 13', 'iPhone 13', 'Osobně', 'received', '2027-01-04 09:00+01'),
  ('fa000000-0000-0000-0000-000000000122', 'fa000000-0000-0000-0000-00000000000a', 'Z22', 'iPhone 13', 'iPhone 13', 'Osobně', 'received', '2027-01-04 09:00+01'),
  ('fa000000-0000-0000-0000-000000000123', 'fa000000-0000-0000-0000-00000000000a', 'Z23', 'Dyson V15', 'Dyson V15', 'Osobně', 'received', '2027-01-04 09:00+01');
-- Servis při převodu vybral firmu ručně.
insert into public.tickets (id, service_id, code, title, device_label, handoff_method, status, firma_id, created_at) values
  ('fa000000-0000-0000-0000-000000000124', 'fa000000-0000-0000-0000-00000000000a', 'Z24', 'iPhone 13', 'iPhone 13', 'Osobně', 'received', 'fa000000-0000-0000-0000-0000000000f3', '2027-01-04 09:00+01');
select testy.rovno('fa000000-0000-0000-0000-0000000000f2'::uuid, (select firma_id from public.tickets where id = 'fa000000-0000-0000-0000-000000000121'),
  '9 zakázka založená v lednu má před převodem lednovou firmu');
set local role authenticated;
select testy.jako('fa000000-0000-0000-0000-0000000000a1');
select testy.rovno(true, public.web_objednavka_prevest('fa000000-0000-0000-0000-000000000301', 'fa000000-0000-0000-0000-000000000121'), '9 převod prosincové objednávky se souhlasem');
select testy.rovno(true, public.web_objednavka_prevest('fa000000-0000-0000-0000-000000000305', 'fa000000-0000-0000-0000-000000000122'), '9 převod prosincové objednávky bez souhlasu');
select testy.rovno(true, public.web_objednavka_prevest('fa000000-0000-0000-0000-000000000303', 'fa000000-0000-0000-0000-000000000123'), '9 převod objednávky podepsané v lednu');
select testy.rovno(true, public.web_objednavka_prevest('fa000000-0000-0000-0000-000000000311', 'fa000000-0000-0000-0000-000000000124'), '9 převod na zakázku s ručně vybranou firmou');
reset role;
select set_config('request.jwt.claims', '', true) \g /dev/null
select testy.rovno('/false', (select coalesce(firma_id::text, '') || '/' || firma_rucne from public.tickets where id = 'fa000000-0000-0000-0000-000000000121'),
  '9 podpis v prosinci, převod v lednu → zakázka na hlavní firmě (ne ručně)');
select testy.rovno(null::uuid, (select firma_pravidlo_id from public.tickets where id = 'fa000000-0000-0000-0000-000000000121'), '9 lednové pravidlo na zakázce nezůstalo');
select testy.rovno('web/souhlas_web//2026-12-31 22:59:59+00', (select zpusob || '/' || druh || '/' || coalesce(firma_id::text, '') || '/' || (vydano_at at time zone 'UTC')::text || '+00'
    from public.zakazky_vydane_doklady where ticket_id = 'fa000000-0000-0000-0000-000000000121'),
  '9 souhlas z webu je zapsaný jako doklad hlavní firmy s časem podpisu');
update public.tickets set device_label = 'iPhone 14', handoff_method = 'Poštou' where id = 'fa000000-0000-0000-0000-000000000121';
select testy.rovno(null::uuid, (select firma_id from public.tickets where id = 'fa000000-0000-0000-0000-000000000121'), '9 pozdější úprava zakázky firmu nezmění');
select testy.rovno('fa000000-0000-0000-0000-0000000000f2'::uuid, (select firma_id from public.tickets where id = 'fa000000-0000-0000-0000-000000000122'),
  '9 bez souhlasu zákazníka platí den vzniku zakázky (leden → pravidla)');
select testy.rovno(0::bigint, testy.pocet($$select count(*) from public.zakazky_vydane_doklady where ticket_id = 'fa000000-0000-0000-0000-000000000122'$$), '9 bez souhlasu žádný doklad');
select testy.rovno('fa000000-0000-0000-0000-0000000000f2'::uuid, (select firma_id from public.tickets where id = 'fa000000-0000-0000-0000-000000000123'),
  '9 zakázka převezme firmu odsouhlasenou na webu (iPhone), i když servis zapsal jiné zařízení');
select testy.rovno('fa000000-0000-0000-0000-0000000000f3/true', (select firma_id || '/' || firma_rucne from public.tickets where id = 'fa000000-0000-0000-0000-000000000124'),
  '9 ručně vybranou firmu převod nepřepíše');
select testy.rovno('fa000000-0000-0000-0000-0000000000f2'::uuid, (select firma_id from public.zakazky_vydane_doklady where ticket_id = 'fa000000-0000-0000-0000-000000000124'),
  '9 doklad ale říká, kterou firmu zákazník odsouhlasil → aplikace upozorní');

-- ── 10) Servis bez dalších firem a bez pravidel: beze změny ──
insert into public.web_objednavky (id, service_id, externi_cislo, zarizeni, doprava_tam, zakaznik_jmeno, souhlas, created_at) values
  ('fa000000-0000-0000-0000-000000000401', 'fa000000-0000-0000-0000-00000000000b', 'B-1', 'iPhone 13', 'DPD', 'Petr Testovací',
   '{"id":"b1","signed_at":"2026-12-31T22:59:59.000Z","method":"checkbox"}', '2026-12-31 23:59:59+01'),
  ('fa000000-0000-0000-0000-000000000402', 'fa000000-0000-0000-0000-00000000000b', 'B-2', 'iPhone 13', 'DPD', 'Petr Testovací',
   '{"id":"b2","signed_at":"2027-01-05T10:00:00.000Z","method":"checkbox","company_id":"main"}', '2027-01-05 10:00+01'),
  ('fa000000-0000-0000-0000-000000000403', 'fa000000-0000-0000-0000-00000000000b', 'B-3', 'iPhone 13', 'DPD', 'Petr Testovací', null, '2027-01-05 10:00+01');
select testy.rovno(3::bigint, testy.pocet($$select count(*) from public.web_objednavky where service_id = 'fa000000-0000-0000-0000-00000000000b' and firma_id is null and not firma_urcena and firma_pravidlo_id is null$$),
  '10 objednávky servisu bez pravidel nemají firmu (jako dřív)');
select testy.zamek_ma_selhat($$insert into public.web_objednavky (service_id, externi_cislo, zarizeni, zakaznik_jmeno, souhlas) values
  ('fa000000-0000-0000-0000-00000000000b', 'B-4', 'iPhone 13', 'Petr Testovací', '{"id":"b4","signed_at":"2027-01-05T10:00:00.000Z","method":"checkbox","company_id":"fa000000-0000-0000-0000-0000000000f2"}')$$,
  '10 servis bez firem nepřijme souhlas s cizí firmou', 'k tomuto servisu nepatří');
set local role authenticated;
select testy.jako('fa000000-0000-0000-0000-0000000000b1');
select testy.rovno(true, public.web_objednavka_prevest('fa000000-0000-0000-0000-000000000401', 'fa000000-0000-0000-0000-000000000201'), '10 převod v servisu bez firem');
select testy.rovno(true, (public.zakazka_doklad_vydan('fa000000-0000-0000-0000-000000000201', 'zakazkovy_list', 'tisk', null) ->> 'shoda')::boolean, '10 tisk v servisu bez firem');
update public.tickets set device_label = 'Dyson V15', handoff_method = 'Osobně', notes = 'úprava' where id = 'fa000000-0000-0000-0000-000000000201';
reset role;
select set_config('request.jwt.claims', '', true) \g /dev/null
select testy.rovno('//false/true', (select coalesce(firma_id::text, '') || '/' || coalesce(firma_pravidlo_id::text, '') || '/' || firma_rucne || '/' || (intake_consent is not null)
    from public.tickets where id = 'fa000000-0000-0000-0000-000000000201'),
  '10 zakázka servisu bez firem: bez firmy, bez pravidla, ne ručně, souhlas přenesen');

-- ── 11) Papírový zakázkový list vytištěný z webu (data.tisteny_list) ──
-- Zákazník list vytiskne a podepíše na papír; objednávka nemá elektronický
-- souhlas. Rozhoduje den tisku, ne den doručení ani převodu.
insert into public.web_objednavky (id, service_id, externi_cislo, zarizeni, doprava_tam, zakaznik_jmeno, data, created_at) values
  -- Tisk 30. 12. s původní hlavičkou (bez company_id), objednávka doručená v lednu.
  ('fa000000-0000-0000-0000-000000000321', 'fa000000-0000-0000-0000-00000000000a', 'P-1', 'iPhone 13', 'Osobně', 'Petr Testovací', '{"tisteny_list":{"printed_on":"2026-12-30"}}', '2027-01-04 10:00+01'),
  -- Tisk 31. 12. (poslední den) a 1. 1. (první den).
  ('fa000000-0000-0000-0000-000000000322', 'fa000000-0000-0000-0000-00000000000a', 'P-2', 'iPhone 13', 'Osobně', 'Petr Testovací', '{"tisteny_list":{"printed_on":"2026-12-31","company_id":"main"}}', '2027-01-04 10:00+01'),
  ('fa000000-0000-0000-0000-000000000323', 'fa000000-0000-0000-0000-00000000000a', 'P-3', 'iPhone 13', 'Osobně', 'Petr Testovací', '{"tisteny_list":{"printed_on":"2027-01-01","company_id":"fa000000-0000-0000-0000-0000000000f2"}}', '2026-12-30 10:00+01'),
  -- List vytištěný na jinou firmu, než určují pravidla k tomu dni.
  ('fa000000-0000-0000-0000-000000000324', 'fa000000-0000-0000-0000-00000000000a', 'P-4', 'iPhone 13', 'Osobně', 'Petr Testovací', '{"tisteny_list":{"printed_on":"2027-01-05","company_id":"fa000000-0000-0000-0000-0000000000f3"}}', '2027-01-06 10:00+01'),
  -- Nečitelný den tisku = jako bez listu (den vzniku objednávky).
  ('fa000000-0000-0000-0000-000000000325', 'fa000000-0000-0000-0000-00000000000a', 'P-5', 'iPhone 13', 'Osobně', 'Petr Testovací', '{"tisteny_list":{"printed_on":"včera"}}', '2027-01-04 10:00+01');
select testy.rovno('/2026-12-30', (select coalesce(firma_id::text, '') || '/' || firma_list_den from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000321'),
  '11 list vytištěný 30. 12., doručeno v lednu → hlavní firma');
select testy.rovno('', (select coalesce(firma_id::text, '') from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000322'), '11 tisk 31. 12. → hlavní firma');
select testy.rovno('fa000000-0000-0000-0000-0000000000f2', (select coalesce(firma_id::text, '') from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000323'), '11 tisk 1. 1. → firma podle pravidel, i když objednávka vznikla v prosinci');
select testy.rovno('fa000000-0000-0000-0000-0000000000f3/fa000000-0000-0000-0000-0000000000f2/tisteny_list', (select firma_id || '/' || (firma_neshoda ->> 'podle_pravidel') || '/' || (firma_neshoda ->> 'zdroj') from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000324'),
  '11 list jiné firmy než podle pravidel → platí list, neshoda zapsaná');
select testy.rovno('fa000000-0000-0000-0000-0000000000f2/', (select firma_id || '/' || coalesce(firma_list_den::text, '') from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000325'),
  '11 nečitelný den tisku → jako bez listu');
select testy.zamek_ma_selhat($$insert into public.web_objednavky (service_id, externi_cislo, zarizeni, zakaznik_jmeno, data) values
  ('fa000000-0000-0000-0000-00000000000a', 'P-6', 'iPhone 13', 'Petr Testovací', '{"tisteny_list":{"printed_on":"2026-12-30","company_id":"fa000000-0000-0000-0000-0000000000f3"}}')$$,
  '11 list firmy, která v den tisku ještě nevystavovala, se odmítne', 'data.tisteny_list.company_id');
-- Stejný list: pozdější úprava dat firmu nemění. Nový den tisku ji určí znovu.
update public.web_objednavky set zarizeni = 'Dyson V15', data = data || '{"poznamka":"x"}' where id = 'fa000000-0000-0000-0000-000000000321';
select testy.rovno('', (select coalesce(firma_id::text, '') from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000321'), '11 stejný list → firma se úpravou dat nemění');
update public.web_objednavky set zarizeni = 'iPhone 13' where id = 'fa000000-0000-0000-0000-000000000321';
-- Elektronický souhlas má před papírovým listem přednost.
update public.web_objednavky set souhlas = '{"id":"p5","signed_at":"2026-12-29T10:00:00.000Z","method":"checkbox"}' where id = 'fa000000-0000-0000-0000-000000000325';
select testy.rovno('//2026-12-29', (select coalesce(firma_id::text, '') || '/' || coalesce(firma_list_den::text, '') || '/' || (firma_souhlas_at at time zone 'UTC')::date from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000325'),
  '11 elektronický souhlas má přednost před listem');
-- Převod v lednu: zakázka by sama dostala lednovou firmu.
insert into public.tickets (id, service_id, code, title, device_label, handoff_method, status, created_at) values
  ('fa000000-0000-0000-0000-000000000131', 'fa000000-0000-0000-0000-00000000000a', 'Z31', 'iPhone 13', 'iPhone 13', 'Osobně', 'received', '2027-01-04 11:00+01');
select testy.rovno('fa000000-0000-0000-0000-0000000000f2'::uuid, (select firma_id from public.tickets where id = 'fa000000-0000-0000-0000-000000000131'), '11 lednová zakázka má před převodem lednovou firmu');
set local role authenticated;
select testy.jako('fa000000-0000-0000-0000-0000000000a1');
select testy.rovno(true, public.web_objednavka_prevest('fa000000-0000-0000-0000-000000000321', 'fa000000-0000-0000-0000-000000000131'), '11 převod objednávky s papírovým listem');
reset role;
select set_config('request.jwt.claims', '', true) \g /dev/null
select testy.rovno('/false', (select coalesce(firma_id::text, '') || '/' || firma_rucne from public.tickets where id = 'fa000000-0000-0000-0000-000000000131'),
  '11 list z 30. 12., převod v lednu → zakázka na hlavní firmě');
select testy.rovno('web/zakazkovy_list//2026-12-30', (select zpusob || '/' || druh || '/' || coalesce(firma_id::text, '') || '/' || (vydano_at at time zone 'Europe/Prague')::date
    from public.zakazky_vydane_doklady where ticket_id = 'fa000000-0000-0000-0000-000000000131'),
  '11 papírový list je zapsaný jako vydaný doklad hlavní firmy se dnem tisku');
update public.tickets set device_label = 'iPhone 14', handoff_method = 'Poštou' where id = 'fa000000-0000-0000-0000-000000000131';
select testy.rovno(null::uuid, (select firma_id from public.tickets where id = 'fa000000-0000-0000-0000-000000000131'), '11 pozdější úprava zakázky firmu nezmění (zamčeno listem)');

-- ── 12) company_id doplněné k témuž souhlasu později ──
insert into public.web_objednavky (id, service_id, externi_cislo, zarizeni, doprava_tam, zakaznik_jmeno, souhlas, created_at) values
  ('fa000000-0000-0000-0000-000000000326', 'fa000000-0000-0000-0000-00000000000a', 'D-1', 'iPhone 13', 'Osobně', 'Petr Testovací', '{"id":"d1","signed_at":"2027-01-05T10:00:00.000Z","method":"checkbox"}', '2027-01-05 11:00+01');
select testy.rovno('fa000000-0000-0000-0000-0000000000f2', (select firma_id::text from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000326'), '12 bez company_id firma podle pravidel');
update public.web_objednavky set souhlas = souhlas || '{"company_id":"fa000000-0000-0000-0000-0000000000f2"}' where id = 'fa000000-0000-0000-0000-000000000326';
select testy.rovno('fa000000-0000-0000-0000-0000000000f2/true', (select firma_id || '/' || (firma_neshoda is null) from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000326'), '12 doplněná shodná firma: beze změny, bez neshody');
update public.web_objednavky set souhlas = souhlas || '{"company_id":"fa000000-0000-0000-0000-0000000000f3"}' where id = 'fa000000-0000-0000-0000-000000000326';
select testy.rovno('fa000000-0000-0000-0000-0000000000f3/fa000000-0000-0000-0000-0000000000f2', (select firma_id || '/' || (firma_neshoda ->> 'podle_pravidel') from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000326'),
  '12 doplněná jiná firma: objednávka jde na podepsanou firmu a neshoda se zapíše (nic potichu)');
update public.web_objednavky set zakaznik_jmeno = 'Petr Zkušební' where id = 'fa000000-0000-0000-0000-000000000326';
select testy.rovno('fa000000-0000-0000-0000-0000000000f3', (select firma_id::text from public.web_objednavky where id = 'fa000000-0000-0000-0000-000000000326'), '12 stejný souhlas i firma → dál zamčeno');

-- ── 13) Vydaný doklad: právo na tisk a strop počtu záznamů ──
update public.service_memberships set capabilities = '{"can_print_export": false}'::jsonb
 where service_id = 'fa000000-0000-0000-0000-00000000000a' and user_id = 'fa000000-0000-0000-0000-0000000000a3';
set local role authenticated;
select testy.jako('fa000000-0000-0000-0000-0000000000a3');
select testy.zamek_ma_selhat($$select public.zakazka_doklad_vydan('fa000000-0000-0000-0000-000000000131', 'zakazkovy_list', 'tisk', null)$$, '13 člen bez práva na tisk doklad nezapíše', 'oprávnění');
reset role;
select set_config('request.jwt.claims', '', true) \g /dev/null
insert into public.zakazky_vydane_doklady (ticket_id, druh, zpusob, firma_id) select 'fa000000-0000-0000-0000-000000000131', 'zakazkovy_list', 'tisk', null from generate_series(1, 199);
set local role authenticated;
select testy.jako('fa000000-0000-0000-0000-0000000000a1');
select public.zakazka_doklad_vydan('fa000000-0000-0000-0000-000000000131', 'zakazkovy_list', 'tisk', null) \g /dev/null
select public.zakazka_doklad_vydan('fa000000-0000-0000-0000-000000000131', 'zakazkovy_list', 'tisk', 'fa000000-0000-0000-0000-0000000000f2') \g /dev/null
reset role;
select set_config('request.jwt.claims', '', true) \g /dev/null
select testy.rovno(201::bigint, testy.pocet($$select count(*) from public.zakazky_vydane_doklady where ticket_id = 'fa000000-0000-0000-0000-000000000131'$$),
  '13 nad 200 záznamů se stejná firma už nezapisuje, doklad jiné firmy ano');

rollback;
