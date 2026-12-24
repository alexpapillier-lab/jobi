-- RLS: členství jednou za dotaz – service_entitlements. Popis, shoda a návrat: 20270213100000.

set local lock_timeout = '3s';

alter policy service_entitlements_select_members on public.service_entitlements using (
  service_id in (
    select m.service_id
      from public.service_memberships m
     where m.user_id = (select auth.uid())
  )
);
