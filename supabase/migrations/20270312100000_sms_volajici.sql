-- Jméno volajícího v iPhonu servisu a poznámka po hovoru (aplikace Jobi SMS).
--
-- iOS umí u příchozího hovoru ukázat popisek, jen když číslo předem uložíme do
-- telefonu (rozšíření Call Directory). Proto:
--   * samostatný přepínač, výchozí vypnuto; mění ho majitel nebo správce,
--   * jen čísla zákazníků s aktivní zakázkou nebo s dokončenou před nejvýš
--     14 dny (volají, že si něco zapomněli nebo že oprava nefunguje),
--   * jen zakázky servisu a pobočky telefonu, bez smazaných a ukázkových,
--   * vypnutí i odpojení telefon hned probudí, aby čísla smazal.
-- Poznámka se ukládá jako interní komentář zakázky. Zákaznický portál komentáře
-- nečte, zákazník ji tedy nikdy neuvidí.

set local lock_timeout = '3s';

create table if not exists public.sms_volajici_nastaveni (
  service_id uuid primary key references public.services(id) on delete cascade,
  zapnuto boolean not null default false,
  zmenil uuid,
  updated_at timestamptz not null default now()
);
comment on table public.sms_volajici_nastaveni is 'Jména volajících v iPhonu servisu a poznámky po hovoru. Zápis jen přes sms_volajici_uloz.';

create table if not exists public.sms_volajici_telefony (
  brana_id uuid primary key references public.sms_brany(id) on delete cascade,
  -- Je v iPhonu povolená identifikace volajících?
  povoleno boolean,
  -- Kolik čísel v telefonu právě je; 0 = nic.
  pocet integer not null default 0 check (pocet >= 0),
  ozval_at timestamptz not null default now()
);
comment on table public.sms_volajici_telefony is 'Co telefon hlásí o jménech volajících: povolení v iPhonu a počet uložených čísel (bez čísel samotných).';

alter table public.sms_volajici_nastaveni enable row level security;
alter table public.sms_volajici_telefony enable row level security;
revoke all on public.sms_volajici_nastaveni, public.sms_volajici_telefony from public, anon, authenticated;
grant all on public.sms_volajici_nastaveni, public.sms_volajici_telefony to service_role;

-- ── Zakázky, na které telefon smí ──────────────────────────────────────────
-- Telefon pobočky jen její zakázky, telefon celého servisu všechny.
create or replace function public._sms_volajici_zakazky(b public.sms_brany)
returns setof public.tickets
language sql stable security definer set search_path = public
as $$
  select t.* from public.tickets t
   where t.service_id = b.service_id and t.deleted_at is null and not coalesce(t.ukazka, false)
     and (b.branch_id is null or t.branch_id = b.branch_id)
$$;
revoke all on function public._sms_volajici_zakazky(public.sms_brany) from public, anon, authenticated;

create or replace function public._sms_volajici_zapnuto(p_service_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce((select zapnuto from public.sms_volajici_nastaveni where service_id = p_service_id), false)
     and coalesce(public.servis_zamceni_duvod(p_service_id), '') = ''
$$;
revoke all on function public._sms_volajici_zapnuto(uuid) from public, anon, authenticated;

-- ── Nastavení ve webu ──────────────────────────────────────────────────────
create or replace function public.sms_volajici_nastaveni(p_service_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.pokladna_spravce(p_service_id) then
    raise exception 'Nastavení SMS vidí majitel nebo správce servisu.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'zapnuto', coalesce((select zapnuto from public.sms_volajici_nastaveni where service_id = p_service_id), false),
    'telefony', coalesce((select jsonb_agg(jsonb_build_object(
        'pobocka', (select p.name from public.branches p where p.id = b.branch_id), 'povoleno', v.povoleno, 'pocet', coalesce(v.pocet, 0), 'ozval_at', v.ozval_at) order by b.created_at)
      from public.sms_brany b left join public.sms_volajici_telefony v on v.brana_id = b.id
     where b.service_id = p_service_id and b.token_otisk is not null), '[]'::jsonb));
end $$;

create or replace function public.sms_volajici_uloz(p_service_id uuid, p_zapnuto boolean)
returns void
language plpgsql security definer set search_path = public
as $$
declare v_id uuid;
begin
  if not public.pokladna_spravce(p_service_id) then
    raise exception 'Jména volajících zapíná majitel nebo správce servisu.' using errcode = '42501';
  end if;
  -- Vypnout jde vždycky, i když servisu skončil přístup.
  if coalesce(p_zapnuto, false) and not public.servis_smi_pracovat(p_service_id) then
    raise exception 'Servis je vypnutý nebo mu skončil přístup.' using errcode = '42501';
  end if;
  insert into public.sms_volajici_nastaveni as n (service_id, zapnuto, zmenil) values (p_service_id, coalesce(p_zapnuto, false), auth.uid())
  on conflict (service_id) do update set zapnuto = excluded.zapnuto, zmenil = excluded.zmenil, updated_at = now();
  -- Spící telefon se probudí hned: po vypnutí má čísla smazat, po zapnutí načíst.
  for v_id in select id from public.sms_brany where service_id = p_service_id and rezim = 'server' and push_token is not null loop
    perform public._sms_brana_probud(v_id, 'kontrola');
  end loop;
end $$;

-- ── Telefon ────────────────────────────────────────────────────────────────
-- Vrací { zapnuto, otisk, zakaznici }. Když se od posledně nic nezměnilo (otisk
-- z telefonu sedí), zakaznici chybí. Zákazník = { telefon, popis, zakazky }.
create or replace function public.sms_brana_volajici(p_klic text, p_otisk text default null, p_povoleno boolean default null, p_pocet integer default 0)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  b public.sms_brany := public._sms_brana_podle_klice(p_klic);
  v jsonb;
  v_otisk text;
begin
  insert into public.sms_volajici_telefony as x (brana_id, povoleno, pocet) values (b.id, p_povoleno, greatest(coalesce(p_pocet, 0), 0))
  on conflict (brana_id) do update set povoleno = excluded.povoleno, pocet = excluded.pocet, ozval_at = now();
  if not public._sms_volajici_zapnuto(b.service_id) then return jsonb_build_object('zapnuto', false); end if;

  with zak as (
    select t.id, t.code, public._sms_app_telefon(t.customer_phone) as telefon,
           nullif(btrim(t.customer_name), '') as jmeno,
           coalesce(nullif(btrim(t.device_label), ''), case when lower(btrim(t.title)) not in ('', 'nová zakázka', 'importovaná zakázka', 'zakázka') then btrim(t.title) end,
                    nullif(btrim(concat_ws(' ', t.device_brand, t.device_model)), '')) as zarizeni,
           coalesce(s.label, t.status) as stav, coalesce(s.is_final, false) as hotova, t.created_at
      from public._sms_volajici_zakazky(b) t
      left join public.service_statuses s on s.service_id = t.service_id and s.key = t.status
     where not coalesce(s.is_final, false) or t.completed_at > now() - interval '14 days'
  ), platne as (
    -- Aktivní zakázka má přednost před dokončenou, potom novější.
    select z.*, row_number() over (partition by z.telefon order by z.hotova, z.created_at desc, z.id) as poradi,
           count(*) over (partition by z.telefon) as pocet
      from zak z
     -- Číslo bez předvolby (třetina zakázek) doplní _sms_app_telefon; co číslo není, vrátí null.
     where z.telefon is not null
       and not exists (select 1 from public.sms_cisla c where c.twilio_number = z.telefon)
       and not exists (select 1 from public.sms_brany x where x.cislo = z.telefon)
  ), vybrana as (
    select p.telefon from platne p where p.poradi = 1 order by p.hotova, p.created_at desc limit 5000
  )
  select coalesce(jsonb_agg(x.radek order by x.telefon collate "C"), '[]'::jsonb) into v
    from (
      select p.telefon, jsonb_build_object(
        'telefon', p.telefon,
        'popis', left(max(concat_ws(' – ', coalesce(p.jmeno, 'Zákazník'), concat_ws(', ', left(p.zarizeni, 40), lower(left(p.stav, 1)) || substr(p.stav, 2)))
                 || case when p.pocet > 1 then ' (+' || (p.pocet - 1) || ')' else '' end) filter (where p.poradi = 1), 120),
        'zakazky', jsonb_agg(jsonb_build_object('id', p.id, 'kod', coalesce(p.code, ''), 'zarizeni', coalesce(left(p.zarizeni, 80), ''), 'stav', coalesce(p.stav, '')) order by p.poradi)
                   filter (where p.poradi <= 10)) as radek
        from platne p join vybrana using (telefon) group by p.telefon
    ) x;
  v_otisk := md5(v::text);
  return jsonb_build_object('zapnuto', true, 'otisk', v_otisk) || case when v_otisk is distinct from p_otisk then jsonb_build_object('zakaznici', v) else '{}'::jsonb end;
end $$;

-- Poznámka po hovoru jako interní komentář. Id vymýšlí telefon, takže opakované
-- odeslání po výpadku nic nezdvojí. Vrací 'ok', 'vypnuto' nebo 'neni' (zakázka
-- mezitím zmizela nebo telefonu nepatří).
create or replace function public.sms_brana_poznamka(p_klic text, p_id uuid, p_ticket_id uuid, p_text text, p_volano_at timestamptz, p_kdy timestamptz default null)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  b public.sms_brany := public._sms_brana_podle_klice(p_klic);
  v_text text := btrim(coalesce(p_text, ''));
begin
  if not public._sms_volajici_zapnuto(b.service_id) then return 'vypnuto'; end if;
  if p_id is null or p_volano_at is null or length(v_text) not between 1 and 1000 then
    raise exception 'Poznámka musí mít 1 až 1000 znaků.' using errcode = '22023';
  end if;
  if not exists (select 1 from public._sms_volajici_zakazky(b) t where t.id = p_ticket_id) then return 'neni'; end if;
  insert into public.ticket_comments (id, ticket_id, service_id, author, content, created_at)
  values (p_id, p_ticket_id, b.service_id, 'Telefon servisu',
          'Po hovoru ' || to_char(p_volano_at at time zone 'Europe/Prague', 'FMDD. FMMM. YYYY HH24:MI') || ': ' || v_text,
          least(greatest(coalesce(p_kdy, now()), now() - interval '30 days'), now()))
  on conflict (id) do nothing;
  if not found and not exists (select 1 from public.ticket_comments where id = p_id and ticket_id = p_ticket_id) then return 'neni'; end if;
  return 'ok';
end $$;

-- Odpojený telefon už v databázi není, probudí se proto rovnou jeho adresou.
-- Bez toho by se zamčený telefon o odpojení dozvěděl až při otevření aplikace.
create or replace function public._sms_volajici_pred_odpojenim()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare v_secret text;
begin
  begin
    if old.rezim = 'server' and old.push_token is not null
       and (exists (select 1 from public.sms_volajici_telefony v where v.brana_id = old.id and v.pocet > 0) or public._sms_volajici_zapnuto(old.service_id)) then
      v_secret := public.automations_cron_secret();
      if coalesce(v_secret, '') <> '' then
        perform net.http_post(
          url := 'https://ijtvcgolsdsrquqbvjrz.supabase.co/functions/v1/sms-budik',
          body := jsonb_build_object('secret', v_secret, 'druh', 'odpojeno', 'push_token', old.push_token, 'push_vyvoj', old.push_vyvoj),
          headers := '{"Content-Type": "application/json"}'::jsonb,
          timeout_milliseconds := 15000);
      end if;
    end if;
  exception when others then
    raise warning 'sms_volajici odpojení: %', sqlerrm;
  end;
  return old;
end $$;
revoke all on function public._sms_volajici_pred_odpojenim() from public, anon, authenticated;
drop trigger if exists trg_sms_volajici_pred_odpojenim on public.sms_brany;
create trigger trg_sms_volajici_pred_odpojenim before delete on public.sms_brany
  for each row execute function public._sms_volajici_pred_odpojenim();

revoke all on function public.sms_volajici_nastaveni(uuid), public.sms_volajici_uloz(uuid, boolean) from public, anon;
grant execute on function public.sms_volajici_nastaveni(uuid), public.sms_volajici_uloz(uuid, boolean) to authenticated, service_role;
revoke all on function public.sms_brana_volajici(text, text, boolean, integer), public.sms_brana_poznamka(text, uuid, uuid, text, timestamptz, timestamptz) from public;
grant execute on function public.sms_brana_volajici(text, text, boolean, integer), public.sms_brana_poznamka(text, uuid, uuid, text, timestamptz, timestamptz) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
