-- Díl na zakázce se rezervuje a odečte přednostně ze skladu její pobočky.
-- Dřív se bral ze skladu, kde ho bylo nejvíc, třeba i na druhém konci republiky.
--
-- Pořadí při odečtu: sklad zapsaný v rezervaci → sklady pobočky zakázky →
-- dosavadní postup (sklad s největší zásobou). Sklad musí mít dost kusů, jinak
-- se jde dál, takže se dokončení zakázky nikdy nezablokuje.
-- Servis s jednou pobočkou a zakázka bez pobočky: beze změny.
--
-- Existující rezervace ani pohyby se nemění; rezervace bez skladu (starší, nebo
-- když pobočka díl neměla) si sklad vybere až při odečtu.

alter table public.inventory_reservations
  add column if not exists warehouse_id uuid references public.inventory_warehouses(id) on delete set null;
create index if not exists idx_inventory_reservations_warehouse
  on public.inventory_reservations(warehouse_id) where warehouse_id is not null;
comment on column public.inventory_reservations.warehouse_id is
  'reserved: sklad, kde se díl drží (NULL = vybere se při odečtu). consumed: sklad, odkud díl odešel. Přesun zakázky na jinou pobočku ho nemění.';

-- Sklad pro díl zakázky, nebo NULL = použít dosavadní postup.
-- Kusy, které ve skladu drží jiné rezervace, se nepočítají jako volné.
create or replace function public._sklad_pro_zakazku(
  p_service uuid, p_branch uuid, p_product uuid, p_qty integer, p_rezervovany uuid default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pobocky boolean;
  v_wh uuid;
begin
  v_pobocky := p_branch is not null
    and (select count(*) from public.branches b where b.service_id = p_service) > 1;
  if p_rezervovany is null and not v_pobocky then
    return null;
  end if;

  -- Zámek zásoby dílu: dvě zakázky naráz si nezaberou stejný poslední kus.
  perform 1 from public.inventory_stock s
    where s.product_id = p_product and s.service_id = p_service
    order by s.warehouse_id
    for update;

  if p_rezervovany is not null then
    select s.warehouse_id into v_wh
      from public.inventory_stock s
     where s.product_id = p_product and s.service_id = p_service
       and s.warehouse_id = p_rezervovany and s.quantity >= p_qty;
    if v_wh is not null then
      return v_wh;
    end if;
  end if;

  if not v_pobocky then
    return null;
  end if;

  select w.id into v_wh
    from public.inventory_stock s
    join public.inventory_warehouses w on w.id = s.warehouse_id and w.service_id = p_service
    join public.branches b on b.id = p_branch and b.service_id = p_service
   where s.product_id = p_product
     and (w.branch_id = b.id or w.id = b.default_warehouse_id)
     and s.quantity - coalesce((
           select sum(res.qty) from public.inventory_reservations res
            where res.warehouse_id = w.id and res.product_id = p_product and res.status = 'reserved'
         ), 0) >= p_qty
   order by (w.id is not distinct from b.default_warehouse_id) desc,
            s.quantity desc, w.is_default desc, w.order_index, w.created_at
   limit 1;
  return v_wh;
end;
$$;
revoke all on function public._sklad_pro_zakazku(uuid, uuid, uuid, integer, uuid) from public, anon, authenticated;

-- Tělo beze změny proti 20260909170000, jen rezervace dostane sklad pobočky.
CREATE OR REPLACE FUNCTION public.inventory_reserve_for_repair(p_ticket_id uuid, p_repair_entry_id text, p_product_ids uuid[], p_qty integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_service_id uuid;
  v_branch_id uuid;
  v_qty integer := greatest(coalesce(p_qty, 1), 1);
  v_pid uuid;
  v_reserved integer := 0;
  v_shortages jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT t.service_id, t.branch_id INTO v_service_id, v_branch_id
  FROM public.tickets t
  WHERE t.id = p_ticket_id AND t.deleted_at IS NULL;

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

  IF p_product_ids IS NULL OR coalesce(array_length(p_product_ids, 1), 0) = 0 THEN
    RETURN jsonb_build_object('reserved', 0, 'shortages', v_shortages);
  END IF;

  FOR v_pid IN SELECT DISTINCT u FROM unnest(p_product_ids) AS u WHERE u IS NOT NULL ORDER BY u LOOP
    -- Produkt musí patřit servisu zakázky.
    IF NOT EXISTS (
      SELECT 1 FROM public.inventory_products p
      WHERE p.id = v_pid AND p.service_id = v_service_id
    ) THEN
      CONTINUE;
    END IF;

    -- Stejná rezervace už existuje (opakované kliknutí, dva klienti).
    IF EXISTS (
      SELECT 1 FROM public.inventory_reservations r
      WHERE r.ticket_id = p_ticket_id
        AND r.product_id = v_pid
        AND r.status = 'reserved'
        AND r.repair_entry_id IS NOT DISTINCT FROM p_repair_entry_id
    ) THEN
      CONTINUE;
    END IF;

    INSERT INTO public.inventory_reservations (service_id, product_id, ticket_id, repair_entry_id, qty, status, warehouse_id)
    VALUES (v_service_id, v_pid, p_ticket_id, p_repair_entry_id, v_qty, 'reserved',
            public._sklad_pro_zakazku(v_service_id, v_branch_id, v_pid, v_qty));

    v_reserved := v_reserved + 1;
  END LOOP;

  -- Co není skladem: stav produktu minus všechny živé rezervace (všech zakázek).
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'product_id', p.id,
           'name', p.name,
           'stock', p.stock,
           'reserved_total', r.total
         ) ORDER BY p.name), '[]'::jsonb)
    INTO v_shortages
  FROM public.inventory_products p
  JOIN (
    SELECT res.product_id, sum(res.qty)::integer AS total
    FROM public.inventory_reservations res
    WHERE res.status = 'reserved'
      AND res.product_id = ANY (p_product_ids)
    GROUP BY res.product_id
  ) r ON r.product_id = p.id
  WHERE p.service_id = v_service_id
    AND p.stock - r.total < 0;

  RETURN jsonb_build_object('reserved', v_reserved, 'shortages', v_shortages);
END;
$function$;

-- Tělo beze změny proti 20270224090100, jen výběr skladu a jeho zápis do rezervace.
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
  v_branch_id uuid;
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

  SELECT t.service_id, t.branch_id INTO v_service_id, v_branch_id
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
    SELECT res.id, res.product_id, res.qty, res.warehouse_id, p.name
    FROM public.inventory_reservations res
    JOIN public.inventory_products p ON p.id = res.product_id
    WHERE res.ticket_id = p_ticket_id
      AND res.status = 'reserved'
    ORDER BY res.product_id, res.created_at, res.id
    FOR UPDATE OF res
  LOOP
    v_wh := v_fixed_wh;

    -- Sklad, kde je díl zarezervovaný, jinak sklad pobočky zakázky.
    IF v_wh IS NULL THEN
      v_wh := public._sklad_pro_zakazku(v_service_id, v_branch_id, r.product_id, r.qty, r.warehouse_id);
    END IF;

    -- Záloha: sklad s největší zásobou tohoto produktu.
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
       SET status = 'consumed',
           warehouse_id = CASE WHEN v_take > 0 THEN v_wh END
     WHERE id = r.id;

    v_consumed := v_consumed + 1;
  END LOOP;

  PERFORM set_config('jobi.odpis_zakazky', '', true);
  RETURN jsonb_build_object('consumed', v_consumed, 'shortages', v_shortages);
END;
$function$;

notify pgrst, 'reload schema';
