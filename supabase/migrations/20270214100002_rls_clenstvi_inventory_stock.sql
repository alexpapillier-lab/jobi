-- RLS: členství jednou za dotaz – inventory_stock. Popis, shoda a návrat: 20270213100000.

set local lock_timeout = '3s';

alter policy inventory_stock_select_members on public.inventory_stock using (
  service_id in (
    select m.service_id
      from public.service_memberships m
     where m.user_id = (select auth.uid())
  )
);
