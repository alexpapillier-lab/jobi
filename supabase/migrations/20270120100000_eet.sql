-- EET 2.0 – evidence tržeb (zákon č. 180/2026 Sb., rozhraní v4.1)
-- ============================================================================
--
-- Jediný zdroj evidence je řádek pokladna_pohyby. Faktury, zálohové faktury
-- ani doklady o přijetí platby se neevidují, takže automatická faktura ani
-- ruční faktura nemůže tržbu zaevidovat podruhé.
--
--   eet_nastaveni   řádek na firmu (firma_id null = hlavní firma servisu):
--                   režim vypnuto | jobi | externi, prostředí, EIČ, certifikát
--                   (jen metadata), od kdy Jobi eviduje. Bez řádku = vypnuto.
--   eet_jednotky    číslo evidenční jednotky z DIS+ pro firmu × pobočku.
--   eet_certifikaty šifrovaný klíč a certifikát (AES-256-GCM, klíč jen v secrets
--                   edge funkcí). Klient k tabulce nemá žádná práva.
--   eet_trzby       fronta i evidence: 1 pokladní pohyb = nejvýš 1 záznam
--                   (unique pohyb_id). Data zprávy se zafixují při vzniku
--                   a po prvním odeslání se už nemění – opakované zaslání
--                   systém EET pozná jako tutéž tržbu.
--   eet_pokusy      log každého odeslání (UUID zprávy, výsledek, kód).
--
-- Co se eviduje (eet_ma_evidovat): kontaktní platby – příjem hotově a kartou,
-- převod jen s výslovným „zaplaceno na provozovně“ (QR u pultu). Dálkový
-- převod a dobírka přes poštovní službu převedená na účet se neevidují
-- (§ 6 odst. 2 ZoET). Storno a vratka evidované platby = záporná tržba.
-- Pohyby z doby před zapnutím (aktivni_od) se neevidují nikdy – žádné
-- historické platby.
--
-- Odesílá edge funkce eet (hned po platbě z aplikace a každou minutu
-- z cronu). Do produkčního prostředí odmítne poslat cokoli, dokud v secrets
-- není EET_PRODUKCE=povolena.

-- ── 1) Pokladna: idempotence plateb, ruční volba EET, částečná vratka ───────
alter table public.pokladna_pohyby
  add column if not exists klic uuid,
  add column if not exists eet_evidovat boolean,
  add column if not exists vraceno_z_id uuid references public.pokladna_pohyby(id) on delete set null,
  add column if not exists firma_id uuid references public.firmy(id) on delete set null;
create unique index if not exists pokladna_pohyby_klic_uniq on public.pokladna_pohyby (klic) where klic is not null;
create index if not exists pokladna_pohyby_vraceno_idx on public.pokladna_pohyby (vraceno_z_id) where vraceno_z_id is not null;
comment on column public.pokladna_pohyby.klic is 'Idempotenční klíč z okna platby: opakované odeslání téhož okna vrátí už zapsaný pohyb.';
comment on column public.pokladna_pohyby.eet_evidovat is 'Ruční volba obsluhy pro EET: true = evidovat (převod na provozovně), false = neevidovat, null = podle pravidla.';
comment on column public.pokladna_pohyby.firma_id is 'Ruční příjem (i dýško k platbě): firma, které příjem patří – pro EET. Platby zakázek a faktur berou firmu z dokladu.';
comment on column public.pokladna_pohyby.vraceno_z_id is 'Vratka (druh vratka): platba, ze které se vrací část.';

alter table public.pokladna_pohyby drop constraint if exists pokladna_pohyby_druh_check;
alter table public.pokladna_pohyby add constraint pokladna_pohyby_druh_check
  check (druh in ('zakazka', 'zaloha', 'faktura', 'prijem', 'vydej', 'vklad', 'vyber', 'odvod', 'prevod', 'rozdil', 'storno', 'vratka'));

-- ── 2) Tabulky EET ──────────────────────────────────────────────────────────
create table if not exists public.eet_nastaveni (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete cascade,
  firma_id uuid references public.firmy(id) on delete cascade,
  -- Pobočka s vlastním IČO (branches.ico) je samostatný poplatník, jako na dokladech
  -- (companyDataForBranch). Firma a pobočka se vylučují; obojí null = hlavní firma.
  branch_id uuid references public.branches(id) on delete cascade,
  rezim text not null default 'vypnuto' check (rezim in ('vypnuto', 'jobi', 'externi')),
  prostredi text not null default 'playground' check (prostredi in ('playground', 'produkce')),
  eic text check (eic is null or eic ~ '^CZ[0-9]{8,10}$'),
  -- Od kdy Jobi tržby firmy eviduje; nastaví se při zapnutí režimu jobi.
  aktivni_od timestamptz,
  externi_nazev text check (externi_nazev is null or char_length(externi_nazev) <= 80),
  -- Dýško jako příjem firmy se eviduje (popis položek datové zprávy, kap. 5);
  -- dýško, které patří zaměstnancům, ne. Výchozí = evidovat (bezpečnější).
  dysko_evidovat boolean not null default true,
  cert_cn text,
  cert_platny_od timestamptz,
  cert_platny_do timestamptz,
  cert_otisk text,
  cert_nahran_at timestamptz,
  cert_nahral uuid references auth.users(id) on delete set null,
  -- Pořadová čísla tržeb: rok/číslo, řada pro každou firmu zvlášť.
  porad_rok integer,
  porad_posledni integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  check (firma_id is null or branch_id is null)
);
create unique index if not exists eet_nastaveni_subjekt_uniq
  on public.eet_nastaveni (service_id, coalesce(firma_id, '00000000-0000-0000-0000-000000000000'::uuid),
                           coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid));
comment on table public.eet_nastaveni is 'EET 2.0 pro jednoho poplatníka servisu: firma (firma_id), pobočka s vlastním IČO (branch_id), nebo hlavní firma (obojí null). Bez řádku = EET vypnuto. Mění jen eet_nastaveni_uloz.';

create table if not exists public.eet_jednotky (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete cascade,
  nastaveni_id uuid not null references public.eet_nastaveni(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  id_jednotky text not null check (id_jednotky ~ '^[1-9][0-9]{0,8}$'),
  created_at timestamptz not null default now()
);
create unique index if not exists eet_jednotky_uniq
  on public.eet_jednotky (nastaveni_id, coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid));
comment on table public.eet_jednotky is 'Číslo evidenční jednotky z DIS+ pro firmu a pobočku (branch_id null = servis bez poboček / výchozí).';

create table if not exists public.eet_certifikaty (
  nastaveni_id uuid primary key references public.eet_nastaveni(id) on delete cascade,
  service_id uuid not null references public.services(id) on delete cascade,
  -- JSON {v, iv, data} v base64: AES-256-GCM, klíč odvozený z EET_SIFROVACI_KLIC
  -- (secrets edge funkcí) a id nastavení. V databázi ani v klientu se nedá rozšifrovat.
  sifra text not null,
  created_at timestamptz not null default now()
);
comment on table public.eet_certifikaty is 'Šifrovaný pokladní certifikát EET. Jen service_role (edge funkce eet).';

create table if not exists public.eet_trzby (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete cascade,
  nastaveni_id uuid not null references public.eet_nastaveni(id) on delete restrict,
  firma_id uuid,
  pohyb_id uuid not null unique references public.pokladna_pohyby(id) on delete cascade,
  pokladna_id uuid not null references public.pokladny(id) on delete cascade,
  branch_id uuid,
  ticket_id uuid,
  invoice_id uuid,
  druh text not null check (druh in ('trzba', 'storno', 'vratka')),
  -- U storna a vratky: záznam tržby, které se týká (jen pro přehled, EET je nespojuje).
  puvodni_id uuid references public.eet_trzby(id) on delete set null,
  prostredi text not null check (prostredi in ('playground', 'produkce')),
  -- Data zprávy (pevná od vzniku, id_jednotky se doplní nejpozději před prvním odesláním)
  eic text not null,
  id_jednotky text,
  id_pokl text not null,
  porad_cis text not null,
  dat_trzby text not null,
  dat_trzby_at timestamptz not null,
  celk_trzba numeric(12, 2) not null,
  -- Stav: ceka → odesila → potvrzeno | chyba_docasna (zkusí se znovu) | chyba (potřebuje zásah) | zruseno
  stav text not null default 'ceka' check (stav in ('ceka', 'odesila', 'potvrzeno', 'chyba_docasna', 'chyba', 'zruseno')),
  prvni_odeslano_at timestamptz,
  pokusu integer not null default 0,
  dalsi_pokus_at timestamptz not null default now(),
  zamek_do timestamptz,
  pok text,
  potvrzeno_at timestamptz,
  test boolean,
  chyba_kod integer,
  chyba_text text,
  varovani jsonb,
  zruseno_duvod text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (nastaveni_id, porad_cis)
);
create index if not exists eet_trzby_service_idx on public.eet_trzby (service_id, created_at desc);
create index if not exists eet_trzby_fronta_idx on public.eet_trzby (dalsi_pokus_at) where stav in ('ceka', 'chyba_docasna', 'odesila');
create index if not exists eet_trzby_reseni_idx on public.eet_trzby (service_id) where stav <> 'potvrzeno' and stav <> 'zruseno';
comment on table public.eet_trzby is 'EET 2.0: evidované tržby a fronta k odeslání. Vzniká jen triggerem z pokladna_pohyby, mění ji edge funkce eet a RPC eet_*.';

create table if not exists public.eet_pokusy (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete cascade,
  trzba_id uuid not null references public.eet_trzby(id) on delete cascade,
  uuid_zpravy uuid not null unique,
  prvni_zaslani boolean not null,
  prostredi text not null,
  odeslano_at timestamptz not null default now(),
  ms integer,
  http integer,
  transakce text,
  vysledek text not null check (vysledek in ('potvrzeno', 'chyba', 'timeout', 'sit', 'neznama_odpoved', 'odmitnuto')),
  kod integer,
  text text
);
create index if not exists eet_pokusy_trzba_idx on public.eet_pokusy (trzba_id, odeslano_at desc);
comment on table public.eet_pokusy is 'Log odeslání do EET (každý pokus má vlastní UUID zprávy). Zapisuje jen edge funkce eet.';

-- Data už odeslané tržby se nesmí změnit (opakované zaslání musí nést stejná Data).
create or replace function public.eet_trzby_hlidac()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  if old.prvni_odeslano_at is not null and (
       new.eic is distinct from old.eic or new.id_jednotky is distinct from old.id_jednotky
    or new.id_pokl is distinct from old.id_pokl or new.porad_cis is distinct from old.porad_cis
    or new.dat_trzby is distinct from old.dat_trzby or new.celk_trzba is distinct from old.celk_trzba
    or new.prostredi is distinct from old.prostredi) then
    raise exception 'Data už odeslané tržby EET nejde změnit.' using errcode = '22023';
  end if;
  if old.stav = 'potvrzeno' and new.stav <> 'potvrzeno' then
    raise exception 'Potvrzenou tržbu EET nejde vrátit do fronty.' using errcode = '22023';
  end if;
  return new;
end;
$$;
drop trigger if exists eet_trzby_hlidac on public.eet_trzby;
create trigger eet_trzby_hlidac before update on public.eet_trzby
  for each row execute function public.eet_trzby_hlidac();

create or replace function public.eet_nastaveni_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists eet_nastaveni_updated_at on public.eet_nastaveni;
create trigger eet_nastaveni_updated_at before update on public.eet_nastaveni
  for each row execute function public.eet_nastaveni_updated_at();

-- ── 3) Práva a RLS ──────────────────────────────────────────────────────────
alter table public.eet_nastaveni enable row level security;
alter table public.eet_jednotky enable row level security;
alter table public.eet_certifikaty enable row level security;
alter table public.eet_trzby enable row level security;
alter table public.eet_pokusy enable row level security;

revoke all on public.eet_nastaveni, public.eet_jednotky, public.eet_certifikaty, public.eet_trzby, public.eet_pokusy from anon, authenticated;
grant select on public.eet_nastaveni, public.eet_jednotky, public.eet_trzby, public.eet_pokusy to authenticated;
-- eet_certifikaty: žádná práva pro klienty, bez politik (čte jen service_role).

drop policy if exists eet_nastaveni_cte on public.eet_nastaveni;
create policy eet_nastaveni_cte on public.eet_nastaveni for select to authenticated
  using (public.pokladna_smi(service_id));

drop policy if exists eet_jednotky_cte on public.eet_jednotky;
create policy eet_jednotky_cte on public.eet_jednotky for select to authenticated
  using (public.pokladna_smi(service_id));

-- Tržby vidí, kdo vidí pokladnu (pobočka jako u pohybů).
drop policy if exists eet_trzby_cte on public.eet_trzby;
create policy eet_trzby_cte on public.eet_trzby for select to authenticated
  using (exists (select 1 from public.pokladny p where p.id = eet_trzby.pokladna_id));

drop policy if exists eet_pokusy_cte on public.eet_pokusy;
create policy eet_pokusy_cte on public.eet_pokusy for select to authenticated
  using (public.pokladna_spravce(service_id));

-- Vypnutý servis tabulky nevidí; zápis jen v servisu, který smí pracovat
-- (zápisová brána tarifů); druhý faktor jako u ostatních tabulek
-- (migrace 20261231230000_mfa_na_serveru).
drop policy if exists eet_nastaveni_jen_zapnuty_servis on public.eet_nastaveni;
create policy eet_nastaveni_jen_zapnuty_servis on public.eet_nastaveni as restrictive for select to authenticated
  using (not (service_id = any ((select public.vypnute_servisy())::uuid[])));
drop trigger if exists trg_brana_zapisu on public.eet_nastaveni;
create trigger trg_brana_zapisu before insert or update or delete on public.eet_nastaveni
  for each row execute function public._brana_zapisu();
select public._mfa_politika('public.eet_nastaveni');

drop policy if exists eet_jednotky_jen_zapnuty_servis on public.eet_jednotky;
create policy eet_jednotky_jen_zapnuty_servis on public.eet_jednotky as restrictive for select to authenticated
  using (not (service_id = any ((select public.vypnute_servisy())::uuid[])));
drop trigger if exists trg_brana_zapisu on public.eet_jednotky;
create trigger trg_brana_zapisu before insert or update or delete on public.eet_jednotky
  for each row execute function public._brana_zapisu();
select public._mfa_politika('public.eet_jednotky');

drop policy if exists eet_certifikaty_jen_zapnuty_servis on public.eet_certifikaty;
create policy eet_certifikaty_jen_zapnuty_servis on public.eet_certifikaty as restrictive for select to authenticated
  using (not (service_id = any ((select public.vypnute_servisy())::uuid[])));
drop trigger if exists trg_brana_zapisu on public.eet_certifikaty;
create trigger trg_brana_zapisu before insert or update or delete on public.eet_certifikaty
  for each row execute function public._brana_zapisu();
select public._mfa_politika('public.eet_certifikaty');

drop policy if exists eet_trzby_jen_zapnuty_servis on public.eet_trzby;
create policy eet_trzby_jen_zapnuty_servis on public.eet_trzby as restrictive for select to authenticated
  using (not (service_id = any ((select public.vypnute_servisy())::uuid[])));
drop trigger if exists trg_brana_zapisu on public.eet_trzby;
create trigger trg_brana_zapisu before insert or update or delete on public.eet_trzby
  for each row execute function public._brana_zapisu();
select public._mfa_politika('public.eet_trzby');

drop policy if exists eet_pokusy_jen_zapnuty_servis on public.eet_pokusy;
create policy eet_pokusy_jen_zapnuty_servis on public.eet_pokusy as restrictive for select to authenticated
  using (not (service_id = any ((select public.vypnute_servisy())::uuid[])));
drop trigger if exists trg_brana_zapisu on public.eet_pokusy;
create trigger trg_brana_zapisu before insert or update or delete on public.eet_pokusy
  for each row execute function public._brana_zapisu();
select public._mfa_politika('public.eet_pokusy');

-- ── 4) Pomocné funkce ───────────────────────────────────────────────────────
-- Čas v české zóně s posunem: 2027-01-09T16:45:36+01:00 (jako formatCasCz v _shared/eet.ts).
create or replace function public.eet_cas(p timestamptz)
returns text
language sql
immutable
set search_path = public
as $$
  with x as (
    select date_trunc('second', p) as t,
           extract(epoch from ((p at time zone 'Europe/Prague') - (p at time zone 'UTC')))::integer / 60 as posun
  )
  select to_char(x.t at time zone 'Europe/Prague', 'YYYY-MM-DD"T"HH24:MI:SS')
         || case when x.posun < 0 then '-' else '+' end
         || lpad((abs(x.posun) / 60)::text, 2, '0') || ':' || lpad((abs(x.posun) % 60)::text, 2, '0')
    from x;
$$;
revoke all on function public.eet_cas(timestamptz) from public, anon;
grant execute on function public.eet_cas(timestamptz) to authenticated, service_role;

-- Pravidlo „kontaktní platby“ – zrcadlo maSeEvidovat v _shared/eet.ts.
create or replace function public.eet_ma_evidovat(
  p_smer text, p_druh text, p_zpusob text, p_kategorie text, p_eet_evidovat boolean, p_dysko_evidovat boolean
)
returns boolean
language sql
immutable
set search_path = public
as $$
  select case
    when p_smer <> 'prijem' then false
    when p_druh not in ('zakazka', 'zaloha', 'faktura', 'prijem') then false
    when p_eet_evidovat is false then false
    when p_druh = 'prijem' and lower(btrim(coalesce(p_kategorie, ''))) = 'dýško'
         and not coalesce(p_dysko_evidovat, false) and p_eet_evidovat is not true then false
    when p_zpusob = 'transfer' then coalesce(p_eet_evidovat, false)
    else true
  end;
$$;
revoke all on function public.eet_ma_evidovat(text, text, text, text, boolean, boolean) from public, anon;
grant execute on function public.eet_ma_evidovat(text, text, text, text, boolean, boolean) to authenticated, service_role;

-- Poplatník (subjekt EET) pokladního pohybu – stejné pořadí jako doklady:
--   1. firma ručního příjmu, 2. firma faktury, 3. firma zakázky,
--   4. pobočka s vlastním IČO (pobočka faktury / zakázky, jinak pobočka pokladny),
--   5. hlavní firma (obojí null).
create or replace function public.eet_subjekt(p_firma_id uuid, p_ticket_id uuid, p_invoice_id uuid, p_pokladna_branch_id uuid)
returns table (firma_id uuid, branch_id uuid)
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_firma uuid := p_firma_id;
  v_branch uuid;
begin
  if p_invoice_id is not null then
    select coalesce(v_firma, i.firma_id), i.branch_id into v_firma, v_branch from public.invoices i where i.id = p_invoice_id;
  end if;
  if p_ticket_id is not null then
    select coalesce(v_firma, t.firma_id), coalesce(v_branch, t.branch_id) into v_firma, v_branch from public.tickets t where t.id = p_ticket_id;
  end if;
  if v_firma is not null then
    return query select v_firma, null::uuid;
    return;
  end if;
  -- Pobočka dokladu s vlastním IČO, jinak pobočka pokladny s vlastním IČO
  -- (peníze z pokladny takové pobočky nepatří hlavní firmě).
  select b.id into v_branch from public.branches b
   where b.id in (v_branch, p_pokladna_branch_id) and btrim(coalesce(b.ico, '')) <> ''
   order by (b.id = v_branch) desc nulls last
   limit 1;
  if v_branch is not null then
    return query select null::uuid, v_branch;
    return;
  end if;
  return query select null::uuid, null::uuid;
end;
$$;
revoke all on function public.eet_subjekt(uuid, uuid, uuid, uuid) from public, anon, authenticated;

-- Číslo evidenční jednotky: pobočka pokladny, jinak výchozí (bez pobočky).
create or replace function public.eet_jednotka(p_nastaveni_id uuid, p_branch_id uuid)
returns text
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select j.id_jednotky
    from public.eet_jednotky j
   where j.nastaveni_id = p_nastaveni_id
     and (j.branch_id = p_branch_id or j.branch_id is null)
   order by (j.branch_id is null)
   limit 1;
$$;
revoke all on function public.eet_jednotka(uuid, uuid) from public, anon, authenticated;

-- Označení pokladního zařízení: pokladna v Jobi (stálé, ≤ 20 znaků).
create or replace function public.eet_id_pokl(p_pokladna_id uuid)
returns text
language sql
immutable
set search_path = public
as $$
  select 'JOBI-' || upper(substr(replace(p_pokladna_id::text, '-', ''), 1, 8));
$$;
revoke all on function public.eet_id_pokl(uuid) from public, anon, authenticated;
grant execute on function public.eet_id_pokl(uuid) to service_role;

-- Další pořadové číslo tržby firmy: 2027/1, 2027/2… (řada po letech).
create or replace function public.eet_dalsi_porad(p_nastaveni_id uuid, p_kdy timestamptz)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rok integer := extract(year from (p_kdy at time zone 'Europe/Prague'))::integer;
  v_cislo integer;
begin
  update public.eet_nastaveni
     set porad_posledni = case when porad_rok = v_rok then porad_posledni + 1 else 1 end,
         porad_rok = v_rok
   where id = p_nastaveni_id
  returning porad_posledni into v_cislo;
  return v_rok::text || '/' || v_cislo::text;
end;
$$;
revoke all on function public.eet_dalsi_porad(uuid, timestamptz) from public, anon, authenticated;

-- ── 5) Trigger: pokladní pohyb → záznam k evidenci ──────────────────────────
create or replace function public.eet_po_pohybu()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  n public.eet_nastaveni;
  puvodni public.eet_trzby;
  v_firma uuid;
  v_subjekt_branch uuid;
  v_branch uuid;
  v_druh text;
  v_castka numeric;
  v_puvodni_id uuid;
begin
  select branch_id into v_branch from public.pokladny where id = new.pokladna_id;

  if new.druh in ('storno', 'vratka') then
    -- Ruší / vrací evidovanou tržbu (nebo vratku) → záporná (u storna vratky kladná) tržba.
    select * into puvodni from public.eet_trzby
     where pohyb_id = case when new.druh = 'storno' then new.storno_id else new.vraceno_z_id end
       and stav <> 'zruseno';
    if puvodni.id is null then
      return new;
    end if;
    select * into n from public.eet_nastaveni where id = puvodni.nastaveni_id;
    v_firma := puvodni.firma_id;
    v_druh := new.druh;
    v_puvodni_id := puvodni.id;
    v_castka := case when new.druh = 'storno' then -puvodni.celk_trzba else -new.castka end;
  else
    select s.firma_id, s.branch_id into v_firma, v_subjekt_branch
      from public.eet_subjekt(new.firma_id, new.ticket_id, new.invoice_id, v_branch) s;
    select * into n from public.eet_nastaveni x
     where x.service_id = new.service_id and x.firma_id is not distinct from v_firma
       and x.branch_id is not distinct from v_subjekt_branch;
    if n.id is null or n.rezim <> 'jobi' or n.aktivni_od is null or new.created_at < n.aktivni_od then
      return new;
    end if;
    if not public.eet_ma_evidovat(new.smer, new.druh, new.zpusob, new.kategorie, new.eet_evidovat, n.dysko_evidovat) then
      return new;
    end if;
    v_druh := 'trzba';
    v_castka := new.castka;
  end if;

  insert into public.eet_trzby (
    service_id, nastaveni_id, firma_id, pohyb_id, pokladna_id, branch_id, ticket_id, invoice_id,
    druh, puvodni_id, prostredi, eic, id_jednotky, id_pokl, porad_cis, dat_trzby, dat_trzby_at, celk_trzba,
    stav, chyba_text
  ) values (
    new.service_id, n.id, v_firma, new.id, new.pokladna_id, v_branch, new.ticket_id, new.invoice_id,
    v_druh, v_puvodni_id, n.prostredi, coalesce(n.eic, 'CZ00000000'), public.eet_jednotka(n.id, v_branch),
    public.eet_id_pokl(new.pokladna_id), public.eet_dalsi_porad(n.id, new.created_at),
    public.eet_cas(new.created_at), date_trunc('second', new.created_at), round(v_castka, 2),
    case when n.eic is null then 'chyba' else 'ceka' end,
    case when n.eic is null then 'Firma nemá vyplněné EIČ.' end
  )
  on conflict (pohyb_id) do nothing;
  return new;
end;
$$;
revoke all on function public.eet_po_pohybu() from public, anon, authenticated;

drop trigger if exists eet_po_pohybu on public.pokladna_pohyby;
create trigger eet_po_pohybu after insert on public.pokladna_pohyby
  for each row execute function public.eet_po_pohybu();

-- ── 6) Platba: idempotenční klíč a volba EET ────────────────────────────────
-- Stejné chování jako 20261104120000, navíc:
--   p_klic          opakované volání se stejným klíčem vrátí už zapsaný pohyb
--                   (výpadek spojení po zápisu, dvojklik) – platba nevznikne dvakrát,
--   p_eet_evidovat  ruční volba obsluhy (převod na provozovně = true).
drop function if exists public.pokladna_zaplatit(uuid, text, numeric, text, uuid, uuid, numeric, text);
create or replace function public.pokladna_zaplatit(
  p_pokladna_id uuid,
  p_druh text,
  p_castka numeric,
  p_zpusob text,
  p_ticket_id uuid default null,
  p_invoice_id uuid default null,
  p_zaokrouhleni numeric default 0,
  p_popis text default null,
  p_klic uuid default null,
  p_eet_evidovat boolean default null
)
returns public.pokladna_pohyby
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.pokladny;
  h public.pokladna_pohyby;
  v_ticket_service uuid;
  inv record;
begin
  p := public.pokladna_pro_zapis(p_pokladna_id);
  if p_klic is not null then
    select * into h from public.pokladna_pohyby where klic = p_klic;
    if h.id is not null then
      if h.service_id <> p.service_id then
        raise exception 'Pohyb nenalezen.' using errcode = 'P0002';
      end if;
      return h;
    end if;
  end if;
  if p_druh not in ('zakazka', 'zaloha', 'faktura') then
    raise exception 'Neznámý druh platby.' using errcode = '22023';
  end if;
  if p_ticket_id is null and p_invoice_id is null then
    raise exception 'Chybí zakázka nebo faktura.' using errcode = '22023';
  end if;
  if p_druh = 'zaloha' and p_ticket_id is null then
    raise exception 'Záloha patří k zakázce.' using errcode = '22023';
  end if;
  if abs(coalesce(p_zaokrouhleni, 0)) >= 1 then
    raise exception 'Zaokrouhlení může být nejvýš ±0,99 Kč.' using errcode = '22023';
  end if;

  if p_ticket_id is not null then
    select service_id into v_ticket_service from public.tickets where id = p_ticket_id and deleted_at is null;
    if v_ticket_service is null or v_ticket_service <> p.service_id then
      raise exception 'Zakázka nenalezena.' using errcode = 'P0002';
    end if;
    perform public.kontrola_pobocky_zakazky(p_ticket_id);
  end if;

  if p_invoice_id is not null then
    select id, service_id, status, ticket_id, deleted_at into inv from public.invoices where id = p_invoice_id;
    if inv.id is null or inv.service_id <> p.service_id or inv.deleted_at is not null then
      raise exception 'Faktura nenalezena.' using errcode = 'P0002';
    end if;
    if p_ticket_id is not null and inv.ticket_id is distinct from p_ticket_id
       and not exists (select 1 from public.invoice_tickets it where it.invoice_id = inv.id and it.ticket_id = p_ticket_id) then
      raise exception 'Faktura nepatří k zakázce.' using errcode = '22023';
    end if;
    if inv.status = 'paid' and p_druh <> 'zaloha' then
      raise exception 'Faktura už je zaplacená.' using errcode = '22023';
    end if;
  end if;

  insert into public.pokladna_pohyby (service_id, pokladna_id, smer, castka, zpusob, druh, popis, ticket_id, invoice_id, zaokrouhleni, klic, eet_evidovat, created_by)
  values (p.service_id, p.id, 'prijem', round(p_castka, 2), coalesce(p_zpusob, 'cash'), p_druh,
          nullif(btrim(coalesce(p_popis, '')), ''), p_ticket_id, p_invoice_id, round(coalesce(p_zaokrouhleni, 0), 2),
          p_klic, p_eet_evidovat, auth.uid())
  returning * into h;

  if p_invoice_id is not null and p_druh <> 'zaloha' then
    update public.invoices
       set status = 'paid', paid_at = now(), payment_method = coalesce(p_zpusob, 'cash')
     where id = p_invoice_id;
    insert into public.invoice_events (invoice_id, type, payload, created_by)
    values (p_invoice_id, 'status_changed', jsonb_build_object('from', inv.status, 'to', 'paid', 'pokladna', p.nazev), auth.uid());
  end if;
  return h;
end;
$$;
revoke all on function public.pokladna_zaplatit(uuid, text, numeric, text, uuid, uuid, numeric, text, uuid, boolean) from public, anon;
grant execute on function public.pokladna_zaplatit(uuid, text, numeric, text, uuid, uuid, numeric, text, uuid, boolean) to authenticated;

-- Ruční pohyb: stejné jako 20261104120000, navíc klíč a volba EET (ruční příjem).
drop function if exists public.pokladna_zapis(uuid, text, numeric, text, text, text);
create or replace function public.pokladna_zapis(
  p_pokladna_id uuid,
  p_druh text,
  p_castka numeric,
  p_zpusob text default 'cash',
  p_kategorie text default null,
  p_popis text default null,
  p_klic uuid default null,
  p_eet_evidovat boolean default null,
  p_firma_id uuid default null,
  -- Dýško k platbě: příjem patří stejné firmě jako platba zakázky / faktury.
  p_k_platbe uuid default null
)
returns public.pokladna_pohyby
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.pokladny;
  h public.pokladna_pohyby;
  v_smer text;
  v_firma uuid := p_firma_id;
begin
  p := public.pokladna_pro_zapis(p_pokladna_id);
  if p_klic is not null then
    select * into h from public.pokladna_pohyby where klic = p_klic;
    if h.id is not null then
      if h.service_id <> p.service_id then
        raise exception 'Pohyb nenalezen.' using errcode = 'P0002';
      end if;
      return h;
    end if;
  end if;
  v_smer := case p_druh
    when 'prijem' then 'prijem'
    when 'vklad' then 'prijem'
    when 'vydej' then 'vydej'
    when 'vyber' then 'vydej'
    when 'odvod' then 'vydej'
  end;
  if v_smer is null then
    raise exception 'Neznámý druh pohybu.' using errcode = '22023';
  end if;
  if p_druh in ('vklad', 'vyber', 'odvod') and coalesce(p_zpusob, 'cash') <> 'cash' then
    raise exception 'Vklad, výběr a odvod jsou jen v hotovosti.' using errcode = '22023';
  end if;
  if p_firma_id is not null and not exists (select 1 from public.firmy f where f.id = p_firma_id and f.service_id = p.service_id) then
    raise exception 'Firma nepatří servisu.' using errcode = '42501';
  end if;
  if v_firma is null and p_k_platbe is not null then
    select s.firma_id into v_firma
      from public.pokladna_pohyby x, public.eet_subjekt(x.firma_id, x.ticket_id, x.invoice_id, null) s
     where x.id = p_k_platbe and x.service_id = p.service_id;
  end if;
  insert into public.pokladna_pohyby (service_id, pokladna_id, smer, castka, zpusob, druh, kategorie, popis, klic, eet_evidovat, firma_id, created_by)
  values (p.service_id, p.id, v_smer, round(p_castka, 2), coalesce(p_zpusob, 'cash'), p_druh,
          nullif(btrim(coalesce(p_kategorie, '')), ''), nullif(btrim(coalesce(p_popis, '')), ''),
          p_klic, case when p_druh = 'prijem' then p_eet_evidovat end,
          case when p_druh = 'prijem' then v_firma end, auth.uid())
  returning * into h;
  return h;
end;
$$;
revoke all on function public.pokladna_zapis(uuid, text, numeric, text, text, text, uuid, boolean, uuid, uuid) from public, anon;
grant execute on function public.pokladna_zapis(uuid, text, numeric, text, text, text, uuid, boolean, uuid, uuid) to authenticated;

-- ── 7) Částečná vratka platby ───────────────────────────────────────────────
-- Vrácení části platby zákazníkovi (reklamace, sleva po zaplacení). Výdej
-- stejným způsobem jako platba, s vazbou na ni. Součet vratek nesmí
-- přesáhnout platbu. U evidované platby vznikne záporná tržba EET.
create or replace function public.pokladna_vratit(p_pohyb_id uuid, p_castka numeric, p_duvod text default null, p_klic uuid default null)
returns public.pokladna_pohyby
language plpgsql
security definer
set search_path = public
as $$
declare
  h public.pokladna_pohyby;
  r public.pokladna_pohyby;
  v_vraceno numeric;
begin
  select * into h from public.pokladna_pohyby where id = p_pohyb_id for update;
  if h.id is null then
    raise exception 'Pohyb nenalezen.' using errcode = 'P0002';
  end if;
  perform public.pokladna_pro_zapis(h.pokladna_id);
  if p_klic is not null then
    select * into r from public.pokladna_pohyby where klic = p_klic;
    if r.id is not null then
      if r.service_id <> h.service_id then
        raise exception 'Pohyb nenalezen.' using errcode = 'P0002';
      end if;
      return r;
    end if;
  end if;
  if h.smer <> 'prijem' or h.druh not in ('zakazka', 'zaloha', 'faktura', 'prijem') then
    raise exception 'Vrátit jde jen část platby nebo příjmu.' using errcode = '22023';
  end if;
  if exists (select 1 from public.pokladna_pohyby s where s.storno_id = h.id) then
    raise exception 'Platba je stornovaná.' using errcode = '22023';
  end if;
  if p_castka is null or round(p_castka, 2) <= 0 then
    raise exception 'Zadejte vracenou částku.' using errcode = '22023';
  end if;
  select coalesce(sum(v.castka), 0) - coalesce(sum(s.castka), 0) into v_vraceno
    from public.pokladna_pohyby v
    left join public.pokladna_pohyby s on s.storno_id = v.id
   where v.vraceno_z_id = h.id and v.druh = 'vratka';
  if v_vraceno + round(p_castka, 2) > h.castka then
    raise exception 'Vrátit jde nejvýš % Kč.', to_char(h.castka - v_vraceno, 'FM999999990.00') using errcode = '22023';
  end if;
  insert into public.pokladna_pohyby (service_id, pokladna_id, smer, castka, zpusob, druh, puvodni_druh, kategorie, popis, ticket_id, invoice_id, vraceno_z_id, klic, created_by)
  values (h.service_id, h.pokladna_id, 'vydej', round(p_castka, 2), h.zpusob, 'vratka', h.druh, h.kategorie,
          nullif(btrim(coalesce(p_duvod, '')), ''), h.ticket_id, h.invoice_id, h.id, p_klic, auth.uid())
  returning * into r;
  return r;
end;
$$;
revoke all on function public.pokladna_vratit(uuid, numeric, text, uuid) from public, anon;
grant execute on function public.pokladna_vratit(uuid, numeric, text, uuid) to authenticated;

-- Storno: jako 20261104140000, navíc platbu s vratkou nejde stornovat celou
-- (vrátilo by se víc, než zákazník zaplatil) a vratka se stornuje i se svou EET.
create or replace function public.pokladna_storno(p_pohyb_id uuid, p_duvod text default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  h public.pokladna_pohyby;
  r public.pokladna_pohyby;
  v_pocet integer := 0;
begin
  select * into h from public.pokladna_pohyby where id = p_pohyb_id for update;
  if h.id is null then
    raise exception 'Pohyb nenalezen.' using errcode = 'P0002';
  end if;
  perform public.pokladna_pro_zapis(h.pokladna_id);
  if h.druh = 'storno' then
    raise exception 'Storno se nestornuje.' using errcode = '22023';
  end if;
  if h.druh = 'rozdil' then
    raise exception 'Rozdíl z uzávěrky nejde stornovat. Opravte ho vkladem nebo výběrem.' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.pokladna_pohyby v
     where v.vraceno_z_id = h.id and v.druh = 'vratka'
       and not exists (select 1 from public.pokladna_pohyby s where s.storno_id = v.id)
  ) then
    raise exception 'Z platby už se část vrátila. Nejdřív stornujte vratku, nebo vraťte zbytek.' using errcode = '22023';
  end if;

  for r in
    select * from public.pokladna_pohyby
     where (id = h.id or (h.prevod_id is not null and prevod_id = h.prevod_id))
       and not exists (select 1 from public.pokladna_pohyby s where s.storno_id = pokladna_pohyby.id)
     for update
  loop
    insert into public.pokladna_pohyby (service_id, pokladna_id, smer, castka, zpusob, druh, puvodni_druh, kategorie, popis, ticket_id, invoice_id, zaokrouhleni, prevod_id, storno_id, created_by)
    values (r.service_id, r.pokladna_id, case when r.smer = 'prijem' then 'vydej' else 'prijem' end, r.castka, r.zpusob, 'storno',
            case when r.druh = 'vratka' then r.puvodni_druh else r.druh end,
            r.kategorie, nullif(btrim(coalesce(p_duvod, '')), ''), r.ticket_id, r.invoice_id, r.zaokrouhleni, r.prevod_id, r.id, auth.uid());
    v_pocet := v_pocet + 1;

    if r.invoice_id is not null and r.druh in ('zakazka', 'faktura') then
      update public.invoices
         set status = 'issued', paid_at = null, payment_method = null
       where id = r.invoice_id and status = 'paid';
      if found then
        insert into public.invoice_events (invoice_id, type, payload, created_by)
        values (r.invoice_id, 'status_changed', jsonb_build_object('from', 'paid', 'to', 'issued', 'pokladna', 'storno platby'), auth.uid());
      end if;
    end if;
  end loop;

  if v_pocet = 0 then
    raise exception 'Pohyb už je stornovaný.' using errcode = '22023';
  end if;
  return v_pocet;
end;
$$;
revoke all on function public.pokladna_storno(uuid, text) from public, anon;
grant execute on function public.pokladna_storno(uuid, text) to authenticated;

-- ── 8) Faktura zaplacená mimo pokladnu ──────────────────────────────────────
-- U firmy, za kterou eviduje Jobi, by „Zaplaceno hotově / kartou“ ve Fakturách
-- obešlo pokladnu a tržba by se nezaevidovala. Proto se odmítne, ledaže
-- platbu už pokladna má (pokladna_zaplatit fakturu označí sama).
create or replace function public.eet_hlidac_faktury()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
begin
  if new.status = 'paid' and old.status is distinct from 'paid' and new.payment_method in ('cash', 'card')
     and exists (
       select 1 from public.eet_nastaveni n, public.eet_subjekt(new.firma_id, new.ticket_id, null, new.branch_id) s
        where n.service_id = new.service_id and n.firma_id is not distinct from s.firma_id
          and n.branch_id is not distinct from s.branch_id
          and n.rezim = 'jobi' and n.aktivni_od is not null
     )
     and not exists (
       select 1 from public.pokladna_pohyby h
        where h.druh in ('zakazka', 'faktura') and h.smer = 'prijem'
          and (h.invoice_id = new.id
               or h.ticket_id = new.ticket_id
               or h.ticket_id in (select it.ticket_id from public.invoice_tickets it where it.invoice_id = new.id))
          and not exists (select 1 from public.pokladna_pohyby s where s.storno_id = h.id)
     ) then
    raise exception 'Firma eviduje tržby v EET: platbu hotově nebo kartou zapište v Pokladně, faktura se označí jako zaplacená sama.'
      using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.eet_hlidac_faktury() from public, anon, authenticated;
drop trigger if exists eet_hlidac_faktury on public.invoices;
create trigger eet_hlidac_faktury before update of status, payment_method on public.invoices
  for each row execute function public.eet_hlidac_faktury();

-- ── 9) Správa (majitel a správce servisu) ───────────────────────────────────
create or replace function public.eet_nastaveni_uloz(
  p_service_id uuid,
  p_firma_id uuid,
  p_rezim text,
  p_prostredi text,
  p_eic text,
  p_externi_nazev text default null,
  p_dysko_evidovat boolean default true,
  p_branch_id uuid default null
)
returns public.eet_nastaveni
language plpgsql
security definer
set search_path = public
as $$
declare
  n public.eet_nastaveni;
  v_eic text := nullif(upper(regexp_replace(coalesce(p_eic, ''), '\s', '', 'g')), '');
begin
  if not public.pokladna_spravce(p_service_id) then
    raise exception 'EET nastavuje majitel nebo správce servisu.' using errcode = '42501';
  end if;
  if not public.servis_smi_pracovat(p_service_id) then
    raise exception 'Servis je vypnutý nebo mu skončil přístup.' using errcode = '42501';
  end if;
  if p_firma_id is not null and not exists (select 1 from public.firmy f where f.id = p_firma_id and f.service_id = p_service_id) then
    raise exception 'Firma nepatří tomuto servisu.' using errcode = '42501';
  end if;
  if p_branch_id is not null and (p_firma_id is not null or not exists (
       select 1 from public.branches b where b.id = p_branch_id and b.service_id = p_service_id and btrim(coalesce(b.ico, '')) <> '')) then
    raise exception 'Samostatně se EET nastavuje jen pobočce s vlastním IČO.' using errcode = '22023';
  end if;
  if p_rezim not in ('vypnuto', 'jobi', 'externi') or p_prostredi not in ('playground', 'produkce') then
    raise exception 'Neplatný režim nebo prostředí EET.' using errcode = '22023';
  end if;
  if v_eic is not null and v_eic !~ '^CZ[0-9]{8,10}$' then
    raise exception 'EIČ musí mít tvar CZ a 8–10 číslic (obvykle DIČ).' using errcode = '22023';
  end if;
  if p_rezim = 'jobi' and v_eic is null then
    raise exception 'Pro evidenci v Jobi vyplňte EIČ firmy.' using errcode = '22023';
  end if;

  select * into n from public.eet_nastaveni
   where service_id = p_service_id and firma_id is not distinct from p_firma_id
     and branch_id is not distinct from p_branch_id for update;
  if n.id is null then
    insert into public.eet_nastaveni (service_id, firma_id, branch_id, rezim, prostredi, eic, aktivni_od, externi_nazev, dysko_evidovat, updated_by)
    values (p_service_id, p_firma_id, p_branch_id, p_rezim, p_prostredi, v_eic,
            case when p_rezim = 'jobi' then now() end,
            nullif(btrim(coalesce(p_externi_nazev, '')), ''), coalesce(p_dysko_evidovat, true), auth.uid())
    returning * into n;
    return n;
  end if;
  update public.eet_nastaveni
     set rezim = p_rezim,
         prostredi = p_prostredi,
         eic = v_eic,
         -- Při zapnutí začíná evidence teď; vypnutím se počátek zapomene, takže po
         -- dalším zapnutí se nezačnou posílat platby z doby, kdy bylo vypnuto.
         -- Přepnutí prostředí (Playground ↔ produkce) začíná evidenci znovu: do
         -- produkce nesmí odejít platby z doby zkoušení.
         aktivni_od = case when p_rezim = 'jobi' then coalesce(case when rezim = 'jobi' and prostredi = p_prostredi then aktivni_od end, now()) end,
         externi_nazev = nullif(btrim(coalesce(p_externi_nazev, '')), ''),
         dysko_evidovat = coalesce(p_dysko_evidovat, true),
         updated_by = auth.uid()
   where id = n.id
  returning * into n;
  -- Neodeslané tržby z jiného prostředí se nepřenášejí (testovací platba nesmí
  -- odejít do ostré evidence ani naopak) – zruší se s důvodem.
  update public.eet_trzby t
     set stav = 'zruseno', zruseno_duvod = 'Přepnuto prostředí EET – tržba z ' ||
           case t.prostredi when 'produkce' then 'produkce' else 'Playgroundu' end || ' se už neodešle.'
   where t.nastaveni_id = n.id and t.prvni_odeslano_at is null and t.prostredi <> n.prostredi
     and t.stav in ('ceka', 'odesila', 'chyba', 'chyba_docasna');
  -- Oprava EIČ ve stejném prostředí se propíše do neodeslaných tržeb.
  update public.eet_trzby t
     set eic = n.eic
   where t.nastaveni_id = n.id and t.prvni_odeslano_at is null and t.prostredi = n.prostredi and n.eic is not null
     and t.eic is distinct from n.eic and t.stav in ('ceka', 'chyba', 'chyba_docasna');
  return n;
end;
$$;
revoke all on function public.eet_nastaveni_uloz(uuid, uuid, text, text, text, text, boolean, uuid) from public, anon;
grant execute on function public.eet_nastaveni_uloz(uuid, uuid, text, text, text, text, boolean, uuid) to authenticated;

create or replace function public.eet_jednotka_uloz(p_nastaveni_id uuid, p_branch_id uuid, p_id_jednotky text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  n public.eet_nastaveni;
  v_id text := nullif(btrim(coalesce(p_id_jednotky, '')), '');
begin
  select * into n from public.eet_nastaveni where id = p_nastaveni_id;
  if n.id is null or not public.pokladna_spravce(n.service_id) then
    raise exception 'EET nastavuje majitel nebo správce servisu.' using errcode = '42501';
  end if;
  if not public.servis_smi_pracovat(n.service_id) then
    raise exception 'Servis je vypnutý nebo mu skončil přístup.' using errcode = '42501';
  end if;
  if p_branch_id is not null and not exists (select 1 from public.branches b where b.id = p_branch_id and b.service_id = n.service_id) then
    raise exception 'Pobočka nepatří servisu.' using errcode = '42501';
  end if;
  if v_id is not null and v_id !~ '^[1-9][0-9]{0,8}$' then
    raise exception 'Číslo evidenční jednotky je číslo z DIS+ (1–999999999).' using errcode = '22023';
  end if;
  delete from public.eet_jednotky
   where nastaveni_id = n.id and branch_id is not distinct from p_branch_id;
  if v_id is not null then
    insert into public.eet_jednotky (service_id, nastaveni_id, branch_id, id_jednotky)
    values (n.service_id, n.id, p_branch_id, v_id);
    -- Doplní číslo čekajícím (ještě neodeslaným) tržbám té pobočky.
    update public.eet_trzby t
       set id_jednotky = public.eet_jednotka(n.id, t.branch_id),
           stav = case when t.stav = 'chyba' and t.chyba_text like 'Chybí číslo evidenční jednotky%' then 'ceka' else t.stav end,
           dalsi_pokus_at = now()
     where t.nastaveni_id = n.id and t.prvni_odeslano_at is null and t.stav in ('ceka', 'chyba', 'chyba_docasna');
  end if;
end;
$$;
revoke all on function public.eet_jednotka_uloz(uuid, uuid, text) from public, anon;
grant execute on function public.eet_jednotka_uloz(uuid, uuid, text) to authenticated;

-- Obsluha: „Odeslat znovu“ u chyby (po opravě certifikátu, jednotky, EIČ).
create or replace function public.eet_znovu(p_trzba_id uuid)
returns public.eet_trzby
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.eet_trzby;
begin
  select * into t from public.eet_trzby where id = p_trzba_id for update;
  if t.id is null then
    raise exception 'Tržba nenalezena.' using errcode = 'P0002';
  end if;
  perform public.pokladna_pro_zapis(t.pokladna_id);
  if t.stav in ('potvrzeno', 'zruseno') then
    return t;
  end if;
  update public.eet_trzby
     set stav = case when stav = 'odesila' and zamek_do > now() then stav else 'ceka' end,
         dalsi_pokus_at = now(),
         id_jednotky = case when prvni_odeslano_at is null then coalesce(public.eet_jednotka(nastaveni_id, branch_id), id_jednotky) else id_jednotky end
   where id = t.id
  returning * into t;
  return t;
end;
$$;
revoke all on function public.eet_znovu(uuid) from public, anon;
grant execute on function public.eet_znovu(uuid) to authenticated;

-- Správce: tržbu, která ještě nikdy neodešla, lze vyřadit (vznikla omylem –
-- např. platba nebyla kontaktní). Odeslanou tržbu opravuje jen storno.
create or replace function public.eet_vyradit(p_trzba_id uuid, p_duvod text)
returns public.eet_trzby
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.eet_trzby;
begin
  select * into t from public.eet_trzby where id = p_trzba_id for update;
  if t.id is null or not public.pokladna_spravce(t.service_id) then
    raise exception 'Vyřadit tržbu z EET může majitel nebo správce servisu.' using errcode = '42501';
  end if;
  if not public.servis_smi_pracovat(t.service_id) then
    raise exception 'Servis je vypnutý nebo mu skončil přístup.' using errcode = '42501';
  end if;
  if t.prvni_odeslano_at is not null then
    raise exception 'Tržba už se odesílala do EET – opravte ji stornem platby.' using errcode = '22023';
  end if;
  if nullif(btrim(coalesce(p_duvod, '')), '') is null then
    raise exception 'Uveďte důvod.' using errcode = '22023';
  end if;
  update public.eet_trzby set stav = 'zruseno', zruseno_duvod = btrim(p_duvod), zamek_do = null
   where id = t.id returning * into t;
  return t;
end;
$$;
revoke all on function public.eet_vyradit(uuid, text) from public, anon;
grant execute on function public.eet_vyradit(uuid, text) to authenticated;

-- ── 10) Pro edge funkce (jen service_role) ──────────────────────────────────
-- Atomicky vezme tržby k odeslání (zámek 60 s). Souběžné volání (aplikace +
-- cron) nikdy nevezme stejný řádek dvakrát; spadlý worker uvolní zámek časem.
create or replace function public.eet_vezmi_k_odeslani(p_limit integer default 20, p_trzba_id uuid default null, p_service_id uuid default null)
returns setof public.eet_trzby
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  update public.eet_trzby t
     set stav = 'odesila', zamek_do = now() + interval '60 seconds', pokusu = t.pokusu + 1
   where t.id in (
     select x.id from public.eet_trzby x
      where (p_trzba_id is null or x.id = p_trzba_id)
        and (p_service_id is null or x.service_id = p_service_id)
        and ((x.stav in ('ceka', 'chyba_docasna') and x.dalsi_pokus_at <= now())
             or (x.stav = 'odesila' and x.zamek_do < now()))
      order by x.dat_trzby_at, x.created_at
      limit greatest(1, least(coalesce(p_limit, 20), 200))
      for update skip locked
   )
  returning t.*;
end;
$$;
revoke all on function public.eet_vezmi_k_odeslani(integer, uuid, uuid) from public, anon, authenticated;
grant execute on function public.eet_vezmi_k_odeslani(integer, uuid, uuid) to service_role;

-- Zapíše výsledek pokusu. p_vysledek: potvrzeno | chyba | timeout | sit | neznama_odpoved | odmitnuto.
create or replace function public.eet_zapis_vysledek(
  p_trzba_id uuid,
  p_uuid_zpravy uuid,
  p_prvni_zaslani boolean,
  p_vysledek text,
  p_kod integer default null,
  p_text text default null,
  p_pok text default null,
  p_test boolean default null,
  p_varovani jsonb default null,
  p_http integer default null,
  p_transakce text default null,
  p_ms integer default null,
  p_id_jednotky text default null
)
returns public.eet_trzby
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.eet_trzby;
  v_odeslano boolean := p_vysledek not in ('odmitnuto');
  v_pauza interval;
begin
  select * into t from public.eet_trzby where id = p_trzba_id for update;
  if t.id is null then
    raise exception 'Tržba nenalezena.' using errcode = 'P0002';
  end if;
  if t.stav = 'potvrzeno' then
    return t;
  end if;
  insert into public.eet_pokusy (service_id, trzba_id, uuid_zpravy, prvni_zaslani, prostredi, ms, http, transakce, vysledek, kod, text)
  values (t.service_id, t.id, p_uuid_zpravy, p_prvni_zaslani, t.prostredi, p_ms, p_http, left(p_transakce, 64), p_vysledek, p_kod, left(p_text, 300));
  -- Zrušená během odesílání (přepnutí prostředí): zůstane zrušená, ledaže ji
  -- server právě potvrdil – pak platí potvrzení (odešla do svého prostředí).
  if t.stav = 'zruseno' and p_vysledek <> 'potvrzeno' then
    update public.eet_trzby set zamek_do = null,
           prvni_odeslano_at = case when v_odeslano then coalesce(prvni_odeslano_at, now()) else prvni_odeslano_at end
     where id = t.id returning * into t;
    return t;
  end if;

  -- Opakování: 1, 2, 5, 10, 15, 30 min, pak každou hodinu (48h lhůta § 20 ZoET).
  v_pauza := case
    when t.pokusu <= 1 then interval '1 minute'
    when t.pokusu = 2 then interval '2 minutes'
    when t.pokusu = 3 then interval '5 minutes'
    when t.pokusu = 4 then interval '10 minutes'
    when t.pokusu = 5 then interval '15 minutes'
    when t.pokusu = 6 then interval '30 minutes'
    else interval '60 minutes'
  end;

  update public.eet_trzby
     set id_jednotky = case when prvni_odeslano_at is null and p_id_jednotky is not null then p_id_jednotky else id_jednotky end,
         prvni_odeslano_at = case when v_odeslano then coalesce(prvni_odeslano_at, now()) else prvni_odeslano_at end,
         zamek_do = null,
         stav = case
           when p_vysledek = 'potvrzeno' then 'potvrzeno'
           when p_vysledek in ('timeout', 'sit', 'neznama_odpoved') then 'chyba_docasna'
           when p_vysledek = 'chyba' and coalesce(p_kod, 0) < 0 then 'chyba_docasna'
           else 'chyba'
         end,
         dalsi_pokus_at = now() + v_pauza,
         pok = case when p_vysledek = 'potvrzeno' then p_pok else pok end,
         potvrzeno_at = case when p_vysledek = 'potvrzeno' then now() else potvrzeno_at end,
         test = coalesce(p_test, test),
         chyba_kod = case when p_vysledek = 'potvrzeno' then null else p_kod end,
         chyba_text = case when p_vysledek = 'potvrzeno' then null else left(p_text, 300) end,
         varovani = coalesce(p_varovani, varovani)
   where id = t.id
  returning * into t;
  return t;
end;
$$;
revoke all on function public.eet_zapis_vysledek(uuid, uuid, boolean, text, integer, text, text, boolean, jsonb, integer, text, integer, text) from public, anon, authenticated;
grant execute on function public.eet_zapis_vysledek(uuid, uuid, boolean, text, integer, text, text, boolean, jsonb, integer, text, integer, text) to service_role;

-- Uložení / smazání certifikátu (edge funkce eet ověří roli volajícího
-- přes eet_smim_spravovat a sama zašifruje).
-- Volá edge funkce eet s tokenem uživatele: vrátí servis, když je volající
-- majitel nebo správce a servis smí pracovat; jinak null (cizí i vymyšlené id stejně).
create or replace function public.eet_smim_spravovat(p_nastaveni_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select n.service_id
    from public.eet_nastaveni n
   where n.id = p_nastaveni_id
     and public.pokladna_spravce(n.service_id)
     and public.servis_smi_pracovat(n.service_id);
$$;
revoke all on function public.eet_smim_spravovat(uuid) from public, anon;
grant execute on function public.eet_smim_spravovat(uuid) to authenticated;

create or replace function public.eet_uloz_certifikat(
  p_nastaveni_id uuid,
  p_sifra text,
  p_cn text,
  p_platny_od timestamptz,
  p_platny_do timestamptz,
  p_otisk text,
  p_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  n public.eet_nastaveni;
begin
  select * into n from public.eet_nastaveni where id = p_nastaveni_id for update;
  if n.id is null then
    raise exception 'Nastavení EET nenalezeno.' using errcode = 'P0002';
  end if;
  if p_sifra is null then
    delete from public.eet_certifikaty where nastaveni_id = n.id;
    update public.eet_nastaveni
       set cert_cn = null, cert_platny_od = null, cert_platny_do = null, cert_otisk = null,
           cert_nahran_at = null, cert_nahral = p_user_id
     where id = n.id;
    return;
  end if;
  insert into public.eet_certifikaty (nastaveni_id, service_id, sifra)
  values (n.id, n.service_id, p_sifra)
  on conflict (nastaveni_id) do update set sifra = excluded.sifra, created_at = now();
  update public.eet_nastaveni
     set cert_cn = p_cn, cert_platny_od = p_platny_od, cert_platny_do = p_platny_do, cert_otisk = p_otisk,
         cert_nahran_at = now(), cert_nahral = p_user_id
   where id = n.id;
  -- Chyby kvůli chybějícímu / špatnému certifikátu se znovu zařadí.
  update public.eet_trzby
     set stav = 'ceka', dalsi_pokus_at = now()
   where nastaveni_id = n.id and stav = 'chyba' and (chyba_kod = 4 or chyba_text ~* 'certifik');
end;
$$;
revoke all on function public.eet_uloz_certifikat(uuid, text, text, timestamptz, timestamptz, text, uuid) from public, anon, authenticated;
grant execute on function public.eet_uloz_certifikat(uuid, text, text, timestamptz, timestamptz, text, uuid) to service_role;

-- ── 11) Přehled pro Pokladnu ────────────────────────────────────────────────
-- Kolik tržeb čeká a kolik vyžaduje řešení (viditelné pobočky; RLS).
create or replace function public.eet_stav(p_service_id uuid)
returns table (cekajici integer, k_reseni integer, nejstarsi timestamptz)
language sql
stable
set search_path = public
as $$
  select count(*) filter (where t.stav in ('ceka', 'odesila', 'chyba_docasna'))::integer,
         count(*) filter (where t.stav = 'chyba' or (t.stav <> 'potvrzeno' and t.dat_trzby_at < now() - interval '1 hour'))::integer,
         min(t.dat_trzby_at)
    from public.eet_trzby t
   where t.service_id = p_service_id and t.stav not in ('potvrzeno', 'zruseno');
$$;
revoke all on function public.eet_stav(uuid) from public, anon;
grant execute on function public.eet_stav(uuid) to authenticated;

-- ── 12) Cron: doposílání každou minutu ─────────────────────────────────────
do $$
begin
  if not exists (select 1 from pg_namespace where nspname = 'vault') then
    raise notice 'Vault není k dispozici – tajemství eet_cron_secret se nezaložilo.';
    return;
  end if;
  if not exists (select 1 from vault.secrets where name = 'eet_cron_secret') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
      'eet_cron_secret',
      'Sdílené tajemství pro plánované volání edge funkce eet (doposílání tržeb EET).'
    );
  end if;
exception
  when insufficient_privilege or undefined_table or undefined_function or undefined_object then
    raise notice 'Vault se nepodařilo použít (%). Tajemství eet_cron_secret založ ručně.', sqlerrm;
end $$;

create or replace function public.eet_cron_secret()
returns text
language plpgsql
security definer
stable
set search_path = public, vault, extensions
as $$
declare
  v text;
begin
  select decrypted_secret into v from vault.decrypted_secrets
   where name = 'eet_cron_secret' order by created_at desc limit 1;
  return v;
end;
$$;
revoke all on function public.eet_cron_secret() from public, anon, authenticated;
grant execute on function public.eet_cron_secret() to service_role;

create or replace function public.eet_tick()
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_secret text;
  v_request_id bigint;
begin
  if not exists (
    select 1 from public.eet_trzby
     where (stav in ('ceka', 'chyba_docasna') and dalsi_pokus_at <= now())
        or (stav = 'odesila' and zamek_do < now())
  ) then
    return;
  end if;
  if not exists (select 1 from pg_extension where extname = 'pg_net') then
    raise notice 'pg_net není zapnutý – eet_tick nemá jak zavolat edge funkci.';
    return;
  end if;
  v_secret := public.eet_cron_secret();
  if v_secret is null or v_secret = '' then
    raise notice 'Chybí tajemství eet_cron_secret ve Vaultu – tik se přeskočil.';
    return;
  end if;
  select net.http_post(
    url := 'https://ijtvcgolsdsrquqbvjrz.supabase.co/functions/v1/eet',
    body := jsonb_build_object('secret', v_secret, 'action', 'fronta'),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 55000
  ) into v_request_id;
end;
$$;
revoke all on function public.eet_tick() from public, anon, authenticated;
grant execute on function public.eet_tick() to service_role;

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron není k dispozici – doposílání EET se nenaplánovalo.';
    return;
  end if;
  create extension if not exists pg_cron;
  perform cron.unschedule('jobi-eet')
  where exists (select 1 from cron.job where jobname = 'jobi-eet');
  perform cron.schedule('jobi-eet', '* * * * *', 'SELECT public.eet_tick()');
exception
  when insufficient_privilege or undefined_table or undefined_function or undefined_object then
    raise notice 'pg_cron se nepodařilo nastavit (%). Tik eet_tick() naplánuj ručně.', sqlerrm;
end $$;

-- ── 13) Realtime (štítky EET v Pokladně se obnoví samy) ────────────────────
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.eet_trzby;
    exception when duplicate_object then null;
    end;
  end if;
end $$;
