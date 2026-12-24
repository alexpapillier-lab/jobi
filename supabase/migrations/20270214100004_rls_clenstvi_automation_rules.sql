-- RLS: členství jednou za dotaz – automation_rules. Popis, shoda a návrat: 20270213100000.

set local lock_timeout = '3s';

alter policy automation_rules_select_service_members on public.automation_rules using (
  service_id in (
    select m.service_id
      from public.service_memberships m
     where m.user_id = (select auth.uid())
  )
);
