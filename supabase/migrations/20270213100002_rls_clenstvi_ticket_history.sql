-- RLS: členství jednou za dotaz – ticket_history. Popis: 20270213100000.

set local lock_timeout = '3s';

alter policy ticket_history_select_service_members on public.ticket_history using (
  service_id in (
    select m.service_id
      from public.service_memberships m
     where m.user_id = (select auth.uid())
  )
);
