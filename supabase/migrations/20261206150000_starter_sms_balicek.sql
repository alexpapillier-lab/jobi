-- Starter si může dokoupit balíček SMS (199 Kč / 100 zpráv), nastavení
-- předplatného i ceník ho nabízejí a faktura ho účtuje. Vystavení faktury ale
-- Starteru modul SMS nezapnulo, takže zaplacené SMS nešly poslat. Starter
-- s balíčkem teď dostane modul SMS s kvótou 100 × počet balíčků.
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
      when 'starter' then array['access', 'invoices', 'members'] || case when n.sms_balicky > 0 then array['sms'] else array[]::text[] end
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
