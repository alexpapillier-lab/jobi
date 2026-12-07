-- ════════════════════════════════════════════════════════════════════════
-- SMS: bezpečné směrování na sdíleném čísle (docs/SMS_SDILENA_CISLA.md)
-- ════════════════════════════════════════════════════════════════════════
--
-- Jedno české Twilio číslo sdílí víc servisů (výchozí kapacita 20). Dosud se
-- příchozí SMS přiřazovala odhadem (poslední konverzace → zakázka → zákazník →
-- primární servis čísla). Odhad posílal odpovědi zákazníka cizímu servisu.
--
-- NOVĚ:
--   * sms_vazby: (číslo Jobi, telefon zákazníka) → jeden servis. Vzniká jen
--     první ODCHOZÍ zprávou servisu (nebo ručně majitelem aplikace s poznámkou
--     o ověření). Nikdy se nepřepisuje ani nepřevádí – ani po odpojení servisu.
--   * Příchozí zpráva jde jen podle vazby. Bez vazby na sdíleném čísle se
--     zadrží (sms_neprirazene) – nikdy se neodhaduje podle zákazníků, zakázek
--     ani posledních konverzací.
--   * Odchozí zpráva k telefonu, který má vazbu na jiný servis, se neodešle
--     (sms_kolize); servis dostane obecnou hlášku bez údajů o druhém servisu.
--   * STOP/START (Twilio výchozí sada klíčových slov) se eviduje pro dvojici
--     (číslo, telefon) – stejně jako to dělá Twilio.
--   * Idempotence webhooku podle MessageSid (sms_webhooky).
--   * Pool čísel (sms_cisla) – další číslo se přidává jen ručně; automatický
--     nákup čísel je z kódu odstraněný. Kapacita a hranice upozornění
--     v sms_pool_nastaveni (Owner panel).
--
-- Historie zpráv se nemaže ani nepřesouvá. Převod: vazba vznikne jen tam, kde
-- telefonu psal ODCHOZÍ zprávu právě jeden servis daného čísla. Kde psalo víc
-- servisů, zapíše se historická kolize a vazba nevznikne (příchozí se zadrží,
-- odchozí se zablokují, dokud to majitel aplikace nerozhodne).

-- ── 1. Pool čísel a nastavení ───────────────────────────────────────────────
create table if not exists public.sms_cisla (
  twilio_number text primary key check (twilio_number ~ '^\+[1-9][0-9]{6,14}$'),
  zeme text not null default 'CZ',
  aktivni boolean not null default true,
  -- false = číslo dál obsluhuje své servisy, ale nové se k němu nepřidělují.
  prijima_nove boolean not null default true,
  poznamka text,
  pridano_at timestamptz not null default now()
);
comment on table public.sms_cisla is
  'Pool Twilio čísel Jobi. Nové číslo se přidává jen ručně (insert + webhook v Twilio Console). Automatický nákup čísel není.';

create table if not exists public.sms_pool_nastaveni (
  id boolean primary key default true check (id),
  kapacita integer not null default 20 check (kapacita between 1 and 1000),
  upozorneni_pct integer not null default 80 check (upozorneni_pct between 1 and 100),
  zmeneno_at timestamptz not null default now()
);
insert into public.sms_pool_nastaveni (id) values (true) on conflict do nothing;

insert into public.sms_cisla (twilio_number, zeme)
select distinct on (twilio_number) twilio_number, coalesce(country_code, 'CZ')
  from public.service_phone_numbers
 where twilio_number ~ '^\+[1-9][0-9]{6,14}$'
 order by twilio_number, active desc
on conflict do nothing;

-- ── 2. Vazby, odhlášení, zadržené zprávy, kolize, webhooky, audit ──────────
create table if not exists public.sms_vazby (
  twilio_number text not null,
  customer_phone text not null,
  -- Bez cizího klíče: vazba přežije smazání servisu, aby se číslo zákazníka
  -- nikdy nepřevedlo na jiný servis.
  service_id uuid not null,
  zdroj text not null check (zdroj in ('odchozi', 'prevod', 'rucne')),
  poznamka text,
  vytvoreno_at timestamptz not null default now(),
  primary key (twilio_number, customer_phone)
);
create index if not exists sms_vazby_servis_idx on public.sms_vazby (service_id);
comment on table public.sms_vazby is
  'Komu na sdíleném čísle patří telefon zákazníka. Vzniká první odchozí zprávou servisu; nikdy se nemění ani nepřevádí.';

create table if not exists public.sms_odhlaseni (
  twilio_number text not null,
  customer_phone text not null,
  odhlaseno boolean not null,
  zmeneno_at timestamptz not null default now(),
  message_sid text,
  primary key (twilio_number, customer_phone)
);

create table if not exists public.sms_neprirazene (
  id uuid primary key default gen_random_uuid(),
  message_sid text unique,
  twilio_number text not null,
  customer_phone text not null,
  body text not null,
  prijato_at timestamptz not null default now(),
  duvod text not null check (duvod in ('bez_vazby', 'kolize', 'nezname_cislo', 'servis_neexistuje', 'chyba')),
  vyreseno_at timestamptz,
  vysledek text check (vysledek in ('prirazeno', 'zahozeno')),
  service_id uuid,
  vyresil uuid,
  poznamka text
);
create index if not exists sms_neprirazene_otevrene_idx on public.sms_neprirazene (prijato_at desc) where vyreseno_at is null;

create table if not exists public.sms_kolize (
  id uuid primary key default gen_random_uuid(),
  twilio_number text not null,
  customer_phone text not null,
  service_id uuid not null,
  -- historicka = při převodu psalo telefonu víc servisů; odchozi = servis
  -- chtěl psát telefonu, který má vazbu na jiný servis.
  typ text not null check (typ in ('historicka', 'odchozi')),
  pocet integer not null default 1,
  prvni_at timestamptz not null default now(),
  posledni_at timestamptz not null default now(),
  vyreseno_at timestamptz,
  vyresil uuid,
  poznamka text
);
create unique index if not exists sms_kolize_otevrena_uq
  on public.sms_kolize (twilio_number, customer_phone, service_id) where vyreseno_at is null;

create table if not exists public.sms_webhooky (
  message_sid text primary key,
  prijato_at timestamptz not null default now(),
  vysledek text
);

create table if not exists public.sms_owner_audit (
  id bigint generated always as identity primary key,
  kdo uuid,
  akce text not null,
  objekt text not null,
  objekt_id text,
  poznamka text,
  vytvoreno_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['sms_cisla', 'sms_pool_nastaveni', 'sms_vazby', 'sms_odhlaseni', 'sms_neprirazene',
                           'sms_kolize', 'sms_webhooky', 'sms_owner_audit'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- Číslo servisu mění jen server (sms-provision přes sms_pridel_cislo).
-- Dosud mohl člen servisu přes REST přepsat twilio_number na libovolné číslo.
-- Odpojení (delete) zůstává – Nastavení → SMS.
drop policy if exists service_phone_numbers_insert on public.service_phone_numbers;
drop policy if exists service_phone_numbers_update on public.service_phone_numbers;
revoke insert, update on public.service_phone_numbers from anon, authenticated;

-- ── 3. Převod existujících dat ──────────────────────────────────────────────
-- Číslo konverzace = číslo jejího servisu (servis má nejvýš jedno číslo).
-- Idempotentní (on conflict do nothing) – dá se pustit znovu těsně před
-- přepnutím sms-incoming, aby zachytila odchozí zprávy z mezidobí.
create or replace function public.sms_prevod_vazeb()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_vazeb integer;
  v_koliznich integer;
begin
  create temp table _odchozi on commit drop as
  select distinct p.twilio_number, c.customer_phone, c.service_id
    from public.sms_conversations c
    join public.service_phone_numbers p on p.service_id = c.service_id
   where exists (select 1 from public.sms_messages m where m.conversation_id = c.id and m.direction = 'outbound')
     and p.twilio_number in (select twilio_number from public.sms_cisla);

  insert into public.sms_vazby (twilio_number, customer_phone, service_id, zdroj, poznamka)
  select twilio_number, customer_phone, (array_agg(service_id))[1], 'prevod', 'Převod: jediný servis s odchozí zprávou'
    from _odchozi o
   where not exists (select 1 from public.sms_kolize k where k.twilio_number = o.twilio_number
                        and k.customer_phone = o.customer_phone and k.typ = 'historicka')
   group by twilio_number, customer_phone having count(*) = 1
  on conflict do nothing;
  get diagnostics v_vazeb = row_count;

  insert into public.sms_kolize (twilio_number, customer_phone, service_id, typ, poznamka)
  select o.twilio_number, o.customer_phone, o.service_id, 'historicka', 'Převod: odchozí zprávy z více servisů'
    from _odchozi o
   where (o.twilio_number, o.customer_phone) in (select twilio_number, customer_phone from _odchozi
                                                  group by 1, 2 having count(*) > 1)
     and not exists (select 1 from public.sms_vazby v where v.twilio_number = o.twilio_number and v.customer_phone = o.customer_phone)
  on conflict do nothing;
  get diagnostics v_koliznich = row_count;

  drop table _odchozi;
  return jsonb_build_object('vazeb', v_vazeb, 'koliznich_radku', v_koliznich);
end;
$$;
revoke all on function public.sms_prevod_vazeb() from public, anon, authenticated;
grant execute on function public.sms_prevod_vazeb() to service_role;

select public.sms_prevod_vazeb();

-- ── 4. Pomocné funkce ───────────────────────────────────────────────────────
create or replace function public.sms_cislo_z_poolu(p_cislo text)
returns text language sql stable security definer set search_path = public
as $$
  select twilio_number from public.sms_cisla
   where regexp_replace(twilio_number, '\D', '', 'g') = regexp_replace(coalesce(p_cislo, ''), '\D', '', 'g')
     and regexp_replace(coalesce(p_cislo, ''), '\D', '', 'g') <> ''
   limit 1
$$;

create or replace function public.sms_maska(p_tel text)
returns text language sql immutable
as $$ select case when p_tel is null then null
                  when length(p_tel) <= 4 then '***'
                  else left(p_tel, 4) || ' *** *** ' || right(p_tel, 3) end $$;

-- Twilio výchozí klíčová slova (help.twilio.com, „opt-out keywords“):
-- celé tělo zprávy, bez ohledu na velikost písmen a okolní mezery.
create or replace function public.sms_klicove_slovo(p_body text)
returns text language sql immutable
as $$
  select case
    when upper(btrim(coalesce(p_body, ''), E' \t\r\n.!')) in
         ('STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT', 'REVOKE', 'OPTOUT', 'OPT-OUT') then 'odhlasit'
    when upper(btrim(coalesce(p_body, ''), E' \t\r\n.!')) in ('START', 'YES', 'UNSTOP') then 'prihlasit'
  end
$$;

-- Doručení do konverzace servisu (idempotentně podle MessageSid).
create or replace function public.sms_doruc(
  p_service uuid, p_telefon text, p_sid text, p_body text, p_prijato timestamptz default now())
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_konv uuid;
  v_ticket uuid;
begin
  select id, ticket_id into v_konv, v_ticket from public.sms_conversations
   where service_id = p_service and customer_phone = p_telefon;
  if v_konv is null then
    insert into public.sms_conversations (service_id, customer_phone, customer_name)
    values (p_service, p_telefon,
            (select name from public.customers where service_id = p_service and phone_norm = p_telefon
              order by updated_at desc nulls last limit 1))
    on conflict (service_id, customer_phone) do nothing
    returning id into v_konv;
    if v_konv is null then
      select id, ticket_id into v_konv, v_ticket from public.sms_conversations
       where service_id = p_service and customer_phone = p_telefon;
    end if;
  end if;
  -- Nepřipojená konverzace se v detailu zakázky neukáže – připojí se
  -- k poslední zakázce TÉHOŽ servisu se stejným telefonem.
  if v_ticket is null then
    update public.sms_conversations c set ticket_id = t.id
      from (select id from public.tickets
             where service_id = p_service and customer_phone = p_telefon and deleted_at is null
             order by updated_at desc nulls last limit 1) t
     where c.id = v_konv and c.ticket_id is null;
  end if;
  insert into public.sms_messages (conversation_id, direction, body, twilio_sid, sent_at)
  values (v_konv, 'inbound', coalesce(p_body, ''), nullif(p_sid, ''), coalesce(p_prijato, now()))
  on conflict (twilio_sid) do nothing;
  return v_konv;
end;
$$;

-- ── 5. Příchozí zpráva ─────────────────────────────────────────────────────
-- Jediné místo, kde se rozhoduje, komu příchozí SMS patří. Volá ji jen
-- sms-incoming (service_role) po ověření podpisu Twilia.
create or replace function public.sms_prijmi(p_sid text, p_to text, p_from text, p_body text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_cislo text := public.sms_cislo_z_poolu(p_to);
  v_slovo text := public.sms_klicove_slovo(p_body);
  v_vazba public.sms_vazby;
  v_servisy uuid[];
  v_service uuid;
  v_duvod text;
  v_konv uuid;
begin
  if coalesce(btrim(p_sid), '') = '' or coalesce(btrim(p_from), '') = '' then
    return jsonb_build_object('vysledek', 'neplatne');
  end if;
  -- Twilio doručuje webhook opakovaně (timeout, 5xx): podruhé už nic.
  insert into public.sms_webhooky (message_sid) values (p_sid) on conflict do nothing;
  if not found then
    return jsonb_build_object('vysledek', 'duplicitni');
  end if;

  if v_cislo is null then
    v_duvod := 'nezname_cislo';
  else
    -- STOP/START platí pro dvojici (číslo, telefon) bez ohledu na servis –
    -- Twilio blokuje celé číslo, ne jeden servis.
    if v_slovo is not null then
      insert into public.sms_odhlaseni (twilio_number, customer_phone, odhlaseno, zmeneno_at, message_sid)
      values (v_cislo, p_from, v_slovo = 'odhlasit', now(), p_sid)
      on conflict (twilio_number, customer_phone) do update
        set odhlaseno = excluded.odhlaseno, zmeneno_at = excluded.zmeneno_at, message_sid = excluded.message_sid;
    end if;

    select * into v_vazba from public.sms_vazby where twilio_number = v_cislo and customer_phone = p_from;
    if found then
      if exists (select 1 from public.services where id = v_vazba.service_id) then
        v_service := v_vazba.service_id;
      else
        v_duvod := 'servis_neexistuje';
      end if;
    elsif exists (select 1 from public.sms_kolize
                   where twilio_number = v_cislo and customer_phone = p_from and vyreseno_at is null) then
      v_duvod := 'kolize';
    else
      -- Bez vazby: jen číslo s jediným servisem (nikdy nebylo sdílené) má
      -- jednoznačného adresáta. Sdílené číslo se neodhaduje.
      select array_agg(distinct service_id) into v_servisy
        from public.service_phone_numbers where twilio_number = v_cislo;
      if cardinality(v_servisy) = 1
         and not exists (select 1 from public.sms_vazby where twilio_number = v_cislo and service_id <> v_servisy[1])
         and exists (select 1 from public.service_phone_numbers where twilio_number = v_cislo and active) then
        v_service := v_servisy[1];
      else
        v_duvod := 'bez_vazby';
      end if;
    end if;
  end if;

  if v_service is null then
    insert into public.sms_neprirazene (message_sid, twilio_number, customer_phone, body, duvod)
    values (p_sid, coalesce(v_cislo, p_to), p_from, coalesce(p_body, ''), v_duvod)
    on conflict (message_sid) do nothing;
    update public.sms_webhooky set vysledek = 'zadrzeno:' || v_duvod where message_sid = p_sid;
    return jsonb_build_object('vysledek', 'zadrzeno', 'duvod', v_duvod, 'klicove_slovo', v_slovo);
  end if;

  v_konv := public.sms_doruc(v_service, p_from, p_sid, p_body);
  update public.sms_webhooky set vysledek = 'doruceno' where message_sid = p_sid;
  return jsonb_build_object('vysledek', 'doruceno', 'service_id', v_service, 'conversation_id', v_konv, 'klicove_slovo', v_slovo);
end;
$$;

-- ── 6. Odchozí zpráva ──────────────────────────────────────────────────────
-- Smí servis psát na telefon z čísla? Vytvoří vazbu, pokud ještě není.
-- Souběh dvou servisů rozhodne primární klíč vazby: vyhraje první.
create or replace function public.sms_vazba_pro_odeslani(p_service uuid, p_cislo text, p_telefon text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_cislo text := public.sms_cislo_z_poolu(p_cislo);
  v_vazba public.sms_vazby;
  v_nova boolean := false;
begin
  if v_cislo is null then
    return jsonb_build_object('stav', 'nezname_cislo');
  end if;
  -- 1. Kolize první: servis se nesmí dozvědět nic o cizím zákazníkovi
  --    (ani to, že si odhlásil zprávy).
  select * into v_vazba from public.sms_vazby where twilio_number = v_cislo and customer_phone = p_telefon;
  if (found and v_vazba.service_id <> p_service)
     or (not found and exists (select 1 from public.sms_kolize where twilio_number = v_cislo and customer_phone = p_telefon
                                  and vyreseno_at is null and typ = 'historicka')) then
    perform public.sms_zapis_kolizi(v_cislo, p_telefon, p_service);
    return jsonb_build_object('stav', 'kolize');
  end if;

  -- 2. Odhlášení (STOP) na tomto čísle nebo na kterémkoli čísle, ze kterého
  --    servis tomu telefonu psal – jiné číslo nesmí obejít odhlášení.
  if exists (select 1 from public.sms_odhlaseni o
              where o.customer_phone = p_telefon and o.odhlaseno
                and (o.twilio_number = v_cislo
                     or exists (select 1 from public.sms_vazby v where v.twilio_number = o.twilio_number
                                   and v.customer_phone = p_telefon and v.service_id = p_service))) then
    return jsonb_build_object('stav', 'odhlaseno');
  end if;

  -- 3. Nová vazba. Souběh rozhodne primární klíč: kdo prohraje, má kolizi.
  if v_vazba.service_id is null then
    insert into public.sms_vazby (twilio_number, customer_phone, service_id, zdroj)
    values (v_cislo, p_telefon, p_service, 'odchozi')
    on conflict do nothing;
    v_nova := found;
    if not v_nova then
      select * into v_vazba from public.sms_vazby where twilio_number = v_cislo and customer_phone = p_telefon;
      if v_vazba.service_id <> p_service then
        perform public.sms_zapis_kolizi(v_cislo, p_telefon, p_service);
        return jsonb_build_object('stav', 'kolize');
      end if;
    end if;
  end if;
  return jsonb_build_object('stav', 'ok', 'nova', v_nova, 'twilio_number', v_cislo);
end;
$$;

create or replace function public.sms_zapis_kolizi(p_cislo text, p_telefon text, p_service uuid)
returns void language sql security definer set search_path = public
as $$
  insert into public.sms_kolize (twilio_number, customer_phone, service_id, typ)
  values (p_cislo, p_telefon, p_service, 'odchozi')
  on conflict (twilio_number, customer_phone, service_id) where vyreseno_at is null
  do update set pocet = public.sms_kolize.pocet + 1, posledni_at = now();
$$;

-- Twilio zprávu JISTĚ odmítl: nově vzniklá vazba, ze které nic neodešlo, se
-- zruší (jinak by telefon zůstal zablokovaný pro ostatní servisy). Při
-- nejistém výsledku vazba zůstává – zpráva mohla odejít.
create or replace function public.sms_vazba_zrus_novou(p_service uuid, p_cislo text, p_telefon text)
returns boolean
language plpgsql security definer set search_path = public
as $$
begin
  delete from public.sms_vazby v
   where v.twilio_number = public.sms_cislo_z_poolu(p_cislo) and v.customer_phone = p_telefon
     and v.service_id = p_service and v.zdroj = 'odchozi'
     and not exists (select 1 from public.sms_messages m join public.sms_conversations c on c.id = m.conversation_id
                      where c.service_id = p_service and c.customer_phone = p_telefon and m.direction = 'outbound');
  return found;
end;
$$;

-- Twilio chyba 21610 = příjemce poslal STOP (mohli jsme webhook nedostat).
create or replace function public.sms_zaznamenej_odhlaseni(p_cislo text, p_telefon text)
returns void language sql security definer set search_path = public
as $$
  insert into public.sms_odhlaseni (twilio_number, customer_phone, odhlaseno)
  select c, p_telefon, true from (select public.sms_cislo_z_poolu(p_cislo) c) x where c is not null
  on conflict (twilio_number, customer_phone) do update set odhlaseno = true, zmeneno_at = now();
$$;

-- ── 7. Přidělení čísla servisu (kapacita, bez nákupu) ──────────────────────
create or replace function public.sms_pridel_cislo(p_service uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_nast public.sms_pool_nastaveni;
  v_radek public.service_phone_numbers;
  v_cislo text;
  v_zeme text;
  v_obsazeno integer;
begin
  -- Celý pool pod jedním zámkem: dva souběžné požadavky nepřeplní číslo.
  perform pg_advisory_xact_lock(hashtext('sms_pool'));
  select * into v_nast from public.sms_pool_nastaveni where id;

  select * into v_radek from public.service_phone_numbers where service_id = p_service;
  if found and v_radek.active then
    return jsonb_build_object('stav', 'existuje', 'twilio_number', v_radek.twilio_number);
  end if;

  select c.twilio_number, c.zeme, count(p.id)::int
    into v_cislo, v_zeme, v_obsazeno
    from public.sms_cisla c
    left join public.service_phone_numbers p on p.twilio_number = c.twilio_number and p.active
   where c.aktivni and c.prijima_nove
   group by c.twilio_number, c.zeme
  having count(p.id) < v_nast.kapacita
   order by count(p.id) desc, c.pridano_at
   limit 1;

  if v_cislo is null then
    return jsonb_build_object('stav', 'bez_kapacity', 'kapacita', v_nast.kapacita);
  end if;

  if v_radek.id is not null then
    update public.service_phone_numbers
       set twilio_number = v_cislo, country_code = v_zeme, active = true, is_pool_primary = false, provisioned_at = now()
     where id = v_radek.id;
  else
    insert into public.service_phone_numbers (service_id, twilio_number, country_code, active, is_pool_primary)
    values (p_service, v_cislo, v_zeme, true, false);
  end if;
  return jsonb_build_object('stav', 'ok', 'twilio_number', v_cislo, 'obsazeno', v_obsazeno + 1, 'kapacita', v_nast.kapacita);
end;
$$;

-- Pojistka: aktivních servisů na čísle nikdy víc než kapacita, ať se řádek
-- zapíše kudykoli (i ručně). Stávající stav nad kapacitou se neruší.
create or replace function public.service_phone_numbers_kapacita()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_kap integer;
  v_obsazeno integer;
begin
  if not new.active then return new; end if;
  if tg_op = 'UPDATE' and old.active and old.twilio_number = new.twilio_number then return new; end if;
  perform pg_advisory_xact_lock(hashtext('sms_pool'));
  select kapacita into v_kap from public.sms_pool_nastaveni where id;
  select count(*) into v_obsazeno from public.service_phone_numbers
   where twilio_number = new.twilio_number and active and id <> new.id;
  if v_obsazeno >= coalesce(v_kap, 20) then
    raise exception 'SMS číslo je plně obsazené (% z %).', v_obsazeno, v_kap using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_service_phone_numbers_kapacita on public.service_phone_numbers;
create trigger trg_service_phone_numbers_kapacita
  before insert or update of active, twilio_number on public.service_phone_numbers
  for each row execute function public.service_phone_numbers_kapacita();

-- Pro alerts-check: čísla na/nad hranicí upozornění, zadržené zprávy, kolize.
create or replace function public.sms_pool_podnety()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'kapacita', n.kapacita,
    'upozorneni_pct', n.upozorneni_pct,
    'plna', coalesce((
      select jsonb_agg(jsonb_build_object('twilio_number', c.twilio_number, 'obsazeno', c.obsazeno))
        from (select s.twilio_number, count(p.id)::int obsazeno
                from public.sms_cisla s
                left join public.service_phone_numbers p on p.twilio_number = s.twilio_number and p.active
               where s.aktivni group by s.twilio_number) c
       where c.obsazeno * 100 >= n.kapacita * n.upozorneni_pct), '[]'::jsonb),
    'neprirazene', (select count(*) from public.sms_neprirazene where vyreseno_at is null),
    'kolize', (select count(distinct (twilio_number, customer_phone)) from public.sms_kolize where vyreseno_at is null)
  )
  from public.sms_pool_nastaveni n where n.id
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'sms_cislo_z_poolu(text)', 'sms_doruc(uuid, text, text, text, timestamptz)', 'sms_prijmi(text, text, text, text)',
    'sms_vazba_pro_odeslani(uuid, text, text)', 'sms_zapis_kolizi(text, text, uuid)', 'sms_vazba_zrus_novou(uuid, text, text)',
    'sms_zaznamenej_odhlaseni(text, text)', 'sms_pridel_cislo(uuid)', 'sms_pool_podnety()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- ── 8. Owner panel (jen majitel aplikace) ──────────────────────────────────
create or replace function public.sms_owner_audit_zapis(p_akce text, p_objekt text, p_id text, p_poznamka text)
returns void language sql security definer set search_path = public
as $$ insert into public.sms_owner_audit (kdo, akce, objekt, objekt_id, poznamka) values (auth.uid(), p_akce, p_objekt, p_id, p_poznamka) $$;
revoke all on function public.sms_owner_audit_zapis(text, text, text, text) from public, anon, authenticated;

create or replace function public.sms_owner_prehled()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_mesic timestamptz := date_trunc('month', now() at time zone 'Europe/Prague') at time zone 'Europe/Prague';
begin
  if not public.je_root_owner() then
    raise exception 'Jen pro majitele aplikace.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'nastaveni', (select jsonb_build_object('kapacita', kapacita, 'upozorneni_pct', upozorneni_pct) from public.sms_pool_nastaveni where id),
    'cisla', coalesce((
      select jsonb_agg(jsonb_build_object(
               'twilio_number', c.twilio_number, 'zeme', c.zeme, 'aktivni', c.aktivni, 'prijima_nove', c.prijima_nove,
               'obsazeno', (select count(*) from public.service_phone_numbers p where p.twilio_number = c.twilio_number and p.active),
               'servisy', coalesce((select jsonb_agg(jsonb_build_object('id', p.service_id, 'nazev', s.name, 'aktivni', p.active) order by s.name)
                                      from public.service_phone_numbers p left join public.services s on s.id = p.service_id
                                     where p.twilio_number = c.twilio_number), '[]'::jsonb),
               'vazeb', (select count(*) from public.sms_vazby v where v.twilio_number = c.twilio_number),
               'odhlasenych', (select count(*) from public.sms_odhlaseni o where o.twilio_number = c.twilio_number and o.odhlaseno))
             order by c.pridano_at)
        from public.sms_cisla c), '[]'::jsonb),
    'kolize', coalesce((
      select jsonb_agg(k order by k->>'posledni_at' desc) from (
        select jsonb_build_object(
                 'twilio_number', k.twilio_number, 'telefon', public.sms_maska(k.customer_phone),
                 'klic', md5(k.twilio_number || '|' || k.customer_phone),
                 'typy', array_agg(distinct k.typ), 'pokusu', sum(k.pocet),
                 'servisy', jsonb_agg(jsonb_build_object('id', k.service_id, 'nazev', s.name)),
                 'vazba', (select jsonb_build_object('id', v.service_id, 'nazev', vs.name) from public.sms_vazby v
                             left join public.services vs on vs.id = v.service_id
                            where v.twilio_number = k.twilio_number and v.customer_phone = k.customer_phone),
                 'posledni_at', max(k.posledni_at)) k
          from public.sms_kolize k left join public.services s on s.id = k.service_id
         where k.vyreseno_at is null
         group by k.twilio_number, k.customer_phone) x), '[]'::jsonb),
    'neprirazene', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', n.id, 'twilio_number', n.twilio_number, 'telefon', public.sms_maska(n.customer_phone),
               'prijato_at', n.prijato_at, 'duvod', n.duvod, 'znaku', length(n.body),
               'klicove_slovo', public.sms_klicove_slovo(n.body)) order by n.prijato_at desc)
        from public.sms_neprirazene n where n.vyreseno_at is null), '[]'::jsonb),
    'spotreba', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.service_id, 'nazev', s.name, 'odchozi', x.odchozi, 'prichozi', x.prichozi) order by s.name)
        from (select c.service_id,
                     count(*) filter (where m.direction = 'outbound') odchozi,
                     count(*) filter (where m.direction = 'inbound') prichozi
                from public.sms_messages m join public.sms_conversations c on c.id = m.conversation_id
               where m.sent_at >= v_mesic group by c.service_id) x
        left join public.services s on s.id = x.service_id), '[]'::jsonb),
    'zadrzeno_mesic', (select count(*) from public.sms_neprirazene where prijato_at >= v_mesic),
    'audit', coalesce((
      select jsonb_agg(jsonb_build_object('akce', a.akce, 'objekt', a.objekt, 'poznamka', a.poznamka, 'kdy', a.vytvoreno_at) order by a.id desc)
        from (select * from public.sms_owner_audit order by id desc limit 30) a), '[]'::jsonb)
  );
end;
$$;

create or replace function public.sms_owner_nastav(p_kapacita integer, p_upozorneni_pct integer default null)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.je_root_owner() then raise exception 'Jen pro majitele aplikace.' using errcode = '42501'; end if;
  update public.sms_pool_nastaveni
     set kapacita = coalesce(p_kapacita, kapacita), upozorneni_pct = coalesce(p_upozorneni_pct, upozorneni_pct), zmeneno_at = now()
   where id;
  perform public.sms_owner_audit_zapis('nastaveni', 'pool', null, format('kapacita %s, upozornění %s %%', p_kapacita, p_upozorneni_pct));
end;
$$;

-- Plný telefon (a u zadržené zprávy text) – každé zobrazení se zapíše.
create or replace function public.sms_owner_odhal(p_objekt text, p_id text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v jsonb;
begin
  if not public.je_root_owner() then raise exception 'Jen pro majitele aplikace.' using errcode = '42501'; end if;
  if p_objekt = 'neprirazena' then
    select jsonb_build_object('telefon', customer_phone, 'text', body) into v from public.sms_neprirazene where id::text = p_id;
  elsif p_objekt = 'kolize' then
    select jsonb_build_object('telefon', customer_phone) into v from public.sms_kolize
     where md5(twilio_number || '|' || customer_phone) = p_id limit 1;
  end if;
  if v is null then raise exception 'Záznam neexistuje.'; end if;
  perform public.sms_owner_audit_zapis('zobrazeni', p_objekt, p_id, null);
  return v;
end;
$$;

-- Přiřazení zadržené zprávy servisu. Jen s poznámkou, jak bylo ověřeno.
-- Vytvoří vazbu, pokud ještě žádná není; existující vazbu na jiný servis
-- nikdy nepřepíše.
create or replace function public.sms_owner_prirad(p_id uuid, p_service uuid, p_poznamka text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  n public.sms_neprirazene;
  v public.sms_vazby;
begin
  if not public.je_root_owner() then raise exception 'Jen pro majitele aplikace.' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_poznamka, ''))) < 5 then raise exception 'Napiš, jak bylo přiřazení ověřeno.'; end if;
  select * into n from public.sms_neprirazene where id = p_id and vyreseno_at is null for update;
  if not found then raise exception 'Zpráva neexistuje nebo už je vyřešená.'; end if;
  if not exists (select 1 from public.services where id = p_service) then raise exception 'Servis neexistuje.'; end if;
  if not exists (select 1 from public.service_phone_numbers where service_id = p_service and twilio_number = n.twilio_number) then
    raise exception 'Servis nepoužívá číslo, na které zpráva přišla.';
  end if;
  select * into v from public.sms_vazby where twilio_number = n.twilio_number and customer_phone = n.customer_phone;
  if found and v.service_id <> p_service then
    raise exception 'Telefon má vazbu na jiný servis; vazby se nepřevádějí.';
  end if;
  if not found then
    insert into public.sms_vazby (twilio_number, customer_phone, service_id, zdroj, poznamka)
    values (n.twilio_number, n.customer_phone, p_service, 'rucne', p_poznamka);
    update public.sms_kolize set vyreseno_at = now(), vyresil = auth.uid(), poznamka = 'Vazba ručně: ' || p_poznamka
     where twilio_number = n.twilio_number and customer_phone = n.customer_phone and vyreseno_at is null;
  end if;
  perform public.sms_doruc(p_service, n.customer_phone, n.message_sid, n.body, n.prijato_at);
  update public.sms_neprirazene set vyreseno_at = now(), vysledek = 'prirazeno', service_id = p_service,
         vyresil = auth.uid(), poznamka = p_poznamka where id = p_id;
  perform public.sms_owner_audit_zapis('prirazeni', 'neprirazena', p_id::text, p_poznamka);
end;
$$;

create or replace function public.sms_owner_zahod(p_id uuid, p_poznamka text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.je_root_owner() then raise exception 'Jen pro majitele aplikace.' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_poznamka, ''))) < 5 then raise exception 'Napiš důvod.'; end if;
  -- Text zůstává uložený (historie komunikace); jen zmizí z fronty.
  update public.sms_neprirazene set vyreseno_at = now(), vysledek = 'zahozeno', vyresil = auth.uid(), poznamka = p_poznamka
   where id = p_id and vyreseno_at is null;
  if not found then raise exception 'Zpráva neexistuje nebo už je vyřešená.'; end if;
  perform public.sms_owner_audit_zapis('zahozeni', 'neprirazena', p_id::text, p_poznamka);
end;
$$;

-- Rozhodnutí kolize: telefon dostane vazbu na zvolený servis (jen pokud
-- žádnou nemá), nebo se kolize jen uzavře (p_service null).
create or replace function public.sms_owner_vyres_kolizi(p_klic text, p_service uuid, p_poznamka text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_cislo text;
  v_tel text;
  v public.sms_vazby;
begin
  if not public.je_root_owner() then raise exception 'Jen pro majitele aplikace.' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_poznamka, ''))) < 5 then raise exception 'Napiš, jak bylo rozhodnutí ověřeno.'; end if;
  select twilio_number, customer_phone into v_cislo, v_tel from public.sms_kolize
   where md5(twilio_number || '|' || customer_phone) = p_klic and vyreseno_at is null limit 1;
  if v_cislo is null then raise exception 'Kolize neexistuje nebo už je vyřešená.'; end if;
  perform pg_advisory_xact_lock(hashtext(v_cislo || '|' || v_tel));
  select * into v from public.sms_vazby where twilio_number = v_cislo and customer_phone = v_tel;
  if p_service is not null then
    if found and v.service_id <> p_service then raise exception 'Telefon má vazbu na jiný servis; vazby se nepřevádějí.'; end if;
    if not exists (select 1 from public.service_phone_numbers where service_id = p_service and twilio_number = v_cislo) then
      raise exception 'Servis nepoužívá toto číslo.';
    end if;
    insert into public.sms_vazby (twilio_number, customer_phone, service_id, zdroj, poznamka)
    values (v_cislo, v_tel, p_service, 'rucne', p_poznamka) on conflict do nothing;
  end if;
  update public.sms_kolize set vyreseno_at = now(), vyresil = auth.uid(), poznamka = p_poznamka
   where twilio_number = v_cislo and customer_phone = v_tel and vyreseno_at is null;
  perform public.sms_owner_audit_zapis('kolize', 'kolize', p_klic, p_poznamka);
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['sms_owner_prehled()', 'sms_owner_nastav(integer, integer)', 'sms_owner_odhal(text, text)',
                           'sms_owner_prirad(uuid, uuid, text)', 'sms_owner_zahod(uuid, text)',
                           'sms_owner_vyres_kolizi(text, uuid, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;
