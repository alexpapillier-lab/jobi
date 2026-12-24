-- RLS: členství jednou za dotaz – warranty_claim_history. Popis: 20270213100000.

set local lock_timeout = '3s';

alter policy warranty_claim_history_select_members on public.warranty_claim_history using (
  service_id in (
    select m.service_id
      from public.service_memberships m
     where m.user_id = (select auth.uid())
  )
);
