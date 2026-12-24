-- RLS: členství jednou za dotaz – device_models. Popis: 20270213100000.

set local lock_timeout = '3s';

alter policy device_models_select_members on public.device_models using (
  service_id in (
    select m.service_id
      from public.service_memberships m
     where m.user_id = (select auth.uid())
  )
);
