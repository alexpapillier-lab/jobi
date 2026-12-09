-- RLS: členství jednou za dotaz – warranty_claims. Popis a měření: 20261231200000.
-- Jedna tabulka v jedné transakci; zámek nejvýš 3 s, jinak čisté selhání.
set local lock_timeout = '3s';

alter policy warranty_claims_select_members on public.warranty_claims using (
  service_id in (
    select m.service_id
      from public.service_memberships m
     where m.user_id = (select auth.uid())
  )
);
