-- Více firem – automatické přiřazení firmy na zakázku podle pravidel
-- ============================================================================
--
-- Servis může rozdělovat zakázky mezi několik firem (IČO), aby
-- žádná nepřekročila limit plátce DPH. Dosud se firma na zakázce volila jen
-- ručně (a klient ji při příjmu předvyplnil podle pravidel v configu, která
-- nikdo nepoužíval – v produkci 0 servisů). Teď o firmě rozhoduje server:
--
--   * firmy_pravidla – seřazený seznam „podmínky → firma“, první shoda
--     vyhrává. Podmínky v jednom pravidle platí zároveň (A a B): pobočky,
--     konkrétní zákazníci, jen B2B zákazník, druh zařízení (kategorie nebo
--     skupina, např. „Apple“, „Dyson na 230 V“), způsob předání (osobně /
--     poštou / kurýrem). Prázdná podmínka = nehraje roli.
--   * firmy_prirazeni – nastavení servisu: zapnuto, platí od (den, starší
--     zakázky se nemění), výchozí firma (null = hlavní firma), když žádné
--     pravidlo nesedí. Bez řádku se nic neděje – servis bez pravidel nepozná
--     žádnou změnu.
--   * tickets.firma_rucne – firmu vybral člověk; pravidla ji pak nemění.
--     tickets.firma_pravidlo_id – které pravidlo firmu určilo (null =
--     výchozí firma nebo ručně), jen pro vysvětlení v detailu zakázky.
--   * Trigger na tickets: při vzniku zakázky (ruční příjem, objednávka
--     z webu, rezervace, import – všechno jde přes insert) a při změně
--     údajů, na kterých pravidla stojí (pobočka, zákazník, zařízení, způsob
--     předání), dokud zakázka nemá doklad: fakturu, podpis převzetí nebo
--     souhlas se zakázkovým listem z webu. Ruční změna firma_id = ručně.
--   * web_objednavky.firma_id – objednávka z webu dostane firmu hned při
--     vzniku (zákazník na webu odsouhlasil zakázkový list té firmy) a při
--     převodu na zakázku se firma přenese spolu se souhlasem.
--   * customers.b2b – příznak B2B na kartě zákazníka. Za B2B se považuje
--     i zákazník, který má „B2B“ ve jméně nebo firmě (dosavadní zvyk servisů,
--     např. „Velkoodběr (B2B)“) – migrace data nemění.
--   * Kategorie zařízení (zarizeni_kategorie) – z textu zařízení na zakázce.
--     Stejná pravidla (regulární výrazy ve stejném pořadí) má TypeScript
--     v supabase/functions/_shared/kategorieZarizeni.ts; shodu hlídá test
--     src/lib/kategorieZarizeni.test.ts (čte tuto migraci) a společné
--     případy supabase/tests/firmy_pravidla_pripady.json (vitest i SQL test).
--   * firmy_pravidla_odhad – kolik zakázek a Kč by pravidla přiřadila za
--     posledních 12 měsíců (jen přehled pro hlídání limitu DPH).
--
-- Jen aditivní: nové tabulky, sloupce, funkce a triggery. Čte člen servisu,
-- mění jen majitel a správce (is_owner_or_admin) – stejně jako tabulka firmy.
-- ============================================================================

-- ── 0) Údaje firmy pro doklady ─────────────────────────────────────────────
-- Zápis v rejstříku (u s.r.o. na faktuře povinný: „zapsaná v OR vedeném KS
-- v …, oddíl C, vložka …“; u fyzické osoby „zapsán v živnostenském
-- rejstříku“) a plátcovství DPH zvlášť pro každou firmu. Neplátce: na
-- dokladu bez DIČ a bez rekapitulace DPH. Texty doplní majitel – migrace
-- je nevyplňuje. Plátcovství stávajících firem = jako servis (beze změny
-- dokladů), nové firmy začínají jako neplátci.
alter table public.firmy add column if not exists zapis_rejstrik text;
alter table public.firmy add column if not exists platce_dph boolean not null default false;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'firmy_zapis_rejstrik_delka') then
    alter table public.firmy add constraint firmy_zapis_rejstrik_delka check (zapis_rejstrik is null or char_length(zapis_rejstrik) <= 300);
  end if;
end $$;
update public.firmy f set platce_dph = true
  from public.services s
 where s.id = f.service_id and s.vat_payer and not f.platce_dph;
comment on column public.firmy.zapis_rejstrik is 'Text zápisu v obchodním / živnostenském rejstříku, tiskne se na dokladech firmy.';
comment on column public.firmy.platce_dph is 'Firma je plátce DPH. false = doklady bez DIČ a bez rekapitulace DPH („Nejsme plátci DPH“).';

-- ── 1) B2B zákazník ─────────────────────────────────────────────────────────
alter table public.customers add column if not exists b2b boolean not null default false;
comment on column public.customers.b2b is
  'Zákazník je firemní (B2B) – pro pravidla přiřazení firmy. Za B2B se bere i „B2B“ ve jméně nebo firmě (zakaznik_je_b2b).';

create or replace function public.zakaznik_je_b2b(p_priznak boolean, p_jmeno text, p_firma text)
returns boolean
language sql
immutable
as $$
  select coalesce(p_priznak, false)
      or coalesce(p_jmeno, '') ~* '(^|[^[:alnum:]])b2b([^[:alnum:]]|$)'
      or coalesce(p_firma, '') ~* '(^|[^[:alnum:]])b2b([^[:alnum:]]|$)';
$$;

-- ── 2) Kategorie zařízení a druh předání ───────────────────────────────────
-- Text bez diakritiky, malými písmeny, s jednou mezerou.
create or replace function public.text_pro_pravidla(p text)
returns text
language sql
immutable
as $$
  select btrim(regexp_replace(lower(translate(coalesce(p, ''),
    'áäčďéěëíňóöřšťúůüýžÁÄČĎÉĚËÍŇÓÖŘŠŤÚŮÜÝŽ',
    'aacdeeeinoorstuuuyzaacdeeeinoorstuuuyz')), '\s+', ' ', 'g'));
$$;

-- Pořadí a výrazy MUSÍ odpovídat KATEGORIE_DYSON / KATEGORIE_APPLE
-- v supabase/functions/_shared/kategorieZarizeni.ts (hlídá test).
create or replace function public.zarizeni_kategorie_textu(p text)
returns text
language plpgsql
immutable
as $$
declare
  t text := public.text_pro_pravidla(p);
  r record;
begin
  if t = '' then return null; end if;
  if t ~ 'dyson|airwrap|supersonic|corrale|airstrait|gen ?5|wash ?g1' then
    for r in
      select * from (values
        (1, 'dyson_prislusenstvi', '^(dyson )?(kartac|hubice|nastavec|prislusenstvi|nabijecka|filtr)'),
        (2, 'dyson_airwrap', 'airwrap|(^|[^a-z0-9])hs0[15]([^a-z0-9]|$)'),
        (3, 'dyson_supersonic', 'supersonic|(^|[^a-z0-9])hd[0-9]{2}([^a-z0-9]|$)'),
        (4, 'dyson_zehlicka', 'corrale|airstrait|zehlick|(^|[^a-z0-9])(hs03|ht01)([^a-z0-9]|$)'),
        (5, 'dyson_washg1', 'wash ?g1|(^|[^a-z0-9])wr0[0-9]([^a-z0-9]|$)'),
        (6, 'dyson_cisticka', 'cistick|ventilator|zvlhcovac|purifier|humidif|pure (cool|hot)|hot ?\+ ?cool|big ?\+ ?quiet|(^|[^a-z0-9])(tp|hp|ph|bp|dp|am)[0-9]{1,2}[a-z]?([^a-z0-9]|$)'),
        (7, 'dyson_robot', '(^|[^a-z0-9])360([^a-z0-9]|$)|robot|vis nav'),
        (8, 'dyson_starsi_baterie', '(^|[^a-z0-9])dc ?(16|30|31|34|35|43|44|45|56|57|58|59|61|62|74)([^a-z0-9]|$)'),
        (9, 'dyson_starsi', '(^|[^a-z0-9])dc ?[0-9]{2}|(^|[^a-z0-9])dc modely|(^|[^a-z0-9])(big |small |light )?ball([^a-z0-9]|$)|cinetic|(^|[^a-z0-9])(cy|up)[0-9]{2}'),
        (10, 'dyson_tycovy', '(^|[^a-z0-9])v ?[0-9]{1,2}([^a-z0-9]|$)|gen ?5|digital slim|omni.?glide|outsize|(^|[^a-z0-9])micro([^a-z0-9]|$)|submarine|detect|(^|[^a-z0-9])sv[0-9]{2}|absolute|animal|motorhead|fluffy|cyclone')
      ) v(poradi, kod, vzor) order by poradi
    loop
      if t ~ r.vzor then return r.kod; end if;
    end loop;
    return 'dyson_neurceno';
  end if;
  for r in
    select * from (values
      (1, 'apple_iphone', 'iphone'),
      (2, 'apple_ipad', 'ipad'),
      (3, 'apple_mac', 'macbook|imac|mac ?mini|mac ?pro|mac ?studio|(^|[^a-z0-9])mac([^a-z0-9]|$)'),
      (4, 'apple_airpods', 'airpods'),
      (5, 'apple_watch', '(apple|applw) ?watch|iwatch|(^|[^a-z0-9])watch (series|se|ultra)'),
      (6, 'apple_ostatni', '(^|[^a-z0-9])(apple|ipod)([^a-z0-9]|$)|homepod')
    ) v(poradi, kod, vzor) order by poradi
  loop
    if t ~ r.vzor then return r.kod; end if;
  end loop;
  return null;
end;
$$;

-- Kategorie zakázky: nejdřív pole zařízení, a když z nich nic konkrétního
-- nevyjde (prázdný popisek, „Jiný model Dyson“), název zakázky – starší
-- zakázky mají zařízení jen v názvu („Dyson Dyson V15“).
create or replace function public.zarizeni_kategorie(p_brand text, p_model text, p_label text, p_type text, p_title text)
returns text
language plpgsql
immutable
as $$
declare
  k text := public.zarizeni_kategorie_textu(concat_ws(' ', p_brand, p_model, p_label, p_type));
  kt text;
begin
  if k is null or k in ('dyson_neurceno', 'apple_ostatni') then
    kt := public.zarizeni_kategorie_textu(p_title);
    if kt is not null and (k is null or kt not in ('dyson_neurceno', 'apple_ostatni')) then k := kt; end if;
  end if;
  return coalesce(k, 'ostatni');
end;
$$;

-- Neurčené zařízení: Dyson bez řady, nebo jen „Ostatní“ / „Jiné“ bez značky
-- a modelu. Musí odpovídat zarizeniNeurcene v kategorieZarizeni.ts.
create or replace function public.zarizeni_neurcene(p_brand text, p_model text, p_label text, p_type text, p_title text)
returns boolean
language plpgsql
immutable
as $$
declare
  k text := public.zarizeni_kategorie(p_brand, p_model, p_label, p_type, p_title);
  pole text := btrim(concat_ws(' ', nullif(p_brand, ''), nullif(p_model, ''), nullif(p_label, ''), nullif(p_type, '')));
  t text;
begin
  if k = 'dyson_neurceno' then return true; end if;
  if k <> 'ostatni' then return false; end if;
  t := public.text_pro_pravidla(coalesce(nullif(pole, ''), p_title, ''));
  t := regexp_replace(t, '\m(ostatni|jine|jiny|jina|zarizeni|nezname|neurceno|neuvedeno)\M', '', 'g');
  return regexp_replace(t, '[^a-z0-9]', '', 'g') = '';
end;
$$;

-- Kategorie + skupiny, do kterých patří (podmínka pravidla může být obojí).
-- Musí odpovídat SKUPINY_KATEGORII v kategorieZarizeni.ts.
create or replace function public.zarizeni_skupiny(p_kategorie text)
returns text[]
language sql
immutable
as $$
  select case
    when p_kategorie like 'apple\_%' then array[p_kategorie, 'apple']
    when p_kategorie in ('dyson_airwrap', 'dyson_supersonic', 'dyson_zehlicka', 'dyson_cisticka', 'dyson_starsi')
      then array[p_kategorie, 'dyson_230v', 'dyson']
    when p_kategorie in ('dyson_tycovy', 'dyson_washg1', 'dyson_robot', 'dyson_starsi_baterie')
      then array[p_kategorie, 'dyson_baterie', 'dyson']
    when p_kategorie like 'dyson\_%' then array[p_kategorie, 'dyson']
    else array[coalesce(p_kategorie, 'ostatni')]
  end;
$$;

create or replace function public.zarizeni_kody()
returns text[]
language sql
immutable
as $$
  select array[
    'apple', 'apple_iphone', 'apple_ipad', 'apple_mac', 'apple_airpods', 'apple_watch', 'apple_ostatni',
    'dyson', 'dyson_230v', 'dyson_baterie',
    'dyson_tycovy', 'dyson_washg1', 'dyson_robot', 'dyson_starsi_baterie',
    'dyson_airwrap', 'dyson_supersonic', 'dyson_zehlicka', 'dyson_cisticka', 'dyson_starsi',
    'dyson_prislusenstvi', 'dyson_neurceno', 'ostatni'
  ];
$$;

-- Druh předání z textu na zakázce – stejně jako druhPredani()
-- v supabase/functions/_shared/zpusobPredani.ts (automatizace).
create or replace function public.druh_predani(p text)
returns text
language plpgsql
immutable
as $$
declare
  t text := public.text_pro_pravidla(p);
begin
  if t = '' then return 'osobne'; end if;
  if t ~ '^osobn' then return 'osobne'; end if;
  if t ~ '^(postou|posta|postovn|zasilk|balik)' then return 'posta'; end if;
  if t ~ 'kuryr|courier' then return 'kuryr'; end if;
  if t ~ '(^|[^a-z])post(a|ou|ovn|e|y|u([^a-z0-9_]|$))|zasilk|balik|(^|[^a-z0-9_])(dpd|ppl|gls|dhl|ups|fedex|wedo)([^a-z0-9_]|$)' then return 'posta'; end if;
  return 'osobne';
end;
$$;

-- ── 3) Tabulky pravidel ─────────────────────────────────────────────────────
create table if not exists public.firmy_prirazeni (
  service_id uuid primary key references public.services(id) on delete cascade,
  zapnuto boolean not null default true,
  -- Od kterého dne (podle data vzniku zakázky, Europe/Prague) pravidla platí.
  platne_od date not null,
  -- Firma, když žádné pravidlo nesedí; null = hlavní firma.
  vychozi_firma_id uuid references public.firmy(id) on delete restrict,
  updated_at timestamptz not null default now()
);
comment on table public.firmy_prirazeni is
  'Automatické přiřazení firmy na zakázky: zapnuto, platí od, výchozí firma (null = hlavní). Bez řádku se firma přiřazuje jen ručně.';

create table if not exists public.firmy_pravidla (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete cascade,
  poradi integer not null default 0,
  nazev text check (nazev is null or length(nazev) <= 120),
  aktivni boolean not null default true,
  -- Podmínky (prázdné pole = nehraje roli; všechny zadané platí zároveň).
  pobocky uuid[] not null default '{}',
  zakaznici uuid[] not null default '{}' check (cardinality(zakaznici) <= 50),
  jen_b2b boolean not null default false,
  zarizeni text[] not null default '{}' check (zarizeni <@ public.zarizeni_kody()),
  predani text[] not null default '{}' check (predani <@ array['osobne', 'posta', 'kuryr']),
  -- Výsledek: firma (null = hlavní firma).
  firma_id uuid references public.firmy(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists firmy_pravidla_service_idx on public.firmy_pravidla (service_id, poradi);
comment on table public.firmy_pravidla is
  'Pravidla přiřazení firmy na zakázku: seřazená, první shoda vyhrává. Podmínky v pravidle platí zároveň.';

-- Pobočky, zákazníci a firmy pravidla musí být z téhož servisu.
create or replace function public.firmy_pravidla_kontrola()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_firma uuid;
begin
  if tg_table_name = 'firmy_pravidla' then
    v_firma := new.firma_id;
    if exists (select 1 from unnest(new.pobocky) b(id)
               where not exists (select 1 from public.branches x where x.id = b.id and x.service_id = new.service_id)) then
      raise exception 'Pobočka nepatří tomuto servisu.' using errcode = '23503';
    end if;
    if exists (select 1 from unnest(new.zakaznici) c(id)
               where not exists (select 1 from public.customers x where x.id = c.id and x.service_id = new.service_id)) then
      raise exception 'Zákazník nepatří tomuto servisu.' using errcode = '23503';
    end if;
  else
    v_firma := new.vychozi_firma_id;
  end if;
  if v_firma is not null and not exists (select 1 from public.firmy f where f.id = v_firma and f.service_id = new.service_id) then
    raise exception 'Firma nepatří tomuto servisu.' using errcode = '23503';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists firmy_pravidla_kontrola on public.firmy_pravidla;
create trigger firmy_pravidla_kontrola before insert or update on public.firmy_pravidla
  for each row execute function public.firmy_pravidla_kontrola();
drop trigger if exists firmy_prirazeni_kontrola on public.firmy_prirazeni;
create trigger firmy_prirazeni_kontrola before insert or update on public.firmy_prirazeni
  for each row execute function public.firmy_pravidla_kontrola();

-- Zápisová brána tarifů (servis jen pro čtení nezapisuje), jako u ostatních tabulek.
drop trigger if exists trg_brana_zapisu on public.firmy_pravidla;
create trigger trg_brana_zapisu before insert or update or delete on public.firmy_pravidla
  for each row execute function public._brana_zapisu();
drop trigger if exists trg_brana_zapisu on public.firmy_prirazeni;
create trigger trg_brana_zapisu before insert or update or delete on public.firmy_prirazeni
  for each row execute function public._brana_zapisu();

-- RLS: čte člen servisu, mění majitel a správce. Hradba jako u firmy.
alter table public.firmy_pravidla enable row level security;
alter table public.firmy_prirazeni enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array['firmy_pravidla', 'firmy_prirazeni'] loop
    execute format('drop policy if exists %1$s_cte_clen on public.%1$s', t);
    execute format('create policy %1$s_cte_clen on public.%1$s for select to authenticated
      using (exists (select 1 from public.service_memberships m where m.service_id = %1$s.service_id and m.user_id = (select auth.uid())))', t);
    execute format('drop policy if exists %1$s_vklada_spravce on public.%1$s', t);
    execute format('create policy %1$s_vklada_spravce on public.%1$s for insert to authenticated
      with check (public.is_owner_or_admin(service_id))', t);
    execute format('drop policy if exists %1$s_meni_spravce on public.%1$s', t);
    execute format('create policy %1$s_meni_spravce on public.%1$s for update to authenticated
      using (public.is_owner_or_admin(service_id)) with check (public.is_owner_or_admin(service_id))', t);
    execute format('drop policy if exists %1$s_maze_spravce on public.%1$s', t);
    execute format('create policy %1$s_maze_spravce on public.%1$s for delete to authenticated
      using (public.is_owner_or_admin(service_id))', t);

    execute format('drop policy if exists %1$s_jen_zapnuty_servis on public.%1$s', t);
    execute format('create policy %1$s_jen_zapnuty_servis on public.%1$s as restrictive for select to authenticated
      using (not (service_id = any ((select public.vypnute_servisy())::uuid[])))', t);
    execute format('drop policy if exists %1$s_jen_s_pristupem_vlozeni on public.%1$s', t);
    execute format('create policy %1$s_jen_s_pristupem_vlozeni on public.%1$s as restrictive for insert to authenticated
      with check (service_id = any ((select public.servisy_kde_smim_pracovat())::uuid[]))', t);
    execute format('drop policy if exists %1$s_jen_s_pristupem_zmena on public.%1$s', t);
    execute format('create policy %1$s_jen_s_pristupem_zmena on public.%1$s as restrictive for update to authenticated
      using (service_id = any ((select public.servisy_kde_smim_pracovat())::uuid[])) with check (service_id = any ((select public.servisy_kde_smim_pracovat())::uuid[]))', t);
    execute format('drop policy if exists %1$s_jen_s_pristupem_mazani on public.%1$s', t);
    execute format('create policy %1$s_jen_s_pristupem_mazani on public.%1$s as restrictive for delete to authenticated
      using (service_id = any ((select public.servisy_kde_smim_pracovat())::uuid[]))', t);

    execute format('revoke all on public.%1$s from anon', t);
    execute format('grant select, insert, update, delete on public.%1$s to authenticated', t);
  end loop;
end
$$;

-- ── 4) Výběr firmy ──────────────────────────────────────────────────────────
-- pouzit = false: pravidla nejsou zapnutá nebo den je před „platí od“ –
-- volající pak firmu nemění. Pravidlo s archivovanou firmou nebo s firmou,
-- která v ten den ještě nevystavuje (platna_od), se přeskočí; stejně tak
-- výchozí firma (pak hlavní firma).
create or replace function public.firmy_vyber(
  p_service uuid, p_den date, p_branch uuid, p_customer uuid, p_b2b boolean, p_kategorie text, p_druh text
)
returns table (pouzit boolean, firma_id uuid, pravidlo_id uuid)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  n public.firmy_prirazeni;
  sk text[] := public.zarizeni_skupiny(coalesce(p_kategorie, 'ostatni'));
  v_id uuid;
  v_firma uuid;
begin
  select * into n from public.firmy_prirazeni x where x.service_id = p_service;
  if not found or not n.zapnuto or p_den < n.platne_od then
    return query select false, null::uuid, null::uuid;
    return;
  end if;
  select p.id, p.firma_id into v_id, v_firma
    from public.firmy_pravidla p
    left join public.firmy f on f.id = p.firma_id
   where p.service_id = p_service
     and p.aktivni
     and (p.firma_id is null or (not f.archivovana and (f.platna_od is null or f.platna_od <= p_den)))
     and (cardinality(p.pobocky) = 0 or p_branch = any (p.pobocky))
     and (cardinality(p.zakaznici) = 0 or p_customer = any (p.zakaznici))
     and (not p.jen_b2b or coalesce(p_b2b, false))
     and (cardinality(p.zarizeni) = 0 or p.zarizeni && sk)
     and (cardinality(p.predani) = 0 or coalesce(p_druh, 'osobne') = any (p.predani))
   order by p.poradi, p.created_at, p.id
   limit 1;
  if v_id is not null then
    return query select true, v_firma, v_id;
    return;
  end if;
  select f.id into v_firma from public.firmy f
   where f.id = n.vychozi_firma_id and not f.archivovana and (f.platna_od is null or f.platna_od <= p_den);
  return query select true, v_firma, null::uuid;
end;
$$;
revoke all on function public.firmy_vyber(uuid, date, uuid, uuid, boolean, text, text) from public, anon, authenticated;

-- B2B podle karty zákazníka nebo podle údajů na zakázce/objednávce.
create or replace function public.firmy_je_b2b(p_customer uuid, p_jmeno text, p_firma text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.zakaznik_je_b2b(false, p_jmeno, p_firma)
      or coalesce((select public.zakaznik_je_b2b(c.b2b, c.name, c.company) from public.customers c where c.id = p_customer), false);
$$;
revoke all on function public.firmy_je_b2b(uuid, text, text) from public, anon, authenticated;

-- ── 5) Zakázky ──────────────────────────────────────────────────────────────
alter table public.tickets add column if not exists firma_rucne boolean not null default false;
alter table public.tickets add column if not exists firma_pravidlo_id uuid;
comment on column public.tickets.firma_rucne is
  'Firmu zakázky vybral člověk – pravidla přiřazení (firmy_pravidla) ji nemění.';
comment on column public.tickets.firma_pravidlo_id is
  'Pravidlo, které firmu určilo (firmy_pravidla.id); null = výchozí firma, ručně nebo bez pravidel. Jen pro vysvětlení.';

-- Zakázka už má doklad: fakturu, podpis převzetí nebo souhlas z webu.
create or replace function public.zakazka_ma_doklad(p_ticket uuid, p_podpis timestamptz, p_souhlas jsonb)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_podpis is not null or p_souhlas is not null
      or exists (select 1 from public.invoices i where i.ticket_id = p_ticket and i.deleted_at is null)
      or exists (select 1 from public.invoice_tickets it join public.invoices i on i.id = it.invoice_id
                  where it.ticket_id = p_ticket and i.deleted_at is null);
$$;
revoke all on function public.zakazka_ma_doklad(uuid, timestamptz, jsonb) from public, anon, authenticated;

create or replace function public.tickets_firma_podle_pravidel()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v record;
begin
  -- Firma z objednávky (web_objednavka_prevest): rozhodla pravidla, ne člověk.
  if tg_op = 'UPDATE' and current_setting('app.firma_automaticky', true) is not distinct from new.id::text then
    new.firma_rucne := false;
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- Firma vybraná při příjmu (nebo převzatá z reklamace) je ruční.
    if new.firma_id is not null or new.firma_rucne then
      new.firma_rucne := true;
      new.firma_pravidlo_id := null;
      return new;
    end if;
  else
    -- Člověk změnil firmu: ruční výběr, pravidla ho už nepřepíšou.
    if new.firma_id is distinct from old.firma_id or (new.firma_rucne and not old.firma_rucne) then
      new.firma_rucne := true;
      new.firma_pravidlo_id := null;
      return new;
    end if;
    if new.firma_rucne then
      return new;
    end if;
    -- „Zpět na pravidla“ (firma_rucne true → false) se přepočítá vždy,
    -- jinak jen bez dokladu a jen když se změnilo, na čem pravidla stojí.
    if not (old.firma_rucne and not new.firma_rucne) then
      if public.zakazka_ma_doklad(new.id, new.intake_signed_at, new.intake_consent) then
        return new;
      end if;
      if new.branch_id is not distinct from old.branch_id
         and new.customer_id is not distinct from old.customer_id
         and new.customer_name is not distinct from old.customer_name
         and new.customer_company is not distinct from old.customer_company
         and new.device_label is not distinct from old.device_label
         and new.device_brand is not distinct from old.device_brand
         and new.device_model is not distinct from old.device_model
         and new.device_type is not distinct from old.device_type
         and new.title is not distinct from old.title
         and new.handoff_method is not distinct from old.handoff_method then
        return new;
      end if;
    end if;
  end if;

  select * into v from public.firmy_vyber(
    new.service_id,
    (coalesce(new.created_at, now()) at time zone 'Europe/Prague')::date,
    new.branch_id,
    new.customer_id,
    public.firmy_je_b2b(new.customer_id, new.customer_name, new.customer_company),
    public.zarizeni_kategorie(new.device_brand, new.device_model, new.device_label, new.device_type, new.title),
    public.druh_predani(new.handoff_method)
  );
  if v.pouzit then
    new.firma_id := v.firma_id;
    new.firma_pravidlo_id := v.pravidlo_id;
  end if;
  return new;
end;
$$;
revoke all on function public.tickets_firma_podle_pravidel() from public, anon, authenticated;

-- Jméno „tickets_firma_…“ je abecedně před „tickets_kontrola_firmy“, takže
-- kontrola firmy servisu běží až po přiřazení.
drop trigger if exists tickets_firma_podle_pravidel on public.tickets;
create trigger tickets_firma_podle_pravidel
  before insert or update of branch_id, customer_id, customer_name, customer_company, device_label, device_brand,
    device_model, device_type, title, handoff_method, firma_id, firma_rucne
  on public.tickets
  for each row execute function public.tickets_firma_podle_pravidel();

-- ── 6) Objednávky z webu ────────────────────────────────────────────────────
alter table public.web_objednavky add column if not exists firma_id uuid references public.firmy(id) on delete set null;
alter table public.web_objednavky add column if not exists firma_pravidlo_id uuid;
alter table public.web_objednavky add column if not exists firma_urcena boolean not null default false;
comment on column public.web_objednavky.firma_id is
  'Firma objednávky podle pravidel (firma_urcena = true); zákazník na webu odsouhlasil zakázkový list této firmy. Převod ji přenese na zakázku.';

-- Telefon na tvar phone_norm (+420…), jen pro dohledání karty zákazníka.
create or replace function public.telefon_pro_pravidla(p text)
returns text
language sql
immutable
as $$
  select case
    when d ~ '^00[0-9]{8,15}$' then '+' || substr(d, 3)
    when d ~ '^[0-9]{9}$' then '+420' || d
    when d ~ '^[0-9]{10,15}$' then '+' || d
    else null
  end
  from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') as d) x;
$$;

-- Druh předání objednávky z dopravy tam: bez dopravy nebo „Osobně“ = osobně,
-- kurýr = kurýr, cokoli jiného („DPD“, „Zásilkovna“, „Poštou“) = poštou.
-- Stejně převádí objednávku na zakázku aplikace (predaniZObjednavky).
create or replace function public.druh_predani_objednavky(p_doprava text)
returns text
language sql
immutable
as $$
  select case
    when public.text_pro_pravidla(p_doprava) = '' then 'osobne'
    when public.text_pro_pravidla(p_doprava) ~ '^osobn' then 'osobne'
    when public.text_pro_pravidla(p_doprava) ~ '^(kury|prostrednictvim kury)' then 'kuryr'
    else 'posta'
  end;
$$;

-- Firma pro objednávku z webu (i náhled před odesláním formuláře).
-- Zařízení: text z formuláře + model z ceníku; předání podle dopravy tam
-- (druh_predani_objednavky).
create or replace function public.firmy_pro_objednavku(
  p_service uuid, p_branch uuid, p_zarizeni text, p_model_id uuid, p_doprava text,
  p_telefon text, p_jmeno text, p_firma text, p_den date default null
)
returns table (pouzit boolean, firma_id uuid, pravidlo_id uuid)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_customer uuid;
  v_model text;
  v_tel text := public.telefon_pro_pravidla(p_telefon);
begin
  if v_tel is not null then
    select c.id into v_customer from public.customers c where c.service_id = p_service and c.phone_norm = v_tel limit 1;
  end if;
  if p_model_id is not null then
    select concat_ws(' ', b.name, k.name, m.name) into v_model
      from public.device_models m
      left join public.device_categories k on k.id = m.category_id
      left join public.device_brands b on b.id = k.brand_id
     where m.id = p_model_id and m.service_id = p_service;
  end if;
  return query select * from public.firmy_vyber(
    p_service,
    coalesce(p_den, (now() at time zone 'Europe/Prague')::date),
    p_branch,
    v_customer,
    public.firmy_je_b2b(v_customer, p_jmeno, p_firma),
    public.zarizeni_kategorie(null, null, concat_ws(' ', v_model, p_zarizeni), null, null),
    public.druh_predani_objednavky(p_doprava)
  );
end;
$$;
revoke all on function public.firmy_pro_objednavku(uuid, uuid, text, uuid, text, text, text, text, date) from public, anon, authenticated;
grant execute on function public.firmy_pro_objednavku(uuid, uuid, text, uuid, text, text, text, text, date) to service_role;

create or replace function public.web_objednavky_firma()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v record;
begin
  -- Objednávku zapisuje jen server; firmu určí vždy pravidla. Po převodu
  -- na zakázku se nemění (dál platí firma zakázky).
  if tg_op = 'UPDATE' and (new.ticket_id is not null or new.claim_id is not null) then
    return new;
  end if;
  select * into v from public.firmy_pro_objednavku(
    new.service_id, new.branch_id, new.zarizeni, new.model_id, new.doprava_tam,
    new.zakaznik_telefon, new.zakaznik_jmeno, new.zakaznik_firma,
    (coalesce(new.created_at, now()) at time zone 'Europe/Prague')::date
  );
  new.firma_urcena := coalesce(v.pouzit, false);
  new.firma_id := case when v.pouzit then v.firma_id end;
  new.firma_pravidlo_id := case when v.pouzit then v.pravidlo_id end;
  return new;
end;
$$;
revoke all on function public.web_objednavky_firma() from public, anon, authenticated;

drop trigger if exists web_objednavky_firma on public.web_objednavky;
create trigger web_objednavky_firma
  before insert or update of branch_id, zarizeni, model_id, doprava_tam, zakaznik_telefon, zakaznik_jmeno, zakaznik_firma
  on public.web_objednavky
  for each row execute function public.web_objednavky_firma();

-- Převod objednávky na zakázku: beze změny, navíc přenese firmu objednávky
-- (zákazník na webu odsouhlasil zakázkový list téhle firmy). Ručně vybranou
-- firmu zakázky nepřepíše.
create or replace function public.web_objednavka_prevest(p_id uuid, p_ticket_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_o public.web_objednavky;
  v_t record;
begin
  if v_uid is null then
    raise exception 'Nepřihlášený' using errcode = '42501';
  end if;
  select * into v_o from public.web_objednavky where id = p_id for update;
  if not found then
    raise exception 'Objednávka neexistuje' using errcode = 'P0002';
  end if;
  if not public.has_capability(v_o.service_id, v_uid, 'can_manage_tickets_basic')
     or not (v_o.service_id = any (public.servisy_kde_smim_pracovat()))
     or not public.pobocka_povolena(v_o.service_id, v_o.branch_id) then
    raise exception 'Na převod objednávky nemáte oprávnění' using errcode = '42501';
  end if;
  select id, service_id, branch_id, deleted_at into v_t from public.tickets where id = p_ticket_id;
  if not found or v_t.service_id <> v_o.service_id or v_t.deleted_at is not null then
    raise exception 'Zakázka k objednávce nepatří' using errcode = '42501';
  end if;
  if not public.pobocka_povolena(v_t.service_id, v_t.branch_id) then
    raise exception 'Zakázka je na pobočce, kterou nevidíte' using errcode = '42501';
  end if;
  if v_o.stav not in ('nova', 'na_ceste', 'dorazilo') then
    return false;
  end if;
  update public.web_objednavky
     set stav = 'prevedeno', ticket_id = p_ticket_id, prevedeno_at = now(),
         dorazilo_at = coalesce(dorazilo_at, now())
   where id = p_id;
  -- Firma objednávky na zakázku – jen když ji určila pravidla, zakázka ještě
  -- nemá souhlas ani ručně vybranou firmu.
  if v_o.firma_urcena then
    perform set_config('app.firma_automaticky', p_ticket_id::text, true);
    update public.tickets
       set firma_id = v_o.firma_id, firma_pravidlo_id = v_o.firma_pravidlo_id
     where id = p_ticket_id and intake_consent is null and not firma_rucne
       and firma_id is distinct from v_o.firma_id;
    perform set_config('app.firma_automaticky', '', true);
  end if;
  -- Souhlas z webu na zakázku. Jen když tam ještě žádný není – zakázka
  -- založená z jiné objednávky si svůj nechá.
  if v_o.souhlas is not null then
    perform set_config('app.souhlas_ticket', p_ticket_id::text, true);
    update public.tickets
       set intake_consent = v_o.souhlas || jsonb_build_object(
             'order_id', v_o.id, 'external_id', v_o.externi_cislo, 'source', v_o.zdroj, 'transferred_at', now())
     where id = p_ticket_id and intake_consent is null;
    perform set_config('app.souhlas_ticket', '', true);
  end if;
  perform public.api_webhook_zarad(p_id, 'order.converted');
  return true;
end;
$$;
revoke all on function public.web_objednavka_prevest(uuid, uuid) from public, anon;
grant execute on function public.web_objednavka_prevest(uuid, uuid) to authenticated, service_role;

-- ── 7) Odhad: co by pravidla přiřadila za posledních 12 měsíců ─────────────
-- Vydané zakázky (koncový stav, ne storno, podle data vydání, cena po slevě –
-- stejně jako firmy_obrat), vyhodnocené podle dnešních pravidel bez ohledu
-- na „platí od“ a na ruční výběr. pravidlo_id null = výchozí firma.
create or replace function public.firmy_pravidla_odhad(p_service_id uuid)
returns table (pravidlo_id uuid, firma_id uuid, zakazek bigint, castka numeric, neurceno bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  n public.firmy_prirazeni;
begin
  if not public.is_owner_or_admin(p_service_id) then
    raise exception 'Odhad vidí jen majitel nebo správce servisu.' using errcode = '42501';
  end if;
  select * into n from public.firmy_prirazeni x where x.service_id = p_service_id;
  return query
  with zakazky as (
    select t.*, public.provize_cena(t.performed_repairs, t.discount_type, t.discount_value, '{}'::text[]) as cena
      from public.tickets t
      join public.service_statuses st on st.service_id = t.service_id and st.key = t.status
     where t.service_id = p_service_id
       and t.deleted_at is null
       and st.is_final
       and not public.stav_je_storno(st.key, st.label)
       and t.completed_at >= now() - interval '12 months'
  ),
  vyber as (
    select z.cena, p.id as pid, p.firma_id as fid,
           public.zarizeni_neurcene(z.device_brand, z.device_model, z.device_label, z.device_type, z.title) as neurc
      from zakazky z
      left join lateral (
        select p.id, p.firma_id
          from public.firmy_pravidla p
         where p.service_id = p_service_id and p.aktivni
           and (cardinality(p.pobocky) = 0 or z.branch_id = any (p.pobocky))
           and (cardinality(p.zakaznici) = 0 or z.customer_id = any (p.zakaznici))
           and (not p.jen_b2b or public.firmy_je_b2b(z.customer_id, z.customer_name, z.customer_company))
           and (cardinality(p.zarizeni) = 0 or p.zarizeni && public.zarizeni_skupiny(
                 public.zarizeni_kategorie(z.device_brand, z.device_model, z.device_label, z.device_type, z.title)))
           and (cardinality(p.predani) = 0 or public.druh_predani(z.handoff_method) = any (p.predani))
         order by p.poradi, p.created_at, p.id
         limit 1
      ) p on true
  )
  select v.pid, case when v.pid is null then n.vychozi_firma_id else v.fid end, count(*)::bigint, round(sum(v.cena), 2),
         count(*) filter (where v.neurc)::bigint
    from vyber v
   group by v.pid, case when v.pid is null then n.vychozi_firma_id else v.fid end;
end;
$$;
revoke all on function public.firmy_pravidla_odhad(uuid) from public, anon;
grant execute on function public.firmy_pravidla_odhad(uuid) to authenticated;
comment on function public.firmy_pravidla_odhad(uuid) is
  'Více firem: kolik vydaných zakázek a Kč za posledních 12 měsíců by připadlo na jednotlivá pravidla (jen přehled). Majitel a správce.';

-- Skutečnost: kolik zakázek od „platí od“ skončilo ve výchozí firmě (žádné
-- pravidlo nesedělo, firma nebyla vybraná ručně) a kolik z nich mělo
-- neurčené zařízení („Ostatní“ bez značky) – ty stojí za doplnění.
create or replace function public.firmy_vychozi_prehled(p_service_id uuid)
returns table (od date, zakazek bigint, neurceno bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  n public.firmy_prirazeni;
begin
  if not public.is_owner_or_admin(p_service_id) then
    raise exception 'Přehled vidí jen majitel nebo správce servisu.' using errcode = '42501';
  end if;
  select * into n from public.firmy_prirazeni x where x.service_id = p_service_id;
  if not found then return; end if;
  return query
  select n.platne_od, count(*)::bigint,
         count(*) filter (where public.zarizeni_neurcene(t.device_brand, t.device_model, t.device_label, t.device_type, t.title))::bigint
    from public.tickets t
   where t.service_id = p_service_id
     and t.deleted_at is null
     and not t.firma_rucne
     and t.firma_pravidlo_id is null
     and (t.created_at at time zone 'Europe/Prague')::date >= n.platne_od;
end;
$$;
revoke all on function public.firmy_vychozi_prehled(uuid) from public, anon;
grant execute on function public.firmy_vychozi_prehled(uuid) to authenticated;

-- Realtime pro Nastavení.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'firmy_pravidla') then
      execute 'alter publication supabase_realtime add table public.firmy_pravidla';
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'firmy_prirazeni') then
      execute 'alter publication supabase_realtime add table public.firmy_prirazeni';
    end if;
  end if;
end
$$;
-- Tabulky v Realtime vyžadují MFA stejně jako ostatní (mfa_na_serveru).
select public._mfa_politika('public.firmy_pravidla');
select public._mfa_politika('public.firmy_prirazeni');
