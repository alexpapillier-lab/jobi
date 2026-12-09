-- Rezervace: změna / zrušení zákazníkem (B2) a připomínka den předem (B3)
-- ============================================================================
--
-- B2: zákazník dostane v e-mailu odkaz appjobi.com/rezervace/?t=<zmena_token>
--     (web/rezervace → edge funkce rezervace-zakaznik). Token je náhodné uuid
--     jako u odhlášení z připomínek (customers.odhlaseni_token); platí jen do
--     termínu (rezervaceServis.ts → muzeZmenit). Změnu zapíše edge funkce do
--     `historie` a servisu pošle e-mail.
-- B3: plánovač každou hodinu zavolá edge funkci rezervace-pripominka
--     (tajemství z Vaultu, vzor preprava_dpd / gdpr_anonymizace). Funkce si
--     rezervaci „zabere“ podmíněným updatem `pripominka_at` (is null), takže
--     souběžné ani opakované běhy nepošlou připomínku dvakrát.
--
-- Bezpečné za běhu: sloupce bez volatilního výchozího (jen změna katalogu),
-- token pro nové řádky z výchozího, pro otevřené rezervace doplní update
-- (jsou jich desítky). lock_timeout chrání před frontou zámků.
--
-- ROLLBACK (migrace vpřed s tímto obsahem):
--   select cron.unschedule('jobi-rezervace-pripominka');
--   drop function if exists public.rezervace_pripominka_tick();
--   drop function if exists public.rezervace_pripominka_cron_secret();
--   alter table public.bookings drop column if exists zmena_token,
--     drop column if exists historie, drop column if exists pripominka_at;
--   (Starší aplikace sloupce nečte; odkazy z už odeslaných e-mailů pak skončí
--   hláškou „Odkaz je neplatný“.)

set local lock_timeout = '3s';

alter table public.bookings
  add column if not exists zmena_token uuid,
  add column if not exists historie jsonb not null default '[]'::jsonb,
  add column if not exists pripominka_at timestamptz;

alter table public.bookings alter column zmena_token set default gen_random_uuid();
update public.bookings set zmena_token = gen_random_uuid()
 where zmena_token is null and status in ('new', 'confirmed');

create unique index if not exists bookings_zmena_token_key on public.bookings (zmena_token);
-- Kandidáti připomínky: potvrzené, ještě nepřipomenuté, podle termínu.
create index if not exists bookings_pripominka_idx on public.bookings (preferred_at)
  where status = 'confirmed' and pripominka_at is null;

comment on column public.bookings.zmena_token is
  'Token odkazu pro zákazníka (appjobi.com/rezervace/?t=…) – změna termínu nebo zrušení, platí jen do termínu.';
comment on column public.bookings.historie is
  'Změny provedené zákazníkem přes odkaz: {at, kdo: "zakaznik", akce: "zrusil"|"presunul", z, na}.';
comment on column public.bookings.pripominka_at is
  'Kdy odešla (nebo se zpracovala) připomínka den před termínem; null = ještě ne. Při změně termínu se nuluje.';

-- ---------------------------------------------------------------------------
-- Tajemství a hodinový tik
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_namespace where nspname = 'vault') then
    raise notice 'Vault není k dispozici – tajemství rezervace_pripominka_cron_secret se nezaložilo.';
    return;
  end if;
  if not exists (select 1 from vault.secrets where name = 'rezervace_pripominka_cron_secret') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
      'rezervace_pripominka_cron_secret',
      'Sdílené tajemství pro plánované volání edge funkce rezervace-pripominka (pg_cron → pg_net).'
    );
  end if;
exception
  when insufficient_privilege or undefined_table or undefined_function or undefined_object then
    raise notice 'Vault se nepodařilo použít (%). Tajemství rezervace_pripominka_cron_secret založ ručně.', sqlerrm;
end $$;

create or replace function public.rezervace_pripominka_cron_secret()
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
   where name = 'rezervace_pripominka_cron_secret' order by created_at desc limit 1;
  return v;
end;
$$;
revoke all on function public.rezervace_pripominka_cron_secret() from public, anon, authenticated;
grant execute on function public.rezervace_pripominka_cron_secret() to service_role;

create or replace function public.rezervace_pripominka_tick()
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_secret text;
  v_request_id bigint;
begin
  -- Bez potvrzené rezervace na zítřek se edge funkce vůbec nevolá.
  if not exists (
    select 1 from public.bookings
     where status = 'confirmed' and pripominka_at is null
       and preferred_at between now() + interval '3 hours' and now() + interval '48 hours'
  ) then
    return;
  end if;
  if not exists (select 1 from pg_extension where extname = 'pg_net') then
    raise notice 'pg_net není zapnutý – rezervace_pripominka_tick nemá jak zavolat edge funkci.';
    return;
  end if;
  v_secret := public.rezervace_pripominka_cron_secret();
  if v_secret is null or v_secret = '' then
    raise notice 'Chybí tajemství rezervace_pripominka_cron_secret ve Vaultu – tik se přeskočil.';
    return;
  end if;
  select net.http_post(
    url := 'https://ijtvcgolsdsrquqbvjrz.supabase.co/functions/v1/rezervace-pripominka',
    body := jsonb_build_object('secret', v_secret),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 60000
  ) into v_request_id;
end;
$$;
revoke all on function public.rezervace_pripominka_tick() from public, anon, authenticated;
grant execute on function public.rezervace_pripominka_tick() to service_role;

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron není k dispozici – připomínky rezervací se nenaplánovaly.';
    return;
  end if;
  create extension if not exists pg_cron;
  perform cron.unschedule('jobi-rezervace-pripominka')
  where exists (select 1 from cron.job where jobname = 'jobi-rezervace-pripominka');
  -- Každou hodinu v 15. minutě; kdy přesně poslat, rozhoduje funkce (den předem od 9:00 pražského času).
  perform cron.schedule('jobi-rezervace-pripominka', '15 * * * *', 'SELECT public.rezervace_pripominka_tick()');
exception
  when insufficient_privilege or undefined_table or undefined_function or undefined_object then
    raise notice 'pg_cron se nepodařilo nastavit (%). Tik rezervace_pripominka_tick() naplánuj ručně.', sqlerrm;
end $$;
