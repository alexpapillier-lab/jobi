-- ============================================================================
-- Provize přičtené k měsíční platbě za Jobi
-- ============================================================================
--
-- PROČ: Servis, který majiteli aplikace platí měsíční částku i provize, měl
-- dvě platby. S volbou provize_nastaveni.v_platbe se nevyúčtované provize
-- přičtou k částce v okně s QR platbou (platba_meho_servisu) a kliknutím na
-- „Zaplaceno“ (platba_nahlasit_zaplaceno) se uloží jako vyúčtované.
--
--   * Počítají se jen provize zapsané PŘED dnem platby daného měsíce. Částka
--     se tak nemění mezi zaplacením a kliknutím; pozdější jdou do dalšího
--     měsíce. Nerozhodnuté (ke kontrole) a vyřazené se nepočítají.
--   * „Vyplaceno“ u vyúčtování dál zapisuje jen majitel – nahlášení není
--     přijatá platba.
--   * Servis, kterému se za Jobi vystavují faktury, platí přesně částku
--     faktury; provize se k ní nepřičítají.
--   * Volba je výchozí vypnutá = beze změny.
--
-- Nahlášení nově posílá i období a částku z okna: okno otevřené přes přelom
-- měsíce dřív nahlásilo už další měsíc.
--
-- ROLLBACK: znovu spustit platba_meho_servisu a platba_nahlasit_zaplaceno
--   z 20261214090000 / 20261026120000 a platby_prehled z 20270210100000, pak
--   drop function public.platba_nahlasit_zaplaceno(uuid, numeric, text);
--   drop function public._platba_provize_radky(uuid, text);
--   alter table public.provize_nastaveni drop column v_platbe;
--   alter table public.platby_nahlaseni drop column castka, drop column provize_vyuctovani_id;
-- ============================================================================

alter table public.provize_nastaveni add column if not exists v_platbe boolean not null default false;
comment on column public.provize_nastaveni.v_platbe is
  'true = nevyúčtované provize se přičtou k měsíční platbě za Jobi (QR okno) a tlačítkem Zaplaceno se vyúčtují.';

alter table public.platby_nahlaseni
  add column if not exists castka numeric(12,2),
  add column if not exists provize_vyuctovani_id bigint references public.provize_vyuctovani(id) on delete set null;
comment on column public.platby_nahlaseni.castka is 'Částka, kterou servis viděl v okně s QR platbou (předplatné + provize).';
comment on column public.platby_nahlaseni.provize_vyuctovani_id is 'Vyúčtování provizí, které vzniklo spolu s nahlášením.';
create index if not exists platby_nahlaseni_provize_vyuctovani_idx on public.platby_nahlaseni (provize_vyuctovani_id) where provize_vyuctovani_id is not null;

-- Řádky provizí, které patří do platby za dané období. Jediné místo, které to
-- rozhoduje – částka v okně i vyúčtování po kliknutí berou totéž.
create or replace function public._platba_provize_radky(p_service_id uuid, p_obdobi text)
returns table (id bigint, zaklad numeric, provize numeric)
language sql
stable
security definer
set search_path = public
as $$
  with r as (
    select p.id, p.zaklad, p.provize
      from public.provize_nastaveni n
      join public.platby_nastaveni pn on pn.service_id = n.service_id and pn.aktivni
      join public.provize_polozky p on p.service_id = n.service_id
     where n.service_id = p_service_id and n.zapnuto and n.v_platbe
       and not exists (select 1 from public.jobi_faktury f where f.service_id = p_service_id and f.stav <> 'stornovana')
       and p.vyuctovani_id is null and not p.vyrazeno and not p.ke_kontrole
       and p.zapsano_at < (to_date(p_obdobi || '-01', 'YYYY-MM-DD') + (least(greatest(pn.den_platby, 1), 28) - 1))::timestamp at time zone 'Europe/Prague'
  )
  -- Záporný nebo nulový součet (odečty) platbu nesnižuje, počká na další měsíc.
  select r.id, r.zaklad, r.provize from r where (select sum(x.provize) from r x) > 0;
$$;
revoke all on function public._platba_provize_radky(uuid, text) from public, anon, authenticated;

create or replace function public.platba_meho_servisu(p_service_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_dnes date := public.jobi_dnes();
  v_obdobi text := to_char(v_dnes, 'YYYY-MM');
  n public.platby_nastaveni%rowtype;
  v_splatnost date;
  v_ucet text;
  v_nazev text;
  fa public.jobi_faktury;
  v_provize numeric;
  v_zakazek integer;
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
  select coalesce(sum(r.provize), 0), count(*) into v_provize, v_zakazek
    from public._platba_provize_radky(p_service_id, v_obdobi) r;
  return jsonb_build_object(
    'nazev', v_nazev, 'castka', n.cena_mesicne + v_provize, 'obdobi', v_obdobi, 'splatnost', v_splatnost,
    'dniPoSplatnosti', v_dnes - v_splatnost, 'ucet', v_ucet, 'vs', public.platby_vs(v_obdobi, n.poradi))
    || case when v_zakazek > 0 then jsonb_build_object('provize', v_provize, 'provizeZakazek', v_zakazek) else '{}'::jsonb end;
end;
$$;
revoke all on function public.platba_meho_servisu(uuid) from public, anon;
grant execute on function public.platba_meho_servisu(uuid) to authenticated;

-- Starší okno (bez částky a období) volá dál jen s p_service_id.
drop function if exists public.platba_nahlasit_zaplaceno(uuid);
create or replace function public.platba_nahlasit_zaplaceno(p_service_id uuid, p_castka numeric default null, p_obdobi text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dnes date := public.jobi_dnes();
  v_obdobi text := coalesce(p_obdobi, to_char(v_dnes, 'YYYY-MM'));
  v_ids bigint[];
  v_zaklad numeric;
  v_provize numeric;
  v_vyuctovani bigint;
begin
  if auth.uid() is null or not exists (
    select 1 from public.service_memberships m
     where m.service_id = p_service_id and m.user_id = auth.uid() and m.role in ('owner', 'admin')
  ) then
    raise exception 'Platbu nahlašuje vlastník nebo admin servisu.' using errcode = '42501';
  end if;
  if v_obdobi not in (to_char(v_dnes, 'YYYY-MM'), to_char(v_dnes - interval '1 month', 'YYYY-MM'))
     and not exists (select 1 from public.jobi_faktury f where f.service_id = p_service_id and f.obdobi = v_obdobi) then
    raise exception 'Za tohle období platbu nahlásit nejde.' using errcode = '22023';
  end if;

  insert into public.platby_nahlaseni (service_id, obdobi, nahlasil, castka)
  values (p_service_id, v_obdobi, auth.uid(), case when p_castka > 0 and p_castka < 10000000 then p_castka end)
  on conflict (service_id, obdobi) do nothing;
  -- Druhé kliknutí (jiný počítač) už nic nevyúčtuje.
  if not found then return; end if;

  -- Zámek řádků: souběžná synchronizace by jinak změnila částku pod rukama.
  perform 1 from public.provize_polozky p
    where p.id in (select r.id from public._platba_provize_radky(p_service_id, v_obdobi) r) order by p.id for update;
  select array_agg(r.id), sum(r.zaklad), sum(r.provize) into v_ids, v_zaklad, v_provize
    from public._platba_provize_radky(p_service_id, v_obdobi) r;
  if p_castka is null then
    update public.platby_nahlaseni h set castka = n.cena_mesicne + coalesce(v_provize, 0)
      from public.platby_nastaveni n
     where h.service_id = p_service_id and h.obdobi = v_obdobi and n.service_id = p_service_id and n.cena_mesicne > 0
       and not exists (select 1 from public.jobi_faktury f where f.service_id = p_service_id and f.stav <> 'stornovana');
  end if;
  if v_ids is null then return; end if;

  insert into public.provize_vyuctovani (service_id, oznaceni, pocet, soucet_zaklad, soucet_provize)
  values (p_service_id, 'Platba za ' || to_char(to_date(v_obdobi || '-01', 'YYYY-MM-DD'), 'FMMM/YYYY'), cardinality(v_ids), v_zaklad, v_provize)
  returning id into v_vyuctovani;
  update public.provize_polozky set vyuctovani_id = v_vyuctovani where id = any (v_ids);
  update public.platby_nahlaseni set provize_vyuctovani_id = v_vyuctovani
   where service_id = p_service_id and obdobi = v_obdobi;
end;
$$;
revoke all on function public.platba_nahlasit_zaplaceno(uuid, numeric, text) from public, anon;
grant execute on function public.platba_nahlasit_zaplaceno(uuid, numeric, text) to authenticated;

-- ── Přehled plateb pro majitele ─────────────────────────────────────────────
-- Nově: „provize“ (co se k platbě přičítá / přičetlo) a „nahlasenoCastka“.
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
  if auth.role() is distinct from 'service_role' and not public.admin_smi('trzby') then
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
      'poznamka', case when (select public._admin_vidi_poznamky()) then n.poznamka end,
      'maNastaveni', n.service_id is not null,
      'obdobi', v_obdobi,
      'zaplacenoAt', coalesce(p.zaplaceno_at, case when fa.stav = 'zaplacena' then fa.zaplaceno::timestamp at time zone 'Europe/Prague' end),
      'zaplacenoCastka', coalesce(p.castka, case when fa.stav = 'zaplacena' then fa.castka end),
      'posledniObdobi', (select max(x.obdobi) from public.platby x where x.service_id = s.id),
      'poradi', n.poradi,
      'vs', public.platby_vs(v_obdobi, n.poradi),
      'nahlasenoAt', h.nahlaseno_at,
      'nahlasenoCastka', h.castka,
      'provize', case
        when h.service_id is not null then (select v.soucet_provize from public.provize_vyuctovani v where v.id = h.provize_vyuctovani_id)
        when p.id is null then (select sum(r.provize) from public._platba_provize_radky(s.id, v_obdobi) r) end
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
