-- ============================================================================
-- Faktury za Jobi: předplatné servisů měsíční fakturou převodem (místo Stripe)
-- ============================================================================
--
-- PROČ: Majitel aplikace (OSVČ, neplátce DPH) zatím nechce platební bránu.
-- Předplatné se platí měsíční fakturou převodem s QR platbou. Navazuje na
-- Platby servisů (platby_nastaveni / platby / platby_prijem), nic nezdvojuje:
--
--   platby_nastaveni   + tarif, pobočky a SMS navíc, fakturační e-mail,
--                        žádost servisu o tarif (zadost_at)
--   platby_prijem      číslo účtu – stejné pro faktury i okno s QR
--   jobi_fakturace     dodavatel na fakturách, splatnost (jeden řádek)
--   jobi_faktury       vystavené faktury, číselná řada RRRR-NNNN, VS RRRRNNNN
--   platby             „zaplaceno“ u faktury zapíše platbu za měsíc, takže
--                      Platby servisů, připomínky i okno s QR jedou dál
--
-- Vystavení faktury s tarifem prodlouží nároky z tarifu do konce
-- fakturovaného měsíce + splatnost. Ručně udělené nároky bez konce
-- platnosti se nemění.
--
-- Vše pro majitele jen přes je_root_owner(); servis (vlastník/admin) vidí
-- své faktury a smí si požádat o tarif.
-- ============================================================================

-- ── 1. Tarif u servisu ──────────────────────────────────────────────────────
alter table public.platby_nastaveni add column if not exists tarif text
  check (tarif is null or tarif in ('starter', 'business', 'enterprise'));
alter table public.platby_nastaveni add column if not exists pobocky_navic integer not null default 0 check (pobocky_navic >= 0);
alter table public.platby_nastaveni add column if not exists sms_balicky integer not null default 0 check (sms_balicky >= 0);
alter table public.platby_nastaveni add column if not exists fakturacni_email text;
alter table public.platby_nastaveni add column if not exists zadost_at timestamptz;

comment on column public.platby_nastaveni.tarif is
  'Tarif předplatného (starter/business/enterprise). Null = jen částka bez tarifu – faktura nemění nároky.';
comment on column public.platby_nastaveni.zadost_at is
  'Kdy si servis sám vybral tarif (konec zkušební doby). Majitel pak vystaví první fakturu.';

-- ── 2. Ceník a moduly tarifů (stejné jako web/index.html a _shared/stripe.ts)
create or replace function public.jobi_tarif_cena(p_tarif text, p_pobocky integer default 0, p_sms integer default 0)
returns numeric
language sql
immutable
as $$
  select (case p_tarif when 'starter' then 590 when 'business' then 1490 when 'enterprise' then 2490 else 0 end)
       + 490 * greatest(coalesce(p_pobocky, 0), 0)
       + 199 * greatest(coalesce(p_sms, 0), 0);
$$;

create or replace function public.jobi_tarif_nazev(p_tarif text)
returns text
language sql
immutable
as $$
  select case p_tarif when 'starter' then 'Starter' when 'business' then 'Business' when 'enterprise' then 'Enterprise' else null end;
$$;

create or replace function public.jobi_mesic_nazev(p_obdobi text)
returns text
language sql
immutable
as $$
  select (array['leden','únor','březen','duben','květen','červen','červenec','srpen','září','říjen','listopad','prosinec'])[split_part(p_obdobi, '-', 2)::int]
         || ' ' || split_part(p_obdobi, '-', 1);
$$;

-- ── 3. Dodavatel na fakturách ───────────────────────────────────────────────
create table if not exists public.jobi_fakturace (
  id boolean primary key default true check (id),
  dodavatel_nazev text not null,
  dodavatel_ulice text not null default '',
  dodavatel_mesto text not null default '',
  dodavatel_psc text not null default '',
  dodavatel_ico text not null default '',
  rejstrik text not null default 'Fyzická osoba zapsaná v živnostenském rejstříku.',
  splatnost_dni integer not null default 14 check (splatnost_dni between 1 and 90),
  kopie_email text,
  updated_at timestamptz not null default now()
);
comment on table public.jobi_fakturace is
  'Dodavatel na fakturách za Jobi (majitel aplikace, neplátce DPH) a splatnost. Jeden řádek, jen root owner. Účet je v platby_prijem.';
alter table public.jobi_fakturace enable row level security;
revoke all on public.jobi_fakturace from anon;
drop policy if exists jobi_fakturace_root on public.jobi_fakturace;
create policy jobi_fakturace_root on public.jobi_fakturace
  for all to authenticated using (public.je_root_owner()) with check (public.je_root_owner());
grant select, insert, update on public.jobi_fakturace to authenticated;

insert into public.jobi_fakturace (id, dodavatel_nazev, dodavatel_ulice, dodavatel_mesto, dodavatel_psc, dodavatel_ico)
values (true, 'Alex Papillier', 'Gagarinova 1785/68', 'Boskovice', '680 01', '08902844')
on conflict (id) do nothing;

-- ── 4. Faktury ──────────────────────────────────────────────────────────────
create table if not exists public.jobi_faktury (
  id uuid primary key default gen_random_uuid(),
  cislo text not null unique,
  rok integer not null,
  poradi integer not null,
  vs text not null,
  -- Servis může zaniknout, faktura ne (účetnictví) – odběratel je v kopii níž.
  service_id uuid references public.services(id) on delete set null,
  obdobi text not null check (obdobi ~ '^[0-9]{4}-[0-9]{2}$'),
  tarif text,
  popis text not null,
  castka numeric(12,2) not null check (castka > 0),
  odberatel jsonb not null,
  dodavatel jsonb not null,
  ucet text not null,
  email text,
  vystaveno date not null,
  splatnost date not null,
  stav text not null default 'vystavena' check (stav in ('vystavena', 'odeslana', 'zaplacena', 'stornovana')),
  odeslano_at timestamptz,
  odeslano_na text,
  zaplaceno date,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  unique (rok, poradi)
);
create unique index if not exists jobi_faktury_servis_obdobi
  on public.jobi_faktury (service_id, obdobi) where stav <> 'stornovana' and service_id is not null;
create index if not exists jobi_faktury_service_idx on public.jobi_faktury (service_id, vystaveno desc);

comment on table public.jobi_faktury is
  'Faktury za předplatné Jobi (neplátce DPH, ne daňový doklad). Číslo RRRR-NNNN, VS RRRRNNNN. Zapisují jen funkce jobi_faktura_*; čte root owner a vlastník/admin servisu.';

alter table public.jobi_faktury enable row level security;
revoke all on public.jobi_faktury from anon;
revoke insert, update, delete on public.jobi_faktury from authenticated;
grant select on public.jobi_faktury to authenticated;
drop policy if exists jobi_faktury_cteni on public.jobi_faktury;
create policy jobi_faktury_cteni on public.jobi_faktury
  for select to authenticated using (
    public.je_root_owner()
    or exists (
      select 1 from public.service_memberships m
       where m.service_id = jobi_faktury.service_id and m.user_id = auth.uid() and m.role in ('owner', 'admin')
    )
  );

-- ── 5. Vystavení faktury ────────────────────────────────────────────────────
create or replace function public.jobi_faktura_vystav(p_service_id uuid, p_obdobi text)
returns public.jobi_faktury
language plpgsql
security definer
set search_path = public
as $$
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
  v_konec timestamptz;
  v_moduly text[];
  v_modul text;
  v_quota integer;
  v_byl record;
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
  if exists (select 1 from public.jobi_faktury x where x.service_id = p_service_id and x.obdobi = p_obdobi and x.stav <> 'stornovana') then
    raise exception 'Za % už faktura je.', public.jobi_mesic_nazev(p_obdobi);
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

  if n.pobocky_navic > 0 then
    v_doplnky := v_doplnky || (case when n.pobocky_navic = 1 then '1 pobočka navíc' when n.pobocky_navic < 5 then n.pobocky_navic || ' pobočky navíc' else n.pobocky_navic || ' poboček navíc' end);
  end if;
  if n.sms_balicky > 0 then
    v_doplnky := v_doplnky || ((n.sms_balicky * 100) || ' SMS navíc');
  end if;
  v_popis := 'Předplatné Jobi – '
    || coalesce(public.jobi_tarif_nazev(n.tarif) || ' – ', '')
    || public.jobi_mesic_nazev(p_obdobi)
    || case when array_length(v_doplnky, 1) > 0 then ' (' || array_to_string(v_doplnky, ', ') || ')' else '' end;

  insert into public.jobi_faktury (
    cislo, rok, poradi, vs, service_id, obdobi, tarif, popis, castka,
    odberatel, dodavatel, ucet, email, vystaveno, splatnost, created_by
  ) values (
    v_rok || '-' || lpad(v_poradi::text, 4, '0'),
    v_rok, v_poradi,
    v_rok || lpad(v_poradi::text, 4, '0'),
    p_service_id, p_obdobi, n.tarif, v_popis, n.cena_mesicne,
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

  -- Nároky z tarifu: do konce fakturovaného měsíce + splatnost.
  if n.tarif is not null then
    v_konec := ((to_date(p_obdobi || '-01', 'YYYY-MM-DD') + interval '1 month')::date + f.splatnost_dni)::timestamp at time zone 'Europe/Prague';
    v_moduly := case n.tarif
      when 'starter' then array['access', 'invoices', 'members']
      when 'business' then array['access', 'invoices', 'accounting', 'sms', 'branches', 'members']
      else array['access', 'invoices', 'accounting', 'sms', 'branches', 'members', 'api_catalog', 'api_inventory', 'consolidated']
    end;
    foreach v_modul in array v_moduly loop
      v_quota := case v_modul
        when 'branches' then (case n.tarif when 'enterprise' then 2 else 1 end) + n.pobocky_navic
        when 'sms' then (case n.tarif when 'business' then 300 when 'enterprise' then 600 else 0 end) + 100 * n.sms_balicky
        when 'members' then (case n.tarif when 'starter' then 1 else null end)
        else null
      end;
      select active, valid_until into v_byl from public.service_entitlements
       where service_id = p_service_id and module = v_modul;
      -- Ručně udělený nárok bez konce platnosti patří majiteli – nesahat.
      if found and v_byl.active and v_byl.valid_until is null then
        continue;
      end if;
      -- Business+ bez omezení členů = žádný řádek members (members_allowed bez nároku = bez limitu).
      if v_modul = 'members' and v_quota is null then
        delete from public.service_entitlements where service_id = p_service_id and module = 'members' and valid_until is not null;
        continue;
      end if;
      insert into public.service_entitlements (service_id, module, active, valid_until, quota, note, updated_at)
      values (p_service_id, v_modul, true, v_konec, v_quota, public.jobi_tarif_nazev(n.tarif) || ' (faktura ' || r.cislo || ')', now())
      on conflict (service_id, module) do update
        set active = true,
            valid_until = greatest(v_konec, case when public.service_entitlements.active then public.service_entitlements.valid_until end),
            quota = excluded.quota,
            note = excluded.note,
            updated_at = now();
    end loop;
  end if;

  update public.platby_nastaveni set zadost_at = null where service_id = p_service_id and zadost_at is not null;
  return r;
end;
$$;
revoke all on function public.jobi_faktura_vystav(uuid, text) from public, anon;
grant execute on function public.jobi_faktura_vystav(uuid, text) to authenticated, service_role;

-- Hromadně: všem aktivním servisům, které za období fakturu ještě nemají.
create or replace function public.jobi_faktury_vystav_vse(p_obdobi text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s record;
  v_ok jsonb := '[]'::jsonb;
  v_chyby jsonb := '[]'::jsonb;
  r public.jobi_faktury;
begin
  if auth.role() is distinct from 'service_role' and not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  for v_s in
    select n.service_id, s.name
      from public.platby_nastaveni n
      join public.services s on s.id = n.service_id
     where n.aktivni and n.cena_mesicne > 0 and coalesce(s.active, true)
       and not exists (select 1 from public.jobi_faktury x where x.service_id = n.service_id and x.obdobi = p_obdobi and x.stav <> 'stornovana')
     order by s.name
  loop
    begin
      r := public.jobi_faktura_vystav(v_s.service_id, p_obdobi);
      v_ok := v_ok || jsonb_build_object('id', r.id, 'cislo', r.cislo, 'nazev', v_s.name);
    exception when others then
      v_chyby := v_chyby || jsonb_build_object('nazev', v_s.name, 'chyba', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('vystaveno', v_ok, 'chyby', v_chyby);
end;
$$;
revoke all on function public.jobi_faktury_vystav_vse(text) from public, anon;
grant execute on function public.jobi_faktury_vystav_vse(text) to authenticated, service_role;

-- ── 6. Stav faktury: zaplaceno / zpět / storno ──────────────────────────────
create or replace function public.jobi_faktura_nastav_stav(p_id uuid, p_stav text, p_datum date default null)
returns public.jobi_faktury
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.jobi_faktury;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  select * into r from public.jobi_faktury where id = p_id for update;
  if r.id is null then
    raise exception 'Faktura neexistuje.';
  end if;
  if r.stav = 'stornovana' then
    raise exception 'Stornovaná faktura se nemění.';
  end if;

  if p_stav = 'zaplacena' then
    update public.jobi_faktury
       set stav = 'zaplacena', zaplaceno = coalesce(p_datum, (now() at time zone 'Europe/Prague')::date)
     where id = p_id returning * into r;
    if r.service_id is not null then
      insert into public.platby (service_id, obdobi, castka, zaplaceno_at, poznamka, created_by)
      values (r.service_id, r.obdobi, r.castka, r.zaplaceno::timestamp at time zone 'Europe/Prague', 'Faktura ' || r.cislo, auth.uid())
      on conflict (service_id, obdobi) do update
        set castka = excluded.castka, zaplaceno_at = excluded.zaplaceno_at, poznamka = excluded.poznamka;
    end if;
  elsif p_stav = 'nezaplacena' then
    if r.stav <> 'zaplacena' then
      return r;
    end if;
    update public.jobi_faktury
       set stav = case when odeslano_at is not null then 'odeslana' else 'vystavena' end, zaplaceno = null
     where id = p_id returning * into r;
    if r.service_id is not null then
      delete from public.platby where service_id = r.service_id and obdobi = r.obdobi and poznamka = 'Faktura ' || r.cislo;
    end if;
  elsif p_stav = 'stornovana' then
    if r.stav = 'zaplacena' then
      raise exception 'Zaplacenou fakturu nejde stornovat – nejdřív zrušte „zaplaceno“.';
    end if;
    update public.jobi_faktury set stav = 'stornovana' where id = p_id returning * into r;
  else
    raise exception 'Neznámý stav %.', p_stav;
  end if;
  return r;
end;
$$;
revoke all on function public.jobi_faktura_nastav_stav(uuid, text, date) from public, anon;
grant execute on function public.jobi_faktura_nastav_stav(uuid, text, date) to authenticated;

-- ── 7. Přehled servisů pro Owner → Faktury za Jobi ──────────────────────────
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
      'pobockyNavic', coalesce(n.pobocky_navic, 0),
      'smsBalicky', coalesce(n.sms_balicky, 0),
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

-- ── 8. Servis: můj tarif, faktury a žádost o tarif ──────────────────────────
create or replace function public.jobi_predplatne_moje(p_service_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  n public.platby_nastaveni%rowtype;
begin
  if auth.uid() is null or not exists (
    select 1 from public.service_memberships m
     where m.service_id = p_service_id and m.user_id = auth.uid() and m.role in ('owner', 'admin')
  ) then
    return null;
  end if;
  select * into n from public.platby_nastaveni where service_id = p_service_id;
  return jsonb_build_object(
    'tarif', n.tarif,
    'aktivni', coalesce(n.aktivni, false),
    'cenaMesicne', n.cena_mesicne,
    'pobockyNavic', coalesce(n.pobocky_navic, 0),
    'smsBalicky', coalesce(n.sms_balicky, 0),
    'fakturacniEmail', n.fakturacni_email,
    'zadostAt', n.zadost_at,
    'faktury', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', x.id, 'cislo', x.cislo, 'obdobi', x.obdobi, 'popis', x.popis, 'castka', x.castka,
        'vystaveno', x.vystaveno, 'splatnost', x.splatnost, 'stav', x.stav, 'zaplaceno', x.zaplaceno
      ) order by x.vystaveno desc, x.cislo desc)
      from public.jobi_faktury x where x.service_id = p_service_id and x.stav <> 'stornovana'
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.jobi_predplatne_moje(uuid) from public, anon;
grant execute on function public.jobi_predplatne_moje(uuid) to authenticated;

create or replace function public.jobi_predplatne_pozadat(p_service_id uuid, p_tarif text, p_email text default null, p_pobocky integer default 0, p_sms integer default 0)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_splatnost integer;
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
  if coalesce(p_pobocky, 0) not between 0 and 50 or coalesce(p_sms, 0) not between 0 and 20 then
    raise exception 'Neplatný počet poboček nebo SMS balíčků.';
  end if;
  -- Starter pobočky neumí.
  if p_tarif = 'starter' then
    p_pobocky := 0;
  end if;
  insert into public.platby_nastaveni (service_id, tarif, pobocky_navic, sms_balicky, cena_mesicne, den_platby, aktivni, fakturacni_email, zadost_at, updated_at)
  values (p_service_id, p_tarif, coalesce(p_pobocky, 0), coalesce(p_sms, 0),
          public.jobi_tarif_cena(p_tarif, p_pobocky, p_sms), least(28, 1 + coalesce(v_splatnost, 14)), true,
          nullif(trim(p_email), ''), now(), now())
  on conflict (service_id) do update
    -- Ruční cena (sleva od majitele) zůstává, dokud se nezmění tarif nebo doplňky.
    set cena_mesicne = case when (public.platby_nastaveni.tarif, public.platby_nastaveni.pobocky_navic, public.platby_nastaveni.sms_balicky)
                                 is distinct from (excluded.tarif, excluded.pobocky_navic, excluded.sms_balicky)
                            then excluded.cena_mesicne
                            else public.platby_nastaveni.cena_mesicne end,
        tarif = excluded.tarif,
        pobocky_navic = excluded.pobocky_navic,
        sms_balicky = excluded.sms_balicky,
        aktivni = true,
        fakturacni_email = coalesce(excluded.fakturacni_email, public.platby_nastaveni.fakturacni_email),
        zadost_at = now(),
        updated_at = now();
end;
$$;
revoke all on function public.jobi_predplatne_pozadat(uuid, text, text, integer, integer) from public, anon;
grant execute on function public.jobi_predplatne_pozadat(uuid, text, text, integer, integer) to authenticated;

-- ── 9. Okno s QR platbou: když servis dostává faktury, platí podle faktury ──
create or replace function public.platba_meho_servisu(p_service_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_dnes date := (now() at time zone 'Europe/Prague')::date;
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
  if v_nazev is null then
    return null;
  end if;
  select ucet into v_ucet from public.platby_prijem where id;

  -- Servis s fakturami: nejstarší nezaplacená faktura po splatnosti.
  if exists (select 1 from public.jobi_faktury x where x.service_id = p_service_id and x.stav <> 'stornovana') then
    select * into fa from public.jobi_faktury x
     where x.service_id = p_service_id and x.stav in ('vystavena', 'odeslana') and x.splatnost <= v_dnes
       and not exists (select 1 from public.platby_nahlaseni h where h.service_id = p_service_id and h.obdobi = x.obdobi)
     order by x.splatnost
     limit 1;
    if fa.id is null then
      return null;
    end if;
    return jsonb_build_object(
      'nazev', v_nazev,
      'castka', fa.castka,
      'obdobi', fa.obdobi,
      'splatnost', fa.splatnost,
      'dniPoSplatnosti', v_dnes - fa.splatnost,
      'ucet', fa.ucet,
      'vs', fa.vs,
      'cisloFaktury', fa.cislo
    );
  end if;

  -- Bez faktur jako dřív: od dne platby, dokud majitel nezapíše platbu.
  select * into n from public.platby_nastaveni where service_id = p_service_id;
  if n.service_id is null or not n.aktivni or n.cena_mesicne <= 0 then
    return null;
  end if;
  if exists (select 1 from public.platby p where p.service_id = p_service_id and p.obdobi = v_obdobi)
     or exists (select 1 from public.platby_nahlaseni x where x.service_id = p_service_id and x.obdobi = v_obdobi) then
    return null;
  end if;
  v_splatnost := make_date(extract(year from v_dnes)::int, extract(month from v_dnes)::int, least(greatest(n.den_platby, 1), 28));
  if v_dnes < v_splatnost then
    return null;
  end if;
  return jsonb_build_object(
    'nazev', v_nazev,
    'castka', n.cena_mesicne,
    'obdobi', v_obdobi,
    'splatnost', v_splatnost,
    'dniPoSplatnosti', v_dnes - v_splatnost,
    'ucet', v_ucet,
    'vs', public.platby_vs(v_obdobi, n.poradi)
  );
end;
$$;
revoke all on function public.platba_meho_servisu(uuid) from public, anon;
grant execute on function public.platba_meho_servisu(uuid) to authenticated;
