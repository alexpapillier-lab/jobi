-- ============================================================================
-- Owner 2.0, bod 34 – RLS provize_polozky: je_root_owner() jednou za dotaz
-- ============================================================================
-- Popis a důvod: 20261227800100_owner_vykon_rls.sql. Tahle tabulka je
-- v produkci (provize, 20260918120000) a Ekonomika z ní čte až 50 000 řádků
-- najednou – proto zvlášť: jedna tabulka v jedné transakci, zámek nejvýš 3 s
-- (jinak čisté selhání a opakování nasazení; viz 20261213090000).
-- Do provize_polozky zapisuje jen Owner (synchronizace provizí, ruční položky).
-- Oprávnění se nemění (root ano, nikdo jiný ne), jen se funkce volá jednou za dotaz.
--
-- ROLLBACK:
--   alter policy provize_polozky_root on public.provize_polozky
--     using (public.je_root_owner()) with check (public.je_root_owner());
-- ============================================================================
set local lock_timeout = '3s';

do $$
begin
  if exists (select 1 from pg_policy
              where polrelid = 'public.provize_polozky'::regclass and polname = 'provize_polozky_root'
                and pg_get_expr(polqual, polrelid) ~ '^\(?(public\.)?je_root_owner\(\)\)?$'
                and coalesce(pg_get_expr(polwithcheck, polrelid), 'je_root_owner()') ~ '^\(?(public\.)?je_root_owner\(\)\)?$') then
    alter policy provize_polozky_root on public.provize_polozky
      using ((select public.je_root_owner())) with check ((select public.je_root_owner()));
  end if;
end;
$$;
