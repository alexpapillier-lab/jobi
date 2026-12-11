-- Přeprava PPL ze Zásilek (přesuny mezi pobočkami) – vedle DPD.
--
-- Stejný princip jako 20261023150000_zasilky_dpd.sql: volání PPL (CPL API,
-- myAPI2) dělá edge funkce zasilka-ppl s přístupem servisu z Vaultu; klient
-- sem nikdy nezapisuje a secret nevidí. Zapíná a přístup zadává majitel
-- aplikace (Owner → Přeprava PPL). Bez nastavení se v Zásilkách nic neukáže.
--
-- PPL svoz se přes API neobjednává: pravidelný denní svoz má účet jen na
-- registrované adrese. Pobočka s takovým svozem má příznak branches.ppl_svoz
-- a zásilky z ní mají v Zásilkách PPL jako výchozího dopravce.
--
-- Jen přidává (nové tabulky, funkce, sloupec s výchozí hodnotou).
--
--   preprava_ppl                – nastavení servisu (zapnuto, client_id, produkt)
--   preprava_ppl_nastav()       – zápis nastavení a secretu (jen root owner)
--   preprava_ppl_secret()       – secret z Vaultu (jen service_role)
--   ticket_shipment_ppl         – zásilky PPL k zásilkám (zapisuje jen funkce)
--   branches.ppl_svoz           – pobočka má pravidelný svoz PPL
--   preprava_ppl_tick()         – hodinový tik: sledování odeslaných zásilek
-- Kdo smí objednat: stejné pravidlo jako u DPD (zasilka_dpd_smi).

-- ── 1. Nastavení servisu ────────────────────────────────────────────────────
create table if not exists public.preprava_ppl (
  service_id uuid primary key references public.services(id) on delete cascade,
  zapnuto boolean not null default false,
  client_id text,
  produkt text not null default 'PRIV' check (produkt ~ '^[A-Z0-9]{2,8}$'),
  ma_klic boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
comment on table public.preprava_ppl is
  'Přeprava PPL ze Zásilek: zapnutí a účet PPL (CPL API) servisu. Client secret je ve Vaultu (ppl_client_secret:<service_id>), tady jen příznak ma_klic. Zapisuje jen preprava_ppl_nastav (root owner).';
comment on column public.preprava_ppl.produkt is 'Typ produktu PPL (productType), např. PRIV nebo BUSS – podle smlouvy servisu.';

alter table public.preprava_ppl enable row level security;
revoke all on public.preprava_ppl from anon;
revoke insert, update, delete on public.preprava_ppl from authenticated;

drop policy if exists "preprava_ppl_cte" on public.preprava_ppl;
create policy "preprava_ppl_cte" on public.preprava_ppl
  for select to authenticated
  using (public.zasilka_clen(service_id) or public.je_root_owner());
drop policy if exists preprava_ppl_jen_zapnuty_servis on public.preprava_ppl;
create policy preprava_ppl_jen_zapnuty_servis on public.preprava_ppl as restrictive for select to authenticated
  using (not (service_id = any ((select public.vypnute_servisy())::uuid[])));

drop trigger if exists trg_brana_zapisu on public.preprava_ppl;
create trigger trg_brana_zapisu before insert or update or delete on public.preprava_ppl
  for each row execute function public._brana_zapisu();

create or replace function public.preprava_ppl_nastav(
  p_service_id uuid,
  p_zapnuto boolean,
  p_client_id text,
  p_produkt text default 'PRIV',
  p_secret text default null
)
returns void
language plpgsql
security definer
set search_path = public, vault, extensions
as $$
declare
  v_nazev text := 'ppl_client_secret:' || p_service_id::text;
  v_id uuid;
  v_secret text := nullif(btrim(coalesce(p_secret, '')), '');
  v_produkt text := upper(coalesce(nullif(btrim(coalesce(p_produkt, '')), ''), 'PRIV'));
begin
  if not public.je_root_owner() then
    raise exception 'Přepravu PPL nastavuje jen majitel aplikace.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.services where id = p_service_id) then
    raise exception 'Servis neexistuje.' using errcode = 'P0002';
  end if;
  if v_produkt !~ '^[A-Z0-9]{2,8}$' then
    raise exception 'Neplatný typ produktu PPL.' using errcode = '22023';
  end if;
  if v_secret is not null then
    select id into v_id from vault.secrets where name = v_nazev;
    if v_id is null then
      perform vault.create_secret(v_secret, v_nazev, 'Client secret PPL CPL API servisu (Zásilky → PPL).');
    else
      perform vault.update_secret(v_id, v_secret);
    end if;
  end if;
  insert into public.preprava_ppl as p (service_id, zapnuto, client_id, produkt, ma_klic, updated_at, updated_by)
  values (p_service_id, coalesce(p_zapnuto, false), nullif(btrim(coalesce(p_client_id, '')), ''), v_produkt,
          v_secret is not null or exists (select 1 from vault.secrets where name = v_nazev), now(), auth.uid())
  on conflict (service_id) do update
     set zapnuto = excluded.zapnuto, client_id = excluded.client_id, produkt = excluded.produkt,
         ma_klic = excluded.ma_klic, updated_at = now(), updated_by = auth.uid();
end;
$$;
revoke all on function public.preprava_ppl_nastav(uuid, boolean, text, text, text) from public, anon;
grant execute on function public.preprava_ppl_nastav(uuid, boolean, text, text, text) to authenticated;

create or replace function public.preprava_ppl_secret(p_service_id uuid)
returns text
language plpgsql
security definer
stable
set search_path = public, vault, extensions
as $$
declare
  v text;
begin
  select decrypted_secret into v from vault.decrypted_secrets
   where name = 'ppl_client_secret:' || p_service_id::text
   order by created_at desc limit 1;
  return v;
end;
$$;
revoke all on function public.preprava_ppl_secret(uuid) from public, anon, authenticated;
grant execute on function public.preprava_ppl_secret(uuid) to service_role;

-- ── 2. Pobočka s pravidelným svozem PPL ─────────────────────────────────────
alter table public.branches
  add column if not exists ppl_svoz boolean not null default false;
comment on column public.branches.ppl_svoz is
  'Pobočka má pravidelný denní svoz PPL (registrovaná adresa účtu PPL). Zásilky z ní mají v Zásilkách PPL jako výchozího dopravce.';

-- ── 3. Zásilky PPL k zásilkám ───────────────────────────────────────────────
create table if not exists public.ticket_shipment_ppl (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete cascade,
  shipment_id uuid not null references public.ticket_shipments(id) on delete restrict,
  parcels integer not null check (parcels between 1 and 20),
  produkt text not null,
  reference text not null,
  batch_id text,
  shipment_numbers text[] not null default '{}',
  -- pending = dávka u PPL se ještě zpracovává (bez čísla / štítku),
  -- error = PPL dávku odmítlo (zásilka nevznikla, jde založit znovu).
  status text not null check (status in ('pending', 'created', 'in_transit', 'delivered', 'cancelled', 'error')),
  status_text text,
  last_error text,
  delivered_at timestamptz,
  tracking_at timestamptz,
  label_pdf text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  cancelled_by uuid references auth.users(id) on delete set null,
  cancelled_at timestamptz
);
comment on table public.ticket_shipment_ppl is
  'Zásilky PPL k zásilkám mezi pobočkami. Zapisuje jen edge funkce zasilka-ppl (service_role). label_pdf = štítek PDF v base64.';

-- Jedna živá zásilka PPL na zásilku; po zrušení nebo chybě jde založit znovu.
create unique index if not exists ticket_shipment_ppl_jedna_ziva
  on public.ticket_shipment_ppl (shipment_id) where status not in ('cancelled', 'error');
create index if not exists ticket_shipment_ppl_sledovat
  on public.ticket_shipment_ppl (status) where status in ('pending', 'created', 'in_transit');
create index if not exists ticket_shipment_ppl_servis
  on public.ticket_shipment_ppl (service_id, created_at);

alter table public.ticket_shipment_ppl enable row level security;
revoke all on public.ticket_shipment_ppl from anon;
revoke insert, update, delete on public.ticket_shipment_ppl from authenticated;

drop policy if exists "ticket_shipment_ppl_cte" on public.ticket_shipment_ppl;
create policy "ticket_shipment_ppl_cte" on public.ticket_shipment_ppl
  for select to authenticated
  using (public.zasilka_clen(service_id));
drop policy if exists ticket_shipment_ppl_jen_zapnuty_servis on public.ticket_shipment_ppl;
create policy ticket_shipment_ppl_jen_zapnuty_servis on public.ticket_shipment_ppl as restrictive for select to authenticated
  using (not (service_id = any ((select public.vypnute_servisy())::uuid[])));
-- Žádné insert/update/delete politiky: zapisuje jen service_role.

drop trigger if exists trg_brana_zapisu on public.ticket_shipment_ppl;
create trigger trg_brana_zapisu before insert or update or delete on public.ticket_shipment_ppl
  for each row execute function public._brana_zapisu();

-- Koncept s živou zásilkou PPL nejde smazat (u PPL by visela bez vazby).
create or replace function public.ticket_shipments_ppl_nesmazat()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.ticket_shipment_ppl p where p.shipment_id = old.id and p.status not in ('cancelled', 'error')) then
    raise exception 'Zásilka má založenou přepravu PPL – nejdřív ji zrušte.' using errcode = '42501';
  end if;
  delete from public.ticket_shipment_ppl p where p.shipment_id = old.id;
  return old;
end;
$$;
revoke all on function public.ticket_shipments_ppl_nesmazat() from public, anon, authenticated;

drop trigger if exists trg_ticket_shipments_ppl_nesmazat on public.ticket_shipments;
create trigger trg_ticket_shipments_ppl_nesmazat
  before delete on public.ticket_shipments
  for each row execute function public.ticket_shipments_ppl_nesmazat();

-- ── 4. Hodinový tik: sledování zásilek ──────────────────────────────────────
do $$
begin
  if not exists (select 1 from pg_namespace where nspname = 'vault') then
    raise notice 'Vault není k dispozici – tajemství preprava_ppl_cron_secret se nezaložilo.';
    return;
  end if;
  if not exists (select 1 from vault.secrets where name = 'preprava_ppl_cron_secret') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
      'preprava_ppl_cron_secret',
      'Sdílené tajemství pro plánované volání edge funkce zasilka-ppl (sledování zásilek).'
    );
  end if;
exception
  when insufficient_privilege or undefined_table or undefined_function or undefined_object then
    raise notice 'Vault se nepodařilo použít (%). Tajemství preprava_ppl_cron_secret založ ručně.', sqlerrm;
end $$;

create or replace function public.preprava_ppl_cron_secret()
returns text
language plpgsql
security definer
stable
set search_path = public, vault, extensions
as $$
declare
  v text;
begin
  select decrypted_secret into v from vault.decrypted_secrets
   where name = 'preprava_ppl_cron_secret' order by created_at desc limit 1;
  return v;
end;
$$;
revoke all on function public.preprava_ppl_cron_secret() from public, anon, authenticated;
grant execute on function public.preprava_ppl_cron_secret() to service_role;

create or replace function public.preprava_ppl_tick()
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_secret text;
  v_request_id bigint;
begin
  -- Bez rozjetých zásilek se edge funkce vůbec nevolá.
  if not exists (select 1 from public.ticket_shipment_ppl where status in ('pending', 'created', 'in_transit')) then
    return;
  end if;
  if not exists (select 1 from pg_extension where extname = 'pg_net') then
    raise notice 'pg_net není zapnutý – preprava_ppl_tick nemá jak zavolat edge funkci.';
    return;
  end if;
  v_secret := public.preprava_ppl_cron_secret();
  if v_secret is null or v_secret = '' then
    raise notice 'Chybí tajemství preprava_ppl_cron_secret ve Vaultu – tik se přeskočil.';
    return;
  end if;
  select net.http_post(
    url := 'https://ijtvcgolsdsrquqbvjrz.supabase.co/functions/v1/zasilka-ppl',
    body := jsonb_build_object('secret', v_secret, 'action', 'track_all'),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 60000
  ) into v_request_id;
end;
$$;
revoke all on function public.preprava_ppl_tick() from public, anon, authenticated;
grant execute on function public.preprava_ppl_tick() to service_role;

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron není k dispozici – sledování PPL se nenaplánovalo.';
    return;
  end if;
  create extension if not exists pg_cron;
  perform cron.unschedule('jobi-preprava-ppl')
  where exists (select 1 from cron.job where jobname = 'jobi-preprava-ppl');
  -- Ve 35. minutě každou hodinu 5–18 UTC, po–so (DPD běží ve 25.).
  perform cron.schedule('jobi-preprava-ppl', '35 5-18 * * 1-6', 'SELECT public.preprava_ppl_tick()');
exception
  when insufficient_privilege or undefined_table or undefined_function or undefined_object then
    raise notice 'pg_cron se nepodařilo nastavit (%). Tik preprava_ppl_tick() naplánuj ručně.', sqlerrm;
end $$;
