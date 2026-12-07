-- RLS jednou za dotaz: tickets (59 z 63). Popis a důvod rozdělení: 20261213090000.
-- Jedna tabulka v jedné transakci; zámek nejvýš 3 s, jinak čisté selhání.
set local lock_timeout = '3s';

select public.rls_jednou_za_dotaz_prevod('tickets');

-- Rychlá cesta poboček pro čtení (jen jednou – opakování nic nezmění).
do $$
begin
  if not exists (
    select 1 from pg_policy
     where polrelid = 'public.tickets'::regclass and polname = 'tickets_jen_vlastni_pobocka'
       and pg_get_expr(polqual, polrelid) like '%servisy_bez_omezeni_pobocek%'
  ) then
    alter policy tickets_jen_vlastni_pobocka on public.tickets
      using (
        service_id = any ((select public.servisy_bez_omezeni_pobocek())::uuid[])
        or public.zakazka_viditelna_podle_mista(service_id, branch_id, location_branch_id)
      );
  end if;
end;
$$;
