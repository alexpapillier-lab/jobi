-- Testy migrace 20270111100000_sklad_ean_a_pohyby.sql
-- (inventory_products.barcode, inventory_movements, sklad_pohyb, sklad_presun).
--
-- Běží proti LOKÁLNÍ databázi se všemi migracemi, NIKDY proti produkci
-- (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1).
-- Vše v transakci s rollbackem.
--
-- Hlídá:
--   - izolaci servisů (cizí servis pohyby nečte, do cizího skladu nezapíše),
--   - can_adjust_inventory_quantity (příjem / výdej / přesun),
--   - can_edit_inventory (EAN se mění jen s právem na úpravu dílů),
--   - pobočku (omezený člen nepřesune do cizí pobočky a nevidí její pohyby),
--   - že klient do historie pohybů zapisovat nemůže,
--   - důvod pohybu u odpočtu zakázky, příjmu objednávky a ruční změny.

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

-- Spustí SQL a vrátí text chyby (nebo null, když prošlo).
create or replace function testy.chyba(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;
grant execute on all functions in schema testy to authenticated;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000d501', 'sklad-vlastnik@example.com'),
  ('00000000-0000-0000-0000-00000000d502', 'sklad-skladnik@example.com'),
  ('00000000-0000-0000-0000-00000000d503', 'sklad-technik@example.com'),
  ('00000000-0000-0000-0000-00000000d504', 'sklad-pobocka@example.com'),
  ('00000000-0000-0000-0000-00000000d505', 'sklad-cizi@example.com')
on conflict do nothing;

set client_min_messages = notice;

begin;

-- ── Data ─────────────────────────────────────────────────────────────────
-- Servis A, pobočky 1 a 2, sklad W1 (pobočka 1) a W2 (pobočka 2).
--   O vlastník, S člen s can_adjust + can_edit, T člen bez práv na sklad,
--   R člen s can_adjust omezený na pobočku 1.
-- Servis B: vlastník C, sklad WB, díl PB.
set local session_replication_role = replica;
insert into public.services (id, name, active) values
  ('d5000000-0000-4000-8000-00000000000a', 'Sklad test A', true),
  ('d5000000-0000-4000-8000-00000000000b', 'Sklad test B', true);
insert into public.service_entitlements (service_id, module, zdroj) values
  ('d5000000-0000-4000-8000-00000000000a', 'access', 'rucne'),
  ('d5000000-0000-4000-8000-00000000000a', 'branches', 'rucne'),
  ('d5000000-0000-4000-8000-00000000000b', 'access', 'rucne');
insert into public.branches (id, service_id, name) values
  ('d5000000-0000-4000-8000-0000000000b1', 'd5000000-0000-4000-8000-00000000000a', 'Pobočka 1'),
  ('d5000000-0000-4000-8000-0000000000b2', 'd5000000-0000-4000-8000-00000000000a', 'Pobočka 2');
insert into public.service_memberships (service_id, user_id, role, capabilities, home_branch_id) values
  ('d5000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-00000000d501', 'owner', '{}'::jsonb, null),
  ('d5000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-00000000d502', 'member',
     '{"can_adjust_inventory_quantity": true, "can_edit_inventory": true}'::jsonb, null),
  ('d5000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-00000000d503', 'member',
     '{"can_adjust_inventory_quantity": false, "can_edit_inventory": false}'::jsonb, null),
  ('d5000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-00000000d504', 'member',
     '{"can_adjust_inventory_quantity": true, "branch_only": true}'::jsonb, 'd5000000-0000-4000-8000-0000000000b1'),
  ('d5000000-0000-4000-8000-00000000000b', '00000000-0000-0000-0000-00000000d505', 'owner', '{}'::jsonb, null);
insert into public.inventory_warehouses (id, service_id, name, is_default, branch_id) values
  ('d5000000-0000-4000-8000-0000000000e1', 'd5000000-0000-4000-8000-00000000000a', 'Sklad 1', true, 'd5000000-0000-4000-8000-0000000000b1'),
  ('d5000000-0000-4000-8000-0000000000e2', 'd5000000-0000-4000-8000-00000000000a', 'Sklad 2', false, 'd5000000-0000-4000-8000-0000000000b2'),
  ('d5000000-0000-4000-8000-0000000000eb', 'd5000000-0000-4000-8000-00000000000b', 'Sklad B', true, null);
insert into public.inventory_products (id, service_id, name, price, model_ids, repair_ids) values
  ('d5000000-0000-4000-8000-0000000000a1', 'd5000000-0000-4000-8000-00000000000a', 'Díl A', 100, '[]', '[]'),
  ('d5000000-0000-4000-8000-0000000000bb', 'd5000000-0000-4000-8000-00000000000b', 'Díl B', 100, '[]', '[]');
insert into public.tickets (id, service_id, code, branch_id) values
  ('d5000000-0000-4000-8000-0000000000c1', 'd5000000-0000-4000-8000-00000000000a', 'TEST-SKLAD-1', 'd5000000-0000-4000-8000-0000000000b1');
insert into public.inventory_purchase_orders (id, service_id, number, status) values
  ('d5000000-0000-4000-8000-0000000000f1', 'd5000000-0000-4000-8000-00000000000a', 'OBJ-T1', 'ordered');
insert into public.inventory_purchase_order_items (order_id, product_id, qty) values
  ('d5000000-0000-4000-8000-0000000000f1', 'd5000000-0000-4000-8000-0000000000a1', 4);
set local session_replication_role = origin;

set local role authenticated;

-- ── 1) Příjem a výdej (vlastník) ─────────────────────────────────────────
select testy.prihlas('00000000-0000-0000-0000-00000000d501');
select public.sklad_pohyb('d5000000-0000-4000-8000-0000000000e1',
  '[{"product_id": "d5000000-0000-4000-8000-0000000000a1", "qty": 5}]', 'prijem', 'dodávka');
select testy.rovno((select quantity from public.inventory_stock
  where product_id = 'd5000000-0000-4000-8000-0000000000a1' and warehouse_id = 'd5000000-0000-4000-8000-0000000000e1'), 5, '1 příjem 5 ks');
select testy.rovno((select reason || ':' || delta || ':' || quantity_after || ':' || note from public.inventory_movements
  where product_id = 'd5000000-0000-4000-8000-0000000000a1' order by created_at desc, delta desc limit 1), 'prijem:5:5:dodávka', '1 pohyb příjmu s poznámkou');
select testy.rovno((select created_by from public.inventory_movements
  where product_id = 'd5000000-0000-4000-8000-0000000000a1' limit 1), '00000000-0000-0000-0000-00000000d501'::uuid, '1 pohyb zná autora');

select public.sklad_pohyb('d5000000-0000-4000-8000-0000000000e1',
  '[{"product_id": "d5000000-0000-4000-8000-0000000000a1", "qty": 1}]', 'vydej', null);
select testy.rovno((select quantity from public.inventory_stock
  where product_id = 'd5000000-0000-4000-8000-0000000000a1' and warehouse_id = 'd5000000-0000-4000-8000-0000000000e1'), 4, '1 výdej 1 ks');
select testy.rovno(testy.chyba($$select public.sklad_pohyb('d5000000-0000-4000-8000-0000000000e1',
  '[{"product_id": "d5000000-0000-4000-8000-0000000000a1", "qty": 50}]', 'vydej', null)$$), 'Na skladě je jen 4 ks', '1 výdej víc, než je skladem, neprojde');
select testy.rovno(testy.chyba($$select public.sklad_pohyb('d5000000-0000-4000-8000-0000000000e1',
  '[{"product_id": "d5000000-0000-4000-8000-0000000000a1", "qty": -3}]', 'prijem', null)$$), 'Neplatný počet kusů', '1 záporný počet neprojde');

-- ── 2) Přesun ────────────────────────────────────────────────────────────
select public.sklad_presun('d5000000-0000-4000-8000-0000000000a1',
  'd5000000-0000-4000-8000-0000000000e1', 'd5000000-0000-4000-8000-0000000000e2', 3);
select testy.rovno((select string_agg(quantity::text, ',' order by warehouse_id) from public.inventory_stock
  where product_id = 'd5000000-0000-4000-8000-0000000000a1'), '1,3', '2 přesun 3 ks: 1 zůstal, 3 v cíli');
select testy.rovno((select count(*)::int from public.inventory_movements
  where product_id = 'd5000000-0000-4000-8000-0000000000a1' and reason = 'presun' and ref_label = 'Sklad 1 → Sklad 2'), 2, '2 přesun = dva pohyby s popisem trasy');
select testy.rovno((select stock from public.inventory_products where id = 'd5000000-0000-4000-8000-0000000000a1'), 4, '2 součet dílu se přesunem nezměnil');
select testy.rovno(testy.chyba($$select public.sklad_presun('d5000000-0000-4000-8000-0000000000a1',
  'd5000000-0000-4000-8000-0000000000e1', 'd5000000-0000-4000-8000-0000000000e2', 9)$$), 'Na skladě je jen 1 ks', '2 přesun víc kusů, než je ve zdroji, neprojde');

-- ── 3) Bez práva na množství ─────────────────────────────────────────────
select testy.prihlas('00000000-0000-0000-0000-00000000d503');
select testy.rovno(testy.chyba($$select public.sklad_pohyb('d5000000-0000-4000-8000-0000000000e1',
  '[{"product_id": "d5000000-0000-4000-8000-0000000000a1", "qty": 1}]', 'prijem', null)$$),
  'Nemáte oprávnění měnit množství na skladě', '3 technik bez can_adjust nenaskladní');
select testy.rovno(testy.chyba($$select public.sklad_presun('d5000000-0000-4000-8000-0000000000a1',
  'd5000000-0000-4000-8000-0000000000e2', 'd5000000-0000-4000-8000-0000000000e1', 1)$$),
  'Nemáte oprávnění měnit množství na skladě', '3 technik bez can_adjust nepřesune');
select testy.rovno((select count(*)::int from public.inventory_movements where service_id = 'd5000000-0000-4000-8000-00000000000a') > 0, true,
  '3 technik historii pohybů svého servisu čte');

-- EAN mění jen ten, kdo smí upravovat díly (can_edit_inventory).
update public.inventory_products set barcode = '8590000000001' where id = 'd5000000-0000-4000-8000-0000000000a1';
select testy.rovno((select barcode from public.inventory_products where id = 'd5000000-0000-4000-8000-0000000000a1'), null::text,
  '3 technik bez can_edit_inventory EAN nezmění');
select testy.prihlas('00000000-0000-0000-0000-00000000d502');
update public.inventory_products set barcode = '8590000000001' where id = 'd5000000-0000-4000-8000-0000000000a1';
select testy.rovno((select barcode from public.inventory_products where id = 'd5000000-0000-4000-8000-0000000000a1'), '8590000000001',
  '3 člen s can_edit_inventory EAN uloží');
select testy.rovno(testy.chyba($$update public.inventory_products set barcode = repeat('1', 65) where id = 'd5000000-0000-4000-8000-0000000000a1'$$) is not null, true,
  '3 EAN delší než 64 znaků neprojde');

-- ── 4) Pobočka ───────────────────────────────────────────────────────────
select testy.prihlas('00000000-0000-0000-0000-00000000d504');
select testy.rovno(testy.chyba($$select public.sklad_presun('d5000000-0000-4000-8000-0000000000a1',
  'd5000000-0000-4000-8000-0000000000e1', 'd5000000-0000-4000-8000-0000000000e2', 1)$$),
  'Sklad patří jiné pobočce.', '4 člen omezený na pobočku 1 nepřesune do pobočky 2');
select testy.rovno(testy.chyba($$select public.sklad_pohyb('d5000000-0000-4000-8000-0000000000e2',
  '[{"product_id": "d5000000-0000-4000-8000-0000000000a1", "qty": 1}]', 'prijem', null)$$),
  'Sklad patří jiné pobočce.', '4 člen omezený na pobočku 1 nenaskladní do pobočky 2');
select testy.rovno((select count(*)::int from public.inventory_movements
  where warehouse_id = 'd5000000-0000-4000-8000-0000000000e2'), 0, '4 pohyby skladu cizí pobočky nevidí');
select testy.rovno((select count(*)::int from public.inventory_movements
  where warehouse_id = 'd5000000-0000-4000-8000-0000000000e1') > 0, true, '4 pohyby své pobočky vidí');

-- Totéž při omezení množinou poboček (branch_ids), které nastavuje Tým.
reset role;
update public.service_memberships set branch_ids = array['d5000000-0000-4000-8000-0000000000b1'::uuid], capabilities = capabilities - 'branch_only'
 where user_id = '00000000-0000-0000-0000-00000000d504';
set local role authenticated;
select testy.rovno(testy.chyba($$select public.sklad_pohyb('d5000000-0000-4000-8000-0000000000e2',
  '[{"product_id": "d5000000-0000-4000-8000-0000000000a1", "qty": 1}]', 'prijem', null)$$),
  'Sklad patří jiné pobočce.', '4 branch_ids: do cizí pobočky nenaskladní');
select testy.rovno(public.pobocka_povolena_zapis('d5000000-0000-4000-8000-00000000000a', 'd5000000-0000-4000-8000-0000000000b1'), true, '4 branch_ids: do své pobočky zapíše');
select testy.rovno(public.pobocka_povolena_zapis('d5000000-0000-4000-8000-00000000000a', null), false, '4 branch_ids: řádek bez pobočky nezapíše');

-- ── 5) Izolace servisů ───────────────────────────────────────────────────
select testy.prihlas('00000000-0000-0000-0000-00000000d505');
select testy.rovno((select count(*)::int from public.inventory_movements
  where service_id = 'd5000000-0000-4000-8000-00000000000a'), 0, '5 cizí servis pohyby nečte');
select testy.rovno(testy.chyba($$select public.sklad_pohyb('d5000000-0000-4000-8000-0000000000e1',
  '[{"product_id": "d5000000-0000-4000-8000-0000000000a1", "qty": 1}]', 'prijem', null)$$),
  'Sklad nenalezen', '5 cizí servis do skladu A nezapíše');
select testy.rovno(testy.chyba($$select public.sklad_pohyb('d5000000-0000-4000-8000-0000000000eb',
  '[{"product_id": "d5000000-0000-4000-8000-0000000000a1", "qty": 1}]', 'prijem', null)$$),
  'Díl nenalezen', '5 díl servisu A nejde naskladnit do skladu B');
select testy.rovno(testy.chyba($$select public.sklad_presun('d5000000-0000-4000-8000-0000000000bb',
  'd5000000-0000-4000-8000-0000000000eb', 'd5000000-0000-4000-8000-0000000000e1', 1)$$),
  'Sklad nenalezen', '5 přesun do skladu cizího servisu neprojde');

-- ── 6) Klient do historie nezapisuje ─────────────────────────────────────
select testy.prihlas('00000000-0000-0000-0000-00000000d501');
select testy.rovno(testy.chyba($$insert into public.inventory_movements (service_id, product_id, delta, quantity_after)
  values ('d5000000-0000-4000-8000-00000000000a', 'd5000000-0000-4000-8000-0000000000a1', 100, 100)$$) is not null, true,
  '6 vlastník nevloží pohyb ručně');
select testy.rovno(testy.chyba($$update public.inventory_movements set delta = 999$$) is not null, true,
  '6 vlastník pohyb nepřepíše');
select testy.rovno(testy.chyba($$delete from public.inventory_movements$$) is not null, true,
  '6 vlastník pohyby nesmaže');

-- ── 7) Důvody pohybů z existujících cest ─────────────────────────────────
-- Odpočet dílu zakázky.
reset role;
set local session_replication_role = replica;
insert into public.inventory_reservations (service_id, product_id, ticket_id, qty, status) values
  ('d5000000-0000-4000-8000-00000000000a', 'd5000000-0000-4000-8000-0000000000a1', 'd5000000-0000-4000-8000-0000000000c1', 1, 'reserved');
set local session_replication_role = origin;
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-00000000d501');
select public.inventory_consume_ticket('d5000000-0000-4000-8000-0000000000c1', 'd5000000-0000-4000-8000-0000000000e1');
select testy.rovno((select reason || ':' || delta || ':' || ref_label from public.inventory_movements
  where ref_id = 'd5000000-0000-4000-8000-0000000000c1'), 'zakazka:-1:TEST-SKLAD-1', '7 odpočet zakázky je „zakazka“ s číslem zakázky');

-- Příjem objednávky.
select public.inventory_receive_order('d5000000-0000-4000-8000-0000000000f1', 'd5000000-0000-4000-8000-0000000000e1');
select testy.rovno((select reason || ':' || delta || ':' || ref_label from public.inventory_movements
  where ref_id = 'd5000000-0000-4000-8000-0000000000f1'), 'objednavka:4:OBJ-T1', '7 příjem objednávky je „objednavka“');

-- Celý test je jedna transakce; v aplikaci je každý zápis zvlášť. Ruční
-- změna proto až po odpočtu a příjmu, ať ji jejich doplnění důvodu nepřebere.
-- Ruční změna (uložení skladu z aplikace) = „rucne“.
update public.inventory_stock set quantity = quantity + 2
 where product_id = 'd5000000-0000-4000-8000-0000000000a1' and warehouse_id = 'd5000000-0000-4000-8000-0000000000e1';
select testy.rovno((select count(*)::int from public.inventory_movements
  where warehouse_id = 'd5000000-0000-4000-8000-0000000000e1' and reason = 'rucne' and delta = 2), 1, '7 ruční změna je „rucne“');

-- Technik bez práva na množství: díl ze zakázky se odepíše, ruční změna ne
-- (ani hned po odpisu ve stejné transakci).
reset role;
set local session_replication_role = replica;
insert into public.inventory_reservations (service_id, product_id, ticket_id, qty, status) values
  ('d5000000-0000-4000-8000-00000000000a', 'd5000000-0000-4000-8000-0000000000a1', 'd5000000-0000-4000-8000-0000000000c1', 1, 'reserved');
set local session_replication_role = origin;
create temp table pred_odpisem on commit drop as select quantity from public.inventory_stock
 where product_id = 'd5000000-0000-4000-8000-0000000000a1' and warehouse_id = 'd5000000-0000-4000-8000-0000000000e1';
grant select on pred_odpisem to authenticated;
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-00000000d503');
select public.inventory_consume_ticket('d5000000-0000-4000-8000-0000000000c1', 'd5000000-0000-4000-8000-0000000000e1');
reset role;
select testy.rovno((select quantity from public.inventory_stock where product_id = 'd5000000-0000-4000-8000-0000000000a1' and warehouse_id = 'd5000000-0000-4000-8000-0000000000e1'),
  (select quantity - 1 from pred_odpisem), '8 odpis na zakázku projde i bez práva na množství');
set local role authenticated;
select testy.rovno(testy.chyba($$update public.inventory_stock set quantity = quantity + 5
  where product_id = 'd5000000-0000-4000-8000-0000000000a1' and warehouse_id = 'd5000000-0000-4000-8000-0000000000e1'$$),
  'Nemáte oprávnění měnit množství na skladě', '8 ruční změna bez práva neprojde');
select testy.prihlas('00000000-0000-0000-0000-00000000d501');

-- Pohyby po smazání dílu zmizí s ním (žádní sirotci).
reset role;
delete from public.inventory_products where id = 'd5000000-0000-4000-8000-0000000000a1';
select testy.rovno((select count(*)::int from public.inventory_movements
  where product_id = 'd5000000-0000-4000-8000-0000000000a1'), 0, '7 smazání dílu smaže i jeho pohyby');

rollback;
