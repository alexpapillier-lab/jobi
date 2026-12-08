-- Rollback migrace 20261217100000_pripominky_servisu.sql (E5).
-- POZOR: smaže všechny naplánované i odeslané připomínky servisu.
drop function if exists public.pripominka_zrusit(uuid);
drop function if exists public.pripominka_ulozit(uuid, date, text, text);
drop function if exists public.pripominka_klic(public.tickets);
drop table if exists public.pripominky_servisu;
