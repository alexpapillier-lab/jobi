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

-- 1) vypnute_servisy() jednou za dotaz ve všech politikách schématu public.
do $$
declare
  r record;
  v_using text;
  v_check text;
  v_sql text;
  v_pocet int := 0;
begin
  for r in
    select n.nspname, c.relname, p.polname,
           pg_get_expr(p.polqual, p.polrelid) as qual,
           pg_get_expr(p.polwithcheck, p.polrelid) as chk
      from pg_policy p
      join pg_class c on c.oid = p.polrelid
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and (coalesce(pg_get_expr(p.polqual, p.polrelid), '') like '%vypnute_servisy()%'
         or coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') like '%vypnute_servisy()%')
  loop
    v_using := replace(r.qual, 'vypnute_servisy()', '(( SELECT public.vypnute_servisy()))::uuid[]');
    v_check := replace(r.chk, 'vypnute_servisy()', '(( SELECT public.vypnute_servisy()))::uuid[]');
    v_sql := format('alter policy %I on %I.%I', r.polname, r.nspname, r.relname);
    if v_using is not null then v_sql := v_sql || format(' using (%s)', v_using); end if;
    if v_check is not null then v_sql := v_sql || format(' with check (%s)', v_check); end if;
    execute v_sql;
    v_pocet := v_pocet + 1;
  end loop;
  raise notice 'vypnute_servisy() jednou za dotaz: % politik', v_pocet;
end;
$$;

-- 2) Rychlá cesta poboček pro čtení.
alter policy tickets_jen_vlastni_pobocka on public.tickets
  using (
    service_id = any ((select public.servisy_bez_omezeni_pobocek())::uuid[])
    or public.zakazka_viditelna_podle_mista(service_id, branch_id, location_branch_id)
  );

alter policy warranty_claims_jen_vlastni_pobocka on public.warranty_claims
  using (
    service_id = any ((select public.servisy_bez_omezeni_pobocek())::uuid[])
    or public.pobocka_povolena(service_id, branch_id)
  );

alter policy invoices_jen_vlastni_pobocka on public.invoices
  using (
    service_id = any ((select public.servisy_bez_omezeni_pobocek())::uuid[])
    or public.pobocka_povolena(service_id, branch_id)
  );

-- Pojistka: po migraci nesmí žádná politika ve public volat vypnute_servisy()
-- po řádcích (bez SELECT kolem).
do $$
begin
  if exists (
    select 1 from pg_policy p join pg_class c on c.oid = p.polrelid
     where c.relnamespace = 'public'::regnamespace
       and (regexp_replace(coalesce(pg_get_expr(p.polqual, p.polrelid), '') || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''),
                           'SELECT (public\.)?vypnute_servisy\(\)', '', 'g') like '%vypnute_servisy()%')
  ) then
    raise exception 'Některá politika pořád volá vypnute_servisy() po řádcích.';
  end if;
end;
$$;
