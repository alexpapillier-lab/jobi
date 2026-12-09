-- Měření Supabase se scoped tokenem: denní počty z logů projektu
-- ============================================================================
--
-- Proč: nedokumentovaný endpoint /platform/organizations/{slug}/usage (migrace
-- 20270102090000) nepřijímá omezený (scoped) access token – vrací 401 „Unsupported access
-- token“. Token s plným přístupem k účtu do GitHubu nechceme. Dokumentované /v1 API
-- pro scoped token (analytics:read) umí jen logy projektu (logs.all, SQL nad logy,
-- retence 7 dní na tarifu Pro), ne usage organizace.
--
-- Co se z logů dá spočítat: volání edge funkcí (počet záznamů function_edge_logs).
-- Egress, cached egress, realtime zprávy a špička spojení ani log ingestion v logech
-- nejsou → admin je ukáže jako „nezjištěno“ (ověřit v dashboardu → Usage).
--
-- Workflow každý den pošle počty za posledních 6 celých dní (UTC) v poli
-- p_mereni.dny = {"edge": {"2026-12-08": 3443, ...}}. Ukládají se do supabase_kvoty_dny
-- (den + metrika, novější měření přepíše starší), takže výpadek běhu se do týdne dožene.
-- Hodnota za cyklus = průměr známých celých dní v cyklu × uplynulé dny cyklu.
--
-- ROLLBACK (migrace vpřed s tímto obsahem):
--   obnovit jobi_supabase_kvoty_zapis z 20270102090000 (bez _supabase_kvoty_z_logu),
--   drop function if exists public._supabase_kvoty_z_logu(jsonb, timestamptz, timestamptz);
--   drop table if exists public.supabase_kvoty_dny;

create table if not exists public.supabase_kvoty_dny (
  den date not null,
  metrika text not null check (metrika in ('edge')),
  hodnota bigint not null check (hodnota >= 0),
  mereno timestamptz not null default now(),
  primary key (den, metrika)
);
alter table public.supabase_kvoty_dny enable row level security;
revoke all on table public.supabase_kvoty_dny from public, anon, authenticated;
comment on table public.supabase_kvoty_dny is
  'Denní počty z logů Supabase (Management API /v1 logs.all) pro odhad kvót. Zapisuje jen jobi_supabase_kvoty_zapis.';

-- Uloží denní počty (jen známé metriky, celé dny, nejvýš 8 dní zpět) a vrátí odhad za cyklus.
create or replace function public._supabase_kvoty_z_logu(p_dny jsonb, p_od timestamptz, p_ted timestamptz)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_dnes date := (p_ted at time zone 'UTC')::date;
  v_od date := (p_od at time zone 'UTC')::date;
  v_uplynulo double precision := extract(epoch from (p_ted - p_od)) / 86400;
  v_vysledek jsonb := '{}'::jsonb;
  r record;
begin
  if jsonb_typeof(p_dny) = 'object' then
    insert into public.supabase_kvoty_dny (den, metrika, hodnota, mereno)
    select d.key::date, m.key, (d.value)::bigint, p_ted
      from jsonb_each(p_dny) m
      cross join lateral jsonb_each(case when jsonb_typeof(m.value) = 'object' then m.value else '{}'::jsonb end) d
     where m.key in ('edge')
       and d.key ~ '^\d{4}-\d{2}-\d{2}$'
       and jsonb_typeof(d.value) = 'number' and (d.value)::numeric >= 0
       and d.key::date < v_dnes and d.key::date >= v_dnes - 8
    on conflict (den, metrika) do update set hodnota = excluded.hodnota, mereno = excluded.mereno;
  end if;

  for r in
    select metrika, sum(hodnota)::double precision as soucet, count(*) as dni
      from public.supabase_kvoty_dny
     where den >= v_od and den < v_dnes
     group by metrika
  loop
    v_vysledek := v_vysledek || jsonb_build_object(r.metrika, round(r.soucet / r.dni * greatest(v_uplynulo, 1)));
  end loop;
  return v_vysledek;
end;
$$;
revoke all on function public._supabase_kvoty_z_logu(jsonb, timestamptz, timestamptz) from public, anon, authenticated;

-- Zápis měření (jen service_role) – beze změny proti 20270102090000 kromě zdroje metrik:
-- přibyly odhady z denních počtů v logech (p_mereni.dny); měření s dny bez chyby má zdroj
-- 'management_api' (data z /v1 API).
create or replace function public.jobi_supabase_kvoty_zapis(p_mereni jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_ted timestamptz := now();
  v_cyklus record;
  v_api jsonb := case when jsonb_typeof(p_mereni->'metriky') = 'object' then p_mereni->'metriky' else '{}'::jsonb end;
  v_chyba text := nullif(public._provoz_sanitizuj(p_mereni->>'chyba', 500), '');
  v_metriky jsonb;
  v_podil double precision;
  v_def jsonb;
  v_hodnota double precision;
  v_projekce double precision;
  v_kvota double precision;
  v_procent integer;
  v_prekroceni jsonb := '[]'::jsonb;
  v_sluzby jsonb := '[]'::jsonb;
  v_s jsonb;
begin
  -- Ostatní služby: jen položky se známým tvarem, texty zkrácené a vyčištěné.
  if jsonb_typeof(p_mereni->'sluzby') = 'array' then
    select coalesce(jsonb_agg(jsonb_build_object(
             'klic', left(regexp_replace(x->>'klic', '[^a-z0-9_]', '_', 'g'), 60),
             'nazev', left(x->>'nazev', 120),
             'hodnota', left(x->>'hodnota', 120),
             'stav', case when x->>'stav' in ('ok', 'pozor', 'problem') then x->>'stav' else 'nezname' end,
             'detail', public._provoz_sanitizuj(x->>'detail', 300))), '[]'::jsonb)
      into v_sluzby
      from jsonb_array_elements(p_mereni->'sluzby') x
     where jsonb_typeof(x) = 'object' and coalesce(x->>'klic', '') <> '' and coalesce(x->>'nazev', '') <> '';
  end if;
  select * into v_cyklus from public._supabase_cyklus(v_ted);
  -- Ponechá jen číselné hodnoty známých metrik (nic jiného se do tabulky nedostane).
  select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) into v_api
    from jsonb_each(v_api) as e(k, v)
   where jsonb_typeof(v) = 'number'
     and k in (select d->>'klic' from jsonb_array_elements(public._supabase_kvoty_definice()) d);
  -- Živé hodnoty z DB a odhady z denních počtů v logech jen tam, kde API nic nedalo.
  v_metriky := public._supabase_kvoty_ziva(v_cyklus.od) || public._supabase_kvoty_z_logu(p_mereni->'dny', v_cyklus.od, v_ted) || v_api;

  insert into public.supabase_kvoty_mereni (mereno, cyklus_od, cyklus_do, zdroj, metriky, chyba, sluzby)
  values (v_ted, v_cyklus.od, v_cyklus."do", case when v_api <> '{}'::jsonb or (v_chyba is null and jsonb_typeof(p_mereni->'dny') = 'object') then 'management_api' else 'databaze' end, v_metriky, v_chyba, v_sluzby);

  -- Podíl uplynulého cyklu; první den se kumulativní projekce nedělá (příliš krátký vzorek).
  v_podil := extract(epoch from (v_ted - v_cyklus.od)) / extract(epoch from (v_cyklus."do" - v_cyklus.od));

  for v_def in select * from jsonb_array_elements(public._supabase_kvoty_definice()) loop
    continue when coalesce(jsonb_typeof(v_metriky->(v_def->>'klic')), '') <> 'number';
    -- Log ingestion se účtuje od 1. 1. 2027: hlásí se jen cykly, které do té doby zasahují.
    continue when v_def ? 'uctujeOd' and v_cyklus."do" <= (v_def->>'uctujeOd')::timestamptz;
    v_hodnota := (v_metriky->>(v_def->>'klic'))::double precision;
    v_kvota := (v_def->>'kvota')::double precision;
    v_projekce := case when v_def->>'druh' = 'kumulativni' and v_podil >= 1.0 / 30
                       then greatest(v_hodnota, v_hodnota / v_podil) else v_hodnota end;
    continue when v_projekce < 0.8 * v_kvota;
    v_procent := round(100 * v_projekce / v_kvota);
    v_prekroceni := v_prekroceni || jsonb_build_object('klic', v_def->>'klic', 'procent', v_procent);
    -- Nejvýš jeden záznam za metriku a den (workflow se dá spustit i ručně).
    if not exists (select 1 from public.error_logs where code = 'kvota.' || (v_def->>'klic') and created_at >= date_trunc('day', v_ted)) then
      insert into public.error_logs (code, message, source, platform, context)
      values ('kvota.' || (v_def->>'klic'),
              format('Supabase %s: projekce do konce cyklu %s %% kvóty tarifu Pro (spend cap)', v_def->>'nazev', v_procent),
              'supabase-kvoty', 'server',
              jsonb_build_object('hodnota', v_hodnota, 'projekce', round(v_projekce::numeric), 'kvota', v_kvota,
                                 'cyklusOd', v_cyklus.od, 'cyklusDo', v_cyklus."do", 'beh', left(p_mereni->>'beh', 300)));
    end if;
  end loop;

  for v_s in select * from jsonb_array_elements(v_sluzby) loop
    continue when v_s->>'stav' not in ('pozor', 'problem');
    v_prekroceni := v_prekroceni || jsonb_build_object('klic', v_s->>'klic', 'stav', v_s->>'stav');
    if not exists (select 1 from public.error_logs where code = 'kvota.' || (v_s->>'klic') and created_at >= date_trunc('day', v_ted)) then
      insert into public.error_logs (code, message, source, platform, context)
      values ('kvota.' || (v_s->>'klic'),
              format('%s: %s%s', v_s->>'nazev', v_s->>'hodnota', coalesce(' – ' || nullif(v_s->>'detail', ''), '')),
              'supabase-kvoty', 'server', jsonb_build_object('stav', v_s->>'stav', 'beh', left(p_mereni->>'beh', 300)));
    end if;
  end loop;

  if v_chyba is not null and not exists (select 1 from public.error_logs where code = 'kvoty_mereni.selhalo' and created_at >= date_trunc('day', v_ted)) then
    insert into public.error_logs (code, message, source, platform, context)
    values ('kvoty_mereni.selhalo', 'Měření spotřeby Supabase přes Management API selhalo: ' || public._provoz_sanitizuj(v_chyba, 300),
            'supabase-kvoty', 'server', jsonb_build_object('beh', left(p_mereni->>'beh', 300)));
  end if;

  return jsonb_build_object('metriky', v_metriky, 'prekroceni', v_prekroceni, 'cyklusOd', v_cyklus.od, 'cyklusDo', v_cyklus."do");
end;
$$;
revoke all on function public.jobi_supabase_kvoty_zapis(jsonb) from public, anon, authenticated;
grant execute on function public.jobi_supabase_kvoty_zapis(jsonb) to service_role;
