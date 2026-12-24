-- Test migrace 20270220090000_cislo_objednavky_dilu.sql.
--
-- Běží proti LOKÁLNÍ databázi se stuby Supabase a všemi migracemi, NIKDY
-- proti produkci (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1).

\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;

begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d1', 'objednavky-clen@example.com'),
  ('00000000-0000-0000-0000-0000000000d2', 'objednavky-cizi@example.com');
insert into public.services (id, name) values ('d1000000-0000-0000-0000-000000000001', 'Servis objednávky');
insert into public.service_memberships (service_id, user_id, role) values
  ('d1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d1', 'owner');
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
  ('d1000000-0000-0000-0000-000000000001', 'access', null, null, 'rucne')
on conflict do nothing;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', true),
       set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}', true);

do $$
declare
  v_s uuid := 'd1000000-0000-0000-0000-000000000001';
  v_rok text := to_char(now() at time zone 'Europe/Prague', 'YYYY');
  v_je text;
begin
  v_je := public.inventory_next_po_number(v_s);
  if v_je <> 'OBJ-' || v_rok || '-001' then raise exception 'FAIL první číslo: %', v_je; end if;

  for i in 1..3 loop
    insert into public.inventory_purchase_orders (service_id, number, status) values (v_s, public.inventory_next_po_number(v_s), 'draft');
  end loop;
  -- Smazaný prostřední návrh: dřív vyšlo znovu 003 a založení skončilo chybou.
  delete from public.inventory_purchase_orders where service_id = v_s and number = 'OBJ-' || v_rok || '-002';
  v_je := public.inventory_next_po_number(v_s);
  if v_je <> 'OBJ-' || v_rok || '-004' then raise exception 'FAIL po smazání návrhu: %', v_je; end if;

  -- Loňská a ručně pojmenovaná objednávka řadu neovlivní.
  insert into public.inventory_purchase_orders (service_id, number, status) values
    (v_s, 'OBJ-2020-900', 'draft'), (v_s, 'OBJ-' || v_rok || '-X9', 'draft');
  v_je := public.inventory_next_po_number(v_s);
  if v_je <> 'OBJ-' || v_rok || '-004' then raise exception 'FAIL cizí tvar čísla: %', v_je; end if;

  -- Tisící objednávka se neořízne.
  insert into public.inventory_purchase_orders (service_id, number, status) values (v_s, 'OBJ-' || v_rok || '-999', 'draft');
  v_je := public.inventory_next_po_number(v_s);
  if v_je <> 'OBJ-' || v_rok || '-1000' then raise exception 'FAIL tisící objednávka: %', v_je; end if;

  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d2', true),
          set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d2","role":"authenticated"}', true);
  begin
    perform public.inventory_next_po_number(v_s);
    raise exception 'FAIL cizí člověk dostal číslo';
  exception when insufficient_privilege then null;
  end;
  raise notice 'ok  číslo objednávky dílů';
end $$;

rollback;
