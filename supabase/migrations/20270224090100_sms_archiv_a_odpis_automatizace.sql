-- 1. Odpověď zákazníka vrátí archivovanou SMS konverzaci mezi živé.
-- 2. Automatizace, která přepne zakázku do koncového stavu, odečte díly
--    ze skladu stejně jako člověk. Dřív zůstaly rezervované.
-- Těla funkcí jsou jinak beze změny proti 20261211100000 a 20270222090000.
create or replace function public.sms_doruc(
  p_service uuid, p_telefon text, p_sid text, p_body text, p_prijato timestamptz default now())
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_konv uuid;
  v_ticket uuid;
begin
  select id, ticket_id into v_konv, v_ticket from public.sms_conversations
   where service_id = p_service and customer_phone = p_telefon;
  if v_konv is null then
    insert into public.sms_conversations (service_id, customer_phone, customer_name)
    values (p_service, p_telefon,
            (select name from public.customers where service_id = p_service and phone_norm = p_telefon
              order by updated_at desc nulls last limit 1))
    on conflict (service_id, customer_phone) do nothing
    returning id into v_konv;
    if v_konv is null then
      select id, ticket_id into v_konv, v_ticket from public.sms_conversations
       where service_id = p_service and customer_phone = p_telefon;
    end if;
  end if;
  -- Nepřipojená konverzace se v detailu zakázky neukáže – připojí se
  -- k poslední zakázce TÉHOŽ servisu se stejným telefonem.
  if v_ticket is null then
    update public.sms_conversations c set ticket_id = t.id
      from (select id from public.tickets
             where service_id = p_service and customer_phone = p_telefon and deleted_at is null
             order by updated_at desc nulls last limit 1) t
     where c.id = v_konv and c.ticket_id is null;
  end if;
  insert into public.sms_messages (conversation_id, direction, body, twilio_sid, sent_at)
  values (v_konv, 'inbound', coalesce(p_body, ''), nullif(p_sid, ''), coalesce(p_prijato, now()))
  on conflict (twilio_sid) do nothing;
  -- Zákazník se ozval: archivovaná konverzace se vrátí mezi živé. Jinak by
  -- odznak hlásil nepřečtenou zprávu, která v seznamu není.
  if found then
    update public.sms_conversations set archived = false where id = v_konv and archived;
  end if;
  return v_konv;
end;
$$;

CREATE OR REPLACE FUNCTION public.inventory_consume_ticket(p_ticket_id uuid, p_warehouse_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  -- Automatizace (service_role) uzavírá zakázku bez přihlášeného člověka.
  v_server boolean := coalesce(auth.role(), '') = 'service_role';
  v_service_id uuid;
  v_fixed_wh uuid := NULL;
  v_wh uuid;
  v_avail integer;
  v_take integer;
  v_consumed integer := 0;
  v_shortages jsonb := '[]'::jsonb;
  r record;
BEGIN
  IF v_uid IS NULL AND NOT v_server THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT t.service_id INTO v_service_id
  FROM public.tickets t
  WHERE t.id = p_ticket_id;

  IF v_service_id IS NULL THEN
    RAISE EXCEPTION 'Zakázka nenalezena' USING ERRCODE = 'P0002';
  END IF;

  IF NOT v_server AND NOT EXISTS (
    SELECT 1 FROM public.service_memberships m
    WHERE m.service_id = v_service_id AND m.user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'Nemáte oprávnění k této zakázce' USING ERRCODE = '42501';
  END IF;

  -- Pobočka: zakázka z cizí pobočky se nesmí obsloužit ani přes RPC.
  PERFORM public.kontrola_pobocky_zakazky(p_ticket_id);

  IF p_warehouse_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.inventory_warehouses w
    WHERE w.id = p_warehouse_id AND w.service_id = v_service_id
  ) THEN
    v_fixed_wh := p_warehouse_id;
  END IF;

  -- Odpis dílů na zakázku je součást její uzavírky, ne ruční úprava zásoby:
  -- projde i členovi bez práva měnit množství. Platí jen uvnitř této funkce.
  PERFORM set_config('jobi.odpis_zakazky', '1', true);

  FOR r IN
    SELECT res.id, res.product_id, res.qty, p.name
    FROM public.inventory_reservations res
    JOIN public.inventory_products p ON p.id = res.product_id
    WHERE res.ticket_id = p_ticket_id
      AND res.status = 'reserved'
    ORDER BY res.created_at, res.id
    FOR UPDATE OF res
  LOOP
    v_wh := v_fixed_wh;

    -- Sklad s největší zásobou tohoto produktu.
    IF v_wh IS NULL THEN
      SELECT s.warehouse_id INTO v_wh
      FROM public.inventory_stock s
      JOIN public.inventory_warehouses w ON w.id = s.warehouse_id
      WHERE s.product_id = r.product_id
        AND w.service_id = v_service_id
      ORDER BY s.quantity DESC, w.is_default DESC, w.order_index, w.created_at
      LIMIT 1;
    END IF;

    -- Produkt nemá záznam v žádném skladu → první sklad servisu.
    IF v_wh IS NULL THEN
      SELECT w.id INTO v_wh
      FROM public.inventory_warehouses w
      WHERE w.service_id = v_service_id
      ORDER BY w.is_default DESC, w.order_index, w.created_at
      LIMIT 1;
    END IF;

    v_avail := 0;
    IF v_wh IS NOT NULL THEN
      SELECT s.quantity INTO v_avail
      FROM public.inventory_stock s
      WHERE s.product_id = r.product_id AND s.warehouse_id = v_wh
      FOR UPDATE;
      v_avail := coalesce(v_avail, 0);
    END IF;

    v_take := least(r.qty, greatest(v_avail, 0));

    IF v_take > 0 THEN
      UPDATE public.inventory_stock s
         SET quantity = s.quantity - v_take,
             updated_at = now()
       WHERE s.product_id = r.product_id AND s.warehouse_id = v_wh;
    END IF;

    IF v_take < r.qty THEN
      v_shortages := v_shortages || jsonb_build_object(
        'product_id', r.product_id,
        'name', r.name,
        'requested', r.qty,
        'consumed', v_take,
        'missing', r.qty - v_take
      );
    END IF;

    UPDATE public.inventory_reservations
       SET status = 'consumed'
     WHERE id = r.id;

    v_consumed := v_consumed + 1;
  END LOOP;

  PERFORM set_config('jobi.odpis_zakazky', '', true);
  RETURN jsonb_build_object('consumed', v_consumed, 'shortages', v_shortages);
END;
$function$;

grant execute on function public.inventory_consume_ticket(uuid, uuid) to service_role;
