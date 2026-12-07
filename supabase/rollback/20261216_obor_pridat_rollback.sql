-- Rollback migrace 20261216100000_obor_pridat.sql. Data se nemění
-- (přidané stavy a nastavení zůstanou), jen zmizí obě funkce.
begin;
drop function if exists public.obor_pridat(uuid, text, jsonb, jsonb);
drop function if exists public.nastaveni_otisk(uuid);
commit;
