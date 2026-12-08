-- ============================================================================
-- Owner 2.0, bod 34 – výkon Centra chyb (měření v docs/OWNER_2_VYKON.md)
-- ============================================================================
--
-- Problém: owner_chyby_skupiny a owner_chyby_vyskyty počítaly otisk chyby
-- (_chyba_otisk = md5 z kódu a hlášky normalizované 10 regulárními výrazy)
-- pro KAŽDÝ řádek error_logs při každém otevření Centra chyb / Diagnostiky
-- servisu – i mimo zvolené období („první výskyt vůbec“). Funkce mají
-- `set search_path`, takže se neinlinují; jeden otisk stojí ~40 µs.
-- Synteticky: 5 000 řádků → 0,23 s, 46 500 → ~2 s, 155 000 → ~7 s.
--
-- Náprava (výsledek funkcí se nemění, ověřeno SQL testem
-- supabase/tests/owner_vykon.sql):
--   1. Výrazový index error_logs (otisk, created_at desc): otisk se spočítá
--      jednou při zápisu chyby, čtení podle otisku jde indexem.
--   2. owner_chyby_skupiny: otisk se počítá jen pro řádky ve zvoleném období
--      (index na created_at už existuje) a „první výskyt vůbec“ se dohledá
--      indexem jen pro otisky, které se v období objevily.
--   owner_chyby_vyskyty se nemění – index použije sama (where otisk = … order by created_at desc limit).
--
-- ZÁMKY A NASAZENÍ: `create index` v transakci migrace drží na error_logs zámek
-- SHARE po dobu stavby – zápisy chyb (edge funkce error-log, klient) počkají.
-- error_logs drží ~30 dní (dnes stovky až nízké tisíce řádků) → desítky ms.
-- Kdyby tabulka do nasazení výrazně narostla, založit index předem ručně mimo
-- transakci se stejným názvem (migrace ho pak díky `if not exists` přeskočí):
--   create index concurrently if not exists error_logs_otisk_cas
--     on public.error_logs (public._chyba_otisk(code, message), created_at desc);
-- Zápis do error_logs pak navíc spočítá jeden otisk (~40 µs) – zanedbatelné.
--
-- POZOR při budoucí změně _chyba_normalizace / _chyba_otisk: výrazový index
-- drží staré otisky. Po `create or replace` těch funkcí je nutné
-- `reindex index concurrently public.error_logs_otisk_cas;` (jinak by čtení
-- podle otisku přes index vracelo neúplné výsledky).
--
-- ROLLBACK (migrace vpřed):
--   drop index if exists public.error_logs_otisk_cas;
--   + vrátit tělo owner_chyby_skupiny z 20261223100000_owner_provoz.sql
--     (funkčně totožné, jen pomalejší).
-- ============================================================================

create index if not exists error_logs_otisk_cas
  on public.error_logs (public._chyba_otisk(code, message), created_at desc);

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
  with okno as (
    -- Otisk jen pro řádky v období (index idx_error_logs_created_at), ne pro celou tabulku.
    select e.created_at, e.service_id, e.platform, e.app_version, e.code, e.message, e.source,
           public._chyba_otisk(e.code, e.message) as otisk
      from public.error_logs e
     where e.created_at >= p_od and e.created_at < p_do
       and (p_vcetne_testu or not public._chyba_testovaci(e.user_id, e.context))
       and (p_service_id is null or e.service_id = p_service_id)
       and (p_platforma is null or e.platform = p_platforma)
       and (p_verze is null or e.app_version = p_verze)
       and (p_kod is null or e.code = p_kod)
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
    -- Dohledá se indexem error_logs_otisk_cas jen pro otisky z období.
    select s.otisk, x.prvni_vubec, x.servisu_vubec
      from skup s
     cross join lateral (
       select min(e.created_at) as prvni_vubec, count(distinct e.service_id) as servisu_vubec
         from public.error_logs e
        where public._chyba_otisk(e.code, e.message) = s.otisk
          and (p_vcetne_testu or not public._chyba_testovaci(e.user_id, e.context))
     ) x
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
