-- RLS: členství jednou za dotaz – web_objednavky. Popis: 20270213100000.

set local lock_timeout = '3s';

alter policy web_objednavky_select_clenove on public.web_objednavky using (
  service_id in (
    select m.service_id
      from public.service_memberships m
     where m.user_id = (select auth.uid())
  )
  -- Kdo nemá v servisu omezené pobočky, u toho pobocka_povolena() vrátí vždy
  -- true – stejná zkratka jako u invoices (20261213090029).
  and (
    service_id = any ((select public.servisy_bez_omezeni_pobocek())::uuid[])
    or public.pobocka_povolena(service_id, branch_id)
  )
);
