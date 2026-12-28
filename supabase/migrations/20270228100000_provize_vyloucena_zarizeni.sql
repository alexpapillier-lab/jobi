-- ============================================================================
-- Provize: „Nepočítat zařízení obsahující“
-- ============================================================================
--
-- PROČ: Z některých zařízení (třeba MacBooků) se provize neplatí vůbec.
-- Filtr (provize_nastaveni.filtr) umí jen opak – počítat JEN jedno zařízení.
--
--   * vyloucena_zarizeni = slova; zakázka, jejíž zařízení (název zakázky,
--     zařízení, značka, model) některé obsahuje, nemá provizi. Nezáleží na
--     velikosti písmen ani mezerách („Mac Book“ = „macbook“).
--   * řádek se zapíše / přepočítá jako vyřazený se základem 0 a poznámkou
--     „vyloučené zařízení“ – stejně jako zakázka bez opravy, včetně
--     tlačítka „Započítat plně“. Sdílený přehled (provize_moje) vyřazené
--     řádky neukazuje.
--   * vyúčtované řádky se nemění.
--   * NULL (výchozí) = beze změny proti 20270114120000.
--
-- Aditivní: nový sloupec, nová funkce, nové verze provize_synchronizuj_interni,
-- provize_cekajici a provize_statistiky.
--
-- ROLLBACK: znovu spustit definice těch tří funkcí
--   z 20270114120000_provize_bez_opravy.sql, pak
--   drop function if exists public.provize_zarizeni_vylouceno(text[], text, text, text, text);
--   alter table public.provize_nastaveni drop column if exists vyloucena_zarizeni;
-- ============================================================================

alter table public.provize_nastaveni add column if not exists vyloucena_zarizeni text[];

comment on column public.provize_nastaveni.vyloucena_zarizeni is
  'Zakázky, jejichž zařízení (title, device_label, značka, model) obsahuje některé z těchto slov, nemají provizi. Na velikosti písmen ani mezerách nezáleží. NULL = počítají se všechna.';

create or replace function public.provize_zarizeni_vylouceno(p_slova text[], p_title text, p_label text, p_brand text, p_model text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select exists (
    select 1
    from unnest(coalesce(p_slova, array[]::text[])) as v(slovo),
         lateral (select regexp_replace(lower(coalesce(v.slovo, '')), '\s+', '', 'g') as s) w
    where w.s <> ''
      and position(w.s in regexp_replace(lower(concat_ws('|', p_title, p_label, p_brand, p_model)), '\s+', '', 'g')) > 0
  );
$$;

comment on function public.provize_zarizeni_vylouceno(text[], text, text, text, text) is
  'True, když zařízení zakázky obsahuje některé z vyloučených slov (bez ohledu na velikost písmen a mezery).';

revoke all on function public.provize_zarizeni_vylouceno(text[], text, text, text, text) from public, anon;
grant execute on function public.provize_zarizeni_vylouceno(text[], text, text, text, text) to authenticated, service_role;

-- ── Synchronizace ze zakázek ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.provize_synchronizuj_interni(p_service_id uuid, p_nanecisto boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  n public.provize_nastaveni;
  r record;
  v_total numeric;
  v_pocet integer;
  v_posl public.provize_polozky;
  v_prvni public.provize_polozky;
  v_rozdil numeric;
  v_nove integer := 0;
  v_doplatky integer := 0;
  v_upraveno integer := 0;
  v_vyloucene integer := 0;
  v_ke_kontrole integer := 0;
  v_cena numeric;
  v_pocitat_vse boolean;
  v_rucni numeric;
  v_zmena_nejasnych boolean;
  v_nejasna boolean;
  v_zmeny jsonb := '[]'::jsonb;
  v_vysledek jsonb;
  v_duvod text;
  c_vyloucene constant text := 'jen vyloučené opravy';
  c_bez_opravy constant text := 'bez opravy (jen diagnostika / doprava)';
  c_zarizeni constant text := 'vyloučené zařízení';
begin
  select * into n from public.provize_nastaveni where service_id = p_service_id;
  if not found or not n.zapnuto then
    return jsonb_build_object('ok', false, 'duvod', 'provize nejsou pro servis zapnuté');
  end if;

  for r in
    select t.id, t.code, s.label, z.vylouceno as vylouceno_zarizeni, b.bez_opravy,
           case when b.bez_opravy then 0
                else public.provize_cena(t.performed_repairs, t.discount_type, t.discount_value, n.vylouceny_opravy) end as cena,
           public.provize_cena(t.performed_repairs, t.discount_type, t.discount_value, null::text[]) as cena_vse,
           case when b.bez_opravy then array[]::text[]
                else public.provize_nejasne_opravy(t.performed_repairs, n.vylouceny_opravy) end as nejasne
    from public.tickets t
    join public.service_statuses s on s.service_id = t.service_id and s.key = t.status
    cross join lateral (
      select public.provize_zarizeni_vylouceno(n.vyloucena_zarizeni, t.title, t.device_label, t.device_brand, t.device_model) as vylouceno
    ) z
    -- Vyloučené zařízení se počítá stejně jako zakázka bez opravy (základ 0,
    -- vyřazeno), liší se jen důvodem v poznámce.
    cross join lateral (
      select z.vylouceno
             or (n.nepocitat_bez_opravy
                 and public.provize_zakazka_bez_opravy(t.performed_repairs, n.bez_opravy_slova)) as bez_opravy
    ) b
    where t.service_id = p_service_id
      and t.deleted_at is null
      and t.code is not null and btrim(t.code) <> ''
      and s.label = any (n.statusy)
      and public.provize_odpovida_filtru(n.filtr, t.title, t.device_label, t.device_brand, t.device_model)
      and (not n.jen_z_objednavek or exists (select 1 from public.web_objednavky o where o.ticket_id = t.id))
      and (
        n.od is null
        or t.created_at >= n.od
        or exists (select 1 from public.provize_polozky p where p.service_id = t.service_id and p.zakazka_kod = t.code)
        or exists (
          select 1 from public.ticket_history h
          where h.ticket_id = t.id
            and h.created_at >= n.od
            and h.details -> 'changes' -> 'status' ->> 'new' in (
              select ss.key from public.service_statuses ss
              where ss.service_id = p_service_id and ss.label = any (n.statusy)
            )
        )
      )
    order by t.created_at
  loop
    v_nejasna := cardinality(r.nejasne) > 0;
    v_duvod := case when r.vylouceno_zarizeni then c_zarizeni when r.bez_opravy then c_bez_opravy else c_vyloucene end;

    select coalesce(sum(zaklad), 0), count(*), coalesce(bool_or(pocitat_vse), false)
    into v_total, v_pocet, v_pocitat_vse
    from public.provize_polozky
    where service_id = p_service_id and zakazka_kod = r.code;

    if v_pocet = 0 then
      if v_nejasna then
        v_ke_kontrole := v_ke_kontrole + 1;
      end if;
      -- Zakázka, na které jsou jen vyloučené opravy, se zapíše jako vyřazená
      -- s nulou a plnou cenou vedle: ať je vidět, co se vyloučilo, a jde to
      -- jedním klikem započítat. Zakázka bez oprav (cena_vse = 0) jako dřív.
      -- Zakázka bez opravy (jen diagnostika / doprava) se vyřadí vždy.
      if r.cena = 0 and (r.cena_vse > 0 or r.bez_opravy) then
        v_vyloucene := v_vyloucene + 1;
        v_zmeny := v_zmeny || jsonb_build_object('kod', r.code, 'akce', 'vyloucena', 'zaklad_plny', r.cena_vse, 'status', r.label, 'ke_kontrole', v_nejasna, 'bez_opravy', r.bez_opravy);
        if not p_nanecisto then
          insert into public.provize_polozky (service_id, ticket_id, zakazka_kod, poradi, zaklad, sazba, provize, status, vyrazeno, poznamka, zaklad_plny, ke_kontrole, nejasne_opravy)
          values (p_service_id, r.id, r.code, 0, 0, n.sazba, 0, r.label, true, v_duvod, r.cena_vse, v_nejasna, case when v_nejasna then r.nejasne end);
        end if;
        continue;
      end if;
      v_nove := v_nove + 1;
      v_zmeny := v_zmeny || jsonb_build_object('kod', r.code, 'akce', 'nova', 'zaklad', r.cena, 'status', r.label, 'ke_kontrole', v_nejasna);
      if not p_nanecisto then
        insert into public.provize_polozky (service_id, ticket_id, zakazka_kod, poradi, zaklad, sazba, provize, status, zaklad_plny, ke_kontrole, nejasne_opravy)
        values (p_service_id, r.id, r.code, 0, r.cena, n.sazba, round(r.cena * n.sazba, 2), r.label, r.cena_vse, v_nejasna, case when v_nejasna then r.nejasne end);
      end if;
      continue;
    end if;

    select * into v_prvni from public.provize_polozky
    where service_id = p_service_id and zakazka_kod = r.code and poradi = 0;

    -- Nejasné položky se změnily (zakázku někdo upravil, nebo se změnil
    -- seznam vyloučených slov) → staré rozhodnutí neplatí.
    v_zmena_nejasnych := coalesce(v_prvni.nejasne_opravy, array[]::text[]) is distinct from r.nejasne;
    v_rucni := case when v_zmena_nejasnych then null else v_prvni.rucni_zaklad end;

    -- Pořadí přednosti: ruční částka > „započítat plně“ > automat.
    v_cena := case
      when v_rucni is not null then v_rucni
      when v_pocitat_vse then r.cena_vse
      else r.cena end;

    if v_nejasna and v_prvni.vyuctovani_id is null
       and (v_zmena_nejasnych or v_prvni.zkontrolovano_at is null) then
      v_ke_kontrole := v_ke_kontrole + 1;
    end if;

    -- Plná cena a stav kontroly se u první položky drží aktuální i beze
    -- změny základu. Vyúčtovaný řádek už ke kontrole není – rozhodnutí by
    -- přišlo pozdě, zdražení jde do doplatku jako dřív.
    if not p_nanecisto then
      update public.provize_polozky
      set zaklad_plny = r.cena_vse,
          nejasne_opravy = case when v_nejasna then r.nejasne end,
          ke_kontrole = v_nejasna and vyuctovani_id is null
                        and (v_zmena_nejasnych or zkontrolovano_at is null),
          zkontrolovano_at = case when v_zmena_nejasnych then null else zkontrolovano_at end,
          rucni_zaklad = case when v_zmena_nejasnych then null else rucni_zaklad end,
          -- Automaticky vyřazený nevyúčtovaný řádek drží aktuální důvod.
          poznamka = case
            when vyuctovani_id is null and vyrazeno and v_cena = 0
                 and poznamka in (c_vyloucene, c_bez_opravy, c_zarizeni) then v_duvod
            else poznamka end
      where id = v_prvni.id
        and (zaklad_plny is distinct from r.cena_vse
             or v_zmena_nejasnych
             or ke_kontrole is distinct from (v_nejasna and vyuctovani_id is null and zkontrolovano_at is null)
             or (vyuctovani_id is null and vyrazeno and v_cena = 0
                 and poznamka in (c_vyloucene, c_bez_opravy, c_zarizeni) and poznamka is distinct from v_duvod));
    end if;

    v_rozdil := v_cena - v_total;
    if v_rozdil = 0 then
      continue;
    end if;

    select * into v_posl from public.provize_polozky
    where service_id = p_service_id and zakazka_kod = r.code
    order by poradi desc limit 1;

    if v_posl.vyuctovani_id is null then
      -- Nevyúčtovaný řádek drží aktuální cenu. Importovaný jen nahoru: tabulka
      -- cenu nikdy nesnižovala a rozdíl může být jen jiným zaokrouhlením importu.
      if v_rozdil > 0 or not v_posl.importovano then
        v_upraveno := v_upraveno + 1;
        if v_cena = 0 and (r.cena_vse > 0 or r.bez_opravy) then
          v_vyloucene := v_vyloucene + 1;
        end if;
        -- Nevyúčtovaný doplatek, ze kterého by zbyla nula (nebo méně), se
        -- smaže. Vznikal tak, že se cena zakázky po vyúčtování na chvíli
        -- zvedla (třeba vypnutím vyloučených oprav) a pak zase vrátila;
        -- nulový řádek pak strašil v dalším vyúčtování.
        if v_posl.poradi > 0 and v_posl.zaklad + v_rozdil <= 0 then
          v_zmeny := v_zmeny || jsonb_build_object('kod', r.code, 'akce', 'uprava', 'z', v_posl.zaklad, 'na', 0);
          if not p_nanecisto then
            delete from public.provize_polozky where id = v_posl.id;
          end if;
          continue;
        end if;
        v_zmeny := v_zmeny || jsonb_build_object('kod', r.code, 'akce', 'uprava', 'z', v_posl.zaklad, 'na', greatest(0, v_posl.zaklad + v_rozdil));
        if not p_nanecisto then
          update public.provize_polozky
          set zaklad = greatest(0, zaklad + v_rozdil),
              provize = round(greatest(0, zaklad + v_rozdil) * coalesce(sazba, n.sazba), 2),
              sazba = coalesce(sazba, n.sazba),
              status = r.label,
              ticket_id = coalesce(ticket_id, r.id),
              vyrazeno = case
                when v_cena = 0 and (r.cena_vse > 0 or r.bez_opravy) then true
                when poznamka in (c_vyloucene, c_bez_opravy, c_zarizeni) then false
                else vyrazeno end,
              poznamka = case
                when v_cena = 0 and (r.cena_vse > 0 or r.bez_opravy) then v_duvod
                when poznamka in (c_vyloucene, c_bez_opravy, c_zarizeni) then null
                else poznamka end
          where id = v_posl.id;
        end if;
      end if;
    elsif v_rozdil > 0 then
      v_doplatky := v_doplatky + 1;
      v_zmeny := v_zmeny || jsonb_build_object('kod', r.code, 'akce', 'doplatek', 'zaklad', v_rozdil);
      if not p_nanecisto then
        insert into public.provize_polozky (service_id, ticket_id, zakazka_kod, poradi, zaklad, sazba, provize, status)
        values (p_service_id, r.id, r.code, v_posl.poradi + 1, v_rozdil, n.sazba, round(v_rozdil * n.sazba, 2), r.label);
      end if;
    end if;
  end loop;

  -- Sledované stavy platí i zpětně (beze změny proti 20260926130000).
  if not p_nanecisto then
    update public.provize_polozky p
    set vyrazeno = true, poznamka = 'stav mimo sledované'
    from public.tickets t
    left join public.service_statuses s on s.service_id = t.service_id and s.key = t.status
    where p.service_id = p_service_id and p.vyuctovani_id is null and p.poradi = 0 and not p.vyrazeno
      and t.id = p.ticket_id and t.deleted_at is null
      and (s.label is null or not (s.label = any (n.statusy)));

    update public.provize_polozky p
    set vyrazeno = false, poznamka = null
    from public.tickets t
    join public.service_statuses s on s.service_id = t.service_id and s.key = t.status
    where p.service_id = p_service_id and p.vyuctovani_id is null and p.poznamka = 'stav mimo sledované'
      and t.id = p.ticket_id and s.label = any (n.statusy);
  end if;

  v_vysledek := jsonb_build_object('ok', true, 'nanecisto', p_nanecisto, 'nove', v_nove, 'doplatky', v_doplatky, 'upraveno', v_upraveno, 'vyloucene', v_vyloucene, 'ke_kontrole', v_ke_kontrole);
  if not p_nanecisto then
    update public.provize_nastaveni
    set posledni_sync_at = now(), posledni_sync = v_vysledek
    where service_id = p_service_id;
  end if;
  return v_vysledek || jsonb_build_object('zmeny', v_zmeny);
end;
$function$;


CREATE OR REPLACE FUNCTION public.provize_cekajici(p_service_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  n public.provize_nastaveni;
  v_vysledek jsonb;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  select * into n from public.provize_nastaveni where service_id = p_service_id;
  if not found or not n.zapnuto then
    return jsonb_build_object('pocet', 0, 's_cenou', 0, 'zaklad', 0, 'provize', 0, 'podle_stavu', '[]'::jsonb);
  end if;

  -- Zakázka bez opravy (volba zapnutá) má odhad 0, vyloučené zařízení se neodhaduje.
  with k as (
    select s.label, s.order_index,
           case when n.nepocitat_bez_opravy
                     and public.provize_zakazka_bez_opravy(t.performed_repairs, n.bez_opravy_slova) then 0
                else public.provize_cena(t.performed_repairs, t.discount_type, t.discount_value, n.vylouceny_opravy) end as zaklad
    from public.tickets t
    join public.service_statuses s on s.service_id = t.service_id and s.key = t.status
    where t.service_id = p_service_id
      and t.deleted_at is null
      and t.code is not null and btrim(t.code) <> ''
      and not s.is_final
      and not (s.label = any (n.statusy))
      and public.provize_odpovida_filtru(n.filtr, t.title, t.device_label, t.device_brand, t.device_model)
      and (not n.jen_z_objednavek or exists (select 1 from public.web_objednavky o where o.ticket_id = t.id))
      and not public.provize_zarizeni_vylouceno(n.vyloucena_zarizeni, t.title, t.device_label, t.device_brand, t.device_model)
      and (n.od is null or t.created_at >= n.od)
      and not exists (select 1 from public.provize_polozky p where p.service_id = t.service_id and p.zakazka_kod = t.code)
  ),
  stavy as (
    select label, min(order_index) as poradi, count(*) as pocet,
           count(*) filter (where zaklad > 0) as s_cenou,
           coalesce(sum(zaklad), 0) as zaklad,
           coalesce(sum(round(zaklad * n.sazba, 2)), 0) as provize
    from k group by label
  )
  select jsonb_build_object(
    'pocet', coalesce(sum(pocet), 0),
    's_cenou', coalesce(sum(s_cenou), 0),
    'zaklad', coalesce(sum(zaklad), 0),
    'provize', coalesce(sum(provize), 0),
    'podle_stavu', coalesce(jsonb_agg(jsonb_build_object('stav', label, 'pocet', pocet, 'provize', provize) order by poradi), '[]'::jsonb)
  ) into v_vysledek
  from stavy;
  return v_vysledek;
end;
$function$;

-- ── Statistiky provizí ──────────────────────────────────────────────────────
-- „Automaticky vyřazené“ (jen_vyloucene) zahrnuje i vyloučená zařízení
-- a u nich se žádná položka nepočítá. Dál jen čte.
create or replace function public.provize_statistiky(p_od date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_od timestamptz := coalesce(p_od, date '2000-01-01')::timestamptz;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;

  return (
    with srv as (
      select n.service_id, n.sazba, n.vylouceny_opravy, n.nepocitat_bez_opravy, n.bez_opravy_slova, n.vyloucena_zarizeni, s.name
        from public.provize_nastaveni n
        join public.services s on s.id = n.service_id
       where n.zapnuto
         and exists (select 1 from public.provize_polozky p where p.service_id = n.service_id)
    )
    select jsonb_build_object(
      'servisy', coalesce((
        select jsonb_agg(jsonb_build_object('id', srv.service_id, 'nazev', srv.name, 'sazba', srv.sazba) order by srv.name, srv.service_id)
          from srv), '[]'::jsonb),
      'polozky', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', p.id, 'servis', p.service_id, 'kod', p.zakazka_kod, 'poradi', p.poradi,
                 'zaklad', p.zaklad, 'zaklad_plny', p.zaklad_plny, 'sazba', p.sazba, 'provize', p.provize,
                 'zapsano_at', p.zapsano_at, 'vyuctovani_id', p.vyuctovani_id, 'vyrazeno', p.vyrazeno,
                 'jen_vyloucene', p.vyrazeno and coalesce(p.poznamka in ('jen vyloučené opravy', 'bez opravy (jen diagnostika / doprava)', 'vyloučené zařízení'), false),
                 'ke_kontrole', p.ke_kontrole,
                 'zakazka', t.id is not null,
                 'pobocka', b.name,
                 'znacka', nullif(btrim(t.device_brand), ''),
                 'opravy', case when t.id is not null then (
                   select coalesce(jsonb_agg(jsonb_build_object(
                            'nazev', r ->> 'name',
                            'cena', r -> 'price',
                            'pocita', not public.provize_zarizeni_vylouceno(srv.vyloucena_zarizeni, t.title, t.device_label, t.device_brand, t.device_model)
                                      and not (srv.nepocitat_bez_opravy
                                           and public.provize_zakazka_bez_opravy(t.performed_repairs, srv.bez_opravy_slova))
                                      and public.provize_oprava_zapocitana(r ->> 'name', srv.vylouceny_opravy))), '[]'::jsonb)
                     from jsonb_array_elements(case when jsonb_typeof(t.performed_repairs) = 'array' then t.performed_repairs else '[]'::jsonb end) r
                 ) end
               ) order by p.zapsano_at, p.id)
          from public.provize_polozky p
          join srv on srv.service_id = p.service_id
          left join public.tickets t on t.id = p.ticket_id and t.service_id = p.service_id
          left join public.branches b on b.id = t.branch_id and b.service_id = p.service_id
         where p.zapsano_at >= v_od), '[]'::jsonb),
      'vyuctovani', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', v.id, 'servis', v.service_id, 'oznaceni', v.oznaceni, 'soucet_provize', v.soucet_provize,
                 'created_at', v.created_at, 'vyplaceno_at', v.vyplaceno_at) order by v.created_at, v.id)
          from public.provize_vyuctovani v
          join srv on srv.service_id = v.service_id), '[]'::jsonb),
      'prijmy', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', pr.id, 'vyuctovani_id', pr.vyuctovani_id, 'prijato', pr.prijato, 'castka', pr.castka,
                 'zdroj', pr.zdroj, 'zruseno', pr.zruseno_at is not null) order by pr.prijato, pr.id)
          from public.provize_prijmy pr
          join public.provize_vyuctovani v on v.id = pr.vyuctovani_id
          join srv on srv.service_id = v.service_id), '[]'::jsonb)
    )
  );
end;
$$;

revoke all on function public.provize_statistiky(date) from public, anon;
grant execute on function public.provize_statistiky(date) to authenticated;

comment on function public.provize_statistiky(date) is
  'Statistiky provizí pro admin: řádky provizí od data (s pobočkou, značkou a opravami zakázky, bez techniků), vyúčtování a doložené příjmy servisů se zapnutými provizemi. Jen čte, jen root owner.';
