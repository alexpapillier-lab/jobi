-- Bezpečnost: TRUNCATE jen pro backend (rozhodnutí majitele 8. 12. 2026)
-- ============================================================================
--
-- PROČ: Supabase standardně dává rolím anon a authenticated na tabulky
-- v public všechna práva včetně TRUNCATE. TRUNCATE obchází RLS (smaže celou
-- tabulku bez ohledu na politiky). Přes REST API ho spustit nejde, klient ho
-- nepoužívá; jde o pojistku pro případ jiné díry (např. chyby v security
-- definer funkci s dynamickým SQL). Owner 2.0 už odebral TRUNCATE
-- z finančních tabulek (20261226100000_owner_bezpecnost), tady plošně.
--
-- CO: odebrat TRUNCATE rolím anon a authenticated na všech tabulkách v public
-- a totéž pro tabulky založené v budoucnu (default privileges role postgres,
-- která migrace spouští). service_role a postgres se nemění; skripty stagingu
-- běží jako postgres.
--
-- Zámky: REVOKE jen upravuje katalog (krátký zámek na pg_class), data se
-- nečtou ani nemění.
--
-- ROLLBACK:
--   grant truncate on all tables in schema public to anon, authenticated;
--   alter default privileges for role postgres in schema public grant truncate on tables to anon, authenticated;

revoke truncate on all tables in schema public from anon, authenticated;
alter default privileges for role postgres in schema public revoke truncate on tables from anon, authenticated;
