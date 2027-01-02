-- Pokladny podle firem (migrace 20270317100000_pokladny_podle_firem.sql).
--
-- Běží proti LOKÁLNÍ databázi se všemi migracemi, v transakci s rollbackem.
-- Firmy a IČO jsou smyšlené. Hlídá:
--   1 servis bez přiřazených pokladen se chová stejně, 2 uložení přiřazení
--   a starý podpis, 3 každý krok směrování, 4 opakování se stejným klíčem,
--   5 dýško, 6 ruční příjem, 7 faktura a storno, 8 práva (cizí servis, omezená
--   pobočka), 9 platba_firma, 10 poplatník EET, 11 mazání firmy a servisu.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

begin;
create or replace function pg_temp.rovno(p_ma text, p_je text, p_popis text) returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je; end if;
end $$;
-- Kód chyby příkazu; 'prošlo', když nespadl.
create or replace function pg_temp.kod(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'prošlo';
exception when others then return sqlstate;
end $$;
create or replace function pg_temp.u(p text) returns uuid language sql immutable as $$ select ('bf170000-0000-4000-8000-' || lpad(p, 12, '0'))::uuid $$;
create or replace function pg_temp.kdo(p text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', case when p = '' then '' else pg_temp.u(p)::text end, true),
         set_config('request.jwt.claims', case when p = '' then '' else json_build_object('sub', pg_temp.u(p), 'role', 'authenticated', 'aal', 'aal1')::text end, true),
         set_config('request.jwt.claim.role', case when p = '' then 'service_role' else 'authenticated' end, true) $$;

-- a = servis s firmami, b = cizí servis. e1 majitel, e2 člen jen pobočky b1, e3 majitel cizího.
insert into auth.users (id, email) select pg_temp.u('e' || i), 'pokladny-firmy-' || i || '@example.com' from generate_series(1, 3) i;
insert into public.services (id, name) values (pg_temp.u('a'), 'Pokladny A'), (pg_temp.u('b'), 'Pokladny B');
insert into public.service_entitlements (service_id, module, zdroj)
select pg_temp.u(s), m, 'rucne' from unnest(array['a', 'b']) s, unnest(array['access', 'invoices', 'vice_ico', 'branches']) m;
-- b3 má vlastní IČO, které v servisu nikdo jiný nemá = samostatný poplatník.
insert into public.branches (id, service_id, name, ico) values
  (pg_temp.u('b1'), pg_temp.u('a'), 'Sever', null), (pg_temp.u('b2'), pg_temp.u('a'), 'Jih', null), (pg_temp.u('b3'), pg_temp.u('a'), 'Východ', '33333333');
insert into public.service_memberships (service_id, user_id, role, capabilities, home_branch_id, branch_ids) values
  (pg_temp.u('a'), pg_temp.u('e1'), 'owner', '{}', null, null),
  (pg_temp.u('a'), pg_temp.u('e2'), 'member', '{}', pg_temp.u('b1'), array[pg_temp.u('b1')]),
  (pg_temp.u('b'), pg_temp.u('e3'), 'owner', '{}', null, null);
insert into public.firmy (id, service_id, nazev, kod, ico) values
  (pg_temp.u('f1'), pg_temp.u('a'), 'Firma Beta', 'B', '22222222'), (pg_temp.u('f2'), pg_temp.u('a'), 'Firma Gama', 'G', '44444444'),
  (pg_temp.u('f9'), pg_temp.u('b'), 'Firma Cizí', 'C', '55555555');
insert into public.service_statuses (service_id, key, label, is_final, order_index)
select pg_temp.u(s), 'received', 'Přijato', false, 1 from unnest(array['a', 'b']) s;
-- d0 hlavní firma, d1 Beta, d2 Gama, d9 cizí servis.
insert into public.tickets (id, service_id, code, customer_name, status, firma_id) values
  (pg_temp.u('d0'), pg_temp.u('a'), 'PF-0', 'Zákazník', 'received', null), (pg_temp.u('d1'), pg_temp.u('a'), 'PF-1', 'Zákazník', 'received', pg_temp.u('f1')),
  (pg_temp.u('d2'), pg_temp.u('a'), 'PF-2', 'Zákazník', 'received', pg_temp.u('f2')), (pg_temp.u('d9'), pg_temp.u('b'), 'PF-9', 'Zákazník', 'received', null);
update public.tickets set branch_id = pg_temp.u('b1') where service_id = pg_temp.u('a');
-- Pokladny pobočky Sever: c1 a c2; zbytek se přidává podle scénáře.
insert into public.pokladny (id, service_id, branch_id, nazev, poradi) values
  (pg_temp.u('c1'), pg_temp.u('a'), pg_temp.u('b1'), 'Pult', 1), (pg_temp.u('c2'), pg_temp.u('a'), pg_temp.u('b1'), 'Druhá', 2),
  (pg_temp.u('c9'), pg_temp.u('b'), null, 'Cizí', 1);

-- Název pokladny, kam se platba zapsala; platba_firma musí předem říct totéž.
create or replace function pg_temp.kam(p_pokladna text, p_ticket text, p_invoice text default null) returns text language plpgsql as $$
declare
  v_slib jsonb := public.platba_firma(pg_temp.u(p_pokladna), pg_temp.u(p_ticket), pg_temp.u(p_invoice));
  h public.pokladna_pohyby;
  v_nazev text;
begin
  h := public.pokladna_zaplatit(p_pokladna_id => pg_temp.u(p_pokladna), p_druh => case when p_ticket is null then 'faktura' else 'zakazka' end,
    p_castka => 100, p_zpusob => 'cash', p_ticket_id => pg_temp.u(p_ticket), p_invoice_id => pg_temp.u(p_invoice), p_klic => gen_random_uuid());
  select nazev into v_nazev from public.pokladny where id = h.pokladna_id;
  if v_slib ->> 'pokladna_id' is distinct from h.pokladna_id::text or v_slib ->> 'pokladna_nazev' is distinct from v_nazev then
    raise exception 'FAIL platba_firma slíbila %, zapsalo se do %', v_slib, v_nazev;
  end if;
  return v_nazev || case when (v_slib ->> 'pokladna_sedi')::boolean then '' else ' (jiná firma)' end;
end $$;
-- Přiřazení pokladny v testu: v = všechny, h = hlavní, jinak firma.
create or replace function pg_temp.prirad(p_pokladna text, p_komu text) returns void language sql as $$
  update public.pokladny set firma_rezim = case p_komu when 'v' then 'vsechny' when 'h' then 'hlavni' else 'firma' end,
         firma_id = case when p_komu in ('v', 'h') then null else pg_temp.u(p_komu) end
   where id = pg_temp.u(p_pokladna) $$;

-- 1. Nikdo nic nepřiřadil: platí předaná pokladna, ať je firma jakákoli.
select pg_temp.kdo('e1');
select pg_temp.rovno('Druhá', pg_temp.kam('c2', 'd0'), '1 hlavní firma');
select pg_temp.rovno('Druhá', pg_temp.kam('c2', 'd1'), '1 Beta');
select pg_temp.rovno('vsechny|', (select firma_rezim || '|' || coalesce(firma_id::text, '') from public.pokladny where id = pg_temp.u('c1')), '1 výchozí hodnoty');
select pg_temp.rovno(null, (public.pokladna_zapis(pg_temp.u('c2'), 'prijem', 50)).firma_id::text, '1 ruční příjem bez firmy');
-- Dýško s jinou předanou pokladnou zůstane v předané.
select pg_temp.rovno('Pult', (select p.nazev from public.pokladna_zapis(p_pokladna_id => pg_temp.u('c1'), p_druh => 'prijem', p_castka => 10,
  p_k_platbe => (select id from public.pokladna_pohyby where ticket_id = pg_temp.u('d1') limit 1)) h join public.pokladny p on p.id = h.pokladna_id), '1 dýško');

-- 2. Uložení: starý podpis (7 pojmenovaných argumentů), nové argumenty, neplatné hodnoty.
create temp table ulozena on commit drop as
  select * from public.pokladna_uloz(p_id => null, p_service_id => pg_temp.u('a'), p_nazev => 'Nová', p_branch_id => pg_temp.u('b2'), p_pocatecni_stav => 0, p_poradi => null, p_archivovat => false);
select pg_temp.rovno('vsechny', (select firma_rezim from ulozena), '2 starý klient založí pro všechny');
select pg_temp.rovno('firma|' || pg_temp.u('f1'), (select firma_rezim || '|' || firma_id from public.pokladna_uloz((select id from ulozena), pg_temp.u('a'), 'Nová', pg_temp.u('b2'), 0, null, false, 'firma', pg_temp.u('f1'))), '2 přiřazeno firmě');
select pg_temp.rovno('Jiný název|firma|' || pg_temp.u('f1'), (select nazev || '|' || firma_rezim || '|' || firma_id from public.pokladna_uloz(p_id => (select id from ulozena), p_service_id => pg_temp.u('a'), p_nazev => 'Jiný název', p_branch_id => pg_temp.u('b2'), p_pocatecni_stav => 0, p_poradi => null, p_archivovat => false)), '2 starý klient přiřazení nepřepíše');
select pg_temp.rovno('hlavni|', (select firma_rezim || '|' || coalesce(firma_id::text, '') from public.pokladna_uloz((select id from ulozena), pg_temp.u('a'), 'Nová', pg_temp.u('b2'), 0, null, false, 'hlavni', null)), '2 hlavní firma vymaže firma_id');
select pg_temp.rovno('firma', (select firma_rezim from public.pokladna_uloz(null, pg_temp.u('a'), 'Gama rovnou', pg_temp.u('b2'), 0, null, false, 'firma', pg_temp.u('f2'))), '2 nová rovnou pro firmu');
select pg_temp.rovno('42501', pg_temp.kod($$select public.pokladna_uloz((select id from ulozena), pg_temp.u('a'), 'Nová', null, 0, null, false, 'firma', pg_temp.u('f9'))$$), '2 cizí firma');
select pg_temp.rovno('22023', pg_temp.kod($$select public.pokladna_uloz((select id from ulozena), pg_temp.u('a'), 'Nová', null, 0, null, false, 'firma', null)$$), '2 chybí firma');
select pg_temp.rovno('22023', pg_temp.kod($$select public.pokladna_uloz((select id from ulozena), pg_temp.u('a'), 'Nová', null, 0, null, false, 'nesmysl', null)$$), '2 neznámý režim');
-- Hlavní firma nejde u pobočky s jiným poplatníkem: b3 má IČO samostatné, b4 jako Beta. b5 má IČO hlavní firmy, tam ano.
insert into public.service_settings (service_id, config) values (pg_temp.u('a'), '{"companyData": {"name": "Hlavní opravna", "ico": "11111111"}}')
  on conflict (service_id) do update set config = excluded.config;
insert into public.branches (id, service_id, name, ico) values (pg_temp.u('b4'), pg_temp.u('a'), 'Západ', '222 22 222'), (pg_temp.u('b5'), pg_temp.u('a'), 'Střed', '11111111');
select pg_temp.rovno('22023', pg_temp.kod(format($$select public.pokladna_uloz(null, pg_temp.u('a'), 'X', pg_temp.u(%L), 0, null, false, 'hlavni', null)$$, b)), '2 hlavní na pobočce s vlastním IČO, nová, ' || b) from unnest(array['b3', 'b4']) b;
select pg_temp.rovno('22023', pg_temp.kod(format($$select public.pokladna_uloz((select id from ulozena), pg_temp.u('a'), 'Nová', pg_temp.u(%L), 0, null, false)$$, b)), '2 přesun hlavní pokladny starým klientem, ' || b) from unnest(array['b3', 'b4']) b;
select pg_temp.rovno('hlavni', (select firma_rezim from public.pokladna_uloz(null, pg_temp.u('a'), 'Střed', pg_temp.u('b5'), 0, null, false, 'hlavni', null)), '2 pobočka s IČO hlavní firmy');
select pg_temp.rovno('vsechny', (select firma_rezim from public.pokladna_uloz(null, pg_temp.u('a'), 'Západ', pg_temp.u('b4'), 0, null, false, 'vsechny', null)), '2 všechny firmy jdou i tam');
select pg_temp.rovno('22023', pg_temp.kod($$select public.pokladna_uloz((select id from public.pokladny where nazev = 'Západ' and service_id = pg_temp.u('a')), pg_temp.u('a'), 'Západ', pg_temp.u('b4'), 0, null, false, 'hlavni', null)$$), '2 změna režimu na hlavní');
-- IČO přibylo až po přiřazení: název jde měnit dál, i s beze změny poslaným režimem.
update public.branches set ico = '77777777' where id = pg_temp.u('b2');
select pg_temp.rovno('Přejmenovaná', (select nazev from public.pokladna_uloz((select id from ulozena), pg_temp.u('a'), 'Přejmenovaná', pg_temp.u('b2'), 0, null, false, 'hlavni', null)), '2 přejmenování beze změny režimu');
update public.branches set ico = null where id = pg_temp.u('b2');
select pg_temp.rovno('23503', pg_temp.kod($$update public.pokladny set firma_rezim = 'firma', firma_id = pg_temp.u('f9') where id = pg_temp.u('c1')$$), '2 cizí firma ani přímým zápisem');
select pg_temp.rovno('23514', pg_temp.kod($$update public.pokladny set firma_rezim = 'firma' where id = pg_temp.u('c1')$$), '2 režim firma bez firmy');
select pg_temp.rovno('1', (select count(*)::text from pg_proc where proname = 'pokladna_uloz' and pronamespace = 'public'::regnamespace), '2 jediný podpis');
-- Pokladny mimo Sever dál nehrají roli.
delete from public.pokladny where service_id = pg_temp.u('a') and branch_id <> pg_temp.u('b1');

-- 3. Směrování, krok za krokem. Předává se pokladna na Severu.
-- Krok 1: předaná je přímo pro firmu, i když má jiná pokladna té firmy nižší pořadí.
select pg_temp.prirad('c1', 'f1'), pg_temp.prirad('c2', 'f1');
select pg_temp.rovno('Druhá', pg_temp.kam('c2', 'd1'), '3.1 předaná pro firmu');
-- Krok 2: pokladna firmy na stejné pobočce. Remíza podle pořadí.
insert into public.pokladny (id, service_id, branch_id, nazev, poradi) values (pg_temp.u('c3'), pg_temp.u('a'), pg_temp.u('b1'), 'Třetí', 3);
select pg_temp.rovno('Pult', pg_temp.kam('c3', 'd1'), '3.2 firma má přednost před předanou pro všechny, remíza podle pořadí');
select pg_temp.prirad('c1', 'h');
select pg_temp.rovno('Pult', pg_temp.kam('c2', 'd0'), '3.2 hlavní firma');
select pg_temp.rovno('Druhá', pg_temp.kam('c1', 'd1'), '3.2 z hlavní do firmy');
-- Krok 3: pokladna firmy bez pobočky. Přednost má ta na pobočce (c2 výš).
insert into public.pokladny (id, service_id, branch_id, nazev, poradi, firma_rezim, firma_id) values (pg_temp.u('c4'), pg_temp.u('a'), null, 'Gama bez pobočky', 0, 'firma', pg_temp.u('f2'));
select pg_temp.rovno('Gama bez pobočky', pg_temp.kam('c3', 'd2'), '3.3 firma bez pobočky před předanou pro všechny');
-- Krok 4: firma vlastní pokladnu nemá, předaná je pro všechny.
update public.pokladny set archivovana_at = now() where id = pg_temp.u('c4');
select pg_temp.rovno('Třetí', pg_temp.kam('c3', 'd2'), '3.4 archivovaná se nebere, zůstává předaná');
-- Krok 5: předaná patří jiné firmě, na pobočce je pokladna pro všechny.
insert into public.pokladny (id, service_id, branch_id, nazev, poradi) values (pg_temp.u('c5'), pg_temp.u('a'), null, 'Společná', 0);
select pg_temp.rovno('Třetí', pg_temp.kam('c1', 'd2'), '3.5 pro všechny na pobočce');
-- Krok 6: pro všechny jen bez pobočky.
select pg_temp.prirad('c3', 'f1');
select pg_temp.rovno('Společná', pg_temp.kam('c1', 'd2'), '3.6 pro všechny bez pobočky');
-- Krok 7: nic vhodného – platba projde do předané a platba_firma to přizná.
update public.pokladny set archivovana_at = now() where id = pg_temp.u('c5');
select pg_temp.rovno('Pult (jiná firma)', pg_temp.kam('c1', 'd2'), '3.7 zůstává předaná');
-- Jiná pobočka se nenabízí.
insert into public.pokladny (id, service_id, branch_id, nazev, poradi, firma_rezim, firma_id) values (pg_temp.u('c6'), pg_temp.u('a'), pg_temp.u('b2'), 'Gama Jih', 0, 'firma', pg_temp.u('f2'));
select pg_temp.rovno('Pult (jiná firma)', pg_temp.kam('c1', 'd2'), '3 pokladna jiné pobočky');
-- Samostatný poplatník (pobočka s vlastním IČO): pokladna bez pobočky by ho změnila.
insert into public.pokladny (id, service_id, branch_id, nazev, firma_rezim, firma_id) values (pg_temp.u('c7'), pg_temp.u('a'), pg_temp.u('b3'), 'Východ', 'firma', pg_temp.u('f1'));
update public.pokladny set archivovana_at = null where id in (pg_temp.u('c4'), pg_temp.u('c5'));
select pg_temp.rovno('Východ (jiná firma)', pg_temp.kam('c7', 'd0'), '3 pokladna bez pobočky by změnila poplatníka');
select pg_temp.rovno('Gama bez pobočky', pg_temp.kam('c7', 'd2'), '3 firma zakázky se pobočkou nemění');
-- Předaná archivovaná se odmítne jako dosud.
update public.pokladny set archivovana_at = now() where id = pg_temp.u('c5');
select pg_temp.rovno('22023', pg_temp.kod($$select public.pokladna_zaplatit(pg_temp.u('c5'), 'zakazka', 100, 'cash', pg_temp.u('d1'))$$), '3 předaná archivovaná');

-- Od teď: c1 hlavní, c2 a c3 Beta (Sever), c4 Gama bez pobočky.
-- 4. Opakování se stejným klíčem vrátí první zápis, i když se přiřazení změnilo.
create temp table prvni on commit drop as select * from public.pokladna_zaplatit(pg_temp.u('c1'), 'zakazka', 300, 'card', pg_temp.u('d1'), p_klic => pg_temp.u('71'));
select pg_temp.rovno(pg_temp.u('c2')::text, (select pokladna_id::text from prvni), '4 nasměrováno');
select pg_temp.prirad('c2', 'h');
select pg_temp.rovno((select id::text || pokladna_id from prvni), (select id::text || pokladna_id from public.pokladna_zaplatit(pg_temp.u('c1'), 'zakazka', 300, 'card', pg_temp.u('d1'), p_klic => pg_temp.u('71'))), '4 stejný řádek');
select pg_temp.rovno('1', (select count(*)::text from public.pokladna_pohyby where klic = pg_temp.u('71')), '4 jeden zápis');
select pg_temp.prirad('c2', 'f1');

-- 5. Dýško jde za platbou, i s firmou; opakování stejným klíčem ho nezdvojí.
create temp table dysko on commit drop as select * from public.pokladna_zapis(p_pokladna_id => pg_temp.u('c1'), p_druh => 'prijem', p_castka => 20, p_kategorie => 'Dýško', p_klic => pg_temp.u('72'), p_k_platbe => (select id from prvni));
select pg_temp.rovno(pg_temp.u('c2')::text || pg_temp.u('f1'), (select pokladna_id::text || firma_id from dysko), '5 dýško v pokladně platby');
select pg_temp.rovno((select id::text from dysko), (public.pokladna_zapis(p_pokladna_id => pg_temp.u('c1'), p_druh => 'prijem', p_castka => 20, p_klic => pg_temp.u('72'), p_k_platbe => (select id from prvni))).id::text, '5 opakování');
-- Platba hlavní firmy v pokladně Bety: dýško zůstane hlavní firmě.
create temp table hlavni_u_bety on commit drop as select * from public.pokladna_pohyby where ticket_id = pg_temp.u('d0') and pokladna_id = pg_temp.u('c7');
select pg_temp.rovno(pg_temp.u('c7')::text || '|', (select pokladna_id::text || '|' || coalesce(firma_id::text, '') from public.pokladna_zapis(p_pokladna_id => pg_temp.u('c1'), p_druh => 'prijem', p_castka => 20, p_k_platbe => (select id from hlavni_u_bety))), '5 firma dýška podle platby');

-- 6. Ruční pohyby: příjem do firemní pokladny patří firmě, ostatní beze změny.
select pg_temp.rovno(pg_temp.u('f1')::text, (public.pokladna_zapis(pg_temp.u('c2'), 'prijem', 50)).firma_id::text, '6 příjem firmy');
select pg_temp.rovno(pg_temp.u('f2')::text, (public.pokladna_zapis(p_pokladna_id => pg_temp.u('c2'), p_druh => 'prijem', p_castka => 50, p_firma_id => pg_temp.u('f2'))).firma_id::text, '6 zadaná firma platí');
select pg_temp.rovno(null, (public.pokladna_zapis(pg_temp.u('c1'), 'prijem', 50)).firma_id::text, '6 příjem hlavní firmy');
select pg_temp.rovno(pg_temp.u('c2')::text || '|' || d, (select pokladna_id::text || '|' || druh || coalesce(firma_id::text, '') from public.pokladna_zapis(pg_temp.u('c2'), d, 5)), '6 ' || d)
  from unnest(array['vydej', 'vklad', 'vyber', 'odvod']) d;
select pg_temp.rovno('42501', pg_temp.kod($$select public.pokladna_zapis(p_pokladna_id => pg_temp.u('c2'), p_druh => 'prijem', p_castka => 50, p_firma_id => pg_temp.u('f9'))$$), '6 cizí firma');

-- 7. Faktura: rozhoduje její dodavatel; stornovaná se nepřipojí a rozhoduje zakázka.
-- Storno a vratka zůstávají v pokladně platby.
select pg_temp.kdo('');
insert into public.invoices (id, service_id, number, status, customer_name, supplier_name, subtotal, vat_amount, total, ticket_id, firma_id)
values (pg_temp.u('91'), pg_temp.u('a'), 'PF-F1', 'issued', 'Zákazník', 'Servis', 100, 0, 100, null, pg_temp.u('f1')),
       (pg_temp.u('92'), pg_temp.u('a'), 'PF-F2', 'issued', 'Zákazník', 'Servis', 100, 0, 100, pg_temp.u('d0'), pg_temp.u('f1')),
       (pg_temp.u('93'), pg_temp.u('a'), 'PF-F3', 'cancelled', 'Zákazník', 'Servis', 100, 0, 100, pg_temp.u('d0'), pg_temp.u('f1'));
select pg_temp.kdo('e1');
select pg_temp.rovno('Druhá', pg_temp.kam('c1', null, '91'), '7 faktura bez zakázky');
select pg_temp.rovno('paid', (select status from public.invoices where id = pg_temp.u('91')), '7 faktura zaplacená');
select pg_temp.rovno('Druhá', (select payload ->> 'pokladna' from public.invoice_events where invoice_id = pg_temp.u('91') and payload ->> 'to' = 'paid'), '7 událost jmenuje skutečnou pokladnu');
select pg_temp.rovno('Pult', pg_temp.kam('c2', 'd0', '93'), '7 stornovaná faktura');
select pg_temp.rovno('Druhá', pg_temp.kam('c1', 'd0', '92'), '7 faktura má přednost před zakázkou');
select pg_temp.rovno(pg_temp.u('c2')::text, (public.pokladna_vratit((select id from prvni), 10)).pokladna_id::text, '7 vratka');
select public.pokladna_storno((select id from dysko)) \g /dev/null
select pg_temp.rovno(pg_temp.u('c2')::text, (select pokladna_id::text from public.pokladna_pohyby where storno_id = (select id from dysko)), '7 storno');

-- 8. Práva: člen jen Severu zapíše i do firemní pokladny bez pobočky, na Jih ne. Cizí servis nic.
select pg_temp.kdo('e2');
select pg_temp.rovno('Druhá', pg_temp.kam('c1', 'd1'), '8 člen pobočky, pokladna pobočky');
select pg_temp.rovno('Gama bez pobočky', pg_temp.kam('c1', 'd2'), '8 člen pobočky, pokladna bez pobočky');
select pg_temp.rovno('42501', pg_temp.kod($$select public.pokladna_zaplatit(pg_temp.u('c6'), 'zakazka', 100, 'cash', pg_temp.u('d2'))$$), '8 pokladna cizí pobočky');
select pg_temp.rovno('42501', pg_temp.kod($$select public.pokladna_uloz(pg_temp.u('c1'), pg_temp.u('a'), 'Pult', pg_temp.u('b1'), 0, null, false, 'vsechny', null)$$), '8 člen přiřazení nemění');
-- Dýško k platbě v pokladně, kam člen nesmí, neprojde oklikou.
select pg_temp.rovno('42501', pg_temp.kod($$select public.pokladna_zapis(p_pokladna_id => pg_temp.u('c1'), p_druh => 'prijem', p_castka => 20, p_k_platbe => (select id from hlavni_u_bety))$$), '8 dýško na cizí pobočku');
select pg_temp.kdo('e3');
select pg_temp.rovno('42501', pg_temp.kod($$select public.pokladna_zaplatit(pg_temp.u('c1'), 'zakazka', 100, 'cash', pg_temp.u('d1'))$$), '8 cizí servis neplatí');
select pg_temp.rovno('42501', pg_temp.kod($$select public.platba_firma(pg_temp.u('c1'), pg_temp.u('d1'))$$), '8 cizí servis nečte');
select pg_temp.rovno('P0002', pg_temp.kod($$select public.pokladna_zaplatit(pg_temp.u('c9'), 'zakazka', 100, 'cash', pg_temp.u('d1'))$$), '8 cizí zakázka');
select pg_temp.rovno('42501', pg_temp.kod($$select public.pokladna_uloz(pg_temp.u('c1'), pg_temp.u('a'), 'Pult', null, 0, null, false, 'vsechny', null)$$), '8 cizí servis neukládá');
select pg_temp.rovno('false,false,false,false', concat_ws(',',
  has_function_privilege('authenticated', 'public.pokladna_smeruj(uuid, uuid, uuid)', 'execute')::text,
  has_function_privilege('anon', 'public.pokladna_uloz(uuid, uuid, text, uuid, numeric, integer, boolean, text, uuid)', 'execute')::text,
  has_function_privilege('anon', 'public.pokladna_zaplatit(uuid, text, numeric, text, uuid, uuid, numeric, text, uuid, boolean, numeric, timestamptz)', 'execute')::text,
  has_function_privilege('anon', 'public.platba_firma(uuid, uuid, uuid)', 'execute')::text), '8 oprávnění funkcí');
-- Skutečná role klienta: nový podpis je dostupný přes authenticated, tabulka se přímo nemění.
select pg_temp.kdo('e1');
select pg_temp.rovno('true,false', concat_ws(',',
  has_function_privilege('authenticated', 'public.pokladna_uloz(uuid, uuid, text, uuid, numeric, integer, boolean, text, uuid)', 'execute')::text,
  has_table_privilege('authenticated', 'public.pokladny', 'update')::text), '8 klient ukládá jen funkcí');

-- 9. platba_firma: dosavadní klíče, nové klíče, bez dokladu a servis s jednou firmou.
select pg_temp.rovno('Firma Beta|B|false|Druhá|true', (select concat_ws('|', x ->> 'nazev', x ->> 'kod', x ->> 'eet', x ->> 'pokladna_nazev', x ->> 'pokladna_sedi') from public.platba_firma(pg_temp.u('c1'), pg_temp.u('d1')) x), '9 platba');
select pg_temp.rovno('Firma Beta|Druhá|true', (select concat_ws('|', x ->> 'nazev', x ->> 'pokladna_nazev', x ->> 'pokladna_sedi') from public.platba_firma(pg_temp.u('c2')) x), '9 ruční příjem do pokladny firmy');
select pg_temp.rovno('Pult|true', (select concat_ws('|', x ->> 'pokladna_nazev', x ->> 'pokladna_sedi') from public.platba_firma(pg_temp.u('c1')) x), '9 ruční příjem do hlavní');
select pg_temp.kdo('e3');
update public.firmy set archivovana = true where id = pg_temp.u('f9');
select pg_temp.rovno(null, public.platba_firma(pg_temp.u('c9'), pg_temp.u('d9'))::text, '9 jediná firma = null');

-- 10. EET: tržba jde pod poplatníka dokladu a nese pokladnu, kde peníze leží.
select pg_temp.kdo('');
set local session_replication_role = replica;
insert into public.eet_nastaveni (id, service_id, firma_id, rezim, prostredi, eic, aktivni_od) values
  (pg_temp.u('81'), pg_temp.u('a'), null, 'jobi', 'playground', 'CZ11111111', now() - interval '1 day'),
  (pg_temp.u('82'), pg_temp.u('a'), pg_temp.u('f1'), 'jobi', 'playground', 'CZ22222222', now() - interval '1 day');
set local session_replication_role = origin;
select pg_temp.kdo('e1');
create or replace function pg_temp.trzba(p_pohyb uuid) returns text language sql as $$
  select t.eic || '|' || p.nazev from public.eet_trzby t join public.pokladny p on p.id = t.pokladna_id where t.pohyb_id = p_pohyb $$;
create temp table eet_platba on commit drop as select * from public.pokladna_zaplatit(pg_temp.u('c1'), 'zakazka', 100, 'cash', pg_temp.u('d1'));
select pg_temp.rovno('CZ22222222|Druhá', pg_temp.trzba((select id from eet_platba)), '10 platba Bety z pokladny hlavní firmy');
create temp table eet_hlavni on commit drop as select * from public.pokladna_zaplatit(pg_temp.u('c2'), 'zakazka', 100, 'cash', pg_temp.u('d0'));
select pg_temp.rovno('CZ11111111|Pult', pg_temp.trzba((select id from eet_hlavni)), '10 platba hlavní firmy z pokladny Bety');
create temp table eet_dysko on commit drop as select * from public.pokladna_zapis(p_pokladna_id => pg_temp.u('c1'), p_druh => 'prijem', p_castka => 20, p_kategorie => 'Dýško', p_eet_evidovat => true, p_k_platbe => (select id from eet_platba));
select pg_temp.rovno('CZ22222222|Druhá', pg_temp.trzba((select id from eet_dysko)), '10 dýško');
create temp table eet_prijem on commit drop as select * from public.pokladna_zapis(p_pokladna_id => pg_temp.u('c2'), p_druh => 'prijem', p_castka => 50, p_eet_evidovat => true);
select pg_temp.rovno('CZ22222222|Druhá', pg_temp.trzba((select id from eet_prijem)), '10 ruční příjem do pokladny Bety');

-- 11. Firmu s pokladnou smazat nejde, celý servis ano.
select pg_temp.kdo('');
insert into public.firmy (id, service_id, nazev, kod) values (pg_temp.u('f3'), pg_temp.u('b'), 'Firma Delta', 'D');
select pg_temp.prirad('c9', 'f3');
select pg_temp.rovno('23503', pg_temp.kod($$delete from public.firmy where id = pg_temp.u('f3')$$), '11 firma s pokladnou');
select public.delete_service_for_root(pg_temp.u('b')) \g /dev/null
select pg_temp.rovno('0', (select count(*)::text from public.pokladny where id = pg_temp.u('c9')), '11 servis smazaný i s pokladnou');
rollback;
