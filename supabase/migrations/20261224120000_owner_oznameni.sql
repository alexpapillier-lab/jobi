-- ============================================================================
-- Owner 2.0, etapa 7 (proud D): oznámení zákazníkům (novinky, údržba, změny)
-- ============================================================================
--
-- PROČ: majitel Jobi potřebuje bezpečně připravit oznámení pro servisy –
-- koncept, náhled, období zobrazení a cílovou skupinu – a PŘED zveřejněním
-- vidět přesný seznam příjemců.
--
-- CO:
--   oznameni           – koncept / zveřejněno / staženo; typ, nadpis, text,
--                        odkaz, období zobrazení, cíl (všichni / vybrané
--                        servisy / interní / modul).
--   oznameni_prijemci  – přesný seznam servisů ZMRAZENÝ při zveřejnění
--                        (pozdější změna tarifu ani nový servis ho nezmění).
--
-- OCHRANA PROTI NECHTĚNÉMU ZVEŘEJNĚNÍ:
--   * nové oznámení je vždy koncept (trigger),
--   * stav „zverejneno“ nastaví JEN rust_oznameni_zverejnit, a to jen když
--     volající pošle přesný počet příjemců, který právě viděl, a potvrzovací
--     text 'ZVEŘEJNIT'; trigger odmítne jakoukoli jinou změnu stavu,
--   * po zveřejnění se obsah nemění; jde jen stáhnout (s důvodem),
--   * příjemce zapisuje jen zveřejňovací funkce.
--   V etapě 7 se nic nezveřejňuje a běžná aplikace oznámení nečte
--   (klient src/lib/oznameni.ts je připravený, nezapojený).
--
-- OPRÁVNĚNÍ:
--   * majitel Jobi: vše přes RPC rust_oznameni_* (čtení i zápis),
--   * člen servisu: RLS select jen na ZVEŘEJNĚNÉ oznámení v období zobrazení
--     a jen když je jeho servis mezi zmrazenými příjemci; jen veřejné sloupce
--     (sloupcová práva – cílení ani seznam jiných servisů nevidí),
--   * anon nic; tabulky nikdo nezapisuje napřímo.
--   Cílení „beta testeři“ a „platforma“ zatím není: v datech neexistuje
--   bezpečný zdroj (beta skupina vzniká ve feature flags proudu C, platforma
--   jen v neschválené telemetrii).
--
-- ROLLBACK:
--   drop function if exists public.rust_oznameni_uloz(uuid, jsonb, text);
--   drop function if exists public.rust_oznameni_prijemci(uuid);
--   drop function if exists public.rust_oznameni_zverejnit(uuid, integer, text);
--   drop function if exists public.oznameni_pro_servis(uuid);
--   drop function if exists public.rust_oznameni_stahnout(uuid, text);
--   drop function if exists public.rust_oznameni_seznam();
--   drop function if exists public._oznameni_cil(uuid);
--   drop function if exists public._oznameni_pro_clena(uuid);
--   drop table if exists public.oznameni_prijemci, public.oznameni;
--   drop function if exists public._oznameni_ochrana(), public._oznameni_prijemci_ochrana();
-- ============================================================================

create table if not exists public.oznameni (
  id uuid primary key default gen_random_uuid(),
  typ text not null check (typ in ('novinka', 'udrzba', 'zmena')),
  nazev text not null check (length(btrim(nazev)) between 1 and 140),
  text text not null check (length(btrim(text)) between 1 and 4000),
  odkaz text check (odkaz is null or odkaz ~ '^https://[^\s]+$'),
  zobrazit_od timestamptz not null,
  zobrazit_do timestamptz not null,
  cil text not null check (cil in ('vsichni', 'vybrane', 'interni', 'modul')),
  cil_servisy uuid[] not null default '{}',
  cil_modul text,
  stav text not null default 'koncept' check (stav in ('koncept', 'zverejneno', 'stazeno')),
  prijemcu integer,
  zverejneno_at timestamptz,
  zverejnil uuid,
  stazeno_at timestamptz,
  stazeno_duvod text check (stazeno_duvod is null or length(stazeno_duvod) <= 500),
  klic text unique check (klic is null or length(klic) between 8 and 100),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  check (zobrazit_do > zobrazit_od),
  check (zobrazit_do - zobrazit_od <= interval '180 days'),
  check (cil <> 'vybrane' or cardinality(cil_servisy) between 1 and 500),
  check (cil <> 'modul' or cil_modul is not null),
  check (stav = 'koncept' or (zverejneno_at is not null and prijemcu is not null)),
  check (stav <> 'stazeno' or (stazeno_at is not null and stazeno_duvod is not null))
);
comment on table public.oznameni is 'Owner: oznámení zákazníkům. Zveřejnit jde jen přes rust_oznameni_zverejnit s potvrzeným počtem příjemců.';

create table if not exists public.oznameni_prijemci (
  oznameni_id uuid not null references public.oznameni (id) on delete cascade,
  service_id uuid not null references public.services (id) on delete cascade,
  primary key (oznameni_id, service_id)
);
create index if not exists oznameni_prijemci_servis on public.oznameni_prijemci (service_id);
comment on table public.oznameni_prijemci is 'Owner: příjemci oznámení zmrazení při zveřejnění. Zapisuje jen rust_oznameni_zverejnit.';

-- ── Ochrana stavů ───────────────────────────────────────────────────────────
create or replace function public._oznameni_ochrana() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.stav <> 'koncept' or new.zverejneno_at is not null or new.prijemcu is not null then
      raise exception 'Nové oznámení je vždy koncept.' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.stav is distinct from old.stav then
    if old.stav = 'koncept' and new.stav = 'zverejneno'
       and coalesce(current_setting('jobi.oznameni_zverejnit', true), '') = old.id::text then
      return new;
    end if;
    if old.stav = 'zverejneno' and new.stav = 'stazeno' then
      return new;
    end if;
    raise exception 'Stav oznámení jde změnit jen výslovnou akcí (zveřejnit / stáhnout).' using errcode = '42501';
  end if;
  if old.stav <> 'koncept' and (
       new.typ, new.nazev, new.text, new.odkaz, new.zobrazit_od, new.zobrazit_do, new.cil, new.cil_servisy, new.cil_modul, new.prijemcu, new.zverejneno_at
     ) is distinct from (
       old.typ, old.nazev, old.text, old.odkaz, old.zobrazit_od, old.zobrazit_do, old.cil, old.cil_servisy, old.cil_modul, old.prijemcu, old.zverejneno_at
     ) then
    raise exception 'Zveřejněné oznámení už nejde měnit – stáhněte ho a připravte nové.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public._oznameni_ochrana() from public, anon, authenticated;
drop trigger if exists oznameni_ochrana on public.oznameni;
create trigger oznameni_ochrana before insert or update on public.oznameni for each row execute function public._oznameni_ochrana();

create or replace function public._oznameni_prijemci_ochrana() returns trigger
language plpgsql set search_path = public as $$
begin
  if coalesce(current_setting('jobi.oznameni_zverejnit', true), '') <> new.oznameni_id::text then
    raise exception 'Příjemce zapisuje jen zveřejnění oznámení.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public._oznameni_prijemci_ochrana() from public, anon, authenticated;
drop trigger if exists oznameni_prijemci_ochrana on public.oznameni_prijemci;
create trigger oznameni_prijemci_ochrana before insert or update on public.oznameni_prijemci for each row execute function public._oznameni_prijemci_ochrana();

-- ── Cílová skupina (náhled i zveřejnění počítají totéž) ─────────────────────
-- vsichni = aktivní servisy mimo testovací; interni = režim interní;
-- vybrane = vybrané aktivní servisy; modul = aktivní servisy s platným aktivním nárokem.
create or replace function public._oznameni_cil(p_id uuid)
returns table (service_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select s.id
    from public.oznameni o
    join public.services s on s.active is distinct from false
    left join public.platby_nastaveni pn on pn.service_id = s.id
   where o.id = p_id
     and case o.cil
           when 'vsichni' then coalesce(pn.rezim, 'standard') <> 'testovaci'
           when 'interni' then pn.rezim = 'interni'
           when 'vybrane' then s.id = any(o.cil_servisy)
           when 'modul' then exists (
             select 1 from public.service_entitlements e
              where e.service_id = s.id and e.module = o.cil_modul and e.active
                and (e.valid_until is null or e.valid_until > now()))
           else false
         end
$$;
revoke all on function public._oznameni_cil(uuid) from public, anon, authenticated;

-- Člen servisu-příjemce (bez pozastavených) – pro RLS čtení zveřejněného oznámení.
create or replace function public._oznameni_pro_clena(p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.oznameni_prijemci p
      join public.service_memberships m on m.service_id = p.service_id
     where p.oznameni_id = p_id and m.user_id = auth.uid() and m.pozastaveno = false
  )
$$;
revoke all on function public._oznameni_pro_clena(uuid) from public, anon;
grant execute on function public._oznameni_pro_clena(uuid) to authenticated;

-- ── RLS a práva ─────────────────────────────────────────────────────────────
alter table public.oznameni enable row level security;
alter table public.oznameni_prijemci enable row level security;
drop policy if exists oznameni_clen_cte on public.oznameni;
create policy oznameni_clen_cte on public.oznameni for select to authenticated
  using (stav = 'zverejneno' and now() >= zobrazit_od and now() < zobrazit_do and public._oznameni_pro_clena(id));
drop policy if exists oznameni_prijemci_root on public.oznameni_prijemci;
create policy oznameni_prijemci_root on public.oznameni_prijemci for select to authenticated using (public.je_root_owner());
revoke all on public.oznameni, public.oznameni_prijemci from anon, authenticated;
-- Člen vidí jen veřejné sloupce; cílení, příjemce ani autora ne.
grant select (id, typ, nazev, text, odkaz, zobrazit_od, zobrazit_do, stav) on public.oznameni to authenticated;
grant select on public.oznameni_prijemci to authenticated;

-- Aplikace čte oznámení JEN pro právě otevřený servis (rozhodnutí majitele
-- 8. 12. 2026): člen více servisů vidí oznámení servisu A jen v servisu A.
-- Přímé čtení tabulky (politika výše) zůstává jen jako „jsem příjemcem“.
create or replace function public.oznameni_pro_servis(p_service_id uuid)
returns table (id uuid, typ text, nazev text, text text, odkaz text, zobrazit_od timestamptz, zobrazit_do timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.service_memberships m
     where m.service_id = p_service_id and m.user_id = auth.uid() and m.pozastaveno = false) then
    raise exception 'Nejste členem tohoto servisu.' using errcode = '42501';
  end if;
  return query
    select o.id, o.typ, o.nazev, o.text, o.odkaz, o.zobrazit_od, o.zobrazit_do
      from public.oznameni o
     where o.stav = 'zverejneno' and now() >= o.zobrazit_od and now() < o.zobrazit_do
       and exists (select 1 from public.oznameni_prijemci p where p.oznameni_id = o.id and p.service_id = p_service_id)
     order by o.zobrazit_od desc
     limit 20;
end;
$$;
revoke all on function public.oznameni_pro_servis(uuid) from public, anon;
grant execute on function public.oznameni_pro_servis(uuid) to authenticated;

-- ── RPC majitele Jobi ───────────────────────────────────────────────────────
create or replace function public.rust_oznameni_seznam()
returns setof public.oznameni
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  return query select * from public.oznameni order by created_at desc;
end;
$$;

-- Uložení konceptu (p_id null = nový). Zveřejněné ani stažené upravit nejde.
create or replace function public.rust_oznameni_uloz(p_id uuid, p_data jsonb, p_klic text default null)
returns uuid
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_servisy uuid[] := coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p_data->'cil_servisy', '[]'::jsonb)) x), '{}');
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_id is null then
    if p_klic is not null then
      select id into v_id from public.oznameni where klic = p_klic;
      if found then return v_id; end if;
    end if;
    insert into public.oznameni (typ, nazev, text, odkaz, zobrazit_od, zobrazit_do, cil, cil_servisy, cil_modul, klic, created_by)
    values (p_data->>'typ', btrim(p_data->>'nazev'), btrim(p_data->>'text'), nullif(p_data->>'odkaz', ''),
            (p_data->>'zobrazit_od')::timestamptz, (p_data->>'zobrazit_do')::timestamptz, p_data->>'cil', v_servisy,
            nullif(p_data->>'cil_modul', ''), p_klic, auth.uid())
    returning id into v_id;
    return v_id;
  end if;
  if exists (select 1 from public.oznameni where id = p_id and stav <> 'koncept') then
    raise exception 'Upravit jde jen koncept.' using errcode = '42501';
  end if;
  update public.oznameni set
    typ = p_data->>'typ', nazev = btrim(p_data->>'nazev'), text = btrim(p_data->>'text'), odkaz = nullif(p_data->>'odkaz', ''),
    zobrazit_od = (p_data->>'zobrazit_od')::timestamptz, zobrazit_do = (p_data->>'zobrazit_do')::timestamptz,
    cil = p_data->>'cil', cil_servisy = v_servisy, cil_modul = nullif(p_data->>'cil_modul', ''), updated_at = now()
  where id = p_id
  returning id into v_id;
  if v_id is null then
    raise exception 'Oznámení neexistuje.' using errcode = 'P0002';
  end if;
  return v_id;
end;
$$;

-- Přesný rozsah příjemců – náhled před zveřejněním (u zveřejněného zmrazený seznam).
create or replace function public.rust_oznameni_prijemci(p_id uuid)
returns table (service_id uuid, nazev text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if exists (select 1 from public.oznameni where id = p_id and stav <> 'koncept') then
    return query select p.service_id, s.name from public.oznameni_prijemci p join public.services s on s.id = p.service_id
                  where p.oznameni_id = p_id order by s.name;
  else
    return query select c.service_id, s.name from public._oznameni_cil(p_id) c join public.services s on s.id = c.service_id order by s.name;
  end if;
end;
$$;

-- Výslovné zveřejnění: počet příjemců musí odpovídat tomu, co majitel viděl, a potvrzení 'ZVEŘEJNIT'.
create or replace function public.rust_oznameni_zverejnit(p_id uuid, p_pocet integer, p_potvrzeni text)
returns integer
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_o public.oznameni;
  v_pocet integer;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_potvrzeni is distinct from 'ZVEŘEJNIT' then
    raise exception 'Zveřejnění potřebuje výslovné potvrzení.' using errcode = '22023';
  end if;
  select * into v_o from public.oznameni where id = p_id for update;
  if not found then
    raise exception 'Oznámení neexistuje.' using errcode = 'P0002';
  end if;
  if v_o.stav <> 'koncept' then
    raise exception 'Zveřejnit jde jen koncept.' using errcode = '22023';
  end if;
  if v_o.zobrazit_do <= now() then
    raise exception 'Období zobrazení už skončilo.' using errcode = '22023';
  end if;
  select count(*) into v_pocet from public._oznameni_cil(p_id);
  if v_pocet = 0 then
    raise exception 'Oznámení nemá žádného příjemce.' using errcode = '22023';
  end if;
  if p_pocet is distinct from v_pocet then
    raise exception 'Rozsah příjemců se změnil (teď %, potvrzeno %). Zkontrolujte náhled znovu.', v_pocet, p_pocet using errcode = '40001';
  end if;
  perform set_config('jobi.oznameni_zverejnit', p_id::text, true);
  insert into public.oznameni_prijemci (oznameni_id, service_id) select p_id, c.service_id from public._oznameni_cil(p_id) c;
  update public.oznameni set stav = 'zverejneno', prijemcu = v_pocet, zverejneno_at = now(), zverejnil = auth.uid(), updated_at = now() where id = p_id;
  perform set_config('jobi.oznameni_zverejnit', '', true);
  return v_pocet;
end;
$$;

create or replace function public.rust_oznameni_stahnout(p_id uuid, p_duvod text)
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
    raise exception 'Stažení potřebuje důvod.' using errcode = '22023';
  end if;
  update public.oznameni set stav = 'stazeno', stazeno_at = now(), stazeno_duvod = btrim(p_duvod), updated_at = now()
   where id = p_id and stav = 'zverejneno';
  if not found then
    raise exception 'Stáhnout jde jen zveřejněné oznámení.' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.rust_oznameni_seznam() from public, anon;
revoke all on function public.rust_oznameni_uloz(uuid, jsonb, text) from public, anon;
revoke all on function public.rust_oznameni_prijemci(uuid) from public, anon;
revoke all on function public.rust_oznameni_zverejnit(uuid, integer, text) from public, anon;
revoke all on function public.rust_oznameni_stahnout(uuid, text) from public, anon;
grant execute on function public.rust_oznameni_seznam() to authenticated;
grant execute on function public.rust_oznameni_uloz(uuid, jsonb, text) to authenticated;
grant execute on function public.rust_oznameni_prijemci(uuid) to authenticated;
grant execute on function public.rust_oznameni_zverejnit(uuid, integer, text) to authenticated;
grant execute on function public.rust_oznameni_stahnout(uuid, text) to authenticated;
