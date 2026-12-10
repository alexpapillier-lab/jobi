-- Automatické přiřazení firmy podle pravidel (migrace 20270115100000_firmy_pravidla.sql).
--
-- Hlídá:
--   * RLS: pravidla a nastavení čte člen servisu, mění jen majitel/správce,
--     cizí servis nevidí nic; pravidlo nepřijme cizí firmu, pobočku ani zákazníka,
--   * kategorie zařízení, druh předání a B2B dávají totéž co TypeScript
--     (společné případy supabase/tests/firmy_pravidla_pripady.json),
--   * výběr firmy podle cílového vzorového nastavení (pořadí, první shoda),
--   * ruční výběr se nepřepíše, „zpět na pravidla“ přepočítá,
--   * zakázka před platností pravidel se nemění, doklad (podpis, souhlas,
--     faktura) firmu zamkne, servis bez pravidel nepozná změnu,
--   * objednávka z webu dostane firmu hned a převod ji přenese na zakázku,
--   * odhad za 12 měsíců jen pro majitele/správce.
--
-- Spouští se z kořene repozitáře (čte JSON s případy):
--   SQL_TESTY=1 bash scripts/test-migrace-na-cisto.sh
-- Vše v jedné transakci s ROLLBACK.

\set ON_ERROR_STOP 1
\set QUIET 1
\o /dev/null
\set pripady `cat supabase/tests/firmy_pravidla_pripady.json`
set client_min_messages = warning;

-- Pomocné funkce až uvnitř transakce: jinak by zůstaly v databázi
-- a další testy (jiné parametry testy.jako) by na nich spadly.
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
create or replace function testy.ma_selhat(p_sql text, p_popis text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then raise notice 'ok  % (%)', p_popis, sqlerrm; return; end;
  raise exception 'FAIL %: mělo selhat, prošlo.', p_popis;
end $$;
create or replace function testy.pocet(p_sql text) returns bigint language plpgsql as $$
declare n bigint; begin execute p_sql into n; return n; end $$;
create or replace function testy.jako(p_uzivatel uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', p_uzivatel, 'role', 'authenticated')::text, true); end $$;
grant execute on all functions in schema testy to authenticated, anon;

set client_min_messages = warning;
select set_config('testy.pripady', :'pripady', true) \g /dev/null

-- ── Společné případy (shoda s TypeScriptem) ──
do $$
declare
  c jsonb;
  ocek text;
  je text;
begin
  for c in select * from jsonb_array_elements((current_setting('testy.pripady')::jsonb) -> 'kategorie') loop
    je := public.zarizeni_kategorie(c ->> 'brand', c ->> 'model', c ->> 'label', c ->> 'type', c ->> 'title');
    if je is distinct from c ->> 'ocekavano' then
      raise exception 'FAIL kategorie %: čekal jsem %, je %', c, c ->> 'ocekavano', je;
    end if;
  end loop;
  for c in select * from jsonb_array_elements((current_setting('testy.pripady')::jsonb) -> 'predani') loop
    je := public.druh_predani(c ->> 'text');
    if je is distinct from c ->> 'ocekavano' then
      raise exception 'FAIL předání %: čekal jsem %, je %', c, c ->> 'ocekavano', je;
    end if;
  end loop;
  for c in select * from jsonb_array_elements((current_setting('testy.pripady')::jsonb) -> 'b2b') loop
    ocek := c ->> 'ocekavano';
    je := public.zakaznik_je_b2b((c ->> 'priznak')::boolean, c ->> 'jmeno', c ->> 'firma')::text;
    if je is distinct from ocek then
      raise exception 'FAIL B2B %: čekal jsem %, je %', c, ocek, je;
    end if;
  end loop;
  for c in select * from jsonb_array_elements((current_setting('testy.pripady')::jsonb) -> 'neurcene') loop
    ocek := c ->> 'ocekavano';
    je := public.zarizeni_neurcene(c ->> 'brand', c ->> 'model', c ->> 'label', c ->> 'type', c ->> 'title')::text;
    if je is distinct from ocek then
      raise exception 'FAIL neurčené %: čekal jsem %, je %', c, ocek, je;
    end if;
  end loop;
  raise notice 'ok  společné případy kategorií, předání, B2B a neurčeného zařízení';
end $$;

-- ── Data ──
insert into auth.users (id, email) values
  ('f9000000-0000-0000-0000-0000000000a1', 'pravidla-vlastnik@example.com'),
  ('f9000000-0000-0000-0000-0000000000a2', 'pravidla-spravce@example.com'),
  ('f9000000-0000-0000-0000-0000000000a3', 'pravidla-clen@example.com'),
  ('f9000000-0000-0000-0000-0000000000b1', 'pravidla-cizi@example.com')
on conflict do nothing;
-- Trigger na services přidá skrytého root ownera – v čisté DB musí existovat.
insert into auth.users (id, email) select public.root_owner_id(), 'root-pravidla@example.com'
 where public.root_owner_id() is not null on conflict do nothing;
insert into public.services (id, name) values
  ('f9000000-0000-0000-0000-00000000000a', 'Pravidla A'),
  ('f9000000-0000-0000-0000-00000000000b', 'Pravidla B (bez pravidel)');
insert into public.service_memberships (service_id, user_id, role) values
  ('f9000000-0000-0000-0000-00000000000a', 'f9000000-0000-0000-0000-0000000000a1', 'owner'),
  ('f9000000-0000-0000-0000-00000000000a', 'f9000000-0000-0000-0000-0000000000a2', 'admin'),
  ('f9000000-0000-0000-0000-00000000000a', 'f9000000-0000-0000-0000-0000000000a3', 'member'),
  ('f9000000-0000-0000-0000-00000000000b', 'f9000000-0000-0000-0000-0000000000b1', 'owner');
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
  ('f9000000-0000-0000-0000-00000000000a', 'access', null, null, 'rucne'),
  ('f9000000-0000-0000-0000-00000000000a', 'branches', null, null, 'rucne'),
  ('f9000000-0000-0000-0000-00000000000b', 'access', null, null, 'rucne');
-- Pobočky bez triggerů (kvóta modulu Pobočky tady není předmětem testu).
set local session_replication_role = replica;
insert into public.branches (id, service_id, name) values
  ('f9000000-0000-0000-0000-0000000000c1', 'f9000000-0000-0000-0000-00000000000a', 'Praha'),
  ('f9000000-0000-0000-0000-0000000000c2', 'f9000000-0000-0000-0000-00000000000a', 'Brno'),
  ('f9000000-0000-0000-0000-0000000000c9', 'f9000000-0000-0000-0000-00000000000b', 'Cizí pobočka');
set local session_replication_role = origin;
insert into public.customers (id, service_id, name, phone_norm, b2b) values
  ('f9000000-0000-0000-0000-0000000000d1', 'f9000000-0000-0000-0000-00000000000a', 'Velkoodběr (B2B)', '+420600000001', false),
  ('f9000000-0000-0000-0000-0000000000d2', 'f9000000-0000-0000-0000-00000000000a', 'Firma s příznakem', '+420600000002', true),
  ('f9000000-0000-0000-0000-0000000000d3', 'f9000000-0000-0000-0000-00000000000a', 'Jan Novák', '+420600000003', false),
  ('f9000000-0000-0000-0000-0000000000d9', 'f9000000-0000-0000-0000-00000000000b', 'Cizí zákazník', null, false);
insert into public.firmy (id, service_id, nazev, kod, ico, platna_od) values
  -- Hlavní firma (Údaje firmy, firma_id null) je cílem Brna, velkoodběratele a 230 V.
  ('f9000000-0000-0000-0000-0000000000f1', 'f9000000-0000-0000-0000-00000000000a', 'Firma baterie', 'B', '11111111', '2027-01-01'),
  ('f9000000-0000-0000-0000-0000000000f2', 'f9000000-0000-0000-0000-00000000000a', 'Firma Apple', 'AA', '22222222', null),
  -- s.r.o. ve založení: bez IČO, vystavuje od 1. 1. 2027.
  ('f9000000-0000-0000-0000-0000000000f3', 'f9000000-0000-0000-0000-00000000000a', 'Nová s.r.o.', 'S', null, '2027-01-01'),
  ('f9000000-0000-0000-0000-0000000000f9', 'f9000000-0000-0000-0000-00000000000b', 'Cizí firma', 'C', null, null);
insert into public.service_statuses (service_id, key, label, is_final, order_index) values
  ('f9000000-0000-0000-0000-00000000000a', 'received', 'Přijato', false, 0),
  ('f9000000-0000-0000-0000-00000000000a', 'done', 'Vydáno', true, 1),
  ('f9000000-0000-0000-0000-00000000000b', 'received', 'Přijato', false, 0);

-- ── RLS ──
set local role authenticated;
select testy.jako('f9000000-0000-0000-0000-0000000000a3');
select testy.ma_selhat($$insert into public.firmy_pravidla (service_id, firma_id) values ('f9000000-0000-0000-0000-00000000000a', 'f9000000-0000-0000-0000-0000000000f1')$$,
  '1 člen nezaloží pravidlo');
select testy.ma_selhat($$insert into public.firmy_prirazeni (service_id, platne_od) values ('f9000000-0000-0000-0000-00000000000a', '2027-01-01')$$,
  '1 člen nezapne pravidla');
select testy.ma_selhat($$select public.firmy_vyber('f9000000-0000-0000-0000-00000000000a', current_date, null, null, false, 'ostatni', 'osobne')$$,
  '1 klient nevolá výběr firmy přímo');

select testy.jako('f9000000-0000-0000-0000-0000000000a2');
insert into public.firmy_prirazeni (service_id, platne_od) values ('f9000000-0000-0000-0000-00000000000a', '2027-01-01');
insert into public.firmy_pravidla (id, service_id, poradi, nazev, pobocky, zakaznici, jen_b2b, zarizeni, predani, firma_id) values
  ('f9000000-0000-0000-0000-000000000e01', 'f9000000-0000-0000-0000-00000000000a', 1, 'Brno beze změny', array['f9000000-0000-0000-0000-0000000000c2'::uuid], '{}', false, '{}', '{}', null),
  ('f9000000-0000-0000-0000-000000000e02', 'f9000000-0000-0000-0000-00000000000a', 2, 'Velkoodběr', '{}', array['f9000000-0000-0000-0000-0000000000d1'::uuid], false, '{}', '{}', null),
  ('f9000000-0000-0000-0000-000000000e03', 'f9000000-0000-0000-0000-00000000000a', 3, 'Apple', '{}', '{}', false, array['apple'], '{}', 'f9000000-0000-0000-0000-0000000000f2'),
  ('f9000000-0000-0000-0000-000000000e04', 'f9000000-0000-0000-0000-00000000000a', 4, 'B2B', '{}', '{}', true, '{}', '{}', 'f9000000-0000-0000-0000-0000000000f2'),
  ('f9000000-0000-0000-0000-000000000e05', 'f9000000-0000-0000-0000-00000000000a', 5, '230 V', '{}', '{}', false, array['dyson_230v'], '{}', null),
  ('f9000000-0000-0000-0000-000000000e06', 'f9000000-0000-0000-0000-00000000000a', 6, 'Pošta', '{}', '{}', false, '{}', array['posta'], 'f9000000-0000-0000-0000-0000000000f3'),
  ('f9000000-0000-0000-0000-000000000e07', 'f9000000-0000-0000-0000-00000000000a', 7, 'Baterie osobně', '{}', '{}', false, array['dyson_baterie'], array['osobne'], 'f9000000-0000-0000-0000-0000000000f1');
select testy.rovno(7::bigint, testy.pocet('select count(*) from public.firmy_pravidla'), '2 správce založí pravidla');
select testy.ma_selhat($$insert into public.firmy_pravidla (service_id, firma_id) values ('f9000000-0000-0000-0000-00000000000a', 'f9000000-0000-0000-0000-0000000000f9')$$,
  '2 pravidlo nepřijme firmu cizího servisu');
select testy.ma_selhat($$insert into public.firmy_pravidla (service_id, pobocky) values ('f9000000-0000-0000-0000-00000000000a', array['f9000000-0000-0000-0000-0000000000c9'::uuid])$$,
  '2 pravidlo nepřijme cizí pobočku');
select testy.ma_selhat($$insert into public.firmy_pravidla (service_id, zakaznici) values ('f9000000-0000-0000-0000-00000000000a', array['f9000000-0000-0000-0000-0000000000d9'::uuid])$$,
  '2 pravidlo nepřijme cizího zákazníka');
select testy.ma_selhat($$insert into public.firmy_pravidla (service_id, zarizeni) values ('f9000000-0000-0000-0000-00000000000a', array['tostovac'])$$,
  '2 pravidlo nepřijme neznámý druh zařízení');
select testy.ma_selhat($$update public.firmy_prirazeni set vychozi_firma_id = 'f9000000-0000-0000-0000-0000000000f9'$$,
  '2 výchozí firma nesmí být z cizího servisu');

select testy.jako('f9000000-0000-0000-0000-0000000000a3');
select testy.rovno(7::bigint, testy.pocet('select count(*) from public.firmy_pravidla'), '3 člen pravidla čte');
select testy.rovno(1::bigint, testy.pocet('select count(*) from public.firmy_prirazeni'), '3 člen čte nastavení');
update public.firmy_pravidla set firma_id = null;
delete from public.firmy_pravidla;
update public.firmy_prirazeni set zapnuto = false;
select testy.rovno(7::bigint, testy.pocet('select count(*) from public.firmy_pravidla'), '3 člen pravidla nesmaže');
select testy.rovno(4::bigint, testy.pocet('select count(*) from public.firmy_pravidla where firma_id is not null'), '3 člen pravidla nezmění');
select testy.rovno(true, (select zapnuto from public.firmy_prirazeni), '3 člen nastavení nevypne');
select testy.ma_selhat($$select * from public.firmy_pravidla_odhad('f9000000-0000-0000-0000-00000000000a')$$, '3 člen nevidí odhad');
select testy.ma_selhat($$select * from public.firmy_vychozi_prehled('f9000000-0000-0000-0000-00000000000a')$$, '3 člen nevidí přehled výchozí firmy');

select testy.jako('f9000000-0000-0000-0000-0000000000b1');
select testy.rovno(0::bigint, testy.pocet('select count(*) from public.firmy_pravidla'), '4 cizí servis pravidla nevidí');
select testy.rovno(0::bigint, testy.pocet('select count(*) from public.firmy_prirazeni'), '4 cizí servis nastavení nevidí');
update public.firmy_pravidla set firma_id = null;
select testy.ma_selhat($$select * from public.firmy_pravidla_odhad('f9000000-0000-0000-0000-00000000000a')$$, '4 cizí nevidí odhad');

set local role anon;
select testy.ma_selhat($$select count(*) from public.firmy_pravidla$$, '5 anonym pravidla nečte');
reset role;
select set_config('request.jwt.claims', '', true) \g /dev/null
select testy.rovno(3::bigint, testy.pocet($$select count(*) from public.firmy_pravidla where firma_id is null$$), '5 cizí ani člen nic nezměnili (jen Brno, velkoodběr a 230 V míří na hlavní firmu)');

-- ── Výběr firmy při vzniku zakázky (1. 1. 2027 a později) ──
insert into public.tickets (id, service_id, branch_id, customer_id, customer_name, code, title, device_label, handoff_method, status, created_at) values
  ('f9000000-0000-0000-0000-000000000101', 'f9000000-0000-0000-0000-00000000000a', 'f9000000-0000-0000-0000-0000000000c1', 'f9000000-0000-0000-0000-0000000000d3', 'Jan Novák', 'T1', 'iPhone 13', 'iPhone 13', 'Pomocí poštovní zásilky', 'received', '2027-01-05 10:00+01'),
  ('f9000000-0000-0000-0000-000000000102', 'f9000000-0000-0000-0000-00000000000a', 'f9000000-0000-0000-0000-0000000000c1', null, 'Petr', 'T2', 'Dyson Airwrap', 'Dyson Airwrap', 'Poštou – DPD – svoz kurýrem', 'received', '2027-01-05 10:00+01'),
  ('f9000000-0000-0000-0000-000000000103', 'f9000000-0000-0000-0000-00000000000a', 'f9000000-0000-0000-0000-0000000000c1', null, 'Petr', 'T3', 'Dyson V15', 'Dyson V15', 'Poštou', 'received', '2027-01-05 10:00+01'),
  ('f9000000-0000-0000-0000-000000000104', 'f9000000-0000-0000-0000-00000000000a', 'f9000000-0000-0000-0000-0000000000c1', null, 'Petr', 'T4', 'Dyson V15', 'Dyson V15', 'Osobní předání na pobočce', 'received', '2027-01-05 10:00+01'),
  ('f9000000-0000-0000-0000-000000000105', 'f9000000-0000-0000-0000-00000000000a', 'f9000000-0000-0000-0000-0000000000c2', null, 'Petr', 'T5', 'iPhone 13', 'iPhone 13', 'Poštou', 'received', '2027-01-05 10:00+01'),
  ('f9000000-0000-0000-0000-000000000106', 'f9000000-0000-0000-0000-00000000000a', 'f9000000-0000-0000-0000-0000000000c1', 'f9000000-0000-0000-0000-0000000000d1', 'Velkoodběr (B2B)', 'T6', 'iPhone 13', 'iPhone 13', 'Osobně', 'received', '2027-01-05 10:00+01'),
  ('f9000000-0000-0000-0000-000000000107', 'f9000000-0000-0000-0000-00000000000a', 'f9000000-0000-0000-0000-0000000000c1', 'f9000000-0000-0000-0000-0000000000d2', 'Firma s příznakem', 'T7', 'Dyson V15', 'Dyson V15', 'Poštou', 'received', '2027-01-05 10:00+01'),
  ('f9000000-0000-0000-0000-000000000108', 'f9000000-0000-0000-0000-00000000000a', 'f9000000-0000-0000-0000-0000000000c1', null, 'Petr', 'T8', 'Dyson Dyson Supersonic', '', 'Osobně', 'received', '2027-01-05 10:00+01'),
  ('f9000000-0000-0000-0000-000000000112', 'f9000000-0000-0000-0000-00000000000a', 'f9000000-0000-0000-0000-0000000000c1', null, 'Petr', 'T12', 'Oprava', 'Ostatní', 'Osobně', 'received', '2027-01-05 10:00+01'),
  -- Před platností pravidel (31. 12. 2026).
  ('f9000000-0000-0000-0000-000000000109', 'f9000000-0000-0000-0000-00000000000a', 'f9000000-0000-0000-0000-0000000000c1', null, 'Petr', 'T9', 'iPhone 13', 'iPhone 13', 'Poštou', 'received', '2026-12-31 23:30+01'),
  -- Servis bez pravidel.
  ('f9000000-0000-0000-0000-000000000201', 'f9000000-0000-0000-0000-00000000000b', null, null, 'Petr', 'B1', 'iPhone 13', 'iPhone 13', 'Poštou', 'received', '2027-01-05 10:00+01');

create temporary table ocekavani (id uuid, firma uuid, pravidlo uuid, popis text) on commit drop;
insert into ocekavani values
  ('f9000000-0000-0000-0000-000000000101', 'f9000000-0000-0000-0000-0000000000f2', 'f9000000-0000-0000-0000-000000000e03', '6 iPhone poštou → Firma Apple'),
  ('f9000000-0000-0000-0000-000000000102', null, 'f9000000-0000-0000-0000-000000000e05', '6 Airwrap poštou (DPD svoz kurýrem) → hlavní firma (230 V)'),
  ('f9000000-0000-0000-0000-000000000103', 'f9000000-0000-0000-0000-0000000000f3', 'f9000000-0000-0000-0000-000000000e06', '6 V15 poštou → s.r.o. (i bez IČO)'),
  ('f9000000-0000-0000-0000-000000000104', 'f9000000-0000-0000-0000-0000000000f1', 'f9000000-0000-0000-0000-000000000e07', '6 V15 osobně → Firma baterie'),
  ('f9000000-0000-0000-0000-000000000112', null, null, '6 „Ostatní“ bez značky → výchozí = hlavní firma'),
  ('f9000000-0000-0000-0000-000000000105', null, 'f9000000-0000-0000-0000-000000000e01', '6 Brno cokoli → hlavní firma'),
  ('f9000000-0000-0000-0000-000000000106', null, 'f9000000-0000-0000-0000-000000000e02', '6 Velkoodběr (i s iPhonem) → hlavní firma'),
  ('f9000000-0000-0000-0000-000000000107', 'f9000000-0000-0000-0000-0000000000f2', 'f9000000-0000-0000-0000-000000000e04', '6 zákazník s příznakem B2B → Firma Apple'),
  ('f9000000-0000-0000-0000-000000000108', null, 'f9000000-0000-0000-0000-000000000e05', '6 zařízení jen v názvu (Dyson Dyson Supersonic) → hlavní firma (230 V)'),
  ('f9000000-0000-0000-0000-000000000109', null, null, '6 zakázka před platností pravidel → beze změny'),
  ('f9000000-0000-0000-0000-000000000201', null, null, '6 servis bez pravidel → beze změny');
do $$
declare o record; t record;
begin
  for o in select * from ocekavani loop
    select firma_id, firma_pravidlo_id, firma_rucne into t from public.tickets where id = o.id;
    perform testy.rovno(o.firma, t.firma_id, o.popis || ' (firma)');
    perform testy.rovno(o.pravidlo, t.firma_pravidlo_id, o.popis || ' (pravidlo)');
    perform testy.rovno(false, t.firma_rucne, o.popis || ' (ne ručně)');
  end loop;
end $$;

-- ── Změny údajů ──
update public.tickets set device_label = 'Dyson Airwrap' where id = 'f9000000-0000-0000-0000-000000000104';
select testy.rovno(null::uuid, (select firma_id from public.tickets where id = 'f9000000-0000-0000-0000-000000000104'),
  '7 změna zařízení bez dokladu firmu přepočítá (baterie → hlavní)');
select testy.rovno('f9000000-0000-0000-0000-000000000e05'::uuid, (select firma_pravidlo_id from public.tickets where id = 'f9000000-0000-0000-0000-000000000104'),
  '7 změna zařízení zapíše nové pravidlo');
update public.tickets set device_label = 'iPhone 14' where id = 'f9000000-0000-0000-0000-000000000109';
select testy.rovno(null::uuid, (select firma_id from public.tickets where id = 'f9000000-0000-0000-0000-000000000109'),
  '7 zakázka před platností se nemění ani při úpravě');
update public.tickets set notes = 'jen poznámka' where id = 'f9000000-0000-0000-0000-000000000201';
select testy.rovno(null::uuid, (select firma_id from public.tickets where id = 'f9000000-0000-0000-0000-000000000201'),
  '7 servis bez pravidel – úprava nic nezmění');

-- Ruční výběr (stejně jako nastavFirmuZakazky v aplikaci).
update public.tickets set firma_id = 'f9000000-0000-0000-0000-0000000000f1' where id = 'f9000000-0000-0000-0000-000000000101';
select testy.rovno(true, (select firma_rucne from public.tickets where id = 'f9000000-0000-0000-0000-000000000101'), '8 ruční změna firmy = ručně');
update public.tickets set handoff_method = 'Osobně', device_label = 'Dyson V15', branch_id = 'f9000000-0000-0000-0000-0000000000c2'
 where id = 'f9000000-0000-0000-0000-000000000101';
select testy.rovno('f9000000-0000-0000-0000-0000000000f1'::uuid, (select firma_id from public.tickets where id = 'f9000000-0000-0000-0000-000000000101'),
  '8 ruční výběr pravidla nepřepíšou');
update public.tickets set firma_rucne = false where id = 'f9000000-0000-0000-0000-000000000101';
select testy.rovno(null::uuid, (select firma_id from public.tickets where id = 'f9000000-0000-0000-0000-000000000101'),
  '8 zpět na pravidla přepočítá (teď Brno → hlavní)');
select testy.rovno('f9000000-0000-0000-0000-000000000e01'::uuid, (select firma_pravidlo_id from public.tickets where id = 'f9000000-0000-0000-0000-000000000101'),
  '8 zpět na pravidla zapíše pravidlo');
insert into public.tickets (id, service_id, branch_id, code, title, device_label, handoff_method, status, firma_id, created_at) values
  ('f9000000-0000-0000-0000-000000000110', 'f9000000-0000-0000-0000-00000000000a', 'f9000000-0000-0000-0000-0000000000c1', 'T10', 'iPhone 13', 'iPhone 13', 'Poštou', 'received', 'f9000000-0000-0000-0000-0000000000f3', '2027-01-05 10:00+01');
select testy.rovno(true, (select firma_rucne and firma_id = 'f9000000-0000-0000-0000-0000000000f3' from public.tickets where id = 'f9000000-0000-0000-0000-000000000110'),
  '8 firma vybraná při příjmu je ruční a zůstane');

-- Doklady firmu zamknou.
update public.tickets set intake_signed_at = now() where id = 'f9000000-0000-0000-0000-000000000103';
update public.tickets set handoff_method = 'Osobně' where id = 'f9000000-0000-0000-0000-000000000103';
select testy.rovno('f9000000-0000-0000-0000-0000000000f3'::uuid, (select firma_id from public.tickets where id = 'f9000000-0000-0000-0000-000000000103'),
  '9 podepsané převzetí: firma se nemění');
insert into public.invoices (service_id, number, ticket_id) values ('f9000000-0000-0000-0000-00000000000a', 'FV-T1', 'f9000000-0000-0000-0000-000000000102');
update public.tickets set device_label = 'iPhone 13' where id = 'f9000000-0000-0000-0000-000000000102';
select testy.rovno('f9000000-0000-0000-0000-000000000e05'::uuid, (select firma_pravidlo_id from public.tickets where id = 'f9000000-0000-0000-0000-000000000102'),
  '9 faktura: firma se nemění (iPhone by šel na Firmu Apple)');

-- Vypnutá pravidla: nové zakázky beze změny.
update public.firmy_prirazeni set zapnuto = false;
insert into public.tickets (id, service_id, code, title, device_label, handoff_method, status, created_at) values
  ('f9000000-0000-0000-0000-000000000111', 'f9000000-0000-0000-0000-00000000000a', 'T11', 'iPhone 13', 'iPhone 13', 'Poštou', 'received', '2027-01-05 10:00+01');
select testy.rovno(null::uuid, (select firma_id from public.tickets where id = 'f9000000-0000-0000-0000-000000000111'), '10 vypnutá pravidla nic nepřiřadí');
update public.firmy_prirazeni set zapnuto = true;

-- ── Objednávka z webu ──
select testy.rovno('osobne', public.druh_predani_objednavky(''), '11 doprava prázdná = osobně');
select testy.rovno('osobne', public.druh_predani_objednavky('Osobně'), '11 doprava osobně');
select testy.rovno('posta', public.druh_predani_objednavky('DPD – svoz kurýrem'), '11 svoz kurýrem DPD je zásilka');
select testy.rovno('posta', public.druh_predani_objednavky('Zásilkovna'), '11 zásilkovna je pošta');
select testy.rovno('kuryr', public.druh_predani_objednavky('Prostřednictvím kurýra po Praze'), '11 kurýr po Praze');
insert into public.web_objednavky (id, service_id, branch_id, externi_cislo, zarizeni, doprava_tam, zakaznik_jmeno, zakaznik_telefon, souhlas, created_at) values
  ('f9000000-0000-0000-0000-000000000301', 'f9000000-0000-0000-0000-00000000000a', 'f9000000-0000-0000-0000-0000000000c1', 'SRV-1', 'Dyson V15', 'DPD', 'Petr', '777 000 111',
   '{"signed_at":"2027-01-05T10:00:00Z","method":"checkbox"}', '2027-01-05 10:00+01'),
  ('f9000000-0000-0000-0000-000000000302', 'f9000000-0000-0000-0000-00000000000a', 'f9000000-0000-0000-0000-0000000000c1', 'SRV-2', 'Dyson V15', 'DPD', 'Velkoodběr', '600 000 001',
   null, '2027-01-05 10:00+01'),
  ('f9000000-0000-0000-0000-000000000303', 'f9000000-0000-0000-0000-00000000000b', null, 'SRV-3', 'iPhone 13', 'DPD', 'Petr', null, null, '2027-01-05 10:00+01');
select testy.rovno('f9000000-0000-0000-0000-0000000000f3'::uuid, (select firma_id from public.web_objednavky where id = 'f9000000-0000-0000-0000-000000000301'),
  '11 objednávka V15 s dopravou → s.r.o.');
select testy.rovno(true, (select firma_urcena from public.web_objednavky where id = 'f9000000-0000-0000-0000-000000000301'), '11 objednávka má firmu určenou');
select testy.rovno(true, (select firma_urcena and firma_id is null and firma_pravidlo_id = 'f9000000-0000-0000-0000-000000000e02' from public.web_objednavky where id = 'f9000000-0000-0000-0000-000000000302'),
  '11 objednávka z telefonu velkoodběratele → hlavní firma');
select testy.rovno(false, (select firma_urcena from public.web_objednavky where id = 'f9000000-0000-0000-0000-000000000303'), '11 servis bez pravidel – objednávka bez firmy');
update public.web_objednavky set zakaznik_telefon = null, zakaznik_jmeno = 'Petr' where id = 'f9000000-0000-0000-0000-000000000302';
select testy.rovno('f9000000-0000-0000-0000-0000000000f3'::uuid, (select firma_id from public.web_objednavky where id = 'f9000000-0000-0000-0000-000000000302'),
  '11 změna objednávky přes API firmu přepočítá');

-- Převod: aplikace založí zakázku (osobně → výchozí), převod přenese firmu objednávky a souhlas.
insert into public.tickets (id, service_id, branch_id, code, title, device_label, handoff_method, status, created_at) values
  ('f9000000-0000-0000-0000-000000000120', 'f9000000-0000-0000-0000-00000000000a', 'f9000000-0000-0000-0000-0000000000c1', 'T20', 'Dyson V15', 'Dyson V15', 'Osobně', 'received', now());
set local role authenticated;
select testy.jako('f9000000-0000-0000-0000-0000000000a1');
select testy.rovno(true, public.web_objednavka_prevest('f9000000-0000-0000-0000-000000000301', 'f9000000-0000-0000-0000-000000000120'), '12 převod objednávky');
reset role;
select set_config('request.jwt.claims', '', true) \g /dev/null
select testy.rovno('f9000000-0000-0000-0000-0000000000f3'::uuid, (select firma_id from public.tickets where id = 'f9000000-0000-0000-0000-000000000120'),
  '12 zakázka převzala firmu objednávky');
select testy.rovno(false, (select firma_rucne from public.tickets where id = 'f9000000-0000-0000-0000-000000000120'), '12 firma z objednávky není ruční');
select testy.rovno(true, (select intake_consent is not null from public.tickets where id = 'f9000000-0000-0000-0000-000000000120'), '12 souhlas přenesen');
update public.web_objednavky set zarizeni = 'iPhone 13' where id = 'f9000000-0000-0000-0000-000000000301';
select testy.rovno('f9000000-0000-0000-0000-0000000000f3'::uuid, (select firma_id from public.web_objednavky where id = 'f9000000-0000-0000-0000-000000000301'),
  '12 převedená objednávka firmu nemění');
update public.tickets set handoff_method = 'Osobně', device_label = 'iPhone 13' where id = 'f9000000-0000-0000-0000-000000000120';
select testy.rovno('f9000000-0000-0000-0000-0000000000f3'::uuid, (select firma_id from public.tickets where id = 'f9000000-0000-0000-0000-000000000120'),
  '12 souhlas z webu firmu zamkne');

-- ── Odhad za 12 měsíců ──
update public.tickets set status = 'done', completed_at = now() - interval '1 day',
       performed_repairs = '[{"name":"Oprava","price":1000}]'::jsonb
 where service_id = 'f9000000-0000-0000-0000-00000000000a';
set local role authenticated;
select testy.jako('f9000000-0000-0000-0000-0000000000a1');
select testy.rovno(13::bigint, (select sum(zakazek)::bigint from public.firmy_pravidla_odhad('f9000000-0000-0000-0000-00000000000a')), '13 odhad počítá všechny vydané zakázky');
select testy.rovno(1::bigint, (select neurceno from public.firmy_pravidla_odhad('f9000000-0000-0000-0000-00000000000a') where pravidlo_id is null),
  '13 odhad: ve výchozí firmě 1 zakázka s neurčeným zařízením');
-- Skutečnost od „platí od“: výchozí firma bez ručního výběru (T11 vznikla s vypnutými pravidly, T12 „Ostatní“).
select testy.rovno('2/1', (select zakazek || '/' || neurceno from public.firmy_vychozi_prehled('f9000000-0000-0000-0000-00000000000a')),
  '13 přehled: 2 zakázky ve výchozí firmě, 1 s neurčeným zařízením');
select testy.rovno(true, (select castka > 0 from public.firmy_pravidla_odhad('f9000000-0000-0000-0000-00000000000a') where pravidlo_id = 'f9000000-0000-0000-0000-000000000e03'),
  '13 odhad má částku u pravidla Apple');
reset role;
select set_config('request.jwt.claims', '', true) \g /dev/null

rollback;
