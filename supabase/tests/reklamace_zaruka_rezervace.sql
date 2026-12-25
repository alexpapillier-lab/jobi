-- Testy migrací 20270224090000–090200: pořadí značek, archiv SMS, odpis dílů
-- automatizací, firma reklamace, ruční záruka, rezervace smazané zakázky.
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

do $$
declare
  s uuid; f uuid; t uuid; t2 uuid; w uuid; p uuid; k uuid; c uuid;
  v_dnes date := (now() at time zone 'Europe/Prague')::date;
begin
  insert into public.services (name) values ('Servis RZR') returning id into s;
  insert into public.service_statuses (service_id, key, label, is_final, order_index) values
    (s, 'received', 'Přijato', false, 1), (s, 'vydano', 'Vydáno', true, 2)
  on conflict do nothing;
  insert into public.firmy (service_id, nazev, kod) values (s, 'Druhá firma', 'DF') returning id into f;

  -- Firma reklamace
  insert into public.tickets (service_id, code, title, status, firma_id) values (s, 'R-1', 'Telefon', 'received', f) returning id into t;
  insert into public.warranty_claims (service_id, code, status, source_ticket_id, notes) values (s, 'RK-1', 'received', t, '') returning id into c;
  perform testy.rovno(f, (select firma_id from public.warranty_claims where id = c), 'nová reklamace převezme firmu zakázky');
  update public.warranty_claims set firma_id = null where id = c;
  perform testy.rovno(null::uuid, (select firma_id from public.warranty_claims where id = c), 'reklamace jde vrátit na hlavní firmu');

  -- Ruční záruka
  update public.tickets set warranty_until = v_dnes + 90 where id = t;
  update public.tickets set status = 'vydano' where id = t;
  perform testy.rovno(v_dnes + 90, (select warranty_until from public.tickets where id = t), 'ruční záruka vydání přežije');
  insert into public.tickets (service_id, code, title, status) values (s, 'R-2', 'Tablet', 'received') returning id into t2;
  update public.tickets set status = 'vydano' where id = t2;
  perform testy.rovno((v_dnes + interval '24 months')::date, (select warranty_until from public.tickets where id = t2), 'bez ruční záruky se počítá');
  update public.tickets set status = 'received' where id = t2;
  update public.tickets set completed_at = now() - interval '60 days', warranty_until = v_dnes + 5 where id = t2;
  update public.tickets set status = 'vydano' where id = t2;
  perform testy.rovno((v_dnes + interval '24 months')::date, (select warranty_until from public.tickets where id = t2), 'opakované vydání záruku přepočítá');

  -- Rezervace a odpis
  insert into public.inventory_warehouses (service_id, name) values (s, 'Sklad') returning id into w;
  insert into public.inventory_products (service_id, name) values (s, 'Displej') returning id into p;
  insert into public.inventory_stock (service_id, product_id, warehouse_id, quantity) values (s, p, w, 5)
    on conflict (product_id, warehouse_id) do update set quantity = 5;
  update public.tickets set status = 'received' where id = t;
  insert into public.inventory_reservations (service_id, product_id, ticket_id, qty, status) values
    (s, p, t, 2, 'reserved'), (s, p, t, 1, 'released');
  update public.tickets set deleted_at = now() where id = t;
  perform testy.rovno(0::bigint, (select count(*) from public.inventory_reservations where ticket_id = t and status = 'reserved'), 'smazaná zakázka díly nedrží');
  update public.tickets set deleted_at = null where id = t;
  perform testy.rovno(2::bigint, (select sum(qty) from public.inventory_reservations where ticket_id = t and status = 'reserved'), 'obnovená drží jen díly uvolněné smazáním');
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform public.inventory_consume_ticket(t);
  perform testy.rovno(3, (select quantity from public.inventory_stock where product_id = p and warehouse_id = w), 'automatizace díly odečte');
  begin
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    perform public.inventory_consume_ticket(t);
    raise exception 'FAIL odpis prošel bez přihlášení';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- Archivovaná konverzace
  insert into public.sms_conversations (service_id, customer_phone, archived) values (s, '+420700000001', true) returning id into k;
  perform public.sms_doruc(s, '+420700000001', 'SM-rzr-1', 'Dobrý den');
  perform testy.rovno(false, (select archived from public.sms_conversations where id = k), 'odpověď vrátí konverzaci z archivu');
  update public.sms_conversations set archived = true where id = k;
  perform public.sms_doruc(s, '+420700000001', 'SM-rzr-1', 'Dobrý den');
  perform testy.rovno(true, (select archived from public.sms_conversations where id = k), 'opakované doručení archiv nemění');

  -- Pořadí značek
  insert into public.device_brands (service_id, name) values (s, 'Nová značka');
  perform testy.rovno(100000, (select order_index from public.device_brands where service_id = s), 'nová značka je na konci');
end $$;
rollback;
