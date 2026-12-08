-- Owner 2.0, etapa 8 – opravy z bezpečnostního auditu (docs/OWNER_2_BEZPECNOST.md)
-- ============================================================================
--
-- PROČ: Globální audit (bod 32 zadání) prošel všechny migrace Owneru 2.0
-- (20261218130000 … 20261224120000). Únik dat mezi servisy ani eskalaci
-- oprávnění nenašel; našel ale zápisy bez auditní stopy a drobné nedotaženosti:
--
--   1. Číselníky a nastavení Ekonomiky (naklady_kategorie včetně rozpočtových
--      limitů, naklady_dodavatele, naklady_pravidelne, naklady_sazby – ty jdou
--      i smazat) a přijaté provize (provize_prijmy) zapisuje majitel přímo přes
--      REST. Samotné náklady mají naklady_audit, tyhle tabulky žádný audit
--      neměly – změna sazby nebo zrušení provize nenechala stopu „kdo a kdy“.
--      → AFTER trigger zapisuje každou změnu do Owner Audit Trail (owner_audit)
--        přes interní owner_audit_zapis; hodnoty jdou přes filtr tajemství.
--   2. created_by u nákladů, šablon a přijatých provizí se nevyplňoval (klient
--      ho neposílá) → výchozí hodnota auth.uid().
--   3. Telemetrie a čtečka feature flagů ověřovaly členství, ale ne
--      pozastavení: pozastavený člen mohl dál zapisovat „aktivitu“ servisu
--      a číst seznam zapnutých flagů. → kontrola pozastaveno = false
--      (stejně jako u oznámení v _oznameni_pro_clena).
--   4. Triggerové funkce s security definer měly EXECUTE pro anon/authenticated
--      (výchozí grant PUBLIC). Přímo spustit nejdou („trigger functions can
--      only be called as triggers“), ale zásada je REVOKE všude → odebráno.
--      Triggery se tím nemění (EXECUTE se ověřuje jen při CREATE TRIGGER).
--   5. Starší finanční tabulky (platby, provize, fakturace) měly pro
--      authenticated TRUNCATE, které RLS neomezuje. Přes REST nedosažitelné,
--      ale zbytečné → odebráno (obrana do hloubky).
--
-- Migrace Owneru 2.0 zatím nejsou v produkci; opravy jsou přesto v samostatné
-- migraci, aby šly zkontrolovat a vrátit odděleně od jednotlivých proudů.
--
-- ROLLBACK:
--   drop trigger if exists owner_audit_zmena on public.naklady_kategorie;
--   drop trigger if exists owner_audit_zmena on public.naklady_dodavatele;
--   drop trigger if exists owner_audit_zmena on public.naklady_pravidelne;
--   drop trigger if exists owner_audit_zmena on public.naklady_sazby;
--   drop trigger if exists owner_audit_zmena on public.provize_prijmy;
--   drop function if exists public._owner_audit_tabulky();
--   alter table public.naklady alter column created_by drop default;
--   alter table public.naklady_pravidelne alter column created_by drop default;
--   alter table public.provize_prijmy alter column created_by drop default;
--   (funkce z bodu 3 vrátit z 20261218140000_owner_telemetrie.sql a 20261223100000_owner_provoz.sql)

-- ── 1. Audit přímých zápisů do Ekonomiky ───────────────────────────────────
create or replace function public._owner_audit_tabulky()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stare jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_nove jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_radek jsonb := coalesce(v_nove, v_stare);
  v_id text;
  v_akce text;
  v_puvodni jsonb;
  v_zmenene jsonb;
begin
  -- Klíč záznamu: id, u sazeb klic + platnost_od (složený primární klíč).
  v_id := coalesce(v_radek ->> 'id', (v_radek ->> 'klic') || '@' || (v_radek ->> 'platnost_od'));
  if tg_op = 'INSERT' then
    v_akce := 'vytvoren';
  elsif tg_op = 'DELETE' then
    v_akce := 'smazan';
  else
    -- Jen změněná pole (bez updated_at); beze změny se nic nezapisuje.
    select coalesce(jsonb_object_agg(k, v_stare -> k), '{}'::jsonb), coalesce(jsonb_object_agg(k, v_nove -> k), '{}'::jsonb)
      into v_puvodni, v_zmenene
      from jsonb_object_keys(v_nove) k
     where k <> 'updated_at' and (v_stare -> k) is distinct from (v_nove -> k);
    if v_zmenene = '{}'::jsonb then return null; end if;
    v_stare := v_puvodni;
    v_nove := v_zmenene;
    v_akce := case
      when tg_table_name = 'provize_prijmy' and v_zmenene ? 'zruseno_at' then 'zrusen'
      else 'zmenen' end;
  end if;
  perform public.owner_audit_zapis(
    case when v_radek ->> 'service_id' ~ '^[0-9a-f-]{36}$' then (v_radek ->> 'service_id')::uuid end,
    null::uuid, tg_table_name, left(v_id, 100), v_akce, v_stare, v_nove,
    case when tg_table_name = 'provize_prijmy' then v_radek ->> 'zruseno_duvod' end,
    null::text, false, null::bigint);
  return null;
end $$;
revoke all on function public._owner_audit_tabulky() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['naklady_kategorie', 'naklady_dodavatele', 'naklady_pravidelne', 'naklady_sazby', 'provize_prijmy'] loop
    execute format('drop trigger if exists owner_audit_zmena on public.%I', t);
    execute format('create trigger owner_audit_zmena after insert or update or delete on public.%I for each row execute function public._owner_audit_tabulky()', t);
  end loop;
end $$;

-- ── 2. Kdo záznam založil ──────────────────────────────────────────────────
alter table public.naklady alter column created_by set default auth.uid();
alter table public.naklady_pravidelne alter column created_by set default auth.uid();
alter table public.provize_prijmy alter column created_by set default auth.uid();

-- ── 3. Pozastavený člen nepíše telemetrii a nečte flagy ────────────────────
create or replace function public.telemetrie_aktivita(p_service_id uuid, p_platforma text, p_verze text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_den date := (now() at time zone 'Europe/Prague')::date;
  v_platforma text := case when p_platforma in ('web', 'macos', 'windows', 'ios', 'android') then p_platforma else 'unknown' end;
  v_verze text := nullif(left(coalesce(p_verze, ''), 32), '');
begin
  if v_uid is null then return; end if;
  if not exists (select 1 from public.service_memberships m
                  where m.service_id = p_service_id and m.user_id = v_uid and m.pozastaveno is not true) then return; end if;
  -- Majitel Jobi v cizím servisu (podpora) se nepočítá jako aktivita servisu.
  if v_uid = public.root_owner_id() then return; end if;
  insert into public.clen_aktivita as a (service_id, user_id, den, platforma, verze)
  values (p_service_id, v_uid, v_den, v_platforma, v_verze)
  on conflict (service_id, user_id) do update
    set den = excluded.den, platforma = excluded.platforma, verze = excluded.verze, zmeneno_at = now()
    where a.den < excluded.den or a.verze is distinct from excluded.verze or a.platforma is distinct from excluded.platforma;
end $$;

create or replace function public.telemetrie_onboarding(p_service_id uuid, p_kroky text[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or p_kroky is null or cardinality(p_kroky) = 0 or cardinality(p_kroky) > 20 then return; end if;
  if not exists (select 1 from public.service_memberships m
                  where m.service_id = p_service_id and m.user_id = v_uid and m.pozastaveno is not true) then return; end if;
  if v_uid = public.root_owner_id() then return; end if;
  insert into public.onboarding_kroky (service_id, krok)
  select p_service_id, k from unnest(p_kroky) k
   where k in ('firma', 'zkratka', 'kontakt', 'zakazka', 'tym', 'jobidocs')
  on conflict (service_id, krok) do nothing;
end $$;

create or replace function public.feature_flagy_servisu(p_service_id uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then return '{}'; end if;
  if not (public.je_root_owner() or exists (select 1 from public.service_memberships m
            where m.service_id = p_service_id and m.user_id = auth.uid() and m.pozastaveno is not true)) then
    return '{}';
  end if;
  return coalesce((select array_agg(f.klic order by f.klic) from public.feature_flagy f
                    where f.stav <> 'vypnuto' and public._flag_zapnuty(f.klic, p_service_id)), '{}');
end $$;

revoke all on function public.telemetrie_aktivita(uuid, text, text) from public, anon;
revoke all on function public.telemetrie_onboarding(uuid, text[]) from public, anon;
revoke all on function public.feature_flagy_servisu(uuid) from public, anon;
grant execute on function public.telemetrie_aktivita(uuid, text, text) to authenticated;
grant execute on function public.telemetrie_onboarding(uuid, text[]) to authenticated;
grant execute on function public.feature_flagy_servisu(uuid) to authenticated;

-- ── 4. Triggerové funkce bez EXECUTE pro klienty ───────────────────────────
revoke all on function public._jobi_faktury_rozpis() from public, anon, authenticated;
revoke all on function public._naklady_audit() from public, anon, authenticated;
revoke all on function public._naklady_pred_zmenou() from public, anon, authenticated;
revoke all on function public._naklady_pravidelne_zmena() from public, anon, authenticated;
revoke all on function public._platby_audit() from public, anon, authenticated;
revoke all on function public._platby_casti_po_smazani() from public, anon, authenticated;
revoke all on function public._platby_ceny_snimek() from public, anon, authenticated;
revoke all on function public._provize_prijmy_zmena() from public, anon, authenticated;

-- ── 5. TRUNCATE na finančních tabulkách Owneru ─────────────────────────────
-- TRUNCATE obchází RLS. Přes REST/PostgREST spustit nejde (žádný endpoint),
-- ale starší finanční tabulky ho měly pro authenticated (výchozí granty
-- Supabase). Majitel ho nepotřebuje – mazání je vždy storno se záznamem.
do $$
declare t text;
begin
  foreach t in array array['platby', 'platby_nastaveni', 'platby_nahlaseni', 'provize_nastaveni', 'provize_polozky',
                           'provize_vyuctovani', 'jobi_fakturace', 'jobi_fakturace_audit', 'jobi_jednorazove', 'jobi_kredity',
                           'jobi_platby_prijate', 'jobi_platby_alokace', 'jobi_faktury', 'jobi_faktury_polozky',
                           'app_nastaveni', 'sms_owner_audit'] loop
    if to_regclass('public.' || t) is not null then
      execute format('revoke truncate on public.%I from public, anon, authenticated', t);
    end if;
  end loop;
end $$;
