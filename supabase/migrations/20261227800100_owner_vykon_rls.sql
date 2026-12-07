-- ============================================================================
-- Owner 2.0, bod 34 – RLS tabulek Owneru: je_root_owner() jednou za dotaz
-- ============================================================================
--
-- PROČ: politiky `using (je_root_owner())` volají funkci pro KAŽDÝ řádek.
-- je_root_owner() je security definer se `set search_path`, takže se neinlinuje
-- a každé volání přepíná GUC (~19 µs/řádek). Owner čte tyto tabulky hromadně
-- přímo přes PostgREST (Ekonomika: náklady do 20 000 řádků, položky provizí do
-- 50 000, CRM, audit). Synteticky (docs/OWNER_2_VYKON.md): 3 400 položek provizí
-- 65 ms → 1,1 ms; při 90 000 řádcích ~1,7 s → ~25 ms.
--
-- CO SE MĚNÍ – JEN KDY SE PRAVIDLO VYHODNOTÍ, NE CO ŘÍKÁ: výraz přesně
-- `je_root_owner()` se nahradí `(select je_root_owner())` (InitPlan = jednou
-- za dotaz). Funkce je bez parametrů a STABLE, v rámci dotazu vrací totéž.
-- Stejný postup jako 20261213090000_rls_jednou_za_dotaz (tam pro vypnute_servisy()).
-- Převádí se jen politika, jejíž USING / WITH CHECK je PŘESNĚ to jedno volání;
-- složitější politiky (např. jobi_faktury „root NEBO člen“) se nemění.
--
-- ROZSAH: jen tabulky z migrací Owner 2.0 (20261218…–20261224…), které zatím
-- nejsou v produkci a běžná aplikace je nečte. Produkční provize_polozky má
-- vlastní migraci 20261227800200 (jedna tabulka = jedna transakce).
--
-- ZÁMKY: ALTER POLICY bere AccessExclusiveLock na tabulku do konce transakce.
-- Do těchto tabulek zapisuje jen Owner (a telemetrie clen_aktivita /
-- onboarding_kroky, až bude zapnutá). `lock_timeout = 3s`: když zámek nedostane,
-- migrace čistě skončí a nasazení se zopakuje (lekce z deadlocku 7. 12. 2026).
-- Opakovatelné: druhé spuštění nic nenajde.
--
-- ROLLBACK (migrace vpřed): pro každou politiku
--   alter policy <název> on public.<tabulka> using (public.je_root_owner()) [with check (…)];
-- (oprávnění jsou v obou tvarech totožná, liší se jen rychlost).
-- ============================================================================
set local lock_timeout = '3s';

do $$
declare
  r record;
  v_holy constant text := '^\(?(public\.)?je_root_owner\(\)\)?$';
  v_using text;
  v_check text;
begin
  for r in
    select c.relname as tabulka, p.polname as politika,
           pg_get_expr(p.polqual, p.polrelid) as q, pg_get_expr(p.polwithcheck, p.polrelid) as w
      from pg_policy p join pg_class c on c.oid = p.polrelid
     where c.relnamespace = 'public'::regnamespace
       and c.relname = any (array[
         'clen_aktivita', 'onboarding_kroky',
         'crm_kontakty', 'crm_poznamky', 'crm_prilezitosti', 'crm_ukoly', 'crm_zajemci', 'crm_zakaznici',
         'feedback_audit', 'feedback_pozadavky', 'feedback_zdroje',
         'naklady', 'naklady_audit', 'naklady_dodavatele', 'naklady_kategorie', 'naklady_pravidelne', 'naklady_sazby',
         'owner_audit', 'oznameni_prijemci',
         'platby_audit', 'platby_casti', 'platby_ceny', 'provize_prijmy', 'jobi_faktury_rozpis'])
     order by c.relname, p.polname
  loop
    v_using := case when r.q ~ v_holy then '(select public.je_root_owner())' end;
    v_check := case when r.w ~ v_holy then '(select public.je_root_owner())' end;
    -- Politika, kde jedna část je holé volání a druhá něco jiného, se nemění celá.
    if (r.q is not null and v_using is null) or (r.w is not null and v_check is null) or (v_using is null and v_check is null) then
      continue;
    end if;
    execute format('alter policy %I on public.%I', r.politika, r.tabulka)
         || coalesce(' using (' || v_using || ')', '')
         || coalesce(' with check (' || v_check || ')', '');
  end loop;
end;
$$;
