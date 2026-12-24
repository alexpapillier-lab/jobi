-- ════════════════════════════════════════════════════════════════════════
-- RLS: členství v servisu jednou za dotaz – zákazníci a další seznamy
-- (navazuje na 20261231200000, kde je totéž pro tickets a warranty_claims)
-- ════════════════════════════════════════════════════════════════════════
--
-- PROČ: čtecí politika `exists (select 1 from service_memberships m where
-- m.service_id = <tabulka>.service_id and m.user_id = auth.uid())` je
-- korelovaný poddotaz – Postgres ho spustí pro každý řádek a v něm znovu RLS
-- tabulky service_memberships. Hledání zákazníka (ilike) tak v produkci trvalo
-- v průměru přes 1 s, protože se členství ověřovalo u každého zákazníka zvlášť.
--
-- MĚNÍ SE JEN TO, KDY SE PRAVIDLO VYHODNOTÍ, NE CO ŘÍKÁ. Řádek je vidět právě
-- když má přihlášený členství v jeho servisu; service_id null → nevidí. Ostatní
-- (omezující) politiky ani zápisové politiky se nemění. Shodu viditelných řádků
-- hlídá supabase/tests/rls_clenstvi_seznamy.sql.
--
-- ROZDĚLENÍ: jedna tabulka = jeden soubor = jedna transakce s lock_timeout 3 s
-- (ALTER POLICY bere AccessExclusiveLock; při čekání migrace čistě skončí).
--
-- NÁVRAT: alter policy <politika> on public.<tabulka> using (exists (
--   select 1 from public.service_memberships m
--    where m.service_id = <tabulka>.service_id and m.user_id = auth.uid()));
--   u web_objednavky navíc `and public.pobocka_povolena(service_id, branch_id)`.

set local lock_timeout = '3s';

alter policy customers_select on public.customers using (
  service_id in (
    select m.service_id
      from public.service_memberships m
     where m.user_id = (select auth.uid())
  )
);
