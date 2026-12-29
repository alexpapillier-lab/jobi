-- Hlídání výpadku iPhonu pro SMS: vlastník a správci dostanou oznámení v Jobi
-- (zvonek) a e-mail, když telefon přestane fungovat, a krátkou zprávu, že už
-- zase funguje. Nic z dřívějších funkcí se nepřepisuje.
--
-- Kdy se výpadek ohlásí (stav bere z _sms_brana_online a pripraveno):
--   * čeká SMS déle než 10 minut – kdykoli, i v noci. Restart routeru se do toho
--     vejde a do propadnutí zprávy (2 hodiny) zbývá dost času telefon probudit;
--   * nic nečeká – až po 30 minutách a jen Po–So 8:00–18:00 pražského času. Telefon
--     vybitý přes noc se ohlásí ráno. V režimu „otevrena“ se bez čekající SMS
--     nehlásí nic, tam je zavřená aplikace normální.
-- Konec: telefon se po začátku výpadku sám ozval a 5 minut v kuse je v pořádku.
-- Další výpadek téhož telefonu se ohlásí nejdřív hodinu po konci předchozího
-- (kolísavá wifi). Krátký výpadek, který se nestihl ohlásit, se zahodí.
--
-- Dvakrát neposílá: otevřený výpadek má telefon nejvýš jeden (unikátní index),
-- běh hlídá zámek, e-mail si edge funkce zamluví přes sms_vypadky_vyzvedni_maily
-- a Resend dostane Idempotency-Key. Vlastní cron: chyba tady nezdrží frontu SMS.

set local lock_timeout = '3s';

create table if not exists public.sms_brana_vypadky (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete cascade,
  brana_id uuid not null references public.sms_brany(id) on delete cascade,
  zacatek timestamptz not null default now(),
  -- Od kdy je telefon zase v pořádku; konec se zapíše až po pěti minutách.
  dobre_od timestamptz,
  konec_at timestamptz,
  ohlaseno_at timestamptz,
  -- Stav v okamžiku ohlášení, ať je opakovaný e-mail do písmene stejný.
  druh text check (druh in ('neozyva', 'nemuze')),
  naposledy_at timestamptz,
  ceka integer not null default 0,
  propadlo integer not null default 0,
  mail boolean not null default true,
  mail_vypadek_at timestamptz,
  mail_konec_at timestamptz,
  mail_pokusy integer not null default 0,
  mail_zkuseno_at timestamptz
);
comment on table public.sms_brana_vypadky is 'Výpadky iPhonu pro SMS (hlídá sms_vypadky_hlidej). Bez čísel a textů zpráv; po 90 dnech se maže.';
create unique index if not exists sms_brana_vypadky_otevreny_uq on public.sms_brana_vypadky (brana_id) where konec_at is null;
create index if not exists sms_brana_vypadky_servis_idx on public.sms_brana_vypadky (service_id, zacatek desc);
create index if not exists sms_brana_vypadky_brana_idx on public.sms_brana_vypadky (brana_id, konec_at);
alter table public.sms_brana_vypadky enable row level security;
revoke all on public.sms_brana_vypadky from public, anon, authenticated;
grant all on public.sms_brana_vypadky to service_role;

create or replace function public._sms_vypadky_denni_doba(p_kdy timestamptz)
returns boolean
language sql stable set search_path = public
as $$ select extract(isodow from p_kdy at time zone 'Europe/Prague') < 7 and extract(hour from p_kdy at time zone 'Europe/Prague') between 8 and 17 $$;
revoke all on function public._sms_vypadky_denni_doba(timestamptz) from public, anon, authenticated;

-- Čeká některý e-mail na odeslání? Zprávu o konci dostane jen ten, kdo dostal
-- zprávu o výpadku. Nejvýš 5 pokusů po 5 minutách, nejdéle 6 hodin.
create or replace function public._sms_vypadek_mail(v public.sms_brana_vypadky)
returns text
language sql stable set search_path = public
as $$
  select case
    when not v.mail or v.ohlaseno_at is null or v.mail_pokusy >= 5 or v.mail_zkuseno_at > now() - interval '5 minutes' then null
    when v.konec_at is null and v.mail_vypadek_at is null and v.ohlaseno_at > now() - interval '6 hours' then 'vypadek'
    when v.konec_at > now() - interval '6 hours' and v.mail_vypadek_at is not null and v.mail_konec_at is null then 'konec'
  end;
$$;
revoke all on function public._sms_vypadek_mail(public.sms_brana_vypadky) from public, anon, authenticated;

-- Požádá edge funkci sms-vypadek o rozeslání. Výpadek nesmí shodit hlídání.
create or replace function public._sms_vypadky_posli()
returns void
language plpgsql security definer set search_path = public
as $$
declare v_secret text;
begin
  if not exists (select 1 from public.sms_brana_vypadky v where v.zacatek > now() - interval '90 days' and public._sms_vypadek_mail(v) is not null)
     or not exists (select 1 from pg_extension where extname = 'pg_net') then
    return;
  end if;
  v_secret := public.automations_cron_secret();
  if coalesce(v_secret, '') = '' then return; end if;
  perform net.http_post(
    url := 'https://ijtvcgolsdsrquqbvjrz.supabase.co/functions/v1/sms-vypadek',
    body := jsonb_build_object('secret', v_secret),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 30000);
exception when others then
  raise warning 'sms-vypadek: %', sqlerrm;
end $$;
revoke all on function public._sms_vypadky_posli() from public, anon, authenticated;

-- Každou minutu z cronu. p_den jen pro testy (jinak rozhoduje pražský čas).
create or replace function public.sms_vypadky_hlidej(p_den boolean default null)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  b public.sms_brany;
  v public.sms_brana_vypadky;
  v_den boolean := coalesce(p_den, public._sms_vypadky_denni_doba(now()));
  v_ok boolean;
  v_ceka integer;
  v_ceka_od timestamptz;
  n integer := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('sms_vypadky_hlidej')) then return 0; end if;
  for b in select * from public.sms_brany where token_otisk is not null loop
    -- Zamčenému servisu se SMS nevydávají a upozorňovat ho nemá smysl.
    continue when coalesce(public.servis_zamceni_duvod(b.service_id), '') <> '' or not public.has_entitlement(b.service_id, 'sms');
    select count(*), min(f.created_at) into v_ceka, v_ceka_od
      from public.sms_brana_fronta f where f.brana_id = b.id and f.stav = 'ceka';
    v_ok := (public._sms_brana_online(b) and b.pripraveno) or (b.rezim = 'otevrena' and v_ceka = 0);
    select * into v from public.sms_brana_vypadky where brana_id = b.id and konec_at is null;

    if v.id is null then
      continue when v_ok;
      insert into public.sms_brana_vypadky (service_id, brana_id) values (b.service_id, b.id) returning * into v;
    end if;

    if v_ok then
      if v.ohlaseno_at is null then
        delete from public.sms_brana_vypadky where id = v.id;
      elsif b.naposledy_at is null or b.naposledy_at <= v.zacatek then
        -- Spící telefon je „online“ i proto, že čekající SMS propadla. Sám se
        -- ale od začátku výpadku neozval, takže výpadek trvá.
        null;
      elsif v.dobre_od is null then
        update public.sms_brana_vypadky set dobre_od = now() where id = v.id;
      elsif v.dobre_od <= now() - interval '5 minutes' then
        update public.sms_brana_vypadky
           set konec_at = now(), mail_pokusy = 0, mail_zkuseno_at = null,
               propadlo = (select count(*) from public.sms_brana_fronta f where f.brana_id = b.id and f.stav = 'propadlo' and f.hotovo_at >= v.zacatek)
         where id = v.id;
        n := n + 1;
      end if;
      continue;
    end if;

    if v.dobre_od is not null then
      update public.sms_brana_vypadky set dobre_od = null where id = v.id;
    end if;
    if v.ohlaseno_at is null
       and (coalesce(v_ceka_od < now() - interval '10 minutes', false)
            or (v_den and b.rezim <> 'otevrena' and v.zacatek < now() - interval '30 minutes'))
       and not exists (select 1 from public.sms_brana_vypadky x where x.brana_id = b.id and x.konec_at > now() - interval '1 hour') then
      update public.sms_brana_vypadky
         set ohlaseno_at = now(), ceka = v_ceka, naposledy_at = b.naposledy_at,
             druh = case when public._sms_brana_online(b) then 'nemuze' else 'neozyva' end,
             mail = coalesce((select s.config -> 'sms_iphone_vypadek' ->> 'email' from public.service_settings s where s.service_id = b.service_id), 'true') <> 'false'
       where id = v.id;
      n := n + 1;
    end if;
  end loop;
  delete from public.sms_brana_vypadky where konec_at < now() - interval '90 days';
  perform public._sms_vypadky_posli();
  return n;
end $$;
revoke all on function public.sms_vypadky_hlidej(boolean) from public, anon, authenticated;
grant execute on function public.sms_vypadky_hlidej(boolean) to service_role;

-- Edge funkce si zamluví e-maily k odeslání. Zamluvený se 5 minut nevydá znovu.
-- Příjemci: vlastník a správci, bez skrytého členství podpory a pozastavených.
create or replace function public.sms_vypadky_vyzvedni_maily()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v public.sms_brana_vypadky;
  v_druh text;
  v_ven jsonb := '[]'::jsonb;
begin
  for v in select x.* from public.sms_brana_vypadky x where public._sms_vypadek_mail(x) is not null
            order by x.zacatek limit 20 for update skip locked loop
    v_druh := public._sms_vypadek_mail(v);
    continue when v_druh is null;
    update public.sms_brana_vypadky set mail_pokusy = mail_pokusy + 1, mail_zkuseno_at = now() where id = v.id;
    v_ven := v_ven || jsonb_build_object(
      'id', v.id, 'service_id', v.service_id, 'mail', v_druh, 'pokus', v.mail_pokusy + 1,
      'servis', (select s.name from public.services s where s.id = v.service_id),
      'pobocka', (select p.name from public.sms_brany b join public.branches p on p.id = b.branch_id where b.id = v.brana_id),
      'druh', v.druh, 'naposledy_at', v.naposledy_at, 'ceka', v.ceka, 'propadlo', v.propadlo,
      'zacatek', v.zacatek, 'dobre_od', v.dobre_od,
      'prijemci', (select coalesce(jsonb_agg(u.email order by u.email), '[]'::jsonb)
                     from public.service_memberships m join auth.users u on u.id = m.user_id
                    where m.service_id = v.service_id and m.role in ('owner', 'admin') and not m.skryty and not m.pozastaveno
                      and u.email_confirmed_at is not null and coalesce(u.email, '') <> ''));
  end loop;
  return v_ven;
end $$;
revoke all on function public.sms_vypadky_vyzvedni_maily() from public, anon, authenticated;
grant execute on function public.sms_vypadky_vyzvedni_maily() to service_role;

create or replace function public.sms_vypadek_mail_hotovo(p_id uuid, p_mail text)
returns void
language sql security definer set search_path = public
as $$
  update public.sms_brana_vypadky
     set mail_vypadek_at = case when p_mail = 'vypadek' then coalesce(mail_vypadek_at, now()) else mail_vypadek_at end,
         mail_konec_at = case when p_mail = 'konec' then coalesce(mail_konec_at, now()) else mail_konec_at end
   where id = p_id;
$$;
revoke all on function public.sms_vypadek_mail_hotovo(uuid, text) from public, anon, authenticated;
grant execute on function public.sms_vypadek_mail_hotovo(uuid, text) to service_role;

-- Zvonek: ohlášené výpadky, které trvají nebo skončily v posledních 24 hodinách.
-- Null = není správce nebo servis nemá telefon, aplikace se pak dál neptá.
create or replace function public.sms_vypadky_oznameni(p_service_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.pokladna_spravce(p_service_id)
     or not exists (select 1 from public.sms_brany b where b.service_id = p_service_id and b.token_otisk is not null) then
    return null;
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'id', v.id, 'pobocka', p.name, 'druh', v.druh, 'ohlaseno_at', v.ohlaseno_at, 'konec_at', v.konec_at, 'propadlo', v.propadlo,
    'ceka', (select count(*) from public.sms_brana_fronta f where f.brana_id = v.brana_id and f.stav = 'ceka')) order by v.ohlaseno_at), '[]'::jsonb)
    from public.sms_brana_vypadky v join public.sms_brany b on b.id = v.brana_id left join public.branches p on p.id = b.branch_id
   where v.service_id = p_service_id and v.ohlaseno_at is not null and (v.konec_at is null or v.konec_at > now() - interval '24 hours'));
end $$;
revoke all on function public.sms_vypadky_oznameni(uuid) from public, anon;
grant execute on function public.sms_vypadky_oznameni(uuid) to authenticated, service_role;

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron není k dispozici – sms_vypadky_hlidej() naplánuj ručně.';
    return;
  end if;
  create extension if not exists pg_cron;
  perform cron.unschedule('jobi-sms-vypadky') where exists (select 1 from cron.job where jobname = 'jobi-sms-vypadky');
  perform cron.schedule('jobi-sms-vypadky', '* * * * *', 'SELECT public.sms_vypadky_hlidej()');
exception
  when insufficient_privilege or undefined_table or undefined_function or undefined_object then
    raise notice 'pg_cron se nepodařilo nastavit (%).', sqlerrm;
end $$;
