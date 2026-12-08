-- ════════════════════════════════════════════════════════════════════════
-- RLS: kontroly servisu a pobočky jednou za dotaz, ne za každý řádek
-- (7. 12. 2026, větev vykon/optimalizace – docs/ZATEZ.md, oddíl 8)
-- ════════════════════════════════════════════════════════════════════════
--
-- PROČ
--
-- Seznam zakázek se načítá po stránkách (offset/limit). Pod RLS databáze
-- u každé stránky prošla VŠECHNY zakázky servisu a u každé zavolala:
--   - vypnute_servisy()                 (politiky *_jen_zapnuty_servis),
--   - zakazka_viditelna_podle_mista()   → pobocka_povolena() → pobocka_povolena_pro()
--     (dotaz do service_memberships v PL/pgSQL; politika *_jen_vlastni_pobocka).
-- Lokálně (Postgres 17, 50 000 zakázek, člen = vlastník) to bylo 383 ms na
-- stránku po 1 000 řádcích a celý seznam 50 stránek ≈ 18 s času databáze;
-- na malé instanci Supabase násobně víc. Odtud 11 s na celý seznam
-- u 10 000 zakázek v E2E servisu.
--
-- ROZDĚLENÍ (oprava po deadlocku při nasazení 7. 12. 2026, run 47843296985)
--
-- Původně jedna transakce převedla smyčkou politiky všech 63 tabulek. ALTER
-- POLICY bere AccessExclusiveLock a drží ho do COMMIT, takže migrace postupně
-- držela zámky na desítkách tabulek; aplikační transakce, která zamkla dvě
-- z nich v opačném pořadí (objednávka skladu → FK na produkty), skončila
-- s migrací v deadlocku a celá migrace se vrátila.
--
-- Teď:
--   20261213090000          funkce + pomocná funkce převodu (žádný zámek tabulky)
--   20261213090001…090103   jedna tabulka = jeden soubor = jedna transakce,
--                           `set local lock_timeout = '3s'`. Migrace tak nikdy
--                           nedrží zámek na dvou tabulkách → deadlock s aplikací
--                           nemůže vzniknout; když zámek do 3 s nedostane,
--                           skončí čistě (lock timeout) a nasazení se zopakuje.
--   20261213090104          kontrola, že nic nezbylo; pomocná funkce se smaže.
--
-- Převod je sémanticky ekvivalentní (jen kdy se výraz vyhodnotí), takže
-- oprávnění jsou stejná v každém mezistavu – ověřuje to test po každém kroku
-- (scripts/test-migrace-na-cisto.sh, supabase/tests/rls_migrace_soubeh.sh).
-- Opakovatelné: převádí se jen politika, ve které po odečtení převedeného
-- tvaru zbylo holé volání; druhé spuštění nic nezmění.
--
-- CO SE MĚNÍ – JEN KDY SE PRAVIDLO VYHODNOTÍ, NE CO ŘÍKÁ
--
-- 1) Všude, kde politika volá vypnute_servisy(), se volání obalí do
--    (select …) – Postgres ho spočítá jednou za dotaz (InitPlan). Funkce je
--    bez parametrů a STABLE, takže v rámci dotazu vrací pořád totéž.
--    Politiky se upraví smyčkou: nahradí se jen přesný text volání.
--
-- 2) Rychlá cesta poboček pro SELECT nad tickets, warranty_claims a
--    invoices: servisy_bez_omezeni_pobocek() vrátí servisy, kde
--    pobocka_povolena_pro() pro přihlášeného vrací true pro JAKOUKOLI
--    pobočku – vlastník a admin, nebo člen bez množiny poboček a bez
--    „branch_only“. Přesně stejné podmínky jako v pobocka_povolena_pro():
--        role in (owner, admin)                                → true
--        branch_ids is not null                                → omezený
--        capabilities.branch_only = 'true'                     → omezený
--        jinak                                                 → true
--    U těchto servisů se drahá funkce po řádcích už nevolá; ostatní (člen
--    s omezenými pobočkami, service_role bez auth.uid()) jdou původní cestou.
--    Zápisové politiky (insert/update/delete) se nemění – zapisuje se po
--    jednom řádku a cena tam nehraje roli.
--
-- Výsledek lokálně: 383 ms → 34 ms na stránku, viditelných řádků stejně.
-- Test: supabase/tests/rls_jednou_za_dotaz.sql (stejné řádky pro vlastníka,
-- omezeného člena, pozastaveného člena a vypnutý servis).

create or replace function public.servisy_bez_omezeni_pobocek()
returns uuid[]
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select coalesce(array_agg(m.service_id), '{}')
    from public.service_memberships m
   where m.user_id = auth.uid()
     and (
       m.role in ('owner', 'admin')
       or (m.branch_ids is null and coalesce(m.capabilities ->> 'branch_only', 'false') <> 'true')
     );
$$;

revoke all on function public.servisy_bez_omezeni_pobocek() from public, anon;
grant execute on function public.servisy_bez_omezeni_pobocek() to authenticated, service_role;

comment on function public.servisy_bez_omezeni_pobocek() is
  'Servisy, kde přihlášený vidí všechny pobočky (stejná pravidla jako pobocka_povolena_pro). Rychlá cesta RLS – volá se jednou za dotaz.';

-- Pomocná funkce převodu jedné tabulky (volají ji soubory 090001–090103,
-- smaže ji 090104). Jen pro migrace: nikdo jiný ji spustit nesmí.
create or replace function public.rls_jednou_za_dotaz_prevod(p_tabulka text)
returns int
language plpgsql
set search_path = pg_catalog, public
as $fn$
declare
  v_rel regclass := to_regclass(format('public.%I', p_tabulka));
  r record;
  v_using text;
  v_check text;
  v_sql text;
  v_pocet int := 0;
  -- Převedený tvar: „SELECT vypnute_servisy()“ (s public. i bez).
  c_prevedene constant text := 'SELECT (public\.)?vypnute_servisy\(\)';
  c_hole constant text := '(public\.)?vypnute_servisy\(\)';
begin
  if v_rel is null then
    raise notice 'RLS jednou za dotaz: tabulka % neexistuje, přeskočeno', p_tabulka;
    return 0;
  end if;
  for r in
    select p.polname,
           pg_get_expr(p.polqual, p.polrelid) as qual,
           pg_get_expr(p.polwithcheck, p.polrelid) as chk
      from pg_policy p
     where p.polrelid = v_rel
  loop
    -- Jen politiky, ve kterých po odečtení převedeného tvaru zbylo holé
    -- volání (opakované spuštění tak nic nezdvojí).
    continue when regexp_replace(coalesce(r.qual, '') || ' ' || coalesce(r.chk, ''), c_prevedene, '', 'g') !~ c_hole;
    -- Převedená volání se schovají pod značku, obalí se jen holá.
    v_using := replace(regexp_replace(regexp_replace(r.qual, c_prevedene, 'SELECT §VS§', 'g'), c_hole, '(( SELECT public.vypnute_servisy()))::uuid[]', 'g'), '§VS§', 'public.vypnute_servisy()');
    v_check := replace(regexp_replace(regexp_replace(r.chk, c_prevedene, 'SELECT §VS§', 'g'), c_hole, '(( SELECT public.vypnute_servisy()))::uuid[]', 'g'), '§VS§', 'public.vypnute_servisy()');
    v_sql := format('alter policy %I on %s', r.polname, v_rel);
    if v_using is not null then v_sql := v_sql || format(' using (%s)', v_using); end if;
    if v_check is not null then v_sql := v_sql || format(' with check (%s)', v_check); end if;
    execute v_sql;
    v_pocet := v_pocet + 1;
  end loop;
  raise notice 'RLS jednou za dotaz: % – % politik', p_tabulka, v_pocet;
  return v_pocet;
end;
$fn$;

revoke all on function public.rls_jednou_za_dotaz_prevod(text) from public, anon, authenticated;
