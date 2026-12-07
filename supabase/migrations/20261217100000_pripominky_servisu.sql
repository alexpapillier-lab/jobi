-- Připomínky pravidelného servisu (E5, docs/ONBOARDING_A_OBOROVE_SABLONY.md, oddíl 15).
--
-- Univerzální pro všechny obory: k zakázce se naplánuje datum příštího
-- servisu (interval nebo konkrétní datum), vlastní text a kanál SMS/e-mail.
-- Odesílá tik edge funkce automations-run v denním okně.
--
-- Souhlas: připomínka je obchodní sdělení. Odejde jen s výslovným souhlasem
-- druhu „marketing“ v existující evidenci sms_souhlasy, a to zvlášť pro
-- KANÁL a KONKRÉTNÍ KONTAKT: SMS podle telefonu, e-mail podle e-mailové
-- adresy. Souhlas k telefonu neopravňuje k e-mailu a naopak. Evidence se
-- tu jen rozšiřuje o kanál e-mail (sloupce kanal, customer_email); druhý
-- systém nevzniká a existujícím zákazníkům se nic zpětně nevytváří.
-- Odvolání, SMS STOP i odhlášení odkazem v e-mailu platí okamžitě; souhlas
-- ověřuje edge funkce těsně před každým odesláním.
--
-- Výchozí stav: vypnuto (config.pripominkyServisu.zapnuto). Vypnutá funkce
-- nic nenaplánuje ani neodešle; naplánované řádky zůstanou a odejdou až po
-- zapnutí (v termínu, nebo hned v nejbližším okně, je-li termín za námi).
--
-- Duplicity: zařízení se sériovým číslem / IMEI má jedinou čekající
-- připomínku – opakovaná oprava ji přesune. Bez sériového čísla se zařízení
-- spolehlivě poznat nedá (zákazník může mít dvě stejná), proto se nic
-- automaticky nepřepisuje: připomínka patří zakázce a nahradit jinou jde
-- jen výslovně (p_nahradit), když obsluha potvrdí, že jde o totéž zařízení.
--
-- Odeslání nejvýš jednou: řádek si tik zamkne (stav odesila). Když po
-- zamčení spadne spojení a není jisté, jestli zpráva odešla, řádek se už
-- znovu neodešle – skončí jako chyba k ruční kontrole.

create table if not exists public.pripominky_servisu (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete cascade,
  -- Poslední zakázka zařízení; kontakt i proměnné textu se berou z ní
  -- v okamžiku odeslání (nic osobního se sem nekopíruje).
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  klic text not null check (length(klic) between 1 and 300),
  datum date not null,
  kanal text not null check (kanal in ('sms', 'email')),
  text text not null check (length(btrim(text)) between 1 and 640),
  stav text not null default 'planovano'
    check (stav in ('planovano', 'odesila', 'odeslano', 'preskoceno', 'chyba', 'zruseno')),
  detail text,
  pokusy integer not null default 0,
  -- Kam e-mail odešel a token odkazu pro odhlášení (veřejná funkce email-odhlaseni).
  odeslano_na text,
  odhlaseni_token uuid not null default gen_random_uuid(),
  claimed_at timestamptz,
  odeslano_at timestamptz,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists ux_pripominky_servisu_cekajici
  on public.pripominky_servisu (service_id, klic) where stav in ('planovano', 'odesila');
create index if not exists idx_pripominky_servisu_splatne
  on public.pripominky_servisu (datum) where stav = 'planovano';
create index if not exists idx_pripominky_servisu_servis
  on public.pripominky_servisu (service_id, datum);
create index if not exists idx_pripominky_servisu_ticket
  on public.pripominky_servisu (ticket_id);
create unique index if not exists ux_pripominky_servisu_odhlaseni
  on public.pripominky_servisu (odhlaseni_token);

comment on table public.pripominky_servisu is
  'Připomínky pravidelného servisu (E5). Zapisují jen RPC pripominka_ulozit / pripominka_zrusit a edge funkce automations-run. Souhlas: sms_souhlasy druh marketing podle kanálu a kontaktu.';

alter table public.pripominky_servisu enable row level security;
revoke all on public.pripominky_servisu from anon, authenticated;
grant select on public.pripominky_servisu to authenticated;
grant all on public.pripominky_servisu to service_role;

drop policy if exists pripominky_servisu_cteni on public.pripominky_servisu;
create policy pripominky_servisu_cteni on public.pripominky_servisu for select to authenticated
  using (exists (select 1 from public.service_memberships m
                  where m.service_id = pripominky_servisu.service_id and m.user_id = auth.uid()));
drop policy if exists pripominky_servisu_jen_zapnuty_servis on public.pripominky_servisu;
create policy pripominky_servisu_jen_zapnuty_servis on public.pripominky_servisu
  as restrictive for select to authenticated
  using (not (service_id = any ((select public.vypnute_servisy())::uuid[])));
-- Člen omezený na pobočku vidí jen připomínky viditelných zakázek.
drop policy if exists pripominky_servisu_jen_viditelne_zakazky on public.pripominky_servisu;
create policy pripominky_servisu_jen_viditelne_zakazky on public.pripominky_servisu
  as restrictive for select to authenticated
  using (exists (select 1 from public.tickets t where t.id = pripominky_servisu.ticket_id));

-- Zápisová brána tarifů: servis jen pro čtení nic neplánuje ani neruší.
drop trigger if exists trg_brana_zapisu on public.pripominky_servisu;
create trigger trg_brana_zapisu before insert or update or delete on public.pripominky_servisu
  for each row execute function public._brana_zapisu();

-- Ukázková zakázka připomínku mít nesmí (E0, izolace ukázek).
drop trigger if exists _ukazka_vazba on public.pripominky_servisu;
create trigger _ukazka_vazba before insert or update of ticket_id on public.pripominky_servisu
  for each row execute function public.ukazka_vazba_kontrola('ticket_id', 'chyba', 'ukázce se nepřipomíná servis.');

-- ── Klíč zařízení ──────────────────────────────────────────────────────────
create or replace function public.pripominka_klic(p_ticket public.tickets)
returns text
language sql
immutable
as $$
  -- Jen sériové číslo / IMEI identifikuje zařízení. Bez něj patří připomínka
  -- zakázce: dvě stejná zařízení jednoho zákazníka se nesmí přepsat.
  select case
    when coalesce(btrim(p_ticket.device_serial), '') <> ''
      then 'sn:' || lower(regexp_replace(p_ticket.device_serial, '\s', '', 'g'))
    when coalesce(btrim(p_ticket.device_imei), '') <> ''
      then 'sn:' || lower(regexp_replace(p_ticket.device_imei, '\s', '', 'g'))
    else 'zakazka:' || p_ticket.id::text
  end;
$$;

-- ── Uložení ────────────────────────────────────────────────────────────────
-- Nová připomínka, nebo přesun čekající připomínky téhož zařízení (stejné
-- sériové číslo). p_nahradit: výslovně nahradit jinou čekající připomínku
-- servisu (obsluha potvrdila, že jde o totéž zařízení bez sériového čísla).
drop function if exists public.pripominka_ulozit(uuid, date, text, text);
create or replace function public.pripominka_ulozit(
  p_ticket_id uuid, p_datum date, p_kanal text, p_text text, p_nahradit uuid default null
) returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t public.tickets;
  v_klic text;
  v_id uuid;
  v_zapnuto boolean;
begin
  if auth.uid() is null then
    raise exception 'Nepřihlášený uživatel.' using errcode = '42501';
  end if;
  select * into t from public.tickets where id = p_ticket_id;
  if t.id is null or t.deleted_at is not null then
    raise exception 'Zakázka neexistuje.' using errcode = '22023';
  end if;
  if t.service_id = any (public.vypnute_servisy()::uuid[]) then
    raise exception 'Servis je vypnutý nebo je vaše členství pozastavené.' using errcode = '42501';
  end if;
  if not public.has_capability(t.service_id, auth.uid(), 'can_manage_tickets_basic') then
    raise exception 'Nemáte oprávnění upravovat zakázky.' using errcode = '42501';
  end if;
  -- SECURITY DEFINER obchází RLS zakázek: člen omezený na pobočku smí jen
  -- zakázky, které vidí (stejné pravidlo jako tickets_jen_vlastni_pobocka).
  if not public.zakazka_viditelna_podle_mista(t.service_id, t.branch_id, t.location_branch_id) then
    raise exception 'Zakázka neexistuje.' using errcode = '22023';
  end if;
  if t.ukazka then
    raise exception 'Ukázkové zakázce se servis nepřipomíná.' using errcode = '22023';
  end if;
  select coalesce((ss.config -> 'pripominkyServisu' ->> 'zapnuto')::boolean, false) into v_zapnuto
    from public.service_settings ss where ss.service_id = t.service_id;
  if not coalesce(v_zapnuto, false) then
    raise exception 'Připomínky servisu jsou vypnuté (Nastavení → Zakázky → Připomínky servisu).' using errcode = '22023';
  end if;
  -- Dnešek podle UTC: přesný „zítřek“ v pásmu servisu hlídá aplikace,
  -- databáze jen nepustí minulost a vzdálenou budoucnost.
  if p_datum is null or p_datum < current_date or p_datum > current_date + interval '5 years' then
    raise exception 'Datum příštího servisu musí být v budoucnu (nejvýš za 5 let).' using errcode = '22023';
  end if;
  if p_kanal not in ('sms', 'email') then
    raise exception 'Kanál musí být SMS, nebo e-mail.' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_text, ''))) not between 1 and 640 then
    raise exception 'Text připomínky musí mít 1 až 640 znaků.' using errcode = '22023';
  end if;

  v_klic := public.pripominka_klic(t);
  perform pg_advisory_xact_lock(hashtext('pripominka:' || t.service_id::text || ':' || v_klic));

  if p_nahradit is not null then
    update public.pripominky_servisu
       set stav = 'zruseno', detail = 'Nahrazeno připomínkou zakázky ' || coalesce(t.code, ''),
           updated_by = auth.uid(), updated_at = now()
     where id = p_nahradit and service_id = t.service_id and stav = 'planovano' and klic <> v_klic;
    if not found and not exists (select 1 from public.pripominky_servisu
                                  where id = p_nahradit and service_id = t.service_id and klic = v_klic) then
      raise exception 'Nahrazovanou připomínku už nejde změnit (odesílá se nebo je vyřízená).' using errcode = '40001';
    end if;
  end if;

  update public.pripominky_servisu
     set ticket_id = t.id, datum = p_datum, kanal = p_kanal, text = btrim(p_text),
         stav = 'planovano', detail = null, pokusy = 0, claimed_at = null,
         updated_by = auth.uid(), updated_at = now()
   where service_id = t.service_id and klic = v_klic and stav = 'planovano'
  returning id into v_id;
  if v_id is not null then
    return v_id;
  end if;
  -- Právě se odesílá: neměnit pod rukama, nová by vznikla jako duplicita.
  if exists (select 1 from public.pripominky_servisu
              where service_id = t.service_id and klic = v_klic and stav = 'odesila') then
    raise exception 'Připomínka tohoto zařízení se právě odesílá. Zkuste to za chvíli.' using errcode = '40001';
  end if;

  insert into public.pripominky_servisu (service_id, ticket_id, klic, datum, kanal, text, created_by, updated_by)
  values (t.service_id, t.id, v_klic, p_datum, p_kanal, btrim(p_text), auth.uid(), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- ── Zrušení ─────────────────────────────────────────────────────────────────
create or replace function public.pripominka_zrusit(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  p public.pripominky_servisu;
begin
  if auth.uid() is null then
    raise exception 'Nepřihlášený uživatel.' using errcode = '42501';
  end if;
  select * into p from public.pripominky_servisu where id = p_id;
  if p.id is null then
    raise exception 'Připomínka neexistuje.' using errcode = '22023';
  end if;
  if p.service_id = any (public.vypnute_servisy()::uuid[])
     or not public.has_capability(p.service_id, auth.uid(), 'can_manage_tickets_basic') then
    raise exception 'Nemáte oprávnění upravovat zakázky.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.tickets t where t.id = p.ticket_id
                    and public.zakazka_viditelna_podle_mista(t.service_id, t.branch_id, t.location_branch_id)) then
    raise exception 'Připomínka neexistuje.' using errcode = '22023';
  end if;
  update public.pripominky_servisu
     set stav = 'zruseno', detail = 'Zrušeno obsluhou', updated_by = auth.uid(), updated_at = now()
   where id = p_id and stav = 'planovano';
  if not found then
    raise exception 'Připomínku už nejde zrušit (odesílá se nebo je vyřízená).' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.pripominka_klic(public.tickets) from public, anon;
revoke all on function public.pripominka_ulozit(uuid, date, text, text, uuid) from public, anon;
revoke all on function public.pripominka_zrusit(uuid) from public, anon;
grant execute on function public.pripominka_klic(public.tickets) to authenticated, service_role;
grant execute on function public.pripominka_ulozit(uuid, date, text, text, uuid) to authenticated;
grant execute on function public.pripominka_zrusit(uuid) to authenticated;

-- ════════════════════════════════════════════════════════════════════════
-- Evidence souhlasů: kanál e-mail (rozšíření sms_souhlasy, ne nový systém)
-- ════════════════════════════════════════════════════════════════════════
-- Stávající řádky jsou SMS (kanal = 'sms', telefon povinný) a nic se jim
-- nemění; existující funkce hledají podle telefonu, e-mailové řádky
-- (telefon null) proto nikdy nevidí. E-mail eviduje jen marketing.

alter table public.sms_souhlasy add column if not exists kanal text not null default 'sms';
alter table public.sms_souhlasy add column if not exists customer_email text;
alter table public.sms_souhlasy alter column customer_phone drop not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'sms_souhlasy_kanal_kontakt') then
    alter table public.sms_souhlasy add constraint sms_souhlasy_kanal_kontakt check (
      (kanal = 'sms' and customer_phone is not null and customer_email is null)
      or (kanal = 'email' and customer_phone is null and druh = 'marketing'
          and customer_email is not null and length(customer_email) <= 254
          and customer_email = lower(btrim(customer_email))
          and customer_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'));
  end if;
end $$;

alter table public.sms_souhlasy drop constraint if exists sms_souhlasy_zpusob_check;
alter table public.sms_souhlasy add constraint sms_souhlasy_zpusob_check check (zpusob in (
  'prijem_zakazky', 'podpis_zakazkoveho_listu', 'webova_objednavka', 'karta_zakaznika',
  'sms_stop', 'sms_start',
  'email_odhlaseni'            -- zákazník klikl na odhlášení v e-mailu
));

create index if not exists sms_souhlasy_posledni_email
  on public.sms_souhlasy (service_id, customer_email, poradi desc) where kanal = 'email';

comment on column public.sms_souhlasy.kanal is
  'sms = souhlas k telefonu (všechny druhy), email = souhlas s marketingovými e-maily k adrese customer_email. Souhlas jednoho kanálu neplatí pro druhý.';

-- Zápis souhlasu s marketingovými e-maily – stejná pravidla jako sms_souhlas_zapis.
create or replace function public.email_souhlas_zapis(
  p_service uuid, p_email text, p_udelen boolean, p_zpusob text,
  p_zneni text default null, p_doklad jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_server boolean := coalesce(auth.role(), '') = 'service_role';
  v_doklad jsonb := coalesce(p_doklad, '{}'::jsonb);
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_id uuid;
begin
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or length(v_email) > 254 then
    raise exception 'Neplatná e-mailová adresa.' using errcode = '22023';
  end if;
  if not v_server then
    if p_service = any (public.vypnute_servisy()::uuid[]) then
      raise exception 'Servis je vypnutý nebo je vaše členství pozastavené.' using errcode = '42501';
    end if;
    if not (public.has_capability(p_service, auth.uid(), 'can_manage_customers')
            or public.has_capability(p_service, auth.uid(), 'can_manage_tickets_basic')) then
      raise exception 'Nemáte oprávnění spravovat souhlasy zákazníků.' using errcode = '42501';
    end if;
    if p_zpusob not in ('prijem_zakazky', 'karta_zakaznika') then
      raise exception 'Tento způsob zapisuje jen server.' using errcode = '42501';
    end if;
    if p_udelen and p_zpusob = 'prijem_zakazky' and not exists (
         select 1 from public.tickets t where t.id = nullif(v_doklad->>'ticket_id', '')::uuid and t.service_id = p_service) then
      raise exception 'Souhlas při příjmu musí odkazovat na zakázku servisu.' using errcode = '22023';
    end if;
    if p_udelen and p_zpusob = 'karta_zakaznika' and coalesce(btrim(v_doklad->>'poznamka'), '') = '' then
      raise exception 'Uveďte, čím je souhlas doložen (např. podepsaný formulář).' using errcode = '22023';
    end if;
  end if;
  insert into public.sms_souhlasy (service_id, kanal, customer_email, druh, udelen, zpusob, zneni, doklad, created_by)
  values (p_service, 'email', v_email, 'marketing', p_udelen, p_zpusob, nullif(btrim(p_zneni), ''), v_doklad,
          case when v_server then null else auth.uid() end)
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end;
$$;
revoke all on function public.email_souhlas_zapis(uuid, text, boolean, text, text, jsonb) from public, anon;
grant execute on function public.email_souhlas_zapis(uuid, text, boolean, text, text, jsonb) to authenticated, service_role;

-- Stav pro aplikaci: poslední událost a historie k e-mailové adrese.
create or replace function public.email_souhlas_stav(p_service uuid, p_email text)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
begin
  if coalesce(auth.role(), '') <> 'service_role' and not exists (
       select 1 from public.service_memberships m where m.service_id = p_service and m.user_id = auth.uid()) then
    raise exception 'Nejste členem servisu.' using errcode = '42501';
  end if;
  if coalesce(auth.role(), '') <> 'service_role' and p_service = any (public.vypnute_servisy()::uuid[]) then
    raise exception 'Servis je vypnutý nebo je vaše členství pozastavené.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_build_object('udelen', udelen, 'at', created_at, 'zpusob', zpusob)
      from public.sms_souhlasy
     where service_id = p_service and kanal = 'email' and customer_email = v_email
     order by poradi desc limit 1), '{}'::jsonb);
end;
$$;
revoke all on function public.email_souhlas_stav(uuid, text) from public, anon;
grant execute on function public.email_souhlas_stav(uuid, text) to authenticated, service_role;

-- Smí se poslat marketingový e-mail? Jen server, těsně před odesláním.
create or replace function public.email_smi_poslat(p_service uuid, p_email text)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v public.sms_souhlasy;
begin
  select * into v from public.sms_souhlasy
   where service_id = p_service and kanal = 'email' and customer_email = lower(btrim(coalesce(p_email, '')))
   order by poradi desc limit 1;
  if v.id is null then return jsonb_build_object('smi', false, 'duvod', 'bez_souhlasu'); end if;
  if not v.udelen then return jsonb_build_object('smi', false, 'duvod', 'odvolano'); end if;
  return jsonb_build_object('smi', true);
end;
$$;
revoke all on function public.email_smi_poslat(uuid, text) from public, anon, authenticated;
grant execute on function public.email_smi_poslat(uuid, text) to service_role;
