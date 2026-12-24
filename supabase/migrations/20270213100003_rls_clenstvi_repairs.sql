-- RLS: členství jednou za dotaz – repairs. Popis: 20270213100000.

set local lock_timeout = '3s';

alter policy repairs_select_members on public.repairs using (
  service_id in (
    select m.service_id
      from public.service_memberships m
     where m.user_id = (select auth.uid())
  )
);
