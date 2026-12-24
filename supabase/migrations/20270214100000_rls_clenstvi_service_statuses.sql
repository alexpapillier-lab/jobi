-- RLS: členství jednou za dotaz – service_statuses. Popis, shoda a návrat: 20270213100000.
--
-- Druhá dávka: číselníky a malé tabulky, které se čtou nebo připojují nejčastěji.
-- service_statuses se připojuje k zakázkám (statistiky, návrh termínu); databáze
-- pak pravidlo ověřovala pro každou zakázku znovu. V produkci tvořilo téměř celé
-- 2 s, které návrhu termínu zbyly po první dávce.

set local lock_timeout = '3s';

alter policy service_statuses_select_by_membership on public.service_statuses using (
  service_id in (
    select m.service_id
      from public.service_memberships m
     where m.user_id = (select auth.uid())
  )
);
