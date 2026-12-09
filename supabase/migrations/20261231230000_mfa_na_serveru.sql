-- Dvoufázové ověření vynucené na serveru (krok 1 z docs/DVOUFAZOVE_OVERENI.md).
--
-- Do teď hlídala 2FA jen aplikace: kdo má ověřený TOTP faktor, dostal po
-- heslu relaci aal1 a aplikace ho nepustila dál – ale s tím tokenem šlo přímo
-- přes API číst i zapisovat. Teď platí na serveru: kdo má ověřený faktor,
-- smí k datům jen s relací aal2 (po zadání kódu). Účty bez faktoru beze změny.
--
-- Kde se to hlídá (centrálně, ne v každé politice):
--   1. public._mfa_splneno() – jediné pravidlo.
--   2. servisy_kde_smim_pracovat() – zdroj čtecích politik (~200) i zápisové
--      brány _brana_zapisu / _smim_pracovat_v. Pro relaci aal1 s faktorem vrací
--      prázdný seznam: nevidí žádný servis a nic nezapíše.
--   3. je_root_owner() – root owner obchází zápisovou bránu a má ~80 politik.
--   4. PostgREST db_pre_request – každý REST dotaz a každé RPC (i SECURITY
--      DEFINER funkce, které si oprávnění ověřují samy) projde napřed
--      _pred_pozadavkem(). Relace aal1 s faktorem dostane HTTP 403.
--   5. Kanály mimo PostgREST: Realtime čte RLS tabulek v publikaci
--      supabase_realtime, Storage RLS storage.objects. Na ty tabulky (a na
--      service_memberships, přes kterou jde většina EXISTS v politikách) jde
--      jedna restriktivní politika „mfa_vyzadovano“.
-- Edge funkce kontrolují aal samy (_shared/pristup.ts: mfaChybi).
--
-- Výkon: _mfa_splneno() je STABLE a v politikách se volá jako
-- (select public._mfa_splneno()) – Postgres ji spočítá jednou za dotaz.
-- Relace aal2, anon, service_role a cron se vrací bez dotazu do auth;
-- ostatní jedním indexovaným dotazem do auth.mfa_factors (user_id).

-- ─────────────────────────────────────────────────────────────────────
-- 1. Pravidlo
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._mfa_splneno()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
BEGIN
  -- Bez JWT (cron, migrace, backend), anon a service_role: pravidlo se netýká.
  IF coalesce(auth.role(), '') <> 'authenticated' THEN
    RETURN true;
  END IF;
  IF coalesce(auth.jwt() ->> 'aal', '') = 'aal2' THEN
    RETURN true;
  END IF;
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RETURN true;
  END IF;
  RETURN NOT EXISTS (
    SELECT 1 FROM auth.mfa_factors f
     WHERE f.user_id = v_uid AND f.status = 'verified'
  );
END;
$$;

COMMENT ON FUNCTION public._mfa_splneno() IS
  'true = relace smí k datům: uživatel nemá ověřený MFA faktor, nebo je relace aal2. Bez JWT, anon a service_role vždy true.';

REVOKE ALL ON FUNCTION public._mfa_splneno() FROM public;
GRANT EXECUTE ON FUNCTION public._mfa_splneno() TO anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────
-- 2. Servisy, kde smím pracovat (čtení i zápisová brána)
--    Tělo beze změny z 20261208110000_tarify_doplneni.sql, jen podmínka MFA.
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.servisy_kde_smim_pracovat()
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  select coalesce(array_agg(m.service_id), '{}')
    from public.service_memberships m
    join public.services s on s.id = m.service_id
   where public._mfa_splneno()
     and m.user_id = auth.uid()
     and s.active
     and not m.pozastaveno
     and exists (
       select 1 from public.service_entitlements e
        where e.service_id = m.service_id
          and e.module = 'access'
          and e.active
          and (e.valid_until is null or e.valid_until > now())
     )
     and (public.je_root_owner_id(m.user_id) or public.servis_v_limitu(m.service_id));
$$;

-- ─────────────────────────────────────────────────────────────────────
-- 3. Root owner jen s druhým faktorem (pokud ho má)
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.je_root_owner()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  select auth.uid() is not null
     and auth.uid() = public.root_owner_id()
     and public._mfa_splneno();
$$;

-- ─────────────────────────────────────────────────────────────────────
-- 4. PostgREST: kontrola před každým požadavkem (REST i RPC)
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._pred_pozadavkem()
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public._mfa_splneno() THEN
    -- PT403 → PostgREST odpoví HTTP 403. Schválně ne 42501: fronta zápisů
    -- (src/lib/frontaZapisu.ts) bere 42501 jako trvalou chybu a zápis by
    -- „zasekla“. Takhle ho zopakuje a po zadání kódu (aal2) projde.
    -- Aplikace relaci aal1 s faktorem jinak nepoužívá (AuthProvider ji
    -- schová za výzvu ke kódu).
    RAISE EXCEPTION 'Účet má zapnuté dvoufázové ověření. Přihlaste se znovu a zadejte kód z ověřovací aplikace.'
      USING errcode = 'PT403', hint = 'mfa_required';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public._pred_pozadavkem() FROM public;
GRANT EXECUTE ON FUNCTION public._pred_pozadavkem() TO anon, authenticated, service_role;

-- Supabase dovoluje roli postgres nastavit pgrst.* na roli authenticator
-- (postup z dokumentace „db_pre_request“). Kdyby to v nějakém prostředí
-- neprošlo, migrace nespadne – ostatní vrstvy platí dál – ale vypíše
-- varování; ověření po nasazení je v popisu PR.
DO $$
BEGIN
  EXECUTE 'ALTER ROLE authenticator SET pgrst.db_pre_request = ''public._pred_pozadavkem''';
EXCEPTION WHEN insufficient_privilege OR undefined_object THEN
  RAISE WARNING 'pgrst.db_pre_request se nepodařilo nastavit (%): REST/RPC bez kontroly MFA před požadavkem', sqlerrm;
END $$;

NOTIFY pgrst, 'reload config';

-- ─────────────────────────────────────────────────────────────────────
-- 5. Kanály mimo PostgREST: Realtime a Storage (+ service_memberships)
-- ─────────────────────────────────────────────────────────────────────
-- Funkce pro tabulky přidané později (např. nová tabulka v Realtime):
--   select public._mfa_politika('public.nova_tabulka');
-- Test supabase/tests/mfa_na_serveru.sql hlídá, že ji má každá tabulka
-- v publikaci supabase_realtime.
CREATE OR REPLACE FUNCTION public._mfa_politika(p_tabulka regclass)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = p_tabulka AND polname = 'mfa_vyzadovano') THEN
    EXECUTE format('DROP POLICY mfa_vyzadovano ON %s', p_tabulka);
  END IF;
  EXECUTE format(
    'CREATE POLICY mfa_vyzadovano ON %s AS RESTRICTIVE FOR ALL TO authenticated '
    'USING ((select public._mfa_splneno())) WITH CHECK ((select public._mfa_splneno()))',
    p_tabulka);
END;
$$;

REVOKE ALL ON FUNCTION public._mfa_politika(regclass) FROM public, anon, authenticated;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT DISTINCT format('%I.%I', schemaname, tablename) AS t
      FROM pg_publication_tables
     WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
    UNION SELECT 'public.service_memberships'
  LOOP
    PERFORM public._mfa_politika(r.t::regclass);
  END LOOP;
END $$;

-- storage.objects patří roli supabase_storage_admin; v Supabase smí postgres
-- politiky na ní zakládat (dělají to i dřívější migrace Jobi).
SELECT public._mfa_politika('storage.objects');
