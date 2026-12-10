-- Sklad: čárový kód (EAN) dílu a historie pohybů zásoby.
--
-- Jen přidává: nový sloupec, novou tabulku, nové funkce a nové triggery.
-- Žádná existující funkce ani pravidlo RLS se nemění.
--
-- 1) inventory_products.barcode – EAN / čárový kód výrobce. Nepovinný,
--    hledá se podle něj a čtečka podle něj díl najde.
--
-- 2) inventory_movements – kdo, kdy, o kolik a proč změnil zásobu v kterém
--    skladu. Plní ji jen trigger nad inventory_stock, takže se zapíše každá
--    změna bez ohledu na to, odkud přišla (aplikace, API, RPC, inventura).
--    Klient do tabulky nezapisuje (žádná insert/update/delete politika).
--
--    Důvod pohybu:
--    - funkce sklad_pohyb / sklad_presun ho nastaví přes set_config
--      (jobi.pohyb_duvod) před zápisem zásoby;
--    - odpočet dílů zakázky (inventory_consume_ticket), příjem objednávky
--      (inventory_receive_order) a uzavření inventury (inventura_uzavrit)
--      se NEPŘEPISUJÍ. Pohyby, které zapsaly, se doplní dodatečně triggerem
--      na změnu stavu rezervace / objednávky / inventury ve stejné
--      transakci (sloupec xid). Pořadí v těch funkcích je vždy „nejdřív
--      zásoba, potom stav“, takže pohyb už v té chvíli existuje.
--    - všechno ostatní (ruční +/−, uložení skladu z aplikace) je „rucne“.
--
-- 3) sklad_pohyb (příjem / výdej více dílů naráz) a sklad_presun (přesun
--    mezi sklady jedním krokem – kusy nikdy nechybí ani nejsou dvakrát).
--    Obě vyžadují can_adjust_inventory_quantity a respektují pobočku.

-- ========== 1) EAN ==========

alter table public.inventory_products add column if not exists barcode text;

do $$
begin
  alter table public.inventory_products
    add constraint inventory_products_barcode_delka check (barcode is null or char_length(barcode) <= 64);
exception when duplicate_object then null;
end $$;

create index if not exists inventory_products_barcode_idx
  on public.inventory_products (service_id, barcode)
  where barcode is not null;

comment on column public.inventory_products.barcode is
  'EAN / čárový kód výrobce. Nepovinný; aplikace podle něj hledá a čtečka podle něj najde díl.';

-- ========== 2) Pohyby ==========

create table if not exists public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services (id) on delete cascade,
  product_id uuid not null references public.inventory_products (id) on delete cascade,
  -- Smazaný sklad historii nesmaže, jen ztratí odkaz.
  warehouse_id uuid references public.inventory_warehouses (id) on delete set null,
  delta integer not null,
  quantity_after integer not null,
  reason text not null default 'rucne'
    check (reason in ('rucne', 'prijem', 'vydej', 'presun', 'zakazka', 'objednavka', 'inventura')),
  ref_id uuid,
  ref_label text,
  note text check (note is null or char_length(note) <= 500),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  -- Transakce, ve které pohyb vznikl – podle ní se dodatečně doplní důvod.
  xid bigint not null default txid_current()
);

create index if not exists inventory_movements_produkt_idx
  on public.inventory_movements (service_id, product_id, created_at desc);
create index if not exists inventory_movements_xid_idx
  on public.inventory_movements (xid);

comment on table public.inventory_movements is
  'Historie změn zásoby. Plní ji jen trigger nad inventory_stock (sklad_zapis_pohybu); klient jen čte.';

-- Zápis pohybu po každé změně množství.
create or replace function public.sklad_zapis_pohybu()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stare integer := 0;
  v_nove integer := 0;
  v_service uuid;
  v_product uuid;
  v_wh uuid;
  v_duvod text;
  v_ref text;
begin
  if tg_op = 'DELETE' then
    v_stare := old.quantity; v_service := old.service_id; v_product := old.product_id; v_wh := old.warehouse_id;
  elsif tg_op = 'INSERT' then
    v_nove := new.quantity; v_service := new.service_id; v_product := new.product_id; v_wh := new.warehouse_id;
  else
    v_stare := old.quantity; v_nove := new.quantity; v_service := new.service_id; v_product := new.product_id; v_wh := new.warehouse_id;
  end if;

  if coalesce(v_nove, 0) = coalesce(v_stare, 0) then
    return null;
  end if;
  -- Kaskádové mazání (servis, díl) – není komu historii psát.
  if not exists (select 1 from public.inventory_products p where p.id = v_product)
     or not exists (select 1 from public.services s where s.id = v_service) then
    return null;
  end if;
  -- Mazání skladu: kusy zmizely, pohyb se zapíše bez odkazu na sklad.
  if v_wh is not null and not exists (select 1 from public.inventory_warehouses w where w.id = v_wh) then
    v_wh := null;
  end if;

  v_duvod := nullif(current_setting('jobi.pohyb_duvod', true), '');
  if v_duvod is null or v_duvod not in ('rucne', 'prijem', 'vydej', 'presun', 'zakazka', 'objednavka', 'inventura') then
    v_duvod := 'rucne';
  end if;
  v_ref := nullif(current_setting('jobi.pohyb_ref', true), '');

  insert into public.inventory_movements (service_id, product_id, warehouse_id, delta, quantity_after, reason, ref_id, ref_label, note)
  values (
    v_service, v_product, v_wh,
    coalesce(v_nove, 0) - coalesce(v_stare, 0),
    coalesce(v_nove, 0),
    v_duvod,
    case when v_ref ~* '^[0-9a-f-]{36}$' then v_ref::uuid end,
    nullif(current_setting('jobi.pohyb_popis', true), ''),
    nullif(current_setting('jobi.pohyb_poznamka', true), '')
  );
  return null;
end;
$$;

revoke all on function public.sklad_zapis_pohybu() from public, anon, authenticated;

drop trigger if exists trg_inventory_stock_pohyb on public.inventory_stock;
create trigger trg_inventory_stock_pohyb
  after insert or update of quantity or delete on public.inventory_stock
  for each row execute function public.sklad_zapis_pohybu();

-- Doplnění důvodu u pohybů, které zapsaly existující funkce.
create or replace function public.sklad_pohyb_z_rezervace()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'consumed' and old.status is distinct from 'consumed' then
    update public.inventory_movements m
       set reason = 'zakazka',
           ref_id = new.ticket_id,
           ref_label = (select t.code from public.tickets t where t.id = new.ticket_id)
     where m.xid = txid_current()
       and m.product_id = new.product_id
       and m.reason = 'rucne'
       and m.ref_id is null;
  end if;
  return null;
end;
$$;

revoke all on function public.sklad_pohyb_z_rezervace() from public, anon, authenticated;

drop trigger if exists trg_inventory_reservations_pohyb on public.inventory_reservations;
create trigger trg_inventory_reservations_pohyb
  after update of status on public.inventory_reservations
  for each row execute function public.sklad_pohyb_z_rezervace();

create or replace function public.sklad_pohyb_z_objednavky()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'received' and old.status is distinct from 'received' then
    update public.inventory_movements m
       set reason = 'objednavka',
           ref_id = new.id,
           ref_label = nullif(trim(coalesce(new.number::text, '')), '')
     where m.xid = txid_current()
       and m.service_id = new.service_id
       and m.reason = 'rucne'
       and m.ref_id is null
       and m.product_id in (select i.product_id from public.inventory_purchase_order_items i where i.order_id = new.id);
  end if;
  return null;
end;
$$;

revoke all on function public.sklad_pohyb_z_objednavky() from public, anon, authenticated;

drop trigger if exists trg_inventory_purchase_orders_pohyb on public.inventory_purchase_orders;
create trigger trg_inventory_purchase_orders_pohyb
  after update of status on public.inventory_purchase_orders
  for each row execute function public.sklad_pohyb_z_objednavky();

create or replace function public.sklad_pohyb_z_inventury()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'closed' and old.status is distinct from 'closed' then
    update public.inventory_movements m
       set reason = 'inventura',
           ref_id = new.id,
           ref_label = nullif(trim(coalesce(new.cislo::text, '')), '')
     where m.xid = txid_current()
       and m.service_id = new.service_id
       and m.reason = 'rucne'
       and m.ref_id is null;
  end if;
  return null;
end;
$$;

revoke all on function public.sklad_pohyb_z_inventury() from public, anon, authenticated;

drop trigger if exists trg_inventory_stocktakes_pohyb on public.inventory_stocktakes;
create trigger trg_inventory_stocktakes_pohyb
  after update of status on public.inventory_stocktakes
  for each row execute function public.sklad_pohyb_z_inventury();

-- RLS: číst smí člen servisu (pobočkové omezení podle skladu), zapisuje jen trigger.
alter table public.inventory_movements enable row level security;
revoke all on table public.inventory_movements from anon;
revoke insert, update, delete, truncate on table public.inventory_movements from authenticated;
grant select on table public.inventory_movements to authenticated;

drop policy if exists "inventory_movements_select_members" on public.inventory_movements;
create policy "inventory_movements_select_members"
  on public.inventory_movements for select to authenticated
  using (
    exists (
      select 1 from public.service_memberships m
       where m.service_id = inventory_movements.service_id and m.user_id = (select auth.uid())
    )
    and (
      inventory_movements.warehouse_id is null
      or exists (
        select 1 from public.inventory_warehouses w
         where w.id = inventory_movements.warehouse_id
           and (w.branch_id is null or public.pobocka_povolena(w.service_id, w.branch_id))
      )
    )
  );

drop policy if exists "inventory_movements_jen_zapnuty_servis" on public.inventory_movements;
create policy "inventory_movements_jen_zapnuty_servis"
  on public.inventory_movements as restrictive for select to authenticated
  using (not (service_id = any ((select public.vypnute_servisy())::uuid[])));

-- Zápisová brána tarifů jako u ostatních tabulek se service_id (zápis jde
-- jen z triggeru, kde ji pg_trigger_depth stejně pustí).
drop trigger if exists trg_brana_zapisu on public.inventory_movements;
create trigger trg_brana_zapisu
  before insert or update or delete on public.inventory_movements
  for each row execute function public._brana_zapisu();

select public._mfa_politika('public.inventory_movements');

-- ========== 3) RPC ==========

-- Kontrola práva na změnu množství v konkrétním skladu. Vrací servis skladu.
create or replace function public._sklad_kontrola_zapisu(p_warehouse_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_service uuid;
  v_branch uuid;
begin
  if v_uid is null then
    raise exception 'Nepřihlášený uživatel' using errcode = '42501';
  end if;
  select w.service_id, w.branch_id into v_service, v_branch
    from public.inventory_warehouses w where w.id = p_warehouse_id;
  if v_service is null then
    raise exception 'Sklad nenalezen' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.service_memberships m where m.service_id = v_service and m.user_id = v_uid) then
    raise exception 'Sklad nenalezen' using errcode = 'P0002';
  end if;
  if not public.has_capability(v_service, v_uid, 'can_adjust_inventory_quantity') then
    raise exception 'Nemáte oprávnění měnit množství na skladě' using errcode = '42501';
  end if;
  if v_branch is not null and not public.pobocka_povolena_zapis(v_service, v_branch) then
    raise exception 'Sklad patří jiné pobočce.' using errcode = '42501';
  end if;
  return v_service;
end;
$$;

revoke all on function public._sklad_kontrola_zapisu(uuid) from public, anon, authenticated;

-- Příjem nebo výdej více dílů v jednom skladu naráz.
-- p_polozky: [{"product_id": "…", "qty": 3}, …], qty > 0.
-- Vrací [{"product_id", "warehouse_id", "quantity"}] – nové stavy.
create or replace function public.sklad_pohyb(
  p_warehouse_id uuid,
  p_polozky jsonb,
  p_duvod text,
  p_poznamka text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_service uuid;
  v_vysledek jsonb := '[]'::jsonb;
  r record;
  v_ma integer;
  v_nove integer;
begin
  if p_duvod not in ('prijem', 'vydej') then
    raise exception 'Neznámý druh pohybu' using errcode = '22023';
  end if;
  if jsonb_typeof(p_polozky) is distinct from 'array' or jsonb_array_length(p_polozky) = 0 then
    raise exception 'Žádné položky' using errcode = '22023';
  end if;
  if jsonb_array_length(p_polozky) > 500 then
    raise exception 'Najednou nejvýš 500 položek' using errcode = '22023';
  end if;
  if p_poznamka is not null and char_length(p_poznamka) > 500 then
    raise exception 'Poznámka je příliš dlouhá' using errcode = '22023';
  end if;

  v_service := public._sklad_kontrola_zapisu(p_warehouse_id);

  perform set_config('jobi.pohyb_duvod', p_duvod, true);
  perform set_config('jobi.pohyb_ref', '', true);
  perform set_config('jobi.pohyb_popis', '', true);
  perform set_config('jobi.pohyb_poznamka', coalesce(nullif(trim(p_poznamka), ''), ''), true);

  for r in
    select (x ->> 'product_id')::uuid as product_id, sum((x ->> 'qty')::integer) as qty
      from jsonb_array_elements(p_polozky) x
     group by 1
     order by 1
  loop
    if r.qty is null or r.qty <= 0 or r.qty > 100000 then
      raise exception 'Neplatný počet kusů' using errcode = '22023';
    end if;
    if not exists (select 1 from public.inventory_products p where p.id = r.product_id and p.service_id = v_service) then
      raise exception 'Díl nenalezen' using errcode = 'P0002';
    end if;

    select s.quantity into v_ma
      from public.inventory_stock s
     where s.product_id = r.product_id and s.warehouse_id = p_warehouse_id
       for update;
    v_ma := coalesce(v_ma, 0);

    if p_duvod = 'vydej' then
      if v_ma < r.qty then
        raise exception 'Na skladě je jen % ks', v_ma using errcode = '22023';
      end if;
      v_nove := v_ma - r.qty;
    else
      v_nove := v_ma + r.qty;
    end if;

    insert into public.inventory_stock as s (product_id, warehouse_id, service_id, quantity)
    values (r.product_id, p_warehouse_id, v_service, v_nove)
    on conflict (product_id, warehouse_id) do update set quantity = excluded.quantity, updated_at = now();

    v_vysledek := v_vysledek || jsonb_build_object('product_id', r.product_id, 'warehouse_id', p_warehouse_id, 'quantity', v_nove);
  end loop;

  perform set_config('jobi.pohyb_duvod', '', true);
  perform set_config('jobi.pohyb_poznamka', '', true);
  return v_vysledek;
end;
$$;

revoke all on function public.sklad_pohyb(uuid, jsonb, text, text) from public, anon;
grant execute on function public.sklad_pohyb(uuid, jsonb, text, text) to authenticated, service_role;

-- Přesun kusů jednoho dílu mezi dvěma sklady téhož servisu.
create or replace function public.sklad_presun(
  p_product_id uuid,
  p_z_warehouse_id uuid,
  p_do_warehouse_id uuid,
  p_ks integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_service uuid;
  v_service_do uuid;
  v_ma integer;
  v_cil integer;
  v_popis text;
begin
  if p_ks is null or p_ks <= 0 or p_ks > 100000 then
    raise exception 'Neplatný počet kusů' using errcode = '22023';
  end if;
  if p_z_warehouse_id = p_do_warehouse_id then
    raise exception 'Zdrojový a cílový sklad jsou stejné' using errcode = '22023';
  end if;

  v_service := public._sklad_kontrola_zapisu(p_z_warehouse_id);
  v_service_do := public._sklad_kontrola_zapisu(p_do_warehouse_id);
  if v_service is distinct from v_service_do then
    raise exception 'Sklad nenalezen' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.inventory_products p where p.id = p_product_id and p.service_id = v_service) then
    raise exception 'Díl nenalezen' using errcode = 'P0002';
  end if;

  -- Zámky v pevném pořadí (podle id skladu), ať se dva protisměrné přesuny nezablokují.
  perform 1 from public.inventory_stock s
   where s.product_id = p_product_id and s.warehouse_id in (p_z_warehouse_id, p_do_warehouse_id)
   order by s.warehouse_id
     for update;

  select coalesce(max(s.quantity), 0) into v_ma
    from public.inventory_stock s
   where s.product_id = p_product_id and s.warehouse_id = p_z_warehouse_id;
  if v_ma < p_ks then
    raise exception 'Na skladě je jen % ks', v_ma using errcode = '22023';
  end if;

  select (select w.name from public.inventory_warehouses w where w.id = p_z_warehouse_id)
         || ' → ' ||
         (select w.name from public.inventory_warehouses w where w.id = p_do_warehouse_id)
    into v_popis;

  perform set_config('jobi.pohyb_duvod', 'presun', true);
  perform set_config('jobi.pohyb_ref', '', true);
  perform set_config('jobi.pohyb_popis', coalesce(v_popis, ''), true);
  perform set_config('jobi.pohyb_poznamka', '', true);

  update public.inventory_stock
     set quantity = v_ma - p_ks, updated_at = now()
   where product_id = p_product_id and warehouse_id = p_z_warehouse_id;

  insert into public.inventory_stock as s (product_id, warehouse_id, service_id, quantity)
  values (p_product_id, p_do_warehouse_id, v_service, p_ks)
  on conflict (product_id, warehouse_id) do update set quantity = s.quantity + excluded.quantity, updated_at = now()
  returning quantity into v_cil;

  perform set_config('jobi.pohyb_duvod', '', true);
  perform set_config('jobi.pohyb_popis', '', true);

  return jsonb_build_array(
    jsonb_build_object('product_id', p_product_id, 'warehouse_id', p_z_warehouse_id, 'quantity', v_ma - p_ks),
    jsonb_build_object('product_id', p_product_id, 'warehouse_id', p_do_warehouse_id, 'quantity', v_cil)
  );
end;
$$;

revoke all on function public.sklad_presun(uuid, uuid, uuid, integer) from public, anon;
grant execute on function public.sklad_presun(uuid, uuid, uuid, integer) to authenticated, service_role;
