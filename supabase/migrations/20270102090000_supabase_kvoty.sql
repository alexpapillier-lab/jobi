-- Spotřeba Supabase vůči kvótám tarifu Pro (Provoz → Spotřeba → „Supabase vůči kvótám“)
-- ============================================================================
--
-- Proč: organizace je na tarifu Pro se zapnutým spend capem. Při překročení zahrnuté
-- kvóty může projekt přestat odpovídat nebo přejít jen na čtení – a dosud to nic nehlídalo.
--
-- Zdroje dat:
--   1. Supabase Management API (egress, cached egress, MAU, edge funkce, realtime zprávy
--      a špička spojení, log ingestion, velikost úložiště a DB podle fakturace). Potřebuje
--      tajný access token, který nesmí do prohlížeče → jednou denně ho volá GitHub workflow
--      `.github/workflows/supabase-kvoty.yml` (scripts/kvoty/kvoty.mjs) a výsledek zapíše
--      přes jobi_supabase_kvoty_zapis() do supabase_kvoty_mereni.
--   2. Přímo z databáze (vždy, i bez tokenu): pg_database_size, součet storage.objects
--      a odhad MAU z auth.users / auth.sessions. Počítá se při zápisu i při čtení v adminu.
--
-- Upozornění: když projekce do konce cyklu přesáhne 80 % kvóty, zápis vloží do error_logs
-- řádek s kódem `kvota.<metrika>` (nejvýš jeden za metriku a den). Hodinový hlídač
-- alerts-check bere prefix `kvota.` jako serverovou poruchu → e-mail majiteli s tlumením 6 h.
-- Totéž platí pro ostatní služby (pole `sluzby`): stav pozor/problém → `kvota.<klic>`.
-- Selhání měření přes API se zapíše jako `kvoty_mereni.selhalo` (jen do Centra chyb,
-- e-mail až při běžném prahu množství chyb).
--
-- Bez osobních údajů: ukládají se jen součty. Tabulka nemá RLS politiky; čte ji jen
-- owner_supabase_kvoty() (je_root_owner) a zapisuje jen service_role.
-- Zámky: jen nová tabulka a funkce, žádný ALTER existujících tabulek.
--
-- ROLLBACK (migrace vpřed s tímto obsahem):
--   drop function if exists public.owner_supabase_kvoty();
--   drop function if exists public.jobi_supabase_kvoty_zapis(jsonb);
--   drop function if exists public._supabase_kvoty_ziva(timestamptz);
--   drop function if exists public._supabase_cyklus(timestamptz);
--   drop function if exists public._supabase_kvoty_definice();
--   drop table if exists public.supabase_kvoty_mereni;

create table if not exists public.supabase_kvoty_mereni (
  id bigint generated always as identity primary key,
  mereno timestamptz not null default now(),
  cyklus_od timestamptz not null,
  cyklus_do timestamptz not null,
  -- 'management_api' = metriky z API (a doplněné živé z DB); 'databaze' = API selhalo, jen DB.
  zdroj text not null check (zdroj in ('management_api', 'databaze')),
  -- {"egress": 41800000000, "mau": 11, ...} – bajty u velikostí, jinak počty.
  metriky jsonb not null default '{}'::jsonb,
  -- Technická hláška, proč API neodpovědělo (bez tokenu a hlaviček).
  chyba text,
  -- Ostatní služby, které můžou přerušit provoz (expirace domény a certifikátů, ručně
  -- zadané termíny, plánované workflow GitHubu, buildy Cloudflare Pages):
  -- [{"klic": "tls_appjobi_com", "nazev": "…", "hodnota": "…", "stav": "ok|pozor|problem|nezname", "detail": "…"}]
  sluzby jsonb not null default '[]'::jsonb
);
create index if not exists idx_supabase_kvoty_mereni_mereno on public.supabase_kvoty_mereni (mereno desc);
alter table public.supabase_kvoty_mereni enable row level security;
revoke all on table public.supabase_kvoty_mereni from public, anon, authenticated;
comment on table public.supabase_kvoty_mereni is
  'Denní měření spotřeby Supabase (Management API + DB) vůči kvótám tarifu Pro. Čte jen owner_supabase_kvoty().';

-- Kvóty tarifu Pro (jediný zdroj pravdy; admin si je bere z owner_supabase_kvoty).
-- GB = 10^9 bajtů: konzervativní (dřívější upozornění) proti GiB.
create or replace function public._supabase_kvoty_definice()
returns jsonb language sql immutable parallel safe set search_path = public as $$
  select jsonb_build_array(
    jsonb_build_object('klic', 'egress',           'nazev', 'Egress',                    'kvota', 250e9,   'jednotka', 'bajty', 'druh', 'kumulativni'),
    jsonb_build_object('klic', 'cached_egress',    'nazev', 'Cached egress',             'kvota', 250e9,   'jednotka', 'bajty', 'druh', 'kumulativni'),
    jsonb_build_object('klic', 'storage',          'nazev', 'Úložiště',                  'kvota', 100e9,   'jednotka', 'bajty', 'druh', 'stav'),
    jsonb_build_object('klic', 'db',               'nazev', 'Databáze / disk',           'kvota', 8e9,     'jednotka', 'bajty', 'druh', 'stav'),
    jsonb_build_object('klic', 'mau',              'nazev', 'Aktivní uživatelé (MAU)',   'kvota', 100000,  'jednotka', 'pocet', 'druh', 'kumulativni'),
    jsonb_build_object('klic', 'edge',             'nazev', 'Volání edge funkcí',        'kvota', 2000000, 'jednotka', 'pocet', 'druh', 'kumulativni'),
    jsonb_build_object('klic', 'realtime_zpravy',  'nazev', 'Realtime zprávy',           'kvota', 5000000, 'jednotka', 'pocet', 'druh', 'kumulativni'),
    jsonb_build_object('klic', 'realtime_spojeni', 'nazev', 'Špička realtime spojení',   'kvota', 500,     'jednotka', 'pocet', 'druh', 'stav'),
    jsonb_build_object('klic', 'logy',             'nazev', 'Log ingestion',             'kvota', 20e9,    'jednotka', 'bajty', 'druh', 'kumulativni', 'uctujeOd', '2027-01-01')
  );
$$;

-- Fakturační cyklus organizace: od 18. do 18. (UTC).
create or replace function public._supabase_cyklus(p_ted timestamptz default now(), out od timestamptz, out "do" timestamptz)
language sql immutable parallel safe set search_path = public as $$
  with t as (select (p_ted at time zone 'UTC') as u),
       z as (select case when extract(day from u) >= 18
                         then date_trunc('month', u) + interval '17 days'
                         else date_trunc('month', u) - interval '1 month' + interval '17 days' end as zac
               from t)
  select zac at time zone 'UTC', (zac + interval '1 month') at time zone 'UTC' from z;
$$;

-- Metriky, které jdou změřit přímo v databázi (bez tokenu).
-- MAU je odhad: uživatelé přihlášení nebo s obnovenou relací od začátku cyklu
-- (Supabase počítá totéž – přihlášení nebo obnovení tokenu v cyklu).
create or replace function public._supabase_kvoty_ziva(p_od timestamptz)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_storage bigint;
  v_mau bigint;
begin
  if to_regclass('storage.objects') is not null then
    execute $q$ select coalesce(sum(nullif(metadata->>'size', '')::bigint), 0) from storage.objects $q$ into v_storage;
  end if;
  if to_regclass('auth.sessions') is not null then
    execute $q$
      select count(*) from (
        select id as uid from auth.users where last_sign_in_at >= $1
        union
        select user_id from auth.sessions where coalesce(refreshed_at::timestamptz, updated_at, created_at) >= $1
      ) x
    $q$ into v_mau using p_od;
  else
    select count(*) into v_mau from auth.users where last_sign_in_at >= p_od;
  end if;
  return jsonb_build_object('db', pg_database_size(current_database()), 'storage', v_storage, 'mau', v_mau);
end;
$$;
revoke all on function public._supabase_kvoty_ziva(timestamptz) from public, anon, authenticated;

-- Zápis měření z GitHub workflow (jen service_role). Vstup:
--   { "metriky": { "egress": 123, ... } | null, "chyba": "…" | null, "beh": "url běhu" | null,
--     "sluzby": [{ "klic", "nazev", "hodnota", "stav", "detail" }] | null }
-- Chybějící db/storage/mau se doplní z databáze. Vrací uložené metriky a seznam překročení.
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
  -- Živé hodnoty z DB jen tam, kde API nic nedalo.
  v_metriky := public._supabase_kvoty_ziva(v_cyklus.od) || v_api;

  insert into public.supabase_kvoty_mereni (mereno, cyklus_od, cyklus_do, zdroj, metriky, chyba, sluzby)
  values (v_ted, v_cyklus.od, v_cyklus."do", case when v_api = '{}'::jsonb then 'databaze' else 'management_api' end, v_metriky, v_chyba, v_sluzby);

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

-- Čtení pro admin (jen majitel aplikace): kvóty, cyklus, živé hodnoty z DB a měření
-- za aktuální a předchozí cyklus (pro projekci a trend).
create or replace function public.owner_supabase_kvoty()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_cyklus record;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  select * into v_cyklus from public._supabase_cyklus(now());
  return jsonb_build_object(
    'ted', now(),
    'cyklusOd', v_cyklus.od,
    'cyklusDo', v_cyklus."do",
    'kvoty', public._supabase_kvoty_definice(),
    'ziva', public._supabase_kvoty_ziva(v_cyklus.od),
    'mereni', coalesce((
      select jsonb_agg(jsonb_build_object('mereno', m.mereno, 'cyklusOd', m.cyklus_od, 'zdroj', m.zdroj, 'metriky', m.metriky,
                                          'chyba', nullif(public._provoz_sanitizuj(m.chyba, 300), ''), 'sluzby', m.sluzby) order by m.mereno)
        from public.supabase_kvoty_mereni m
       where m.mereno >= v_cyklus.od - interval '1 month'
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.owner_supabase_kvoty() from public, anon;
grant execute on function public.owner_supabase_kvoty() to authenticated;
