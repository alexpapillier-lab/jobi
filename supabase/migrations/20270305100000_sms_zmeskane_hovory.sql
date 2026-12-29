-- SMS po zmeškaném hovoru: „Volali jste nám, ozveme se. Můžete nám napsat i sem.“
--
-- Zmeškaný hovor zná jen spárovaný iPhone (Jobi SMS jako výchozí aplikace pro
-- telefonování, LiveCommunicationKit). Telefon číslo předá funkci sms_brana_hovor
-- a ta rozhodne, jestli se napíše. SMS jde stejnou frontou jako ostatní, vždy ze
-- stejného čísla, na které zákazník volal, a nikdy přes Twilio.
--
--   * Výchozí stav je vypnuto, zapíná majitel nebo správce. Dokud je vypnuto,
--     telefon čísla volajících do Jobi neposílá.
--   * Nejvýš jedna SMS na číslo za 24 hodin, jen na české a slovenské mobily,
--     jen v nastavené době, nikdy po STOP ani po odvolání servisních SMS.
--   * Rozhodnutí o každém hovoru je konečné: nic se neodkládá ani neopakuje.
--   * Zákazník se ozval sám, proto se nevyžaduje předem zaznamenaný souhlas
--     (jinak by zpráva nešla poslat nikomu novému). Je to jedna věcná odpověď na
--     jeho hovor, ne obchodní sdělení; sms_smi_poslat se kvůli tomu nemění.
--
-- Žádná existující funkce se nepřepisuje.

set local lock_timeout = '3s';

create table if not exists public.sms_hovory_nastaveni (
  service_id uuid primary key references public.services(id) on delete cascade,
  zapnuto boolean not null default false,
  -- Null = výchozí text.
  text text check (text is null or length(text) between 10 and 300),
  od time not null default '08:00',
  "do" time not null default '18:00',
  vikend boolean not null default false,
  -- Na hovory před zapnutím se neodpovídá.
  zapnuto_at timestamptz,
  zmenil uuid,
  updated_at timestamptz not null default now(),
  check (od < "do")
);
comment on table public.sms_hovory_nastaveni is 'SMS po zmeškaném hovoru (iPhone brána): zapnutí, text a doba. Zápis jen přes sms_hovory_uloz.';

create table if not exists public.sms_brana_hovory (
  -- Identifikátor hovoru z telefonu: opakované předání nic nezdvojí.
  id uuid primary key,
  service_id uuid not null references public.services(id) on delete cascade,
  telefon text not null,
  volano_at timestamptz not null,
  vysledek text not null,
  created_at timestamptz not null default now()
);
create index if not exists sms_brana_hovory_cislo_idx on public.sms_brana_hovory (service_id, telefon, created_at desc);
create index if not exists sms_brana_hovory_stari_idx on public.sms_brana_hovory (created_at);
comment on table public.sms_brana_hovory is 'Zmeškané hovory předané telefonem a co se s nimi stalo. Maže se po 30 dnech.';

alter table public.sms_brany add column if not exists hovory_at timestamptz;
comment on column public.sms_brany.hovory_at is 'Kdy telefon naposledy úspěšně přečetl historii hovorů.';

alter table public.sms_hovory_nastaveni enable row level security;
alter table public.sms_brana_hovory enable row level security;
revoke all on public.sms_hovory_nastaveni, public.sms_brana_hovory from public, anon, authenticated;
grant all on public.sms_hovory_nastaveni, public.sms_brana_hovory to service_role;

-- ── Text ───────────────────────────────────────────────────────────────────
create or replace function public._sms_hovor_vychozi_text()
returns text language sql immutable set search_path = public
as $$ select 'Volali jste nám, ozveme se. Můžete nám napsat i sem.' $$;

-- Text, který skutečně odejde: s názvem servisu a pokynem k odhlášení. Obojí se
-- doplní vždy, protože volající servis z čísla poznat nemusí.
create or replace function public._sms_hovor_text(p_service uuid, p_text text)
returns text
language plpgsql stable security definer set search_path = public
as $$
declare
  v text := btrim(coalesce(nullif(btrim(p_text), ''), public._sms_hovor_vychozi_text()));
  v_nazev text;
begin
  select coalesce(nullif(btrim(n.config -> 'companyData' ->> 'name'), ''), btrim(s.name)) into v_nazev
    from public.services s left join public.service_settings n on n.service_id = s.id where s.id = p_service;
  if coalesce(v_nazev, '') <> '' and position(lower(v_nazev) in lower(v)) = 0 then
    v := v || E'\n- ' || v_nazev;
  end if;
  if v !~ '\mSTOP\M' then
    v := v || E'\nPro odhlášení odpovězte STOP.';
  end if;
  return v;
end $$;
revoke all on function public._sms_hovor_vychozi_text(), public._sms_hovor_text(uuid, text) from public, anon, authenticated;

-- ── Nastavení ve webu (majitel nebo správce) ───────────────────────────────
create or replace function public.sms_hovory_nastaveni(p_service_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare n public.sms_hovory_nastaveni;
begin
  if not public.pokladna_spravce(p_service_id) then
    raise exception 'Nastavení SMS vidí majitel nebo správce servisu.' using errcode = '42501';
  end if;
  select * into n from public.sms_hovory_nastaveni where service_id = p_service_id;
  return jsonb_build_object(
    'zapnuto', coalesce(n.zapnuto, false),
    'text', coalesce(n.text, public._sms_hovor_vychozi_text()),
    'od', to_char(coalesce(n.od, '08:00'::time), 'HH24:MI'),
    'do', to_char(coalesce(n."do", '18:00'::time), 'HH24:MI'),
    'vikend', coalesce(n.vikend, false),
    'odejde', public._sms_hovor_text(p_service_id, n.text),
    -- Všechny spárované telefony vidí na hovory (jinak web napíše, co nastavit).
    'telefon_vidi', coalesce((select bool_and(coalesce(b.hovory_at > now() - interval '15 minutes', false))
                                from public.sms_brany b where b.service_id = p_service_id and b.token_otisk is not null), false),
    'poslano', (select count(*) from public.sms_brana_hovory h where h.service_id = p_service_id and h.vysledek = 'poslano'));
end $$;

create or replace function public.sms_hovory_uloz(p_service_id uuid, p_zapnuto boolean, p_text text, p_od time, p_do time, p_vikend boolean)
returns void
language plpgsql security definer set search_path = public
as $$
declare v_text text := nullif(btrim(coalesce(p_text, '')), '');
begin
  if not public.pokladna_spravce(p_service_id) then
    raise exception 'SMS po zmeškaném hovoru nastavuje majitel nebo správce servisu.' using errcode = '42501';
  end if;
  if not public.servis_smi_pracovat(p_service_id) then
    raise exception 'Servis je vypnutý nebo mu skončil přístup.' using errcode = '42501';
  end if;
  if v_text = public._sms_hovor_vychozi_text() then v_text := null; end if;
  if length(v_text) not between 10 and 300 then
    raise exception 'Text SMS musí mít 10 až 300 znaků.' using errcode = '22023';
  end if;
  if p_od is null or p_do is null or p_od >= p_do then
    raise exception 'Začátek doby musí být dřív než konec.' using errcode = '22023';
  end if;
  insert into public.sms_hovory_nastaveni as n (service_id, zapnuto, text, od, "do", vikend, zapnuto_at, zmenil)
  values (p_service_id, coalesce(p_zapnuto, false), v_text, p_od, p_do, coalesce(p_vikend, false), case when p_zapnuto then now() end, auth.uid())
  on conflict (service_id) do update
    set zapnuto = excluded.zapnuto, text = excluded.text, od = excluded.od, "do" = excluded."do", vikend = excluded.vikend,
        zapnuto_at = case when excluded.zapnuto then case when n.zapnuto then n.zapnuto_at else now() end end,
        zmenil = excluded.zmenil, updated_at = now();
end $$;

-- ── Telefon ────────────────────────────────────────────────────────────────
-- Telefon se ptá, jestli má hovory sledovat, a hlásí, jestli k nim má přístup.
create or replace function public.sms_brana_hovory_stav(p_klic text, p_pristup boolean default null)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare b public.sms_brany := public._sms_brana_podle_klice(p_klic);
begin
  if p_pristup is not null then
    update public.sms_brany set hovory_at = case when p_pristup then now() end where id = b.id;
  end if;
  return coalesce((select zapnuto from public.sms_hovory_nastaveni where service_id = b.service_id), false);
end $$;

-- Zmeškaný hovor. Vrací, co se s ním stalo; výsledek je konečný. Všechno je
-- jedna transakce: buď je SMS ve frontě i v chatu, nebo se nestalo nic.
create or replace function public.sms_brana_hovor(p_klic text, p_id uuid, p_od text, p_kdy timestamptz)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  b public.sms_brany := public._sms_brana_podle_klice(p_klic);
  n public.sms_hovory_nastaveni;
  v text;
  v_mistni timestamp := p_kdy at time zone 'Europe/Prague';
  v_text text;
  v_vazba jsonb;
  v_rez jsonb;
  v_front jsonb;
  v_konv uuid;
begin
  select * into n from public.sms_hovory_nastaveni where service_id = b.service_id;
  if not coalesce(n.zapnuto, false) then return 'vypnuto'; end if;
  if p_id is null or p_kdy is null or p_od is null then return 'neplatne'; end if;

  -- Dva hovory (i na dva telefony servisu) z téhož čísla jdou za sebou.
  perform pg_advisory_xact_lock(hashtext('sms_hovor:' || b.service_id::text || ':' || p_od));
  select vysledek into v from public.sms_brana_hovory where id = p_id;
  if v is not null then return v; end if;

  v_text := public._sms_hovor_text(b.service_id, n.text);
  v := case
    -- Mobilní rozsahy: ČR 60x, 702–709, 72x, 73x, 77x, 79x; SR 901–959.
    when p_od !~ '^\+420(60[1-9]|70[2-9]|7[2379][0-9])[0-9]{6}$' and p_od !~ '^\+4219(0[1-9]|[1-5][0-9])[0-9]{6}$' then 'neni_mobil'
    when exists (select 1 from public.sms_cisla c where c.twilio_number = p_od)
      or exists (select 1 from public.sms_brany x where x.cislo = p_od) then 'vlastni_cislo'
    when p_kdy < now() - interval '30 minutes' or p_kdy > now() + interval '5 minutes' or p_kdy < n.zapnuto_at then 'stary_hovor'
    when exists (select 1 from public.sms_brana_hovory h where h.service_id = b.service_id and h.telefon = p_od
                    and h.vysledek = 'poslano' and h.created_at > now() - interval '24 hours') then 'uz_poslano'
    when v_mistni::time < n.od or v_mistni::time >= n."do" or (not n.vikend and extract(isodow from v_mistni) > 5) then 'mimo_dobu'
    when coalesce(public.servis_zamceni_duvod(b.service_id), '') <> '' then 'nejde'
    when (select not s.udelen from public.sms_souhlasy s where s.service_id = b.service_id and s.customer_phone = p_od and s.druh = 'servisni'
           order by s.poradi desc limit 1) then 'odhlaseno'
  end;

  if v is null then
    v_vazba := public.sms_vazba_pro_odeslani(b.service_id, b.cislo, p_od);
    if v_vazba ->> 'stav' = 'odhlaseno' then v := 'odhlaseno';
    elsif v_vazba ->> 'stav' is distinct from 'ok' then v := 'nejde';
    end if;
  end if;
  if v is null then
    -- Nárok na SMS a pojistky platformy. S háčky má jedna SMS 70 znaků, delší po 67.
    v_rez := public.sms_rezervuj(b.service_id, case when length(v_text) <= 70 then 1 else ceil(length(v_text) / 67.0)::integer end,
                                 'hovor:' || p_id::text, 0, 'automatizace', true);
    if v_rez ->> 'vysledek' = 'rezervovano' then
      v_front := public.sms_brana_zarad(b.service_id, b.cislo, p_od, v_text, (v_rez ->> 'id')::uuid);
      if v_front ->> 'stav' is distinct from 'ok' then
        raise exception 'SMS po zmeškaném hovoru se nepodařilo zařadit.';
      end if;
      insert into public.sms_conversations (service_id, customer_phone, customer_name)
      values (b.service_id, p_od, (select c.name from public.customers c where c.service_id = b.service_id and c.phone_norm = p_od order by c.updated_at desc nulls last limit 1))
      on conflict (service_id, customer_phone) do nothing;
      -- Chat bez zakázky se připojí k poslední (nejdřív z pobočky, kam volal) a odpověď
      -- obsluhy půjde z čísla, na které zákazník volal.
      update public.sms_conversations k
         set nase_cislo = b.cislo, nase_cislo_at = now(),
             ticket_id = coalesce(k.ticket_id, (select t.id from public.tickets t
                where t.service_id = b.service_id and t.customer_phone = p_od and t.deleted_at is null
                order by (t.branch_id is not distinct from b.branch_id) desc, t.updated_at desc nulls last limit 1))
       where k.service_id = b.service_id and k.customer_phone = p_od
       returning k.id into v_konv;
      insert into public.sms_messages (conversation_id, direction, body, twilio_sid, status, sms_rezervace_id)
      values (v_konv, 'outbound', v_text, v_front ->> 'sid', 'accepted', (v_rez ->> 'id')::uuid);
      perform public.sms_rezervace_dokonci((v_rez ->> 'id')::uuid, 'odeslano', v_front ->> 'sid', null);
      v := 'poslano';
    else
      if (v_vazba ->> 'nova')::boolean then perform public.sms_vazba_zrus_novou(b.service_id, b.cislo, p_od); end if;
      v := 'nejde';
    end if;
  end if;

  insert into public.sms_brana_hovory (id, service_id, telefon, volano_at, vysledek) values (p_id, b.service_id, p_od, p_kdy, v);
  return v;
end $$;

create or replace function public.sms_brana_hovory_uklid()
returns void language sql security definer set search_path = public
as $$ delete from public.sms_brana_hovory where created_at < now() - interval '30 days' $$;

-- ── Práva ──────────────────────────────────────────────────────────────────
revoke all on function public.sms_hovory_nastaveni(uuid), public.sms_hovory_uloz(uuid, boolean, text, time, time, boolean) from public, anon;
grant execute on function public.sms_hovory_nastaveni(uuid), public.sms_hovory_uloz(uuid, boolean, text, time, time, boolean) to authenticated, service_role;
-- Telefon volá jako anon a prokazuje se klíčem.
revoke all on function public.sms_brana_hovory_stav(text, boolean), public.sms_brana_hovor(text, uuid, text, timestamptz) from public;
grant execute on function public.sms_brana_hovory_stav(text, boolean), public.sms_brana_hovor(text, uuid, text, timestamptz) to anon, authenticated, service_role;
revoke all on function public.sms_brana_hovory_uklid() from public, anon, authenticated;
grant execute on function public.sms_brana_hovory_uklid() to service_role;

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron není k dispozici – sms_brana_hovory_uklid() naplánuj ručně.';
    return;
  end if;
  create extension if not exists pg_cron;
  perform cron.unschedule('jobi-sms-hovory') where exists (select 1 from cron.job where jobname = 'jobi-sms-hovory');
  perform cron.schedule('jobi-sms-hovory', '17 3 * * *', 'SELECT public.sms_brana_hovory_uklid()');
exception
  when insufficient_privilege or undefined_table or undefined_function or undefined_object then
    raise notice 'pg_cron se nepodařilo nastavit (%).', sqlerrm;
end $$;

notify pgrst, 'reload schema';
