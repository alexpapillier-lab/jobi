-- Owner 2.0, etapa 6 – Provozní a vývojové centrum (proud C, body 11–18)
-- ============================================================================
--
-- Co přidává (vše jen pro majitele Jobi = je_root_owner(); anon nemá nic):
--   owner_provoz_audit      – auditní stopa zápisů provozního centra (stav chyby,
--                             incident, feature flag, skupina servisu). Idempotence přes klic.
--   owner_chyby_stav        – stav řešení skupiny chyb (nový / řeší se / vyřešený /
--                             ignorovaný s důvodem). Klíčem je bezpečný otisk – md5 z kódu
--                             a normalizované hlášky (bez čísel, ID, e-mailů, tokenů).
--   owner_incidenty         – evidence incidentů (části, servisy, začátek/konec, příčina,
--                             řešení, prevence, vazba na otisky chyb).
--   feature_flagy, feature_flagy_vybrane, feature_skupiny_servisu
--                           – minimální feature flags ODDĚLENÉ od placených nároků.
--                             Flag nic neobchází: čtečka vrací jen klíče zapnutých flagů
--                             a flag s vyzaduje_modul jen tam, kde má servis platný nárok.
--                             Žádný flag nevzniká zapnutý; tabulka je na začátku prázdná.
-- RPC (security definer, kontrola je_root_owner()):
--   owner_chyby_skupiny, owner_chyby_vyskyty, owner_chyba_nastav_stav,
--   owner_incident_uloz, owner_flag_uloz, owner_flag_skupina,
--   owner_provoz_stav, owner_verze, owner_diagnostika_servisu,
--   owner_spotreba_doplnek, owner_sms_doruceni, owner_kontroly_integrity
--   (kontroly integrity jen čtou a vracejí problémy k prověření – nic neopravují).
-- Čtečka pro běžnou aplikaci (člen servisu): feature_flagy_servisu(p_service_id).
--
-- Telemetrie (clen_aktivita, migrace 20261218140000) nemusí být na serveru: funkce se
-- na ni ptají přes to_regclass a bez ní vracejí null („neevidováno“), nikdy nulu.
-- error_logs se čte jen uvnitř těchto funkcí; hlášky a stacky se před vrácením znovu
-- čistí (_provoz_sanitizuj: JWT, tokeny, klíče, hesla, e-maily, telefony, dlouhá čísla).
-- Zámky: žádné ALTER existujících tabulek, jen nové tabulky a funkce → migrace nebere
-- zámky na provozních tabulkách (jen krátké na katalog).
--
-- ROLLBACK (migrace vpřed s tímto obsahem; data provozního centra se smažou):
--   drop function if exists public.feature_flagy_servisu(uuid);
--   drop function if exists public.owner_kontroly_integrity();
--   drop function if exists public.owner_sms_doruceni(integer);
--   drop function if exists public.owner_spotreba_doplnek();
--   drop function if exists public.owner_diagnostika_servisu(uuid);
--   drop function if exists public.owner_verze();
--   drop function if exists public.owner_provoz_stav();
--   drop function if exists public.owner_flag_skupina(uuid, text, text);
--   drop function if exists public.owner_flag_uloz(text, text, text, text, text, text[], text, uuid[], text);
--   drop function if exists public._flag_zapnuty(text, uuid, integer);
--   drop function if exists public.owner_incident_uloz(uuid, jsonb, text);
--   drop function if exists public.owner_chyba_nastav_stav(text, text, text, text);
--   drop function if exists public.owner_chyby_vyskyty(text, integer);
--   drop function if exists public.owner_chyby_skupiny(timestamptz, timestamptz, uuid, text, text, text, boolean);
--   drop function if exists public._chyba_zavaznost(text, bigint, bigint);
--   drop function if exists public._chyba_otisk(text, text);
--   drop function if exists public._chyba_normalizace(text);
--   drop function if exists public._chyba_testovaci(uuid, jsonb);
--   drop function if exists public._provoz_sanitizuj(text, integer);
--   drop table if exists public.feature_flagy_vybrane, public.feature_skupiny_servisu, public.feature_flagy,
--     public.owner_incidenty, public.owner_chyby_stav, public.owner_provoz_audit;

-- ── 1. Sanitizace a otisk chyb ────────────────────────────────────────────────

-- Konzervativní čištění textu před zobrazením a exportem (stejná pravidla jako
-- src/admin/provoz/sanitizace.ts). Raději zamaskovat víc než pustit ven tajemství.
create or replace function public._provoz_sanitizuj(p text, p_max integer default 500)
returns text language sql immutable parallel safe set search_path = public as $$
  select left(
    regexp_replace(
    regexp_replace(
    regexp_replace(
    regexp_replace(
    regexp_replace(
    regexp_replace(
    regexp_replace(coalesce(p, ''),
      -- JWT (Supabase access/refresh token, anon/service klíč)
      'eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.?[A-Za-z0-9_-]*', '[jwt]', 'g'),
      -- Authorization: Bearer/Basic …
      '(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}', '\1 [token]', 'gi'),
      -- klíč=hodnota / "klíč": "hodnota" u citlivých názvů
      '((password|passwd|pwd|heslo|token|secret|apikey|api_key|api-key|authorization|access_token|refresh_token|client_secret|service_role|private_key)["'']?\s*[:=]\s*["'']?)[^\s"'',;&}]+', '\1[skryto]', 'gi'),
      -- e-maily
      '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[email]', 'g'),
      -- známé prefixy klíčů (Stripe, Resend, Twilio, GitHub, Slack)
      '\m(sk|pk|rk|whsec|re|ghp|gho|github_pat|xox[abp])_[A-Za-z0-9_]{12,}', '[klic]', 'g'),
      -- dlouhé náhodné řetězce (klíče, tokeny bez prefixu)
      '[A-Za-z0-9_-]{40,}', '[klic]', 'g'),
      -- telefony, IMEI, čísla účtů: 9 a víc číslic (smí být oddělené jednou mezerou)
      '(?<![A-Za-z0-9])\+?[0-9](?:[ ]?[0-9]){8,}(?![A-Za-z0-9])', '[cislo]', 'g'),
    greatest(1, coalesce(p_max, 500)))
$$;
revoke all on function public._provoz_sanitizuj(text, integer) from public, anon, authenticated;

-- Stejné pravidlo jako edge _shared/testovaciUcty.ts: chyby z E2E, vývoje a automatů.
create or replace function public._chyba_testovaci(p_user uuid, p_context jsonb)
returns boolean language sql immutable parallel safe set search_path = public as $$
  select coalesce(p_context->>'dev', '') = 'true' or coalesce(p_context->>'automat', '') = 'true'
      or coalesce(p_user = any (array[
        '3e2e0000-1111-4222-8333-444455556666', '3e2e0000-2222-4222-8333-444455556666',
        '11111111-2222-4333-8444-555555555555', '22222222-3333-4444-8555-666666666666',
        '33333333-4444-4555-8666-777777777777', '4c0ce05b-74a1-458b-a455-bf82e3acaf65']::uuid[]), false)
$$;
revoke all on function public._chyba_testovaci(uuid, jsonb) from public, anon, authenticated;

-- Normalizace hlášky pro seskupení: malá písmena, bez tajemství (klíč=hodnota, bearer),
-- tokenů, ID, e-mailů a čísel; souvislé skupiny čísel (telefon s mezerami) = jedno <n>.
create or replace function public._chyba_normalizace(p text)
returns text language sql immutable parallel safe set search_path = public as $$
  select left(btrim(regexp_replace(regexp_replace(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
      lower(coalesce(p, '')),
      'bearer\s+[a-z0-9._~+/=-]+', 'bearer <s>', 'g'),
      '((password|passwd|pwd|heslo|token|secret|apikey|api_key|api-key|authorization|access_token|refresh_token|client_secret|service_role|private_key)["'']?\s*[:=]\s*["'']?)[^\s"'',;&}]+', '\1<s>', 'g'),
      'eyj[a-z0-9_-]+\.[a-z0-9_-]+\.?[a-z0-9_-]*', '<jwt>', 'g'),
      '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '<id>', 'g'),
      '[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}', '<email>', 'g'),
      '\[(email|telefon|imei|cislo|jwt|klic|token|skryto)\]', '<\1>', 'g'),
      '\m[0-9a-f]{16,}\M', '<hex>', 'g'),
      '[0-9]+', '<n>', 'g'),
    '\+?<n>(?:[ .-]?<n>)*', '<n>', 'g'),
    '\s+', ' ', 'g')), 200)
$$;
revoke all on function public._chyba_normalizace(text) from public, anon, authenticated;

-- Bezpečný stabilní otisk: 16 hex znaků, neobsahuje nic z hlášky.
create or replace function public._chyba_otisk(p_code text, p_message text)
returns text language sql immutable parallel safe set search_path = public as $$
  select left(md5(lower(coalesce(p_code, '')) || '|' || public._chyba_normalizace(p_message)), 16)
$$;
revoke all on function public._chyba_otisk(text, text) from public, anon, authenticated;

-- Závažnost skupiny: pád aplikace, serverová funkce nebo záloha = kritická;
-- jinak podle šíře (servisy) a četnosti. Pravidlo je i v docs/owner2/proud-C.md.
create or replace function public._chyba_zavaznost(p_code text, p_pocet bigint, p_servisu bigint)
returns text language sql immutable parallel safe set search_path = public as $$
  select case
    when p_code = 'react.render_crash' or p_code like 'edge.%' or p_code like 'zaloha.%' then 'kriticka'
    when p_servisu >= 3 or p_pocet >= 50 then 'vysoka'
    when p_servisu >= 2 or p_pocet >= 10 then 'stredni'
    else 'nizka' end
$$;
revoke all on function public._chyba_zavaznost(text, bigint, bigint) from public, anon, authenticated;

-- ── 2. Tabulky ────────────────────────────────────────────────────────────────

create table if not exists public.owner_provoz_audit (
  id bigint generated always as identity primary key,
  objekt text not null check (objekt in ('chyba', 'incident', 'flag', 'skupina')),
  objekt_id text not null,
  akce text not null,
  puvodni jsonb,
  nove jsonb,
  duvod text check (char_length(duvod) <= 1000),
  klic text unique check (char_length(klic) between 8 and 100),
  kdo uuid,
  at timestamptz not null default now()
);
create index if not exists owner_provoz_audit_objekt on public.owner_provoz_audit (objekt, objekt_id, at desc);
comment on table public.owner_provoz_audit is 'Owner: audit zápisů provozního centra (stav chyb, incidenty, feature flags). Zápis jen přes RPC, čtení jen majitel Jobi.';

create table if not exists public.owner_chyby_stav (
  otisk text primary key check (otisk ~ '^[0-9a-f]{16}$'),
  stav text not null default 'novy' check (stav in ('novy', 'resi_se', 'vyresen', 'ignorovan')),
  duvod text check (char_length(duvod) <= 1000),
  vyreseno_at timestamptz,
  zmeneno_at timestamptz not null default now(),
  zmenil uuid,
  check (stav <> 'ignorovan' or char_length(btrim(coalesce(duvod, ''))) >= 5),
  check (stav <> 'vyresen' or vyreseno_at is not null)
);
comment on table public.owner_chyby_stav is 'Owner: stav řešení skupiny chyb podle bezpečného otisku (bez obsahu hlášky).';

create table if not exists public.owner_incidenty (
  id uuid primary key default gen_random_uuid(),
  nazev text not null check (char_length(btrim(nazev)) between 3 and 200),
  zavaznost text not null check (zavaznost in ('nizka', 'stredni', 'vysoka', 'kriticka')),
  casti text[] not null default '{}' check (casti <@ array['web', 'desktop', 'ios', 'databaze', 'edge', 'sms', 'portal', 'fakturace', 'integrace', 'ulohy', 'zalohy', 'jine']::text[]),
  servisy uuid[] not null default '{}' check (cardinality(servisy) <= 500),
  zacatek timestamptz not null,
  konec timestamptz,
  stav text not null default 'otevreny' check (stav in ('otevreny', 'vysetruje_se', 'vyresen', 'uzavren')),
  pricina text check (char_length(pricina) <= 4000),
  reseni text check (char_length(reseni) <= 4000),
  prevence text check (char_length(prevence) <= 4000),
  otisky text[] not null default '{}' check (cardinality(otisky) <= 50),
  vytvoreno_at timestamptz not null default now(),
  zmeneno_at timestamptz not null default now(),
  vytvoril uuid,
  check (konec is null or konec >= zacatek),
  check (stav not in ('vyresen', 'uzavren') or konec is not null)
);
create index if not exists owner_incidenty_zacatek on public.owner_incidenty (zacatek desc);
create index if not exists owner_incidenty_servisy on public.owner_incidenty using gin (servisy);
comment on table public.owner_incidenty is 'Owner: evidence provozních incidentů. Zápis přes owner_incident_uloz, čtení jen majitel Jobi.';

create table if not exists public.feature_flagy (
  klic text primary key check (klic ~ '^[a-z][a-z0-9_.-]{2,48}$'
    -- Žádný univerzální vypínač: flag nesmí nést jméno bezpečnostního ani účetního mechanismu.
    and klic !~ '(rls|auth|opravnen|permission|security|bezpec|platb|faktur|dph|ucet|ucetn|audit|narok|entitle|tarif|souhlas|consent|gdpr|heslo|password|token|root)'),
  nazev text not null check (char_length(btrim(nazev)) between 3 and 120),
  popis text check (char_length(popis) <= 2000),
  stav text not null default 'vypnuto' check (stav in ('vypnuto', 'interni', 'beta', 'vybrane', 'vsichni')),
  duvod text check (char_length(duvod) <= 1000),
  zavislosti text[] not null default '{}' check (cardinality(zavislosti) <= 10),
  vyzaduje_modul text check (vyzaduje_modul ~ '^[a-z][a-z0-9_]{1,40}$'),
  vytvoreno_at timestamptz not null default now(),
  zmeneno_at timestamptz not null default now(),
  check (not (klic = any (zavislosti)))
);
comment on table public.feature_flagy is 'Feature flags pro postupné vydávání. Oddělené od placených nároků: efektivní dostupnost = flag AND nárok (vyzaduje_modul). Nic neobchází RLS.';

-- Skupina servisu pro cílení: interní (Jobi), beta testeři.
create table if not exists public.feature_skupiny_servisu (
  service_id uuid primary key references public.services (id) on delete cascade,
  skupina text not null check (skupina in ('interni', 'beta')),
  zmeneno_at timestamptz not null default now()
);
comment on table public.feature_skupiny_servisu is 'Cílení feature flags: interní servisy a beta testeři. Nemá vliv na nároky ani oprávnění.';

create table if not exists public.feature_flagy_vybrane (
  klic text not null references public.feature_flagy (klic) on delete cascade,
  service_id uuid not null references public.services (id) on delete cascade,
  primary key (klic, service_id)
);
comment on table public.feature_flagy_vybrane is 'Feature flags: vybrané servisy pro stav „vybrané“.';

do $$
declare t text;
begin
  foreach t in array array['owner_provoz_audit', 'owner_chyby_stav', 'owner_incidenty', 'feature_flagy', 'feature_skupiny_servisu', 'feature_flagy_vybrane'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_root', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.je_root_owner()))', t || '_root', t);
    execute format('revoke all on public.%I from anon, public', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- ── 3. Centrum chyb ───────────────────────────────────────────────────────────

create or replace function public.owner_chyby_skupiny(
  p_od timestamptz,
  p_do timestamptz default now(),
  p_service_id uuid default null,
  p_platforma text default null,
  p_verze text default null,
  p_kod text default null,
  p_vcetne_testu boolean default false
)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if p_od is null or p_do < p_od or p_do - p_od > interval '31 days' then raise exception 'Období nejvýš 31 dní.' using errcode = '22023'; end if;
  with zaklad as (
    select e.*, public._chyba_otisk(e.code, e.message) as otisk
      from public.error_logs e
     where (p_vcetne_testu or not public._chyba_testovaci(e.user_id, e.context))
  ), okno as (
    select * from zaklad z
     where z.created_at >= p_od and z.created_at < p_do
       and (p_service_id is null or z.service_id = p_service_id)
       and (p_platforma is null or z.platform = p_platforma)
       and (p_verze is null or z.app_version = p_verze)
       and (p_kod is null or z.code = p_kod)
  ), skup as (
    select o.otisk, min(o.code) as kod,
           count(*) as pocet, count(distinct o.service_id) as servisu,
           min(o.created_at) as prvni, max(o.created_at) as posledni,
           array_agg(distinct o.platform) filter (where o.platform is not null) as platformy,
           array_agg(distinct o.app_version) filter (where o.app_version is not null) as verze,
           (array_agg(o.service_id order by o.created_at desc) filter (where o.service_id is not null))[1:5] as servisy_posledni
      from okno o group by o.otisk
  ), posledni as (
    select distinct on (o.otisk) o.otisk, o.message, o.source from okno o order by o.otisk, o.created_at desc
  ), vubec as (
    -- První výskyt v celé evidenci (error_logs drží 30 dní) – rozlišení nová / dlouhodobá.
    select z.otisk, min(z.created_at) as prvni_vubec, count(distinct z.service_id) as servisu_vubec
      from zaklad z where z.otisk in (select otisk from skup) group by z.otisk
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'otisk', s.otisk, 'kod', s.kod,
           'ukazka', public._provoz_sanitizuj(p.message, 300),
           'zdroj', public._provoz_sanitizuj(p.source, 120),
           'pocet', s.pocet, 'servisu', s.servisu, 'servisy', to_jsonb(coalesce(s.servisy_posledni, '{}')),
           'prvni', s.prvni, 'posledni', s.posledni, 'prvniVubec', v.prvni_vubec, 'servisuVubec', v.servisu_vubec,
           'platformy', to_jsonb(coalesce(s.platformy, '{}')), 'verze', to_jsonb(coalesce(s.verze, '{}')),
           'zavaznost', public._chyba_zavaznost(s.kod, s.pocet, s.servisu),
           'stav', coalesce(st.stav, 'novy'), 'duvod', st.duvod, 'vyresenoAt', st.vyreseno_at, 'zmenenoAt', st.zmeneno_at,
           -- Vyřešená chyba, která se objevila znovu po vyřešení, se ukáže jako znovu otevřená.
           'opakujeSe', coalesce(st.stav = 'vyresen' and s.posledni > st.vyreseno_at, false)
         ) order by s.posledni desc), '[]'::jsonb)
    into v
    from skup s
    join posledni p on p.otisk = s.otisk
    join vubec v on v.otisk = s.otisk
    left join public.owner_chyby_stav st on st.otisk = s.otisk;
  return v;
end $$;
revoke all on function public.owner_chyby_skupiny(timestamptz, timestamptz, uuid, text, text, text, boolean) from public, anon;
grant execute on function public.owner_chyby_skupiny(timestamptz, timestamptz, uuid, text, text, text, boolean) to authenticated;

-- Detail skupiny: posledních N výskytů, vyčištěné. Bez user_id (stačí servis a běh).
create or replace function public.owner_chyby_vyskyty(p_otisk text, p_limit integer default 30)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if p_otisk !~ '^[0-9a-f]{16}$' then raise exception 'Neplatný otisk.' using errcode = '22023'; end if;
  select coalesce(jsonb_agg(x order by x->>'kdy' desc), '[]'::jsonb) into v from (
    select jsonb_build_object(
             'kdy', e.created_at, 'serviceId', e.service_id, 'platforma', e.platform, 'verze', e.app_version,
             'kod', e.code, 'zdroj', public._provoz_sanitizuj(e.source, 120),
             'zprava', public._provoz_sanitizuj(e.message, 500),
             'stack', nullif(public._provoz_sanitizuj(e.stack, 2000), ''),
             -- kontext: jen klíče s krátkou vyčištěnou hodnotou
             'kontext', (select coalesce(jsonb_object_agg(k, public._provoz_sanitizuj(e.context->>k, 80)), '{}'::jsonb)
                           from jsonb_object_keys(coalesce(e.context, '{}'::jsonb)) k),
             'test', public._chyba_testovaci(e.user_id, e.context)) as x
      from public.error_logs e
     where public._chyba_otisk(e.code, e.message) = p_otisk
     order by e.created_at desc
     limit least(greatest(coalesce(p_limit, 30), 1), 100)
  ) q;
  return v;
end $$;
revoke all on function public.owner_chyby_vyskyty(text, integer) from public, anon;
grant execute on function public.owner_chyby_vyskyty(text, integer) to authenticated;

create or replace function public.owner_chyba_nastav_stav(p_otisk text, p_stav text, p_duvod text, p_klic text)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  v_pred public.owner_chyby_stav;
  v_po public.owner_chyby_stav;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if p_otisk !~ '^[0-9a-f]{16}$' then raise exception 'Neplatný otisk.' using errcode = '22023'; end if;
  if p_stav not in ('novy', 'resi_se', 'vyresen', 'ignorovan') then raise exception 'Neznámý stav.' using errcode = '22023'; end if;
  if p_stav = 'ignorovan' and char_length(btrim(coalesce(p_duvod, ''))) < 5 then raise exception 'Ignorování potřebuje důvod (aspoň 5 znaků).' using errcode = '22023'; end if;
  if p_klic is null or char_length(p_klic) < 8 then raise exception 'Chybí klíč operace.' using errcode = '22023'; end if;
  -- Dvojklik / opakované odeslání: stejný klíč = stejný výsledek, žádný druhý zápis.
  if exists (select 1 from public.owner_provoz_audit where klic = p_klic) then
    select * into v_po from public.owner_chyby_stav where otisk = p_otisk;
    return jsonb_build_object('ok', true, 'opakovani', true, 'stav', v_po.stav);
  end if;
  select * into v_pred from public.owner_chyby_stav where otisk = p_otisk for update;
  insert into public.owner_chyby_stav as s (otisk, stav, duvod, vyreseno_at, zmeneno_at, zmenil)
  values (p_otisk, p_stav, nullif(btrim(coalesce(p_duvod, '')), ''), case when p_stav = 'vyresen' then now() end, now(), auth.uid())
  on conflict (otisk) do update set stav = excluded.stav, duvod = excluded.duvod,
    vyreseno_at = case when excluded.stav = 'vyresen' then now() else null end, zmeneno_at = now(), zmenil = auth.uid()
  returning * into v_po;
  insert into public.owner_provoz_audit (objekt, objekt_id, akce, puvodni, nove, duvod, klic, kdo)
  values ('chyba', p_otisk, case when v_pred.stav = 'vyresen' and p_stav <> 'vyresen' then 'znovu_otevrena' else 'stav' end,
          case when v_pred.otisk is null then null else jsonb_build_object('stav', v_pred.stav, 'duvod', v_pred.duvod) end,
          jsonb_build_object('stav', v_po.stav, 'duvod', v_po.duvod), v_po.duvod, p_klic, auth.uid());
  return jsonb_build_object('ok', true, 'opakovani', false, 'stav', v_po.stav);
end $$;
revoke all on function public.owner_chyba_nastav_stav(text, text, text, text) from public, anon;
grant execute on function public.owner_chyba_nastav_stav(text, text, text, text) to authenticated;

-- ── 4. Incidenty ──────────────────────────────────────────────────────────────

create or replace function public.owner_incident_uloz(p_id uuid, p_data jsonb, p_klic text)
returns uuid
language plpgsql volatile security definer set search_path = public as $$
declare
  v_pred public.owner_incidenty;
  v_po public.owner_incidenty;
  v_id uuid;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if p_klic is null or char_length(p_klic) < 8 then raise exception 'Chybí klíč operace.' using errcode = '22023'; end if;
  select objekt_id::uuid into v_id from public.owner_provoz_audit where klic = p_klic and objekt = 'incident';
  if v_id is not null then return v_id; end if;
  if p_id is not null then
    select * into v_pred from public.owner_incidenty where id = p_id for update;
    if v_pred.id is null then raise exception 'Incident neexistuje.' using errcode = 'P0002'; end if;
  end if;
  if p_id is null then
    insert into public.owner_incidenty (nazev, zavaznost, casti, servisy, zacatek, konec, stav, pricina, reseni, prevence, otisky, vytvoril)
    values (btrim(p_data->>'nazev'), coalesce(p_data->>'zavaznost', 'stredni'),
            coalesce((select array_agg(x) from jsonb_array_elements_text(p_data->'casti') x), '{}'),
            coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(p_data->'servisy') x), '{}'),
            coalesce((p_data->>'zacatek')::timestamptz, now()), (p_data->>'konec')::timestamptz,
            coalesce(p_data->>'stav', 'otevreny'), nullif(btrim(p_data->>'pricina'), ''), nullif(btrim(p_data->>'reseni'), ''),
            nullif(btrim(p_data->>'prevence'), ''),
            coalesce((select array_agg(x) from jsonb_array_elements_text(p_data->'otisky') x where x ~ '^[0-9a-f]{16}$'), '{}'),
            auth.uid())
    returning * into v_po;
  else
    update public.owner_incidenty set
      nazev = coalesce(btrim(p_data->>'nazev'), nazev),
      zavaznost = coalesce(p_data->>'zavaznost', zavaznost),
      casti = case when p_data ? 'casti' then coalesce((select array_agg(x) from jsonb_array_elements_text(p_data->'casti') x), '{}') else casti end,
      servisy = case when p_data ? 'servisy' then coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(p_data->'servisy') x), '{}') else servisy end,
      zacatek = coalesce((p_data->>'zacatek')::timestamptz, zacatek),
      konec = case when p_data ? 'konec' then (p_data->>'konec')::timestamptz else konec end,
      stav = coalesce(p_data->>'stav', stav),
      pricina = case when p_data ? 'pricina' then nullif(btrim(p_data->>'pricina'), '') else pricina end,
      reseni = case when p_data ? 'reseni' then nullif(btrim(p_data->>'reseni'), '') else reseni end,
      prevence = case when p_data ? 'prevence' then nullif(btrim(p_data->>'prevence'), '') else prevence end,
      otisky = case when p_data ? 'otisky' then coalesce((select array_agg(x) from jsonb_array_elements_text(p_data->'otisky') x where x ~ '^[0-9a-f]{16}$'), '{}') else otisky end,
      zmeneno_at = now()
    where id = p_id returning * into v_po;
  end if;
  insert into public.owner_provoz_audit (objekt, objekt_id, akce, puvodni, nove, klic, kdo)
  values ('incident', v_po.id::text, case when p_id is null then 'zalozen' else 'upraven' end,
          case when v_pred.id is null then null else to_jsonb(v_pred) - 'vytvoreno_at' - 'zmeneno_at' - 'vytvoril' end,
          to_jsonb(v_po) - 'vytvoreno_at' - 'zmeneno_at' - 'vytvoril', p_klic, auth.uid());
  return v_po.id;
end $$;
revoke all on function public.owner_incident_uloz(uuid, jsonb, text) from public, anon;
grant execute on function public.owner_incident_uloz(uuid, jsonb, text) to authenticated;

-- ── 5. Feature flags ──────────────────────────────────────────────────────────

-- Je flag zapnutý pro servis? Rozsah (interní ⊂ beta; vybrané = interní + vybrané),
-- všechny závislosti zapnuté (cyklus nebo hloubka > 5 = vypnuto) a platný nárok,
-- pokud flag modul vyžaduje. Flag tedy nikdy nezpřístupní placený modul bez nároku.
create or replace function public._flag_zapnuty(p_klic text, p_service_id uuid, p_hloubka integer default 0)
returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  f public.feature_flagy;
  v_skupina text;
  v_ok boolean;
  d text;
begin
  if p_hloubka > 5 then return false; end if;
  select * into f from public.feature_flagy where klic = p_klic;
  if f.klic is null or f.stav = 'vypnuto' then return false; end if;
  select skupina into v_skupina from public.feature_skupiny_servisu where service_id = p_service_id;
  v_ok := case f.stav
    when 'vsichni' then true
    when 'beta' then v_skupina in ('interni', 'beta')
    when 'interni' then v_skupina = 'interni'
    when 'vybrane' then v_skupina = 'interni' or exists (select 1 from public.feature_flagy_vybrane v where v.klic = f.klic and v.service_id = p_service_id)
    else false end;
  if not coalesce(v_ok, false) then return false; end if;
  if f.vyzaduje_modul is not null and not exists (
    select 1 from public.service_entitlements e
     where e.service_id = p_service_id and e.module = f.vyzaduje_modul and e.active
       and (e.valid_until is null or e.valid_until > now())) then
    return false;
  end if;
  foreach d in array f.zavislosti loop
    if not public._flag_zapnuty(d, p_service_id, p_hloubka + 1) then return false; end if;
  end loop;
  return true;
end $$;
revoke all on function public._flag_zapnuty(text, uuid, integer) from public, anon, authenticated;

-- Čtečka pro běžnou aplikaci: klíče flagů zapnutých pro servis. Jen člen servisu
-- (nebo majitel Jobi). Nevrací rozsah, důvod ani seznam servisů.
create or replace function public.feature_flagy_servisu(p_service_id uuid)
returns text[]
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then return '{}'; end if;
  if not (public.je_root_owner() or exists (select 1 from public.service_memberships m where m.service_id = p_service_id and m.user_id = auth.uid())) then
    return '{}';
  end if;
  return coalesce((select array_agg(f.klic order by f.klic) from public.feature_flagy f
                    where f.stav <> 'vypnuto' and public._flag_zapnuty(f.klic, p_service_id)), '{}');
end $$;
revoke all on function public.feature_flagy_servisu(uuid) from public, anon;
grant execute on function public.feature_flagy_servisu(uuid) to authenticated;

create or replace function public.owner_flag_uloz(
  p_klic text, p_nazev text, p_popis text, p_stav text, p_duvod text,
  p_zavislosti text[], p_vyzaduje_modul text, p_vybrane uuid[], p_klic_operace text
)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  v_pred public.feature_flagy;
  v_po public.feature_flagy;
  v_vybrane_pred uuid[];
  d text;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if p_klic_operace is null or char_length(p_klic_operace) < 8 then raise exception 'Chybí klíč operace.' using errcode = '22023'; end if;
  if exists (select 1 from public.owner_provoz_audit where klic = p_klic_operace) then
    return jsonb_build_object('ok', true, 'opakovani', true);
  end if;
  if char_length(btrim(coalesce(p_duvod, ''))) < 5 then raise exception 'Změna flagu potřebuje důvod (aspoň 5 znaků).' using errcode = '22023'; end if;
  foreach d in array coalesce(p_zavislosti, '{}') loop
    if not exists (select 1 from public.feature_flagy where klic = d) then raise exception 'Závislost % neexistuje.', d using errcode = '22023'; end if;
  end loop;
  select * into v_pred from public.feature_flagy where klic = p_klic for update;
  select coalesce(array_agg(service_id order by service_id), '{}') into v_vybrane_pred from public.feature_flagy_vybrane where klic = p_klic;
  insert into public.feature_flagy as f (klic, nazev, popis, stav, duvod, zavislosti, vyzaduje_modul)
  values (p_klic, btrim(p_nazev), nullif(btrim(coalesce(p_popis, '')), ''), coalesce(p_stav, 'vypnuto'), btrim(p_duvod),
          coalesce(p_zavislosti, '{}'), nullif(btrim(coalesce(p_vyzaduje_modul, '')), ''))
  on conflict (klic) do update set nazev = excluded.nazev, popis = excluded.popis, stav = excluded.stav, duvod = excluded.duvod,
    zavislosti = excluded.zavislosti, vyzaduje_modul = excluded.vyzaduje_modul, zmeneno_at = now()
  returning * into v_po;
  -- Cyklus v závislostech odmítnout hned (vyhodnocení by ho stejně bralo jako vypnuto).
  if exists (
    with recursive z(k, cesta) as (
      select unnest(v_po.zavislosti), array[v_po.klic]
      union all
      select unnest(f.zavislosti), z.cesta || z.k from z join public.feature_flagy f on f.klic = z.k
       where not (z.k = any (z.cesta)) and cardinality(z.cesta) < 12
    ) select 1 from z where z.k = v_po.klic
  ) then raise exception 'Závislosti tvoří cyklus.' using errcode = '22023'; end if;
  if p_vybrane is not null then
    delete from public.feature_flagy_vybrane where klic = p_klic and not (service_id = any (p_vybrane));
    insert into public.feature_flagy_vybrane (klic, service_id)
    select p_klic, s.id from public.services s where s.id = any (p_vybrane) on conflict do nothing;
  end if;
  insert into public.owner_provoz_audit (objekt, objekt_id, akce, puvodni, nove, duvod, klic, kdo)
  values ('flag', p_klic, case when v_pred.klic is null then 'zalozen' else 'upraven' end,
          case when v_pred.klic is null then null else to_jsonb(v_pred) - 'vytvoreno_at' - 'zmeneno_at' || jsonb_build_object('vybrane', v_vybrane_pred) end,
          to_jsonb(v_po) - 'vytvoreno_at' - 'zmeneno_at' || jsonb_build_object('vybrane', (select coalesce(array_agg(service_id order by service_id), '{}') from public.feature_flagy_vybrane where klic = p_klic)),
          btrim(p_duvod), p_klic_operace, auth.uid());
  return jsonb_build_object('ok', true, 'opakovani', false);
end $$;
revoke all on function public.owner_flag_uloz(text, text, text, text, text, text[], text, uuid[], text) from public, anon;
grant execute on function public.owner_flag_uloz(text, text, text, text, text, text[], text, uuid[], text) to authenticated;

create or replace function public.owner_flag_skupina(p_service_id uuid, p_skupina text, p_klic_operace text)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare v_pred text;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if p_klic_operace is null or char_length(p_klic_operace) < 8 then raise exception 'Chybí klíč operace.' using errcode = '22023'; end if;
  if exists (select 1 from public.owner_provoz_audit where klic = p_klic_operace) then return jsonb_build_object('ok', true, 'opakovani', true); end if;
  if p_skupina is not null and p_skupina not in ('interni', 'beta') then raise exception 'Neznámá skupina.' using errcode = '22023'; end if;
  select skupina into v_pred from public.feature_skupiny_servisu where service_id = p_service_id;
  if p_skupina is null then
    delete from public.feature_skupiny_servisu where service_id = p_service_id;
  else
    insert into public.feature_skupiny_servisu (service_id, skupina) values (p_service_id, p_skupina)
    on conflict (service_id) do update set skupina = excluded.skupina, zmeneno_at = now();
  end if;
  insert into public.owner_provoz_audit (objekt, objekt_id, akce, puvodni, nove, klic, kdo)
  values ('skupina', p_service_id::text, 'skupina', jsonb_build_object('skupina', v_pred), jsonb_build_object('skupina', p_skupina), p_klic_operace, auth.uid());
  return jsonb_build_object('ok', true, 'opakovani', false);
end $$;
revoke all on function public.owner_flag_skupina(uuid, text, text) from public, anon;
grant execute on function public.owner_flag_skupina(uuid, text, text) to authenticated;

-- ── 6. Globální stav Jobi ─────────────────────────────────────────────────────
-- Jen to, co databáze opravdu ví: běhy pg_cron, volání pg_net, odeslaná upozornění
-- hlídače, chyby za 24 h, poslední provoz SMS/portálu/fakturace/integrací/API.
-- Každý údaj nese čas; „null“ = zdroj chybí (ne nula).
create or replace function public.owner_provoz_stav()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_od timestamptz := now() - interval '24 hours';
  v_cron jsonb;
  v_http jsonb;
  v_telemetrie jsonb;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;

  if to_regclass('cron.job_run_details') is not null and to_regclass('cron.job') is not null then
    execute $q$
      select coalesce(jsonb_agg(jsonb_build_object(
               'uloha', j.jobname, 'plan', j.schedule, 'aktivni', j.active,
               'posledniBeh', r.start_time, 'posledniStav', r.status,
               'posledniUspech', (select max(d.start_time) from cron.job_run_details d where d.jobid = j.jobid and d.status = 'succeeded'),
               'selhani24h', (select count(*) from cron.job_run_details d where d.jobid = j.jobid and d.status = 'failed' and d.start_time >= $1),
               'behu24h', (select count(*) from cron.job_run_details d where d.jobid = j.jobid and d.start_time >= $1)
             ) order by j.jobname), '[]'::jsonb)
        from cron.job j
        left join lateral (select d.start_time, d.status from cron.job_run_details d where d.jobid = j.jobid order by d.start_time desc limit 1) r on true
    $q$ into v_cron using v_od;
  end if;

  if to_regclass('net._http_response') is not null then
    execute $q$
      select jsonb_build_object('celkem', count(*),
               'selhani', count(*) filter (where timed_out or error_msg is not null or status_code is null or status_code >= 400),
               'posledni', max(created))
        from net._http_response where created >= $1
    $q$ into v_http using v_od;
  end if;

  if to_regclass('public.clen_aktivita') is not null then
    execute $q$
      select coalesce(jsonb_object_agg(platforma, jsonb_build_object('posledniDen', posledni, 'clenu7d', clenu7d)), '{}'::jsonb)
        from (select coalesce(platforma, 'unknown') as platforma, max(den) as posledni,
                     count(*) filter (where den >= (now() at time zone 'Europe/Prague')::date - 6) as clenu7d
                from public.clen_aktivita group by 1) x
    $q$ into v_telemetrie;
  end if;

  return jsonb_build_object(
    'ted', now(),
    'databaze', jsonb_build_object('verze', current_setting('server_version'), 'odpoved', now()),
    'cron', v_cron,
    'http', v_http,
    'upozorneni', (select coalesce(jsonb_agg(jsonb_build_object('druh', kind, 'pocet', n, 'posledni', posl) order by posl desc), '[]'::jsonb)
                     from (select kind, count(*) as n, max(sent_at) as posl from public.alert_events
                            where sent_at >= now() - interval '30 days' group by kind) a),
    'chyby24h', (select coalesce(jsonb_agg(jsonb_build_object('platforma', pl, 'pocet', n, 'servisu', s, 'posledni', posl, 'verze', ver) order by n desc), '[]'::jsonb)
                   from (select coalesce(platform, 'neuvedeno') as pl, count(*) as n, count(distinct service_id) as s, max(created_at) as posl,
                                (array_agg(app_version order by created_at desc) filter (where app_version is not null))[1] as ver
                           from public.error_logs
                          where created_at >= v_od and not public._chyba_testovaci(user_id, context)
                            and code not like 'edge.%' and code not like 'zaloha.%'
                          group by 1) c),
    'pady24h', (select count(*) from public.error_logs where created_at >= v_od and code = 'react.render_crash' and not public._chyba_testovaci(user_id, context)),
    'edge24h', (select coalesce(jsonb_agg(jsonb_build_object('funkce', f, 'pocet', n, 'posledni', posl) order by n desc), '[]'::jsonb)
                  from (select split_part(code, '.', 2) as f, count(*) as n, max(created_at) as posl
                          from public.error_logs where created_at >= v_od and code like 'edge.%' group by 1) e),
    'zalohy30d', (select coalesce(jsonb_agg(jsonb_build_object('kod', code, 'pocet', n, 'posledni', posl)), '[]'::jsonb)
                    from (select code, count(*) as n, max(created_at) as posl from public.error_logs
                           where created_at >= now() - interval '30 days' and code like 'zaloha.%' group by 1) z),
    'telemetrie', v_telemetrie,
    'sms', jsonb_build_object(
      'posledniOdchozi', (select max(sent_at) from public.sms_messages where direction = 'outbound'),
      'posledniPrichozi', (select max(sent_at) from public.sms_messages where direction = 'inbound'),
      'odchozich24h', (select count(*) from public.sms_messages where direction = 'outbound' and sent_at >= v_od),
      'nedoruceno24h', (select count(*) from public.sms_messages where direction = 'outbound' and sent_at >= v_od and status in ('failed', 'undelivered')),
      'zadrzeno', (select count(*) from public.sms_neprirazene where vyreseno_at is null),
      'kolize', (select count(*) from public.sms_kolize where vyreseno_at is null),
      'posledniWebhook', (select max(prijato_at) from public.sms_webhooky)),
    'portal', jsonb_build_object(
      'posledniUdalost', (select max(created_at) from public.ticket_portal_events),
      'udalosti24h', (select count(*) from public.ticket_portal_events where created_at >= v_od)),
    'fakturace', jsonb_build_object(
      'posledniFaktura', (select max(created_at) from public.jobi_faktury),
      'automat', (select automat from public.jobi_fakturace limit 1),
      'emailyChyba', (select count(*) from public.jobi_faktury_emaily where stav = 'chyba' and created_at >= now() - interval '30 days'),
      'emailyPosledni', (select max(odeslano_at) from public.jobi_faktury_emaily)),
    'integrace', (select jsonb_build_object('aktivnich', count(*) filter (where active),
                          'sChybou', count(*) filter (where active and last_error is not null and (last_ok_at is null or last_ok_at < updated_at)),
                          'posledniOk', max(last_ok_at))
                    from public.service_integrations),
    'webhooky', (select jsonb_build_object('nastaveno', count(*) filter (where public_webhook_url is not null),
                          'chybou', count(*) filter (where public_webhook_url is not null and public_webhook_last_status >= 400),
                          'posledni', max(public_webhook_last_at))
                   from public.services),
    'api', jsonb_build_object('pozadavku24h', (select coalesce(sum(pocet), 0) from public.api_read_hits where minuta >= v_od),
                              'posledni', (select max(minuta) from public.api_read_hits))
  );
end $$;
revoke all on function public.owner_provoz_stav() from public, anon;
grant execute on function public.owner_provoz_stav() to authenticated;

-- ── 7. Release Center ─────────────────────────────────────────────────────────
-- Používané verze: telemetrie (poslední hlášená verze člena, není důkaz instalace na
-- všech zařízeních) a verze uvedené v chybách za 30 dní. Bez telemetrie null.
create or replace function public.owner_verze()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tel jsonb;
  v_tel_servisy jsonb;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if to_regclass('public.clen_aktivita') is not null then
    execute $q$
      select coalesce(jsonb_agg(jsonb_build_object('platforma', platforma, 'verze', verze, 'clenu', clenu, 'servisu', servisu,
                                 'aktivnich7d', a7, 'aktivnich30d', a30, 'posledniDen', posl, 'prvniZmena', prvni) order by platforma, posl desc), '[]'::jsonb)
        from (select coalesce(platforma, 'unknown') as platforma, coalesce(verze, '') as verze, count(*) as clenu, count(distinct service_id) as servisu,
                     count(*) filter (where den >= current_date - 6) as a7, count(*) filter (where den >= current_date - 29) as a30,
                     max(den) as posl, min(zmeneno_at) as prvni
                from public.clen_aktivita a
               where not exists (select 1 from public.service_memberships m where m.service_id = a.service_id and m.user_id = a.user_id and m.skryty)
               group by 1, 2) x
    $q$ into v_tel;
    execute $q$
      select coalesce(jsonb_agg(jsonb_build_object('serviceId', service_id, 'platforma', platforma, 'verze', verze, 'posledniDen', den)), '[]'::jsonb)
        from (select distinct on (service_id, coalesce(platforma, 'unknown')) service_id, coalesce(platforma, 'unknown') as platforma, verze, den
                from public.clen_aktivita order by service_id, coalesce(platforma, 'unknown'), den desc, zmeneno_at desc) x
    $q$ into v_tel_servisy;
  end if;
  return jsonb_build_object(
    'telemetrie', v_tel,
    'telemetrieServisy', v_tel_servisy,
    'chyby', (select coalesce(jsonb_agg(jsonb_build_object('platforma', pl, 'verze', ver, 'chyb', n, 'padu', pady, 'servisu', s, 'uzivatelu', u, 'prvni', prv, 'posledni', posl) order by pl, posl desc), '[]'::jsonb)
                from (select coalesce(platform, 'neuvedeno') as pl, coalesce(app_version, '') as ver, count(*) as n,
                             count(*) filter (where code = 'react.render_crash') as pady,
                             count(distinct service_id) as s, count(distinct user_id) as u, min(created_at) as prv, max(created_at) as posl
                        from public.error_logs
                       where created_at >= now() - interval '30 days' and not public._chyba_testovaci(user_id, context)
                         and code not like 'edge.%' and code not like 'zaloha.%'
                       group by 1, 2) c),
    'chybyServisy', (select coalesce(jsonb_agg(jsonb_build_object('serviceId', service_id, 'platforma', pl, 'verze', app_version, 'posledni', created_at)), '[]'::jsonb)
                       from (select distinct on (service_id, coalesce(platform, 'neuvedeno')) service_id, coalesce(platform, 'neuvedeno') as pl, app_version, created_at
                               from public.error_logs
                              where created_at >= now() - interval '30 days' and service_id is not null and app_version is not null
                                and not public._chyba_testovaci(user_id, context)
                              order by service_id, coalesce(platform, 'neuvedeno'), created_at desc) x)
  );
end $$;
revoke all on function public.owner_verze() from public, anon;
grant execute on function public.owner_verze() to authenticated;

-- ── 8. Diagnostika servisu ────────────────────────────────────────────────────
-- Technický stav jednoho servisu pro podporu. Bez obsahu zakázek a zpráv, bez telefonů,
-- e-mailů zákazníků, konfigurace integrací (tajemství) a bez textů chyb integrací.
create or replace function public.owner_diagnostika_servisu(p_service_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tel jsonb;
  v_zmeny jsonb := '[]'::jsonb;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if not exists (select 1 from public.services where id = p_service_id) then raise exception 'Servis neexistuje.' using errcode = 'P0002'; end if;

  if to_regclass('public.clen_aktivita') is not null then
    execute $q$
      select coalesce(jsonb_agg(jsonb_build_object('platforma', coalesce(platforma, 'unknown'), 'verze', verze, 'clenu', n, 'posledniDen', posl) order by posl desc), '[]'::jsonb)
        from (select platforma, verze, count(*) as n, max(den) as posl from public.clen_aktivita where service_id = $1 group by 1, 2) x
    $q$ into v_tel using p_service_id;
  end if;

  -- Nedávné administrativní změny (jen druh a čas, bez obsahu).
  select coalesce(jsonb_agg(jsonb_build_object('kdy', kdy, 'zdroj', zdroj, 'akce', akce) order by kdy desc), '[]'::jsonb) into v_zmeny from (
    select * from (
      select at as kdy, 'platby' as zdroj, akce from public.platby_audit where service_id = p_service_id and at >= now() - interval '90 days'
      union all
      select at, 'fakturace', akce from public.jobi_fakturace_audit where service_id = p_service_id and at >= now() - interval '90 days'
      union all
      select prevedeno_at, 'nároky', 'převod ' || module from public.naroky_prevody where service_id = p_service_id and prevedeno_at >= now() - interval '90 days'
      union all
      select updated_at, 'nároky', module || case when active then ' zapnuto' else ' vypnuto' end from public.service_entitlements where service_id = p_service_id and updated_at >= now() - interval '90 days'
      union all
      select at, 'provoz', 'skupina flagů' from public.owner_provoz_audit where objekt = 'skupina' and objekt_id = p_service_id::text
      union all
      select updated_at, 'předplatné', 'změna nastavení' from public.platby_nastaveni where service_id = p_service_id and updated_at >= now() - interval '90 days'
    ) u order by kdy desc limit 40
  ) q;

  return jsonb_build_object(
    'ted', now(),
    'servis', (select jsonb_build_object('id', s.id, 'nazev', s.name, 'aktivni', s.active, 'zalozen', s.created_at, 'zkusebniDo', s.zkusebni_do,
                       'portal', s.public_slug is not null,
                       'webhook', case when s.public_webhook_url is null then null else jsonb_build_object('posledni', s.public_webhook_last_at, 'stav', s.public_webhook_last_status) end)
                 from public.services s where s.id = p_service_id),
    'predplatne', (select jsonb_build_object('tarif', p.tarif, 'aktivni', p.aktivni, 'rezim', p.rezim, 'cenaMesicne', p.cena_mesicne, 'pobockyNavic', p.pobocky_navic, 'smsBalicky', p.sms_balicky)
                     from public.platby_nastaveni p where p.service_id = p_service_id),
    'clenove', (select jsonb_build_object('celkem', count(*), 'pozastaveno', count(*) filter (where pozastaveno),
                        'role', coalesce(jsonb_object_agg(role, n) filter (where role is not null), '{}'::jsonb))
                  from (select role, pozastaveno, count(*) over (partition by role) as n from public.service_memberships where service_id = p_service_id and not skryty) m),
    'pobocek', (select count(*) from public.branches where service_id = p_service_id),
    'moduly', (select coalesce(jsonb_agg(jsonb_build_object('modul', module, 'aktivni', active, 'platnyDo', valid_until, 'kvota', quota, 'zdroj', zdroj,
                         'platny', active and (valid_until is null or valid_until > now())) order by module), '[]'::jsonb)
                 from public.service_entitlements where service_id = p_service_id),
    'integrace', (select coalesce(jsonb_agg(jsonb_build_object('poskytovatel', provider, 'aktivni', active, 'posledniOk', last_ok_at,
                            'chyba', last_error is not null and (last_ok_at is null or last_ok_at < updated_at),
                            'nastaveno', config is not null and config <> '{}'::jsonb, 'zmeneno', updated_at)), '[]'::jsonb)
                    from public.service_integrations where service_id = p_service_id),
    'sms', jsonb_build_object(
      'cisel', (select count(*) from public.service_phone_numbers where service_id = p_service_id and active),
      'segmentuMesic', (select coalesce(sum(segmenty), 0) from public.sms_rezervace where service_id = p_service_id and mesic = to_char(now() at time zone 'UTC', 'YYYY-MM') and stav <> 'uvolneno'),
      'odchozich30d', (select count(*) from public.sms_messages m join public.sms_conversations c on c.id = m.conversation_id where c.service_id = p_service_id and m.direction = 'outbound' and m.sent_at >= now() - interval '30 days'),
      'nedoruceno30d', (select count(*) from public.sms_messages m join public.sms_conversations c on c.id = m.conversation_id where c.service_id = p_service_id and m.direction = 'outbound' and m.sent_at >= now() - interval '30 days' and m.status in ('failed', 'undelivered')),
      'posledniOdchozi', (select max(m.sent_at) from public.sms_messages m join public.sms_conversations c on c.id = m.conversation_id where c.service_id = p_service_id and m.direction = 'outbound')),
    'aktivita', jsonb_build_object(
      'posledniZakazka', (select max(created_at) from public.tickets where service_id = p_service_id and ukazka = false and deleted_at is null),
      'zakazek30d', (select count(*) from public.tickets where service_id = p_service_id and ukazka = false and deleted_at is null and created_at >= now() - interval '30 days'),
      'posledniPortal', (select max(created_at) from public.ticket_portal_events where service_id = p_service_id),
      'api7d', (select coalesce(sum(pocet), 0) from public.api_read_hits where service_id = p_service_id and minuta >= now() - interval '7 days'),
      'uloziste', (select sum(bajtu) from public.uloziste_spotreba where service_id = p_service_id and den = (select max(den) from public.uloziste_spotreba))),
    'telemetrie', v_tel,
    'chybyVerze', (select coalesce(jsonb_agg(jsonb_build_object('platforma', pl, 'verze', ver, 'posledni', posl, 'pocet', n) order by posl desc), '[]'::jsonb)
                     from (select coalesce(platform, 'neuvedeno') as pl, app_version as ver, max(created_at) as posl, count(*) as n from public.error_logs
                            where service_id = p_service_id and created_at >= now() - interval '30 days' and not public._chyba_testovaci(user_id, context)
                            group by 1, 2) c),
    'zmeny', v_zmeny,
    'incidenty', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'nazev', nazev, 'zavaznost', zavaznost, 'stav', stav, 'zacatek', zacatek, 'konec', konec, 'casti', casti) order by zacatek desc), '[]'::jsonb)
                    from public.owner_incidenty where p_service_id = any (servisy) or (cardinality(servisy) = 0 and zacatek >= now() - interval '30 days'))
  );
end $$;
revoke all on function public.owner_diagnostika_servisu(uuid) from public, anon;
grant execute on function public.owner_diagnostika_servisu(uuid) to authenticated;

-- ── 9. Spotřeba a kapacita – doplňky ke stávajícím zdrojům ───────────────────
-- Členové, pobočky, API požadavky (api_read_hits drží 30 dní) a úložiště po měsících
-- (poslední denní snímek v měsíci, 6 měsíců). SMS a zakázky dává owner_spotreba_servisu.
create or replace function public.owner_spotreba_doplnek()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'ted', now(),
    'apiOd', (select min(minuta) from public.api_read_hits),
    'servisy', (select coalesce(jsonb_agg(jsonb_build_object(
        'serviceId', s.id,
        'clenu', (select count(*) from public.service_memberships m where m.service_id = s.id and not m.skryty),
        'pobocek', (select count(*) from public.branches b where b.service_id = s.id),
        'api7d', (select coalesce(sum(pocet), 0) from public.api_read_hits h where h.service_id = s.id and h.minuta >= now() - interval '7 days'),
        'apiPred7d', (select coalesce(sum(pocet), 0) from public.api_read_hits h where h.service_id = s.id and h.minuta >= now() - interval '14 days' and h.minuta < now() - interval '7 days'),
        'ulozisteMesice', (select coalesce(jsonb_object_agg(m, b), '{}'::jsonb) from (
            select to_char(u.den, 'YYYY-MM') as m, sum(u.bajtu) as b from public.uloziste_spotreba u
             where u.service_id = s.id and u.den >= (date_trunc('month', now()) - interval '5 months')::date
               and u.den = (select max(u2.den) from public.uloziste_spotreba u2 where to_char(u2.den, 'YYYY-MM') = to_char(u.den, 'YYYY-MM'))
             group by 1) x)
      )), '[]'::jsonb) from public.services s)
  );
end $$;
revoke all on function public.owner_spotreba_doplnek() from public, anon;
grant execute on function public.owner_spotreba_doplnek() to authenticated;

-- ── 10. SMS – doručování ──────────────────────────────────────────────────────
-- Stav doručení odchozích SMS po servisech (jen počty podle stavu Twilia, žádný text ani telefon).
create or replace function public.owner_sms_doruceni(p_dni integer default 30)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_od timestamptz := now() - make_interval(days => least(greatest(coalesce(p_dni, 30), 1), 400));
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'od', v_od,
    'servisy', (select coalesce(jsonb_agg(jsonb_build_object('serviceId', service_id, 'odchozich', n, 'doruceno', d, 'nedoruceno', f, 'bezStavu', bez, 'prichozich', p, 'posledniNedoruceni', pf)), '[]'::jsonb)
                  from (select c.service_id,
                               count(*) filter (where m.direction = 'outbound') as n,
                               count(*) filter (where m.direction = 'outbound' and m.status = 'delivered') as d,
                               count(*) filter (where m.direction = 'outbound' and m.status in ('failed', 'undelivered')) as f,
                               count(*) filter (where m.direction = 'outbound' and m.status is null) as bez,
                               count(*) filter (where m.direction = 'inbound') as p,
                               max(m.sent_at) filter (where m.direction = 'outbound' and m.status in ('failed', 'undelivered')) as pf
                          from public.sms_messages m join public.sms_conversations c on c.id = m.conversation_id
                         where m.sent_at >= v_od group by c.service_id) x),
    'mesice', (select coalesce(jsonb_agg(jsonb_build_object('mesic', mesic, 'odchozich', o, 'prichozich', p, 'nedoruceno', f) order by mesic), '[]'::jsonb)
                 from (select to_char(m.sent_at at time zone 'Europe/Prague', 'YYYY-MM') as mesic,
                              count(*) filter (where m.direction = 'outbound') as o, count(*) filter (where m.direction = 'inbound') as p,
                              count(*) filter (where m.direction = 'outbound' and m.status in ('failed', 'undelivered')) as f
                         from public.sms_messages m where m.sent_at >= date_trunc('month', now()) - interval '5 months' group by 1) y)
  );
end $$;
revoke all on function public.owner_sms_doruceni(integer) from public, anon;
grant execute on function public.owner_sms_doruceni(integer) to authenticated;

-- ── 11. Kontroly integrity (jen čtení) ───────────────────────────────────────
-- Každá kontrola vrací nejvýš 100 nálezů. Nic se neopravuje; výsledek je seznam
-- problémů k prověření. Popisy neobsahují osobní údaje (jen částky, data, názvy servisů).
create or replace function public.owner_kontroly_integrity()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_nalezy jsonb := '[]'::jsonb;
  v jsonb;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;

  -- 1) Podezřelé duplicitní platby: stejný servis (nebo VS), částka a den, nezrušené.
  select coalesce(jsonb_agg(x), '[]'::jsonb) into v from (
    select jsonb_build_object('kontrola', 'duplicitni_platby', 'zavaznost', 'vysoka', 'serviceId', min(p.service_id::text),
             'objekt', 'jobi_platby_prijate', 'ids', jsonb_agg(p.id),
             'popis', format('%s přijaté platby po %s Kč ze dne %s', count(*), p.castka, to_char(p.prijato, 'DD. MM. YYYY'))) as x
      from public.jobi_platby_prijate p where p.stav <> 'zrusena'
     group by coalesce(p.service_id::text, 'vs:' || coalesce(p.vs, p.id::text)), p.castka, p.prijato having count(*) > 1 limit 100) q;
  v_nalezy := v_nalezy || v;

  -- 2) Nesoulad faktura – platby.
  select coalesce(jsonb_agg(x), '[]'::jsonb) into v from (
    select jsonb_build_object('kontrola', 'faktura_platby', 'zavaznost', case when f.stav = 'zaplacena' and f.uhrazeno < f.castka then 'vysoka' else 'stredni' end,
             'serviceId', f.service_id, 'objekt', 'jobi_faktury', 'ids', jsonb_build_array(f.id),
             'popis', format('Faktura %s: %s', f.cislo, case
               when a.soucet is not null and abs(a.soucet - f.uhrazeno) > 0.009 then format('uhrazeno %s Kč, ale přiřazené platby dávají %s Kč', f.uhrazeno, a.soucet)
               when f.stav = 'zaplacena' and f.uhrazeno < f.castka and a.soucet is not null then format('stav zaplacena, uhrazeno jen %s z %s Kč', f.uhrazeno, f.castka)
               when f.stav in ('vystavena', 'odeslana') and f.uhrazeno >= f.castka then format('uhrazeno %s Kč, ale stav %s', f.uhrazeno, f.stav)
               else format('uhrazeno %s Kč je víc než částka %s Kč', f.uhrazeno, f.castka) end)) as x
      from public.jobi_faktury f
      left join lateral (select sum(al.castka) as soucet from public.jobi_platby_alokace al where al.faktura_id = f.id and al.zruseno_at is null) a on true
     where f.druh <> 'opravna' and f.stav <> 'stornovana'
       and ((a.soucet is not null and abs(a.soucet - f.uhrazeno) > 0.009)
         or (f.stav = 'zaplacena' and f.uhrazeno < f.castka and a.soucet is not null)
         or (f.stav in ('vystavena', 'odeslana') and f.uhrazeno >= f.castka)
         or f.uhrazeno > f.castka + 0.009)
     limit 100) q;
  v_nalezy := v_nalezy || v;

  -- 2b) Spárovaná platba bez platného přiřazení.
  select coalesce(jsonb_agg(x), '[]'::jsonb) into v from (
    select jsonb_build_object('kontrola', 'faktura_platby', 'zavaznost', 'stredni', 'serviceId', p.service_id, 'objekt', 'jobi_platby_prijate', 'ids', jsonb_build_array(p.id),
             'popis', format('Platba %s Kč ze dne %s je spárovaná, ale nemá žádné platné přiřazení k faktuře ani kredit', p.castka, to_char(p.prijato, 'DD. MM. YYYY'))) as x
      from public.jobi_platby_prijate p
     where p.stav = 'sparovana'
       and not exists (select 1 from public.jobi_platby_alokace a where a.platba_id = p.id and a.zruseno_at is null)
       and not exists (select 1 from public.jobi_kredity k where k.platba_id = p.id)
     limit 100) q;
  v_nalezy := v_nalezy || v;

  -- 3) Nekonzistentní nároky.
  select coalesce(jsonb_agg(x), '[]'::jsonb) into v from (
    select jsonb_build_object('kontrola', 'naroky', 'zavaznost', 'vysoka', 'serviceId', e.service_id, 'objekt', 'service_entitlements', 'ids', jsonb_build_array(e.id),
             'popis', format('Nárok „%s“ ze zdroje faktura, ale servis nemá žádnou nestornovanou fakturu', e.module)) as x
      from public.service_entitlements e
     where e.zdroj = 'faktura' and e.active and (e.valid_until is null or e.valid_until > now())
       and not exists (select 1 from public.jobi_faktury f where f.service_id = e.service_id and f.stav <> 'stornovana')
    union all
    select jsonb_build_object('kontrola', 'naroky', 'zavaznost', 'nizka', 'serviceId', e.service_id, 'objekt', 'service_entitlements', 'ids', jsonb_build_array(e.id),
             'popis', format('Nárok „%s“ je aktivní, ale platnost skončila %s (čtení ho bere jako neplatný)', e.module, to_char(e.valid_until, 'DD. MM. YYYY')))
      from public.service_entitlements e where e.active and e.valid_until < now() - interval '1 day'
    union all
    select jsonb_build_object('kontrola', 'naroky', 'zavaznost', 'nizka', 'serviceId', e.service_id, 'objekt', 'service_entitlements', 'ids', jsonb_build_array(e.id),
             'popis', format('Platný nárok „%s“ u deaktivovaného servisu', e.module))
      from public.service_entitlements e join public.services s on s.id = e.service_id
     where not s.active and e.active and (e.valid_until is null or e.valid_until > now())
     limit 100) q;
  v_nalezy := v_nalezy || v;

  -- 4) Chybějící konfigurace integrací.
  select coalesce(jsonb_agg(x), '[]'::jsonb) into v from (
    select jsonb_build_object('kontrola', 'integrace', 'zavaznost', case when i.config is null or i.config = '{}'::jsonb then 'vysoka' else 'stredni' end,
             'serviceId', i.service_id, 'objekt', 'service_integrations', 'ids', jsonb_build_array(i.provider),
             'popis', case
               when i.config is null or i.config = '{}'::jsonb then format('Integrace %s je zapnutá bez konfigurace', i.provider)
               when i.provider = 'idoklad' and not (i.config ? 'client_id' and i.config ? 'client_secret') then 'iDoklad je zapnutý bez client_id nebo client_secret'
               else format('Integrace %s: poslední pokus skončil chybou%s', i.provider, case when i.last_ok_at is null then ', nikdy neproběhla úspěšně' else '' end) end) as x
      from public.service_integrations i
     where i.active and (i.config is null or i.config = '{}'::jsonb
        or (i.provider = 'idoklad' and not (i.config ? 'client_id' and i.config ? 'client_secret'))
        or (i.last_error is not null and (i.last_ok_at is null or i.last_ok_at < i.updated_at)))
     limit 100) q;
  v_nalezy := v_nalezy || v;

  -- 5) Neplatné vazby.
  select coalesce(jsonb_agg(x), '[]'::jsonb) into v from (
    select jsonb_build_object('kontrola', 'vazby', 'zavaznost', 'stredni', 'serviceId', m.service_id, 'objekt', 'service_memberships', 'ids', jsonb_build_array(m.user_id),
             'popis', 'Člen má domovskou pobočku z jiného servisu') as x
      from public.service_memberships m join public.branches b on b.id = m.home_branch_id
     where b.service_id <> m.service_id
    union all
    select jsonb_build_object('kontrola', 'vazby', 'zavaznost', 'nizka', 'serviceId', m.service_id, 'objekt', 'service_memberships', 'ids', jsonb_build_array(m.user_id),
             'popis', 'Člen má v seznamu poboček pobočku, která v servisu neexistuje')
      from public.service_memberships m
     where m.branch_ids is not null and exists (select 1 from unnest(m.branch_ids) bid where not exists (select 1 from public.branches b where b.id = bid and b.service_id = m.service_id))
    union all
    select jsonb_build_object('kontrola', 'vazby', 'zavaznost', 'vysoka', 'serviceId', f.service_id, 'objekt', 'jobi_platby_alokace', 'ids', jsonb_build_array(a.id),
             'popis', format('Platba jiného servisu je přiřazená k faktuře %s', f.cislo))
      from public.jobi_platby_alokace a join public.jobi_faktury f on f.id = a.faktura_id join public.jobi_platby_prijate p on p.id = a.platba_id
     where a.zruseno_at is null and p.service_id is not null and f.service_id is not null and p.service_id <> f.service_id
    union all
    select jsonb_build_object('kontrola', 'vazby', 'zavaznost', 'vysoka', 'serviceId', f.service_id, 'objekt', 'jobi_faktury', 'ids', jsonb_build_array(f.id),
             'popis', format('Opravný doklad %s opravuje fakturu jiného servisu', f.cislo))
      from public.jobi_faktury f join public.jobi_faktury o on o.id = f.opravuje_id
     where f.service_id is distinct from o.service_id
     limit 100) q;
  v_nalezy := v_nalezy || v;

  -- 6) Chybějící povinné údaje.
  select coalesce(jsonb_agg(x), '[]'::jsonb) into v from (
    (select jsonb_build_object('kontrola', 'povinne_udaje', 'zavaznost', 'vysoka', 'serviceId', s.id, 'objekt', 'services', 'ids', jsonb_build_array(s.id),
             'popis', 'Aktivní servis nemá žádného viditelného vlastníka') as x
      from public.services s
     where s.active and not exists (select 1 from public.service_memberships m where m.service_id = s.id and m.role = 'owner' and not m.skryty)
     order by s.created_at desc limit 50)
    union all
    (select jsonb_build_object('kontrola', 'povinne_udaje', 'zavaznost', 'vysoka', 'serviceId', s.id, 'objekt', 'services', 'ids', jsonb_build_array(s.id),
             'popis', 'Servis nemá žádné stavy zakázek (aplikace nemá do čeho zakládat)')
      from public.services s
     where s.active and not exists (select 1 from public.service_statuses st where st.service_id = s.id)
     order by s.created_at desc limit 50)
    union all
    select jsonb_build_object('kontrola', 'povinne_udaje', 'zavaznost', 'stredni', 'serviceId', p.service_id, 'objekt', 'platby_nastaveni', 'ids', jsonb_build_array(p.service_id),
             'popis', format('Platící servis (%s Kč měsíčně) nemá fakturační e-mail', p.cena_mesicne))
      from public.platby_nastaveni p
     where p.aktivni and p.cena_mesicne > 0 and coalesce(p.rezim, 'standard') not in ('interni', 'testovaci')
       and coalesce(btrim(p.fakturacni_email), '') = ''
    union all
    select jsonb_build_object('kontrola', 'povinne_udaje', 'zavaznost', 'vysoka', 'serviceId', null, 'objekt', 'jobi_fakturace', 'ids', '[]'::jsonb,
             'popis', 'Fakturační údaje Jobi (dodavatel) nejsou úplné: chybí název, IČO nebo adresa')
      from public.jobi_fakturace j
     where coalesce(btrim(j.dodavatel_nazev), '') = '' or coalesce(btrim(j.dodavatel_ico), '') = '' or coalesce(btrim(j.dodavatel_ulice), '') = '' or coalesce(btrim(j.dodavatel_mesto), '') = ''
     limit 150) q;
  v_nalezy := v_nalezy || v;

  return jsonb_build_object('ted', now(), 'nalezy', v_nalezy);
end $$;
revoke all on function public.owner_kontroly_integrity() from public, anon;
grant execute on function public.owner_kontroly_integrity() to authenticated;

comment on function public.owner_provoz_stav() is 'Owner: globální stav Jobi z dat, která databáze opravdu má (cron, pg_net, hlídač, chyby, SMS, portál, fakturace, integrace, API). Jen majitel Jobi.';
comment on function public.owner_kontroly_integrity() is 'Owner: read-only kontroly integrity dat. Vrací problémy k prověření, nic neopravuje. Jen majitel Jobi.';

notify pgrst, 'reload schema';
