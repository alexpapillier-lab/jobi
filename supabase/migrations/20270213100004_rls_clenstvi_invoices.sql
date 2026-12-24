-- RLS: členství jednou za dotaz – invoices. Popis: 20270213100000.

set local lock_timeout = '3s';

alter policy invoices_select on public.invoices using (
  service_id in (
    select m.service_id
      from public.service_memberships m
     where m.user_id = (select auth.uid())
  )
);
