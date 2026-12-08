-- ============================================================================
-- Owner 2.0, bod 34 – RLS jobi_faktury: je_root_owner() a auth.uid() jednou za dotaz
-- ============================================================================
-- Popis a důvod: 20261227800100_owner_vykon_rls.sql. Politika jobi_faktury_cteni
-- volala je_root_owner() (security definer + set search_path, neinlinuje se)
-- pro každý řádek. Ekonomika čte jednorázové položky faktur přes
-- jobi_faktury_polozky → join jobi_faktury; politika položek se navíc ptá na
-- jobi_faktury (EXISTS), takže se volání násobilo. Synteticky 24 000 faktur:
-- 644 ms → 38 ms (docs/OWNER_2_VYKON.md).
--
-- Oprávnění se NEMĚNÍ: root vidí vše, vlastník/admin servisu faktury svého
-- servisu, nikdo jiný nic. Mění se jen to, že se oba bezparametrové STABLE
-- výrazy spočítají jednou za dotaz (InitPlan) – stejný postup jako
-- 20261213090000_rls_jednou_za_dotaz.
--
-- Tabulka je v produkci (servis čte své faktury) → jedna tabulka = jedna
-- transakce, zámek nejvýš 3 s, jinak čisté selhání a opakování nasazení.
--
-- ROLLBACK:
--   alter policy jobi_faktury_cteni on public.jobi_faktury using (
--     public.je_root_owner() or exists (select 1 from public.service_memberships m
--       where m.service_id = jobi_faktury.service_id and m.user_id = auth.uid()
--         and m.role = any (array['owner', 'admin'])));
-- ============================================================================
set local lock_timeout = '3s';

alter policy jobi_faktury_cteni on public.jobi_faktury using (
  (select public.je_root_owner())
  or exists (select 1 from public.service_memberships m
              where m.service_id = jobi_faktury.service_id
                and m.user_id = (select auth.uid())
                and m.role = any (array['owner', 'admin']))
);
