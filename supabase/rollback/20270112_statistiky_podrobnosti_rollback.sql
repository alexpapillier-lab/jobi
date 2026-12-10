-- Rollback migrace 20270112130000_statistiky_podrobnosti_clenove.sql.
-- Migrace jen přidala funkce (žádná data, žádné změny existujících funkcí),
-- takže stačí je zahodit. Stránka Statistiky pak sekce Díly, Doba opravy
-- a Členové ukáže jako nedostupné; heatmapa se vrátí k výpočtu v prohlížeči
-- jen po nasazení starší verze webu.
drop function if exists public.statistiky_clenove(uuid[], timestamptz, timestamptz, uuid, timestamptz, timestamptz);
drop function if exists public.statistiky_podrobnosti(uuid[], timestamptz, timestamptz, uuid, text, text, integer, integer, text);
drop function if exists public._statistiky_pobocky(uuid[], uuid);
drop function if exists public._statistiky_zakazky(uuid[], uuid[], timestamptz);
