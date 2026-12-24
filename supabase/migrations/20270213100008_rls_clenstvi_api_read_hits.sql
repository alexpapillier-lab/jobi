-- RLS: členství jednou za dotaz – api_read_hits. Popis: 20270213100000.

set local lock_timeout = '3s';

alter policy api_read_hits_select_members on public.api_read_hits using (
  service_id in (
    select m.service_id
      from public.service_memberships m
     where m.user_id = (select auth.uid())
  )
);
