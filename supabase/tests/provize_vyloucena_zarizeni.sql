-- Testy volby „Nepočítat zařízení obsahující“ (migrace 20270228100000_provize_vyloucena_zarizeni.sql).
-- Jen LOKÁLNÍ databáze, vše v transakci s ROLLBACK.
--
-- Hlídá: porovnání slov, základ 0 a vyřazení, přepočet nevyúčtovaných řádků,
-- vyúčtované beze změny, odhad čekajících, a že sdílený přehled (provize_moje)
-- vyloučené zařízení neukáže a nesdílenému účtu nedá nic.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null
begin;
create schema if not exists testy;
create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text) returns void language plpgsql as $$
begin if p_ma is distinct from p_je then raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_je, p_ma; end if; raise notice 'ok  %', p_popis; end $$;
create or replace function testy.jako(p uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true); end $$;
grant usage on schema testy to authenticated, anon; grant execute on all functions in schema testy to authenticated, anon;

select testy.rovno(public.provize_zarizeni_vylouceno(array['macbook'], 'Apple MacBook Pro 14', null, null, null), true, 'název zakázky');
select testy.rovno(public.provize_zarizeni_vylouceno(array['macbook'], 'Mac Book Air', null, null, null), true, 'na mezerách nezáleží');
select testy.rovno(public.provize_zarizeni_vylouceno(array['macbook'], 'Oprava', null, 'Apple', 'MACBOOK A1466'), true, 'model');
select testy.rovno(public.provize_zarizeni_vylouceno(array['macbook'], 'iPhone 13', null, 'Apple', null), false, 'iPhone se počítá');
select testy.rovno(public.provize_zarizeni_vylouceno(array[' ', null], 'iPhone 13', null, null, null), false, 'prázdné slovo nic nechytí');
select testy.rovno(public.provize_zarizeni_vylouceno(null, 'MacBook', null, null, null), false, 'bez seznamu se počítá vše');
select testy.rovno(has_function_privilege('anon', 'public.provize_zarizeni_vylouceno(text[], text, text, text, text)', 'execute'), false, 'anon funkci nespustí');

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'root@test.local'),
  ('b0b00000-0000-4000-8000-0000000000b1', 'kolega@test.local'),
  ('b0b00000-0000-4000-8000-0000000000b2', 'jiny@test.local')
on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1')
on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name) values ('b0b00000-0000-4000-8000-0000000000c1', 'Vyloučená zařízení');
insert into public.service_statuses (service_id, key, label, bg, fg, is_final, order_index) values
  ('b0b00000-0000-4000-8000-0000000000c1', 'prijato', 'Přijato', '#3b82f6', '#ffffff', false, 0),
  ('b0b00000-0000-4000-8000-0000000000c1', 'opraveno', 'Opraveno', '#3b82f6', '#ffffff', false, 1);
insert into public.provize_nastaveni (service_id, zapnuto, sazba, statusy) values
  ('b0b00000-0000-4000-8000-0000000000c1', true, 0.05, array['Opraveno']);
insert into public.provize_sdileni (service_id, user_id) values
  ('b0b00000-0000-4000-8000-0000000000c1', 'b0b00000-0000-4000-8000-0000000000b1');
insert into public.tickets (service_id, code, title, status, performed_repairs)
select 'b0b00000-0000-4000-8000-0000000000c1', k, n, s, '[{"name":"Výměna displeje","price":1000}]'::jsonb
from (values ('M1', 'MacBook Pro 14', 'opraveno'), ('M2', 'Macbook A1466', 'opraveno'), ('I1', 'iPhone 13', 'opraveno'),
             ('MC', 'MacBook Air', 'prijato'), ('IC', 'iPhone 14', 'prijato')) v(k, n, s);

-- Bez volby se počítá všechno; M2 se mezitím vyúčtuje.
select public.provize_synchronizuj_interni('b0b00000-0000-4000-8000-0000000000c1');
select testy.rovno((select sum(provize) from public.provize_polozky where service_id = 'b0b00000-0000-4000-8000-0000000000c1'), 150::numeric, 'bez volby beze změny');
insert into public.provize_vyuctovani (id, service_id, oznaceni, pocet, soucet_zaklad, soucet_provize)
overriding system value values (988101, 'b0b00000-0000-4000-8000-0000000000c1', '11/2026', 1, 1000, 50);
update public.provize_polozky set vyuctovani_id = 988101 where service_id = 'b0b00000-0000-4000-8000-0000000000c1' and zakazka_kod = 'M2';

-- Volba zapnutá; M3 přibude až potom.
update public.provize_nastaveni set vyloucena_zarizeni = array['macbook'] where service_id = 'b0b00000-0000-4000-8000-0000000000c1';
insert into public.tickets (service_id, code, title, status, performed_repairs) values
  ('b0b00000-0000-4000-8000-0000000000c1', 'M3', 'Mac Book Air', 'opraveno', '[{"name":"Výměna displeje","price":1000}]');
select public.provize_synchronizuj_interni('b0b00000-0000-4000-8000-0000000000c1');
select public.provize_synchronizuj_interni('b0b00000-0000-4000-8000-0000000000c1');
select testy.rovno((select jsonb_object_agg(zakazka_kod, jsonb_build_array(zaklad, provize, vyrazeno, poznamka)) from public.provize_polozky
                     where service_id = 'b0b00000-0000-4000-8000-0000000000c1'),
  '{"M1": [0.00, 0.00, true, "vyloučené zařízení"], "M2": [1000.00, 50.00, false, null],
    "M3": [0.00, 0.00, true, "vyloučené zařízení"], "I1": [1000.00, 50.00, false, null]}'::jsonb,
  'MacBooky vyřazené, vyúčtovaný a iPhone beze změny');

set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno((select (public.provize_cekajici('b0b00000-0000-4000-8000-0000000000c1') ->> 'pocet')::int), 1, 'odhad čekajících bez MacBooku');
select testy.rovno((select bool_and((p ->> 'jen_vyloucene')::boolean and not (p -> 'opravy' -> 0 ->> 'pocita')::boolean)
                     from jsonb_array_elements(public.provize_statistiky('2000-01-01') -> 'polozky') p where p ->> 'kod' in ('M1', 'M3')), true, 'statistiky: MacBook se nepočítá');
select testy.jako('b0b00000-0000-4000-8000-0000000000b1');
select testy.rovno((select jsonb_agg(p ->> 'kod' order by p ->> 'kod') from jsonb_array_elements(public.provize_moje('b0b00000-0000-4000-8000-0000000000c1') -> 'polozky') p),
  '["I1", "M2"]'::jsonb, 'kolega vidí zakázky bez vyloučených');
select testy.rovno((select count(*)::int from public.provize_nastaveni), 0, 'kolega nastavení nevidí');
select testy.jako('b0b00000-0000-4000-8000-0000000000b2');
do $$ begin
  begin perform public.provize_moje('b0b00000-0000-4000-8000-0000000000c1');
  exception when insufficient_privilege then raise notice 'ok  nesdílený účet nic nedostane'; return; end;
  raise exception 'FAIL nesdílený účet dostal provize';
end $$;
reset role;

update public.provize_nastaveni set vyloucena_zarizeni = null where service_id = 'b0b00000-0000-4000-8000-0000000000c1';
select public.provize_synchronizuj_interni('b0b00000-0000-4000-8000-0000000000c1');
select testy.rovno((select row(zaklad, vyrazeno, poznamka)::text from public.provize_polozky where service_id = 'b0b00000-0000-4000-8000-0000000000c1' and zakazka_kod = 'M1'),
  row(1000::numeric(12,2), false, null::text)::text, 'po zrušení volby se řádek vrátí');
rollback;
\o
\echo 'provize_vyloucena_zarizeni: vše prošlo'
