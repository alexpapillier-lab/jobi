-- Připomínky pravidelného servisu (E5, docs/ONBOARDING_A_OBOROVE_SABLONY.md, oddíl 15).
--
-- Univerzální pro všechny obory: k zakázce se naplánuje datum příštího
-- servisu (interval nebo konkrétní datum), vlastní text a kanál SMS/e-mail.
-- Odesílá tik edge funkce automations-run v denním okně.
--
-- Souhlas: žádná vlastní evidence. Připomínka je obchodní sdělení, takže
-- odejde jen se souhlasem druhu „marketing“ v sms_souhlasy (výslovný
-- souhlas, STOP i odvolání platí okamžitě). Ověřuje edge funkce přes
-- sms_smi_poslat těsně před odesláním, u SMS i e-mailu. SMS navíc hlídá
-- nárok na modul SMS a balíček (stejně jako automatizace).
--
-- Výchozí stav: vypnuto (config.pripominkyServisu.zapnuto). Vypnutá funkce
-- nic nenaplánuje ani neodešle; naplánované řádky zůstanou a odejdou až po
-- zapnutí (v termínu, nebo hned v nejbližším okně, je-li termín za námi).
--
-- Duplicity: jedno zařízení = jedna čekající připomínka. Klíč je sériové
-- číslo / IMEI, bez něj zákazník + název zařízení, bez zákazníka zakázka.
-- Opakovaná oprava téhož zařízení připomínku přesune, nezaloží druhou.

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

comment on table public.pripominky_servisu is
  'Připomínky pravidelného servisu (E5). Zapisují jen RPC pripominka_ulozit / pripominka_zrusit a edge funkce automations-run. Souhlas: sms_souhlasy druh marketing.';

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
  using (not (service_id = any (public.vypnute_servisy())));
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
  select case
    when coalesce(btrim(p_ticket.device_serial), '') <> ''
      then 'sn:' || lower(regexp_replace(p_ticket.device_serial, '\s', '', 'g'))
    when coalesce(btrim(p_ticket.device_imei), '') <> ''
      then 'sn:' || lower(regexp_replace(p_ticket.device_imei, '\s', '', 'g'))
    when p_ticket.customer_id is not null
      then 'zak:' || p_ticket.customer_id::text || ':' || lower(btrim(coalesce(p_ticket.device_label, '')))
    else 'zakazka:' || p_ticket.id::text
  end;
$$;

-- ── Uložení (nová, nebo přesun čekající připomínky téhož zařízení) ─────────
create or replace function public.pripominka_ulozit(
  p_ticket_id uuid, p_datum date, p_kanal text, p_text text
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
  if t.ukazka then
    raise exception 'Ukázkové zakázce se servis nepřipomíná.' using errcode = '22023';
  end if;
  select coalesce((ss.config -> 'pripominkyServisu' ->> 'zapnuto')::boolean, false) into v_zapnuto
    from public.service_settings ss where ss.service_id = t.service_id;
  if not coalesce(v_zapnuto, false) then
    raise exception 'Připomínky servisu jsou vypnuté (Nastavení → Zakázky → Připomínky servisu).' using errcode = '22023';
  end if;
  if p_datum is null or p_datum <= current_date or p_datum > current_date + interval '5 years' then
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
  update public.pripominky_servisu
     set stav = 'zruseno', detail = 'Zrušeno obsluhou', updated_by = auth.uid(), updated_at = now()
   where id = p_id and stav = 'planovano';
  if not found then
    raise exception 'Připomínku už nejde zrušit (odesílá se nebo je vyřízená).' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.pripominka_klic(public.tickets) from public, anon;
revoke all on function public.pripominka_ulozit(uuid, date, text, text) from public, anon;
revoke all on function public.pripominka_zrusit(uuid) from public, anon;
grant execute on function public.pripominka_klic(public.tickets) to authenticated, service_role;
grant execute on function public.pripominka_ulozit(uuid, date, text, text) to authenticated;
grant execute on function public.pripominka_zrusit(uuid) to authenticated;
