-- ============================================================================
-- Statistiky P2: díly, medián doby opravy, „Kdy lidé chodí“ na serveru, Členové
-- ============================================================================
--
-- PROČ: Statistiky ukazovaly jen průměrnou dobu zakázky (jedna dlouhá zakázka
-- ji roztáhne), nevěděly nic o dílech a heatmapa „Kdy lidé chodí“ stahovala
-- do prohlížeče řádek za každou zakázku v období. Majitel chce i čísla po
-- členech týmu: kdo kolik přijal, opravil a vydal, kolik na tom servis
-- vydělal a jak dlouho oprava trvala.
--
-- CO: tři nové funkce, žádná změna dat ani existujících funkcí (aditivní).
--  - `_statistiky_zakazky` – interní: peníze po zakázkách se STEJNÝMI
--    pravidly jako `statistiky_prehled` (20260926300000): sleva, storno bez
--    peněz, nákupní cena dílu z poslední přijaté objednávky, jinak ruční.
--    Volat ji smí jen funkce níž (security definer) a service_role –
--    přihlášený uživatel ji přímo nezavolá (obešel by kontrolu práv).
--  - `statistiky_podrobnosti` – díly, doba opravy (průměr + medián) celkem,
--    podle opravy a podle zařízení, heatmapa den × hodina × způsob předání.
--  - `statistiky_clenove` – po členech: čísla z `statistiky_technici`
--    (Přijal, Dokončil, Odpracováno – tedy totéž co Tým) + opraveno (zakázky
--    přidělené technikovi a vydané v období), tržba, náklady, zisk, průměrná
--    a mediánová doba opravy, reklamace; vše i za minulé období.
--
-- Práva: obě veřejné funkce volají `overit_pristup_ke_statistikam` (členství
-- + can_view_statistics), pobočky přes `povolene_pobocky` – stejně jako
-- statistiky_prehled a statistiky_technici. Žádné nové oprávnění.
-- Majitel aplikace (root) je pro ostatní neviditelný: jeho přidělené zakázky
-- jdou do řádku „Bez technika“ (jako v statistiky_technici).
--
-- DPH: funkce vrací částky tak, jak jsou na zakázkách; přepočet (bez DPH,
-- zisk vždy ze základu) dělá stránka stejně jako u statistiky_prehled.
--
-- Test: supabase/tests/statistiky_podrobnosti.sql (práva, izolace servisů,
-- pobočky, shoda součtů s statistiky_prehled a s Týmem).
-- Rollback: supabase/rollback/20270112_statistiky_podrobnosti_rollback.sql
-- ============================================================================

create or replace function public._statistiky_zakazky(
  p_service_ids uuid[],
  p_pobocky uuid[],
  p_od_min timestamptz default null
)
returns table (
  id uuid,
  service_id uuid,
  branch_id uuid,
  created_at timestamptz,
  vydano_at timestamptz,
  stav text,
  zarizeni text,
  storno boolean,
  koncovy boolean,
  assigned_to uuid,
  prijem numeric,
  naklad numeric,
  marze numeric,
  polozky jsonb
)
language sql
stable
security definer
set search_path = public
as $$
  with zakazky as (
    select
      t.id,
      t.service_id,
      t.branch_id,
      t.created_at,
      coalesce(nullif(t.status, ''), 'received') as stav,
      coalesce(nullif(t.title, ''), 'Nová zakázka') as zarizeni,
      t.discount_type,
      coalesce(t.discount_value, 0) as sleva_hodnota,
      t.assigned_to,
      case when jsonb_typeof(t.performed_repairs) = 'array' then t.performed_repairs else '[]'::jsonb end as opravy,
      public.stav_je_storno(coalesce(nullif(t.status, ''), 'received'), st.label) as storno,
      coalesce(st.is_final, false) as koncovy,
      case when coalesce(st.is_final, false) then coalesce(t.completed_at, t.updated_at) end as vydano_at
    from public.tickets t
    left join public.service_statuses st
      on st.service_id = t.service_id and st.key = coalesce(nullif(t.status, ''), 'received')
    where t.service_id = any(p_service_ids)
      and t.deleted_at is null
      -- Ukázkové zakázky (onboarding) do statistik nepatří – jako v statistiky_prehled.
      and not t.ukazka
      and (p_pobocky is null or t.branch_id is null or t.branch_id = any(p_pobocky))
      and (p_od_min is null or t.created_at >= p_od_min or coalesce(t.completed_at, t.updated_at) >= p_od_min)
  ),
  polozky as (
    select
      z.id as zakazka_id,
      e.ord,
      coalesce(e.polozka ->> 'name', '') as nazev,
      case when jsonb_typeof(e.polozka -> 'price') = 'number' then (e.polozka ->> 'price')::numeric else 0 end as prijem,
      case when jsonb_typeof(e.polozka -> 'costs') = 'number' then (e.polozka ->> 'costs')::numeric end as vlastni_naklad,
      case when (e.polozka ->> 'repairId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           then (e.polozka ->> 'repairId')::uuid end as repair_id,
      case when jsonb_typeof(e.polozka -> 'productIds') = 'array' then e.polozka -> 'productIds' end as vlastni_dily
    from zakazky z
    cross join lateral jsonb_array_elements(z.opravy) with ordinality e(polozka, ord)
  ),
  polozky_cenik as (
    select
      p.zakazka_id, p.ord, p.nazev, p.prijem, p.repair_id,
      coalesce(p.vlastni_naklad, r.costs) as naklad_prace,
      coalesce(
        p.vlastni_dily,
        case when jsonb_typeof(r.product_ids) = 'array' and jsonb_array_length(r.product_ids) > 0 then r.product_ids end,
        '[]'::jsonb
      ) as dily
    from polozky p
    left join public.repairs r on r.id = p.repair_id and r.service_id = any(p_service_ids)
  ),
  nakupni_ceny as (
    select distinct on (i.product_id) i.product_id, i.unit_price as cena
    from public.inventory_purchase_order_items i
    join public.inventory_purchase_orders o on o.id = i.order_id
    where o.service_id = any(p_service_ids)
      and o.status = 'received'
      and i.received_qty > 0
      and i.unit_price is not null
    order by i.product_id, coalesce(o.received_at, o.updated_at) desc, i.created_at desc
  ),
  dily_kusy as (
    select
      pc.zakazka_id, pc.ord, ip.id as product_id,
      coalesce(nc.cena, ip.purchase_price) as cena,
      ip.price as prodej
    from polozky_cenik pc
    cross join lateral jsonb_array_elements_text(pc.dily) d(pid)
    left join public.inventory_products ip
      on ip.id = (case when d.pid ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then d.pid::uuid end)
     and ip.service_id = any(p_service_ids)
    left join nakupni_ceny nc on nc.product_id = ip.id
  ),
  dily as (
    select
      k.zakazka_id, k.ord,
      coalesce(sum(k.cena), 0) as cena_dilu,
      count(k.cena) as dilu_s_cenou,
      jsonb_agg(jsonb_build_object('id', k.product_id, 'cena', k.cena, 'prodej', k.prodej)) as kusy
    from dily_kusy k
    group by k.zakazka_id, k.ord
  ),
  polozky_vysledek as (
    select
      pc.zakazka_id, pc.ord, pc.nazev, pc.repair_id, pc.prijem,
      coalesce(pc.naklad_prace, 0) + coalesce(d.cena_dilu, 0) as naklad,
      coalesce(d.kusy, '[]'::jsonb) as kusy
    from polozky_cenik pc
    left join dily d on d.zakazka_id = pc.zakazka_id and d.ord = pc.ord
  ),
  soucty as (
    select
      z.id,
      coalesce(sum(pv.prijem), 0) as hruby,
      coalesce(sum(pv.naklad), 0) as naklad,
      coalesce(jsonb_agg(jsonb_build_object('nazev', pv.nazev, 'repairId', pv.repair_id, 'prijem', pv.prijem,
                                            'naklad', pv.naklad, 'dily', pv.kusy) order by pv.ord)
               filter (where pv.ord is not null), '[]'::jsonb) as polozky
    from zakazky z
    left join polozky_vysledek pv on pv.zakazka_id = z.id
    group by z.id
  )
  select
    z.id, z.service_id, z.branch_id, z.created_at, z.vydano_at, z.stav, z.zarizeni, z.storno, z.koncovy,
    z.assigned_to,
    case when z.storno then 0 else greatest(0, s.hruby - sl.sleva) end as prijem,
    case when z.storno then 0 else s.naklad end as naklad,
    case when z.storno then 0 else greatest(0, s.hruby - sl.sleva) - s.naklad end as marze,
    s.polozky
  from zakazky z
  join soucty s on s.id = z.id
  cross join lateral (
    select least(greatest(0, case
      when z.discount_type = 'percentage' then s.hruby * z.sleva_hodnota / 100
      when z.discount_type = 'amount' then z.sleva_hodnota
      else 0 end), s.hruby) as sleva
  ) sl;
$$;

comment on function public._statistiky_zakazky(uuid[], uuid[], timestamptz) is
  'Interní (jen pro statistiky_podrobnosti/statistiky_clenove a service_role): peníze po zakázkách se stejnými pravidly jako statistiky_prehled. Bez kontroly práv – proto ji authenticated nesmí volat.';

revoke all on function public._statistiky_zakazky(uuid[], uuid[], timestamptz) from public, anon, authenticated;
grant execute on function public._statistiky_zakazky(uuid[], uuid[], timestamptz) to service_role;

-- ── Pobočky, na které se volající smí dívat (stejně jako v statistiky_prehled) ──
create or replace function public._statistiky_pobocky(p_service_ids uuid[], p_branch_id uuid)
returns uuid[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_pobocky uuid[] := public.povolene_pobocky(p_service_ids);
begin
  if v_pobocky is not null then
    if p_branch_id is not null then
      v_pobocky := case when p_branch_id = any(v_pobocky) then array[p_branch_id]
                        else array['00000000-0000-0000-0000-000000000000'::uuid] end;
    end if;
  elsif p_branch_id is not null then
    v_pobocky := array[p_branch_id];
  end if;
  return v_pobocky;
end;
$$;

revoke all on function public._statistiky_pobocky(uuid[], uuid) from public, anon, authenticated;
grant execute on function public._statistiky_pobocky(uuid[], uuid) to service_role;

-- ── Díly, doba opravy, heatmapa ─────────────────────────────────────────────
create or replace function public.statistiky_podrobnosti(
  p_service_ids uuid[],
  p_od timestamptz default null,
  p_do timestamptz default null,
  p_branch_id uuid default null,
  p_drill_typ text default null,
  p_drill_hodnota text default null,
  p_drill_rok integer default null,
  p_drill_mesic integer default null,
  p_tz text default 'Europe/Prague'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_vysledek jsonb;
  v_tz text;
  v_drill text := coalesce(p_drill_typ, '');
  v_pobocky uuid[];
begin
  if p_service_ids is null or array_length(p_service_ids, 1) is null then
    raise exception 'Chybí servis.' using errcode = '22023';
  end if;
  if auth.role() is distinct from 'service_role' then
    perform public.overit_pristup_ke_statistikam(p_service_ids);
  end if;
  v_pobocky := public._statistiky_pobocky(p_service_ids, p_branch_id);
  v_tz := case
    when p_tz is not null and exists (select 1 from pg_timezone_names n where n.name = p_tz) then p_tz
    else 'Europe/Prague'
  end;

  with z as (
    select x.*,
      -- Peníze a díly: vydáno v období, bez storna (jako „Tržby“).
      (x.koncovy and not x.storno and x.vydano_at is not null
        and (p_od is null or x.vydano_at >= p_od) and (p_do is null or x.vydano_at <= p_do)) as vydano_akt,
      -- Doba: uzavřeno v období včetně storna – stejně jako „Průměrná doba“.
      (x.koncovy and x.vydano_at is not null
        and (p_od is null or x.vydano_at >= p_od) and (p_do is null or x.vydano_at <= p_do)) as uzavreno_akt,
      extract(epoch from (x.vydano_at - x.created_at)) / 86400.0 as dni
    from public._statistiky_zakazky(p_service_ids, v_pobocky, p_od) x
  ),
  zd as (
    select z.*,
      case
        when v_drill = '' then true
        when v_drill = 'status' then z.stav = p_drill_hodnota
        when v_drill = 'device' then z.zarizeni = p_drill_hodnota
        when v_drill = 'month' then z.vydano_at is not null
          and extract(year from z.vydano_at at time zone v_tz)::int = p_drill_rok
          and extract(month from z.vydano_at at time zone v_tz)::int - 1 = p_drill_mesic
        when v_drill = 'repair' then exists (
          select 1 from jsonb_array_elements(z.polozky) p where p ->> 'nazev' = p_drill_hodnota)
        else true
      end as ve_vyberu
    from z
  ),
  kusy as (
    select (k ->> 'id') as product_id,
           case when jsonb_typeof(k -> 'cena') = 'number' then (k ->> 'cena')::numeric end as cena,
           case when jsonb_typeof(k -> 'prodej') = 'number' then (k ->> 'prodej')::numeric end as prodej,
           zd.id as zakazka_id
    from zd
    cross join lateral jsonb_array_elements(zd.polozky) p
    cross join lateral jsonb_array_elements(p -> 'dily') k
    where zd.vydano_akt and zd.ve_vyberu
  ),
  dily as (
    select
      k.product_id,
      count(*) as kusu,
      count(distinct k.zakazka_id) as zakazek,
      coalesce(sum(k.cena), 0) as naklad,
      count(*) filter (where k.cena is null) as bez_ceny,
      coalesce(sum(k.prodej) filter (where k.cena is not null), 0) as prodej_s_cenou,
      coalesce(sum(k.cena) filter (where k.prodej is not null and k.prodej > 0), 0) as naklad_s_prodejem,
      coalesce(sum(k.prodej) filter (where k.cena is not null and k.prodej > 0), 0) as prodej_pro_marzi
    from kusy k
    group by k.product_id
  ),
  doba as (
    select zd.dni, zd.zarizeni, zd.polozky
    from zd
    where zd.uzavreno_akt and zd.ve_vyberu and zd.vydano_at > zd.created_at
  ),
  doba_opravy as (
    -- Zakázka se dvěma různými opravami se počítá u každé z nich jednou.
    select o.nazev, d.dni
    from doba d
    cross join lateral (
      select distinct coalesce(nullif(p ->> 'nazev', ''), 'Bez názvu') as nazev
      from jsonb_array_elements(d.polozky) p
    ) o
  ),
  hodiny_zdroj as (
    select
      t.created_at,
      t.completed_at,
      nullif(trim(coalesce(t.handoff_method, '')), '') as prevzeti,
      nullif(trim(coalesce(t.handback_method, '')), '') as predani,
      coalesce(st.is_final, false) and not public.stav_je_storno(coalesce(nullif(t.status, ''), 'received'), st.label) as vydana
    from public.tickets t
    left join public.service_statuses st
      on st.service_id = t.service_id and st.key = coalesce(nullif(t.status, ''), 'received')
    where t.service_id = any(p_service_ids)
      and t.deleted_at is null
      and not t.ukazka
      and (v_pobocky is null or t.branch_id is null or t.branch_id = any(v_pobocky))
      and (
        ((p_od is null or t.created_at >= p_od) and (p_do is null or t.created_at <= p_do))
        or (t.completed_at is not null and (p_od is null or t.completed_at >= p_od) and (p_do is null or t.completed_at <= p_do))
      )
  ),
  hodiny as (
    select 'prijem' as udalost, h.prevzeti as zpusob, h.created_at at time zone v_tz as cas
    from hodiny_zdroj h
    where (p_od is null or h.created_at >= p_od) and (p_do is null or h.created_at <= p_do)
    union all
    select 'vydej', h.predani, h.completed_at at time zone v_tz
    from hodiny_zdroj h
    where h.vydana and h.completed_at is not null
      and (p_od is null or h.completed_at >= p_od) and (p_do is null or h.completed_at <= p_do)
  )
  select jsonb_build_object(
    'dily', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'productId', d.product_id,
        'name', coalesce(ip.name, case when d.product_id is null then 'Neznámý díl' else 'Smazaný díl' end),
        'kusu', d.kusu, 'zakazek', d.zakazek,
        'naklad', round(d.naklad, 2), 'bezCeny', d.bez_ceny,
        'prodej', round(d.prodej_pro_marzi, 2), 'nakladProMarzi', round(d.naklad_s_prodejem, 2)
      ) order by d.kusu desc, d.naklad desc, coalesce(ip.name, '')), '[]'::jsonb)
      from (select * from dily order by kusu desc, naklad desc limit 30) d
      left join public.inventory_products ip on ip.id::text = d.product_id and ip.service_id = any(p_service_ids)
    ),
    'dilySouhrn', (
      select jsonb_build_object(
        'kusu', coalesce(sum(kusu), 0),
        'druhu', count(*),
        'naklad', round(coalesce(sum(naklad), 0), 2),
        'bezCeny', coalesce(sum(bez_ceny), 0),
        'prodej', round(coalesce(sum(prodej_pro_marzi), 0), 2),
        'nakladProMarzi', round(coalesce(sum(naklad_s_prodejem), 0), 2)
      ) from dily
    ),
    'doba', (
      select jsonb_build_object(
        'pocet', count(*),
        'prumer', round(coalesce(avg(dni), 0)::numeric, 4),
        'median', round(coalesce(percentile_cont(0.5) within group (order by dni), 0)::numeric, 4)
      ) from doba
    ),
    'dobaOpravy', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'name', x.nazev, 'pocet', x.pocet, 'prumer', round(x.prumer::numeric, 4), 'median', round(x.median::numeric, 4)
      ) order by x.pocet desc, x.nazev), '[]'::jsonb)
      from (
        select nazev, count(*) as pocet, avg(dni) as prumer,
               percentile_cont(0.5) within group (order by dni) as median
        from doba_opravy group by nazev order by count(*) desc, nazev limit 12
      ) x
    ),
    'dobaZarizeni', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'name', x.zarizeni, 'pocet', x.pocet, 'prumer', round(x.prumer::numeric, 4), 'median', round(x.median::numeric, 4)
      ) order by x.pocet desc, x.zarizeni), '[]'::jsonb)
      from (
        select zarizeni, count(*) as pocet, avg(dni) as prumer,
               percentile_cont(0.5) within group (order by dni) as median
        from doba group by zarizeni order by count(*) desc, zarizeni limit 12
      ) x
    ),
    -- Den 0 = pondělí, hodina v pásmu servisu; způsob null = neuvedeno.
    'hodiny', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'udalost', x.udalost, 'zpusob', x.zpusob, 'den', x.den, 'hodina', x.hodina, 'pocet', x.pocet
      ) order by x.udalost, x.den, x.hodina, x.zpusob), '[]'::jsonb)
      from (
        select udalost, zpusob,
               extract(isodow from cas)::int - 1 as den,
               extract(hour from cas)::int as hodina,
               count(*) as pocet
        from hodiny group by 1, 2, 3, 4
      ) x
    )
  ) into v_vysledek;

  return v_vysledek;
end;
$$;

comment on function public.statistiky_podrobnosti(uuid[], timestamptz, timestamptz, uuid, text, text, integer, integer, text) is
  'Statistiky: díly na vydaných zakázkách (kusy, nákupní náklad, ceníková prodejní cena), doba zakázky (průměr a medián) celkem/podle opravy/podle zařízení, heatmapa příjmů a výdejů (den × hodina × způsob předání). Práva jako statistiky_prehled.';

revoke all on function public.statistiky_podrobnosti(uuid[], timestamptz, timestamptz, uuid, text, text, integer, integer, text) from public, anon;
grant execute on function public.statistiky_podrobnosti(uuid[], timestamptz, timestamptz, uuid, text, text, integer, integer, text) to authenticated, service_role;

-- ── Členové ────────────────────────────────────────────────────────────────
create or replace function public.statistiky_clenove(
  p_service_ids uuid[],
  p_od timestamptz default null,
  p_do timestamptz default null,
  p_branch_id uuid default null,
  p_prev_od timestamptz default null,
  p_prev_do timestamptz default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_pobocky uuid[];
  v_skryty uuid := public.root_owner_skryty_id();
  v_tech jsonb;
  v_tech_pred jsonb := '[]'::jsonb;
  v_ma_pred boolean := p_prev_od is not null and p_prev_do is not null;
  v_min timestamptz;
  v_vysledek jsonb;
  c_bez constant text := 'Bez technika (portál, automat)';
begin
  if p_service_ids is null or array_length(p_service_ids, 1) is null then
    raise exception 'Chybí servis.' using errcode = '22023';
  end if;
  if auth.role() is distinct from 'service_role' then
    perform public.overit_pristup_ke_statistikam(p_service_ids);
  end if;
  v_pobocky := public._statistiky_pobocky(p_service_ids, p_branch_id);

  -- Přijal / Dokončil / Odpracováno: přesně ta funkce, kterou ukazuje Tým.
  v_tech := public.statistiky_technici(p_service_ids, p_od, p_do, p_branch_id);
  if v_ma_pred then
    v_tech_pred := public.statistiky_technici(p_service_ids, p_prev_od, p_prev_do, p_branch_id);
  end if;
  v_min := case when p_od is null then null when v_ma_pred then least(p_od, p_prev_od) else p_od end;

  with z as (
    select x.*,
      coalesce(nullif(x.assigned_to, v_skryty)::text, 'bez') as klic, -- root → Bez technika
      (x.koncovy and not x.storno and x.vydano_at is not null
        and (p_od is null or x.vydano_at >= p_od) and (p_do is null or x.vydano_at <= p_do)) as vydano_akt,
      (v_ma_pred and x.koncovy and not x.storno and x.vydano_at is not null
        and x.vydano_at >= p_prev_od and x.vydano_at <= p_prev_do) as vydano_pred,
      extract(epoch from (x.vydano_at - x.created_at)) / 86400.0 as dni
    from public._statistiky_zakazky(p_service_ids, v_pobocky, v_min) x
  ),
  penize as (
    select klic,
      count(*) filter (where vydano_akt) as opraveno,
      coalesce(sum(prijem) filter (where vydano_akt), 0) as trzba,
      coalesce(sum(naklad) filter (where vydano_akt), 0) as naklad,
      coalesce(sum(marze) filter (where vydano_akt), 0) as zisk,
      avg(dni) filter (where vydano_akt and vydano_at > created_at) as prumer,
      percentile_cont(0.5) within group (order by dni) filter (where vydano_akt and vydano_at > created_at) as median,
      count(*) filter (where vydano_pred) as opraveno_pred,
      coalesce(sum(prijem) filter (where vydano_pred), 0) as trzba_pred,
      coalesce(sum(naklad) filter (where vydano_pred), 0) as naklad_pred,
      coalesce(sum(marze) filter (where vydano_pred), 0) as zisk_pred,
      percentile_cont(0.5) within group (order by dni) filter (where vydano_pred and vydano_at > created_at) as median_pred
    from z
    group by klic
  ),
  -- Reklamace podle technika původní zakázky; bez zakázky = Bez technika.
  reklamace as (
    select coalesce(nullif(t.assigned_to, v_skryty)::text, 'bez') as klic,
      count(*) filter (where (p_od is null or w.created_at >= p_od) and (p_do is null or w.created_at <= p_do)) as pocet,
      count(*) filter (where v_ma_pred and w.created_at >= p_prev_od and w.created_at <= p_prev_do) as pocet_pred
    from public.warranty_claims w
    left join public.tickets t on t.id = w.source_ticket_id and t.service_id = w.service_id
    where w.service_id = any(p_service_ids)
      and not coalesce(t.ukazka, false)
      and (v_pobocky is null or w.branch_id is null or w.branch_id = any(v_pobocky))
    group by 1
  ),
  tech as (
    select coalesce(e ->> 'userId', case when e ->> 'name' = c_bez then 'bez' else 'jmeno:' || (e ->> 'name') end) as klic, e
    from jsonb_array_elements(v_tech) e
  ),
  tech_pred as (
    select coalesce(e ->> 'userId', case when e ->> 'name' = c_bez then 'bez' else 'jmeno:' || (e ->> 'name') end) as klic, e
    from jsonb_array_elements(v_tech_pred) e
  ),
  klice as (
    select klic from tech
    union select klic from tech_pred
    union select klic from penize where opraveno > 0 or opraveno_pred > 0
    union select klic from reklamace where pocet > 0 or pocet_pred > 0
  ),
  radky as (
    select
      k.klic,
      case when k.klic in ('bez') or k.klic like 'jmeno:%' then null else k.klic end as user_id,
      coalesce(
        t.e ->> 'name', tp.e ->> 'name',
        case when k.klic = 'bez' then c_bez end,
        nullif(trim(pr.nickname), ''),
        'Bez přezdívky (' || left(k.klic, 8) || ')'
      ) as jmeno,
      coalesce((t.e ->> 'prijato')::int, 0) as prijato,
      coalesce((t.e ->> 'dokonceno')::int, 0) as dokonceno,
      coalesce((t.e ->> 'odpracovanoHodin')::numeric, 0) as odpracovano,
      coalesce((t.e ->> 'hodiny')::numeric, 0) as hodiny,
      coalesce((t.e ->> 'trzbaHodin')::numeric, 0) as trzba_hodin,
      coalesce(p.opraveno, 0) as opraveno,
      coalesce(p.trzba, 0) as trzba,
      coalesce(p.naklad, 0) as naklad,
      coalesce(p.zisk, 0) as zisk,
      p.prumer, p.median,
      coalesce(r.pocet, 0) as reklamace,
      coalesce((tp.e ->> 'prijato')::int, 0) as prijato_pred,
      coalesce((tp.e ->> 'dokonceno')::int, 0) as dokonceno_pred,
      coalesce(p.opraveno_pred, 0) as opraveno_pred,
      coalesce(p.trzba_pred, 0) as trzba_pred,
      coalesce(p.naklad_pred, 0) as naklad_pred,
      coalesce(p.zisk_pred, 0) as zisk_pred,
      p.median_pred,
      coalesce(r.pocet_pred, 0) as reklamace_pred
    from klice k
    left join tech t on t.klic = k.klic
    left join tech_pred tp on tp.klic = k.klic
    left join penize p on p.klic = k.klic
    left join reklamace r on r.klic = k.klic
    left join public.profiles pr on pr.id::text = k.klic
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'klic', r.klic, 'userId', r.user_id, 'name', r.jmeno,
    'prijato', r.prijato, 'dokonceno', r.dokonceno, 'opraveno', r.opraveno,
    'odpracovanoHodin', round(r.odpracovano, 2), 'hodiny', round(r.hodiny, 2), 'trzbaHodin', round(r.trzba_hodin, 2),
    'trzba', round(r.trzba, 2), 'naklad', round(r.naklad, 2), 'zisk', round(r.zisk, 2),
    'dobaPrumer', case when r.prumer is null then null else round(r.prumer::numeric, 4) end,
    'dobaMedian', case when r.median is null then null else round(r.median::numeric, 4) end,
    'reklamace', r.reklamace,
    'predchozi', case when v_ma_pred then jsonb_build_object(
      'prijato', r.prijato_pred, 'dokonceno', r.dokonceno_pred, 'opraveno', r.opraveno_pred,
      'trzba', round(r.trzba_pred, 2), 'naklad', round(r.naklad_pred, 2), 'zisk', round(r.zisk_pred, 2),
      'dobaMedian', case when r.median_pred is null then null else round(r.median_pred::numeric, 4) end,
      'reklamace', r.reklamace_pred) end
  ) order by (r.klic = 'bez'), r.trzba desc, r.opraveno desc, r.dokonceno desc, r.prijato desc, r.jmeno), '[]'::jsonb)
  into v_vysledek
  from radky r;

  return v_vysledek;
end;
$$;

comment on function public.statistiky_clenove(uuid[], timestamptz, timestamptz, uuid, timestamptz, timestamptz) is
  'Statistiky po členech: Přijal/Dokončil/Odpracováno ze statistiky_technici (= Tým), opraveno/tržba/zisk/doba z vydaných zakázek přidělených technikovi (stejná pravidla jako statistiky_prehled), reklamace podle technika původní zakázky; i minulé období. Práva jako statistiky_prehled.';

revoke all on function public.statistiky_clenove(uuid[], timestamptz, timestamptz, uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.statistiky_clenove(uuid[], timestamptz, timestamptz, uuid, timestamptz, timestamptz) to authenticated, service_role;
