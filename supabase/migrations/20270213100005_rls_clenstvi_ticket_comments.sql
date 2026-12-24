-- RLS: členství jednou za dotaz – ticket_comments. Popis: 20270213100000.

set local lock_timeout = '3s';

alter policy ticket_comments_select_service_members on public.ticket_comments using (
  service_id in (
    select m.service_id
      from public.service_memberships m
     where m.user_id = (select auth.uid())
  )
);
