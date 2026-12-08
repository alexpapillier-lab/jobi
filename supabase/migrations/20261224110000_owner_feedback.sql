-- ============================================================================
-- Owner 2.0, etapa 7 (proud D): Feedback Center – evidence zpětné vazby
-- ============================================================================
--
-- PROČ: požadavky zákazníků (funkce, chyby, UX, obchod, integrace, ceny) jsou
-- dnes v e-mailech a hlavě majitele. Owner potřebuje jednu evidenci s počtem
-- NEZÁVISLÝCH zákazníků, prioritou, stavem a odkazem na GitHub – ne druhý
-- systém řízení vývoje (vývoj dál běží v GitHub issues/PR).
--
-- CO:
--   feedback_pozadavky – požadavek (typ, název, popis, priorita, stav, přijato,
--                        interní poznámka, odkaz na GitHub issue/PR, sloupec
--                        jednoduché roadmapy Teď / Další / Později).
--                        Sloučení podobných = sloucen_do (původní řádek zůstává).
--   feedback_zdroje    – KDO o požadavek požádal (servis nebo jméno zájemce,
--                        kanál, datum). Zdroj zůstává u původního požadavku
--                        i po sloučení – původ se neztratí, rozdělení vrací stav.
--   feedback_audit     – každá změna požadavku a zdroje (kdo, kdy, co).
--
-- OPRÁVNĚNÍ: jen majitel Jobi (RLS je_root_owner()). Zápis jen přes RPC
-- rust_feedback_* s idempotentním klíčem `klic` (dvojklik = jeden záznam).
-- anon nemá nic; mazat nejde (zdroj se ruší s důvodem, požadavek se zamítá).
-- Zákazníci servisů nic z toho nevidí.
--
-- ROLLBACK:
--   drop function if exists public.rust_feedback_uloz(uuid, jsonb, text);
--   drop function if exists public.rust_feedback_zdroj(uuid, uuid, text, text, date, text, text);
--   drop function if exists public.rust_feedback_zdroj_zrus(uuid, text);
--   drop function if exists public.rust_feedback_sloucit(uuid, uuid, text);
--   drop function if exists public.rust_feedback_rozdelit(uuid);
--   drop table if exists public.feedback_audit, public.feedback_zdroje, public.feedback_pozadavky;
--   drop function if exists public._feedback_audit();
-- ============================================================================

create table if not exists public.feedback_pozadavky (
  id uuid primary key default gen_random_uuid(),
  typ text not null check (typ in ('funkce', 'chyba', 'ux', 'obchod', 'integrace', 'cena')),
  nazev text not null check (length(btrim(nazev)) between 1 and 200),
  popis text check (popis is null or length(popis) <= 5000),
  priorita text not null default 'stredni' check (priorita in ('nizka', 'stredni', 'vysoka', 'kriticka')),
  stav text not null default 'novy' check (stav in ('novy', 'posuzuje_se', 'planovano', 've_vyvoji', 'hotovo', 'zamitnuto')),
  prijato date not null default current_date,
  poznamka text check (poznamka is null or length(poznamka) <= 5000),
  github_url text check (github_url is null or github_url ~ '^https://github\.com/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+/(issues|pull)/[0-9]+$'),
  roadmapa text check (roadmapa is null or roadmapa in ('ted', 'dalsi', 'pozdeji')),
  sloucen_do uuid references public.feedback_pozadavky (id) on delete restrict,
  sloucen_at timestamptz,
  sloucen_duvod text check (sloucen_duvod is null or length(sloucen_duvod) <= 500),
  klic text unique check (klic is null or length(klic) between 8 and 100),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  check (sloucen_do is null or sloucen_do <> id),
  check ((sloucen_do is null) = (sloucen_at is null))
);
create index if not exists feedback_pozadavky_sloucen on public.feedback_pozadavky (sloucen_do) where sloucen_do is not null;
comment on table public.feedback_pozadavky is 'Owner: zpětná vazba zákazníků Jobi (jen majitel aplikace). Sloučení zachovává původní řádky.';

create table if not exists public.feedback_zdroje (
  id uuid primary key default gen_random_uuid(),
  pozadavek_id uuid not null references public.feedback_pozadavky (id) on delete restrict,
  service_id uuid references public.services (id) on delete set null,
  zakaznik text check (zakaznik is null or length(btrim(zakaznik)) between 1 and 200),
  kanal text not null default 'jine' check (kanal in ('email', 'telefon', 'chat', 'osobne', 'aplikace', 'jine')),
  prijato date not null default current_date,
  poznamka text check (poznamka is null or length(poznamka) <= 2000),
  zruseno_at timestamptz,
  zruseno_duvod text check (zruseno_duvod is null or length(zruseno_duvod) <= 500),
  klic text unique check (klic is null or length(klic) between 8 and 100),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  check (service_id is not null or zakaznik is not null),
  check (zruseno_at is null or zruseno_duvod is not null)
);
create index if not exists feedback_zdroje_pozadavek on public.feedback_zdroje (pozadavek_id);
create index if not exists feedback_zdroje_servis on public.feedback_zdroje (service_id) where service_id is not null;
comment on table public.feedback_zdroje is 'Owner: kdo o požadavek požádal (servis nebo zájemce). Zůstává u původního požadavku i po sloučení.';

create table if not exists public.feedback_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kdo uuid,
  tabulka text not null,
  zaznam uuid not null,
  akce text not null,
  puvodni jsonb,
  nove jsonb
);
create index if not exists feedback_audit_zaznam on public.feedback_audit (zaznam, at);

alter table public.feedback_pozadavky enable row level security;
alter table public.feedback_zdroje enable row level security;
alter table public.feedback_audit enable row level security;
drop policy if exists feedback_pozadavky_root on public.feedback_pozadavky;
create policy feedback_pozadavky_root on public.feedback_pozadavky for select to authenticated using (public.je_root_owner());
drop policy if exists feedback_zdroje_root on public.feedback_zdroje;
create policy feedback_zdroje_root on public.feedback_zdroje for select to authenticated using (public.je_root_owner());
drop policy if exists feedback_audit_root on public.feedback_audit;
create policy feedback_audit_root on public.feedback_audit for select to authenticated using (public.je_root_owner());
revoke all on public.feedback_pozadavky, public.feedback_zdroje, public.feedback_audit from anon;
revoke insert, update, delete, truncate on public.feedback_pozadavky, public.feedback_zdroje, public.feedback_audit from authenticated;
grant select on public.feedback_pozadavky, public.feedback_zdroje, public.feedback_audit to authenticated;

create or replace function public._feedback_audit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.feedback_audit (kdo, tabulka, zaznam, akce, puvodni, nove)
  values (auth.uid(), tg_table_name, new.id, lower(tg_op),
          case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new));
  return new;
end $$;
revoke all on function public._feedback_audit() from public, anon, authenticated;
drop trigger if exists feedback_pozadavky_audit on public.feedback_pozadavky;
create trigger feedback_pozadavky_audit after insert or update on public.feedback_pozadavky for each row execute function public._feedback_audit();
drop trigger if exists feedback_zdroje_audit on public.feedback_zdroje;
create trigger feedback_zdroje_audit after insert or update on public.feedback_zdroje for each row execute function public._feedback_audit();

-- ── Zápis ───────────────────────────────────────────────────────────────────

-- Založení (p_id null) nebo úprava požadavku. Stejný klíč = vrátí existující id.
create or replace function public.rust_feedback_uloz(p_id uuid, p_data jsonb, p_klic text default null)
returns uuid
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_id is null then
    if p_klic is not null then
      select id into v_id from public.feedback_pozadavky where klic = p_klic;
      if found then return v_id; end if;
    end if;
    insert into public.feedback_pozadavky (typ, nazev, popis, priorita, stav, prijato, poznamka, github_url, roadmapa, klic, created_by)
    values (p_data->>'typ', btrim(p_data->>'nazev'), nullif(p_data->>'popis', ''), coalesce(p_data->>'priorita', 'stredni'),
            coalesce(p_data->>'stav', 'novy'), coalesce((p_data->>'prijato')::date, current_date), nullif(p_data->>'poznamka', ''),
            nullif(p_data->>'github_url', ''), nullif(p_data->>'roadmapa', ''), p_klic, auth.uid())
    returning id into v_id;
    return v_id;
  end if;
  update public.feedback_pozadavky set
    typ = coalesce(p_data->>'typ', typ),
    nazev = coalesce(btrim(p_data->>'nazev'), nazev),
    popis = case when p_data ? 'popis' then nullif(p_data->>'popis', '') else popis end,
    priorita = coalesce(p_data->>'priorita', priorita),
    stav = coalesce(p_data->>'stav', stav),
    prijato = coalesce((p_data->>'prijato')::date, prijato),
    poznamka = case when p_data ? 'poznamka' then nullif(p_data->>'poznamka', '') else poznamka end,
    github_url = case when p_data ? 'github_url' then nullif(p_data->>'github_url', '') else github_url end,
    roadmapa = case when p_data ? 'roadmapa' then nullif(p_data->>'roadmapa', '') else roadmapa end,
    updated_at = now()
  where id = p_id
  returning id into v_id;
  if v_id is null then
    raise exception 'Požadavek neexistuje.' using errcode = 'P0002';
  end if;
  return v_id;
end;
$$;

-- Přidání zdroje (kdo požádal). Stejný servis u stejného požadavku jen jednou.
create or replace function public.rust_feedback_zdroj(p_pozadavek uuid, p_service_id uuid, p_zakaznik text, p_kanal text, p_prijato date, p_poznamka text, p_klic text default null)
returns uuid
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_klic is not null then
    select id into v_id from public.feedback_zdroje where klic = p_klic;
    if found then return v_id; end if;
  end if;
  if p_service_id is not null and exists (
    select 1 from public.feedback_zdroje where pozadavek_id = p_pozadavek and service_id = p_service_id and zruseno_at is null
  ) then
    raise exception 'Tento servis už je u požadavku uvedený.' using errcode = '23505';
  end if;
  insert into public.feedback_zdroje (pozadavek_id, service_id, zakaznik, kanal, prijato, poznamka, klic, created_by)
  values (p_pozadavek, p_service_id, nullif(btrim(coalesce(p_zakaznik, '')), ''), coalesce(p_kanal, 'jine'), coalesce(p_prijato, current_date),
          nullif(p_poznamka, ''), p_klic, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.rust_feedback_zdroj_zrus(p_id uuid, p_duvod text)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_duvod is null or length(btrim(p_duvod)) < 3 then
    raise exception 'Zrušení potřebuje důvod.' using errcode = '22023';
  end if;
  update public.feedback_zdroje set zruseno_at = now(), zruseno_duvod = btrim(p_duvod) where id = p_id and zruseno_at is null;
  if not found then
    raise exception 'Zdroj neexistuje nebo už je zrušený.' using errcode = 'P0002';
  end if;
end;
$$;

-- Sloučení podobného požadavku do hlavního. Hlavní nesmí být sám sloučený
-- a nesmí vzniknout cyklus. Původní požadavek i jeho zdroje zůstávají.
create or replace function public.rust_feedback_sloucit(p_id uuid, p_do uuid, p_duvod text default null)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_id = p_do then
    raise exception 'Požadavek nejde sloučit sám se sebou.' using errcode = '22023';
  end if;
  if exists (select 1 from public.feedback_pozadavky where id = p_do and sloucen_do is not null) then
    raise exception 'Cílový požadavek je sám sloučený – slučte do hlavního.' using errcode = '22023';
  end if;
  if exists (
    with recursive potomci as (
      select id from public.feedback_pozadavky where sloucen_do = p_id
      union select f.id from public.feedback_pozadavky f join potomci p on f.sloucen_do = p.id
    ) select 1 from potomci where id = p_do
  ) then
    raise exception 'Sloučení by vytvořilo cyklus.' using errcode = '22023';
  end if;
  update public.feedback_pozadavky set sloucen_do = p_do, sloucen_at = now(), sloucen_duvod = nullif(btrim(coalesce(p_duvod, '')), ''), updated_at = now()
   where id = p_id;
  if not found then
    raise exception 'Požadavek neexistuje.' using errcode = 'P0002';
  end if;
end;
$$;

create or replace function public.rust_feedback_rozdelit(p_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  update public.feedback_pozadavky set sloucen_do = null, sloucen_at = null, sloucen_duvod = null, updated_at = now()
   where id = p_id and sloucen_do is not null;
  if not found then
    raise exception 'Požadavek není sloučený.' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.rust_feedback_uloz(uuid, jsonb, text) from public, anon;
revoke all on function public.rust_feedback_zdroj(uuid, uuid, text, text, date, text, text) from public, anon;
revoke all on function public.rust_feedback_zdroj_zrus(uuid, text) from public, anon;
revoke all on function public.rust_feedback_sloucit(uuid, uuid, text) from public, anon;
revoke all on function public.rust_feedback_rozdelit(uuid) from public, anon;
grant execute on function public.rust_feedback_uloz(uuid, jsonb, text) to authenticated;
grant execute on function public.rust_feedback_zdroj(uuid, uuid, text, text, date, text, text) to authenticated;
grant execute on function public.rust_feedback_zdroj_zrus(uuid, text) to authenticated;
grant execute on function public.rust_feedback_sloucit(uuid, uuid, text) to authenticated;
grant execute on function public.rust_feedback_rozdelit(uuid) to authenticated;
