-- Testy volby „Nepočítat zakázky bez opravy“ (migrace 20270114120000_provize_bez_opravy.sql).
-- Jen LOKÁLNÍ databáze, vše v transakci s ROLLBACK:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/provize_bez_opravy.sql
--
-- Hlídá:
--   * RLS: nastavení (i nové sloupce) vidí a mění jen majitel aplikace,
--   * výpočet: jen diagnostika / diagnostika + Zásilkovna → vyřazeno se
--     základem 0; oprava + diagnostika → počítá se celá; volba vypnutá →
--     beze změny; „PPL“ nesedí na „Apple“; složená položka je oprava,
--   * přepočet: vyúčtovaný řádek se nemění, nevyúčtovaný se přepočítá,
--   * odhad čekajících a statistiky počítají stejně.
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
grant usage on schema testy to authenticated, anon; grant execute on all functions in schema testy to authenticated, anon;

-- ── Položky: co je „ne-oprava“ ──
select testy.rovno(public.provize_polozka_bez_opravy('Diagnostika', array['Diagnostik']), true, 'diagnostika je ne-oprava');
select testy.rovno(public.provize_polozka_bez_opravy('ZÁSILKOVNA', array['Zásilkovn']), true, 'na velikosti písmen nezáleží');
select testy.rovno(public.provize_polozka_bez_opravy('Doprava - PPL', array['PPL']), true, 'PPL jako samostatné slovo');
select testy.rovno(public.provize_polozka_bez_opravy('Výměna displeje Apple', array['PPL']), false, '„PPL“ nesedí doprostřed „Apple“');
select testy.rovno(public.provize_polozka_bez_opravy('Diagnostika + výměna konektoru', array['Diagnostik']), false, 'složená položka je oprava');
select testy.rovno(public.provize_polozka_bez_opravy('Výměna displeje', array['Diagnostik', '']), false, 'oprava není ne-oprava, prázdné slovo nic nechytí');
select testy.rovno(public.provize_polozka_bez_opravy(null, array['Diagnostik']), false, 'položka bez názvu je oprava');
select testy.rovno(public.provize_zakazka_bez_opravy('[]'::jsonb, array['Diagnostik']), false, 'zakázka bez položek není „bez opravy“');
select testy.rovno(public.provize_zakazka_bez_opravy('[{"name":"Diagnostika","price":590},{"name":"Výměna baterie","price":900}]'::jsonb, array['Diagnostik']), false,
  'oprava + diagnostika není „bez opravy“');

-- ── Data: A = volba zapnutá, B = vypnutá, stejné zakázky ──
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'root@test.local'),
  ('b0a00000-0000-4000-8000-0000000000b1', 'vlastnik@test.local')
on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1')
on conflict (klic) do update set hodnota = excluded.hodnota;

insert into public.services (id, name) values
  ('b0a00000-0000-4000-8000-0000000000c1', 'Bez opravy A (zapnuto)'),
  ('b0a00000-0000-4000-8000-0000000000c2', 'Bez opravy B (vypnuto)');
insert into public.service_memberships (service_id, user_id, role, capabilities) values
  ('b0a00000-0000-4000-8000-0000000000c1', 'b0a00000-0000-4000-8000-0000000000b1', 'owner', '{}'::jsonb);
insert into public.provize_nastaveni (service_id, zapnuto, sazba, statusy, nepocitat_bez_opravy) values
  ('b0a00000-0000-4000-8000-0000000000c1', true, 0.05, array['Opraveno'], true),
  ('b0a00000-0000-4000-8000-0000000000c2', true, 0.05, array['Opraveno'], false);

select testy.rovno((select bez_opravy_slova from public.provize_nastaveni where service_id = 'b0a00000-0000-4000-8000-0000000000c2'),
  array['Diagnostik', 'Zásilkovn', 'Poštovn', 'Doprav', 'DPD', 'PPL']::text[], 'výchozí slova');
select testy.rovno((select nepocitat_bez_opravy from public.provize_nastaveni where service_id = 'b0a00000-0000-4000-8000-0000000000c2'),
  false, 'volba je ve výchozím stavu vypnutá');

insert into public.service_statuses (service_id, key, label, bg, fg, is_final, order_index)
select s, k, l, '#3b82f6', '#ffffff', f, i
from (values ('b0a00000-0000-4000-8000-0000000000c1'::uuid), ('b0a00000-0000-4000-8000-0000000000c2'::uuid)) v(s),
     (values ('opraveno', 'Opraveno', false, 1), ('prijato', 'Přijato', false, 0)) st(k, l, f, i);

create temporary table z (kod text, stav text, opravy jsonb) on commit drop;
insert into z values
  ('D1', 'opraveno', '[{"name":"Diagnostika","price":590}]'),
  ('D2', 'opraveno', '[{"name":"Diagnostika","price":590},{"name":"Zásilkovna","price":89}]'),
  ('D3', 'opraveno', '[{"name":"Výměna displeje","price":2000},{"name":"Diagnostika","price":590},{"name":"Zásilkovna","price":89}]'),
  ('D4', 'opraveno', '[{"name":"Výměna displeje Apple","price":1500}]'),
  ('D5', 'opraveno', '[{"name":"Diagnostika + výměna konektoru","price":900}]'),
  ('D6', 'opraveno', '[{"name":"Diagnostika","price":0}]'),
  ('D7', 'opraveno', '[]'),
  ('C1', 'prijato',  '[{"name":"Diagnostika","price":590},{"name":"Poštovné","price":120}]'),
  ('C2', 'prijato',  '[{"name":"Výměna baterie","price":1000},{"name":"Diagnostika","price":590}]');
insert into public.tickets (service_id, code, title, status, performed_repairs)
select s, x || z.kod, 'Telefon', z.stav, z.opravy
from z, (values ('b0a00000-0000-4000-8000-0000000000c1'::uuid, 'A'), ('b0a00000-0000-4000-8000-0000000000c2'::uuid, 'B')) v(s, x);

-- Přepočet už existujících řádků (A):
--   R1 vyúčtovaný, R2 nevyúčtovaný, R3 nevyúčtovaný s dočasným vyloučením,
--   R4 nevyúčtovaný řádek zakázky, ke které se mezitím přidala oprava.
insert into public.tickets (service_id, code, title, status, performed_repairs) values
  ('b0a00000-0000-4000-8000-0000000000c1', 'AR1', 'Telefon', 'opraveno', '[{"name":"Diagnostika","price":590}]'),
  ('b0a00000-0000-4000-8000-0000000000c1', 'AR2', 'Telefon', 'opraveno', '[{"name":"Diagnostika","price":590},{"name":"Zásilkovna","price":89}]'),
  ('b0a00000-0000-4000-8000-0000000000c1', 'AR3', 'Telefon', 'opraveno', '[{"name":"Diagnostika","price":590}]'),
  ('b0a00000-0000-4000-8000-0000000000c1', 'AR4', 'Telefon', 'opraveno', '[{"name":"Diagnostika","price":590},{"name":"Výměna konektoru","price":800}]');
insert into public.provize_vyuctovani (id, service_id, oznaceni, pocet, soucet_zaklad, soucet_provize)
overriding system value values (988001, 'b0a00000-0000-4000-8000-0000000000c1', '11/2026', 1, 590, 29.50);
insert into public.provize_polozky (service_id, ticket_id, zakazka_kod, poradi, zaklad, zaklad_plny, sazba, provize, status, vyuctovani_id, vyrazeno, poznamka)
select 'b0a00000-0000-4000-8000-0000000000c1', t.id, t.code, 0, v.zaklad, v.plny, 0.05, round(v.zaklad * 0.05, 2), 'Opraveno', v.vyu, v.vyr, v.pozn
from (values ('AR1', 590, 590, 988001, false, null),
             ('AR2', 679, 679, null, false, null),
             ('AR3', 0, 590, null, true, 'jen vyloučené opravy'),
             ('AR4', 0, 590, null, true, 'jen vyloučené opravy')) v(kod, zaklad, plny, vyu, vyr, pozn)
join public.tickets t on t.code = v.kod and t.service_id = 'b0a00000-0000-4000-8000-0000000000c1';

-- ── Kdo smí ──
select testy.rovno((select p.prosecdef from pg_proc p where p.oid = 'public.provize_synchronizuj_interni(uuid, boolean)'::regprocedure), true,
  'synchronizace zůstává security definer');
select testy.rovno((select has_function_privilege('authenticated', 'public.provize_synchronizuj_interni(uuid, boolean)', 'execute')), false,
  'přihlášený synchronizaci přímo nespustí');
select testy.rovno((select has_function_privilege('anon', 'public.provize_zakazka_bez_opravy(jsonb, text[])', 'execute')
                       or has_function_privilege('anon', 'public.provize_polozka_bez_opravy(text, text[])', 'execute')), false,
  'anon pomocné funkce nespustí');
set local role anon;
select testy.ma_selhat($$select nepocitat_bez_opravy from public.provize_nastaveni$$, 'permission denied', 'anon nastavení provizí nepřečte');
reset role;
set local role authenticated;
select testy.jako('b0a00000-0000-4000-8000-0000000000b1');
select testy.rovno((select count(*)::int from public.provize_nastaveni), 0, 'vlastník servisu nastavení provizí nevidí (RLS)');
create temporary table zmena on commit drop as
  with u as (update public.provize_nastaveni set nepocitat_bez_opravy = false, bez_opravy_slova = array['x'] returning 1) select count(*)::int as n from u;
select testy.rovno((select n from zmena), 0, 'vlastník servisu volbu ani slova nezmění (RLS)');
select testy.ma_selhat($$insert into public.provize_nastaveni (service_id, zapnuto, nepocitat_bez_opravy) values ('b0a00000-0000-4000-8000-0000000000c1', true, false)
                        on conflict (service_id) do update set nepocitat_bez_opravy = false$$, 'row-level security', 'vlastník si volbu nezaloží ani nepřepíše');
select testy.ma_selhat($$select public.provize_cekajici('b0a00000-0000-4000-8000-0000000000c1')$$, 'Jen majitel aplikace', 'vlastník odhad provizí nevidí');
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno((select nepocitat_bez_opravy from public.provize_nastaveni where service_id = 'b0a00000-0000-4000-8000-0000000000c1'), true,
  'majitel aplikace nastavení vidí');

-- ── Odhad čekajících (stav Přijato) ──
select testy.rovno((select (public.provize_cekajici('b0a00000-0000-4000-8000-0000000000c1') ->> 'zaklad')::numeric), 1590::numeric,
  'odhad (zapnuto): diagnostika + poštovné 0, oprava + diagnostika celá');
select testy.rovno((select (public.provize_cekajici('b0a00000-0000-4000-8000-0000000000c2') ->> 'zaklad')::numeric), 2300::numeric,
  'odhad (vypnuto): beze změny');
reset role;

-- ── Synchronizace ──
select public.provize_synchronizuj_interni('b0a00000-0000-4000-8000-0000000000c1');
select public.provize_synchronizuj_interni('b0a00000-0000-4000-8000-0000000000c2');

create temporary table v on commit drop as
select zakazka_kod as kod, zaklad, zaklad_plny, provize, vyrazeno, poznamka, vyuctovani_id
from public.provize_polozky where service_id in ('b0a00000-0000-4000-8000-0000000000c1', 'b0a00000-0000-4000-8000-0000000000c2') and poradi = 0;

-- Zapnuto
select testy.rovno((select row(zaklad, zaklad_plny, provize, vyrazeno, poznamka)::text from v where kod = 'AD1'),
  row(0::numeric(12,2), 590::numeric(12,2), 0::numeric(12,2), true, 'bez opravy (jen diagnostika / doprava)')::text, 'jen diagnostika → vyřazeno se základem 0');
select testy.rovno((select row(zaklad, zaklad_plny, vyrazeno, poznamka)::text from v where kod = 'AD2'),
  row(0::numeric(12,2), 679::numeric(12,2), true, 'bez opravy (jen diagnostika / doprava)')::text, 'diagnostika + Zásilkovna → vyřazeno se základem 0');
select testy.rovno((select row(zaklad, provize, vyrazeno, poznamka)::text from v where kod = 'AD3'),
  row(2679::numeric(12,2), 133.95::numeric(12,2), false, null::text)::text, 'oprava + diagnostika + Zásilkovna → počítá se celá');
select testy.rovno((select row(zaklad, vyrazeno)::text from v where kod = 'AD4'), row(1500::numeric(12,2), false)::text, '„Apple“ není PPL – počítá se');
select testy.rovno((select row(zaklad, vyrazeno)::text from v where kod = 'AD5'), row(900::numeric(12,2), false)::text, 'složená položka s diagnostikou se počítá');
select testy.rovno((select row(zaklad, vyrazeno, poznamka)::text from v where kod = 'AD6'),
  row(0::numeric(12,2), true, 'bez opravy (jen diagnostika / doprava)')::text, 'diagnostika zdarma → taky vyřazeno');
select testy.rovno((select row(zaklad, vyrazeno)::text from v where kod = 'AD7'), row(0::numeric(12,2), false)::text, 'zakázka bez položek jako dřív');
-- Vypnuto: beze změny
select testy.rovno((select jsonb_object_agg(kod, jsonb_build_array(zaklad, vyrazeno, poznamka)) from v where kod like 'B%'),
  '{"BD1": [590.00, false, null], "BD2": [679.00, false, null], "BD3": [2679.00, false, null], "BD4": [1500.00, false, null],
    "BD5": [900.00, false, null], "BD6": [0.00, false, null], "BD7": [0.00, false, null]}'::jsonb,
  'volba vypnutá → beze změny (diagnostika i doprava se počítají)');
-- Přepočet
select testy.rovno((select row(zaklad, provize, vyrazeno, vyuctovani_id)::text from v where kod = 'AR1'),
  row(590::numeric(12,2), 29.50::numeric(12,2), false, 988001::bigint)::text, 'vyúčtovaný řádek se nemění');
select testy.rovno((select count(*)::int from public.provize_polozky where zakazka_kod = 'AR1'), 1, 'u vyúčtovaného nevznikl záporný doplatek');
select testy.rovno((select row(zaklad, provize, vyrazeno, poznamka)::text from v where kod = 'AR2'),
  row(0::numeric(12,2), 0::numeric(12,2), true, 'bez opravy (jen diagnostika / doprava)')::text, 'nevyúčtovaný řádek se přepočítá na 0 a vyřadí');
select testy.rovno((select row(zaklad, vyrazeno, poznamka)::text from v where kod = 'AR3'),
  row(0::numeric(12,2), true, 'bez opravy (jen diagnostika / doprava)')::text, 'dočasně vyloučený řádek dostane nový důvod');
select testy.rovno((select row(zaklad, vyrazeno, poznamka)::text from v where kod = 'AR4'),
  row(1390::numeric(12,2), false, null::text)::text, 'zakázka s opravou se vrátí celá i s diagnostikou');

-- Volbu vypnout → nevyúčtované řádky se vrátí (vyúčtovaný dál beze změny)
update public.provize_nastaveni set nepocitat_bez_opravy = false where service_id = 'b0a00000-0000-4000-8000-0000000000c1';
select public.provize_synchronizuj_interni('b0a00000-0000-4000-8000-0000000000c1');
select testy.rovno((select jsonb_object_agg(zakazka_kod, jsonb_build_array(zaklad, vyrazeno, poznamka)) from public.provize_polozky
                     where service_id = 'b0a00000-0000-4000-8000-0000000000c1' and zakazka_kod in ('AD1', 'AD2', 'AR1', 'AR2')),
  '{"AD1": [590.00, false, null], "AD2": [679.00, false, null], "AR1": [590.00, false, null], "AR2": [679.00, false, null]}'::jsonb,
  'po vypnutí volby se nevyúčtované vrátí, vyúčtovaný zůstane');
update public.provize_nastaveni set nepocitat_bez_opravy = true where service_id = 'b0a00000-0000-4000-8000-0000000000c1';
select public.provize_synchronizuj_interni('b0a00000-0000-4000-8000-0000000000c1');

-- ── Statistiky ──
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
create temporary table st on commit drop as
  select p from jsonb_array_elements(public.provize_statistiky('2000-01-01') -> 'polozky') p
  where p ->> 'servis' = 'b0a00000-0000-4000-8000-0000000000c1';
select testy.rovno((select row((p ->> 'jen_vyloucene')::boolean, p -> 'opravy')::text from st where p ->> 'kod' = 'AD2'),
  row(true, '[{"cena": 590, "nazev": "Diagnostika", "pocita": false}, {"cena": 89, "nazev": "Zásilkovna", "pocita": false}]'::jsonb)::text,
  'statistiky: bez opravy = automaticky vyřazené, nic se nepočítá');
select testy.rovno((select row((p ->> 'jen_vyloucene')::boolean, p -> 'opravy' -> 1 ->> 'pocita')::text from st where p ->> 'kod' = 'AD3'),
  row(false, 'true')::text, 'statistiky: u opravené zakázky se diagnostika počítá');
reset role;
rollback;
\o
\echo 'provize_bez_opravy: vše prošlo'
