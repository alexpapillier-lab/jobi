-- Owner 2.0, etapa 5 – Customer CRM, zájemci, poznámky, úkoly, příležitosti
-- ============================================================================
--
-- PROČ: Zadání etapy 5 (body 4–7): interní CRM zákazníků Jobi (servisů),
-- evidence zájemců bez servisu s obchodní pipeline, poznámky a úkoly a ručně
-- zakládané obchodní příležitosti. Jen pro majitele Jobi – netýká se koncových
-- zákazníků jednotlivých servisů.
--
-- CO:
--   crm_zakaznici     – CRM profil servisu (1:1 se services): obchodní vztah, zdroj,
--                       první kontakt, začátek spolupráce, poslední/další kontakt,
--                       štítky, individuální podmínky, důvod ukončení
--   crm_zajemci       – firmy bez servisu; fáze pipeline, kontakt, zdroj, další krok,
--                       termín, očekávaná hodnota; volitelná vazba na založený servis
--   crm_kontakty      – kontaktní osoby (servisu nebo zájemce)
--   crm_poznamky      – poznámka / telefonát / schůzka / požadavek / technický problém /
--                       nabídka; autor a čas, připnutí
--   crm_ukoly         – interní úkoly (termín, priorita, stav, vazba)
--   crm_prilezitosti  – obchodní příležitosti s očekávaným navýšením MRR (nikdy se
--                       nezapočítává do MRR – jen evidence)
--   RPC crm_*         – jediná cesta zápisu (security definer, jen je_root_owner(),
--                       idempotentní klic, každá změna do owner_audit)
--   owner_audit_vrat  – vrácení změny CRM pole (jen kde je to bezpečné)
--
-- ZÁSADY:
--   * Změna fáze zájemce, stavu vztahu ani výhra příležitosti NEMĚNÍ tarif, nároky,
--     platby ani oprávnění – funkce nesahají na žádnou jinou tabulku než crm_* a audit.
--   * Duplicity: stejné IČO mezi aktivními zájemci databáze odmítne; shoda
--     normalizovaného názvu se zájemcem nebo servisem vyžaduje výslovné potvrzení
--     (p_vedome). Nic se automaticky neslučuje.
--   * Propojení zájemce se servisem je výslovná akce (crm_zajemce_propojit), jeden
--     zájemce = nejvýš jeden servis a naopak.
--   * Mazání není: archivace (archivovano_at). Smazání servisu (GDPR) smaže jeho CRM
--     záznamy kaskádou; zájemce jen ztratí vazbu.
--   * Do auditu se neukládají osobní údaje kontaktů ani text poznámek – jen názvy
--     změněných polí a metadata.
--   * Optimistické zamykání (verze) u CRM profilu, zájemce a příležitosti.
--   * Zápisová brána tarifů se netýká (výjimky v supabase/tests/brana_zapisu_vyjimky.txt):
--     interní evidence Jobi, zapisuje jen majitel aplikace, musí jít i u zamčeného servisu.
--
-- ZÁVISLOST: 20261221100000_owner_audit.sql (owner_audit, owner_audit_zapis).
--
-- ROLLBACK (CRM data se ztratí – před rollbackem export):
--   drop function if exists public.owner_audit_vrat(bigint, text, text),
--     public.crm_zakaznik_uloz(uuid, jsonb, integer, text, text),
--     public.crm_zajemce_uloz(uuid, jsonb, integer, boolean, text),
--     public.crm_zajemce_duplicity(text, text, uuid),
--     public.crm_zajemce_propojit(uuid, uuid, text), public.crm_zajemce_odpojit(uuid, text, text),
--     public.crm_kontakt_uloz(uuid, uuid, uuid, jsonb, text), public.crm_kontakt_archivuj(uuid, text),
--     public.crm_poznamka_uloz(uuid, jsonb, text), public.crm_poznamka_archivuj(uuid, text),
--     public.crm_ukol_uloz(uuid, jsonb, text), public.crm_prilezitost_uloz(uuid, jsonb, integer, text),
--     public._crm_zakaznik_zapis(uuid, jsonb, integer, text, text, bigint),
--     public._crm_zajemce_zapis(uuid, jsonb, integer, boolean, text, bigint),
--     public._crm_root(), public._crm_opakovani(text), public._crm_norm(text), public._crm_rozdil(jsonb, jsonb, text[]);
--   drop table if exists public.crm_prilezitosti, public.crm_ukoly, public.crm_poznamky,
--     public.crm_kontakty, public.crm_zakaznici, public.crm_zajemci cascade;
--   (owner_audit zůstává – patří k migraci 20261221100000.)

-- ── Tabulky ────────────────────────────────────────────────────────────────
create table if not exists public.crm_zakaznici (
  service_id uuid primary key references public.services(id) on delete cascade,
  -- Obchodní vztah (ruční stav; nezávislý na tarifu a platbách).
  vztah text not null default 'aktivni' check (vztah in ('novy', 'onboarding', 'aktivni', 'rozvoj', 'riziko', 'pozastaveny', 'ukonceny')),
  zdroj text check (zdroj in ('doporuceni', 'web', 'vyhledavani', 'socialni_site', 'reklama', 'primy_kontakt', 'akce', 'partner', 'jine')),
  zdroj_detail text check (zdroj_detail is null or length(zdroj_detail) <= 200),
  prvni_kontakt date,
  zacatek_spoluprace date,
  posledni_kontakt date,
  dalsi_kontakt date,
  stitky text[] not null default '{}' check (cardinality(stitky) <= 20),
  podminky text check (podminky is null or length(podminky) <= 4000),
  duvod_ukonceni text check (duvod_ukonceni is null or length(duvod_ukonceni) <= 1000),
  verze integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  check (vztah <> 'ukonceny' or (duvod_ukonceni is not null and btrim(duvod_ukonceni) <> ''))
);
comment on table public.crm_zakaznici is 'CRM profil servisu (zákazníka Jobi). Jen majitel aplikace, zápis přes crm_zakaznik_uloz.';

create table if not exists public.crm_zajemci (
  id uuid primary key default gen_random_uuid(),
  nazev text not null check (length(btrim(nazev)) between 1 and 200),
  ico text check (ico is null or ico ~ '^[0-9]{6,10}$'),
  mesto text check (mesto is null or length(mesto) <= 120),
  web text check (web is null or length(web) <= 300),
  faze text not null default 'novy' check (faze in ('novy', 'kontaktovano', 'prezentace', 'rozhodovani', 'zkusebni', 'platici', 'neuspesna', 'ukoncena')),
  zdroj text check (zdroj in ('doporuceni', 'web', 'vyhledavani', 'socialni_site', 'reklama', 'primy_kontakt', 'akce', 'partner', 'jine')),
  poznamka text check (poznamka is null or length(poznamka) <= 4000),
  dalsi_krok text check (dalsi_krok is null or length(dalsi_krok) <= 300),
  termin date,
  -- Očekávaná hodnota spolupráce = měsíční příjem (Kč). Jen odhad, nikdy MRR.
  hodnota_mesicne numeric(12,2) check (hodnota_mesicne is null or hodnota_mesicne >= 0),
  duvod_neuspechu text check (duvod_neuspechu is null or length(duvod_neuspechu) <= 1000),
  -- Výslovné propojení se založeným servisem (žádné automatické párování podle názvu).
  service_id uuid unique references public.services(id) on delete set null,
  propojeno_at timestamptz,
  archivovano_at timestamptz,
  verze integer not null default 1,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now()
);
create unique index if not exists crm_zajemci_ico on public.crm_zajemci (ico) where ico is not null and archivovano_at is null;
create index if not exists crm_zajemci_faze on public.crm_zajemci (faze) where archivovano_at is null;

create table if not exists public.crm_kontakty (
  id uuid primary key default gen_random_uuid(),
  service_id uuid references public.services(id) on delete cascade,
  zajemce_id uuid references public.crm_zajemci(id) on delete cascade,
  jmeno text not null check (length(btrim(jmeno)) between 1 and 120),
  role text check (role is null or length(role) <= 120),
  email text check (email is null or length(email) <= 200),
  telefon text check (telefon is null or length(telefon) <= 40),
  poznamka text check (poznamka is null or length(poznamka) <= 1000),
  hlavni boolean not null default false,
  archivovano_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((service_id is null) <> (zajemce_id is null))
);
create index if not exists crm_kontakty_servis on public.crm_kontakty (service_id) where service_id is not null;
create index if not exists crm_kontakty_zajemce on public.crm_kontakty (zajemce_id) where zajemce_id is not null;

create table if not exists public.crm_prilezitosti (
  id uuid primary key default gen_random_uuid(),
  service_id uuid references public.services(id) on delete cascade,
  zajemce_id uuid references public.crm_zajemci(id) on delete cascade,
  nazev text not null check (length(btrim(nazev)) between 1 and 200),
  typ text not null default 'jine' check (typ in ('tarif', 'modul', 'pobocky', 'sms', 'clenove', 'integrace', 'individualni', 'jine')),
  -- Objektivní signál, ze kterého příležitost vznikla (kód z Owneru), nebo null = ručně.
  signal text check (signal is null or signal ~ '^[a-z0-9_:-]{2,80}$'),
  -- Očekávané navýšení měsíčního příjmu (Kč). NIKDY se nepřičítá k MRR.
  mrr_navyseni numeric(12,2) check (mrr_navyseni is null or mrr_navyseni >= 0),
  stav text not null default 'otevrena' check (stav in ('otevrena', 'nabidnuto', 'vyhrana', 'prohrana', 'odlozena')),
  termin date,
  poznamka text check (poznamka is null or length(poznamka) <= 4000),
  duvod text check (duvod is null or length(duvod) <= 1000),
  uzavreno_at timestamptz,
  archivovano_at timestamptz,
  verze integer not null default 1,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  check (service_id is null or zajemce_id is null)
);
create index if not exists crm_prilezitosti_servis on public.crm_prilezitosti (service_id) where service_id is not null;

create table if not exists public.crm_poznamky (
  id uuid primary key default gen_random_uuid(),
  service_id uuid references public.services(id) on delete cascade,
  zajemce_id uuid references public.crm_zajemci(id) on delete cascade,
  prilezitost_id uuid references public.crm_prilezitosti(id) on delete set null,
  typ text not null default 'poznamka' check (typ in ('poznamka', 'telefonat', 'schuzka', 'pozadavek', 'technicky_problem', 'nabidka')),
  text text not null check (length(btrim(text)) between 1 and 8000),
  pripnuto boolean not null default false,
  autor uuid default auth.uid(),
  autor_email text default nullif(auth.jwt() ->> 'email', ''),
  created_at timestamptz not null default now(),
  upraveno_at timestamptz,
  archivovano_at timestamptz,
  check ((service_id is null) <> (zajemce_id is null))
);
create index if not exists crm_poznamky_servis on public.crm_poznamky (service_id, created_at desc) where service_id is not null;
create index if not exists crm_poznamky_zajemce on public.crm_poznamky (zajemce_id, created_at desc) where zajemce_id is not null;

create table if not exists public.crm_ukoly (
  id uuid primary key default gen_random_uuid(),
  nazev text not null check (length(btrim(nazev)) between 1 and 200),
  popis text check (popis is null or length(popis) <= 4000),
  termin date,
  priorita text not null default 'normalni' check (priorita in ('nizka', 'normalni', 'vysoka')),
  stav text not null default 'otevreny' check (stav in ('otevreny', 'rozpracovany', 'hotovo', 'zruseno')),
  service_id uuid references public.services(id) on delete cascade,
  zajemce_id uuid references public.crm_zajemci(id) on delete cascade,
  prilezitost_id uuid references public.crm_prilezitosti(id) on delete set null,
  dokonceno_at timestamptz,
  autor uuid default auth.uid(),
  autor_email text default nullif(auth.jwt() ->> 'email', ''),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (service_id is null or zajemce_id is null)
);
create index if not exists crm_ukoly_otevrene on public.crm_ukoly (termin) where stav in ('otevreny', 'rozpracovany');
create index if not exists crm_ukoly_servis on public.crm_ukoly (service_id) where service_id is not null;

-- ── RLS: čte jen majitel aplikace, zapisuje jen přes RPC ───────────────────
do $$
declare t text;
begin
  foreach t in array array['crm_zakaznici', 'crm_zajemci', 'crm_kontakty', 'crm_prilezitosti', 'crm_poznamky', 'crm_ukoly'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_root', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.je_root_owner())', t || '_root', t);
    execute format('revoke all on public.%I from anon, authenticated, public', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- ── Pomocné funkce ─────────────────────────────────────────────────────────
create or replace function public._crm_root()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
end $$;

/** Opakované odeslání se stejným klíčem vrátí původní výsledek (nic se nezdvojí). */
create or replace function public._crm_opakovani(p_klic text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v record;
begin
  if p_klic is null or length(p_klic) not between 8 and 100 then
    raise exception 'Chybí idempotentní klíč operace.' using errcode = '22023';
  end if;
  select entita_id into v from public.owner_audit where klic = p_klic;
  if found then return jsonb_build_object('ok', true, 'id', v.entita_id, 'opakovani', true); end if;
  return null;
end $$;

/** Normalizace názvu pro kontrolu duplicit: bez diakritiky, mezer, interpunkce a právní formy. */
create or replace function public._crm_norm(p text)
returns text language sql immutable set search_path = public as $$
  select regexp_replace(
    regexp_replace(
      regexp_replace(translate(lower(coalesce(p, '')), 'áäčďéěëíňóöřšťúůüýžľĺŕ', 'aacdeeeinoorstuuuyzllr'), '[^a-z0-9]+', ' ', 'g'),
      '\m(s r o|sro|spol|a s|v o s|k s|z s|o p s|z u)\M', ' ', 'g'),
    '[^a-z0-9]', '', 'g')
$$;

/** Změněná pole: {puvodni: {...}, nove: {...}} jen pro klíče z p_pole, které se liší. */
create or replace function public._crm_rozdil(p_stare jsonb, p_nove jsonb, p_pole text[])
returns jsonb language sql immutable set search_path = public as $$
  select jsonb_build_object(
    'puvodni', coalesce(jsonb_object_agg(k, p_stare -> k), '{}'::jsonb),
    'nove', coalesce(jsonb_object_agg(k, p_nove -> k), '{}'::jsonb))
  from unnest(p_pole) as k
  where (p_stare -> k) is distinct from (p_nove -> k)
$$;

-- ── CRM profil servisu ─────────────────────────────────────────────────────
create or replace function public._crm_zakaznik_zapis(p_service_id uuid, p_zmeny jsonb, p_verze integer, p_duvod text, p_klic text, p_vraci_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c_pole constant text[] := array['vztah', 'zdroj', 'zdroj_detail', 'prvni_kontakt', 'zacatek_spoluprace', 'posledni_kontakt', 'dalsi_kontakt', 'stitky', 'podminky', 'duvod_ukonceni'];
  r public.crm_zakaznici;
  v_stare jsonb;
  v_rozdil jsonb;
  v_neznama text;
begin
  if p_zmeny is null or jsonb_typeof(p_zmeny) <> 'object' then raise exception 'Chybí změny.' using errcode = '22023'; end if;
  select k into v_neznama from jsonb_object_keys(p_zmeny) k where k <> all (c_pole) limit 1;
  if v_neznama is not null then raise exception 'Neznámé pole CRM: %', v_neznama using errcode = '22023'; end if;
  if not exists (select 1 from public.services where id = p_service_id) then raise exception 'Servis neexistuje.' using errcode = '22023'; end if;

  insert into public.crm_zakaznici (service_id, updated_by) values (p_service_id, auth.uid()) on conflict (service_id) do nothing;
  select * into r from public.crm_zakaznici where service_id = p_service_id for update;
  if p_verze is not null and p_verze <> r.verze then
    raise exception 'CRM profil mezitím změnil někdo jiný (verze %). Načtěte ho znovu.', r.verze using errcode = '40001';
  end if;
  v_stare := to_jsonb(r);
  r := jsonb_populate_record(r, p_zmeny);
  r.zdroj_detail := nullif(btrim(r.zdroj_detail), '');
  r.podminky := nullif(btrim(r.podminky), '');
  r.duvod_ukonceni := nullif(btrim(r.duvod_ukonceni), '');
  r.stitky := array(select distinct btrim(s) from unnest(coalesce(r.stitky, '{}')) s where btrim(s) <> '' order by 1);
  if exists (select 1 from unnest(r.stitky) s where length(s) > 40) then raise exception 'Štítek může mít nejvýš 40 znaků.' using errcode = '22023'; end if;
  v_rozdil := public._crm_rozdil(v_stare, to_jsonb(r), c_pole);
  if v_rozdil -> 'nove' = '{}'::jsonb then
    return jsonb_build_object('ok', true, 'id', p_service_id, 'verze', r.verze, 'bezeZmeny', true);
  end if;
  update public.crm_zakaznici set
    vztah = r.vztah, zdroj = r.zdroj, zdroj_detail = r.zdroj_detail, prvni_kontakt = r.prvni_kontakt,
    zacatek_spoluprace = r.zacatek_spoluprace, posledni_kontakt = r.posledni_kontakt, dalsi_kontakt = r.dalsi_kontakt,
    stitky = r.stitky, podminky = r.podminky, duvod_ukonceni = r.duvod_ukonceni,
    verze = verze + 1, updated_at = now(), updated_by = auth.uid()
  where service_id = p_service_id
  returning * into r;
  perform public.owner_audit_zapis(p_service_id, null, 'crm_zakaznik', p_service_id::text,
    case when p_vraci_id is not null then 'vraceni' when v_rozdil -> 'nove' ? 'vztah' then 'vztah' else 'zmenen' end,
    v_rozdil -> 'puvodni', v_rozdil -> 'nove', p_duvod, p_klic, p_vraci_id is null, p_vraci_id);
  return jsonb_build_object('ok', true, 'id', p_service_id, 'verze', r.verze);
end $$;

create or replace function public.crm_zakaznik_uloz(p_service_id uuid, p_zmeny jsonb, p_verze integer, p_duvod text, p_klic text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  perform public._crm_root();
  v := public._crm_opakovani(p_klic);
  if v is not null then return v; end if;
  return public._crm_zakaznik_zapis(p_service_id, p_zmeny, p_verze, p_duvod, p_klic, null);
end $$;

-- ── Zájemci ────────────────────────────────────────────────────────────────
create or replace function public.crm_zajemce_duplicity(p_nazev text, p_ico text, p_id uuid default null)
returns table (druh text, id uuid, nazev text, shoda text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_norm text := public._crm_norm(p_nazev);
begin
  perform public._crm_root();
  return query
    select 'zajemce'::text, z.id, z.nazev,
           case when p_ico is not null and z.ico = p_ico then 'ico' when public._crm_norm(z.nazev) = v_norm then 'nazev' else 'podobny' end
      from public.crm_zajemci z
     where z.archivovano_at is null and z.id is distinct from p_id
       and ((p_ico is not null and z.ico = p_ico)
         or (length(v_norm) >= 3 and (public._crm_norm(z.nazev) = v_norm
              or (length(v_norm) >= 5 and (public._crm_norm(z.nazev) like '%' || v_norm || '%' or v_norm like '%' || public._crm_norm(z.nazev) || '%') and length(public._crm_norm(z.nazev)) >= 5))))
    union all
    select 'servis'::text, s.id, s.name,
           case when public._crm_norm(s.name) = v_norm then 'nazev' else 'podobny' end
      from public.services s
     where length(v_norm) >= 3 and (public._crm_norm(s.name) = v_norm
           or (length(v_norm) >= 5 and length(public._crm_norm(s.name)) >= 5 and (public._crm_norm(s.name) like '%' || v_norm || '%' or v_norm like '%' || public._crm_norm(s.name) || '%')))
    limit 20;
end $$;

create or replace function public._crm_zajemce_zapis(p_id uuid, p_data jsonb, p_verze integer, p_vedome boolean, p_klic text, p_vraci_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c_pole constant text[] := array['nazev', 'ico', 'mesto', 'web', 'faze', 'zdroj', 'poznamka', 'dalsi_krok', 'termin', 'hodnota_mesicne', 'duvod_neuspechu'];
  r public.crm_zajemci;
  v_stare jsonb;
  v_rozdil jsonb;
  v_neznama text;
  v_dup record;
  v_novy boolean := p_id is null;
  v_kontakt jsonb := p_data -> 'kontakt';
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'Chybí data zájemce.' using errcode = '22023'; end if;
  select k into v_neznama from jsonb_object_keys(p_data) k where k <> all (c_pole) and k <> 'kontakt' limit 1;
  if v_neznama is not null then raise exception 'Neznámé pole zájemce: %', v_neznama using errcode = '22023'; end if;
  if not v_novy and v_kontakt is not null then raise exception 'Kontakt existujícího zájemce se upravuje v kontaktech.' using errcode = '22023'; end if;

  if v_novy then
    r := jsonb_populate_record(null::public.crm_zajemci, p_data - 'kontakt');
    r.faze := coalesce(r.faze, 'novy');
    v_stare := '{}'::jsonb;
  else
    select * into r from public.crm_zajemci where id = p_id for update;
    if not found then raise exception 'Zájemce neexistuje.' using errcode = '22023'; end if;
    if r.archivovano_at is not null then raise exception 'Zájemce je archivovaný.' using errcode = '22023'; end if;
    if p_verze is not null and p_verze <> r.verze then
      raise exception 'Zájemce mezitím změnil někdo jiný (verze %). Načtěte ho znovu.', r.verze using errcode = '40001';
    end if;
    v_stare := to_jsonb(r);
    r := jsonb_populate_record(r, p_data);
  end if;
  r.nazev := btrim(r.nazev);
  r.ico := nullif(regexp_replace(coalesce(r.ico, ''), '\s', '', 'g'), '');
  r.mesto := nullif(btrim(r.mesto), ''); r.web := nullif(btrim(r.web), ''); r.poznamka := nullif(btrim(r.poznamka), '');
  r.dalsi_krok := nullif(btrim(r.dalsi_krok), ''); r.duvod_neuspechu := nullif(btrim(r.duvod_neuspechu), '');
  if r.faze = 'neuspesna' and (r.duvod_neuspechu is null or btrim(r.duvod_neuspechu) = '') then
    raise exception 'Neúspěšná příležitost potřebuje důvod.' using errcode = '22023';
  end if;

  -- Kontrola duplicit (nové jméno nebo IČO). Stejné IČO hlídá i unikátní index.
  if v_novy or (v_stare ->> 'nazev') is distinct from r.nazev or (v_stare ->> 'ico') is distinct from r.ico then
    select * into v_dup from public.crm_zajemce_duplicity(r.nazev, r.ico, p_id) d where d.shoda in ('ico', 'nazev') order by d.shoda limit 1;
    if found and (v_dup.shoda = 'ico' or not coalesce(p_vedome, false)) then
      raise exception 'Možná duplicita: % „%“ (shoda %).', case when v_dup.druh = 'servis' then 'servis' else 'zájemce' end, v_dup.nazev,
        case when v_dup.shoda = 'ico' then 'IČO' else 'názvu' end using errcode = '23505', hint = 'crm_duplicita';
    end if;
  end if;

  if v_novy then
    insert into public.crm_zajemci (nazev, ico, mesto, web, faze, zdroj, poznamka, dalsi_krok, termin, hodnota_mesicne, duvod_neuspechu, created_by)
    values (r.nazev, r.ico, r.mesto, r.web, r.faze, r.zdroj, r.poznamka, r.dalsi_krok, r.termin, r.hodnota_mesicne, r.duvod_neuspechu, auth.uid())
    returning * into r;
    if v_kontakt is not null and nullif(btrim(v_kontakt ->> 'jmeno'), '') is not null then
      insert into public.crm_kontakty (zajemce_id, jmeno, role, email, telefon, hlavni)
      values (r.id, btrim(v_kontakt ->> 'jmeno'), nullif(btrim(v_kontakt ->> 'role'), ''), nullif(btrim(v_kontakt ->> 'email'), ''), nullif(btrim(v_kontakt ->> 'telefon'), ''), true);
    end if;
    perform public.owner_audit_zapis(null, r.id, 'crm_zajemce', r.id::text, 'vytvoren', null,
      jsonb_build_object('nazev', r.nazev, 'faze', r.faze, 'zdroj', r.zdroj, 'hodnota_mesicne', r.hodnota_mesicne, 'kontakt', v_kontakt is not null),
      null, p_klic, false, null);
    return jsonb_build_object('ok', true, 'id', r.id, 'verze', r.verze);
  end if;

  v_rozdil := public._crm_rozdil(v_stare, to_jsonb(r), c_pole);
  if v_rozdil -> 'nove' = '{}'::jsonb then return jsonb_build_object('ok', true, 'id', r.id, 'verze', r.verze, 'bezeZmeny', true); end if;
  update public.crm_zajemci set
    nazev = r.nazev, ico = r.ico, mesto = r.mesto, web = r.web, faze = r.faze, zdroj = r.zdroj, poznamka = r.poznamka, dalsi_krok = r.dalsi_krok,
    termin = r.termin, hodnota_mesicne = r.hodnota_mesicne, duvod_neuspechu = r.duvod_neuspechu, verze = verze + 1, updated_at = now()
  where id = p_id returning * into r;
  perform public.owner_audit_zapis(r.service_id, r.id, 'crm_zajemce', r.id::text,
    case when p_vraci_id is not null then 'vraceni' when v_rozdil -> 'nove' ? 'faze' then 'faze' else 'zmenen' end,
    v_rozdil -> 'puvodni', v_rozdil -> 'nove', null, p_klic, p_vraci_id is null, p_vraci_id);
  return jsonb_build_object('ok', true, 'id', r.id, 'verze', r.verze);
end $$;

create or replace function public.crm_zajemce_uloz(p_id uuid, p_data jsonb, p_verze integer, p_vedome boolean, p_klic text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  perform public._crm_root();
  v := public._crm_opakovani(p_klic);
  if v is not null then return v; end if;
  return public._crm_zajemce_zapis(p_id, p_data, p_verze, p_vedome, p_klic, null);
end $$;

create or replace function public.crm_zajemce_archivuj(p_id uuid, p_duvod text, p_klic text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb; r public.crm_zajemci;
begin
  perform public._crm_root();
  v := public._crm_opakovani(p_klic);
  if v is not null then return v; end if;
  update public.crm_zajemci set archivovano_at = now(), updated_at = now(), verze = verze + 1
   where id = p_id and archivovano_at is null returning * into r;
  if not found then raise exception 'Zájemce neexistuje nebo už je archivovaný.' using errcode = '22023'; end if;
  perform public.owner_audit_zapis(r.service_id, r.id, 'crm_zajemce', r.id::text, 'archivovan', null, jsonb_build_object('nazev', r.nazev), p_duvod, p_klic, false, null);
  return jsonb_build_object('ok', true, 'id', r.id);
end $$;

/** Výslovné propojení zájemce se servisem. Nemění fázi, tarif, nároky ani platby. */
create or replace function public.crm_zajemce_propojit(p_zajemce_id uuid, p_service_id uuid, p_klic text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb; r public.crm_zajemci; v_jiny text;
begin
  perform public._crm_root();
  v := public._crm_opakovani(p_klic);
  if v is not null then return v; end if;
  select * into r from public.crm_zajemci where id = p_zajemce_id for update;
  if not found or r.archivovano_at is not null then raise exception 'Zájemce neexistuje nebo je archivovaný.' using errcode = '22023'; end if;
  if r.service_id is not null then raise exception 'Zájemce už je propojený se servisem.' using errcode = '23505'; end if;
  if not exists (select 1 from public.services where id = p_service_id) then raise exception 'Servis neexistuje.' using errcode = '22023'; end if;
  select nazev into v_jiny from public.crm_zajemci where service_id = p_service_id;
  if found then raise exception 'Servis už je propojený se zájemcem „%“.', v_jiny using errcode = '23505'; end if;

  update public.crm_zajemci set service_id = p_service_id, propojeno_at = now(), updated_at = now(), verze = verze + 1 where id = r.id;
  -- CRM profil servisu: založí se, jen když ještě není (nic se nepřepisuje).
  insert into public.crm_zakaznici (service_id, vztah, zdroj, prvni_kontakt, updated_by)
  values (p_service_id, 'novy', r.zdroj, r.created_at::date, auth.uid())
  on conflict (service_id) do nothing;
  perform public.owner_audit_zapis(p_service_id, r.id, 'crm_zajemce', r.id::text, 'propojen', null,
    jsonb_build_object('service_id', p_service_id, 'nazev', r.nazev), null, p_klic, false, null);
  return jsonb_build_object('ok', true, 'id', r.id);
end $$;

create or replace function public.crm_zajemce_odpojit(p_zajemce_id uuid, p_duvod text, p_klic text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb; r public.crm_zajemci;
begin
  perform public._crm_root();
  v := public._crm_opakovani(p_klic);
  if v is not null then return v; end if;
  if p_duvod is null or btrim(p_duvod) = '' then raise exception 'Odpojení potřebuje důvod.' using errcode = '22023'; end if;
  select * into r from public.crm_zajemci where id = p_zajemce_id for update;
  if not found or r.service_id is null then raise exception 'Zájemce není propojený.' using errcode = '22023'; end if;
  update public.crm_zajemci set service_id = null, propojeno_at = null, updated_at = now(), verze = verze + 1 where id = r.id;
  perform public.owner_audit_zapis(r.service_id, r.id, 'crm_zajemce', r.id::text, 'odpojen', jsonb_build_object('service_id', r.service_id), null, p_duvod, p_klic, false, null);
  return jsonb_build_object('ok', true, 'id', r.id);
end $$;

-- ── Kontakty (osobní údaje → do auditu jen názvy polí) ─────────────────────
create or replace function public.crm_kontakt_uloz(p_id uuid, p_service_id uuid, p_zajemce_id uuid, p_data jsonb, p_klic text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c_pole constant text[] := array['jmeno', 'role', 'email', 'telefon', 'poznamka', 'hlavni'];
  v jsonb; r public.crm_kontakty; v_stare jsonb; v_neznama text; v_zmenena text[];
begin
  perform public._crm_root();
  v := public._crm_opakovani(p_klic);
  if v is not null then return v; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'Chybí data kontaktu.' using errcode = '22023'; end if;
  select k into v_neznama from jsonb_object_keys(p_data) k where k <> all (c_pole) limit 1;
  if v_neznama is not null then raise exception 'Neznámé pole kontaktu: %', v_neznama using errcode = '22023'; end if;
  if p_id is null then
    r := jsonb_populate_record(null::public.crm_kontakty, p_data);
    insert into public.crm_kontakty (service_id, zajemce_id, jmeno, role, email, telefon, poznamka, hlavni)
    values (p_service_id, p_zajemce_id, btrim(r.jmeno), nullif(btrim(r.role), ''), nullif(btrim(r.email), ''), nullif(btrim(r.telefon), ''), nullif(btrim(r.poznamka), ''), coalesce(r.hlavni, false))
    returning * into r;
    v_zmenena := array(select k from jsonb_object_keys(p_data) k);
    perform public.owner_audit_zapis(r.service_id, r.zajemce_id, 'crm_kontakt', r.id::text, 'vytvoren', null, jsonb_build_object('pole', v_zmenena), null, p_klic, false, null);
  else
    select * into r from public.crm_kontakty where id = p_id for update;
    if not found or r.archivovano_at is not null then raise exception 'Kontakt neexistuje nebo je archivovaný.' using errcode = '22023'; end if;
    v_stare := to_jsonb(r);
    r := jsonb_populate_record(r, p_data);
    update public.crm_kontakty set jmeno = btrim(r.jmeno), role = nullif(btrim(r.role), ''), email = nullif(btrim(r.email), ''), telefon = nullif(btrim(r.telefon), ''),
      poznamka = nullif(btrim(r.poznamka), ''), hlavni = coalesce(r.hlavni, false), updated_at = now()
    where id = p_id returning * into r;
    v_zmenena := array(select k from unnest(c_pole) k where (v_stare -> k) is distinct from (to_jsonb(r) -> k));
    if cardinality(v_zmenena) = 0 then return jsonb_build_object('ok', true, 'id', r.id, 'bezeZmeny', true); end if;
    perform public.owner_audit_zapis(r.service_id, r.zajemce_id, 'crm_kontakt', r.id::text, 'zmenen', null, jsonb_build_object('pole', v_zmenena), null, p_klic, false, null);
  end if;
  -- Hlavní kontakt je nejvýš jeden na servis / zájemce.
  if r.hlavni then
    update public.crm_kontakty set hlavni = false
     where id <> r.id and hlavni and (service_id = r.service_id or zajemce_id = r.zajemce_id);
  end if;
  return jsonb_build_object('ok', true, 'id', r.id);
end $$;

create or replace function public.crm_kontakt_archivuj(p_id uuid, p_klic text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb; r public.crm_kontakty;
begin
  perform public._crm_root();
  v := public._crm_opakovani(p_klic);
  if v is not null then return v; end if;
  update public.crm_kontakty set archivovano_at = now(), hlavni = false, updated_at = now() where id = p_id and archivovano_at is null returning * into r;
  if not found then raise exception 'Kontakt neexistuje nebo už je archivovaný.' using errcode = '22023'; end if;
  perform public.owner_audit_zapis(r.service_id, r.zajemce_id, 'crm_kontakt', r.id::text, 'archivovan', null, null, null, p_klic, false, null);
  return jsonb_build_object('ok', true, 'id', r.id);
end $$;

-- ── Poznámky (text se do auditu neukládá) ──────────────────────────────────
-- p_data: {service_id | zajemce_id, prilezitost_id?, typ, text, pripnuto}; u úpravy jen typ, text, pripnuto.
create or replace function public.crm_poznamka_uloz(p_id uuid, p_data jsonb, p_klic text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb; r public.crm_poznamky; v_stare public.crm_poznamky; v_neznama text;
begin
  perform public._crm_root();
  v := public._crm_opakovani(p_klic);
  if v is not null then return v; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'Chybí data poznámky.' using errcode = '22023'; end if;
  select k into v_neznama from jsonb_object_keys(p_data) k
   where k <> all (case when p_id is null then array['service_id', 'zajemce_id', 'prilezitost_id', 'typ', 'text', 'pripnuto'] else array['typ', 'text', 'pripnuto'] end) limit 1;
  if v_neznama is not null then raise exception 'Neznámé pole poznámky: %', v_neznama using errcode = '22023'; end if;
  if p_id is null then
    r := jsonb_populate_record(null::public.crm_poznamky, p_data);
    insert into public.crm_poznamky (service_id, zajemce_id, prilezitost_id, typ, text, pripnuto)
    values (r.service_id, r.zajemce_id, r.prilezitost_id, coalesce(r.typ, 'poznamka'), btrim(r.text), coalesce(r.pripnuto, false))
    returning * into r;
    perform public.owner_audit_zapis(r.service_id, r.zajemce_id, 'crm_poznamka', r.id::text, 'vytvoren', null,
      jsonb_build_object('typ', r.typ, 'pripnuto', r.pripnuto), null, p_klic, false, null);
  else
    select * into v_stare from public.crm_poznamky where id = p_id for update;
    if not found or v_stare.archivovano_at is not null then raise exception 'Poznámka neexistuje nebo je archivovaná.' using errcode = '22023'; end if;
    r := jsonb_populate_record(v_stare, p_data);
    update public.crm_poznamky set typ = r.typ, text = btrim(r.text), pripnuto = coalesce(r.pripnuto, false),
      upraveno_at = case when btrim(r.text) is distinct from v_stare.text or r.typ is distinct from v_stare.typ then now() else upraveno_at end
    where id = p_id returning * into r;
    perform public.owner_audit_zapis(r.service_id, r.zajemce_id, 'crm_poznamka', r.id::text,
      case when r.pripnuto is distinct from v_stare.pripnuto and r.text = v_stare.text and r.typ = v_stare.typ then case when r.pripnuto then 'pripnuta' else 'odepnuta' end else 'zmenen' end,
      jsonb_build_object('typ', v_stare.typ, 'pripnuto', v_stare.pripnuto), jsonb_build_object('typ', r.typ, 'pripnuto', r.pripnuto, 'text_zmenen', r.text is distinct from v_stare.text),
      null, p_klic, false, null);
  end if;
  return jsonb_build_object('ok', true, 'id', r.id);
end $$;

create or replace function public.crm_poznamka_archivuj(p_id uuid, p_klic text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb; r public.crm_poznamky;
begin
  perform public._crm_root();
  v := public._crm_opakovani(p_klic);
  if v is not null then return v; end if;
  update public.crm_poznamky set archivovano_at = now(), pripnuto = false where id = p_id and archivovano_at is null returning * into r;
  if not found then raise exception 'Poznámka neexistuje nebo už je archivovaná.' using errcode = '22023'; end if;
  perform public.owner_audit_zapis(r.service_id, r.zajemce_id, 'crm_poznamka', r.id::text, 'archivovan', null, jsonb_build_object('typ', r.typ), null, p_klic, false, null);
  return jsonb_build_object('ok', true, 'id', r.id);
end $$;

-- ── Úkoly ──────────────────────────────────────────────────────────────────
create or replace function public.crm_ukol_uloz(p_id uuid, p_data jsonb, p_klic text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c_pole constant text[] := array['nazev', 'popis', 'termin', 'priorita', 'stav', 'service_id', 'zajemce_id', 'prilezitost_id'];
  v jsonb; r public.crm_ukoly; v_stare jsonb; v_neznama text; v_rozdil jsonb;
begin
  perform public._crm_root();
  v := public._crm_opakovani(p_klic);
  if v is not null then return v; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'Chybí data úkolu.' using errcode = '22023'; end if;
  select k into v_neznama from jsonb_object_keys(p_data) k where k <> all (c_pole) limit 1;
  if v_neznama is not null then raise exception 'Neznámé pole úkolu: %', v_neznama using errcode = '22023'; end if;
  if p_id is null then
    r := jsonb_populate_record(null::public.crm_ukoly, p_data);
    insert into public.crm_ukoly (nazev, popis, termin, priorita, stav, service_id, zajemce_id, prilezitost_id, dokonceno_at)
    values (btrim(r.nazev), nullif(btrim(r.popis), ''), r.termin, coalesce(r.priorita, 'normalni'), coalesce(r.stav, 'otevreny'), r.service_id, r.zajemce_id, r.prilezitost_id,
            case when r.stav = 'hotovo' then now() end)
    returning * into r;
    perform public.owner_audit_zapis(r.service_id, r.zajemce_id, 'crm_ukol', r.id::text, 'vytvoren', null,
      jsonb_build_object('nazev', r.nazev, 'termin', r.termin, 'priorita', r.priorita, 'stav', r.stav), null, p_klic, false, null);
    return jsonb_build_object('ok', true, 'id', r.id);
  end if;
  select * into r from public.crm_ukoly where id = p_id for update;
  if not found then raise exception 'Úkol neexistuje.' using errcode = '22023'; end if;
  v_stare := to_jsonb(r);
  r := jsonb_populate_record(r, p_data);
  v_rozdil := public._crm_rozdil(v_stare, to_jsonb(r), array['nazev', 'termin', 'priorita', 'stav', 'service_id', 'zajemce_id', 'prilezitost_id']);
  update public.crm_ukoly set nazev = btrim(r.nazev), popis = nullif(btrim(r.popis), ''), termin = r.termin, priorita = r.priorita, stav = r.stav,
    service_id = r.service_id, zajemce_id = r.zajemce_id, prilezitost_id = r.prilezitost_id,
    dokonceno_at = case when r.stav = 'hotovo' and (v_stare ->> 'stav') <> 'hotovo' then now() when r.stav <> 'hotovo' then null else dokonceno_at end,
    updated_at = now()
  where id = p_id returning * into r;
  if v_rozdil -> 'nove' = '{}'::jsonb and (v_stare ->> 'popis') is not distinct from r.popis then return jsonb_build_object('ok', true, 'id', r.id, 'bezeZmeny', true); end if;
  perform public.owner_audit_zapis(r.service_id, r.zajemce_id, 'crm_ukol', r.id::text,
    case when v_rozdil -> 'nove' ? 'stav' then 'stav' else 'zmenen' end, v_rozdil -> 'puvodni', v_rozdil -> 'nove', null, p_klic, false, null);
  return jsonb_build_object('ok', true, 'id', r.id);
end $$;

-- ── Příležitosti (vyhraná příležitost nic nezapíná ani nefakturuje) ────────
create or replace function public.crm_prilezitost_uloz(p_id uuid, p_data jsonb, p_verze integer, p_klic text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c_pole constant text[] := array['nazev', 'typ', 'signal', 'mrr_navyseni', 'stav', 'termin', 'poznamka', 'duvod', 'service_id', 'zajemce_id'];
  v jsonb; r public.crm_prilezitosti; v_stare jsonb; v_neznama text; v_rozdil jsonb;
begin
  perform public._crm_root();
  v := public._crm_opakovani(p_klic);
  if v is not null then return v; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'Chybí data příležitosti.' using errcode = '22023'; end if;
  select k into v_neznama from jsonb_object_keys(p_data) k where k <> all (c_pole) limit 1;
  if v_neznama is not null then raise exception 'Neznámé pole příležitosti: %', v_neznama using errcode = '22023'; end if;
  if p_id is null then
    r := jsonb_populate_record(null::public.crm_prilezitosti, p_data);
    insert into public.crm_prilezitosti (service_id, zajemce_id, nazev, typ, signal, mrr_navyseni, stav, termin, poznamka, duvod, uzavreno_at, created_by)
    values (r.service_id, r.zajemce_id, btrim(r.nazev), coalesce(r.typ, 'jine'), r.signal, r.mrr_navyseni, coalesce(r.stav, 'otevrena'), r.termin,
            nullif(btrim(r.poznamka), ''), nullif(btrim(r.duvod), ''), case when r.stav in ('vyhrana', 'prohrana') then now() end, auth.uid())
    returning * into r;
    perform public.owner_audit_zapis(r.service_id, r.zajemce_id, 'crm_prilezitost', r.id::text, 'vytvoren', null,
      jsonb_build_object('nazev', r.nazev, 'typ', r.typ, 'signal', r.signal, 'mrr_navyseni', r.mrr_navyseni, 'stav', r.stav), null, p_klic, false, null);
    return jsonb_build_object('ok', true, 'id', r.id, 'verze', r.verze);
  end if;
  select * into r from public.crm_prilezitosti where id = p_id for update;
  if not found then raise exception 'Příležitost neexistuje.' using errcode = '22023'; end if;
  if p_verze is not null and p_verze <> r.verze then
    raise exception 'Příležitost mezitím změnil někdo jiný (verze %). Načtěte ji znovu.', r.verze using errcode = '40001';
  end if;
  v_stare := to_jsonb(r);
  r := jsonb_populate_record(r, p_data);
  if r.stav = 'prohrana' and (r.duvod is null or btrim(r.duvod) = '') then raise exception 'Prohraná příležitost potřebuje důvod.' using errcode = '22023'; end if;
  v_rozdil := public._crm_rozdil(v_stare, to_jsonb(r), c_pole);
  if v_rozdil -> 'nove' = '{}'::jsonb then return jsonb_build_object('ok', true, 'id', r.id, 'verze', r.verze, 'bezeZmeny', true); end if;
  update public.crm_prilezitosti set nazev = btrim(r.nazev), typ = r.typ, signal = r.signal, mrr_navyseni = r.mrr_navyseni, stav = r.stav, termin = r.termin,
    poznamka = nullif(btrim(r.poznamka), ''), duvod = nullif(btrim(r.duvod), ''), service_id = r.service_id, zajemce_id = r.zajemce_id,
    uzavreno_at = case when r.stav in ('vyhrana', 'prohrana') then coalesce(uzavreno_at, now()) else null end,
    verze = verze + 1, updated_at = now()
  where id = p_id returning * into r;
  perform public.owner_audit_zapis(r.service_id, r.zajemce_id, 'crm_prilezitost', r.id::text,
    case when v_rozdil -> 'nove' ? 'stav' then 'stav' else 'zmenen' end, (v_rozdil -> 'puvodni') - 'poznamka', (v_rozdil -> 'nove') - 'poznamka', null, p_klic, false, null);
  return jsonb_build_object('ok', true, 'id', r.id, 'verze', r.verze);
end $$;

-- ── Vrácení změny (jen CRM profil a pole zájemce) ──────────────────────────
create or replace function public.owner_audit_vrat(p_audit_id bigint, p_duvod text, p_klic text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb; a public.owner_audit; v_ted jsonb; k text;
begin
  perform public._crm_root();
  v := public._crm_opakovani(p_klic);
  if v is not null then return v; end if;
  if p_duvod is null or btrim(p_duvod) = '' then raise exception 'Vrácení změny potřebuje důvod.' using errcode = '22023'; end if;
  select * into a from public.owner_audit where id = p_audit_id;
  if not found then raise exception 'Auditní záznam neexistuje.' using errcode = '22023'; end if;
  if not a.vratitelne or a.entita not in ('crm_zakaznik', 'crm_zajemce') then raise exception 'Tuto změnu nelze bezpečně vrátit.' using errcode = '22023'; end if;
  if exists (select 1 from public.owner_audit where vraci_id = a.id) then raise exception 'Změna už byla vrácena.' using errcode = '23505'; end if;
  if a.entita = 'crm_zakaznik' then select to_jsonb(z) into v_ted from public.crm_zakaznici z where service_id = a.service_id;
  else select to_jsonb(z) into v_ted from public.crm_zajemci z where id = a.entita_id::uuid and archivovano_at is null; end if;
  if v_ted is null then raise exception 'Záznam už neexistuje.' using errcode = '22023'; end if;
  -- Vrací se jen, když pole od té doby nikdo nezměnil (jinak by vrácení přepsalo novější změnu).
  for k in select jsonb_object_keys(a.nove) loop
    if (v_ted -> k) is distinct from (a.nove -> k) then
      raise exception 'Pole „%“ se od té doby změnilo – vrácení by přepsalo novější změnu.', k using errcode = '40001';
    end if;
  end loop;
  if a.entita = 'crm_zakaznik' then
    return public._crm_zakaznik_zapis(a.service_id, a.puvodni, null, p_duvod, p_klic, a.id);
  end if;
  return public._crm_zajemce_zapis(a.entita_id::uuid, a.puvodni, null, true, p_klic, a.id);
end $$;

-- ── Oprávnění funkcí ───────────────────────────────────────────────────────
do $$
declare f text;
begin
  foreach f in array array[
    'public._crm_root()', 'public._crm_opakovani(text)', 'public._crm_norm(text)', 'public._crm_rozdil(jsonb, jsonb, text[])',
    'public._crm_zakaznik_zapis(uuid, jsonb, integer, text, text, bigint)', 'public._crm_zajemce_zapis(uuid, jsonb, integer, boolean, text, bigint)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array[
    'public.crm_zakaznik_uloz(uuid, jsonb, integer, text, text)', 'public.crm_zajemce_duplicity(text, text, uuid)',
    'public.crm_zajemce_uloz(uuid, jsonb, integer, boolean, text)', 'public.crm_zajemce_archivuj(uuid, text, text)',
    'public.crm_zajemce_propojit(uuid, uuid, text)', 'public.crm_zajemce_odpojit(uuid, text, text)',
    'public.crm_kontakt_uloz(uuid, uuid, uuid, jsonb, text)', 'public.crm_kontakt_archivuj(uuid, text)',
    'public.crm_poznamka_uloz(uuid, jsonb, text)', 'public.crm_poznamka_archivuj(uuid, text)',
    'public.crm_ukol_uloz(uuid, jsonb, text)', 'public.crm_prilezitost_uloz(uuid, jsonb, integer, text)',
    'public.owner_audit_vrat(bigint, text, text)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
