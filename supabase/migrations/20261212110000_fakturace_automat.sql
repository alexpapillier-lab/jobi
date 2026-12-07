-- ============================================================================
-- Automatická fakturace Jobi: předplatné od data objednávky, přijaté platby,
-- kredity, jednorázové služby, upomínky, finanční přehled
-- ============================================================================
--
-- Navazuje na Faktury za Jobi (20261205120000 a další). Nic nepřepisuje
-- zbytečně: číselná řada, VS, QR, PDF i odvozování nároků z faktur zůstávají,
-- jen se rozšiřují. Podrobnosti a obchodní pravidla: docs/FAKTURACE_AUTOMAT.md.
--
-- NIC SE NEZAPNE SAMO:
--   * Centrální vypínač jobi_fakturace.automat je po nasazení 'vypnuto'.
--   * Automat u servisu (platby_nastaveni.automat) je u všech stávajících
--     servisů false. Zapne ho jen závazná objednávka servisu nebo majitel.
--   * Interní a testovací servisy automatické faktury nikdy nedostanou.
--   * Ostrý režim jde zapnout až po ověření údajů dodavatele.
--
-- Vystavené faktury se zpětně nemění (trigger). Opravy: storno nezaplacené
-- faktury, opravný doklad (dobropis) u uhrazené, vše v auditu.
-- ============================================================================

-- ── 0. Pomocné funkce času (Praha) ─────────────────────────────────────────
create or replace function public.jobi_dnes()
returns date language sql stable as $$ select (now() at time zone 'Europe/Prague')::date $$;

create or replace function public.jobi_den_ts(p_den date)
returns timestamptz language sql immutable as $$ select p_den::timestamp at time zone 'Europe/Prague' $$;

create or replace function public.jobi_ts_den(p_ts timestamptz)
returns date language sql immutable as $$ select (p_ts at time zone 'Europe/Prague')::date $$;

create or replace function public.jobi_datum_cz(p_den date)
returns text language sql immutable as $$
  select extract(day from p_den)::int || '. ' || extract(month from p_den)::int || '. ' || extract(year from p_den)::int
$$;

-- ── 1. Nastavení fakturace a režimy servisů ─────────────────────────────────
alter table public.jobi_fakturace
  add column if not exists automat text not null default 'vypnuto',
  add column if not exists automat_zmeneno_at timestamptz,
  add column if not exists udaje_overeny_at timestamptz,
  add column if not exists udaje_overil uuid references auth.users(id) on delete set null,
  add column if not exists platce_dph boolean not null default false,
  add column if not exists dodavatel_dic text not null default '',
  add column if not exists predstih_dni integer not null default 14;
alter table public.jobi_fakturace drop constraint if exists jobi_fakturace_automat_check;
alter table public.jobi_fakturace add constraint jobi_fakturace_automat_check
  check (automat in ('vypnuto', 'nahled', 'ostry'));
alter table public.jobi_fakturace drop constraint if exists jobi_fakturace_predstih_check;
alter table public.jobi_fakturace add constraint jobi_fakturace_predstih_check check (predstih_dni between 1 and 60);
comment on column public.jobi_fakturace.automat is
  'Centrální vypínač automatické fakturace: vypnuto (nic), nahled (jen náhled, nic se nevystaví ani neodešle), ostry (vystavuje a odesílá).';
comment on column public.jobi_fakturace.udaje_overeny_at is
  'Kdy majitel potvrdil údaje dodavatele a daňový režim. Bez toho nejde zapnout ostrý režim.';
comment on column public.jobi_fakturace.platce_dph is
  'Příprava na plátcovství DPH. Dokud je false, položky mají režim neplatce a faktura není daňový doklad. Zapnutí vyžaduje úpravu šablony a sazeb (viz docs/FAKTURACE_AUTOMAT.md).';

alter table public.platby_nastaveni
  add column if not exists rezim text not null default 'standard',
  add column if not exists automat boolean not null default false,
  add column if not exists objednano_at timestamptz,
  add column if not exists zruseno_k date,
  add column if not exists zmena_dalsi jsonb;
alter table public.platby_nastaveni drop constraint if exists platby_nastaveni_rezim_check;
alter table public.platby_nastaveni add constraint platby_nastaveni_rezim_check
  check (rezim in ('standard', 'individualni', 'interni', 'testovaci'));
comment on column public.platby_nastaveni.rezim is
  'Fakturační režim: standard (ceník, samoobsluha), individualni (dohoda s majitelem), interni a testovaci (nikdy automatické faktury).';
comment on column public.platby_nastaveni.automat is
  'Automatická fakturace tohoto servisu. Zapne ji závazná objednávka (režim standard) nebo majitel.';
comment on column public.platby_nastaveni.objednano_at is 'Závazná objednávka předplatného servisem.';
comment on column public.platby_nastaveni.zruseno_k is 'Předplatné zrušené ke dni (konec zaplaceného období); další faktury se nevystaví.';
comment on column public.platby_nastaveni.zmena_dalsi is
  'Snížení tarifu / odebrání doplňků od dalšího období: {tarif, pobocky, sms, doplnky, rocne}. Uplatní se při vystavení další faktury.';

-- Známé servisy (jen podle id a názvu – v jiné databázi se nic nestane).
insert into public.platby_nastaveni (service_id, cena_mesicne, aktivni, rezim)
select s.id, 0, false, x.rezim
  from public.services s
  join (values ('d9762a27-', 'iSwap Repair Point Praha', 'interni'),
               ('bbc926bd-', 'TEST2', 'testovaci'),
               ('882beee7-', 'E2E testovaci servis', 'testovaci')) x(prefix, nazev, rezim)
    on s.id::text like x.prefix || '%' and s.name = x.nazev
on conflict (service_id) do update set rezim = excluded.rezim, automat = false;
update public.platby_nastaveni n set rezim = 'individualni', automat = false
  from public.services s
 where s.id = n.service_id and s.id::text like '9a34c559-%' and s.name = 'MajkaPajka';

-- ── 2. Faktury: druh, období od data, pokrytí, úhrady ───────────────────────
alter table public.jobi_faktury
  add column if not exists druh text not null default 'predplatne',
  add column if not exists obdobi_od date,
  add column if not exists obdobi_do date,
  add column if not exists start_po_uhrade boolean not null default false,
  add column if not exists pokryti_od timestamptz,
  add column if not exists pokryti_do timestamptz,
  add column if not exists castka_predplatne numeric(12,2) not null default 0,
  add column if not exists uhrazeno numeric(12,2) not null default 0,
  add column if not exists zmena jsonb,
  add column if not exists opravuje_id uuid references public.jobi_faktury(id) on delete restrict,
  add column if not exists automat boolean not null default false;
alter table public.jobi_faktury drop constraint if exists jobi_faktury_druh_check;
alter table public.jobi_faktury add constraint jobi_faktury_druh_check
  check (druh in ('predplatne', 'doplatek', 'jednorazova', 'opravna'));
alter table public.jobi_faktury drop constraint if exists jobi_faktury_castka_check;
alter table public.jobi_faktury add constraint jobi_faktury_castka_check
  check ((druh = 'opravna' and castka < 0) or (druh <> 'opravna' and castka > 0));
alter table public.jobi_faktury drop constraint if exists jobi_faktury_uhrazeno_check;
alter table public.jobi_faktury add constraint jobi_faktury_uhrazeno_check check (uhrazeno >= 0);
comment on column public.jobi_faktury.druh is
  'predplatne (pravidelná), doplatek (poměrný doplatek za upgrade), jednorazova (samostatná za služby), opravna (dobropis k uhrazené faktuře, záporná).';
comment on column public.jobi_faktury.start_po_uhrade is
  'Předplatné začne až úhradou (nejdřív obdobi_od): první faktura, obnovení po přerušení, doplatek. Do úhrady nedává žádné nároky.';
comment on column public.jobi_faktury.pokryti_od is
  'Skutečný začátek pokrytí (technický údaj, ne součást dokladu). U start_po_uhrade se doplní úhradou.';
comment on column public.jobi_faktury.castka_predplatne is
  'Část částky za předplatné a doplatek. Úhrada se započítává nejdřív na ni – nezaplacená jednorázová položka tak neblokuje předplatné.';
comment on column public.jobi_faktury.uhrazeno is 'Součet přijatých úhrad (jobi_platby_alokace). Faktura je zaplacená, když uhrazeno = castka.';

-- Stávající faktury: kalendářní měsíce, pokrytí jako dosud (plati_do).
update public.jobi_faktury
   set obdobi_od = to_date(obdobi || '-01', 'YYYY-MM-DD'),
       obdobi_do = (to_date(obdobi || '-01', 'YYYY-MM-DD') + make_interval(months => mesicu))::date,
       pokryti_od = case when naroky is not null then public.jobi_obdobi_od(obdobi) end,
       pokryti_do = case when naroky is not null then plati_do end,
       castka_predplatne = castka,
       uhrazeno = case when stav = 'zaplacena' then castka else 0 end
 where obdobi_od is null;

drop index if exists public.jobi_faktury_servis_obdobi;
create unique index if not exists jobi_faktury_predplatne_od
  on public.jobi_faktury (service_id, obdobi_od)
  where druh = 'predplatne' and stav <> 'stornovana' and service_id is not null;
create index if not exists jobi_faktury_vs_idx on public.jobi_faktury (vs);
create index if not exists jobi_faktury_neuhrazene_idx on public.jobi_faktury (splatnost) where stav in ('vystavena', 'odeslana');

-- ── 3. Položky faktur ───────────────────────────────────────────────────────
create table if not exists public.jobi_faktury_polozky (
  id uuid primary key default gen_random_uuid(),
  faktura_id uuid not null references public.jobi_faktury(id) on delete restrict,
  poradi integer not null,
  druh text not null check (druh in ('predplatne', 'doplatek', 'jednorazova', 'oprava')),
  nazev text not null check (length(btrim(nazev)) between 1 and 200),
  popis text check (popis is null or length(popis) <= 2000),
  mnozstvi numeric(12,3) not null check (mnozstvi <> 0),
  jednotka text not null default 'ks' check (length(jednotka) <= 20),
  cena_jednotkova numeric(12,2) not null,
  castka numeric(12,2) not null,
  dph_rezim text not null default 'neplatce' check (dph_rezim in ('neplatce', 'zakladni', 'snizena', 'osvobozeno', 'prenesena')),
  dph_sazba numeric(5,2),
  jednorazova_id uuid,
  unique (faktura_id, poradi)
);
comment on table public.jobi_faktury_polozky is
  'Řádky faktur za Jobi. Neměnné. dph_rezim je příprava na plátcovství (dnes vždy neplatce).';
alter table public.jobi_faktury_polozky enable row level security;
revoke all on public.jobi_faktury_polozky from anon, authenticated;
grant select on public.jobi_faktury_polozky to authenticated;
drop policy if exists jobi_faktury_polozky_cteni on public.jobi_faktury_polozky;
create policy jobi_faktury_polozky_cteni on public.jobi_faktury_polozky
  for select to authenticated using (exists (select 1 from public.jobi_faktury f where f.id = faktura_id));

insert into public.jobi_faktury_polozky (faktura_id, poradi, druh, nazev, mnozstvi, cena_jednotkova, castka)
select f.id, 1, 'predplatne', left(f.popis, 200), 1, f.castka, f.castka
  from public.jobi_faktury f
 where not exists (select 1 from public.jobi_faktury_polozky p where p.faktura_id = f.id);

-- ── 4. Jednorázové služby (fronta k příští faktuře) a interní poznámky ──────
create table if not exists public.jobi_jednorazove (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete cascade,
  nazev text not null check (length(btrim(nazev)) between 1 and 200),
  popis text check (popis is null or length(popis) <= 2000),
  mnozstvi numeric(12,3) not null default 1 check (mnozstvi > 0),
  jednotka text not null default 'ks',
  cena_jednotkova numeric(12,2) not null check (cena_jednotkova > 0),
  dph_rezim text not null default 'neplatce',
  interni_poznamka text,
  stav text not null default 'ceka' check (stav in ('ceka', 'vyfakturovano', 'zruseno')),
  faktura_id uuid references public.jobi_faktury(id) on delete set null,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);
comment on table public.jobi_jednorazove is
  'Jednorázové služby čekající na příští pravidelnou fakturu (jen root owner). Neopakují se, nemají roční slevu, nejsou v MRR.';
create index if not exists jobi_jednorazove_ceka on public.jobi_jednorazove (service_id) where stav = 'ceka';
alter table public.jobi_jednorazove enable row level security;
revoke all on public.jobi_jednorazove from anon, authenticated;
grant select on public.jobi_jednorazove to authenticated;
drop policy if exists jobi_jednorazove_root on public.jobi_jednorazove;
create policy jobi_jednorazove_root on public.jobi_jednorazove for select to authenticated using (public.je_root_owner());

create table if not exists public.jobi_faktury_interni (
  faktura_id uuid primary key references public.jobi_faktury(id) on delete restrict,
  poznamka text not null,
  updated_at timestamptz not null default now()
);
comment on table public.jobi_faktury_interni is 'Interní poznámky k fakturám – zákazník je nevidí (jen root owner).';
alter table public.jobi_faktury_interni enable row level security;
revoke all on public.jobi_faktury_interni from anon, authenticated;
grant select on public.jobi_faktury_interni to authenticated;
drop policy if exists jobi_faktury_interni_root on public.jobi_faktury_interni;
create policy jobi_faktury_interni_root on public.jobi_faktury_interni for select to authenticated using (public.je_root_owner());

-- ── 5. Přijaté platby, rozdělení, kredity, audit ────────────────────────────
create table if not exists public.jobi_platby_prijate (
  id uuid primary key default gen_random_uuid(),
  prijato date not null,
  castka numeric(12,2) not null check (castka > 0),
  vs text,
  zdroj text not null check (zdroj in ('rucne', 'banka', 'import', 'kredit')),
  protiucet text,
  zprava text,
  bankovni_id text,
  klic text unique,
  service_id uuid references public.services(id) on delete set null,
  stav text not null default 'nesparovana' check (stav in ('sparovana', 'nesparovana', 'zrusena', 'vracena')),
  poznamka text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);
create unique index if not exists jobi_platby_bankovni on public.jobi_platby_prijate (zdroj, bankovni_id) where bankovni_id is not null;
create index if not exists jobi_platby_nesparovane on public.jobi_platby_prijate (prijato) where stav = 'nesparovana';
comment on table public.jobi_platby_prijate is
  'Skutečně přijaté platby (ručně potvrzené, později z bankovního API: zdroj banka + bankovni_id). klic = idempotence opakovaného požadavku.';

create table if not exists public.jobi_platby_alokace (
  id uuid primary key default gen_random_uuid(),
  platba_id uuid not null references public.jobi_platby_prijate(id) on delete restrict,
  faktura_id uuid references public.jobi_faktury(id) on delete restrict,
  castka numeric(12,2) not null check (castka > 0),
  created_at timestamptz not null default now(),
  zruseno_at timestamptz
);
create index if not exists jobi_platby_alokace_faktura on public.jobi_platby_alokace (faktura_id) where zruseno_at is null;
comment on table public.jobi_platby_alokace is 'Na co se platba započetla (faktura). Zrušení platby alokaci nemaže, jen ji označí.';

create table if not exists public.jobi_kredity (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete cascade,
  castka numeric(12,2) not null check (castka <> 0),
  druh text not null check (druh in ('preplatek', 'pouziti', 'vraceni', 'dobropis', 'zruseni')),
  platba_id uuid references public.jobi_platby_prijate(id) on delete restrict,
  faktura_id uuid references public.jobi_faktury(id) on delete restrict,
  poznamka text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);
create index if not exists jobi_kredity_servis on public.jobi_kredity (service_id);
comment on table public.jobi_kredity is 'Pohyby kreditu servisu: + přeplatek / dobropis, − použití na fakturu / vrácení. Zůstatek = součet.';

create table if not exists public.jobi_fakturace_audit (
  id bigserial primary key,
  at timestamptz not null default now(),
  kdo uuid,
  akce text not null,
  service_id uuid,
  faktura_id uuid,
  platba_id uuid,
  data jsonb
);
create index if not exists jobi_fakturace_audit_at on public.jobi_fakturace_audit (at desc);
comment on table public.jobi_fakturace_audit is 'Auditní stopa fakturace (jen přidávání).';

create table if not exists public.jobi_faktury_emaily (
  id uuid primary key default gen_random_uuid(),
  faktura_id uuid not null references public.jobi_faktury(id) on delete restrict,
  druh text not null check (druh in ('faktura', 'upominka_pred', 'upominka_1', 'upominka_5')),
  stav text not null default 'ceka' check (stav in ('ceka', 'odesila', 'odeslano', 'chyba', 'preskoceno')),
  pokusy integer not null default 0,
  chyba text,
  zamceno_do timestamptz,
  prijemce text,
  odeslano_at timestamptz,
  created_at timestamptz not null default now(),
  unique (faktura_id, druh)
);
comment on table public.jobi_faktury_emaily is
  'Fronta e-mailů k fakturám (faktura, upomínky). unique (faktura, druh) = nikdy dvakrát; chyba se opakuje (nejvýš 5 pokusů).';

do $$
declare t text;
begin
  foreach t in array array['jobi_platby_prijate', 'jobi_platby_alokace', 'jobi_kredity', 'jobi_fakturace_audit', 'jobi_faktury_emaily'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_root', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.je_root_owner())', t || '_root', t);
  end loop;
end $$;

-- Audit: přidat záznam (interní).
create or replace function public._jobi_audit(p_akce text, p_service_id uuid, p_faktura_id uuid, p_platba_id uuid, p_data jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.jobi_fakturace_audit (kdo, akce, service_id, faktura_id, platba_id, data)
  values (auth.uid(), p_akce, p_service_id, p_faktura_id, p_platba_id, p_data);
$$;
revoke all on function public._jobi_audit(text, uuid, uuid, uuid, jsonb) from public, anon, authenticated;

create or replace function public._jobi_audit_nemenny()
returns trigger language plpgsql as $$
begin
  raise exception 'Auditní záznam se nemění ani nemaže.';
end $$;
drop trigger if exists trg_jobi_audit_nemenny on public.jobi_fakturace_audit;
create trigger trg_jobi_audit_nemenny before update or delete on public.jobi_fakturace_audit
  for each row execute function public._jobi_audit_nemenny();

-- ── 6. Neměnnost vystavených dokladů ────────────────────────────────────────
create or replace function public._jobi_faktura_nemenna()
returns trigger language plpgsql as $$
begin
  -- Jen pro lokální testy simulace času: superuživatel s jobi.uprava_dokladu = 'test'.
  if current_setting('jobi.uprava_dokladu', true) = 'test'
     and (select rolsuper from pg_roles where rolname = session_user) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    raise exception 'Vystavenou fakturu nelze smazat (storno nebo opravný doklad).';
  end if;
  if (new.cislo, new.rok, new.poradi, new.vs, new.obdobi, new.tarif, new.popis, new.castka, new.odberatel, new.dodavatel,
      new.ucet, new.vystaveno, new.splatnost, new.druh, new.obdobi_od, new.obdobi_do, new.mesicu, new.castka_predplatne,
      new.start_po_uhrade, new.opravuje_id, new.created_at)
     is distinct from
     (old.cislo, old.rok, old.poradi, old.vs, old.obdobi, old.tarif, old.popis, old.castka, old.odberatel, old.dodavatel,
      old.ucet, old.vystaveno, old.splatnost, old.druh, old.obdobi_od, old.obdobi_do, old.mesicu, old.castka_predplatne,
      old.start_po_uhrade, old.opravuje_id, old.created_at) then
    raise exception 'Vystavená faktura % se zpětně nemění (storno nebo opravný doklad).', old.cislo;
  end if;
  if old.stav = 'stornovana' and new.stav <> 'stornovana' then
    raise exception 'Stornovaná faktura se nemění.';
  end if;
  -- Servis smí zaniknout (on delete set null), jinak se odběratel nemění.
  if new.service_id is distinct from old.service_id and new.service_id is not null then
    raise exception 'Odběratel faktury se nemění.';
  end if;
  return new;
end $$;
drop trigger if exists trg_jobi_faktura_nemenna on public.jobi_faktury;
create trigger trg_jobi_faktura_nemenna before update or delete on public.jobi_faktury
  for each row execute function public._jobi_faktura_nemenna();

create or replace function public._jobi_polozka_nemenna()
returns trigger language plpgsql as $$
begin
  raise exception 'Položky vystavené faktury se nemění.';
end $$;
drop trigger if exists trg_jobi_polozka_nemenna on public.jobi_faktury_polozky;
create trigger trg_jobi_polozka_nemenna before update or delete on public.jobi_faktury_polozky
  for each row execute function public._jobi_polozka_nemenna();

-- ── 7. Nároky z faktur: pokrytí od data, úhrada předplatné části ────────────
create or replace function public.jobi_faktura_predplatne_uhrazeno(f public.jobi_faktury)
returns boolean language sql immutable as $$
  select f.stav <> 'stornovana' and (f.stav = 'zaplacena' or f.uhrazeno >= f.castka_predplatne)
$$;

-- Do kdy faktura dává přístup. Zaplacená (předplatná část): celé pokrytí.
-- Nezaplacená navazující faktura: nejvýš do splatnosti + tolerance (ochranná
-- lhůta prodloužení). Faktura „start po úhradě“ bez úhrady: nic.
create or replace function public.jobi_faktura_plati_do(f public.jobi_faktury, p_tolerance integer)
returns timestamptz language sql stable as $$
  select case
    when f.stav = 'stornovana' or f.pokryti_do is null or f.pokryti_od is null then null
    when public.jobi_faktura_predplatne_uhrazeno(f) then f.pokryti_do
    when f.start_po_uhrade then null
    else least(f.pokryti_do, ((f.splatnost + 1 + coalesce(p_tolerance, 0))::timestamp at time zone 'Europe/Prague'))
  end;
$$;

create or replace function public._jobi_naroky_prepocitej(p_service_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tol integer;
  v_zkus_do timestamptz;
  v_posl public.jobi_faktury%rowtype;
  v_posl_od timestamptz;
  v_modul text;
  v_do timestamptz;
  v_quota integer;
  v_ma_quota boolean;
  v_radek public.service_entitlements%rowtype;
  v_zdroj text;
  v_f public.jobi_faktury;
begin
  perform pg_advisory_xact_lock(hashtext('jobi_naroky:' || p_service_id::text));

  select coalesce(tolerance_nezaplaceni_dni, 7) into v_tol from public.jobi_fakturace where id;
  v_tol := coalesce(v_tol, 7);
  select zkusebni_do into v_zkus_do from public.services where id = p_service_id;

  -- Nejnovější účinná faktura (pokrytí začalo a dává přístup) určuje tarif a kvóty.
  select * into v_posl from public.jobi_faktury f
   where f.service_id = p_service_id and f.stav <> 'stornovana' and f.naroky is not null
     and f.pokryti_od is not null and f.pokryti_od <= now()
     and public.jobi_faktura_plati_do(f, v_tol) is not null
   order by f.pokryti_od desc, f.rok desc, f.poradi desc
   limit 1;
  v_posl_od := v_posl.pokryti_od;

  for v_modul in
    select distinct k from (
      select jsonb_object_keys(f.naroky) k from public.jobi_faktury f
       where f.service_id = p_service_id and f.naroky is not null
      union
      select e.module from public.service_entitlements e
       where e.service_id = p_service_id and e.zdroj in ('faktura', 'zkusebni')
    ) x
  loop
    select * into v_radek from public.service_entitlements e
     where e.service_id = p_service_id and e.module = v_modul;
    if v_radek.id is not null and v_radek.zdroj in ('rucne', 'stripe') and v_radek.active
       and (v_radek.valid_until is null or v_radek.valid_until > now()) then
      continue;
    end if;

    if v_modul = 'members' and v_zkus_do is not null and v_zkus_do > now() then
      delete from public.service_entitlements
       where service_id = p_service_id and module = 'members' and zdroj in ('faktura', 'zkusebni');
      continue;
    end if;

    select max(public.jobi_faktura_plati_do(f, v_tol)) into v_do
      from public.jobi_faktury f
     where f.service_id = p_service_id and f.naroky ? v_modul
       and f.pokryti_od is not null and f.pokryti_od <= now();
    if v_posl.id is not null and not (v_posl.naroky ? v_modul) and v_do is not null then
      v_do := least(v_do, v_posl_od);
    end if;
    v_zdroj := 'faktura';
    if v_zkus_do is not null and v_modul = any (public.jobi_zkusebni_moduly())
       and (v_do is null or v_zkus_do > v_do) then
      v_do := v_zkus_do;
      v_zdroj := 'zkusebni';
    end if;
    -- Navazující budoucí pokrytí (zaplaceno předem, obnovení): bez mezery na hranici
    -- období, i když hodinový přepočet ještě neproběhl.
    if v_do is not null then
      for v_f in
        select * from public.jobi_faktury f
         where f.service_id = p_service_id and f.naroky ? v_modul and f.pokryti_od > now()
           and public.jobi_faktura_plati_do(f, v_tol) is not null
         order by f.pokryti_od
      loop
        exit when v_f.pokryti_od > v_do;
        if public.jobi_faktura_plati_do(v_f, v_tol) > v_do then
          v_do := public.jobi_faktura_plati_do(v_f, v_tol);
          v_zdroj := 'faktura';
        end if;
      end loop;
    end if;

    v_ma_quota := false;
    v_quota := null;
    if v_zdroj = 'faktura' then
      select true, (f.naroky ->> v_modul)::integer into v_ma_quota, v_quota
        from public.jobi_faktury f
       where f.service_id = p_service_id and f.stav <> 'stornovana' and f.naroky ? v_modul
         and f.pokryti_od is not null and f.pokryti_od <= now()
         and public.jobi_faktura_plati_do(f, v_tol) is not null
       order by f.pokryti_od desc, f.rok desc, f.poradi desc
       limit 1;
    end if;
    v_ma_quota := coalesce(v_ma_quota, false);

    if v_do is null then
      if v_radek.id is not null and v_radek.zdroj = 'faktura' then
        update public.service_entitlements
           set valid_until = least(coalesce(valid_until, now()), now()), updated_at = now()
         where id = v_radek.id and (valid_until is null or valid_until > now());
      end if;
      continue;
    end if;

    if v_modul = 'members' and (not v_ma_quota or v_quota is null) then
      delete from public.service_entitlements
       where service_id = p_service_id and module = 'members' and zdroj in ('faktura', 'zkusebni');
      continue;
    end if;

    insert into public.service_entitlements (service_id, module, active, valid_until, quota, note, zdroj, updated_at)
    values (
      p_service_id, v_modul, true, v_do,
      case when v_ma_quota then v_quota end,
      case when v_zdroj = 'faktura'
        then coalesce(public.jobi_tarif_nazev(v_posl.tarif), 'Předplatné') || ' (faktura ' || coalesce(v_posl.cislo, '?') || ')'
        else 'Zkušební období' end,
      v_zdroj, now())
    on conflict (service_id, module) do update
      set active = true,
          valid_until = excluded.valid_until,
          quota = excluded.quota,
          note = case when service_entitlements.zdroj = 'zkusebni' and excluded.zdroj = 'zkusebni'
                      then service_entitlements.note else excluded.note end,
          zdroj = excluded.zdroj,
          updated_at = now()
    where (service_entitlements.active, service_entitlements.valid_until, service_entitlements.quota, service_entitlements.zdroj)
          is distinct from (true, excluded.valid_until, excluded.quota, excluded.zdroj);
  end loop;
end;
$$;
revoke all on function public._jobi_naroky_prepocitej(uuid) from public, anon, authenticated;

-- ── 8. Vložení faktury (jediné místo, kde faktura vzniká) ───────────────────
-- p_polozky: [{druh, nazev, popis?, mnozstvi?, jednotka?, cena, dph_rezim?, jednorazova_id?}]
create or replace function public._jobi_faktura_vloz(
  p_service_id uuid, p_druh text, p_polozky jsonb, p_dnes date, p_splatnost date,
  p_obdobi_od date default null, p_obdobi_do date default null, p_mesicu integer default 1,
  p_start_po_uhrade boolean default false, p_tarif text default null, p_naroky jsonb default null,
  p_zmena jsonb default null, p_automat boolean default false, p_opravuje uuid default null,
  p_pokryti_od timestamptz default null, p_pokryti_do timestamptz default null, p_popis text default null)
returns public.jobi_faktury
language plpgsql
security definer
set search_path = public
as $$
declare
  f public.jobi_fakturace%rowtype;
  n public.platby_nastaveni%rowtype;
  v_servis record;
  v_cd jsonb;
  v_ucet text;
  v_email text;
  v_rok integer;
  v_poradi integer;
  v_p jsonb;
  v_i integer := 0;
  v_mn numeric;
  v_cena numeric;
  v_celkem numeric := 0;
  v_predpl numeric := 0;
  v_radky jsonb := '[]'::jsonb;
  v_dph text;
  r public.jobi_faktury;
begin
  perform pg_advisory_xact_lock(hashtext('jobi_faktury'));
  select * into f from public.jobi_fakturace where id;
  if f.id is null then
    raise exception 'Chybí údaje dodavatele (Owner → Faktury za Jobi).';
  end if;
  select ucet into v_ucet from public.platby_prijem where id;
  if coalesce(trim(v_ucet), '') = '' then
    raise exception 'Chybí číslo účtu pro faktury (Owner → Faktury za Jobi).';
  end if;
  select id, name into v_servis from public.services where id = p_service_id;
  if v_servis.id is null then
    raise exception 'Servis neexistuje.';
  end if;
  if p_splatnost is null or p_splatnost < p_dnes then
    raise exception 'Splatnost nesmí být dřív než datum vystavení.';
  end if;
  if jsonb_typeof(p_polozky) is distinct from 'array' or jsonb_array_length(p_polozky) = 0 then
    raise exception 'Faktura musí mít aspoň jednu položku.';
  end if;
  if jsonb_array_length(p_polozky) > 50 then
    raise exception 'Nejvýš 50 položek na faktuře.';
  end if;

  for v_p in select value from jsonb_array_elements(p_polozky) loop
    v_i := v_i + 1;
    v_mn := coalesce(nullif(v_p ->> 'mnozstvi', '')::numeric, 1);
    v_cena := round((v_p ->> 'cena')::numeric, 2);
    v_dph := coalesce(nullif(v_p ->> 'dph_rezim', ''), 'neplatce');
    if coalesce(btrim(v_p ->> 'nazev'), '') = '' then
      raise exception 'Položka % nemá název.', v_i;
    end if;
    if v_cena is null or v_mn is null or v_mn = 0 then
      raise exception 'Položka % má neplatnou cenu nebo množství.', v_i;
    end if;
    if (v_p ->> 'druh') not in ('predplatne', 'doplatek', 'jednorazova', 'oprava') then
      raise exception 'Položka % má neznámý druh.', v_i;
    end if;
    if not f.platce_dph and v_dph <> 'neplatce' then
      raise exception 'Dodavatel není plátce DPH – položka % musí mít režim „neplátce DPH“.', v_i;
    end if;
    if f.platce_dph then
      raise exception 'Fakturace plátce DPH ještě není hotová (sazby, rekapitulace, daňový doklad).';
    end if;
    v_radky := v_radky || jsonb_build_object(
      'poradi', v_i, 'druh', v_p ->> 'druh', 'nazev', left(btrim(v_p ->> 'nazev'), 200),
      'popis', nullif(btrim(coalesce(v_p ->> 'popis', '')), ''), 'mnozstvi', v_mn,
      'jednotka', coalesce(nullif(btrim(v_p ->> 'jednotka'), ''), 'ks'), 'cena', v_cena,
      'castka', round(v_mn * v_cena, 2), 'dph', v_dph, 'jednorazova_id', v_p ->> 'jednorazova_id');
    v_celkem := v_celkem + round(v_mn * v_cena, 2);
    if (v_p ->> 'druh') in ('predplatne', 'doplatek') then
      v_predpl := v_predpl + round(v_mn * v_cena, 2);
    end if;
  end loop;

  if p_druh = 'opravna' and v_celkem >= 0 then
    raise exception 'Opravný doklad musí mít zápornou částku.';
  end if;
  if p_druh <> 'opravna' and v_celkem <= 0 then
    raise exception 'Částka faktury musí být kladná.';
  end if;

  select * into n from public.platby_nastaveni where service_id = p_service_id;
  select coalesce(config -> 'companyData', '{}'::jsonb) into v_cd from public.service_settings where service_id = p_service_id;
  v_cd := coalesce(v_cd, '{}'::jsonb);
  v_email := coalesce(nullif(trim(n.fakturacni_email), ''), nullif(trim(v_cd ->> 'email'), ''));

  v_rok := extract(year from p_dnes)::int;
  select coalesce(max(poradi), 0) + 1 into v_poradi from public.jobi_faktury where rok = v_rok;

  insert into public.jobi_faktury (
    cislo, rok, poradi, vs, service_id, obdobi, mesicu, tarif, popis, castka,
    odberatel, dodavatel, ucet, email, vystaveno, splatnost, created_by,
    druh, obdobi_od, obdobi_do, start_po_uhrade, pokryti_od, pokryti_do, plati_do,
    castka_predplatne, naroky, zmena, opravuje_id, automat
  ) values (
    v_rok || '-' || lpad(v_poradi::text, 4, '0'), v_rok, v_poradi, v_rok || lpad(v_poradi::text, 4, '0'),
    p_service_id, to_char(coalesce(p_obdobi_od, p_dnes), 'YYYY-MM'), coalesce(p_mesicu, 1), p_tarif,
    coalesce(p_popis, (v_radky -> 0 ->> 'nazev') || case when jsonb_array_length(v_radky) > 1 then ' a další' else '' end),
    v_celkem,
    jsonb_build_object(
      'nazev', coalesce(nullif(trim(v_cd ->> 'name'), ''), v_servis.name),
      'ulice', coalesce(v_cd ->> 'addressStreet', ''), 'mesto', coalesce(v_cd ->> 'addressCity', ''),
      'psc', coalesce(v_cd ->> 'addressZip', ''), 'ico', coalesce(v_cd ->> 'ico', ''), 'dic', coalesce(v_cd ->> 'dic', '')),
    jsonb_build_object(
      'nazev', f.dodavatel_nazev, 'ulice', f.dodavatel_ulice, 'mesto', f.dodavatel_mesto,
      'psc', f.dodavatel_psc, 'ico', f.dodavatel_ico, 'dic', f.dodavatel_dic, 'rejstrik', f.rejstrik,
      'platceDph', f.platce_dph),
    v_ucet, v_email, p_dnes, p_splatnost, auth.uid(),
    p_druh, p_obdobi_od, p_obdobi_do, coalesce(p_start_po_uhrade, false),
    p_pokryti_od, p_pokryti_do, p_pokryti_do,
    v_predpl, p_naroky, p_zmena, p_opravuje, coalesce(p_automat, false)
  ) returning * into r;

  insert into public.jobi_faktury_polozky (faktura_id, poradi, druh, nazev, popis, mnozstvi, jednotka, cena_jednotkova, castka, dph_rezim, jednorazova_id)
  select r.id, (x ->> 'poradi')::int, x ->> 'druh', x ->> 'nazev', x ->> 'popis', (x ->> 'mnozstvi')::numeric,
         x ->> 'jednotka', (x ->> 'cena')::numeric, (x ->> 'castka')::numeric, x ->> 'dph', nullif(x ->> 'jednorazova_id', '')::uuid
    from jsonb_array_elements(v_radky) x;

  perform public._jobi_audit('vystaveni', p_service_id, r.id, null,
    jsonb_build_object('cislo', r.cislo, 'druh', p_druh, 'castka', r.castka, 'automat', coalesce(p_automat, false)));
  return r;
end;
$$;
revoke all on function public._jobi_faktura_vloz(uuid, text, jsonb, date, date, date, date, integer, boolean, text, jsonb, jsonb, boolean, uuid, timestamptz, timestamptz, text) from public, anon, authenticated;

-- E-mail k faktuře do fronty (jen když běží ostrý automat; ručně odesílá majitel).
create or replace function public._jobi_email_do_fronty(p_faktura_id uuid, p_druh text)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.jobi_faktury_emaily (faktura_id, druh)
  values (p_faktura_id, p_druh)
  on conflict (faktura_id, druh) do nothing;
end $$;
revoke all on function public._jobi_email_do_fronty(uuid, text) from public, anon, authenticated;

-- ── 9. Nastavení předplatného ze změny (tarif, doplňky, roční) ──────────────
-- Cena se přepočítá podle ceníku jen u servisu, který platí přesně ceník
-- (stejné pravidlo jako jobi_predplatne_pozadat). Individuální cena zůstává.
create or replace function public._jobi_nova_cena(n public.platby_nastaveni, p_tarif text, p_pobocky integer, p_sms integer, p_doplnky text[])
returns numeric language sql stable set search_path = public as $$
  select case
    when n.service_id is null or n.tarif is null
      or n.cena_mesicne is not distinct from public.jobi_predplatne_cena(n.tarif, n.pobocky_navic, n.sms_balicky, n.doplnky, n.doplnky_zdarma)
    then public.jobi_predplatne_cena(p_tarif, p_pobocky, p_sms, public.jobi_doplnky_normalizuj(p_tarif, p_doplnky), coalesce(n.doplnky_zdarma, '{}'))
    else n.cena_mesicne end
$$;

create or replace function public._jobi_cena_obdobi(p_cena_mesicne numeric, p_mesicu integer)
returns numeric language sql stable set search_path = public as $$
  select case when p_mesicu = 12
    then round(p_cena_mesicne * 12 * (100 - coalesce((select sleva_rocni_pct from public.jobi_fakturace where id), 15)) / 100.0, 0)
    else p_cena_mesicne end
$$;

create or replace function public._jobi_zmena_uplatni(p_service_id uuid, p_zmena jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  n public.platby_nastaveni%rowtype;
  v_tarif text := p_zmena ->> 'tarif';
  v_pob integer := coalesce((p_zmena ->> 'pobocky')::int, 0);
  v_sms integer := coalesce((p_zmena ->> 'sms')::int, 0);
  v_dop text[] := coalesce(array(select jsonb_array_elements_text(p_zmena -> 'doplnky')), '{}');
begin
  select * into n from public.platby_nastaveni where service_id = p_service_id for update;
  update public.platby_nastaveni
     set cena_mesicne = public._jobi_nova_cena(n, v_tarif, v_pob, v_sms, v_dop),
         tarif = v_tarif, pobocky_navic = v_pob, sms_balicky = v_sms,
         doplnky = public.jobi_doplnky_normalizuj(v_tarif, v_dop),
         rocne = coalesce((p_zmena ->> 'rocne')::boolean, n.rocne),
         updated_at = now()
   where service_id = p_service_id;
  perform public._jobi_audit('zmena_uplatnena', p_service_id, null, null, p_zmena);
end $$;
revoke all on function public._jobi_zmena_uplatni(uuid, jsonb) from public, anon, authenticated;

-- ── 10. Návrh další faktury za předplatné ───────────────────────────────────
-- Vrací {ok: true, od, do, mesicu, startPoUhrade, vystavitDne, splatnost, castka, polozky, ...}
-- nebo {ok: false, duvod}. Nic nezapisuje.
create or replace function public._jobi_predplatne_navrh(p_service_id uuid, p_dnes date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  n public.platby_nastaveni%rowtype;
  f public.jobi_fakturace%rowtype;
  s record;
  l public.jobi_faktury%rowtype;
  v_tarif text; v_pob integer; v_sms integer; v_dop text[]; v_rocne boolean; v_cena numeric;
  v_od date; v_do date; v_spu boolean; v_vystavit date; v_mesicu integer; v_castka numeric;
  v_doplnky text[] := array[]::text[];
  v_nazev text; v_popis text;
  v_polozky jsonb;
  v_jedn jsonb;
begin
  select * into f from public.jobi_fakturace where id;
  select * into n from public.platby_nastaveni where service_id = p_service_id;
  select id, name, active, zkusebni_do into s from public.services where id = p_service_id;
  if s.id is null then return jsonb_build_object('ok', false, 'duvod', 'Servis neexistuje.'); end if;
  if n.service_id is null then return jsonb_build_object('ok', false, 'duvod', 'Bez předplatného.'); end if;
  if n.rezim in ('interni', 'testovaci') then return jsonb_build_object('ok', false, 'duvod', 'Režim ' || n.rezim || ' – bez faktur.'); end if;
  if not n.aktivni or not coalesce(s.active, true) then return jsonb_build_object('ok', false, 'duvod', 'Předplatné není aktivní.'); end if;

  v_tarif := n.tarif; v_pob := n.pobocky_navic; v_sms := n.sms_balicky; v_dop := n.doplnky; v_rocne := n.rocne; v_cena := n.cena_mesicne;
  if n.zmena_dalsi is not null then
    v_tarif := n.zmena_dalsi ->> 'tarif';
    v_pob := coalesce((n.zmena_dalsi ->> 'pobocky')::int, 0);
    v_sms := coalesce((n.zmena_dalsi ->> 'sms')::int, 0);
    v_dop := public.jobi_doplnky_normalizuj(v_tarif, coalesce(array(select jsonb_array_elements_text(n.zmena_dalsi -> 'doplnky')), '{}'));
    v_rocne := coalesce((n.zmena_dalsi ->> 'rocne')::boolean, n.rocne);
    v_cena := public._jobi_nova_cena(n, v_tarif, v_pob, v_sms, v_dop);
  end if;
  if coalesce(v_cena, 0) <= 0 then return jsonb_build_object('ok', false, 'duvod', 'Nulová cena.'); end if;

  select * into l from public.jobi_faktury x
   where x.service_id = p_service_id and x.druh = 'predplatne' and x.stav <> 'stornovana'
   order by x.obdobi_od desc nulls last, x.created_at desc
   limit 1;

  if l.id is not null then
    if not public.jobi_faktura_predplatne_uhrazeno(l) then
      return jsonb_build_object('ok', false, 'duvod', 'Čeká na úhradu faktury ' || l.cislo || '.', 'faktura', l.cislo);
    end if;
    v_od := case when l.start_po_uhrade then public.jobi_ts_den(l.pokryti_do) else l.obdobi_do end;
    if v_od is null then
      return jsonb_build_object('ok', false, 'duvod', 'Neznámý konec předplatného.');
    end if;
    if n.zruseno_k is not null and n.zruseno_k <= v_od then
      return jsonb_build_object('ok', false, 'duvod', 'Předplatné zrušeno k ' || public.jobi_datum_cz(n.zruseno_k) || '.');
    end if;
    if v_od >= p_dnes then
      v_spu := false;
      v_vystavit := v_od - f.predstih_dni;
    else
      -- Přerušené předplatné: obnoví se až úhradou.
      v_od := p_dnes; v_spu := true; v_vystavit := p_dnes;
    end if;
  else
    if n.objednano_at is null then
      return jsonb_build_object('ok', false, 'duvod', 'Servis předplatné závazně neobjednal.');
    end if;
    if n.zruseno_k is not null then
      return jsonb_build_object('ok', false, 'duvod', 'Předplatné zrušeno.');
    end if;
    v_od := greatest(p_dnes, coalesce(public.jobi_ts_den(s.zkusebni_do), p_dnes));
    v_spu := true;
    v_vystavit := v_od - f.predstih_dni;
  end if;

  v_mesicu := case when v_rocne then 12 else 1 end;
  v_do := (v_od + make_interval(months => v_mesicu))::date;
  v_castka := public._jobi_cena_obdobi(v_cena, v_mesicu);
  if v_rocne and f.sleva_rocni_pct > 0 then
    v_doplnky := v_doplnky || ('roční platba, sleva ' || f.sleva_rocni_pct || ' %');
  end if;
  if v_pob > 0 then
    v_doplnky := v_doplnky || (case when v_pob = 1 then '1 pobočka navíc' when v_pob < 5 then v_pob || ' pobočky navíc' else v_pob || ' poboček navíc' end);
  end if;
  if v_sms > 0 then
    v_doplnky := v_doplnky || ((v_sms * 100) || ' SMS navíc');
  end if;
  if v_tarif is not null and coalesce(array_length(v_dop, 1), 0) > 0 then
    v_doplnky := v_doplnky || (
      select array_agg(public.jobi_doplnek_nazev(d) || case when d = any (n.doplnky_zdarma) then ' zdarma' else '' end order by d)
        from unnest(public.jobi_doplnky_normalizuj(v_tarif, v_dop)) d);
  end if;
  v_nazev := 'Předplatné Jobi' || coalesce(' ' || public.jobi_tarif_nazev(v_tarif), '')
          || case when v_mesicu = 12 then ' – 12 měsíců' else ' – 1 měsíc' end;
  v_popis := case when v_spu
      then 'Od zaplacení, nejdříve od ' || public.jobi_datum_cz(v_od) || ', na ' || case when v_mesicu = 12 then '12 měsíců' else '1 měsíc' end
      else public.jobi_datum_cz(v_od) || ' – ' || public.jobi_datum_cz(v_do - 1) end
    || case when array_length(v_doplnky, 1) > 0 then ' (' || array_to_string(v_doplnky, ', ') || ')' else '' end;
  v_polozky := jsonb_build_array(jsonb_build_object('druh', 'predplatne', 'nazev', v_nazev, 'popis', v_popis, 'mnozstvi', 1, 'cena', v_castka));

  select coalesce(jsonb_agg(jsonb_build_object('druh', 'jednorazova', 'nazev', j.nazev, 'popis', j.popis, 'mnozstvi', j.mnozstvi,
           'jednotka', j.jednotka, 'cena', j.cena_jednotkova, 'dph_rezim', j.dph_rezim, 'jednorazova_id', j.id) order by j.created_at), '[]'::jsonb)
    into v_jedn
    from public.jobi_jednorazove j where j.service_id = p_service_id and j.stav = 'ceka';

  return jsonb_build_object(
    'ok', true, 'serviceId', p_service_id, 'nazev', s.name, 'rezim', n.rezim, 'automat', n.automat,
    'od', v_od, 'do', v_do, 'mesicu', v_mesicu, 'startPoUhrade', v_spu,
    'vystavitDne', v_vystavit, 'tarif', v_tarif, 'cenaMesicne', v_cena,
    'castkaPredplatne', v_castka,
    'castka', v_castka + coalesce((select sum(round((x ->> 'mnozstvi')::numeric * (x ->> 'cena')::numeric, 2)) from jsonb_array_elements(v_jedn) x), 0),
    'polozky', v_polozky || v_jedn,
    'naroky', public.jobi_tarif_naroky(v_tarif, v_pob, v_sms, v_dop),
    'zmenaDalsi', n.zmena_dalsi);
end;
$$;
revoke all on function public._jobi_predplatne_navrh(uuid, date) from public, anon, authenticated;

-- Vystavení další faktury za předplatné podle návrhu.
-- p_automat: jen když už nastal den vystavení (14 dní předem); ručně kdykoli.
create or replace function public._jobi_predplatne_vystav(p_service_id uuid, p_dnes date, p_automat boolean)
returns public.jobi_faktury
language plpgsql
security definer
set search_path = public
as $$
declare
  v jsonb;
  n public.platby_nastaveni%rowtype;
  f public.jobi_fakturace%rowtype;
  r public.jobi_faktury;
begin
  perform pg_advisory_xact_lock(hashtext('jobi_faktury'));
  v := public._jobi_predplatne_navrh(p_service_id, p_dnes);
  if not (v ->> 'ok')::boolean then
    if p_automat then return null; end if;
    raise exception '%', v ->> 'duvod';
  end if;
  if p_automat and (v ->> 'vystavitDne')::date > p_dnes then
    return null;
  end if;
  select * into f from public.jobi_fakturace where id;
  select * into n from public.platby_nastaveni where service_id = p_service_id;
  if n.zmena_dalsi is not null then
    perform public._jobi_zmena_uplatni(p_service_id, n.zmena_dalsi);
    update public.platby_nastaveni set zmena_dalsi = null where service_id = p_service_id;
  end if;

  r := public._jobi_faktura_vloz(
    p_service_id, 'predplatne', v -> 'polozky', p_dnes, p_dnes + f.splatnost_dni,
    (v ->> 'od')::date, (v ->> 'do')::date, (v ->> 'mesicu')::int, (v ->> 'startPoUhrade')::boolean,
    v ->> 'tarif', case when jsonb_typeof(v -> 'naroky') = 'object' then v -> 'naroky' end, null, p_automat, null,
    case when not (v ->> 'startPoUhrade')::boolean then public.jobi_den_ts((v ->> 'od')::date) end,
    case when not (v ->> 'startPoUhrade')::boolean then public.jobi_den_ts((v ->> 'do')::date) end,
    null);

  update public.jobi_jednorazove j set stav = 'vyfakturovano', faktura_id = r.id
   where j.id in (select (x ->> 'jednorazova_id')::uuid from jsonb_array_elements(v -> 'polozky') x where x ->> 'jednorazova_id' is not null);
  update public.platby_nastaveni set zadost_at = null where service_id = p_service_id and zadost_at is not null;
  -- Kredit (přeplatek, dobropis) se odečte automaticky, ještě před odesláním –
  -- doklad pak ukáže jen zbývající částku.
  if public.jobi_kredit_zustatek(p_service_id) > 0 then
    perform public._jobi_kredit_zapocti(r.id, null);
    select * into r from public.jobi_faktury where id = r.id;
  end if;
  if (select automat from public.jobi_fakturace where id) = 'ostry' then
    perform public._jobi_email_do_fronty(r.id, 'faktura');
  end if;
  perform public._jobi_naroky_prepocitej(p_service_id);
  return r;
end;
$$;
revoke all on function public._jobi_predplatne_vystav(uuid, date, boolean) from public, anon, authenticated;

-- Ruční vystavení další faktury majitelem (i před dnem automatu).
create or replace function public.jobi_predplatne_vystav(p_service_id uuid)
returns public.jobi_faktury
language plpgsql security definer set search_path = public as $$
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  return public._jobi_predplatne_vystav(p_service_id, public.jobi_dnes(), false);
end $$;
revoke all on function public.jobi_predplatne_vystav(uuid) from public, anon;
grant execute on function public.jobi_predplatne_vystav(uuid) to authenticated;

-- Původní ruční vystavení za kalendářní měsíc (Owner, testy) – přes stejné jádro.
create or replace function public.jobi_faktura_vystav(p_service_id uuid, p_obdobi text)
returns public.jobi_faktury
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dnes date := public.jobi_dnes();
  n public.platby_nastaveni%rowtype;
  f public.jobi_fakturace%rowtype;
  v_mesicu integer;
  v_od date; v_do date;
  v_kolize public.jobi_faktury;
  v_castka numeric;
  v_doplnky text[] := array[]::text[];
  v_popis text;
  v_konec timestamptz;
  v_naroky jsonb;
  r public.jobi_faktury;
begin
  if auth.role() is distinct from 'service_role' and not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_obdobi is null or p_obdobi !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Neplatné období (čekám RRRR-MM).';
  end if;
  perform pg_advisory_xact_lock(hashtext('jobi_faktury'));
  select * into n from public.platby_nastaveni where service_id = p_service_id;
  if n.service_id is null or not n.aktivni then
    raise exception 'Servis nemá zapnuté předplatné.';
  end if;
  if coalesce(n.cena_mesicne, 0) <= 0 then
    raise exception 'Servis má nulovou měsíční cenu.';
  end if;
  select * into f from public.jobi_fakturace where id;
  v_mesicu := case when n.rocne then 12 else 1 end;
  v_od := to_date(p_obdobi || '-01', 'YYYY-MM-DD');
  v_do := (v_od + make_interval(months => v_mesicu))::date;
  select * into v_kolize from public.jobi_faktury x
   where x.service_id = p_service_id and x.druh = 'predplatne' and x.stav <> 'stornovana'
     and x.obdobi_od < v_do and v_od < x.obdobi_do
   order by x.obdobi_od limit 1;
  if v_kolize.id is not null then
    raise exception 'Za % už je faktura % (%).', public.jobi_mesic_nazev(to_char(greatest(v_kolize.obdobi_od, v_od), 'YYYY-MM')), v_kolize.cislo,
      case when v_kolize.mesicu = 12 then 'roční, ' || public.jobi_mesic_nazev(v_kolize.obdobi) || ' až ' || public.jobi_mesic_nazev(public.jobi_obdobi_plus(v_kolize.obdobi, 11)) else public.jobi_mesic_nazev(v_kolize.obdobi) end;
  end if;

  v_castka := public._jobi_cena_obdobi(n.cena_mesicne, v_mesicu);
  if v_mesicu = 12 then
    v_doplnky := v_doplnky || (case when f.sleva_rocni_pct > 0 then 'roční platba, sleva ' || f.sleva_rocni_pct || ' %' else 'roční platba' end);
  end if;
  if n.pobocky_navic > 0 then
    v_doplnky := v_doplnky || (case when n.pobocky_navic = 1 then '1 pobočka navíc' when n.pobocky_navic < 5 then n.pobocky_navic || ' pobočky navíc' else n.pobocky_navic || ' poboček navíc' end);
  end if;
  if n.sms_balicky > 0 then
    v_doplnky := v_doplnky || ((n.sms_balicky * 100) || ' SMS navíc');
  end if;
  if n.tarif is not null and coalesce(array_length(n.doplnky, 1), 0) > 0 then
    v_doplnky := v_doplnky || (
      select array_agg(public.jobi_doplnek_nazev(d) || case when d = any (n.doplnky_zdarma) then ' zdarma' else '' end order by d)
        from unnest(public.jobi_doplnky_normalizuj(n.tarif, n.doplnky)) d);
  end if;
  v_popis := 'Předplatné Jobi – '
    || coalesce(public.jobi_tarif_nazev(n.tarif) || ' – ', '')
    || public.jobi_mesic_nazev(p_obdobi)
    || case when v_mesicu = 12 then ' až ' || public.jobi_mesic_nazev(public.jobi_obdobi_plus(p_obdobi, 11)) else '' end
    || case when array_length(v_doplnky, 1) > 0 then ' (' || array_to_string(v_doplnky, ', ') || ')' else '' end;
  -- Kalendářní faktura: pokrytí do konce posledního měsíce + splatnost (jako dosud).
  v_konec := ((v_do)::date + f.splatnost_dni)::timestamp at time zone 'Europe/Prague';
  v_naroky := case when n.tarif is not null then public.jobi_tarif_naroky(n.tarif, n.pobocky_navic, n.sms_balicky, n.doplnky) end;

  r := public._jobi_faktura_vloz(
    p_service_id, 'predplatne',
    jsonb_build_array(jsonb_build_object('druh', 'predplatne', 'nazev', left(v_popis, 200), 'mnozstvi', 1, 'cena', v_castka)),
    v_dnes, v_dnes + f.splatnost_dni, v_od, v_do, v_mesicu, false, n.tarif, v_naroky, null, false, null,
    case when v_naroky is not null then public.jobi_den_ts(v_od) end,
    case when v_naroky is not null then v_konec end,
    v_popis);
  if v_naroky is not null then
    perform public._jobi_naroky_prepocitej(p_service_id);
  end if;
  update public.platby_nastaveni set zadost_at = null where service_id = p_service_id and zadost_at is not null;
  return r;
end;
$$;
revoke all on function public.jobi_faktura_vystav(uuid, text) from public, anon;
grant execute on function public.jobi_faktura_vystav(uuid, text) to authenticated, service_role;

-- ── 11. Přijetí platby, přiřazení, zrušení, kredit ──────────────────────────
-- Po změně úhrad faktury: stav, pokrytí „start po úhradě“, doplatek, nároky.
create or replace function public._jobi_faktura_po_uhrade(p_faktura_id uuid, p_prijato date)
returns public.jobi_faktury
language plpgsql security definer set search_path = public as $$
declare
  r public.jobi_faktury;
  v_uhr numeric;
  v_od timestamptz;
  v_bylo boolean;
  v_x public.jobi_faktury;
begin
  select * into r from public.jobi_faktury where id = p_faktura_id for update;
  select coalesce(sum(a.castka), 0) into v_uhr from public.jobi_platby_alokace a where a.faktura_id = r.id and a.zruseno_at is null;
  v_bylo := public.jobi_faktura_predplatne_uhrazeno(r);

  update public.jobi_faktury
     set uhrazeno = v_uhr,
         stav = case when stav = 'stornovana' then stav
                     when v_uhr >= castka then 'zaplacena'
                     when odeslano_at is not null then 'odeslana' else 'vystavena' end,
         zaplaceno = case when v_uhr >= castka then coalesce(zaplaceno, p_prijato) else null end
   where id = r.id returning * into r;

  if r.start_po_uhrade and r.druh in ('predplatne', 'doplatek') then
    if public.jobi_faktura_predplatne_uhrazeno(r) and r.pokryti_od is null then
      if r.druh = 'predplatne' then
        v_od := greatest(public.jobi_den_ts(r.obdobi_od), public.jobi_den_ts(p_prijato));
        update public.jobi_faktury
           set pokryti_od = v_od,
               pokryti_do = (v_od at time zone 'Europe/Prague' + make_interval(months => r.mesicu)) at time zone 'Europe/Prague'
         where id = r.id returning * into r;
      else
        -- Doplatek: nový tarif od úhrady do konce zaplaceného období; změna nastavení.
        update public.jobi_faktury
           set pokryti_od = least(public.jobi_den_ts(p_prijato), now()),
               pokryti_do = (r.zmena ->> 'pokrytiDo')::timestamptz
         where id = r.id returning * into r;
        perform public._jobi_zmena_uplatni(r.service_id, r.zmena);
        -- Už zaplacené budoucí období dostane nové nároky; nezaplacené se stornuje a vystaví znovu.
        for v_x in
          select * from public.jobi_faktury x
           where x.service_id = r.service_id and x.druh = 'predplatne' and x.stav <> 'stornovana'
             and x.pokryti_od is not null and x.pokryti_od > now()
        loop
          if public.jobi_faktura_predplatne_uhrazeno(v_x) then
            update public.jobi_faktury set naroky = r.naroky where id = v_x.id;
          elsif v_x.uhrazeno = 0 then
            update public.jobi_faktury set stav = 'stornovana' where id = v_x.id;
            update public.jobi_jednorazove set stav = 'ceka', faktura_id = null where faktura_id = v_x.id and stav = 'vyfakturovano';
            perform public._jobi_audit('storno', v_x.service_id, v_x.id, null, jsonb_build_object('cislo', v_x.cislo, 'duvod', 'Upgrade – vystaví se znovu s novým tarifem'));
          end if;
        end loop;
      end if;
    elsif not public.jobi_faktura_predplatne_uhrazeno(r) and r.pokryti_od is not null and v_bylo then
      -- Zrušená úhrada: pokrytí se vrací.
      update public.jobi_faktury set pokryti_od = null, pokryti_do = null where id = r.id returning * into r;
    end if;
  end if;

  -- Starý přehled Platby servisů (servis × měsíc) dál ví o zaplaceném předplatném.
  if r.service_id is not null and r.druh = 'predplatne' then
    if public.jobi_faktura_predplatne_uhrazeno(r) then
      insert into public.platby (service_id, obdobi, castka, zaplaceno_at, poznamka, created_by)
      values (r.service_id, r.obdobi, r.castka_predplatne, public.jobi_den_ts(p_prijato), 'Faktura ' || r.cislo, auth.uid())
      on conflict (service_id, obdobi) do update
        set castka = excluded.castka, zaplaceno_at = excluded.zaplaceno_at, poznamka = excluded.poznamka;
    else
      delete from public.platby where service_id = r.service_id and obdobi = r.obdobi and poznamka = 'Faktura ' || r.cislo;
    end if;
  end if;
  if r.service_id is not null then
    perform public._jobi_naroky_prepocitej(r.service_id);
  end if;
  return r;
end $$;
revoke all on function public._jobi_faktura_po_uhrade(uuid, date) from public, anon, authenticated;

-- Započtení (části) platby na fakturu; zbytek jako kredit servisu.
create or replace function public._jobi_platba_zapocti(p_platba_id uuid, p_faktura_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p public.jobi_platby_prijate%rowtype;
  r public.jobi_faktury%rowtype;
  v_volne numeric;
  v_zbyva numeric;
  v_a numeric;
begin
  select * into p from public.jobi_platby_prijate where id = p_platba_id for update;
  select * into r from public.jobi_faktury where id = p_faktura_id for update;
  if r.id is null then raise exception 'Faktura neexistuje.'; end if;
  if r.service_id is null then raise exception 'Faktura nemá servis.'; end if;
  if r.druh = 'opravna' then raise exception 'Na opravný doklad se platba nepřiřazuje.'; end if;
  v_volne := p.castka
    - coalesce((select sum(a.castka) from public.jobi_platby_alokace a where a.platba_id = p.id and a.zruseno_at is null), 0)
    - coalesce((select sum(k.castka) from public.jobi_kredity k where k.platba_id = p.id and k.druh = 'preplatek'), 0);
  v_zbyva := case when r.stav = 'stornovana' then 0 else greatest(r.castka - r.uhrazeno, 0) end;
  v_a := least(v_volne, v_zbyva);
  if v_a > 0 then
    insert into public.jobi_platby_alokace (platba_id, faktura_id, castka) values (p.id, r.id, v_a);
  end if;
  if v_volne - v_a > 0 then
    insert into public.jobi_kredity (service_id, castka, druh, platba_id, faktura_id, poznamka, created_by)
    values (r.service_id, v_volne - v_a, 'preplatek', p.id, r.id,
            case when r.stav = 'stornovana' then 'Platba na stornovanou fakturu ' || r.cislo else 'Přeplatek faktury ' || r.cislo end, auth.uid());
  end if;
  update public.jobi_platby_prijate set stav = 'sparovana', service_id = r.service_id where id = p.id;
  r := public._jobi_faktura_po_uhrade(r.id, p.prijato);
  return jsonb_build_object('faktura', r.cislo, 'zapocteno', v_a, 'kredit', greatest(v_volne - v_a, 0), 'zbyva', greatest(r.castka - r.uhrazeno, 0), 'stavFaktury', r.stav);
end $$;
revoke all on function public._jobi_platba_zapocti(uuid, uuid) from public, anon, authenticated;

-- Přijetí platby. Idempotentní: stejný klíč (nebo bankovní id) = stejný výsledek.
-- Bez faktury a bez VS, který by sedl, skončí ve frontě nespárovaných.
create or replace function public.jobi_platba_prijmi(
  p_castka numeric, p_prijato date, p_vs text default null, p_faktura_id uuid default null,
  p_zdroj text default 'rucne', p_klic text default null, p_protiucet text default null,
  p_zprava text default null, p_bankovni_id text default null, p_poznamka text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p public.jobi_platby_prijate%rowtype;
  r public.jobi_faktury%rowtype;
  v_vysl jsonb;
begin
  -- Přihlášený jen majitel aplikace; server (service_role, plánovač) smí.
  if auth.role() = 'authenticated' and not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_castka is null or p_castka <= 0 then raise exception 'Částka musí být kladná.'; end if;
  if p_prijato is null or p_prijato > public.jobi_dnes() + 1 then raise exception 'Neplatné datum platby.'; end if;
  if p_zdroj not in ('rucne', 'banka', 'import') then raise exception 'Neznámý zdroj platby.'; end if;

  perform pg_advisory_xact_lock(hashtext('jobi_platby'));
  select * into p from public.jobi_platby_prijate x
   where (p_klic is not null and x.klic = p_klic)
      or (p_bankovni_id is not null and x.zdroj = p_zdroj and x.bankovni_id = p_bankovni_id)
   limit 1;
  if p.id is not null then
    return jsonb_build_object('platbaId', p.id, 'opakovani', true, 'stav', p.stav);
  end if;

  if p_faktura_id is not null then
    select * into r from public.jobi_faktury where id = p_faktura_id;
  elsif nullif(btrim(p_vs), '') is not null then
    select * into r from public.jobi_faktury where vs = btrim(p_vs) and druh <> 'opravna'
     order by (stav = 'stornovana'), vystaveno desc limit 1;
  end if;

  insert into public.jobi_platby_prijate (prijato, castka, vs, zdroj, protiucet, zprava, bankovni_id, klic, service_id, stav, poznamka, created_by)
  values (p_prijato, round(p_castka, 2), nullif(btrim(p_vs), ''), p_zdroj, p_protiucet, p_zprava, p_bankovni_id, p_klic,
          r.service_id, 'nesparovana', p_poznamka, auth.uid())
  returning * into p;

  if r.id is null then
    perform public._jobi_audit('platba_nesparovana', null, null, p.id, jsonb_build_object('castka', p.castka, 'vs', p.vs, 'zdroj', p.zdroj));
    return jsonb_build_object('platbaId', p.id, 'stav', 'nesparovana');
  end if;
  v_vysl := public._jobi_platba_zapocti(p.id, r.id);
  perform public._jobi_audit('platba_prijata', r.service_id, r.id, p.id,
    jsonb_build_object('castka', p.castka, 'prijato', p.prijato, 'vs', p.vs, 'zdroj', p.zdroj) || v_vysl);
  return jsonb_build_object('platbaId', p.id, 'stav', 'sparovana') || v_vysl;
end $$;
revoke all on function public.jobi_platba_prijmi(numeric, date, text, uuid, text, text, text, text, text, text) from public, anon;
grant execute on function public.jobi_platba_prijmi(numeric, date, text, uuid, text, text, text, text, text, text) to authenticated, service_role;

-- Nespárovaná platba → faktura, nebo celá jako kredit servisu.
create or replace function public.jobi_platba_prirad(p_platba_id uuid, p_faktura_id uuid default null, p_service_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p public.jobi_platby_prijate%rowtype;
  v jsonb;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('jobi_platby'));
  select * into p from public.jobi_platby_prijate where id = p_platba_id for update;
  if p.id is null then raise exception 'Platba neexistuje.'; end if;
  if p.stav <> 'nesparovana' then raise exception 'Platba už je zpracovaná (%).', p.stav; end if;
  if p_faktura_id is not null then
    v := public._jobi_platba_zapocti(p.id, p_faktura_id);
  elsif p_service_id is not null then
    insert into public.jobi_kredity (service_id, castka, druh, platba_id, poznamka, created_by)
    values (p_service_id, p.castka, 'preplatek', p.id, 'Nespárovaná platba převedena na kredit', auth.uid());
    update public.jobi_platby_prijate set stav = 'sparovana', service_id = p_service_id where id = p.id;
    v := jsonb_build_object('kredit', p.castka);
  else
    raise exception 'Vyberte fakturu nebo servis.';
  end if;
  perform public._jobi_audit('platba_prirazena', coalesce(p_service_id, (select service_id from public.jobi_faktury where id = p_faktura_id)), p_faktura_id, p.id, v);
  return v;
end $$;
revoke all on function public.jobi_platba_prirad(uuid, uuid, uuid) from public, anon;
grant execute on function public.jobi_platba_prirad(uuid, uuid, uuid) to authenticated;

-- Zrušení omylem zapsané platby (audit zůstane, nic se nemaže).
create or replace function public.jobi_platba_zrus(p_platba_id uuid, p_duvod text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p public.jobi_platby_prijate%rowtype;
  v_f uuid;
  v_kredit numeric;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if coalesce(btrim(p_duvod), '') = '' then raise exception 'Uveďte důvod zrušení platby.'; end if;
  perform pg_advisory_xact_lock(hashtext('jobi_platby'));
  select * into p from public.jobi_platby_prijate where id = p_platba_id for update;
  if p.id is null then raise exception 'Platba neexistuje.'; end if;
  if p.stav = 'zrusena' then return jsonb_build_object('platbaId', p.id, 'opakovani', true); end if;
  if p.zdroj = 'kredit' then raise exception 'Použití kreditu se ruší přes kredit, ne jako platba.'; end if;
  -- Kredit z této platby: zrušit jen tu část, která ještě nebyla použita ani vrácena.
  select coalesce(sum(castka), 0) into v_kredit from public.jobi_kredity where platba_id = p.id;
  if v_kredit > 0 then
    if (select coalesce(sum(castka), 0) from public.jobi_kredity where service_id = p.service_id) < v_kredit then
      raise exception 'Kredit z této platby už byl použit nebo vrácen – nejdřív to vyřešte.';
    end if;
    insert into public.jobi_kredity (service_id, castka, druh, platba_id, poznamka, created_by)
    values (p.service_id, -v_kredit, 'zruseni', p.id, 'Zrušení platby: ' || p_duvod, auth.uid());
  end if;
  update public.jobi_platby_prijate set stav = 'zrusena', poznamka = coalesce(poznamka || ' · ', '') || 'Zrušeno: ' || p_duvod where id = p.id;
  for v_f in
    update public.jobi_platby_alokace set zruseno_at = now() where platba_id = p.id and zruseno_at is null returning faktura_id
  loop
    perform public._jobi_faktura_po_uhrade(v_f, p.prijato);
  end loop;
  perform public._jobi_audit('platba_zrusena', p.service_id, null, p.id, jsonb_build_object('duvod', p_duvod, 'castka', p.castka));
  return jsonb_build_object('platbaId', p.id, 'stav', 'zrusena');
end $$;
revoke all on function public.jobi_platba_zrus(uuid, text) from public, anon;
grant execute on function public.jobi_platba_zrus(uuid, text) to authenticated;

create or replace function public.jobi_kredit_zustatek(p_service_id uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(castka), 0) from public.jobi_kredity where service_id = p_service_id
$$;
revoke all on function public.jobi_kredit_zustatek(uuid) from public, anon, authenticated;

-- Započtení kreditu na fakturu (jako platba se zdrojem kredit). Interní:
-- volá ji ruční použití kreditu i vystavení faktury předplatného (kredit se
-- odečte automaticky). Vrací null, když není co započítat.
create or replace function public._jobi_kredit_zapocti(p_faktura_id uuid, p_castka numeric default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r public.jobi_faktury%rowtype;
  v_k numeric;
  v_c numeric;
  p public.jobi_platby_prijate%rowtype;
begin
  perform pg_advisory_xact_lock(hashtext('jobi_platby'));
  select * into r from public.jobi_faktury where id = p_faktura_id for update;
  if r.id is null or r.service_id is null then raise exception 'Faktura neexistuje.'; end if;
  if r.stav = 'stornovana' or r.druh = 'opravna' then raise exception 'Na tuto fakturu kredit použít nejde.'; end if;
  v_k := public.jobi_kredit_zustatek(r.service_id);
  v_c := least(coalesce(p_castka, v_k), v_k, r.castka - r.uhrazeno);
  if v_c <= 0 then return null; end if;
  insert into public.jobi_platby_prijate (prijato, castka, zdroj, service_id, stav, poznamka, created_by)
  values (public.jobi_dnes(), v_c, 'kredit', r.service_id, 'sparovana', 'Kredit na fakturu ' || r.cislo, auth.uid())
  returning * into p;
  insert into public.jobi_platby_alokace (platba_id, faktura_id, castka) values (p.id, r.id, v_c);
  insert into public.jobi_kredity (service_id, castka, druh, platba_id, faktura_id, poznamka, created_by)
  values (r.service_id, -v_c, 'pouziti', p.id, r.id, 'Použito na fakturu ' || r.cislo, auth.uid());
  r := public._jobi_faktura_po_uhrade(r.id, p.prijato);
  perform public._jobi_audit('kredit_pouzit', r.service_id, r.id, p.id, jsonb_build_object('castka', v_c));
  return jsonb_build_object('zapocteno', v_c, 'stav', r.stav, 'zbyva', r.castka - r.uhrazeno);
end $$;
revoke all on function public._jobi_kredit_zapocti(uuid, numeric) from public, anon, authenticated;

-- Ruční použití kreditu majitelem.
create or replace function public.jobi_kredit_pouzij(p_faktura_id uuid, p_castka numeric default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  v := public._jobi_kredit_zapocti(p_faktura_id, p_castka);
  if v is null then
    raise exception 'Není co započítat (kredit %, zbývá %).',
      public.jobi_kredit_zustatek((select service_id from public.jobi_faktury where id = p_faktura_id)),
      (select castka - uhrazeno from public.jobi_faktury where id = p_faktura_id);
  end if;
  return v;
end $$;
revoke all on function public.jobi_kredit_pouzij(uuid, numeric) from public, anon;
grant execute on function public.jobi_kredit_pouzij(uuid, numeric) to authenticated;

-- Ruční vrácení kreditu (peníze odešle majitel sám z banky).
create or replace function public.jobi_kredit_vrat(p_service_id uuid, p_castka numeric, p_poznamka text)
returns numeric
language plpgsql security definer set search_path = public as $$
declare v_k numeric;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('jobi_platby'));
  v_k := public.jobi_kredit_zustatek(p_service_id);
  if p_castka is null or p_castka <= 0 or p_castka > v_k then
    raise exception 'Vrátit lze nejvýš zůstatek kreditu (% Kč).', v_k;
  end if;
  insert into public.jobi_kredity (service_id, castka, druh, poznamka, created_by)
  values (p_service_id, -p_castka, 'vraceni', coalesce(nullif(btrim(p_poznamka), ''), 'Vráceno na účet'), auth.uid());
  perform public._jobi_audit('kredit_vracen', p_service_id, null, null, jsonb_build_object('castka', p_castka, 'poznamka', p_poznamka));
  return v_k - p_castka;
end $$;
revoke all on function public.jobi_kredit_vrat(uuid, numeric, text) from public, anon;
grant execute on function public.jobi_kredit_vrat(uuid, numeric, text) to authenticated;

-- Stav faktury z Owner panelu: zaplaceno (jedno kliknutí), zpět, storno.
create or replace function public.jobi_faktura_nastav_stav(p_id uuid, p_stav text, p_datum date default null)
returns public.jobi_faktury
language plpgsql security definer set search_path = public as $$
declare
  r public.jobi_faktury;
  v_p uuid;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  select * into r from public.jobi_faktury where id = p_id;
  if r.id is null then raise exception 'Faktura neexistuje.'; end if;
  if r.stav = 'stornovana' then raise exception 'Stornovaná faktura se nemění.'; end if;

  if p_stav = 'zaplacena' then
    if r.uhrazeno >= r.castka then return r; end if;
    -- Klíč podle stavu úhrady: dvojklik ani opakovaný požadavek nezapíše platbu dvakrát.
    perform public.jobi_platba_prijmi(r.castka - r.uhrazeno, coalesce(p_datum, public.jobi_dnes()), r.vs, r.id, 'rucne',
      'faktura:' || r.id || ':' || r.uhrazeno);
  elsif p_stav = 'nezaplacena' then
    for v_p in
      select distinct a.platba_id from public.jobi_platby_alokace a
        join public.jobi_platby_prijate p on p.id = a.platba_id
       where a.faktura_id = r.id and a.zruseno_at is null and p.zdroj <> 'kredit'
    loop
      perform public.jobi_platba_zrus(v_p, 'Vráceno na nezaplaceno u faktury ' || r.cislo);
    end loop;
  elsif p_stav = 'stornovana' then
    if r.uhrazeno > 0 then
      raise exception 'Uhrazenou fakturu nejde stornovat – vystavte opravný doklad (dobropis), nebo nejdřív zrušte platbu.';
    end if;
    update public.jobi_faktury set stav = 'stornovana' where id = p_id;
    update public.jobi_jednorazove set stav = 'ceka', faktura_id = null where faktura_id = p_id and stav = 'vyfakturovano';
    update public.jobi_faktury_emaily set stav = 'preskoceno' where faktura_id = p_id and stav in ('ceka', 'chyba');
    perform public._jobi_audit('storno', r.service_id, r.id, null, jsonb_build_object('cislo', r.cislo));
    if r.service_id is not null then perform public._jobi_naroky_prepocitej(r.service_id); end if;
  else
    raise exception 'Neznámý stav %.', p_stav;
  end if;
  select * into r from public.jobi_faktury where id = p_id;
  return r;
end $$;
revoke all on function public.jobi_faktura_nastav_stav(uuid, text, date) from public, anon;
grant execute on function public.jobi_faktura_nastav_stav(uuid, text, date) to authenticated;

-- Opravný doklad (dobropis) k uhrazené faktuře: záporná částka, vznikne kredit.
create or replace function public.jobi_faktura_dobropis(p_faktura_id uuid, p_castka numeric, p_duvod text)
returns public.jobi_faktury
language plpgsql security definer set search_path = public as $$
declare
  r public.jobi_faktury;
  d public.jobi_faktury;
  v_jiz numeric;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if coalesce(btrim(p_duvod), '') = '' then raise exception 'Uveďte důvod opravy.'; end if;
  select * into r from public.jobi_faktury where id = p_faktura_id for update;
  if r.id is null or r.druh = 'opravna' then raise exception 'Faktura neexistuje.'; end if;
  select coalesce(-sum(castka), 0) into v_jiz from public.jobi_faktury where opravuje_id = r.id;
  if p_castka is null or p_castka <= 0 or p_castka > r.uhrazeno - v_jiz then
    raise exception 'Dobropis nejvýš do uhrazené částky (% Kč). Nezaplacenou fakturu stornujte.', r.uhrazeno - v_jiz;
  end if;
  d := public._jobi_faktura_vloz(r.service_id, 'opravna',
    jsonb_build_array(jsonb_build_object('druh', 'oprava', 'nazev', 'Oprava faktury ' || r.cislo, 'popis', btrim(p_duvod), 'mnozstvi', 1, 'cena', -round(p_castka, 2))),
    public.jobi_dnes(), public.jobi_dnes(), null, null, 1, false, null, null, null, false, r.id, null, null,
    'Opravný doklad k faktuře ' || r.cislo);
  insert into public.jobi_kredity (service_id, castka, druh, faktura_id, poznamka, created_by)
  values (r.service_id, round(p_castka, 2), 'dobropis', d.id, 'Dobropis ' || d.cislo || ' k faktuře ' || r.cislo, auth.uid());
  perform public._jobi_audit('dobropis', r.service_id, r.id, null, jsonb_build_object('dobropis', d.cislo, 'castka', p_castka, 'duvod', p_duvod));
  return d;
end $$;
revoke all on function public.jobi_faktura_dobropis(uuid, numeric, text) from public, anon;
grant execute on function public.jobi_faktura_dobropis(uuid, numeric, text) to authenticated;

-- ── 12. Jednorázové služby ──────────────────────────────────────────────────
-- p_polozky: [{nazev, popis?, mnozstvi, jednotka?, cena, dph_rezim?}]
-- p_zpusob: 'samostatne' (výchozí) | 'k_predplatnemu'. p_nanecisto = jen náhled.
create or replace function public.jobi_jednorazove_vystav(
  p_service_id uuid, p_polozky jsonb, p_zpusob text default 'samostatne',
  p_splatnost date default null, p_interni_poznamka text default null, p_nanecisto boolean default false)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_dnes date := public.jobi_dnes();
  v_spl date;
  v_pol jsonb := '[]'::jsonb;
  v_p jsonb;
  v_celkem numeric := 0;
  v_mn numeric; v_cena numeric;
  r public.jobi_faktury;
  v_ids uuid[] := '{}';
  v_id uuid;
  n public.platby_nastaveni%rowtype;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if not exists (select 1 from public.services where id = p_service_id) then raise exception 'Servis neexistuje.'; end if;
  if p_zpusob not in ('samostatne', 'k_predplatnemu') then raise exception 'Neznámý způsob fakturace.'; end if;
  if jsonb_typeof(p_polozky) is distinct from 'array' or jsonb_array_length(p_polozky) = 0 then
    raise exception 'Přidejte aspoň jednu položku.';
  end if;
  for v_p in select value from jsonb_array_elements(p_polozky) loop
    v_mn := coalesce(nullif(v_p ->> 'mnozstvi', '')::numeric, 1);
    v_cena := round(nullif(v_p ->> 'cena', '')::numeric, 2);
    if coalesce(btrim(v_p ->> 'nazev'), '') = '' then raise exception 'Každá položka musí mít název.'; end if;
    if v_mn is null or v_mn <= 0 or v_cena is null or v_cena <= 0 then raise exception 'Položka „%“ má neplatné množství nebo cenu.', v_p ->> 'nazev'; end if;
    if coalesce(nullif(v_p ->> 'dph_rezim', ''), 'neplatce') <> 'neplatce' then
      raise exception 'Dodavatel není plátce DPH – položky mají režim „neplátce DPH“.';
    end if;
    v_pol := v_pol || jsonb_build_object('druh', 'jednorazova', 'nazev', btrim(v_p ->> 'nazev'), 'popis', nullif(btrim(coalesce(v_p ->> 'popis', '')), ''),
      'mnozstvi', v_mn, 'jednotka', coalesce(nullif(btrim(v_p ->> 'jednotka'), ''), 'ks'), 'cena', v_cena, 'dph_rezim', 'neplatce');
    v_celkem := v_celkem + round(v_mn * v_cena, 2);
  end loop;

  if p_zpusob = 'samostatne' then
    v_spl := coalesce(p_splatnost, v_dnes + coalesce((select splatnost_dni from public.jobi_fakturace where id), 14));
    if v_spl < v_dnes then raise exception 'Splatnost nesmí být v minulosti.'; end if;
    if p_nanecisto then
      return jsonb_build_object('nahled', true, 'zpusob', p_zpusob, 'polozky', v_pol, 'castka', v_celkem, 'vystaveno', v_dnes, 'splatnost', v_spl);
    end if;
    r := public._jobi_faktura_vloz(p_service_id, 'jednorazova', v_pol, v_dnes, v_spl);
    if nullif(btrim(coalesce(p_interni_poznamka, '')), '') is not null then
      insert into public.jobi_faktury_interni (faktura_id, poznamka) values (r.id, btrim(p_interni_poznamka));
    end if;
    if (select automat from public.jobi_fakturace where id) = 'ostry' then
      perform public._jobi_email_do_fronty(r.id, 'faktura');
    end if;
    return jsonb_build_object('fakturaId', r.id, 'cislo', r.cislo, 'castka', r.castka, 'splatnost', r.splatnost);
  end if;

  -- K příští pravidelné faktuře: servis musí mít předplatné, které se bude fakturovat.
  select * into n from public.platby_nastaveni where service_id = p_service_id;
  if n.service_id is null or not n.aktivni or n.rezim in ('interni', 'testovaci') then
    raise exception 'Servis nemá fakturované předplatné – vystavte samostatnou fakturu.';
  end if;
  if p_nanecisto then
    return jsonb_build_object('nahled', true, 'zpusob', p_zpusob, 'polozky', v_pol, 'castka', v_celkem,
      'pristiFaktura', public._jobi_predplatne_navrh(p_service_id, v_dnes));
  end if;
  for v_p in select value from jsonb_array_elements(v_pol) loop
    insert into public.jobi_jednorazove (service_id, nazev, popis, mnozstvi, jednotka, cena_jednotkova, dph_rezim, interni_poznamka, created_by)
    values (p_service_id, v_p ->> 'nazev', v_p ->> 'popis', (v_p ->> 'mnozstvi')::numeric, v_p ->> 'jednotka', (v_p ->> 'cena')::numeric,
            'neplatce', nullif(btrim(coalesce(p_interni_poznamka, '')), ''), auth.uid())
    returning id into v_id;
    v_ids := v_ids || v_id;
  end loop;
  perform public._jobi_audit('jednorazove_k_predplatnemu', p_service_id, null, null, jsonb_build_object('polozky', v_pol, 'castka', v_celkem));
  return jsonb_build_object('cekajici', to_jsonb(v_ids), 'castka', v_celkem);
end $$;
revoke all on function public.jobi_jednorazove_vystav(uuid, jsonb, text, date, text, boolean) from public, anon;
grant execute on function public.jobi_jednorazove_vystav(uuid, jsonb, text, date, text, boolean) to authenticated;

create or replace function public.jobi_jednorazove_zrus(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  update public.jobi_jednorazove set stav = 'zruseno' where id = p_id and stav = 'ceka';
  if not found then raise exception 'Položka už není ve frontě (vyfakturovaná nebo zrušená).'; end if;
  perform public._jobi_audit('jednorazove_zruseno', (select service_id from public.jobi_jednorazove where id = p_id), null, null, jsonb_build_object('id', p_id));
end $$;
revoke all on function public.jobi_jednorazove_zrus(uuid) from public, anon;
grant execute on function public.jobi_jednorazove_zrus(uuid) to authenticated;

create or replace function public.jobi_faktura_interni_poznamka(p_faktura_id uuid, p_poznamka text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if nullif(btrim(coalesce(p_poznamka, '')), '') is null then
    delete from public.jobi_faktury_interni where faktura_id = p_faktura_id;
  else
    insert into public.jobi_faktury_interni (faktura_id, poznamka) values (p_faktura_id, btrim(p_poznamka))
    on conflict (faktura_id) do update set poznamka = excluded.poznamka, updated_at = now();
  end if;
end $$;
revoke all on function public.jobi_faktura_interni_poznamka(uuid, text) from public, anon;
grant execute on function public.jobi_faktura_interni_poznamka(uuid, text) to authenticated;

-- ── 13. Samoobsluha servisu: objednávka, změna, zrušení ─────────────────────
-- Konec zaplaceného pokrytí předplatného (null = žádné).
create or replace function public.jobi_predplatne_zaplaceno_do(p_service_id uuid)
returns timestamptz language sql stable security definer set search_path = public as $$
  select max(f.pokryti_do) from public.jobi_faktury f
   where f.service_id = p_service_id and f.druh in ('predplatne', 'doplatek') and f.stav <> 'stornovana'
     and f.pokryti_do is not null and public.jobi_faktura_predplatne_uhrazeno(f)
$$;
revoke all on function public.jobi_predplatne_zaplaceno_do(uuid) from public, anon, authenticated;

-- Poměrný doplatek: rozdíl ceny za zbytek zaplaceného období (celé Kč).
create or replace function public._jobi_doplatek(p_service_id uuid, p_stara_mesicne numeric, p_nova_mesicne numeric)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_f public.jobi_faktury;
  v_celkem numeric := 0;
  v_dni numeric; v_zbyva numeric;
  v_do timestamptz;
begin
  for v_f in
    select * from public.jobi_faktury f
     where f.service_id = p_service_id and f.druh = 'predplatne' and f.stav <> 'stornovana'
       and f.pokryti_do > now() and f.pokryti_od is not null and public.jobi_faktura_predplatne_uhrazeno(f)
  loop
    v_dni := extract(epoch from (v_f.pokryti_do - v_f.pokryti_od)) / 86400.0;
    v_zbyva := extract(epoch from (v_f.pokryti_do - greatest(v_f.pokryti_od, now()))) / 86400.0;
    if v_dni > 0 then
      -- Rozdíl ceníkových cen za období (předchozí doplatky jsou už v ceně staré).
      v_celkem := v_celkem + (public._jobi_cena_obdobi(p_nova_mesicne, v_f.mesicu) - public._jobi_cena_obdobi(p_stara_mesicne, v_f.mesicu)) * v_zbyva / v_dni;
    end if;
    v_do := greatest(v_do, v_f.pokryti_do);
  end loop;
  return jsonb_build_object('castka', greatest(round(v_celkem, 0), 0), 'pokrytiDo', v_do);
end $$;
revoke all on function public._jobi_doplatek(uuid, numeric, numeric) from public, anon, authenticated;

-- Storno nezaplacených a ještě nezačatých faktur za předplatné a doplatků.
create or replace function public._jobi_storno_nezacate(p_service_id uuid, p_duvod text)
returns integer language plpgsql security definer set search_path = public as $$
declare v_x public.jobi_faktury; v_n integer := 0;
begin
  for v_x in
    select * from public.jobi_faktury f where f.service_id = p_service_id and f.druh in ('predplatne', 'doplatek')
       and f.stav <> 'stornovana' and f.uhrazeno = 0 and (f.pokryti_od is null or f.pokryti_od > now())
  loop
    update public.jobi_faktury set stav = 'stornovana' where id = v_x.id;
    update public.jobi_jednorazove set stav = 'ceka', faktura_id = null where faktura_id = v_x.id and stav = 'vyfakturovano';
    update public.jobi_faktury_emaily set stav = 'preskoceno' where faktura_id = v_x.id and stav in ('ceka', 'chyba');
    perform public._jobi_audit('storno', p_service_id, v_x.id, null, jsonb_build_object('cislo', v_x.cislo, 'duvod', p_duvod));
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function public._jobi_storno_nezacate(uuid, text) from public, anon, authenticated;

-- Závazná objednávka nebo změna předplatného servisem (vlastník/admin).
-- Bez zaplaceného období: platí hned (nezaplacená faktura se stornuje a vystaví znovu).
-- Se zaplaceným obdobím: dražší = upgrade po zaplacení poměrného doplatku,
-- levnější / stejná cena = od dalšího období (zmena_dalsi), bez vratky.
-- p_nanecisto: jen vrátí, co se stane.
create or replace function public.jobi_predplatne_objednat(
  p_service_id uuid, p_tarif text, p_pobocky integer default 0, p_sms integer default 0,
  p_doplnky text[] default '{}', p_rocne boolean default false, p_email text default null, p_nanecisto boolean default false)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  n public.platby_nastaveni%rowtype;
  v_dop text[];
  v_d text;
  v_zmena jsonb;
  v_zapl timestamptz;
  v_stara numeric;
  v_nova numeric;
  v_dopl jsonb;
  v_x public.jobi_faktury;
  r public.jobi_faktury;
  v_dnes date := public.jobi_dnes();
  v_plan text;
  v_nar jsonb;
begin
  if auth.uid() is null or not exists (
    select 1 from public.service_memberships m
     where m.service_id = p_service_id and m.user_id = auth.uid() and m.role in ('owner', 'admin')
  ) then
    raise exception 'Předplatné objednává vlastník nebo admin servisu.' using errcode = '42501';
  end if;
  if p_tarif not in ('starter', 'business', 'enterprise') then raise exception 'Neznámý tarif.'; end if;
  if p_email is not null and trim(p_email) <> '' and trim(p_email) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Neplatný e-mail pro faktury.';
  end if;
  if p_tarif = 'starter' then p_pobocky := 0; end if;
  select * into n from public.platby_nastaveni where service_id = p_service_id;
  if coalesce(p_pobocky, 0) < 0 or coalesce(p_sms, 0) < 0
     or (coalesce(p_pobocky, 0) > 50 and not (coalesce(n.vyjimka_limitu, false) and p_pobocky <= n.pobocky_navic))
     or (coalesce(p_sms, 0) > 20 and not (coalesce(n.vyjimka_limitu, false) and p_sms <= n.sms_balicky)) then
    raise exception 'Neplatný počet poboček nebo SMS balíčků (nejvýš 50 dalších poboček a 20 balíčků SMS).';
  end if;
  foreach v_d in array coalesce(p_doplnky, '{}') loop
    if v_d not in ('web', 'ucetni', 'api') then raise exception 'Neznámý doplněk %.', v_d; end if;
    if not public.jobi_doplnek_dostupny(p_tarif, v_d) and not public.jobi_doplnek_v_cene(p_tarif, v_d) then
      raise exception '% nelze k tarifu % dokoupit.', initcap(public.jobi_doplnek_nazev(v_d)), public.jobi_tarif_nazev(p_tarif);
    end if;
  end loop;
  v_dop := public.jobi_doplnky_normalizuj(p_tarif, coalesce(p_doplnky, '{}'));
  v_zmena := jsonb_build_object('tarif', p_tarif, 'pobocky', coalesce(p_pobocky, 0), 'sms', coalesce(p_sms, 0),
                                'doplnky', to_jsonb(v_dop), 'rocne', coalesce(p_rocne, false));

  -- Individuální, interní a testovací servis, nebo automat ještě neběží naostro:
  -- jen žádost majiteli (jako dosud). Standardní servis má objednávku zapsanou
  -- a po zapnutí automatu ho fakturace najde.
  if (n.service_id is not null and n.rezim <> 'standard')
     or coalesce((select automat from public.jobi_fakturace where id), 'vypnuto') <> 'ostry' then
    if p_nanecisto then
      return jsonb_build_object('plan', 'zadost', 'popis', 'Objednávku potvrdí Jobi a pošle fakturu.');
    end if;
    perform public.jobi_predplatne_pozadat(p_service_id, p_tarif, p_email, p_pobocky, p_sms, p_rocne, v_dop);
    update public.platby_nastaveni
       set objednano_at = coalesce(objednano_at, now()), automat = (rezim = 'standard') or automat, zruseno_k = null
     where service_id = p_service_id;
    perform public._jobi_audit('objednavka', p_service_id, null, null, v_zmena || jsonb_build_object('plan', 'zadost'));
    return jsonb_build_object('plan', 'zadost');
  end if;

  perform pg_advisory_xact_lock(hashtext('jobi_faktury'));
  v_zapl := public.jobi_predplatne_zaplaceno_do(p_service_id);
  v_nova := public.jobi_predplatne_cena(p_tarif, p_pobocky, p_sms, v_dop, coalesce(n.doplnky_zdarma, '{}'));

  if v_zapl is null or v_zapl <= now() then
    v_plan := 'ihned';
  else
    v_stara := public.jobi_predplatne_cena(n.tarif, n.pobocky_navic, n.sms_balicky, n.doplnky, n.doplnky_zdarma);
    if exists (select 1 from public.jobi_faktury f where f.service_id = p_service_id and f.druh in ('predplatne', 'doplatek')
                 and f.stav <> 'stornovana' and not public.jobi_faktura_predplatne_uhrazeno(f) and f.splatnost < v_dnes) then
      raise exception 'Nejdřív prosím uhraďte fakturu po splatnosti.';
    end if;
    if exists (select 1 from public.jobi_faktury f where f.service_id = p_service_id and f.druh = 'doplatek'
                 and f.stav <> 'stornovana' and not public.jobi_faktura_predplatne_uhrazeno(f)) then
      raise exception 'Čeká na úhradu doplatek za předchozí změnu. Po jeho zaplacení můžete tarif měnit dál.';
    end if;
    v_dopl := public._jobi_doplatek(p_service_id, v_stara, v_nova);
    v_plan := case
      when (n.tarif, n.pobocky_navic, n.sms_balicky, n.doplnky, n.rocne) is not distinct from (p_tarif, coalesce(p_pobocky, 0), coalesce(p_sms, 0), v_dop, coalesce(p_rocne, false))
        then 'beze_zmeny'
      when v_nova > v_stara and (v_dopl ->> 'castka')::numeric > 0 then 'doplatek'
      else 'od_dalsiho' end;
  end if;

  if p_nanecisto then
    return jsonb_build_object('plan', v_plan, 'cenaMesicne', v_nova,
      'cenaObdobi', public._jobi_cena_obdobi(v_nova, case when p_rocne then 12 else 1 end),
      'doplatek', case when v_plan = 'doplatek' then (v_dopl ->> 'castka')::numeric end,
      'odDne', case when v_plan = 'od_dalsiho' then public.jobi_ts_den(v_zapl) end,
      'zaplacenoDo', v_zapl);
  end if;

  if v_plan = 'beze_zmeny' then
    update public.platby_nastaveni set zmena_dalsi = null, zruseno_k = null,
           fakturacni_email = coalesce(nullif(trim(p_email), ''), fakturacni_email), updated_at = now()
     where service_id = p_service_id;
    return jsonb_build_object('plan', v_plan);
  end if;

  if v_plan in ('ihned', 'od_dalsiho') then
    -- Nezaplacené, ještě nezačaté faktury za předplatné se stornují a vystaví znovu podle změny.
    perform public._jobi_storno_nezacate(p_service_id, 'Změna objednávky před úhradou');
  end if;

  if v_plan = 'ihned' then
    insert into public.platby_nastaveni (service_id, tarif, pobocky_navic, sms_balicky, doplnky, cena_mesicne, rocne, aktivni,
                                         fakturacni_email, objednano_at, automat, rezim, updated_at)
    values (p_service_id, p_tarif, coalesce(p_pobocky, 0), coalesce(p_sms, 0), v_dop, v_nova, coalesce(p_rocne, false), true,
            nullif(trim(p_email), ''), now(), true, 'standard', now())
    on conflict (service_id) do update
      set tarif = excluded.tarif, pobocky_navic = excluded.pobocky_navic, sms_balicky = excluded.sms_balicky,
          doplnky = excluded.doplnky, cena_mesicne = public._jobi_nova_cena(n, p_tarif, p_pobocky, p_sms, v_dop),
          rocne = excluded.rocne, aktivni = true,
          fakturacni_email = coalesce(excluded.fakturacni_email, platby_nastaveni.fakturacni_email),
          objednano_at = coalesce(platby_nastaveni.objednano_at, now()), automat = true,
          zruseno_k = null, zmena_dalsi = null, updated_at = now();
  elsif v_plan = 'od_dalsiho' then
    update public.platby_nastaveni
       set zmena_dalsi = v_zmena, zruseno_k = null,
           fakturacni_email = coalesce(nullif(trim(p_email), ''), fakturacni_email), updated_at = now()
     where service_id = p_service_id;
  else
    v_nar := public.jobi_tarif_naroky(p_tarif, p_pobocky, p_sms, v_dop);
    r := public._jobi_faktura_vloz(p_service_id, 'doplatek',
      jsonb_build_array(jsonb_build_object('druh', 'doplatek',
        'nazev', 'Doplatek za změnu předplatného na ' || public.jobi_tarif_nazev(p_tarif),
        'popis', 'Poměrně od zaplacení do ' || public.jobi_datum_cz(public.jobi_ts_den((v_dopl ->> 'pokrytiDo')::timestamptz) - 1),
        'mnozstvi', 1, 'cena', (v_dopl ->> 'castka')::numeric)),
      v_dnes, v_dnes + coalesce((select splatnost_dni from public.jobi_fakturace where id), 14),
      v_dnes, public.jobi_ts_den((v_dopl ->> 'pokrytiDo')::timestamptz), 1, true, p_tarif, v_nar,
      v_zmena || jsonb_build_object('pokrytiDo', v_dopl ->> 'pokrytiDo'), true);
    update public.platby_nastaveni set zmena_dalsi = null, zruseno_k = null,
           fakturacni_email = coalesce(nullif(trim(p_email), ''), fakturacni_email), updated_at = now()
     where service_id = p_service_id;
    perform public._jobi_email_do_fronty(r.id, 'faktura');
  end if;
  perform public._jobi_audit('objednavka', p_service_id, r.id, null, v_zmena || jsonb_build_object('plan', v_plan));

  -- Je-li do konce zkušební doby méně než předstih, faktura vznikne hned (ostrý automat).
  if v_plan = 'ihned' and (select automat from public.jobi_fakturace where id) = 'ostry' then
    r := public._jobi_predplatne_vystav(p_service_id, v_dnes, true);
  end if;
  return jsonb_build_object('plan', v_plan, 'fakturaId', r.id, 'cislo', r.cislo, 'castka', r.castka);
end $$;
revoke all on function public.jobi_predplatne_objednat(uuid, text, integer, integer, text[], boolean, text, boolean) from public, anon;
grant execute on function public.jobi_predplatne_objednat(uuid, text, integer, integer, text[], boolean, text, boolean) to authenticated;

-- Zrušení ke konci zaplaceného období (nebo jeho odvolání).
create or replace function public.jobi_predplatne_zrusit(p_service_id uuid, p_zrusit boolean default true)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_zapl timestamptz;
  v_k date;
  v_x public.jobi_faktury;
begin
  if auth.uid() is null or not (public.je_root_owner() or exists (
    select 1 from public.service_memberships m
     where m.service_id = p_service_id and m.user_id = auth.uid() and m.role in ('owner', 'admin'))) then
    raise exception 'Předplatné ruší vlastník nebo admin servisu.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('jobi_faktury'));
  if not p_zrusit then
    update public.platby_nastaveni set zruseno_k = null, updated_at = now()
     where service_id = p_service_id and zruseno_k is not null and zruseno_k > public.jobi_dnes();
    perform public._jobi_audit('zruseni_odvolano', p_service_id, null, null, null);
    return jsonb_build_object('zruseno', false);
  end if;
  v_zapl := public.jobi_predplatne_zaplaceno_do(p_service_id);
  v_k := greatest(coalesce(public.jobi_ts_den(v_zapl), public.jobi_dnes()), public.jobi_dnes());
  update public.platby_nastaveni set zruseno_k = v_k, zmena_dalsi = null, updated_at = now() where service_id = p_service_id;
  -- Nezaplacené a nezačaté faktury za předplatné (i doplatky) se stornují.
  perform public._jobi_storno_nezacate(p_service_id, 'Zrušení předplatného');
  perform public._jobi_audit('zruseni', p_service_id, null, null, jsonb_build_object('k', v_k));
  perform public._jobi_naroky_prepocitej(p_service_id);
  return jsonb_build_object('zruseno', true, 'k', v_k);
end $$;
revoke all on function public.jobi_predplatne_zrusit(uuid, boolean) from public, anon;
grant execute on function public.jobi_predplatne_zrusit(uuid, boolean) to authenticated;

-- ── 14. Automat: tik, upomínky, fronta e-mailů ──────────────────────────────
create or replace function public._jobi_upominky(p_dnes date)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_f record;
  v_druh text;
  v_n integer := 0;
begin
  for v_f in
    select f.id, f.splatnost from public.jobi_faktury f
      left join public.platby_nastaveni n on n.service_id = f.service_id
     where f.stav in ('vystavena', 'odeslana') and f.druh <> 'opravna' and f.uhrazeno < f.castka
       and f.email is not null and f.odeslano_at is not null
       and coalesce(n.rezim, 'standard') not in ('interni', 'testovaci')
       -- Upomínky jen tam, kde fakturuje automat, nebo u jednorázových a doplatků.
       and (coalesce(n.automat, false) or f.automat or f.druh in ('jednorazova', 'doplatek'))
       and p_dnes >= f.splatnost - 3
  loop
    v_druh := case when p_dnes >= v_f.splatnost + 5 then 'upominka_5'
                   when p_dnes >= v_f.splatnost + 1 then 'upominka_1'
                   when p_dnes < v_f.splatnost then 'upominka_pred' end;
    continue when v_druh is null;
    -- Po výpadku plánovače jen nejnovější upomínka, starší se přeskočí.
    insert into public.jobi_faktury_emaily (faktura_id, druh, stav)
    select v_f.id, d, 'preskoceno' from unnest(array['upominka_pred', 'upominka_1', 'upominka_5']) d
     where array_position(array['upominka_pred', 'upominka_1', 'upominka_5'], d) < array_position(array['upominka_pred', 'upominka_1', 'upominka_5'], v_druh)
    on conflict (faktura_id, druh) do nothing;
    insert into public.jobi_faktury_emaily (faktura_id, druh) values (v_f.id, v_druh)
    on conflict (faktura_id, druh) do nothing;
    if found then v_n := v_n + 1; end if;
  end loop;
  -- Zaplacené / stornované: čekající upomínky se neodešlou.
  update public.jobi_faktury_emaily e set stav = 'preskoceno'
    from public.jobi_faktury f
   where f.id = e.faktura_id and e.druh <> 'faktura' and e.stav in ('ceka', 'chyba')
     and (f.stav in ('zaplacena', 'stornovana') or f.uhrazeno >= f.castka);
  return v_n;
end $$;
revoke all on function public._jobi_upominky(date) from public, anon, authenticated;

-- Denní (hodinový) tik: vystaví faktury, které mají vzniknout, a upomínky.
-- Idempotentní: znovu spuštěný tik nic nezdvojí (zámek + unikátní index + fronta).
create or replace function public.jobi_fakturace_tik(p_dnes date default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_dnes date := coalesce(p_dnes, public.jobi_dnes());
  v_rezim text;
  v_s record;
  r public.jobi_faktury;
  v_ok jsonb := '[]'::jsonb;
  v_chyby jsonb := '[]'::jsonb;
  v_upom integer := 0;
begin
  if auth.role() = 'authenticated' and not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  select automat into v_rezim from public.jobi_fakturace where id;
  if coalesce(v_rezim, 'vypnuto') <> 'ostry' then
    return jsonb_build_object('rezim', coalesce(v_rezim, 'vypnuto'), 'vystaveno', '[]'::jsonb);
  end if;
  for v_s in
    select n.service_id, s.name from public.platby_nastaveni n join public.services s on s.id = n.service_id
     where n.automat and n.aktivni and n.rezim in ('standard', 'individualni') and coalesce(s.active, true)
     order by s.name
  loop
    begin
      r := public._jobi_predplatne_vystav(v_s.service_id, v_dnes, true);
      if r.id is not null then
        v_ok := v_ok || jsonb_build_object('cislo', r.cislo, 'nazev', v_s.name, 'castka', r.castka);
      end if;
    exception when others then
      v_chyby := v_chyby || jsonb_build_object('nazev', v_s.name, 'chyba', sqlerrm);
      perform public._jobi_audit('automat_chyba', v_s.service_id, null, null, jsonb_build_object('chyba', sqlerrm));
    end;
  end loop;
  v_upom := public._jobi_upominky(v_dnes);
  if jsonb_array_length(v_ok) > 0 or jsonb_array_length(v_chyby) > 0 then
    perform public._jobi_audit('automat_tik', null, null, null, jsonb_build_object('dnes', v_dnes, 'vystaveno', v_ok, 'chyby', v_chyby, 'upominky', v_upom));
  end if;
  return jsonb_build_object('rezim', v_rezim, 'vystaveno', v_ok, 'chyby', v_chyby, 'upominky', v_upom);
end $$;
revoke all on function public.jobi_fakturace_tik(date) from public, anon;
grant execute on function public.jobi_fakturace_tik(date) to authenticated, service_role;

-- Náhled várky: co by automat vystavil do daného dne (nic nezapisuje).
create or replace function public.jobi_fakturace_nahled(p_do date default null)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_dnes date := public.jobi_dnes();
  v_do date := coalesce(p_do, v_dnes + 14);
  v_s record;
  v jsonb;
  v_out jsonb := '[]'::jsonb;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  for v_s in
    select n.service_id, n.automat, n.rezim from public.platby_nastaveni n join public.services s on s.id = n.service_id
     where n.aktivni and n.rezim in ('standard', 'individualni') and coalesce(s.active, true)
  loop
    v := public._jobi_predplatne_navrh(v_s.service_id, v_dnes);
    if (v ->> 'ok')::boolean and (v ->> 'vystavitDne')::date <= v_do then
      v_out := v_out || (v || jsonb_build_object('automatServisu', v_s.automat));
    elsif not (v ->> 'ok')::boolean then
      v_out := v_out || jsonb_build_object('ok', false, 'serviceId', v_s.service_id,
        'nazev', (select name from public.services where id = v_s.service_id), 'duvod', v ->> 'duvod', 'automatServisu', v_s.automat);
    end if;
  end loop;
  return jsonb_build_object('dnes', v_dnes, 'do', v_do, 'navrhy', v_out);
end $$;
revoke all on function public.jobi_fakturace_nahled(date) from public, anon;
grant execute on function public.jobi_fakturace_nahled(date) to authenticated;

-- Centrální vypínač. Ostrý režim jen s ověřenými údaji dodavatele.
create or replace function public.jobi_fakturace_automat_nastav(p_rezim text)
returns text
language plpgsql security definer set search_path = public as $$
declare f public.jobi_fakturace%rowtype;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if p_rezim not in ('vypnuto', 'nahled', 'ostry') then raise exception 'Neznámý režim.'; end if;
  select * into f from public.jobi_fakturace where id;
  if p_rezim = 'ostry' then
    if f.udaje_overeny_at is null then
      raise exception 'Nejdřív potvrďte údaje dodavatele a daňový režim.';
    end if;
    if f.platce_dph then
      raise exception 'Fakturace plátce DPH ještě není hotová.';
    end if;
    if coalesce(trim((select ucet from public.platby_prijem where id)), '') = '' then
      raise exception 'Chybí číslo účtu.';
    end if;
  end if;
  update public.jobi_fakturace set automat = p_rezim, automat_zmeneno_at = now() where id;
  perform public._jobi_audit('automat_rezim', null, null, null,
    jsonb_build_object('z', f.automat, 'na', p_rezim, 'nahled', case when p_rezim = 'ostry' then public.jobi_fakturace_nahled(null) end));
  return p_rezim;
end $$;
revoke all on function public.jobi_fakturace_automat_nastav(text) from public, anon;
grant execute on function public.jobi_fakturace_automat_nastav(text) to authenticated;

create or replace function public.jobi_fakturace_udaje_overit(p_overeno boolean)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if p_overeno then
    update public.jobi_fakturace set udaje_overeny_at = now(), udaje_overil = auth.uid() where id;
  else
    update public.jobi_fakturace set udaje_overeny_at = null, udaje_overil = null, automat = case when automat = 'ostry' then 'vypnuto' else automat end where id;
  end if;
  perform public._jobi_audit('udaje_dodavatele', null, null, null,
    (select to_jsonb(x) - 'updated_at' from public.jobi_fakturace x where id) || jsonb_build_object('overeno', p_overeno));
end $$;
revoke all on function public.jobi_fakturace_udaje_overit(boolean) from public, anon;
grant execute on function public.jobi_fakturace_udaje_overit(boolean) to authenticated;

-- Změna údajů dodavatele ruší jejich ověření (ostrý režim se vypne).
create or replace function public._jobi_fakturace_zmena_udaju()
returns trigger language plpgsql as $$
begin
  if (new.dodavatel_nazev, new.dodavatel_ulice, new.dodavatel_mesto, new.dodavatel_psc, new.dodavatel_ico, new.dodavatel_dic, new.rejstrik, new.platce_dph)
     is distinct from
     (old.dodavatel_nazev, old.dodavatel_ulice, old.dodavatel_mesto, old.dodavatel_psc, old.dodavatel_ico, old.dodavatel_dic, old.rejstrik, old.platce_dph) then
    new.udaje_overeny_at := null;
    new.udaje_overil := null;
    if new.automat = 'ostry' then new.automat := 'vypnuto'; end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_jobi_fakturace_zmena_udaju on public.jobi_fakturace;
create trigger trg_jobi_fakturace_zmena_udaju before update on public.jobi_fakturace
  for each row execute function public._jobi_fakturace_zmena_udaju();

-- Fronta e-mailů pro edge funkci (service_role): převzít a potvrdit.
create or replace function public.jobi_emaily_prevezmi(p_limit integer default 20)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Jen pro server.' using errcode = '42501'; end if;
  with k as (
    select e.id from public.jobi_faktury_emaily e
      join public.jobi_faktury f on f.id = e.faktura_id
     where (e.stav = 'ceka' or (e.stav = 'chyba' and e.pokusy < 5) or (e.stav = 'odesila' and e.zamceno_do < now()))
       and f.stav <> 'stornovana' and f.email is not null
     order by e.created_at
     limit greatest(1, least(p_limit, 50))
     for update of e skip locked
  ), u as (
    update public.jobi_faktury_emaily e
       set stav = 'odesila', pokusy = e.pokusy + 1, zamceno_do = now() + interval '10 minutes'
      from k where e.id = k.id
    returning e.id, e.faktura_id, e.druh, e.pokusy
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'fakturaId', u.faktura_id, 'druh', u.druh, 'pokus', u.pokusy)), '[]'::jsonb) into v from u;
  return v;
end $$;
revoke all on function public.jobi_emaily_prevezmi(integer) from public, anon, authenticated;
grant execute on function public.jobi_emaily_prevezmi(integer) to service_role;

create or replace function public.jobi_email_vysledek(p_id uuid, p_ok boolean, p_prijemce text default null, p_chyba text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare e public.jobi_faktury_emaily%rowtype;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Jen pro server.' using errcode = '42501'; end if;
  update public.jobi_faktury_emaily
     set stav = case when p_ok then 'odeslano' else 'chyba' end,
         chyba = case when p_ok then null else left(p_chyba, 500) end,
         prijemce = coalesce(p_prijemce, prijemce),
         odeslano_at = case when p_ok then now() else odeslano_at end,
         zamceno_do = null
   where id = p_id returning * into e;
  if p_ok and e.druh = 'faktura' then
    update public.jobi_faktury
       set odeslano_at = coalesce(odeslano_at, now()), odeslano_na = p_prijemce,
           stav = case when stav = 'vystavena' then 'odeslana' else stav end
     where id = e.faktura_id;
  end if;
  if not p_ok and e.pokusy >= 5 then
    perform public._jobi_audit('email_selhal', (select service_id from public.jobi_faktury where id = e.faktura_id), e.faktura_id, null,
      jsonb_build_object('druh', e.druh, 'chyba', left(p_chyba, 500)));
  end if;
end $$;
revoke all on function public.jobi_email_vysledek(uuid, boolean, text, text) from public, anon, authenticated;
grant execute on function public.jobi_email_vysledek(uuid, boolean, text, text) to service_role;

-- Tik z plánovače: databázová část + zavolání edge funkce na odeslání fronty.
create or replace function public.jobi_fakturace_cron()
returns void
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_secret text;
  v_id bigint;
begin
  perform public.jobi_fakturace_tik(null);
  if (select automat from public.jobi_fakturace where id) <> 'ostry' then return; end if;
  if not exists (select 1 from public.jobi_faktury_emaily where stav in ('ceka', 'chyba', 'odesila')) then return; end if;
  if not exists (select 1 from pg_extension where extname = 'pg_net') then return; end if;
  v_secret := public.platby_cron_secret();
  if coalesce(v_secret, '') = '' then return; end if;
  select net.http_post(
    url := 'https://ijtvcgolsdsrquqbvjrz.supabase.co/functions/v1/jobi-fakturace-automat',
    body := jsonb_build_object('action', 'automat', 'secret', v_secret),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 60000
  ) into v_id;
end $$;
revoke all on function public.jobi_fakturace_cron() from public, anon, authenticated;
grant execute on function public.jobi_fakturace_cron() to service_role;

do $$
begin
  if not exists (select 1 from pg_namespace where nspname = 'cron') then
    raise notice 'pg_cron není k dispozici – automat fakturace se nenaplánoval.';
    return;
  end if;
  perform cron.unschedule('jobi-fakturace') where exists (select 1 from cron.job where jobname = 'jobi-fakturace');
  -- Každou hodinu v :35. Vystavení podle data, takže zpožděný nebo zopakovaný tik nic nezdvojí.
  perform cron.schedule('jobi-fakturace', '35 * * * *', 'SELECT public.jobi_fakturace_cron()');
exception
  when insufficient_privilege or undefined_table or undefined_function or undefined_object then
    raise notice 'pg_cron se nepodařilo nastavit (%).', sqlerrm;
end $$;

-- ── 15. Přehledy ─────────────────────────────────────────────────────────────
-- Servis: moje předplatné (+ objednávka, zrušení, změna od dalšího, kredit, nezaplacené).
create or replace function public.jobi_predplatne_moje(p_service_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  n public.platby_nastaveni%rowtype;
  a public.service_entitlements%rowtype;
  v_zapl timestamptz;
begin
  if auth.uid() is null or not exists (
    select 1 from public.service_memberships m
     where m.service_id = p_service_id and m.user_id = auth.uid() and m.role in ('owner', 'admin')
  ) then
    return null;
  end if;
  select * into n from public.platby_nastaveni where service_id = p_service_id;
  select * into a from public.service_entitlements where service_id = p_service_id and module = 'access';
  v_zapl := public.jobi_predplatne_zaplaceno_do(p_service_id);
  return jsonb_build_object(
    'tarif', n.tarif,
    'aktivni', coalesce(n.aktivni, false),
    'rezim', coalesce(n.rezim, 'standard'),
    'cenaMesicne', n.cena_mesicne,
    'rocne', coalesce(n.rocne, false),
    'cenaRocne', case when n.cena_mesicne is not null then public.jobi_cena_rocni(n.cena_mesicne) end,
    'slevaRocniPct', coalesce((select sleva_rocni_pct from public.jobi_fakturace where id), 15),
    'pobockyNavic', coalesce(n.pobocky_navic, 0),
    'smsBalicky', coalesce(n.sms_balicky, 0),
    'doplnky', to_jsonb(coalesce(n.doplnky, '{}'::text[])),
    'doplnkyZdarma', to_jsonb(coalesce(n.doplnky_zdarma, '{}'::text[])),
    'cenaCenik', case when n.tarif is not null then public.jobi_predplatne_cena(n.tarif, n.pobocky_navic, n.sms_balicky, n.doplnky, n.doplnky_zdarma) end,
    'platnostDo', case when a.active then a.valid_until end,
    'zdrojPristupu', case when a.active then a.zdroj end,
    'zkusebniDo', (select zkusebni_do from public.services where id = p_service_id),
    'fakturacniEmail', n.fakturacni_email,
    'zadostAt', n.zadost_at,
    'objednanoAt', n.objednano_at,
    'zrusenoK', n.zruseno_k,
    'zmenaDalsi', n.zmena_dalsi,
    'zaplacenoDo', v_zapl,
    'kredit', public.jobi_kredit_zustatek(p_service_id),
    'faktury', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', x.id, 'cislo', x.cislo, 'druh', x.druh, 'obdobi', x.obdobi, 'mesicu', x.mesicu, 'popis', x.popis, 'castka', x.castka,
        'uhrazeno', x.uhrazeno, 'vystaveno', x.vystaveno, 'splatnost', x.splatnost, 'stav', x.stav, 'zaplaceno', x.zaplaceno,
        'vs', x.vs, 'ucet', x.ucet, 'obdobiOd', x.obdobi_od, 'obdobiDo', x.obdobi_do, 'startPoUhrade', x.start_po_uhrade
      ) order by x.vystaveno desc, x.cislo desc)
      from public.jobi_faktury x where x.service_id = p_service_id and x.stav <> 'stornovana'
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.jobi_predplatne_moje(uuid) from public, anon;
grant execute on function public.jobi_predplatne_moje(uuid) to authenticated;

-- Okno s QR platbou: zbývající částka nejstarší faktury po splatnosti.
create or replace function public.platba_meho_servisu(p_service_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_dnes date := public.jobi_dnes();
  v_obdobi text := to_char(v_dnes, 'YYYY-MM');
  n public.platby_nastaveni%rowtype;
  v_splatnost date;
  v_ucet text;
  v_nazev text;
  fa public.jobi_faktury;
begin
  if auth.uid() is null or not exists (
    select 1 from public.service_memberships m
     where m.service_id = p_service_id and m.user_id = auth.uid() and m.role in ('owner', 'admin')
  ) then
    return null;
  end if;
  select name into v_nazev from public.services where id = p_service_id and coalesce(active, true);
  if v_nazev is null then return null; end if;
  select ucet into v_ucet from public.platby_prijem where id;

  if exists (select 1 from public.jobi_faktury x where x.service_id = p_service_id and x.stav <> 'stornovana') then
    select * into fa from public.jobi_faktury x
     where x.service_id = p_service_id and x.stav in ('vystavena', 'odeslana') and x.druh <> 'opravna'
       and x.uhrazeno < x.castka and x.splatnost <= v_dnes
       and not exists (select 1 from public.platby_nahlaseni h where h.service_id = p_service_id and h.obdobi = x.obdobi)
     order by x.splatnost
     limit 1;
    if fa.id is null then return null; end if;
    return jsonb_build_object(
      'nazev', v_nazev, 'castka', fa.castka - fa.uhrazeno, 'obdobi', fa.obdobi, 'splatnost', fa.splatnost,
      'dniPoSplatnosti', v_dnes - fa.splatnost, 'ucet', fa.ucet, 'vs', fa.vs, 'cisloFaktury', fa.cislo);
  end if;

  select * into n from public.platby_nastaveni where service_id = p_service_id;
  if n.service_id is null or not n.aktivni or n.cena_mesicne <= 0 then return null; end if;
  if exists (select 1 from public.platby p where p.service_id = p_service_id and p.obdobi = v_obdobi)
     or exists (select 1 from public.platby_nahlaseni x where x.service_id = p_service_id and x.obdobi = v_obdobi) then
    return null;
  end if;
  v_splatnost := make_date(extract(year from v_dnes)::int, extract(month from v_dnes)::int, least(greatest(n.den_platby, 1), 28));
  if v_dnes < v_splatnost then return null; end if;
  return jsonb_build_object(
    'nazev', v_nazev, 'castka', n.cena_mesicne, 'obdobi', v_obdobi, 'splatnost', v_splatnost,
    'dniPoSplatnosti', v_dnes - v_splatnost, 'ucet', v_ucet, 'vs', public.platby_vs(v_obdobi, n.poradi));
end;
$$;

-- Owner: seznam servisů (+ režim, automat, objednávka, zrušení, kredit).
create or replace function public.jobi_faktury_servisy()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'serviceId', s.id,
      'nazev', s.name,
      'aktivniServis', coalesce(s.active, true),
      'maNastaveni', n.service_id is not null,
      'aktivni', coalesce(n.aktivni, false),
      'rezim', coalesce(n.rezim, 'standard'),
      'automat', coalesce(n.automat, false),
      'objednanoAt', n.objednano_at,
      'zrusenoK', n.zruseno_k,
      'zmenaDalsi', n.zmena_dalsi,
      'zaplacenoDo', public.jobi_predplatne_zaplaceno_do(s.id),
      'kredit', public.jobi_kredit_zustatek(s.id),
      'tarif', n.tarif,
      'cenaMesicne', coalesce(n.cena_mesicne, 0),
      'rocne', coalesce(n.rocne, false),
      'cenaRocne', public.jobi_cena_rocni(coalesce(n.cena_mesicne, 0)),
      'pobockyNavic', coalesce(n.pobocky_navic, 0),
      'smsBalicky', coalesce(n.sms_balicky, 0),
      'doplnky', to_jsonb(coalesce(n.doplnky, '{}'::text[])),
      'doplnkyZdarma', to_jsonb(coalesce(n.doplnky_zdarma, '{}'::text[])),
      'cenaCenik', case when n.tarif is not null then public.jobi_predplatne_cena(n.tarif, n.pobocky_navic, n.sms_balicky, n.doplnky, n.doplnky_zdarma) end,
      'vyjimkaLimitu', coalesce(n.vyjimka_limitu, false),
      'fakturacniEmail', n.fakturacni_email,
      'zadostAt', n.zadost_at,
      'firma', jsonb_build_object(
        'nazev', cd ->> 'name', 'ulice', cd ->> 'addressStreet', 'mesto', cd ->> 'addressCity',
        'psc', cd ->> 'addressZip', 'ico', cd ->> 'ico', 'dic', cd ->> 'dic', 'email', cd ->> 'email'),
      'zkusebniDo', (select max(e.valid_until) from public.service_entitlements e
                      where e.service_id = s.id and e.module = 'access' and e.active)
    ) order by coalesce(n.aktivni, false) desc, n.zadost_at is null, s.name)
    from public.services s
    left join public.platby_nastaveni n on n.service_id = s.id
    left join lateral (select coalesce(ss.config -> 'companyData', '{}'::jsonb) as cd
                         from public.service_settings ss where ss.service_id = s.id) c on true
  ), '[]'::jsonb);
end;
$$;

-- Owner: režim a automat servisu.
create or replace function public.jobi_servis_fakturace_nastav(p_service_id uuid, p_rezim text, p_automat boolean)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if p_rezim not in ('standard', 'individualni', 'interni', 'testovaci') then raise exception 'Neznámý režim.'; end if;
  insert into public.platby_nastaveni (service_id, cena_mesicne, aktivni, rezim, automat)
  values (p_service_id, 0, false, p_rezim, coalesce(p_automat, false) and p_rezim in ('standard', 'individualni'))
  on conflict (service_id) do update
    set rezim = excluded.rezim, automat = excluded.automat, updated_at = now();
  perform public._jobi_audit('servis_rezim', p_service_id, null, null, jsonb_build_object('rezim', p_rezim, 'automat', p_automat));
end $$;
revoke all on function public.jobi_servis_fakturace_nastav(uuid, text, boolean) from public, anon;
grant execute on function public.jobi_servis_fakturace_nastav(uuid, text, boolean) to authenticated;

-- Owner: finanční přehled.
create or replace function public.jobi_fakturace_prehled()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_dnes date := public.jobi_dnes();
  v_tol integer;
  v_mrr numeric;
  v_aktivni jsonb;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  select coalesce(tolerance_nezaplaceni_dni, 7) into v_tol from public.jobi_fakturace where id;

  -- Aktivní předplatné = zaplacené pokrytí trvá. MRR z aktuální ceny (roční / 12).
  with a as (
    select s.id, s.name, n.tarif, n.cena_mesicne, n.rocne, n.rezim, n.automat, n.zruseno_k,
           public.jobi_predplatne_zaplaceno_do(s.id) as zapl_do
      from public.platby_nastaveni n join public.services s on s.id = n.service_id
     where n.aktivni and n.rezim in ('standard', 'individualni')
  )
  select coalesce(sum(case when rocne then public._jobi_cena_obdobi(cena_mesicne, 12) / 12.0 else cena_mesicne end), 0),
         coalesce(jsonb_agg(jsonb_build_object('serviceId', id, 'nazev', name, 'tarif', tarif, 'cenaMesicne', cena_mesicne,
           'rocne', rocne, 'rezim', rezim, 'automat', automat, 'zrusenoK', zruseno_k, 'zaplacenoDo', zapl_do) order by name), '[]'::jsonb)
    into v_mrr, v_aktivni
    from a where zapl_do > now();

  return jsonb_build_object(
    'dnes', v_dnes,
    'mrr', round(v_mrr, 2),
    'arr', round(v_mrr * 12, 2),
    'aktivniPredplatne', v_aktivni,
    'automat', (select automat from public.jobi_fakturace where id),
    'udajeOvereny', (select udaje_overeny_at from public.jobi_fakturace where id),
    'nezaplacene', (select jsonb_build_object('pocet', count(*), 'castka', coalesce(sum(castka - uhrazeno), 0))
                      from public.jobi_faktury where stav in ('vystavena', 'odeslana') and druh <> 'opravna' and uhrazeno < castka),
    'poSplatnosti', (select jsonb_build_object('pocet', count(*), 'castka', coalesce(sum(castka - uhrazeno), 0))
                       from public.jobi_faktury where stav in ('vystavena', 'odeslana') and druh <> 'opravna' and uhrazeno < castka and splatnost < v_dnes),
    'vystavenoTentoMesic', (select jsonb_build_object('pocet', count(*), 'castka', coalesce(sum(castka), 0))
                              from public.jobi_faktury where stav <> 'stornovana' and vystaveno >= date_trunc('month', v_dnes)::date),
    'ocekavane30', (
      select coalesce(sum(castka - uhrazeno), 0) from public.jobi_faktury
       where stav in ('vystavena', 'odeslana') and druh <> 'opravna' and uhrazeno < castka and splatnost <= v_dnes + 30)
      + coalesce((select sum((x ->> 'castka')::numeric) from jsonb_array_elements(
          (public.jobi_fakturace_nahled(v_dnes + 30)) -> 'navrhy') x where (x ->> 'ok')::boolean), 0),
    'kredity', coalesce((select jsonb_agg(jsonb_build_object('serviceId', k.service_id, 'nazev', s.name, 'zustatek', k.z) order by s.name)
                           from (select service_id, sum(castka) z from public.jobi_kredity group by service_id having sum(castka) <> 0) k
                           join public.services s on s.id = k.service_id), '[]'::jsonb),
    'nesparovane', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'prijato', p.prijato, 'castka', p.castka, 'vs', p.vs,
                               'zprava', p.zprava, 'protiucet', p.protiucet, 'zdroj', p.zdroj) order by p.prijato desc)
                               from public.jobi_platby_prijate p where p.stav = 'nesparovana'), '[]'::jsonb),
    -- Příjmy po měsících: předplatné vs. jednorázové (úhrada jde nejdřív na předplatné).
    'prijmyMesice', coalesce((
      select jsonb_agg(jsonb_build_object('mesic', m, 'predplatne', pr, 'jednorazove', jr) order by m)
        from (
          select to_char(p.prijato, 'YYYY-MM') m,
                 sum(case when f.druh in ('predplatne', 'doplatek') then least(a.castka, greatest(f.castka_predplatne - coalesce(pred.drive, 0), 0)) else 0 end) pr,
                 sum(case when f.druh = 'jednorazova' then a.castka
                          when f.druh in ('predplatne', 'doplatek') then a.castka - least(a.castka, greatest(f.castka_predplatne - coalesce(pred.drive, 0), 0))
                          else 0 end) jr
            from public.jobi_platby_alokace a
            join public.jobi_platby_prijate p on p.id = a.platba_id
            join public.jobi_faktury f on f.id = a.faktura_id
            left join lateral (
              select sum(a2.castka) drive from public.jobi_platby_alokace a2
               where a2.faktura_id = a.faktura_id and a2.zruseno_at is null and (a2.created_at, a2.id) < (a.created_at, a.id)
            ) pred on true
           where a.zruseno_at is null and p.prijato >= (date_trunc('month', v_dnes) - interval '11 months')::date
           group by 1
        ) x), '[]'::jsonb),
    'prijatoTentoMesic', (select coalesce(sum(castka), 0) from public.jobi_platby_prijate
                           where stav = 'sparovana' and zdroj <> 'kredit' and prijato >= date_trunc('month', v_dnes)::date),
    'jednorazoveCekaji', coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'serviceId', j.service_id, 'nazev', s.name, 'polozka', j.nazev,
                                     'castka', round(j.mnozstvi * j.cena_jednotkova, 2), 'interniPoznamka', j.interni_poznamka) order by j.created_at)
                                     from public.jobi_jednorazove j join public.services s on s.id = j.service_id where j.stav = 'ceka'), '[]'::jsonb),
    'emailyChyby', coalesce((select jsonb_agg(jsonb_build_object('fakturaId', e.faktura_id, 'cislo', f.cislo, 'druh', e.druh, 'chyba', e.chyba, 'pokusy', e.pokusy))
                               from public.jobi_faktury_emaily e join public.jobi_faktury f on f.id = e.faktura_id where e.stav = 'chyba'), '[]'::jsonb),
    'audit', coalesce((select jsonb_agg(x order by x.at desc) from (
                         select a.at, a.akce, a.data, a.faktura_id as "fakturaId", a.platba_id as "platbaId",
                                (select name from public.services where id = a.service_id) as servis,
                                (select email from auth.users where id = a.kdo) as kdo
                           from public.jobi_fakturace_audit a order by a.at desc limit 100) x), '[]'::jsonb)
  );
end $$;
revoke all on function public.jobi_fakturace_prehled() from public, anon;
grant execute on function public.jobi_fakturace_prehled() to authenticated;

-- Owner: export pro účetnictví (faktury s položkami a platby za období).
create or replace function public.jobi_fakturace_export(p_od date, p_do date)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'faktury', coalesce((select jsonb_agg(jsonb_build_object(
        'cislo', f.cislo, 'druh', f.druh, 'vystaveno', f.vystaveno, 'splatnost', f.splatnost, 'vs', f.vs,
        'odberatel', f.odberatel ->> 'nazev', 'ico', f.odberatel ->> 'ico', 'castka', f.castka, 'uhrazeno', f.uhrazeno,
        'stav', f.stav, 'zaplaceno', f.zaplaceno, 'opravuje', (select cislo from public.jobi_faktury o where o.id = f.opravuje_id),
        'polozky', (select jsonb_agg(jsonb_build_object('nazev', p.nazev, 'mnozstvi', p.mnozstvi, 'cena', p.cena_jednotkova,
                       'castka', p.castka, 'druh', p.druh, 'dph', p.dph_rezim) order by p.poradi)
                      from public.jobi_faktury_polozky p where p.faktura_id = f.id)
      ) order by f.rok, f.poradi) from public.jobi_faktury f where f.vystaveno between p_od and p_do), '[]'::jsonb),
    'platby', coalesce((select jsonb_agg(jsonb_build_object(
        'prijato', p.prijato, 'castka', p.castka, 'vs', p.vs, 'zdroj', p.zdroj, 'stav', p.stav, 'protiucet', p.protiucet,
        'servis', (select name from public.services where id = p.service_id),
        'faktury', (select string_agg(f.cislo || ' (' || a.castka || ')', ', ') from public.jobi_platby_alokace a
                      join public.jobi_faktury f on f.id = a.faktura_id where a.platba_id = p.id and a.zruseno_at is null)
      ) order by p.prijato) from public.jobi_platby_prijate p where p.prijato between p_od and p_do), '[]'::jsonb));
end $$;
revoke all on function public.jobi_fakturace_export(date, date) from public, anon;
grant execute on function public.jobi_fakturace_export(date, date) to authenticated;
