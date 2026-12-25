-- Testy migrace 20270225110000: díl se rezervuje a odečte ze skladu pobočky zakázky.
-- Běží proti LOKÁLNÍ databázi, nikdy proti produkci. Údaje jsou smyšlené.

\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;
begin;
create schema if not exists testy;
create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text)
returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then
    raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je;
  end if;
  raise notice 'ok  %', p_popis;
end $$;

-- Zásoba „A/B“ jedním číslem do textu, ať je selhání čitelné.
create or replace function testy.zasoba(p uuid, a uuid, b uuid) returns text language sql as $$
  select coalesce((select quantity from public.inventory_stock where product_id = p and warehouse_id = a), 0)
      || '/' || coalesce((select quantity from public.inventory_stock where product_id = p and warehouse_id = b), 0);
$$;
create or replace function testy.nastav(s uuid, p uuid, a uuid, qa int, b uuid, qb int) returns void language sql as $$
  insert into public.inventory_stock (service_id, product_id, warehouse_id, quantity) values (s, p, a, qa), (s, p, b, qb)
  on conflict (product_id, warehouse_id) do update set quantity = excluded.quantity;
$$;
create or replace function testy.zakazka(s uuid, b uuid, kod text) returns uuid language plpgsql as $$
declare t uuid;
begin
  insert into public.tickets (service_id, branch_id, code, title, status) values (s, b, kod, 'Telefon', 'received') returning id into t;
  return t;
end $$;

do $$
declare
  u uuid := gen_random_uuid();
  s uuid; pa uuid; pb uuid; wa uuid; wb uuid; wa2 uuid; p uuid; q uuid;
  t uuid; t2 uuid; s1 uuid; w1 uuid; w2 uuid; r1 uuid; v jsonb;
begin
  insert into auth.users (id, email) values (u, 'dily-pobocka@example.com');
  insert into public.services (name) values ('Servis DPZ') returning id into s;
  insert into public.service_entitlements (service_id, module, zdroj) values (s, 'access', 'rucne') on conflict do nothing;
  insert into public.service_statuses (service_id, key, label, order_index) values (s, 'received', 'Přijato', 1) on conflict do nothing;
  insert into public.service_memberships (service_id, user_id, role) values (s, u, 'owner');
  insert into public.service_entitlements (service_id, module, zdroj) values (s, 'branches', 'rucne') on conflict do nothing;
  pa := public.default_branch_id(s);
  insert into public.branches (service_id, name, code) values (s, 'Druhá', 'DR') returning id into pb;
  insert into public.inventory_warehouses (service_id, name, branch_id) values (s, 'Sklad A', pa) returning id into wa;
  insert into public.inventory_warehouses (service_id, name, branch_id) values (s, 'Sklad B', pb) returning id into wb;
  insert into public.inventory_products (service_id, name) values (s, 'Displej') returning id into p;
  insert into public.inventory_products (service_id, name) values (s, 'Baterie') returning id into q;

  -- Druhý servis: jediná pobočka, dva sklady.
  insert into public.services (name) values ('Servis DPZ jedna') returning id into s1;
  insert into public.service_entitlements (service_id, module, zdroj) values (s1, 'access', 'rucne') on conflict do nothing;
  insert into public.service_statuses (service_id, key, label, order_index) values (s1, 'received', 'Přijato', 1) on conflict do nothing;
  insert into public.service_memberships (service_id, user_id, role) values (s1, u, 'owner');
  insert into public.inventory_warehouses (service_id, name) values (s1, 'Malý') returning id into w1;
  insert into public.inventory_warehouses (service_id, name) values (s1, 'Velký') returning id into w2;
  update public.branches set default_warehouse_id = w1 where service_id = s1;
  insert into public.inventory_products (service_id, name) values (s1, 'Kryt') returning id into r1;
  perform testy.nastav(s1, r1, w1, 2, w2, 6);

  -- 1) Starší rezervace bez skladu, uzavírá automatizace.
  perform testy.nastav(s, p, wa, 10, wb, 2);
  t := testy.zakazka(s, pb, 'D-1');
  insert into public.inventory_reservations (service_id, product_id, ticket_id, qty) values (s, p, t, 1);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform public.inventory_consume_ticket(t);
  perform testy.rovno('10/1', testy.zasoba(p, wa, wb), 'automatizace odečte ze skladu pobočky, ne z největšího');
  perform testy.rovno(wb, (select warehouse_id from public.inventory_movements where product_id = p and ref_id = t and delta = -1), 'pohyb je u skladu pobočky');
  perform public.inventory_consume_ticket(t);
  perform testy.rovno('10/1', testy.zasoba(p, wa, wb), 'druhé dokončení neodečte znovu');

  -- 2) Pobočka má méně, než je potřeba: celé množství z největšího skladu.
  t := testy.zakazka(s, pb, 'D-2');
  insert into public.inventory_reservations (service_id, product_id, ticket_id, qty) values (s, p, t, 2);
  v := public.inventory_consume_ticket(t);
  perform testy.rovno('8/1', testy.zasoba(p, wa, wb), 'málo kusů na pobočce: záloha z největšího skladu');
  perform testy.rovno(0, jsonb_array_length(v -> 'shortages'), 'záloha nic nehlásí jako chybějící');

  -- Dál jako přihlášený člen.
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', u::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);

  -- 3) Rezervace, přesun zakázky na jinou pobočku, dokončení.
  perform testy.nastav(s, p, wa, 10, wb, 2);
  t := testy.zakazka(s, pb, 'D-3');
  perform public.inventory_reserve_for_repair(t, 'o1', array[p]);
  perform testy.rovno(wb, (select warehouse_id from public.inventory_reservations where ticket_id = t), 'rezervace drží sklad pobočky');
  update public.tickets set branch_id = pa where id = t;
  perform public.inventory_reserve_for_repair(t, 'o1', array[p]);
  perform testy.rovno(1::bigint, (select count(*) from public.inventory_reservations where ticket_id = t), 'přesun rezervaci nezdvojí');
  perform public.inventory_reserve_for_repair(t, 'o2', array[p]);
  perform testy.rovno(wa, (select warehouse_id from public.inventory_reservations where ticket_id = t and repair_entry_id = 'o2'), 'nový díl po přesunu je z nové pobočky');
  perform public.inventory_consume_ticket(t);
  perform testy.rovno('9/1', testy.zasoba(p, wa, wb), 'každý díl odejde ze skladu, kde byl rezervovaný');
  update public.tickets set branch_id = pb where id = t;
  perform public.inventory_consume_ticket(t);
  perform testy.rovno('9/1', testy.zasoba(p, wa, wb), 'odečtené díly přesun zakázky neodečte znovu');

  -- 4) Uvolnění vrátí volný kus skladu, kde byl držený; poslední kus drží jen jedna zakázka.
  perform testy.nastav(s, p, wa, 10, wb, 1);
  t := testy.zakazka(s, pb, 'D-4');
  t2 := testy.zakazka(s, pb, 'D-5');
  perform public.inventory_reserve_for_repair(t, 'o1', array[p]);
  perform public.inventory_reserve_for_repair(t2, 'o1', array[p]);
  perform testy.rovno(null::uuid, (select warehouse_id from public.inventory_reservations where ticket_id = t2), 'poslední kus pobočky už drží jiná zakázka');
  perform public.inventory_consume_ticket(t2);
  perform testy.rovno('9/1', testy.zasoba(p, wa, wb), 'cizí rezervovaný kus se nevezme');
  update public.tickets set branch_id = pa where id = t;
  perform public.inventory_release_reservations(t);
  perform testy.rovno('9/1', testy.zasoba(p, wa, wb), 'uvolnění zásobu nemění');
  t2 := testy.zakazka(s, pb, 'D-6');
  perform public.inventory_reserve_for_repair(t2, 'o1', array[p]);
  perform testy.rovno(wb, (select warehouse_id from public.inventory_reservations where ticket_id = t2), 'uvolněný kus je zase volný na své pobočce');

  -- 5) Smazaná a obnovená zakázka si sklad pamatuje; zmizelá zásoba neblokuje.
  update public.tickets set deleted_at = now() where id = t2;
  update public.tickets set deleted_at = null where id = t2;
  perform testy.rovno(wb, (select warehouse_id from public.inventory_reservations where ticket_id = t2 and status = 'reserved'), 'obnovená zakázka drží týž sklad');
  perform testy.nastav(s, p, wa, 9, wb, 0);
  perform public.inventory_consume_ticket(t2);
  perform testy.rovno('8/0', testy.zasoba(p, wa, wb), 'prázdný rezervovaný sklad: záloha');
  perform testy.rovno(wa, (select warehouse_id from public.inventory_reservations where ticket_id = t2), 'zapsal se sklad, odkud díl opravdu odešel');

  -- 6) Víc skladů pobočky: výchozí sklad pobočky má přednost.
  insert into public.inventory_warehouses (service_id, name, branch_id) values (s, 'Sklad A2', pa) returning id into wa2;
  perform testy.nastav(s, q, wa, 9, wa2, 3);
  update public.branches set default_warehouse_id = wa2 where id = pa;
  t := testy.zakazka(s, pa, 'D-7');
  perform public.inventory_reserve_for_repair(t, 'o1', array[q]);
  perform public.inventory_consume_ticket(t);
  perform testy.rovno('9/2', testy.zasoba(q, wa, wa2), 'výchozí sklad pobočky má přednost');

  -- 7) Ručně zvolený sklad platí dál.
  t := testy.zakazka(s, pa, 'D-8');
  perform public.inventory_reserve_for_repair(t, 'o1', array[q]);
  perform public.inventory_consume_ticket(t, wa);
  perform testy.rovno('8/2', testy.zasoba(q, wa, wa2), 'zvolený sklad má přednost před vším');

  -- 8) Zakázka bez pobočky: největší sklad jako dřív.
  perform testy.nastav(s, p, wa, 1, wb, 5);
  t := testy.zakazka(s, pa, 'D-9');
  update public.tickets set branch_id = null where id = t;
  perform public.inventory_reserve_for_repair(t, 'o1', array[p]);
  perform public.inventory_consume_ticket(t);
  perform testy.rovno('1/4', testy.zasoba(p, wa, wb), 'bez pobočky beze změny');

  -- 9) Servis s jedinou pobočkou: největší sklad, i když má pobočka výchozí jiný.
  t := testy.zakazka(s1, public.default_branch_id(s1), 'J-1');
  perform public.inventory_reserve_for_repair(t, 'o1', array[r1]);
  perform testy.rovno(null::uuid, (select warehouse_id from public.inventory_reservations where ticket_id = t), 'bez poboček rezervace sklad nemá');
  perform public.inventory_consume_ticket(t);
  perform testy.rovno('2/5', testy.zasoba(r1, w1, w2), 'jediná pobočka beze změny');
end $$;

select testy.rovno(false, has_function_privilege('authenticated', 'public._sklad_pro_zakazku(uuid,uuid,uuid,integer,uuid)', 'execute'), 'pomocná funkce není volatelná zvenku');
rollback;
