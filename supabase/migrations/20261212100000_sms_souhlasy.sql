-- Evidence komunikačních preferencí SMS (souhlasy) – jednoduchá a doložitelná.
--
-- Tři druhy, každý zvlášť:
--   servisni  – SMS k zakázce (stav opravy, vyzvednutí). Opírá se o plnění
--               smlouvy: posílat se smí, dokud zákazník neodvolá (STOP,
--               odvolání v kartě). Udělení se eviduje, pokud ho servis má.
--   recenze   – žádost o hodnocení. Jen s výslovným souhlasem.
--   marketing – obchodní sdělení. Jen s výslovným souhlasem.
--
-- Tabulka je kniha událostí: řádek se jen přidává (udělení / odvolání),
-- nikdy nemění – platí poslední událost pro (servis, telefon, druh), dřívější
-- tvoří historii. Existujícím zákazníkům se nic nevytváří.
--
-- Zapisuje se jen přes sms_souhlas_zapis (aplikace: člen s oprávněním,
-- s dokladem) nebo serverem (portál, webová objednávka, STOP/START).

create table if not exists public.sms_souhlasy (
  id uuid primary key default gen_random_uuid(),
  -- Pořadí událostí (now() je v jedné transakci stejné, čas nestačí).
  poradi bigint generated always as identity,
  service_id uuid not null references public.services(id) on delete cascade,
  customer_phone text not null check (customer_phone ~ '^\+[0-9]{8,15}$'),
  druh text not null check (druh in ('servisni', 'recenze', 'marketing')),
  udelen boolean not null,
  zpusob text not null check (zpusob in (
    'prijem_zakazky',            -- obsluha při příjmu zakázky (doklad: zakázka)
    'podpis_zakazkoveho_listu',  -- zákazník při elektronickém podpisu v portálu
    'webova_objednavka',         -- zákazník ve webovém formuláři / API objednávky
    'karta_zakaznika',           -- obsluha v kartě zákazníka (doklad: popis)
    'sms_stop', 'sms_start'      -- klíčové slovo od zákazníka (Twilio)
  )),
  -- Přesné znění, se kterým zákazník souhlasil (u odvolání může chybět).
  zneni text check (zneni is null or length(zneni) <= 1000),
  -- Doklad: ticket_id, číslo objednávky, IP a prohlížeč, MessageSid, poznámka…
  doklad jsonb not null default '{}'::jsonb,
  created_by uuid,
  created_at timestamptz not null default now(),
  check (not udelen or coalesce(btrim(zneni), '') <> '')
);
create index if not exists sms_souhlasy_posledni
  on public.sms_souhlasy (service_id, customer_phone, druh, poradi desc);

alter table public.sms_souhlasy enable row level security;
revoke all on public.sms_souhlasy from anon, authenticated;
grant select on public.sms_souhlasy to authenticated;
grant all on public.sms_souhlasy to service_role;

drop policy if exists sms_souhlasy_cteni on public.sms_souhlasy;
create policy sms_souhlasy_cteni on public.sms_souhlasy for select to authenticated
  using (exists (select 1 from public.service_memberships m
                  where m.service_id = sms_souhlasy.service_id and m.user_id = auth.uid())
         -- Vypnutý servis a pozastavený člen nevidí nic (jako tickets, invoices).
         and not (service_id = any ((select public.vypnute_servisy())::uuid[])));

-- Kniha událostí se nepřepisuje (mazání jen kaskádou se servisem).
create or replace function public._sms_souhlasy_bez_zmen()
returns trigger language plpgsql as $$
begin
  raise exception 'Evidence souhlasů se nemění – zapište novou událost.' using errcode = '42501';
end;
$$;
drop trigger if exists sms_souhlasy_bez_zmen on public.sms_souhlasy;
create trigger sms_souhlasy_bez_zmen before update on public.sms_souhlasy
  for each row execute function public._sms_souhlasy_bez_zmen();

-- ── Zápis ───────────────────────────────────────────────────────────────────
create or replace function public.sms_souhlas_zapis(
  p_service uuid, p_telefon text, p_druh text, p_udelen boolean,
  p_zpusob text, p_zneni text default null, p_doklad jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_server boolean := coalesce(auth.role(), '') = 'service_role';
  v_doklad jsonb := coalesce(p_doklad, '{}'::jsonb);
  v_id uuid;
begin
  if p_telefon is null or p_telefon !~ '^\+[0-9]{8,15}$' then
    raise exception 'Telefon musí být v mezinárodním tvaru (+420…).' using errcode = '22023';
  end if;
  if not v_server then
    if p_service = any (public.vypnute_servisy()::uuid[]) then
      raise exception 'Servis je vypnutý nebo je vaše členství pozastavené.' using errcode = '42501';
    end if;
    if not (public.has_capability(p_service, auth.uid(), 'can_manage_customers')
            or public.has_capability(p_service, auth.uid(), 'can_manage_tickets_basic')) then
      raise exception 'Nemáte oprávnění spravovat souhlasy zákazníků.' using errcode = '42501';
    end if;
    -- Aplikace smí jen způsoby obsluhy; podpis, web a STOP/START zapisuje server.
    if p_zpusob not in ('prijem_zakazky', 'karta_zakaznika') then
      raise exception 'Tento způsob zapisuje jen server.' using errcode = '42501';
    end if;
    -- Doložitelnost: při příjmu zakázky odkaz na zakázku servisu, v kartě popis dokladu.
    if p_udelen and p_zpusob = 'prijem_zakazky' and not exists (
         select 1 from public.tickets t where t.id = nullif(v_doklad->>'ticket_id', '')::uuid and t.service_id = p_service) then
      raise exception 'Souhlas při příjmu musí odkazovat na zakázku servisu.' using errcode = '22023';
    end if;
    if p_udelen and p_zpusob = 'karta_zakaznika' and coalesce(btrim(v_doklad->>'poznamka'), '') = '' then
      raise exception 'Uveďte, čím je souhlas doložen (např. podepsaný formulář).' using errcode = '22023';
    end if;
  end if;

  insert into public.sms_souhlasy (service_id, customer_phone, druh, udelen, zpusob, zneni, doklad, created_by)
  values (p_service, p_telefon, p_druh, p_udelen, p_zpusob, nullif(btrim(p_zneni), ''), v_doklad,
          case when v_server then null else auth.uid() end)
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end;
$$;
revoke all on function public.sms_souhlas_zapis(uuid, text, text, boolean, text, text, jsonb) from public, anon;
grant execute on function public.sms_souhlas_zapis(uuid, text, text, boolean, text, text, jsonb) to authenticated, service_role;

-- ── Stav pro aplikaci (poslední událost každého druhu + historie) ──────────
create or replace function public.sms_souhlasy_stav(p_service uuid, p_telefon text)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and not exists (
       select 1 from public.service_memberships m where m.service_id = p_service and m.user_id = auth.uid()) then
    raise exception 'Nejste členem servisu.' using errcode = '42501';
  end if;
  if coalesce(auth.role(), '') <> 'service_role' and p_service = any (public.vypnute_servisy()::uuid[]) then
    raise exception 'Servis je vypnutý nebo je vaše členství pozastavené.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'aktualni', coalesce((
      select jsonb_object_agg(druh, jsonb_build_object('udelen', udelen, 'at', created_at, 'zpusob', zpusob))
        from (select distinct on (druh) druh, udelen, created_at, zpusob
                from public.sms_souhlasy where service_id = p_service and customer_phone = p_telefon
               order by druh, poradi desc) x), '{}'::jsonb),
    'historie', coalesce((
      select jsonb_agg(jsonb_build_object('druh', druh, 'udelen', udelen, 'zpusob', zpusob, 'zneni', zneni,
                                          'doklad', doklad, 'at', created_at, 'kdo', created_by) order by poradi desc)
        from (select * from public.sms_souhlasy where service_id = p_service and customer_phone = p_telefon
               order by poradi desc limit 50) h), '[]'::jsonb));
end;
$$;
revoke all on function public.sms_souhlasy_stav(uuid, text) from public, anon;
grant execute on function public.sms_souhlasy_stav(uuid, text) to authenticated, service_role;

-- ── Smí se poslat? (edge funkce před každým odesláním) ──────────────────────
-- p_ucel: servisni | recenze | marketing. p_odpoved: ruční odpověď z chatu.
-- Výjimka (podmínky Twilia): na zprávu, kterou zákazník sám poslal servisu
-- v posledních 24 h, smí obsluha ručně odpovědět, i když servisní SMS
-- odvolal jinak než STOP. Po STOP neposílá nic ani Twilio, dokud nepřijde START.
create or replace function public.sms_smi_poslat(p_service uuid, p_telefon text, p_ucel text, p_odpoved boolean default false)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v public.sms_souhlasy;
  v_servisni public.sms_souhlasy;
begin
  if p_ucel not in ('servisni', 'recenze', 'marketing') then
    return jsonb_build_object('smi', false, 'duvod', 'neznamy_ucel');
  end if;
  select * into v_servisni from public.sms_souhlasy
   where service_id = p_service and customer_phone = p_telefon and druh = 'servisni'
   order by poradi desc limit 1;

  -- Servisní SMS jen s předchozím výslovným souhlasem (Twilio: i informační
  -- zprávy). Bez záznamu = bez souhlasu; existujícím zákazníkům se nic
  -- nedomýšlí. Jediná výjimka: RUČNÍ přímá odpověď obsluhy na zprávu, kterou
  -- zákazník sám poslal za posledních 24 h (a po posledním odvolání) – nikdy
  -- automatizace, recenze ani marketing (p_odpoved posílá jen ruční chat a
  -- platí jen pro účel servisni). Po STOP ani to.
  if p_ucel = 'servisni' then
    if v_servisni.id is not null and v_servisni.udelen then
      return jsonb_build_object('smi', true);
    end if;
    if p_odpoved and coalesce(v_servisni.zpusob, '') <> 'sms_stop' and exists (
         select 1 from public.sms_messages m join public.sms_conversations c on c.id = m.conversation_id
          where c.service_id = p_service and c.customer_phone = p_telefon and m.direction = 'inbound'
            and m.sent_at > greatest(v_servisni.created_at, now() - interval '24 hours')) then
      return jsonb_build_object('smi', true, 'vyjimka', 'odpoved_zakaznikovi');
    end if;
    return jsonb_build_object('smi', false, 'duvod', case when v_servisni.id is null then 'bez_souhlasu' else 'odvolano' end);
  end if;

  -- Recenze a marketing: jen s výslovným platným souhlasem a bez odvolaných servisních.
  if v_servisni.id is not null and not v_servisni.udelen then
    return jsonb_build_object('smi', false, 'duvod', 'odvolano');
  end if;
  select * into v from public.sms_souhlasy
   where service_id = p_service and customer_phone = p_telefon and druh = p_ucel
   order by poradi desc limit 1;
  if v.id is null then return jsonb_build_object('smi', false, 'duvod', 'bez_souhlasu'); end if;
  if not v.udelen then return jsonb_build_object('smi', false, 'duvod', 'odvolano'); end if;
  return jsonb_build_object('smi', true);
end;
$$;
revoke all on function public.sms_smi_poslat(uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.sms_smi_poslat(uuid, text, text, boolean) to service_role;

-- ── STOP/START → evidence ──────────────────────────────────────────────────
-- STOP odvolá všechny druhy u servisu, ke kterému je telefon na čísle vázán.
-- START obnoví JEN servisní SMS – recenze a marketing znovu jen s novým
-- výslovným souhlasem.
create or replace function public._sms_odhlaseni_do_souhlasu()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_service uuid;
  v_doklad jsonb;
begin
  if tg_op = 'UPDATE' and new.odhlaseno is not distinct from old.odhlaseno then
    return new;
  end if;
  select service_id into v_service from public.sms_vazby
   where twilio_number = new.twilio_number and customer_phone = new.customer_phone;
  if v_service is null or new.customer_phone !~ '^\+[0-9]{8,15}$' then
    return new;
  end if;
  v_doklad := jsonb_build_object('twilio_number', new.twilio_number,
                                 'message_sid', new.message_sid,
                                 'zdroj', case when new.message_sid is null then 'twilio_21610' else 'webhook' end);
  if new.odhlaseno then
    insert into public.sms_souhlasy (service_id, customer_phone, druh, udelen, zpusob, zneni, doklad)
    select v_service, new.customer_phone, d, false, 'sms_stop', null, v_doklad
      from unnest(array['servisni', 'recenze', 'marketing']) d;
  else
    insert into public.sms_souhlasy (service_id, customer_phone, druh, udelen, zpusob, zneni, doklad)
    values (v_service, new.customer_phone, 'servisni', true, 'sms_start',
            'Zákazník odpověděl START – obnovení servisních SMS.', v_doklad);
  end if;
  return new;
end;
$$;
revoke all on function public._sms_odhlaseni_do_souhlasu() from public, anon, authenticated;
drop trigger if exists sms_odhlaseni_do_souhlasu on public.sms_odhlaseni;
create trigger sms_odhlaseni_do_souhlasu after insert or update on public.sms_odhlaseni
  for each row execute function public._sms_odhlaseni_do_souhlasu();

comment on table public.sms_souhlasy is
  'Kniha událostí souhlasů se SMS (servisni / recenze / marketing): kdy, jak, v jakém znění a čím doloženo; platí poslední událost. Zápis jen přes sms_souhlas_zapis nebo server.';

notify pgrst, 'reload schema';
