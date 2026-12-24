-- Protokol chyb: zápis přihlášeného člověka zase projde.
--
-- Index error_logs_otisk_cas (20261227800000_owner_vykon) počítá při každém
-- zápisu public._chyba_otisk(code, message). Funkci z indexu spouští ten, kdo
-- zapisuje, a role authenticated na ni neměla právo. Databáze tak odmítla celý
-- řádek (42501) a aplikace to nepoznala, protože chyby zápisu protokolu
-- záměrně nehlásí. Od nasazení indexu se proto neuložila žádná chyba
-- přihlášeného uživatele.
--
-- Obě funkce jen počítají z předaného textu (immutable, bez přístupu
-- k tabulkám), takže právo je spustit nic nezpřístupní. Čtení protokolu se
-- nemění: běžný uživatel ho dál nepřečte (error_logs_no_select).
--
-- ROLLBACK: revoke execute on function public._chyba_otisk(text, text),
--   public._chyba_normalizace(text) from authenticated;

grant execute on function public._chyba_normalizace(text) to authenticated;
grant execute on function public._chyba_otisk(text, text) to authenticated;
