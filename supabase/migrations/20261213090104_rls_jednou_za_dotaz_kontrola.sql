-- RLS jednou za dotaz: závěrečná kontrola (popis: 20261213090000).
-- Nezamyká tabulky – jen čte katalog. Když něco zbylo (tabulka, která v seznamu
-- 090001–090103 chybí), selže a nic nezmění; převod se pak doplní novou migrací.
do $$
declare
  v_zbylo text;
begin
  select string_agg(c.relname || '.' || p.polname, ', ') into v_zbylo
    from pg_policy p join pg_class c on c.oid = p.polrelid
   where c.relnamespace = 'public'::regnamespace
     and regexp_replace(coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''),
                        'SELECT (public\.)?vypnute_servisy\(\)', '', 'g') ~ '(public\.)?vypnute_servisy\(\)';
  if v_zbylo is not null then
    raise exception 'Politiky pořád volají vypnute_servisy() po řádcích: %', v_zbylo;
  end if;
  if (select count(*) from pg_policy
       where polname in ('tickets_jen_vlastni_pobocka', 'warranty_claims_jen_vlastni_pobocka', 'invoices_jen_vlastni_pobocka')
         and pg_get_expr(polqual, polrelid) like '%servisy_bez_omezeni_pobocek%') <> 3 then
    raise exception 'Rychlá cesta poboček chybí u některé ze tří politik.';
  end if;
end;
$$;

drop function if exists public.rls_jednou_za_dotaz_prevod(text);
