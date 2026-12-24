-- Díly na zakázce se odepíšou i tehdy, když ji uzavře člen bez práva
-- „měnit množství na skladě“. Dřív pojistka na produktu celý odpis vrátila
-- zpátky a nikdo se to nedozvěděl: zásoba zůstala vyšší než skutečnost.
--
-- Ruční změny zásoby hlídá pojistka dál beze změny.
create or replace function public.enforce_inventory_capabilities()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    return new;
  end if;

  -- Nastavuje jen inventory_consume_ticket a jen po dobu svého běhu.
  if coalesce(current_setting('jobi.odpis_zakazky', true), '') = '1' then
    return new;
  end if;

  if new.stock is distinct from old.stock
     and not public.has_capability(new.service_id, uid, 'can_adjust_inventory_quantity') then
    raise exception 'Nemáte oprávnění měnit množství na skladě' using errcode = '42501';
  end if;

  return new;
end;
$$;

-- Tělo beze změny proti 20260909170000, jen označí svůj běh.
CREATE OR REPLACE FUNCTION public.inventory_consume_ticket(p_ticket_id uuid, p_warehouse_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_service_id uuid;
  v_fixed_wh uuid := NULL;
  v_wh uuid;
  v_avail integer;
  v_take integer;
  v_consumed integer := 0;
  v_shortages jsonb := '[]'::jsonb;
  r record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT t.service_id INTO v_service_id
  FROM public.tickets t
  WHERE t.id = p_ticket_id;

  IF v_service_id IS NULL THEN
    RAISE EXCEPTION 'Zakázka nenalezena' USING ERRCODE = 'P0002';
  END IF;

  IF NOT EXISTS (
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
