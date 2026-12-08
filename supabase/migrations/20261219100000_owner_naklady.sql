-- Owner 2.0, etapa 4 – evidence nákladů Jobi (jen majitel aplikace)
-- ============================================================================
--
-- PROČ: Ekonomika potřebuje provozní náklady (Supabase, Twilio, domény, …),
-- aby šel spočítat provozní výsledek, marže a ziskovost servisů. Dosud se
-- neevidovaly vůbec.
--
-- CO:
--   naklady_kategorie   – výchozí kategorie + vlastní, volitelný měsíční rozpočet
--   naklady_dodavatele  – vlastní dodavatelé
--   naklady_pravidelne  – šablony pravidelných nákladů (měsíc/čtvrtletí/rok, pevná
--                         nebo variabilní částka, cizí měna, další platba)
--   naklady             – jednotlivé náklady (očekávané, k úhradě, uhrazené, storno)
--   naklady_audit       – každá změna nákladu (kdo, kdy, před/po, důvod)
--   naklady_sazby       – jednotkové ceny pro ODHAD přímých nákladů servisu
--                         (SMS segment, telefonní číslo, GB úložiště) z faktur dodavatelů
--   naklady_pripravit_ocekavane(do) – z šablon vytvoří OČEKÁVANÉ položky (ne zaplacené)
--
-- ZÁSADY:
--   * Pravidelný náklad se nikdy sám nezaplatí: vzniká jako „očekávaný“ a majitel
--     ho potvrdí skutečnou částkou a datem úhrady.
--   * Cizí měna: ukládá se původní částka, měna, korunová částka, kurz, datum a zdroj
--     kurzu (výpis z banky / ČNB / ručně). Korunová částka se po zápisu sama nemění.
--   * Mazání není: místo smazání storno. Oprava uhrazeného nákladu vyžaduje důvod
--     a zapíše se do auditu.
--   * Peněžní tok = datum úhrady. Manažerský náklad období = obdobi_od..obdobi_do;
--     s `rozpocitat` rovnoměrně po měsících, jinak celý v prvním měsíci.
--   * RLS: vše jen je_root_owner(); anon nic. Zápisová brána tarifů se netýká
--     (výjimka v supabase/tests/brana_zapisu_vyjimky.txt – náklady Jobi, ne data servisu).
--
-- ROLLBACK (data nákladů se tím ztratí – před rollbackem export z Owneru):
--   drop function if exists public.naklady_pripravit_ocekavane(date);
--   drop table if exists public.naklady_audit, public.naklady, public.naklady_pravidelne,
--     public.naklady_sazby, public.naklady_dodavatele, public.naklady_kategorie cascade;
--   drop function if exists public._naklady_audit(), public._naklady_pred_zmenou();

-- ── Kategorie a dodavatelé ─────────────────────────────────────────────────
create table if not exists public.naklady_kategorie (
  id uuid primary key default gen_random_uuid(),
  kod text unique check (kod is null or kod ~ '^[a-z_]{2,40}$'),
  nazev text not null unique check (length(btrim(nazev)) between 1 and 80),
  poradi integer not null default 100,
  -- Interní rozpočtový limit (Kč za měsíc, manažersky). Překročení jen upozorní.
  rozpocet_mesicne_czk numeric(12,2) check (rozpocet_mesicne_czk is null or rozpocet_mesicne_czk >= 0),
  aktivni boolean not null default true,
  created_at timestamptz not null default now()
);
comment on table public.naklady_kategorie is 'Kategorie nákladů Jobi (výchozí s kódem, vlastní bez). Jen majitel aplikace.';

insert into public.naklady_kategorie (kod, nazev, poradi) values
  ('infrastruktura', 'Infrastruktura', 10),
  ('databaze', 'Databáze a úložiště', 20),
  ('sms', 'SMS a komunikace', 30),
  ('software', 'Software a licence', 40),
  ('domeny', 'Domény a hosting', 50),
  ('marketing', 'Marketing', 60),
  ('vyvoj', 'Vývoj', 70),
  ('administrativa', 'Administrativa a účetnictví', 80),
  ('platebni_poplatky', 'Platební poplatky', 90),
  ('ostatni', 'Ostatní', 100)
on conflict (kod) do nothing;

create table if not exists public.naklady_dodavatele (
  id uuid primary key default gen_random_uuid(),
  nazev text not null unique check (length(btrim(nazev)) between 1 and 120),
  web text check (web is null or length(web) <= 300),
  poznamka text check (poznamka is null or length(poznamka) <= 2000),
  aktivni boolean not null default true,
  created_at timestamptz not null default now()
);

-- ── Pravidelné náklady (šablony) ───────────────────────────────────────────
create table if not exists public.naklady_pravidelne (
  id uuid primary key default gen_random_uuid(),
  dodavatel_id uuid references public.naklady_dodavatele(id) on delete restrict,
  kategorie_id uuid not null references public.naklady_kategorie(id) on delete restrict,
  nazev text not null check (length(btrim(nazev)) between 1 and 200),
  popis text check (popis is null or length(popis) <= 2000),
  perioda text not null check (perioda in ('mesic', 'ctvrtleti', 'rok')),
  -- pevná = očekávaná položka má částku; variabilní = částka je jen odhad, potvrdí se skutečností
  druh_castky text not null default 'pevna' check (druh_castky in ('pevna', 'variabilni')),
  castka numeric(12,2) check (castka is null or castka > 0),
  mena text not null default 'CZK' check (mena ~ '^[A-Z]{3}$'),
  -- Den, kdy se čeká další platba; po vytvoření očekávané položky se posune o periodu.
  dalsi_platba date not null,
  -- Manažersky rozpočítat náklad na měsíce periody (roční licence → 1/12 měsíčně).
  rozpocitat boolean not null default false,
  service_id uuid references public.services(id) on delete set null,
  dph_rezim text not null default 'bez_dph' check (dph_rezim in ('bez_dph', 'vcetne_dph', 'reverse_charge', 'osvobozeno')),
  dph_sazba numeric(5,2) check (dph_sazba is null or dph_sazba between 0 and 100),
  aktivni boolean not null default true,
  poznamka text check (poznamka is null or length(poznamka) <= 2000),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  check (druh_castky = 'variabilni' or castka is not null)
);

-- ── Náklady ────────────────────────────────────────────────────────────────
create table if not exists public.naklady (
  id uuid primary key default gen_random_uuid(),
  pravidelny_id uuid references public.naklady_pravidelne(id) on delete set null,
  dodavatel_id uuid references public.naklady_dodavatele(id) on delete restrict,
  kategorie_id uuid not null references public.naklady_kategorie(id) on delete restrict,
  nazev text not null check (length(btrim(nazev)) between 1 and 200),
  popis text check (popis is null or length(popis) <= 2000),
  druh text not null default 'jednorazovy' check (druh in ('jednorazovy', 'pravidelny')),
  -- ocekavany = z šablony, čeká na potvrzení; k_uhrade = doklad přijat, nezaplaceno;
  -- uhrazeny = zaplaceno (datum úhrady + korunová částka povinné); storno = neplatí se.
  stav text not null default 'k_uhrade' check (stav in ('ocekavany', 'k_uhrade', 'uhrazeny', 'storno')),
  -- Částka dokladu v původní měně (včetně DPH, pokud ji dodavatel účtuje). U očekávané
  -- variabilní položky prázdná.
  castka numeric(12,2) check (castka is null or castka >= 0),
  mena text not null default 'CZK' check (mena ~ '^[A-Z]{3}$'),
  -- Korunová částka: skutečná z výpisu, nebo přepočtená kurzem. Po zápisu se sama nemění.
  castka_czk numeric(12,2) check (castka_czk is null or castka_czk >= 0),
  kurz numeric(14,6) check (kurz is null or kurz > 0),
  kurz_zdroj text check (kurz_zdroj in ('czk', 'banka', 'cnb', 'rucne')),
  -- Den, ke kterému kurz platí (u ČNB den vyhlášení lístku, ne den úhrady).
  kurz_datum date,
  doklad_prijat date,
  uhrazeno date,
  obdobi_od date not null,
  obdobi_do date not null,
  rozpocitat boolean not null default false,
  service_id uuid references public.services(id) on delete set null,
  dph_rezim text not null default 'bez_dph' check (dph_rezim in ('bez_dph', 'vcetne_dph', 'reverse_charge', 'osvobozeno')),
  dph_sazba numeric(5,2) check (dph_sazba is null or dph_sazba between 0 and 100),
  poznamka text check (poznamka is null or length(poznamka) <= 2000),
  -- Cesta k dokladu v soukromém úložišti (zatím nepoužito – návrh v docs/OWNER_2.md).
  doklad_cesta text check (doklad_cesta is null or length(doklad_cesta) <= 500),
  -- Důvod poslední opravy uhrazeného nákladu (povinný při opravě, jde do auditu).
  oprava_duvod text check (oprava_duvod is null or length(oprava_duvod) <= 500),
  -- Idempotence rychlého přidání: stejný klíč = stejný náklad (dvojklik, opakování po chybě sítě).
  klic text unique check (klic is null or length(klic) between 8 and 100),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  check (obdobi_do >= obdobi_od),
  check (stav <> 'uhrazeny' or (uhrazeno is not null and castka_czk is not null and castka is not null)),
  check (mena = 'CZK' or castka_czk is null or (kurz_zdroj is not null and kurz_zdroj <> 'czk')),
  check (mena <> 'CZK' or kurz_zdroj is null or kurz_zdroj = 'czk')
);
-- Jedna očekávaná položka na šablonu a období (i stornovaná – storno se znovu nevytvoří).
create unique index if not exists naklady_pravidelny_obdobi on public.naklady (pravidelny_id, obdobi_od) where pravidelny_id is not null;
create index if not exists naklady_uhrazeno_idx on public.naklady (uhrazeno) where stav = 'uhrazeny';
create index if not exists naklady_obdobi_idx on public.naklady (obdobi_od, obdobi_do) where stav <> 'storno';
create index if not exists naklady_servis_idx on public.naklady (service_id) where service_id is not null;

create table if not exists public.naklady_audit (
  id bigint generated always as identity primary key,
  naklad_id uuid not null,
  at timestamptz not null default now(),
  kdo uuid,
  akce text not null check (akce in ('vytvoren', 'zmenen', 'uhrazen', 'stornovan', 'opraven')),
  puvodni jsonb,
  nove jsonb,
  duvod text
);
create index if not exists naklady_audit_naklad on public.naklady_audit (naklad_id, at desc);

-- ── Jednotkové sazby pro odhad přímých nákladů servisu ─────────────────────
create table if not exists public.naklady_sazby (
  klic text not null check (klic in ('sms_odchozi_segment', 'sms_prichozi_segment', 'telefonni_cislo_mesic', 'uloziste_gb_mesic')),
  platnost_od date not null,
  cena numeric(14,6) not null check (cena >= 0),
  mena text not null default 'CZK' check (mena ~ '^[A-Z]{3}$'),
  -- Kurz pro přepočet odhadu (ruční, zdokumentovaný); u CZK 1.
  kurz_czk numeric(14,6) not null default 1 check (kurz_czk > 0),
  zdroj text check (zdroj is null or length(zdroj) <= 300),
  updated_at timestamptz not null default now(),
  primary key (klic, platnost_od)
);
comment on table public.naklady_sazby is 'Jednotkové ceny dodavatelů pro ODHAD přímých nákladů servisů (ne doložené náklady).';

-- ── Pravidla změn: oprava uhrazeného jen s důvodem, audit každé změny ──────
create or replace function public._naklady_pred_zmenou()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' and old.stav = 'uhrazeny' and (
       new.castka is distinct from old.castka or new.castka_czk is distinct from old.castka_czk or new.mena is distinct from old.mena
    or new.kurz is distinct from old.kurz or new.uhrazeno is distinct from old.uhrazeno or new.obdobi_od is distinct from old.obdobi_od
    or new.obdobi_do is distinct from old.obdobi_do or new.kategorie_id is distinct from old.kategorie_id or new.service_id is distinct from old.service_id
    or new.stav is distinct from old.stav or new.rozpocitat is distinct from old.rozpocitat)
     and (new.oprava_duvod is null or btrim(new.oprava_duvod) = '' or new.oprava_duvod is not distinct from old.oprava_duvod) then
    raise exception 'Oprava uhrazeného nákladu potřebuje důvod (oprava_duvod).' using errcode = '22023';
  end if;
  return new;
end $$;

create or replace function public._naklady_audit()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_akce text;
begin
  if tg_op = 'INSERT' then v_akce := 'vytvoren';
  elsif new.stav = 'storno' and old.stav <> 'storno' then v_akce := 'stornovan';
  elsif new.stav = 'uhrazeny' and old.stav <> 'uhrazeny' then v_akce := 'uhrazen';
  elsif old.stav = 'uhrazeny' then v_akce := 'opraven';
  else v_akce := 'zmenen'; end if;
  insert into public.naklady_audit (naklad_id, kdo, akce, puvodni, nove, duvod)
  values (new.id, auth.uid(), v_akce, case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new),
          case when tg_op = 'UPDATE' and new.oprava_duvod is distinct from old.oprava_duvod then new.oprava_duvod end);
  return null;
end $$;

drop trigger if exists naklady_pred_zmenou on public.naklady;
create trigger naklady_pred_zmenou before insert or update on public.naklady for each row execute function public._naklady_pred_zmenou();
drop trigger if exists naklady_audit on public.naklady;
create trigger naklady_audit after insert or update on public.naklady for each row execute function public._naklady_audit();
drop trigger if exists naklady_pravidelne_zmena on public.naklady_pravidelne;
create or replace function public._naklady_pravidelne_zmena() returns trigger language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end $$;
create trigger naklady_pravidelne_zmena before update on public.naklady_pravidelne for each row execute function public._naklady_pravidelne_zmena();

-- ── RLS: jen majitel aplikace, žádné mazání ────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['naklady_kategorie', 'naklady_dodavatele', 'naklady_pravidelne', 'naklady', 'naklady_sazby'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_root', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.je_root_owner()) with check (public.je_root_owner())', t || '_root', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke delete, truncate on public.%I from authenticated', t);
    execute format('grant select, insert, update on public.%I to authenticated', t);
  end loop;
end $$;
-- naklady_sazby jde opravit i smazáním chybně zadané sazby (není to finanční doklad).
grant delete on public.naklady_sazby to authenticated;

alter table public.naklady_audit enable row level security;
drop policy if exists naklady_audit_root on public.naklady_audit;
create policy naklady_audit_root on public.naklady_audit for select to authenticated using (public.je_root_owner());
revoke all on public.naklady_audit from anon, authenticated;
grant select on public.naklady_audit to authenticated;

-- ── Očekávané položky z šablon ─────────────────────────────────────────────
create or replace function public.naklady_pripravit_ocekavane(p_do date default (current_date + 31))
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_den date;
  v_mesicu integer;
  v_od date;
  v_vytvoreno integer := 0;
  v_kol integer;
  v_id uuid;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if p_do > current_date + 400 then raise exception 'Nejvýš rok dopředu.' using errcode = '22023'; end if;
  for r in select * from public.naklady_pravidelne where aktivni and dalsi_platba <= p_do for update loop
    v_mesicu := case r.perioda when 'mesic' then 1 when 'ctvrtleti' then 3 else 12 end;
    v_den := r.dalsi_platba;
    v_kol := 0;
    while v_den <= p_do and v_kol < 60 loop
      v_od := date_trunc('month', v_den)::date;
      insert into public.naklady (pravidelny_id, dodavatel_id, kategorie_id, nazev, popis, druh, stav, castka, mena,
        obdobi_od, obdobi_do, rozpocitat, service_id, dph_rezim, dph_sazba, poznamka, created_by)
      values (r.id, r.dodavatel_id, r.kategorie_id, r.nazev, r.popis, 'pravidelny', 'ocekavany',
        case when r.druh_castky = 'pevna' then r.castka end, r.mena,
        v_od, (v_od + make_interval(months => v_mesicu) - interval '1 day')::date, r.rozpocitat, r.service_id, r.dph_rezim, r.dph_sazba,
        case when r.druh_castky = 'variabilni' then 'Variabilní částka – doplňte skutečnost.' end, auth.uid())
      on conflict (pravidelny_id, obdobi_od) where pravidelny_id is not null do nothing
      returning id into v_id;
      if v_id is not null then v_vytvoreno := v_vytvoreno + 1; v_id := null; end if;
      v_den := (v_den + make_interval(months => v_mesicu))::date;
      v_kol := v_kol + 1;
    end loop;
    update public.naklady_pravidelne set dalsi_platba = v_den where id = r.id;
  end loop;
  return v_vytvoreno;
end $$;
revoke all on function public.naklady_pripravit_ocekavane(date) from public, anon;
grant execute on function public.naklady_pripravit_ocekavane(date) to authenticated;
comment on function public.naklady_pripravit_ocekavane(date) is
  'Z aktivních šablon vytvoří OČEKÁVANÉ náklady do data p_do (idempotentně) a posune další platbu. Nic neplatí.';
