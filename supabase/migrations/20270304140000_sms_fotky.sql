-- Fotky od zákazníků (MMS, RCS) v SMS chatu.
--
-- Text zprávy předá iPhone jako dosud (sms_brana_prijmi, s větou o příloze
-- v telefonu). Fotku nahraje potom přes edge funkci sms-fotka do neveřejného
-- úložiště sms-fotky, cesta <service_id>/<message_id>/<id>.jpg.
--   * Nahrát jde jen k příchozí zprávě, kterou předal telefon s týmž číslem.
--   * Fotku vidí jen ten, kdo vidí její zprávu (stejná pravidla, i pobočky).
--   * Po poslední fotce zmizí z textu věta, že je příloha v telefonu.
--   * Se zprávou zmizí i řádek fotky (smazaná konverzace, anonymizace, smazaný
--     servis) a soubor jde do fronty sms_fotky_smazat: z SQL soubory mazat
--     nejde, stejně jako u fotek zakázek to dělá edge funkce.
-- Žádná existující funkce se nemění.

set local lock_timeout = '3s';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sms-fotky', 'sms-fotky', false, 3145728, array['image/jpeg'])
on conflict (id) do update set
  public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- ── Tabulky ────────────────────────────────────────────────────────────────
create table if not exists public.sms_fotky (
  id uuid primary key,
  message_id uuid not null references public.sms_messages(id) on delete cascade,
  cesta text not null unique,
  poradi smallint not null default 0,
  bajtu integer not null check (bajtu > 0),
  sirka integer not null check (sirka > 0),
  vyska integer not null check (vyska > 0),
  -- Řádek vzniká před nahráním souboru (drží místo v limitu), vidět je až potom.
  hotovo boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists sms_fotky_zprava_idx on public.sms_fotky (message_id);
comment on table public.sms_fotky is 'Fotky z příchozích MMS. Soubor je v úložišti sms-fotky, zapisuje jen edge funkce sms-fotka.';

create table if not exists public.sms_brana_prijate (
  message_id uuid primary key references public.sms_messages(id) on delete cascade,
  cislo text not null,
  created_at timestamptz not null default now()
);
comment on table public.sms_brana_prijate is 'Na které číslo servisu zpráva z iPhonu přišla: fotku k ní smí nahrát jen telefon s tímhle číslem.';

create table if not exists public.sms_fotky_smazat (
  cesta text primary key,
  created_at timestamptz not null default now()
);
comment on table public.sms_fotky_smazat is 'Fronta souborů k smazání z úložiště sms-fotky (vyřizuje edge funkce sms-fotka).';

alter table public.sms_fotky enable row level security;
alter table public.sms_brana_prijate enable row level security;
alter table public.sms_fotky_smazat enable row level security;
revoke all on public.sms_fotky, public.sms_brana_prijate, public.sms_fotky_smazat from public, anon, authenticated;
grant all on public.sms_fotky, public.sms_brana_prijate, public.sms_fotky_smazat to service_role;
grant select on public.sms_fotky to authenticated;

-- Poddotaz jde přes RLS zpráv: co platí pro konverzaci (servis, pobočka,
-- vypnutý servis, dvoufázové ověření), platí i pro fotku.
drop policy if exists sms_fotky_select on public.sms_fotky;
create policy sms_fotky_select on public.sms_fotky for select to authenticated
  using (hotovo and exists (select 1 from public.sms_messages m where m.id = sms_fotky.message_id));

drop policy if exists sms_fotky_select on storage.objects;
create policy sms_fotky_select on storage.objects for select to authenticated
  using (bucket_id = 'sms-fotky' and exists (select 1 from public.sms_fotky f where f.cesta = objects.name));

-- ── Kterému číslu zpráva přišla ────────────────────────────────────────────
-- sms_prijmi po uložení zprávy zapíše do konverzace nase_cislo a nase_cislo_at.
-- Zpráva z téhož předání má čas téže transakce (sms_doruc: sent_at = now()).
create or replace function public._sms_brana_zapis_prijate()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.sms_brana_prijate (message_id, cislo)
  select m.id, new.nase_cislo from public.sms_messages m
   where m.conversation_id = new.id and m.sent_at = now() and m.direction = 'inbound' and m.twilio_sid like 'ipr\_%'
  on conflict do nothing;
  return null;
exception when others then
  -- Vedlejší záznam nesmí shodit příjem SMS; fotka pak zůstane v telefonu.
  raise warning 'sms_brana_prijate: %', sqlerrm;
  return null;
end $$;
revoke all on function public._sms_brana_zapis_prijate() from public, anon, authenticated;
drop trigger if exists trg_sms_brana_zapis_prijate on public.sms_conversations;
create trigger trg_sms_brana_zapis_prijate after update of nase_cislo_at on public.sms_conversations
  for each row when (new.nase_cislo is not null) execute function public._sms_brana_zapis_prijate();

-- ── Nahrání (jen edge funkce) ──────────────────────────────────────────────
-- stav: ok = nahraj na cestu (hotovo = už tam je), nejde = nikdy nepůjde
-- (zůstane v telefonu), pozdeji = zkusit znovu.
create or replace function public.sms_fotka_priprav(
  p_klic text, p_zprava uuid, p_fotka uuid, p_poradi integer, p_bajtu integer, p_sirka integer, p_vyska integer)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  c_na_zpravu constant integer := 10;
  c_za_den constant integer := 200;
  c_na_servis constant bigint := 500 * 1024 * 1024;
  b public.sms_brany := public._sms_brana_podle_klice(p_klic);
  f public.sms_fotky;
  v_zprava uuid;
  v_cesta text;
  v_za_den bigint;
  v_bajtu bigint;
begin
  if coalesce(public.servis_zamceni_duvod(b.service_id), '') <> '' then
    return jsonb_build_object('stav', 'pozdeji', 'duvod', 'servis');
  end if;
  if public.zapocitej_udalost('sms-fotka', b.id::text) > 30 then
    return jsonb_build_object('stav', 'pozdeji', 'duvod', 'rychle');
  end if;
  select m.id into v_zprava
    from public.sms_messages m
    join public.sms_brana_prijate p on p.message_id = m.id
    join public.sms_conversations c on c.id = m.conversation_id
   where m.twilio_sid = 'ipr_' || replace(p_zprava::text, '-', '') and m.direction = 'inbound'
     and c.service_id = b.service_id and p.cislo = b.cislo and p.created_at > now() - interval '8 days';
  if v_zprava is null then
    return jsonb_build_object('stav', 'nejde', 'duvod', 'zprava');
  end if;
  -- Souběžné nahrávání téhož servisu nesmí limit přeskočit.
  perform pg_advisory_xact_lock(hashtext('sms_fotky:' || b.service_id::text));
  v_cesta := b.service_id::text || '/' || v_zprava::text || '/' || p_fotka::text || '.jpg';
  select * into f from public.sms_fotky where id = p_fotka;
  if f.id is not null and f.message_id <> v_zprava then
    return jsonb_build_object('stav', 'nejde', 'duvod', 'zprava');
  end if;
  if f.hotovo then
    return jsonb_build_object('stav', 'ok', 'hotovo', true, 'cesta', f.cesta);
  end if;
  if f.id is null then
    if (select count(*) from public.sms_fotky where message_id = v_zprava) >= c_na_zpravu then
      return jsonb_build_object('stav', 'nejde', 'duvod', 'pocet');
    end if;
    select count(*) filter (where x.created_at > now() - interval '1 day'), coalesce(sum(x.bajtu), 0) into v_za_den, v_bajtu
      from public.sms_fotky x
      join public.sms_messages m on m.id = x.message_id
      join public.sms_conversations c on c.id = m.conversation_id
     where c.service_id = b.service_id;
    if v_bajtu + p_bajtu > c_na_servis then
      return jsonb_build_object('stav', 'nejde', 'duvod', 'plno');
    end if;
    if v_za_den >= c_za_den then
      return jsonb_build_object('stav', 'pozdeji', 'duvod', 'den');
    end if;
  end if;
  insert into public.sms_fotky (id, message_id, cesta, poradi, bajtu, sirka, vyska)
  values (p_fotka, v_zprava, v_cesta, least(greatest(coalesce(p_poradi, 0), 0), 99), p_bajtu, p_sirka, p_vyska)
  on conflict (id) do update set bajtu = excluded.bajtu, sirka = excluded.sirka, vyska = excluded.vyska;
  delete from public.sms_fotky_smazat where cesta = v_cesta;
  return jsonb_build_object('stav', 'ok', 'hotovo', false, 'cesta', v_cesta);
end $$;

-- Soubor je nahraný. p_posledni = v telefonu už k téhle zprávě nic nezbývá.
-- Změna řádku zprávy zároveň řekne otevřenému chatu, že má fotky načíst.
create or replace function public.sms_fotka_dokonci(p_klic text, p_fotka uuid, p_posledni boolean default false)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  -- Přesně tahle slova posílá aplikace Jobi SMS (JobiServer.prijmi).
  c_veta constant text := '[Příloha je v telefonu v aplikaci Jobi SMS]';
  b public.sms_brany := public._sms_brana_podle_klice(p_klic);
  v_zprava uuid;
begin
  update public.sms_fotky f set hotovo = true
    from public.sms_messages m join public.sms_conversations c on c.id = m.conversation_id
   where f.id = p_fotka and m.id = f.message_id and c.service_id = b.service_id
  returning f.message_id into v_zprava;
  if v_zprava is null then return false; end if;
  update public.sms_messages set body = case
      when p_posledni and right(body, length(c_veta)) = c_veta
      then coalesce(nullif(rtrim(left(body, length(body) - length(c_veta)), E'\n '), ''), '[Fotka]')
      else body end
   where id = v_zprava;
  return true;
end $$;

-- ── Mazání souborů ─────────────────────────────────────────────────────────
create or replace function public._sms_fotka_smazana()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.sms_fotky_smazat (cesta) values (old.cesta) on conflict do nothing;
  return null;
end $$;
revoke all on function public._sms_fotka_smazana() from public, anon, authenticated;
drop trigger if exists trg_sms_fotka_smazana on public.sms_fotky;
create trigger trg_sms_fotka_smazana after delete on public.sms_fotky
  for each row execute function public._sms_fotka_smazana();

-- Smazaná karta zákazníka: konverzace zůstává (jako dosud), fotky z ní ne.
-- Číslo má v servisu nejvýš jedna karta, jinému zákazníkovi tím nic nezmizí.
create or replace function public._sms_fotky_po_smazani_zakaznika()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  delete from public.sms_fotky f
   using public.sms_messages m, public.sms_conversations c
   where m.id = f.message_id and c.id = m.conversation_id
     and c.service_id = old.service_id and c.customer_phone = old.phone_norm;
  return null;
end $$;
revoke all on function public._sms_fotky_po_smazani_zakaznika() from public, anon, authenticated;
drop trigger if exists trg_sms_fotky_po_smazani_zakaznika on public.customers;
create trigger trg_sms_fotky_po_smazani_zakaznika after delete on public.customers
  for each row when (old.phone_norm is not null) execute function public._sms_fotky_po_smazani_zakaznika();

-- Každých pět minut: nedokončená nahrání pryč a frontu souborů předat edge funkci.
create or replace function public.sms_fotky_uklid()
returns void
language plpgsql security definer set search_path = public
as $$
declare v_secret text;
begin
  delete from public.sms_fotky where not hotovo and created_at < now() - interval '9 days';
  if not exists (select 1 from public.sms_fotky_smazat)
     or not exists (select 1 from pg_extension where extname = 'pg_net') then
    return;
  end if;
  v_secret := public.automations_cron_secret();
  if coalesce(v_secret, '') = '' then return; end if;
  perform net.http_post(
    url := 'https://ijtvcgolsdsrquqbvjrz.supabase.co/functions/v1/sms-fotka',
    body := jsonb_build_object('secret', v_secret),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 60000);
end $$;

-- ── Práva ──────────────────────────────────────────────────────────────────
revoke all on function public.sms_fotka_priprav(text, uuid, uuid, integer, integer, integer, integer),
  public.sms_fotka_dokonci(text, uuid, boolean), public.sms_fotky_uklid() from public, anon, authenticated;
grant execute on function public.sms_fotka_priprav(text, uuid, uuid, integer, integer, integer, integer),
  public.sms_fotka_dokonci(text, uuid, boolean), public.sms_fotky_uklid() to service_role;

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron není k dispozici – sms_fotky_uklid() naplánuj ručně.';
    return;
  end if;
  create extension if not exists pg_cron;
  perform cron.unschedule('jobi-sms-fotky') where exists (select 1 from cron.job where jobname = 'jobi-sms-fotky');
  perform cron.schedule('jobi-sms-fotky', '*/5 * * * *', 'SELECT public.sms_fotky_uklid()');
exception
  when insufficient_privilege or undefined_table or undefined_function or undefined_object then
    raise notice 'pg_cron se nepodařilo nastavit (%).', sqlerrm;
end $$;
