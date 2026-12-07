-- ════════════════════════════════════════════════════════════════════════
-- Tarify a doplňky – finální obchodní nastavení (zadání 7. 12. 2026)
-- ════════════════════════════════════════════════════════════════════════
--
-- Ceny tarifů se nemění (Starter 590, Business 1 490, Enterprise 2 490 Kč,
-- roční sleva jobi_fakturace.sleva_rocni_pct). Nově:
--
--   DOPLŇKY (platby_nastaveni.doplnky, jen ty, které tarif nemá v ceně)
--     web     Jobi Web            199 Kč  Starter       (Business, Enterprise v ceně)
--     ucetni  Účetní integrace    199 Kč  Starter       (Business, Enterprise v ceně)
--     api     API a webhooky      490 Kč  Business      (Enterprise v ceně)
--   Pobočka 490 Kč (Business, Enterprise) beze změny. Balíček 100 SMS segmentů
--   zdražuje z 199 na 249 Kč (všechny tarify; v ceně dál Business 300 a
--   Enterprise 600). Platí pro nové výpočty ceny – uložené ceny servisů
--   (platby_nastaveni.cena_mesicne, individuální podmínky) migrace nemění.
--   Doplněk v ceně tarifu se nikdy neúčtuje – trigger ho z doplnky vyřadí.
--   doplnky_zdarma: doplněk poskytnutý zdarma majitelem aplikace.
--
--   NOVÉ NÁROKY
--     web_formulare   formulář „Pošlete nám zařízení“ (public-order-form)
--     web_cenik       ceník oprav na webu (public-catalog, embed)
--     rezervace_ceny  rezervace s výběrem opravy a ceny (public-catalog, public-booking)
--     tym             týmový chat, odměny, PIN, pokročilá oprávnění
--     vice_ico        víc firem (IČO) v jednom servisu
--     pdf_reporty     automatické PDF reporty statistik
--   api_catalog / api_inventory zůstávají jen API (tokeny, zápis, objednávky,
--   webhooky, veřejné čtení skladu). Veřejné čtení ceníku pustí kterýkoli
--   z web_cenik / rezervace_ceny / api_catalog – jsou to stejná veřejně
--   publikovaná data (docs/TARIFY_DOPLNKY.md, „Limit oddělení“).
--
--   ZKUŠEBNÍ OBDOBÍ: vše kromě sms a consolidated (i Jobi Web, účetní, API, tým).
--
-- EXISTUJÍCÍ SERVISY NIC NEZTRATÍ:
--   - kdo má api_catalog, dostane web_formulare, web_cenik, rezervace_ceny
--     se stejnou platností a zdrojem (dosud je pokrýval api_catalog),
--   - kdo má access, dostane tym, vice_ico, pdf_reporty se stejnou platností
--     a zdrojem (dosud byly ve všech tarifech bez nároku),
--   - zdroj faktura/stripe se přenáší jako rucne se STEJNÝM koncem platnosti
--     (dočasný nárok nezůstane trvalý; faktura ho jinak nezná),
--   - pojistka na konci: když by kterýkoli dosud platný nárok přestal platit,
--     celá migrace se zruší.
-- Nic se nemaže. Ceny ani individuální ceny (platby_nastaveni.cena_mesicne) se nemění.

-- ── 1. Doplňky u předplatného ───────────────────────────────────────────────
alter table public.platby_nastaveni add column if not exists doplnky text[] not null default '{}';
alter table public.platby_nastaveni add column if not exists doplnky_zdarma text[] not null default '{}';
alter table public.platby_nastaveni drop constraint if exists platby_nastaveni_doplnky_check;
alter table public.platby_nastaveni add constraint platby_nastaveni_doplnky_check
  check (doplnky <@ array['web', 'ucetni', 'api']::text[] and doplnky_zdarma <@ doplnky);
comment on column public.platby_nastaveni.doplnky is
  'Dokoupené doplňky: web (Jobi Web), ucetni (iDoklad, Fakturoid), api (API a webhooky). Jen ty, které tarif nemá v ceně (hlídá trigger).';
comment on column public.platby_nastaveni.doplnky_zdarma is
  'Doplňky poskytnuté zdarma majitelem aplikace (podmnožina doplnky). Nároky dávají, cenu nezvyšují.';

-- Ceník doplňků – stejně jako DOPLNKY v src/lib/cenik.ts a web/kalkulacka.js.
create or replace function public.jobi_doplnek_cena(p_doplnek text)
returns numeric language sql immutable
as $$ select case p_doplnek when 'web' then 199 when 'ucetni' then 199 when 'api' then 490 else 0 end::numeric $$;

create or replace function public.jobi_doplnek_nazev(p_doplnek text)
returns text language sql immutable
as $$ select case p_doplnek when 'web' then 'Jobi Web' when 'ucetni' then 'účetní integrace' when 'api' then 'API a webhooky' end $$;

-- Ke kterému tarifu se doplněk dokupuje.
create or replace function public.jobi_doplnek_dostupny(p_tarif text, p_doplnek text)
returns boolean language sql immutable
as $$ select (p_doplnek in ('web', 'ucetni') and p_tarif = 'starter') or (p_doplnek = 'api' and p_tarif = 'business') $$;

-- Který tarif ho má v ceně.
create or replace function public.jobi_doplnek_v_cene(p_tarif text, p_doplnek text)
returns boolean language sql immutable
as $$ select (p_doplnek in ('web', 'ucetni') and p_tarif in ('business', 'enterprise')) or (p_doplnek = 'api' and p_tarif = 'enterprise') $$;

-- Jen doplňky, které se k tarifu dokupují; seřazené, bez duplicit.
create or replace function public.jobi_doplnky_normalizuj(p_tarif text, p_doplnky text[])
returns text[] language sql immutable
as $$
  select coalesce(array_agg(distinct d order by d), '{}'::text[])
    from unnest(coalesce(p_doplnky, '{}'::text[])) d
   where public.jobi_doplnek_dostupny(p_tarif, d)
$$;

-- Trigger: doplněk v ceně tarifu (nebo k tarifu nedostupný – po změně tarifu)
-- se z předplatného vyřadí, aby se nikdy neúčtoval podruhé.
create or replace function public.platby_nastaveni_doplnky()
returns trigger language plpgsql
as $$
begin
  if exists (select 1 from unnest(coalesce(new.doplnky, '{}') || coalesce(new.doplnky_zdarma, '{}')) d where d not in ('web', 'ucetni', 'api')) then
    raise exception 'Neznámý doplněk (platby_nastaveni_doplnky_check).' using errcode = '23514';
  end if;
  new.doplnky := public.jobi_doplnky_normalizuj(new.tarif, new.doplnky);
  new.doplnky_zdarma := coalesce((
    select array_agg(distinct d order by d) from unnest(coalesce(new.doplnky_zdarma, '{}'::text[])) d where d = any (new.doplnky)
  ), '{}'::text[]);
  return new;
end;
$$;
drop trigger if exists trg_platby_nastaveni_doplnky on public.platby_nastaveni;
create trigger trg_platby_nastaveni_doplnky
  before insert or update of tarif, doplnky, doplnky_zdarma on public.platby_nastaveni
  for each row execute function public.platby_nastaveni_doplnky();

-- ── 1b. Limity množství: nejvýš 50 dalších poboček a 20 balíčků SMS ─────────
-- Platí pro každý zápis (žádost servisu i Owner panel). Výš jen s výslovnou
-- individuální výjimkou, kterou nastavuje majitel aplikace (RLS: jen root).
alter table public.platby_nastaveni
  add column if not exists vyjimka_limitu boolean not null default false;
alter table public.platby_nastaveni drop constraint if exists platby_nastaveni_limity_check;
alter table public.platby_nastaveni add constraint platby_nastaveni_limity_check check (
  pobocky_navic >= 0 and sms_balicky >= 0
  and (vyjimka_limitu or (pobocky_navic <= 50 and sms_balicky <= 20))
);
comment on column public.platby_nastaveni.vyjimka_limitu is
  'Individuální výjimka z limitů 50 dalších poboček a 20 SMS balíčků. Nastavuje jen majitel aplikace.';

-- ── 2. Cena předplatného ────────────────────────────────────────────────────
-- Stejně jako cenaMesicne() v src/lib/cenik.ts. Starter pobočky neumí.
create or replace function public.jobi_predplatne_cena(
  p_tarif text, p_pobocky integer default 0, p_sms integer default 0,
  p_doplnky text[] default '{}', p_zdarma text[] default '{}')
returns numeric
language sql
immutable
as $$
  select case when p_tarif in ('starter', 'business', 'enterprise') then
      (case p_tarif when 'starter' then 590 when 'business' then 1490 else 2490 end)
    + case when p_tarif = 'starter' then 0 else 490 * greatest(coalesce(p_pobocky, 0), 0) end
    + 249 * greatest(coalesce(p_sms, 0), 0)
    + coalesce((select sum(public.jobi_doplnek_cena(d))
                  from unnest(public.jobi_doplnky_normalizuj(p_tarif, p_doplnky)) d
                 where not (d = any (coalesce(p_zdarma, '{}'::text[])))), 0)
  else 0 end::numeric;
$$;
grant execute on function public.jobi_predplatne_cena(text, integer, integer, text[], text[]) to authenticated, service_role;

-- Původní podpis zůstává (starší klienti, jiné funkce): tarif bez doplňků.
create or replace function public.jobi_tarif_cena(p_tarif text, p_pobocky integer default 0, p_sms integer default 0)
returns numeric
language sql
immutable
as $$ select public.jobi_predplatne_cena(p_tarif, p_pobocky, p_sms, '{}'::text[], '{}'::text[]) $$;

-- ── 3. Nároky tarifu a doplňků ──────────────────────────────────────────────
-- {modul: kvóta}; null = bez omezení. Stejně jako narokyTarifu() v src/lib/cenik.ts.
create or replace function public.jobi_tarif_naroky(p_tarif text, p_pobocky integer, p_sms integer, p_doplnky text[])
returns jsonb
language sql
immutable
as $$
  with d as (
    select array(
      select x from unnest(public.jobi_doplnky_normalizuj(p_tarif, p_doplnky)) x
      union select x from unnest(array['web', 'ucetni', 'api']) x where public.jobi_doplnek_v_cene(p_tarif, x)
    ) as aktivni
  )
  select case when p_tarif not in ('starter', 'business', 'enterprise') or p_tarif is null then null else
    jsonb_build_object('access', null, 'invoices', null)
    || case p_tarif
         when 'starter' then jsonb_build_object('members', 1)
           || case when coalesce(p_sms, 0) > 0 then jsonb_build_object('sms', 100 * p_sms) else '{}'::jsonb end
         -- members: null = bez omezení; přepočet podle toho smaže limit z dřívější faktury Starteru.
         when 'business' then jsonb_build_object('members', null, 'sms', 300 + 100 * coalesce(p_sms, 0), 'branches', 1 + coalesce(p_pobocky, 0),
           'tym', null, 'vice_ico', null, 'pdf_reporty', null)
         else jsonb_build_object('members', null, 'sms', 600 + 100 * coalesce(p_sms, 0), 'branches', 2 + coalesce(p_pobocky, 0),
           'tym', null, 'vice_ico', null, 'pdf_reporty', null, 'consolidated', null)
       end
    || case when 'web' = any (d.aktivni) then jsonb_build_object('web_formulare', null, 'web_cenik', null, 'rezervace_ceny', null) else '{}'::jsonb end
    || case when 'ucetni' = any (d.aktivni) then jsonb_build_object('accounting', null) else '{}'::jsonb end
    || case when 'api' = any (d.aktivni) then jsonb_build_object('api_catalog', null, 'api_inventory', null) else '{}'::jsonb end
  end
  from d;
$$;

-- Původní podpis (bez doplňků) – jen tarif.
create or replace function public.jobi_tarif_naroky(p_tarif text, p_pobocky integer default 0, p_sms integer default 0)
returns jsonb
language sql
immutable
as $$ select public.jobi_tarif_naroky(p_tarif, p_pobocky, p_sms, '{}'::text[]) $$;

-- Zkušební období: standardní funkce včetně Jobi Webu, účetních integrací
-- a API, bez SMS a souhrnných statistik. Stejné jako ZKUSEBNI_MODULY
-- v src/lib/cenik.ts a TRIAL_MODULES v service-create.
create or replace function public.jobi_zkusebni_moduly()
returns text[]
language sql
immutable
as $$ select array['access', 'invoices', 'accounting', 'branches', 'api_catalog', 'api_inventory',
                   'web_formulare', 'web_cenik', 'rezervace_ceny', 'tym', 'vice_ico', 'pdf_reporty'] $$;

-- ── 4. Vystavení faktury: nároky i z doplňků, doplňky v popisu ─────────────
create or replace function public.jobi_faktura_vystav(p_service_id uuid, p_obdobi text)
 RETURNS jobi_faktury
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_dnes date := (now() at time zone 'Europe/Prague')::date;
  n public.platby_nastaveni%rowtype;
  f public.jobi_fakturace%rowtype;
  v_servis record;
  v_cd jsonb;
  v_ucet text;
  v_rok integer;
  v_poradi integer;
  v_popis text;
  v_doplnky text[] := array[]::text[];
  v_email text;
  v_mesicu integer;
  v_castka numeric;
  v_konec timestamptz;
  v_kolize public.jobi_faktury;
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
  select id, name into v_servis from public.services where id = p_service_id;
  if v_servis.id is null then
    raise exception 'Servis neexistuje.';
  end if;

  v_mesicu := case when n.rocne then 12 else 1 end;
  -- Žádná nestornovaná faktura se s novou nesmí překrývat.
  select * into v_kolize from public.jobi_faktury x
   where x.service_id = p_service_id and x.stav <> 'stornovana'
     and x.obdobi < public.jobi_obdobi_plus(p_obdobi, v_mesicu)
     and p_obdobi < public.jobi_obdobi_plus(x.obdobi, x.mesicu)
   order by x.obdobi
   limit 1;
  if v_kolize.id is not null then
    raise exception 'Za % už je faktura % (%).', public.jobi_mesic_nazev(greatest(v_kolize.obdobi, p_obdobi)), v_kolize.cislo,
      case when v_kolize.mesicu = 12 then 'roční, ' || public.jobi_mesic_nazev(v_kolize.obdobi) || ' až ' || public.jobi_mesic_nazev(public.jobi_obdobi_plus(v_kolize.obdobi, 11)) else public.jobi_mesic_nazev(v_kolize.obdobi) end;
  end if;

  select * into f from public.jobi_fakturace where id;
  if f.id is null then
    raise exception 'Chybí údaje dodavatele (Owner → Faktury za Jobi).';
  end if;
  select ucet into v_ucet from public.platby_prijem where id;
  if coalesce(trim(v_ucet), '') = '' then
    raise exception 'Chybí číslo účtu pro faktury (Owner → Faktury za Jobi).';
  end if;

  select coalesce(config -> 'companyData', '{}'::jsonb) into v_cd from public.service_settings where service_id = p_service_id;
  v_cd := coalesce(v_cd, '{}'::jsonb);
  v_email := coalesce(nullif(trim(n.fakturacni_email), ''), nullif(trim(v_cd ->> 'email'), ''));

  v_rok := extract(year from v_dnes)::int;
  select coalesce(max(poradi), 0) + 1 into v_poradi from public.jobi_faktury where rok = v_rok;

  if v_mesicu = 12 then
    v_castka := round(n.cena_mesicne * 12 * (100 - f.sleva_rocni_pct) / 100.0, 0);
    v_doplnky := v_doplnky || (case when f.sleva_rocni_pct > 0 then 'roční platba, sleva ' || f.sleva_rocni_pct || ' %' else 'roční platba' end);
  else
    v_castka := n.cena_mesicne;
  end if;
  if n.pobocky_navic > 0 then
    v_doplnky := v_doplnky || (case when n.pobocky_navic = 1 then '1 pobočka navíc' when n.pobocky_navic < 5 then n.pobocky_navic || ' pobočky navíc' else n.pobocky_navic || ' poboček navíc' end);
  end if;
  if n.sms_balicky > 0 then
    v_doplnky := v_doplnky || ((n.sms_balicky * 100) || ' SMS navíc');
  end if;
  -- Dokoupené doplňky (v ceně tarifu se neevidují ani neúčtují).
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

  insert into public.jobi_faktury (
    cislo, rok, poradi, vs, service_id, obdobi, mesicu, tarif, popis, castka,
    odberatel, dodavatel, ucet, email, vystaveno, splatnost, created_by
  ) values (
    v_rok || '-' || lpad(v_poradi::text, 4, '0'),
    v_rok, v_poradi,
    v_rok || lpad(v_poradi::text, 4, '0'),
    p_service_id, p_obdobi, v_mesicu, n.tarif, v_popis, v_castka,
    jsonb_build_object(
      'nazev', coalesce(nullif(trim(v_cd ->> 'name'), ''), v_servis.name),
      'ulice', coalesce(v_cd ->> 'addressStreet', ''),
      'mesto', coalesce(v_cd ->> 'addressCity', ''),
      'psc', coalesce(v_cd ->> 'addressZip', ''),
      'ico', coalesce(v_cd ->> 'ico', ''),
      'dic', coalesce(v_cd ->> 'dic', '')
    ),
    jsonb_build_object(
      'nazev', f.dodavatel_nazev, 'ulice', f.dodavatel_ulice, 'mesto', f.dodavatel_mesto,
      'psc', f.dodavatel_psc, 'ico', f.dodavatel_ico, 'rejstrik', f.rejstrik
    ),
    v_ucet, v_email, v_dnes, v_dnes + f.splatnost_dni, auth.uid()
  ) returning * into r;

  -- Nároky z tarifu: snímek na faktuře, odvození v jobi_naroky_prepocitej.
  -- Konec pokrytí = konec posledního fakturovaného měsíce + splatnost.
  if n.tarif is not null then
    v_konec := ((to_date(p_obdobi || '-01', 'YYYY-MM-DD') + make_interval(months => v_mesicu))::date + f.splatnost_dni)::timestamp at time zone 'Europe/Prague';
    update public.jobi_faktury
       set naroky = public.jobi_tarif_naroky(n.tarif, n.pobocky_navic, n.sms_balicky, n.doplnky),
           plati_do = v_konec
     where id = r.id
     returning * into r;
    perform public.jobi_naroky_prepocitej(p_service_id);
  end if;

  update public.platby_nastaveni set zadost_at = null where service_id = p_service_id and zadost_at is not null;
  return r;
end;
$function$;

-- ── 5. Žádost servisu o tarif: + doplňky ────────────────────────────────────
-- p_doplnky null = beze změny (starší klienti doplňky neposílají).
drop function if exists public.jobi_predplatne_pozadat(uuid, text, text, integer, integer, boolean);
create or replace function public.jobi_predplatne_pozadat(
  p_service_id uuid, p_tarif text, p_email text default null, p_pobocky integer default 0,
  p_sms integer default 0, p_rocne boolean default false, p_doplnky text[] default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_splatnost integer;
  v_stare public.platby_nastaveni%rowtype;
  v_doplnky text[];
  v_d text;
begin
  if auth.uid() is null or not exists (
    select 1 from public.service_memberships m
     where m.service_id = p_service_id and m.user_id = auth.uid() and m.role in ('owner', 'admin')
  ) then
    raise exception 'Tarif vybírá vlastník nebo admin servisu.' using errcode = '42501';
  end if;
  if p_tarif not in ('starter', 'business', 'enterprise') then
    raise exception 'Neznámý tarif.';
  end if;
  if p_email is not null and trim(p_email) <> '' and trim(p_email) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Neplatný e-mail pro faktury.';
  end if;
  select splatnost_dni into v_splatnost from public.jobi_fakturace where id;
  select * into v_stare from public.platby_nastaveni where service_id = p_service_id;
  -- Limity 50 poboček / 20 SMS balíčků. Servis s individuální výjimkou může
  -- ponechat svůj dosavadní počet, ale sám si ho nad limit zvýšit nemůže.
  if coalesce(p_pobocky, 0) < 0 or coalesce(p_sms, 0) < 0
     or (coalesce(p_pobocky, 0) > 50 and not (coalesce(v_stare.vyjimka_limitu, false) and p_pobocky <= v_stare.pobocky_navic))
     or (coalesce(p_sms, 0) > 20 and not (coalesce(v_stare.vyjimka_limitu, false) and p_sms <= v_stare.sms_balicky)) then
    raise exception 'Neplatný počet poboček nebo SMS balíčků (nejvýš 50 dalších poboček a 20 balíčků SMS).';
  end if;
  -- Starter pobočky neumí.
  if p_tarif = 'starter' then
    p_pobocky := 0;
  end if;
  if p_doplnky is null then
    v_doplnky := public.jobi_doplnky_normalizuj(p_tarif, v_stare.doplnky);
  else
    foreach v_d in array p_doplnky loop
      if v_d not in ('web', 'ucetni', 'api') then
        raise exception 'Neznámý doplněk %.', v_d;
      end if;
      if not public.jobi_doplnek_dostupny(p_tarif, v_d) and not public.jobi_doplnek_v_cene(p_tarif, v_d) then
        raise exception '% nelze k tarifu % dokoupit.', initcap(public.jobi_doplnek_nazev(v_d)), public.jobi_tarif_nazev(p_tarif);
      end if;
    end loop;
    -- Doplněk v ceně tarifu se nezapisuje (a neúčtuje).
    v_doplnky := public.jobi_doplnky_normalizuj(p_tarif, p_doplnky);
  end if;

  insert into public.platby_nastaveni (service_id, tarif, pobocky_navic, sms_balicky, doplnky, vyjimka_limitu, cena_mesicne, rocne, den_platby, aktivni, fakturacni_email, zadost_at, updated_at)
  values (p_service_id, p_tarif, coalesce(p_pobocky, 0), coalesce(p_sms, 0), v_doplnky, coalesce(v_stare.vyjimka_limitu, false),
          public.jobi_predplatne_cena(p_tarif, p_pobocky, p_sms, v_doplnky, coalesce(v_stare.doplnky_zdarma, '{}')),
          coalesce(p_rocne, false), least(28, 1 + coalesce(v_splatnost, 14)), true,
          nullif(trim(p_email), ''), now(), now())
  on conflict (service_id) do update
    -- Cena podle ceníku se přepočítá jen tehdy, když servis dosud platil
    -- přesně ceník. Individuální cena (sleva, dohoda, servis bez tarifu)
    -- zůstává i při změně tarifu, poboček, SMS nebo doplňků – přepočítat ji
    -- může jen majitel aplikace v Owner panelu.
    set cena_mesicne = case
          when public.platby_nastaveni.tarif is not null
           and public.platby_nastaveni.cena_mesicne is not distinct from public.jobi_predplatne_cena(
                 public.platby_nastaveni.tarif, public.platby_nastaveni.pobocky_navic, public.platby_nastaveni.sms_balicky,
                 public.platby_nastaveni.doplnky, public.platby_nastaveni.doplnky_zdarma)
          then excluded.cena_mesicne
          else public.platby_nastaveni.cena_mesicne end,
        tarif = excluded.tarif,
        pobocky_navic = excluded.pobocky_navic,
        sms_balicky = excluded.sms_balicky,
        doplnky = excluded.doplnky,
        rocne = excluded.rocne,
        aktivni = true,
        fakturacni_email = coalesce(excluded.fakturacni_email, public.platby_nastaveni.fakturacni_email),
        zadost_at = now(),
        updated_at = now();
end;
$$;
revoke all on function public.jobi_predplatne_pozadat(uuid, text, text, integer, integer, boolean, text[]) from public, anon;
grant execute on function public.jobi_predplatne_pozadat(uuid, text, text, integer, integer, boolean, text[]) to authenticated;

-- ── 6. Přehledy: servis (Předplatné) a majitel (Faktury za Jobi) ────────────
create or replace function public.jobi_predplatne_moje(p_service_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  n public.platby_nastaveni%rowtype;
  a public.service_entitlements%rowtype;
begin
  if auth.uid() is null or not exists (
    select 1 from public.service_memberships m
     where m.service_id = p_service_id and m.user_id = auth.uid() and m.role in ('owner', 'admin')
  ) then
    return null;
  end if;
  select * into n from public.platby_nastaveni where service_id = p_service_id;
  select * into a from public.service_entitlements where service_id = p_service_id and module = 'access';
  return jsonb_build_object(
    'tarif', n.tarif,
    'aktivni', coalesce(n.aktivni, false),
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
    'fakturacniEmail', n.fakturacni_email,
    'zadostAt', n.zadost_at,
    'faktury', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', x.id, 'cislo', x.cislo, 'obdobi', x.obdobi, 'mesicu', x.mesicu, 'popis', x.popis, 'castka', x.castka,
        'vystaveno', x.vystaveno, 'splatnost', x.splatnost, 'stav', x.stav, 'zaplaceno', x.zaplaceno
      ) order by x.vystaveno desc, x.cislo desc)
      from public.jobi_faktury x where x.service_id = p_service_id and x.stav <> 'stornovana'
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.jobi_predplatne_moje(uuid) from public, anon;
grant execute on function public.jobi_predplatne_moje(uuid) to authenticated;

create or replace function public.jobi_faktury_servisy()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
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
        'psc', cd ->> 'addressZip', 'ico', cd ->> 'ico', 'dic', cd ->> 'dic', 'email', cd ->> 'email'
      ),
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
revoke all on function public.jobi_faktury_servisy() from public, anon;
grant execute on function public.jobi_faktury_servisy() to authenticated;

-- ── 7. Serverové vynucení týmových funkcí a více IČO ────────────────────────
-- Brána modulu: nový záznam jen se servisem, který má modul (TG_ARGV[0]).
-- Stejná pravidla jako _brana_zapisu: platí pro přihlášené uživatele (REST
-- i SECURITY DEFINER RPC), ne pro root, edge funkce (service_role) a vnořené
-- triggery. Existující data zůstávají čitelná a upravitelná, jen nové
-- zápisy stojí. Text „row-level security“: starší klienti chybu neopakují.
create or replace function public._brana_modulu()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_servis uuid;
  v_modul text := tg_argv[0];
begin
  if coalesce(auth.role(), '') <> 'authenticated' or pg_trigger_depth() > 1 or public.je_root_owner() then
    return new;
  end if;
  v_servis := (to_jsonb(new) ->> 'service_id')::uuid;
  if v_servis is not null and not public.has_entitlement(v_servis, v_modul) then
    raise exception 'Funkce není v tarifu servisu (%). Zápis odmítnut (row-level security).',
      case v_modul when 'tym' then 'týmové funkce – Business' when 'vice_ico' then 'více IČO – Business' else v_modul end
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public._brana_modulu() from public, anon;

do $$
declare
  t text;
begin
  -- Týmový chat a odměňování zaměstnanců.
  foreach t in array array['chat_messages', 'odmeny_upravy', 'odmeny_vyplaty', 'odmeny_rucni', 'odmeny_auto_schvaleni'] loop
    execute format('drop trigger if exists trg_modul_tym on public.%I', t);
    -- Chat: nové zprávy. Odměny: nové i měněné záznamy (schválení, výplata).
    execute format('create trigger trg_modul_tym before insert%s on public.%I for each row execute function public._brana_modulu(%L)',
                   case when t = 'chat_messages' then '' else ' or update' end, t, 'tym');
  end loop;
  -- Víc firem (IČO) v jednom servisu.
  drop trigger if exists trg_modul_vice_ico on public.firmy;
  create trigger trg_modul_vice_ico before insert on public.firmy
    for each row execute function public._brana_modulu('vice_ico');
end
$$;

-- Pokročilá oprávnění členů (capabilities) přidává jen servis s nárokem tym.
-- Platí pro RPC set_member_capabilities i jakýkoli jiný zápis přihlášeného
-- uživatele. Odebrat oprávnění jde vždy – majitel musí jít přístup omezit
-- i bez Businessu. Edge funkce team-set-capabilities hlídá totéž v kódu.
create or replace function public._brana_opravneni()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_klic text;
begin
  if coalesce(auth.role(), '') <> 'authenticated' or public.je_root_owner()
     or public.has_entitlement(new.service_id, 'tym') then
    return new;
  end if;
  for v_klic in select jsonb_object_keys(coalesce(new.capabilities, '{}'::jsonb)) loop
    if coalesce((new.capabilities ->> v_klic)::boolean, false)
       and not coalesce((old.capabilities ->> v_klic)::boolean, false) then
      raise exception 'Pokročilá oprávnění jsou součástí tarifu Business a Enterprise. Zápis odmítnut (row-level security).'
        using errcode = '42501';
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function public._brana_opravneni() from public, anon;
drop trigger if exists trg_modul_opravneni on public.service_memberships;
create trigger trg_modul_opravneni before update of capabilities on public.service_memberships
  for each row execute function public._brana_opravneni();

-- Přepínání účtů PINem: na jiný účet jen ve společném servisu s týmovými
-- funkcemi (vlastní PIN si nastaví a ověří každý).
create or replace function public.stejny_servis_jako(p_user uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select auth.uid() is not null and (
    p_user = auth.uid()
    or exists (
      select 1
        from public.service_memberships a
        join public.service_memberships b on b.service_id = a.service_id
       where a.user_id = auth.uid() and b.user_id = p_user
         and public.has_entitlement(a.service_id, 'tym')
    )
  );
$$;
revoke all on function public.stejny_servis_jako(uuid) from public, anon;
grant execute on function public.stejny_servis_jako(uuid) to authenticated;

-- ── 8. Přechod existujících servisů: nikdo nic neztratí ────────────────────
-- Funkce (ne jednorázový blok), aby se dala ověřit testem nad vzorovými daty
-- (supabase/tests/tarify_doplnky.sql). Opakované spuštění nic nemění.
create or replace function public._jobi_prevod_doplnky_2026()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ztraceno text;
  v_pocet integer;
  v_novych integer := 0;
  v_n integer;
begin
  create temp table if not exists _naroky_pred (service_id uuid, module text) on commit drop;
  truncate _naroky_pred;
  insert into _naroky_pred
    select service_id, module from public.service_entitlements e
     where e.active and (e.valid_until is null or e.valid_until > now());

  -- Jobi Web byl dosud součástí api_catalog.
  insert into public.service_entitlements (service_id, module, active, valid_until, quota, note, zdroj, created_at, updated_at)
  select e.service_id, m, e.active, e.valid_until, null,
         'Převedeno z api_catalog (oddělení Jobi Web, 12/2026)',
         case when e.zdroj in ('faktura', 'stripe') then 'rucne' else e.zdroj end, now(), now()
    from public.service_entitlements e
   cross join unnest(array['web_formulare', 'web_cenik', 'rezervace_ceny']) m
   where e.module = 'api_catalog'
  on conflict (service_id, module) do nothing;
  get diagnostics v_n = row_count;
  v_novych := v_novych + v_n;

  -- Týmové funkce, víc IČO a PDF reporty byly dosud ve všech tarifech.
  insert into public.service_entitlements (service_id, module, active, valid_until, quota, note, zdroj, created_at, updated_at)
  select e.service_id, m, e.active, e.valid_until, null,
         'Převedeno z access (dříve ve všech tarifech, 12/2026)',
         case when e.zdroj in ('faktura', 'stripe') then 'rucne' else e.zdroj end, now(), now()
    from public.service_entitlements e
   cross join unnest(array['tym', 'vice_ico', 'pdf_reporty']) m
   where e.module = 'access'
  on conflict (service_id, module) do nothing;
  get diagnostics v_n = row_count;
  v_novych := v_novych + v_n;

  -- Pojistka: žádný dosud platný nárok nesmí přestat platit.
  select string_agg(p.service_id || ':' || p.module, ', ') into v_ztraceno
    from _naroky_pred p where not public.has_entitlement(p.service_id, p.module);
  if v_ztraceno is not null then
    raise exception 'Migrace by servisům vzala nároky: %', v_ztraceno;
  end if;
  -- …a převedený nárok má stejnou platnost jako ten, ze kterého vznikl.
  select count(*) into v_pocet
    from public.service_entitlements n
    join public.service_entitlements z on z.service_id = n.service_id
     and z.module = case when n.module in ('web_formulare', 'web_cenik', 'rezervace_ceny') then 'api_catalog' else 'access' end
   where n.module in ('web_formulare', 'web_cenik', 'rezervace_ceny', 'tym', 'vice_ico', 'pdf_reporty')
     and n.note like 'Převedeno z %'
     and (n.active, n.valid_until) is distinct from (z.active, z.valid_until);
  if v_pocet > 0 then
    raise exception 'Převedené nároky nemají stejnou platnost jako zdroj (%).', v_pocet;
  end if;
  return v_novych;
end;
$$;
revoke all on function public._jobi_prevod_doplnky_2026() from public, anon, authenticated;

select public._jobi_prevod_doplnky_2026();

comment on table public.service_entitlements is
  'Nároky servisu (modul × platnost × kvóta). Zapisují entitlements-manage (root), zkušební období (service-create), faktury (jobi_naroky_prepocitej) a Stripe (billing-webhook). Moduly a tarify: docs/TARIFY_DOPLNKY.md.';
