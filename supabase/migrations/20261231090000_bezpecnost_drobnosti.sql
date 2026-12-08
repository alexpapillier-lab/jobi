-- ════════════════════════════════════════════════════════════════════════
-- Bezpečnostní test 8. 12. 2026 – drobnosti v úložišti a pomocných funkcích
-- ════════════════════════════════════════════════════════════════════════
--
-- 1) diagnostic-photos: bucket je v produkci neveřejný od přepnutí podle
--    docs/BEZPECNOST_FOTKY.md (scripts/fotky-neverejny-bucket.sql). Migrace to
--    zapisuje i do historie, aby nové prostředí (staging, lokál, CI) nevzniklo
--    s veřejným bucketem. V produkci nic nemění.
-- 2) product-images: bucket zůstává veřejný (obrázky produktů jsou na webu
--    servisu), ale výpis obsahu přes API (SELECT politika) dostal kdokoli,
--    i bez přihlášení. Nově jen člen servisu ve složce svého servisu.
--    Veřejné odkazy (/object/public/…) RLS neřeší, takže fungují dál.
-- 3) has_capability, has_any_capability, chat_je_clen: přihlášený uživatel
--    mohl přes RPC zjišťovat členství a oprávnění libovolných lidí v
--    libovolných servisech (stačilo znát UUID). Nově se smí ptát jen na sebe
--    nebo na servis, jehož je sám členem. Volání bez JWT (service_role,
--    cron) a všechna volání z politik a RPC (vždy s auth.uid() nebo
--    v rámci vlastního servisu) fungují beze změny. Těla jsou kopie
--    aktuálních definic z produkce, přibyla jen kontrola volajícího.

update storage.buckets set public = false where id = 'diagnostic-photos' and public;

drop policy if exists "product_images_select" on storage.objects;
create policy "product_images_select"
on storage.objects for select
to authenticated
using (
  bucket_id = 'product-images'
  and (storage.foldername(name))[1] in (
    select m.service_id::text from public.service_memberships m where m.user_id = auth.uid()
  )
);

CREATE OR REPLACE FUNCTION public.has_capability(p_service_id uuid, p_user_id uuid, p_capability text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role TEXT;
  v_capabilities_jsonb JSONB;
  v_capability_value BOOLEAN;
BEGIN
  -- Bezpečnost (test 8. 12. 2026): přihlášený se smí ptát jen na sebe, nebo
  -- na servis, jehož je sám členem. Bez přihlášení (service_role, cron,
  -- triggery bez JWT) beze změny.
  IF auth.uid() IS NOT NULL AND p_user_id IS DISTINCT FROM auth.uid() AND NOT EXISTS (
    SELECT 1 FROM public.service_memberships c WHERE c.service_id = p_service_id AND c.user_id = auth.uid()
  ) THEN
    RETURN FALSE;
  END IF;

  -- Get user's role and capabilities for the service
  SELECT role, capabilities INTO v_role, v_capabilities_jsonb
  FROM public.service_memberships
  WHERE service_id = p_service_id
    AND user_id = p_user_id;
  
  -- If user is not a member, return false
  IF v_role IS NULL THEN
    RETURN FALSE;
  END IF;
  
  -- Owner and admin have all capabilities implicitly
  IF v_role IN ('owner', 'admin') THEN
    RETURN TRUE;
  END IF;
  
  -- For members, check capabilities JSONB
  -- Missing key or null value => false
  -- Explicit true => true
  -- Explicit false => false
  v_capability_value := COALESCE(
    (v_capabilities_jsonb->>p_capability)::boolean,
    FALSE
  );
  
  RETURN v_capability_value;
END;
$function$;

CREATE OR REPLACE FUNCTION public.has_any_capability(p_service_id uuid, p_user_id uuid, p_capabilities text[])
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role TEXT;
  v_capabilities_jsonb JSONB;
  v_capability TEXT;
  v_has_any BOOLEAN := FALSE;
BEGIN
  -- Bezpečnost (test 8. 12. 2026): přihlášený se smí ptát jen na sebe, nebo
  -- na servis, jehož je sám členem. Bez přihlášení (service_role, cron,
  -- triggery bez JWT) beze změny.
  IF auth.uid() IS NOT NULL AND p_user_id IS DISTINCT FROM auth.uid() AND NOT EXISTS (
    SELECT 1 FROM public.service_memberships c WHERE c.service_id = p_service_id AND c.user_id = auth.uid()
  ) THEN
    RETURN FALSE;
  END IF;

  -- Get user's role and capabilities for the service
  SELECT role, capabilities INTO v_role, v_capabilities_jsonb
  FROM public.service_memberships
  WHERE service_id = p_service_id
    AND user_id = p_user_id;
  
  -- If user is not a member, return false
  IF v_role IS NULL THEN
    RETURN FALSE;
  END IF;
  
  -- Owner and admin have all capabilities implicitly
  IF v_role IN ('owner', 'admin') THEN
    RETURN TRUE;
  END IF;
  
  -- For members, check if at least one capability in the array is true
  FOREACH v_capability IN ARRAY p_capabilities
  LOOP
    IF COALESCE(
      (v_capabilities_jsonb->>v_capability)::boolean,
      FALSE
    ) = TRUE THEN
      v_has_any := TRUE;
      EXIT; -- Early exit if any capability is true
    END IF;
  END LOOP;
  
  RETURN v_has_any;
END;
$function$;

CREATE OR REPLACE FUNCTION public.chat_je_clen(p_service_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  -- Bezpečnost (test 8. 12. 2026): přihlášený se smí ptát jen na sebe, nebo
  -- na servis, jehož je sám členem; bez přihlášení (service_role) beze změny.
  select p_user_id is not null
     and (auth.uid() is null or p_user_id = auth.uid() or exists (
           select 1 from public.service_memberships c where c.service_id = p_service_id and c.user_id = auth.uid()))
     and exists (
    select 1
      from public.service_memberships m
     where m.service_id = p_service_id
       and m.user_id = p_user_id
       and m.skryty = false
  );
$function$;
