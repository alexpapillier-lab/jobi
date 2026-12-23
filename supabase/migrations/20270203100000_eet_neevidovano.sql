-- EET a víc firem: platby poplatníka bez nastavené EET se neztrácejí potichu.
--
-- Nastavení EET je řádek na poplatníka (hlavní firma, firma z Nastavení →
-- Firmy, pobočka s vlastním IČO). Trigger eet_po_pohybu platbu poplatníka,
-- který řádek nemá (nebo má „Vypnuto“), mlčky přeskočí. Servis, který za
-- jednu firmu eviduje a další firmu přidal později, se tak o neevidovaných
-- tržbách nedozvěděl.
--
-- Tahle migrace nic nemění na tom, co se eviduje, a neupravuje žádný
-- existující řádek. Přidává jen čtecí funkci, ze které Pokladna ukáže
-- varování:
--
--   eet_neevidovano(p_service_id) → řádek na poplatníka, jehož platby se od
--   chvíle, kdy servis začal v jobi evidovat (nejstarší aktivni_od), měly
--   evidovat, ale tržba k nim nevznikla, protože poplatník EET nastavenou nemá.
--
-- Nepočítá se:
--   - servis, kde jobi neeviduje za nikoho (žádné varování, beze změny),
--   - poplatník s režimem „Jiný systém“ (eviduje jinde – vědomá volba),
--   - platby před zapnutím EET poplatníka (created_at < aktivni_od),
--   - stornované platby a platby, které se neevidují (eet_ma_evidovat).

create or replace function public.eet_neevidovano(p_service_id uuid)
returns table (firma_id uuid, branch_id uuid, pocet integer, castka numeric, prvni timestamptz, posledni timestamptz)
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_od timestamptz;
begin
  -- Stejná brána jako tabulky EET: člen s přístupem k pokladně, servis není vypnutý.
  if not public.pokladna_smi(p_service_id) or p_service_id = any ((select public.vypnute_servisy())::uuid[]) then
    return;
  end if;
  select min(n.aktivni_od) into v_od
    from public.eet_nastaveni n
   where n.service_id = p_service_id and n.rezim = 'jobi' and n.aktivni_od is not null;
  if v_od is null then
    return;
  end if;
  return query
    select s.firma_id, s.branch_id, count(*)::integer, sum(x.castka), min(x.created_at), max(x.created_at)
      from public.pokladna_pohyby x
      join public.pokladny p on p.id = x.pokladna_id
      cross join lateral public.eet_subjekt(x.firma_id, x.ticket_id, x.invoice_id, p.branch_id) s
      left join public.eet_nastaveni n
        on n.service_id = x.service_id and n.firma_id is not distinct from s.firma_id
       and n.branch_id is not distinct from s.branch_id
     where x.service_id = p_service_id
       and x.created_at >= v_od
       and (n.id is null or n.rezim = 'vypnuto' or (n.rezim = 'jobi' and n.aktivni_od is null))
       and public.eet_ma_evidovat(x.smer, x.druh, x.zpusob, x.kategorie, x.eet_evidovat, coalesce(n.dysko_evidovat, true))
       and not exists (select 1 from public.eet_trzby t where t.pohyb_id = x.id)
       and not exists (select 1 from public.pokladna_pohyby z where z.storno_id = x.id)
     group by s.firma_id, s.branch_id;
end;
$$;
revoke all on function public.eet_neevidovano(uuid) from public, anon;
grant execute on function public.eet_neevidovano(uuid) to authenticated;
comment on function public.eet_neevidovano(uuid) is 'Poplatníci servisu (firma / pobočka s IČO / hlavní firma), jejichž platby se od zapnutí EET v servisu neevidovaly, protože EET nastavenou nemají. Jen čte; pro varování v Pokladně.';
