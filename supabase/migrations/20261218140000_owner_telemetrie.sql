-- Minimální agregovaná telemetrie pro Jobi Owner (docs/OWNER_2.md, kap. 9).
--
-- Co se ukládá (a nic víc):
--   clen_aktivita      – jeden řádek na člena servisu: poslední den, kdy měl aplikaci
--                        otevřenou, a s jakou platformou a verzí. Přepisuje se nejvýš
--                        jednou denně (a při změně verze); žádná historie, žádné kliky,
--                        žádné stránky, žádné IP adresy ani user agent.
--   onboarding_kroky   – kdy servis poprvé splnil krok „První kroky“. Zapisuje se jednou,
--                        nikdy se nepřepisuje.
-- Retence: clen_aktivita se maže s členstvím (trigger) a řádky starší 400 dní uklízí
-- denní úloha; onboarding_kroky se maže se servisem (FK cascade). Telemetrie je oddělená
-- od plateb a finančního centra.
--
-- Zápis jen přes security definer funkce, které ověří členství volajícího. Číst smí jen
-- majitel Jobi (RLS je_root_owner()).
--
-- ROLLBACK:
--   select cron.unschedule('jobi-uklid-telemetrie');            -- pokud pg_cron
--   drop function if exists public.telemetrie_aktivita(uuid, text, text);
--   drop function if exists public.telemetrie_onboarding(uuid, text[]);
--   drop function if exists public.telemetrie_uklid();
--   drop trigger if exists clen_aktivita_po_odchodu on public.service_memberships;
--   drop function if exists public._clen_aktivita_po_odchodu();
--   drop table if exists public.clen_aktivita, public.onboarding_kroky;

create table if not exists public.clen_aktivita (
  service_id uuid not null references public.services (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  den date not null,
  platforma text check (platforma in ('web', 'macos', 'windows', 'ios', 'android', 'unknown')),
  verze text check (char_length(verze) <= 32),
  zmeneno_at timestamptz not null default now(),
  primary key (service_id, user_id)
);
comment on table public.clen_aktivita is 'Owner telemetrie: poslední den aktivity člena + platforma a verze. Bez historie, max. 1 zápis denně.';

create table if not exists public.onboarding_kroky (
  service_id uuid not null references public.services (id) on delete cascade,
  krok text not null check (krok in ('firma', 'zkratka', 'kontakt', 'zakazka', 'tym', 'jobidocs')),
  hotovo_at timestamptz not null default now(),
  primary key (service_id, krok)
);
comment on table public.onboarding_kroky is 'Owner telemetrie: kdy servis poprvé splnil krok První kroky. Zapisuje se jednou.';

alter table public.clen_aktivita enable row level security;
alter table public.onboarding_kroky enable row level security;
drop policy if exists clen_aktivita_root on public.clen_aktivita;
create policy clen_aktivita_root on public.clen_aktivita for select to authenticated using (public.je_root_owner());
drop policy if exists onboarding_kroky_root on public.onboarding_kroky;
create policy onboarding_kroky_root on public.onboarding_kroky for select to authenticated using (public.je_root_owner());
revoke all on public.clen_aktivita, public.onboarding_kroky from anon;
revoke insert, update, delete, truncate on public.clen_aktivita, public.onboarding_kroky from authenticated;
grant select on public.clen_aktivita, public.onboarding_kroky to authenticated;

-- Zápis aktivity: jen vlastní řádek, jen člen servisu, nejvýš jednou za pražský den
-- (nebo když se změní verze či platforma).
create or replace function public.telemetrie_aktivita(p_service_id uuid, p_platforma text, p_verze text)
returns void
language plpgsql
volatile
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
  if not exists (select 1 from public.service_memberships m where m.service_id = p_service_id and m.user_id = v_uid) then return; end if;
  -- Majitel Jobi v cizím servisu (podpora) se nepočítá jako aktivita servisu.
  if v_uid = public.root_owner_id() then return; end if;
  insert into public.clen_aktivita as a (service_id, user_id, den, platforma, verze)
  values (p_service_id, v_uid, v_den, v_platforma, v_verze)
  on conflict (service_id, user_id) do update
    set den = excluded.den, platforma = excluded.platforma, verze = excluded.verze, zmeneno_at = now()
    where a.den < excluded.den or a.verze is distinct from excluded.verze or a.platforma is distinct from excluded.platforma;
end $$;

-- Zápis splněných kroků: jen člen servisu; první splnění zůstává.
create or replace function public.telemetrie_onboarding(p_service_id uuid, p_kroky text[])
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or p_kroky is null or cardinality(p_kroky) = 0 or cardinality(p_kroky) > 20 then return; end if;
  if not exists (select 1 from public.service_memberships m where m.service_id = p_service_id and m.user_id = v_uid) then return; end if;
  if v_uid = public.root_owner_id() then return; end if;
  insert into public.onboarding_kroky (service_id, krok)
  select p_service_id, k from unnest(p_kroky) k
   where k in ('firma', 'zkratka', 'kontakt', 'zakazka', 'tym', 'jobidocs')
  on conflict (service_id, krok) do nothing;
end $$;

-- Odchod ze servisu: aktivita člena se maže hned.
create or replace function public._clen_aktivita_po_odchodu()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.clen_aktivita where service_id = old.service_id and user_id = old.user_id;
  return old;
end $$;
drop trigger if exists clen_aktivita_po_odchodu on public.service_memberships;
create trigger clen_aktivita_po_odchodu after delete on public.service_memberships
  for each row execute function public._clen_aktivita_po_odchodu();

create or replace function public.telemetrie_uklid()
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.clen_aktivita where den < (now() at time zone 'Europe/Prague')::date - 400;
$$;

revoke all on function public.telemetrie_aktivita(uuid, text, text) from public, anon;
revoke all on function public.telemetrie_onboarding(uuid, text[]) from public, anon;
revoke all on function public._clen_aktivita_po_odchodu() from public, anon, authenticated;
revoke all on function public.telemetrie_uklid() from public, anon, authenticated;
grant execute on function public.telemetrie_aktivita(uuid, text, text) to authenticated;
grant execute on function public.telemetrie_onboarding(uuid, text[]) to authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('jobi-uklid-telemetrie') where exists (select 1 from cron.job where jobname = 'jobi-uklid-telemetrie');
    perform cron.schedule('jobi-uklid-telemetrie', '40 3 * * *', 'SELECT public.telemetrie_uklid()');
  end if;
end $$;
