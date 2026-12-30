-- SMS přes iPhone: potvrzené převzetí, měření buzení a platnost TestFlightu.
--
-- 1) Převzetí na dva kroky. sms_brana_vyzvedni označí SMS jako vydanou, i když se
--    odpověď do telefonu ztratí; taková SMS neodejde a skončí jako nejistá. Nově
--    sms_brana_vyzvedni2 zprávu jen nabídne (stav zůstává „ceka“) a teprve
--    sms_brana_prevzato ji telefonu vydá. Telefon odešle jen id, která prevzato
--    vrátí. O každé zprávě rozhoduje zámek jejího řádku: buď ji dostane telefon,
--    nebo ji někdo stáhne, propadne či odejde s odpojeným telefonem, nikdy obojí.
--    Starší aplikace volá dál sms_brana_vyzvedni, ta se nemění.
-- 2) Měření buzení (sms_brana_buzeni): kdy se žádalo, co odpověděl Apple, kdy se
--    telefon probudil. Bez obsahu SMS a čísel zákazníků, po 30 dnech se maže.
-- 3) Telefon hlásí sestavení aplikace a konec platnosti zkušební verze.
--
-- Přepsané funkce (poslední znění + uvedená změna):
--   _sms_brana_uzavri  (20270226100000) – „propadlo“ nepřepíše už vydanou zprávu
--   _sms_brana_online  (20270303100000) – nabídnutá a 3 minuty nepotvrzená = potíž
--   _sms_brana_probud  (20270303100000) – založí záznam o buzení a pošle jeho id
--   sms_brany_prehled  (20270303100000) – navíc sestaveni a testflight_do
-- Beze změny vyhovují, protože nepotvrzená zpráva je pořád „ceka“: sms_brana_uklid,
-- _sms_brana_budik, _sms_brana_budik_hovory, sms_brana_stahni, sms_brana_vysledek,
-- _sms_brana_odpoj_telefon, sms_vypadky_hlidej, sms_telefony_stav, sms_brana_zkouska_stav.
-- Nasadit PŘED funkcí sms-budik (ta zapisuje přes sms_brana_buzeni_apple).

set local lock_timeout = '3s';

-- ── 1. Potvrzené převzetí ──────────────────────────────────────────────────
alter table public.sms_brana_fronta add column if not exists nabidnuto_at timestamptz;
alter table public.sms_brana_fronta add column if not exists prevzal_otisk text;
comment on column public.sms_brana_fronta.nabidnuto_at is 'Kdy ji telefon poprvé dostal nabídnutou (sms_brana_vyzvedni2). Nabídnutá zpráva pořád čeká.';
comment on column public.sms_brana_fronta.prevzal_otisk is 'Otisk klíče telefonu, který převzetí potvrdil (sms_brana_prevzato). Po novém spárování je klíč jiný a potvrzení neplatí.';

create or replace function public.sms_brana_vyzvedni2(p_klic text, p_pripraveno boolean, p_verze text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  b public.sms_brany := public._sms_brana_podle_klice(p_klic);
  v_ids uuid[];
  v_zpravy jsonb := '[]'::jsonb;
begin
  update public.sms_brany
     set naposledy_at = now(), pripraveno = coalesce(p_pripraveno, false), verze = coalesce(left(p_verze, 20), verze)
   where id = b.id
     and (naposledy_at is null or naposledy_at < now() - interval '30 seconds' or pripraveno is distinct from coalesce(p_pripraveno, false));
  if p_pripraveno and coalesce(public.servis_zamceni_duvod(b.service_id), '') = '' then
    select array_agg(x.id), coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'telefon', x.telefon, 'text', x.text) order by x.created_at, x.id), '[]'::jsonb)
      into v_ids, v_zpravy
      from (select f.id, f.telefon, f.text, f.created_at from public.sms_brana_fronta f
             where f.brana_id = b.id and f.stav = 'ceka' and f.created_at > now() - interval '2 hours'
             order by f.created_at, f.id limit 3) x;
    update public.sms_brana_fronta set nabidnuto_at = now()
     where id = any (v_ids) and stav = 'ceka' and nabidnuto_at is null;
  end if;
  return jsonb_build_object('zpravy', v_zpravy);
end $$;

-- Vrací id, která telefon smí odeslat. Telefon volá prevzato jen PŘED odesláním,
-- proto opakované volání (ztracená odpověď) posune vydano_at: čtvrthodina do
-- „nejisté“ běží od posledního dotazu. Jinak by telefon dostal svolení těsně před
-- tím, než obsluha uvidí nejistou zprávu a pošle ji znovu.
create or replace function public.sms_brana_prevzato(p_klic text, p_ids uuid[])
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  b public.sms_brany := public._sms_brana_podle_klice(p_klic);
  v_smi boolean := coalesce(public.servis_zamceni_duvod(b.service_id), '') = '';
  v_ids jsonb;
begin
  -- Zámky vždy ve stejném pořadí, ať se dvě souběžná volání nezablokují.
  perform 1 from public.sms_brana_fronta
    where id = any (p_ids) and brana_id = b.id and stav in ('ceka', 'vydano') order by created_at, id for update;
  with vydane as (
    update public.sms_brana_fronta f set stav = 'vydano', vydano_at = now(), prevzal_otisk = b.token_otisk
     where f.id = any (p_ids) and f.brana_id = b.id
       and ((f.stav = 'ceka' and v_smi and f.created_at > now() - interval '2 hours')
         or (f.stav = 'vydano' and f.prevzal_otisk = b.token_otisk))
    returning f.id, f.created_at
  )
  select coalesce(jsonb_agg(id order by created_at, id), '[]'::jsonb) into v_ids from vydane;
  return v_ids;
end $$;

-- Proti 20270226100000: volající si stav přečetl dřív, než získal zámek řádku.
-- Když telefon zprávu mezitím převzal, nesmí skončit jako jistě neodeslaná
-- („propadlo“ nabízí poslat znovu bez varování), ale jako nejistá.
create or replace function public._sms_brana_uzavri(p_id uuid, p_stav text, p_kod text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_sid text;
  v_stav text;
begin
  update public.sms_brana_fronta
     set stav = case when p_stav = 'propadlo' and stav = 'vydano' then 'nejiste' else p_stav end, text = null, hotovo_at = now()
   where id = p_id and stav in ('ceka', 'vydano') returning sid, stav into v_sid, v_stav;
  if v_sid is not null then
    perform public.sms_dorucenka(v_sid, case when v_stav = 'odeslano' then 'sent' else 'failed' end,
                                 case when v_stav = p_stav then p_kod else 'iphone_nejiste' end);
  end if;
end $$;

-- Proti 20270303100000 poslední podmínka: telefon se hlásí, ale nabídnutou SMS
-- tři minuty nepotvrdil. Dřív to nastat nemohlo (vyzvednutí ji rovnou vydalo) a
-- bez toho by hlídání výpadku mlčelo, dokud SMS nepropadne.
create or replace function public._sms_brana_online(b public.sms_brany)
returns boolean
language sql stable security definer set search_path = public
as $$
  select b.token_otisk is not null and case when b.rezim = 'server'
    -- Spící telefon mlčí právem. Špatně je, až když si nevyzvedne zprávu nebo
    -- se neozve ani na dvě kontrolní probuzení (po šesti hodinách).
    then b.push_token is not null and coalesce(b.naposledy_at > now() - interval '13 hours', false)
         and not exists (select 1 from public.sms_brana_fronta f where f.brana_id = b.id and f.stav = 'ceka' and f.created_at < now() - interval '3 minutes')
    else coalesce(b.naposledy_at > now() - interval '3 minutes', false)
         and not exists (select 1 from public.sms_brana_fronta f where f.brana_id = b.id and f.stav = 'ceka' and f.nabidnuto_at < now() - interval '3 minutes') end;
$$;

-- ── 2. Měření buzení ───────────────────────────────────────────────────────
create table if not exists public.sms_brana_buzeni (
  id uuid primary key default gen_random_uuid(),
  brana_id uuid not null references public.sms_brany(id) on delete cascade,
  druh text not null,
  zadano_at timestamptz not null default now(),
  apple_at timestamptz,
  apple_http integer,
  apple_id text,
  apple_duvod text,
  probuzeno_at timestamptz,
  probuzeno_telefon_at timestamptz
);
comment on table public.sms_brana_buzeni is 'Měření buzení iPhonu pro SMS: žádost → odpověď Applu → probuzení. Bez obsahu SMS a čísel; po 30 dnech se maže.';
comment on column public.sms_brana_buzeni.apple_http is 'Null u vyplněného apple_at = Apple neodpověděl nebo se neposílalo, viz apple_duvod.';
comment on column public.sms_brana_buzeni.probuzeno_at is 'Kdy hlášení dorazilo do Jobi (hodiny serveru).';
comment on column public.sms_brana_buzeni.probuzeno_telefon_at is 'Kdy se aplikace probudila podle hodin telefonu.';
create index if not exists sms_brana_buzeni_brana_idx on public.sms_brana_buzeni (brana_id, zadano_at desc);
create index if not exists sms_brana_buzeni_zadano_idx on public.sms_brana_buzeni (zadano_at);
alter table public.sms_brana_buzeni enable row level security;
revoke all on public.sms_brana_buzeni from public, anon, authenticated;
grant all on public.sms_brana_buzeni to service_role;

-- Proti 20270303100000 navíc záznam o buzení a jeho id v těle. Když se záznam
-- nepovede, budí se stejně.
create or replace function public._sms_brana_probud(p_brana uuid, p_druh text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_secret text;
  v_budik uuid;
begin
  if not exists (select 1 from public.sms_brany where id = p_brana and rezim = 'server' and push_token is not null)
     or not exists (select 1 from pg_extension where extname = 'pg_net') then
    return;
  end if;
  v_secret := public.automations_cron_secret();
  if coalesce(v_secret, '') = '' then return; end if;
  begin
    insert into public.sms_brana_buzeni (brana_id, druh) values (p_brana, p_druh) returning id into v_budik;
  exception when others then
    v_budik := null;
    raise warning 'měření buzení: %', sqlerrm;
  end;
  perform net.http_post(
    url := 'https://ijtvcgolsdsrquqbvjrz.supabase.co/functions/v1/sms-budik',
    body := jsonb_build_object('secret', v_secret, 'brana_id', p_brana, 'druh', p_druh, 'budik', v_budik),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 15000);
exception when others then
  raise warning 'sms-budik: %', sqlerrm;
end $$;

-- Odpověď Applu zapisuje edge funkce sms-budik.
create or replace function public.sms_brana_buzeni_apple(p_budik uuid, p_http integer, p_apns_id text, p_duvod text)
returns void
language sql security definer set search_path = public
as $$
  update public.sms_brana_buzeni
     set apple_at = now(), apple_http = p_http, apple_id = left(p_apns_id, 64), apple_duvod = left(nullif(p_duvod, ''), 80)
   where id = p_budik and apple_at is null;
$$;

-- Telefon hlásí probuzení. Neznámé nebo cizí id se mlčky přeskočí a platí první hlášení.
create or replace function public.sms_brana_probuzeno(p_klic text, p_budik uuid, p_kdy timestamptz)
returns void
language plpgsql security definer set search_path = public
as $$
declare b public.sms_brany := public._sms_brana_podle_klice(p_klic);
begin
  update public.sms_brana_buzeni
     set probuzeno_at = now(),
         probuzeno_telefon_at = case when p_kdy between now() - interval '7 days' and now() + interval '1 day' then p_kdy end
   where id = p_budik and brana_id = b.id and probuzeno_at is null;
end $$;

create or replace function public.sms_brana_buzeni_uklid()
returns void
language sql security definer set search_path = public
as $$ delete from public.sms_brana_buzeni where zadano_at < now() - interval '30 days'; $$;

-- ── 3. Sestavení a platnost TestFlightu ────────────────────────────────────
alter table public.sms_brany add column if not exists sestaveni text;
alter table public.sms_brany add column if not exists testflight_do timestamptz;
comment on column public.sms_brany.testflight_do is 'Do kdy jde otevřít zkušební verze aplikace (TestFlight); null = nehlášeno nebo aplikace mimo TestFlight.';

create or replace function public.sms_brana_sestaveni(p_klic text, p_sestaveni text, p_testflight_do timestamptz default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare b public.sms_brany := public._sms_brana_podle_klice(p_klic);
begin
  update public.sms_brany
     set sestaveni = case when p_sestaveni ~ '^[0-9A-Za-z.() -]{1,40}$' then p_sestaveni end,
         testflight_do = case when p_testflight_do between '2020-01-01' and now() + interval '1 year' then p_testflight_do end
   where id = b.id;
end $$;

-- Nově spárovaný telefon nesmí ukazovat platnost aplikace toho předchozího.
create or replace function public._sms_brana_novy_telefon()
returns trigger
language plpgsql set search_path = public
as $$
begin
  new.sestaveni := null;
  new.testflight_do := null;
  return new;
end $$;
revoke all on function public._sms_brana_novy_telefon() from public, anon, authenticated;
drop trigger if exists trg_sms_brana_novy_telefon on public.sms_brany;
create trigger trg_sms_brana_novy_telefon before update of token_otisk on public.sms_brany
  for each row when (old.token_otisk is distinct from new.token_otisk) execute function public._sms_brana_novy_telefon();

create or replace function public.sms_brany_prehled(p_service_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.pokladna_spravce(p_service_id) then
    raise exception 'Nastavení SMS vidí majitel nebo správce servisu.' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'branch_id', b.branch_id, 'cislo', b.cislo, 'sparovano', b.token_otisk is not null, 'zarizeni', b.zarizeni,
    'naposledy_at', b.naposledy_at, 'pripraveno', b.pripraveno,
    'online', public._sms_brana_online(b),
    'sestaveni', b.sestaveni, 'testflight_do', b.testflight_do,
    'ceka', (select count(*) from public.sms_brana_fronta f where f.brana_id = b.id and f.stav = 'ceka')) order by b.created_at), '[]'::jsonb)
    from public.sms_brany b where b.service_id = p_service_id);
end $$;

-- ── Práva ──────────────────────────────────────────────────────────────────
revoke all on function public.sms_brana_vyzvedni2(text, boolean, text), public.sms_brana_prevzato(text, uuid[]),
  public.sms_brana_probuzeno(text, uuid, timestamptz), public.sms_brana_sestaveni(text, text, timestamptz) from public;
grant execute on function public.sms_brana_vyzvedni2(text, boolean, text), public.sms_brana_prevzato(text, uuid[]),
  public.sms_brana_probuzeno(text, uuid, timestamptz), public.sms_brana_sestaveni(text, text, timestamptz) to anon, authenticated, service_role;
revoke all on function public.sms_brana_buzeni_apple(uuid, integer, text, text), public.sms_brana_buzeni_uklid() from public, anon, authenticated;
grant execute on function public.sms_brana_buzeni_apple(uuid, integer, text, text), public.sms_brana_buzeni_uklid() to service_role;

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron není k dispozici – sms_brana_buzeni_uklid() naplánuj ručně.';
    return;
  end if;
  create extension if not exists pg_cron;
  perform cron.unschedule('jobi-sms-buzeni') where exists (select 1 from cron.job where jobname = 'jobi-sms-buzeni');
  perform cron.schedule('jobi-sms-buzeni', '20 2 * * *', 'SELECT public.sms_brana_buzeni_uklid()');
exception
  when insufficient_privilege or undefined_table or undefined_function or undefined_object then
    raise notice 'pg_cron se nepodařilo nastavit (%).', sqlerrm;
end $$;

notify pgrst, 'reload schema';
