-- RLS jednou za dotaz: invoices (29 z 63). Popis a důvod rozdělení: 20261213090000.
-- Jedna tabulka v jedné transakci; zámek nejvýš 3 s, jinak čisté selhání.
set local lock_timeout = '3s';

select public.rls_jednou_za_dotaz_prevod('invoices');

-- Rychlá cesta poboček pro čtení (jen jednou – opakování nic nezmění).
do $$
begin
  if not exists (
    select 1 from pg_policy
     where polrelid = 'public.invoices'::regclass and polname = 'invoices_jen_vlastni_pobocka'
       and pg_get_expr(polqual, polrelid) like '%servisy_bez_omezeni_pobocek%'
  ) then
    alter policy invoices_jen_vlastni_pobocka on public.invoices
      using (
        service_id = any ((select public.servisy_bez_omezeni_pobocek())::uuid[])
        or public.pobocka_povolena(service_id, branch_id)
      );
  end if;
end;
$$;
