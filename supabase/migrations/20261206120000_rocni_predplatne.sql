-- Roční předplatné Jobi se slevou (web: „ročně o 15 % levněji“).
--
-- Servis platí buď měsíčně (faktura za každý měsíc), nebo ročně: jedna
-- faktura na 12 měsíců od zvoleného měsíce, částka = měsíční cena × 12
-- se slevou z jobi_fakturace.sleva_rocni_pct (výchozí 15 %). Měsíční cena
-- v platby_nastaveni.cena_mesicne zůstává základem v obou případech –
-- ruční cena od majitele se tak promítne i do roční.
--
-- Faktura nese počet měsíců (mesicu 1 | 12) a období = první měsíc.
-- Měsíc je „pokrytý“, když na něj sahá nestornovaná faktura; za pokrytý
-- měsíc se další faktura nevystaví (ani hromadně) a přehled plateb ho bere
-- jako zaplacený, je-li pokrývající faktura zaplacená – jinak by denní
-- připomínka plateb hlásila roční plátce každý měsíc jako dlužníky.

alter table public.platby_nastaveni add column if not exists rocne boolean not null default false;
comment on column public.platby_nastaveni.rocne is
  'true = fakturuje se ročně (12 měsíců najednou se slevou jobi_fakturace.sleva_rocni_pct).';

alter table public.jobi_fakturace add column if not exists sleva_rocni_pct integer not null default 15
  check (sleva_rocni_pct between 0 and 50);

alter table public.jobi_faktury add column if not exists mesicu integer not null default 1
  check (mesicu in (1, 12));

-- „2026-12“ + 12 → „2027-12“
create or replace function public.jobi_obdobi_plus(p_obdobi text, p_mesicu integer)
returns text
language sql
immutable
set search_path = public
as $$
  select to_char(to_date(p_obdobi || '-01', 'YYYY-MM-DD') + make_interval(months => p_mesicu), 'YYYY-MM');
$$;

-- Roční cena z měsíční: celé koruny.
create or replace function public.jobi_cena_rocni(p_cena_mesicne numeric)
returns numeric
language sql
stable
set search_path = public
as $$
  select round(p_cena_mesicne * 12 * (100 - coalesce((select sleva_rocni_pct from public.jobi_fakturace where id), 15)) / 100.0, 0);
$$;
grant execute on function public.jobi_cena_rocni(numeric) to authenticated, service_role;

-- Nestornovaná faktura, která pokrývá daný měsíc (nebo null).
create or replace function public.jobi_faktura_za_mesic(p_service_id uuid, p_obdobi text)
returns public.jobi_faktury
language sql
stable
security definer
set search_path = public
as $$
  select x.* from public.jobi_faktury x
   where x.service_id = p_service_id and x.stav <> 'stornovana'
     and x.obdobi <= p_obdobi and p_obdobi < public.jobi_obdobi_plus(x.obdobi, x.mesicu)
   order by x.obdobi desc
   limit 1;
$$;
revoke all on function public.jobi_faktura_za_mesic(uuid, text) from public, anon, authenticated;

-- ── Vystavení: měsíční, nebo roční podle nastavení servisu ──────────────────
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
  v_mesicu integer;
  v_castka numeric;
  v_konec timestamptz;
  v_moduly text[];
  v_modul text;
  v_quota integer;
  v_byl record;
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

  -- Nároky z tarifu: do konce posledního fakturovaného měsíce + splatnost.
  if n.tarif is not null then
    v_konec := ((to_date(p_obdobi || '-01', 'YYYY-MM-DD') + make_interval(months => v_mesicu))::date + f.splatnost_dni)::timestamp at time zone 'Europe/Prague';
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

-- Hromadně: všem aktivním servisům, jejichž měsíc ještě žádná faktura nepokrývá.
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
       and (public.jobi_faktura_za_mesic(n.service_id, p_obdobi)).id is null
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

-- ── Přehled pro Owner → Faktury za Jobi: + rocne, cenaRocne ────────────────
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

-- ── Servis: můj tarif (+ rocne, cenaRocne, slevaRocniPct; faktury s mesicu) ─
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
    'rocne', coalesce(n.rocne, false),
    'cenaRocne', case when n.cena_mesicne is not null then public.jobi_cena_rocni(n.cena_mesicne) end,
    'slevaRocniPct', coalesce((select sleva_rocni_pct from public.jobi_fakturace where id), 15),
    'pobockyNavic', coalesce(n.pobocky_navic, 0),
    'smsBalicky', coalesce(n.sms_balicky, 0),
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

-- ── Žádost o tarif: + měsíčně/ročně ─────────────────────────────────────────
drop function if exists public.jobi_predplatne_pozadat(uuid, text, text, integer, integer);
create or replace function public.jobi_predplatne_pozadat(p_service_id uuid, p_tarif text, p_email text default null, p_pobocky integer default 0, p_sms integer default 0, p_rocne boolean default false)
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
  insert into public.platby_nastaveni (service_id, tarif, pobocky_navic, sms_balicky, cena_mesicne, rocne, den_platby, aktivni, fakturacni_email, zadost_at, updated_at)
  values (p_service_id, p_tarif, coalesce(p_pobocky, 0), coalesce(p_sms, 0),
          public.jobi_tarif_cena(p_tarif, p_pobocky, p_sms), coalesce(p_rocne, false), least(28, 1 + coalesce(v_splatnost, 14)), true,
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
        rocne = excluded.rocne,
        aktivni = true,
        fakturacni_email = coalesce(excluded.fakturacni_email, public.platby_nastaveni.fakturacni_email),
        zadost_at = now(),
        updated_at = now();
end;
$$;
revoke all on function public.jobi_predplatne_pozadat(uuid, text, text, integer, integer, boolean) from public, anon;
grant execute on function public.jobi_predplatne_pozadat(uuid, text, text, integer, integer, boolean) to authenticated;

-- ── Přehled plateb: měsíc pokrytý zaplacenou (roční) fakturou je zaplacený ──
create or replace function public.platby_prehled(p_obdobi text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_obdobi text := coalesce(p_obdobi, to_char(now() at time zone 'Europe/Prague', 'YYYY-MM'));
begin
  if auth.role() is distinct from 'service_role' and not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'serviceId', s.id,
      'nazev', s.name,
      'aktivniServis', coalesce(s.active, true),
      'cenaMesicne', coalesce(n.cena_mesicne, 0),
      'denPlatby', coalesce(n.den_platby, 1),
      'aktivni', coalesce(n.aktivni, false),
      'poznamka', n.poznamka,
      'maNastaveni', n.service_id is not null,
      'obdobi', v_obdobi,
      'zaplacenoAt', coalesce(p.zaplaceno_at, case when fa.stav = 'zaplacena' then fa.zaplaceno::timestamp at time zone 'Europe/Prague' end),
      'zaplacenoCastka', coalesce(p.castka, case when fa.stav = 'zaplacena' then fa.castka end),
      'posledniObdobi', (select max(x.obdobi) from public.platby x where x.service_id = s.id),
      'poradi', n.poradi,
      'vs', public.platby_vs(v_obdobi, n.poradi),
      'nahlasenoAt', h.nahlaseno_at
    ) order by coalesce(n.aktivni, false) desc, s.name)
    from public.services s
    left join public.platby_nastaveni n on n.service_id = s.id
    left join public.platby p on p.service_id = s.id and p.obdobi = v_obdobi
    left join public.platby_nahlaseni h on h.service_id = s.id and h.obdobi = v_obdobi
    left join lateral (select x.stav, x.zaplaceno, x.castka from public.jobi_faktura_za_mesic(s.id, v_obdobi) x where x.id is not null) fa on true
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.platby_prehled(text) from public, anon;
grant execute on function public.platby_prehled(text) to authenticated, service_role;
