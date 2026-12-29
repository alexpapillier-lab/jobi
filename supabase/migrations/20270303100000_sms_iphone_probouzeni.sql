-- Probouzení iPhonu ze serveru (vedle neslyšitelného zvuku) a stav telefonu pro
-- ikonku v liště. Režim volí obsluha v aplikaci Jobi SMS:
--   zvuk     – aplikace běží pořád a hlásí se každých pár vteřin,
--   server   – telefon spí, Jobi ho při nové SMS probudí oznámením (APNs),
--   otevrena – posílá jen s otevřenou aplikací.
alter table public.sms_brany add column if not exists rezim text not null default 'zvuk' check (rezim in ('zvuk', 'server', 'otevrena'));
alter table public.sms_brany add column if not exists push_token text check (push_token ~ '^[0-9a-f]{64,200}$');
alter table public.sms_brany add column if not exists push_vyvoj boolean not null default false;
alter table public.sms_brany add column if not exists budik_at timestamptz;
comment on column public.sms_brany.push_vyvoj is 'Token z vývojového sestavení: platí jen na vývojovém serveru Applu.';
-- Srovnání režimů: jak dlouho zpráva čekala na telefon (created_at → vydano_at).
alter table public.sms_brana_fronta add column if not exists rezim text;

create or replace function public._sms_brana_online(b public.sms_brany)
returns boolean
language sql stable security definer set search_path = public
as $$
  select b.token_otisk is not null and case when b.rezim = 'server'
    -- Spící telefon mlčí právem. Špatně je, až když si nevyzvedne zprávu nebo
    -- se neozve ani na dvě kontrolní probuzení (po šesti hodinách).
    then b.push_token is not null and coalesce(b.naposledy_at > now() - interval '13 hours', false)
         and not exists (select 1 from public.sms_brana_fronta f where f.brana_id = b.id and f.stav = 'ceka' and f.created_at < now() - interval '3 minutes')
    else coalesce(b.naposledy_at > now() - interval '3 minutes', false) end;
$$;
revoke all on function public._sms_brana_online(public.sms_brany) from public, anon, authenticated;

-- Telefon hlásí zvolený režim a adresu pro oznámení.
create or replace function public.sms_brana_rezim(p_klic text, p_rezim text, p_push_token text default null, p_push_vyvoj boolean default false)
returns void
language plpgsql security definer set search_path = public
as $$
declare b public.sms_brany := public._sms_brana_podle_klice(p_klic);
begin
  if p_rezim is null or p_rezim not in ('zvuk', 'server', 'otevrena') then
    raise exception 'Neznámý režim.' using errcode = '22023';
  end if;
  update public.sms_brany
     set rezim = p_rezim, push_vyvoj = coalesce(p_push_vyvoj, false),
         push_token = case when lower(p_push_token) ~ '^[0-9a-f]{64,200}$' then lower(p_push_token) end
   where id = b.id;
end $$;
revoke all on function public.sms_brana_rezim(text, text, text, boolean) from public;
grant execute on function public.sms_brana_rezim(text, text, text, boolean) to anon, authenticated, service_role;

-- Požádá edge funkci sms-budik o probuzení telefonu. Výpadek nikdy nesmí
-- shodit zařazení SMS: zpráva ve frontě zůstane a budík to zkusí znovu.
create or replace function public._sms_brana_probud(p_brana uuid, p_druh text)
returns void
language plpgsql security definer set search_path = public
as $$
declare v_secret text;
begin
  if not exists (select 1 from public.sms_brany where id = p_brana and rezim = 'server' and push_token is not null)
     or not exists (select 1 from pg_extension where extname = 'pg_net') then
    return;
  end if;
  v_secret := public.automations_cron_secret();
  if coalesce(v_secret, '') = '' then return; end if;
  perform net.http_post(
    url := 'https://ijtvcgolsdsrquqbvjrz.supabase.co/functions/v1/sms-budik',
    body := jsonb_build_object('secret', v_secret, 'brana_id', p_brana, 'druh', p_druh),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 15000);
exception when others then
  raise warning 'sms-budik: %', sqlerrm;
end $$;
revoke all on function public._sms_brana_probud(uuid, text) from public, anon, authenticated;

-- Apple token odmítl (aplikace je odinstalovaná): dál se na něj neposílá.
create or replace function public.sms_brana_zahod_token(p_brana uuid, p_token text)
returns void
language sql security definer set search_path = public
as $$ update public.sms_brany set push_token = null where id = p_brana and push_token = p_token; $$;
revoke all on function public.sms_brana_zahod_token(uuid, text) from public, anon, authenticated;
grant execute on function public.sms_brana_zahod_token(uuid, text) to service_role;

-- Každou minutu z sms_brana_uklid: viditelné upozornění, když SMS čeká přes dvě
-- minuty, a kontrolní probuzení telefonu, který se šest hodin neozval.
create or replace function public._sms_brana_budik()
returns integer
language plpgsql security definer set search_path = public
as $$
declare r record; n integer := 0;
begin
  for r in
    select b.id, x.ceka from public.sms_brany b
      cross join lateral (select exists (select 1 from public.sms_brana_fronta f where f.brana_id = b.id and f.stav = 'ceka' and f.created_at < now() - interval '2 minutes') as ceka) x
     where b.rezim = 'server' and b.push_token is not null
       and ((x.ceka and (b.budik_at is null or b.budik_at < now() - interval '10 minutes'))
         or (b.naposledy_at < now() - interval '6 hours' and (b.budik_at is null or b.budik_at < now() - interval '6 hours')))
     for update of b skip locked
  loop
    update public.sms_brany set budik_at = now() where id = r.id;
    perform public._sms_brana_probud(r.id, case when r.ceka then 'upominka' else 'kontrola' end);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public._sms_brana_budik() from public, anon, authenticated;

-- Ikonka telefonu v liště: stav spárovaných iPhonů vidí každý člen servisu.
-- Bez párovacích údajů a bez názvu zařízení; párování dál spravuje jen správce.
create or replace function public.sms_telefony_stav(p_service_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not exists (select 1 from public.service_memberships m where m.service_id = p_service_id and m.user_id = auth.uid()) then
    raise exception 'K tomuto servisu nemáte přístup.' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'branch_id', b.branch_id, 'pobocka', p.name, 'naposledy_at', b.naposledy_at, 'pripraveno', b.pripraveno,
    'online', public._sms_brana_online(b),
    'ceka', (select count(*) from public.sms_brana_fronta f where f.brana_id = b.id and f.stav = 'ceka')) order by b.created_at), '[]'::jsonb)
    from public.sms_brany b left join public.branches p on p.id = b.branch_id
   where b.service_id = p_service_id and b.token_otisk is not null);
end $$;
revoke all on function public.sms_telefony_stav(uuid) from public, anon;
grant execute on function public.sms_telefony_stav(uuid) to authenticated, service_role;

-- Beze změny kromě označených řádků (rezim, probuzení, budík).
create or replace function public.sms_brana_zarad(p_service_id uuid, p_cislo text, p_telefon text, p_text text, p_rezervace uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_sid text;
  v_brana uuid;
begin
  select sid into v_sid from public.sms_brana_fronta where rezervace_id = p_rezervace;
  if v_sid is not null then return jsonb_build_object('stav', 'ok', 'sid', v_sid); end if;
  select id into v_brana from public.sms_brany where service_id = p_service_id and cislo = p_cislo and token_otisk is not null;
  if v_brana is null then
    return jsonb_build_object('stav', 'nesparovano');
  end if;
  insert into public.sms_brana_fronta (service_id, brana_id, rezervace_id, sid, telefon, text, rezim)
  values (p_service_id, v_brana, p_rezervace, 'iph_' || replace(gen_random_uuid()::text, '-', ''), p_telefon, p_text, (select rezim from public.sms_brany where id = v_brana))
  returning sid into v_sid;
  perform public._sms_brana_probud(v_brana, 'sms');
  return jsonb_build_object('stav', 'ok', 'sid', v_sid);
end $$;

create or replace function public.sms_brana_uklid()
returns integer
language plpgsql security definer set search_path = public
as $$
declare r record; n integer := 0;
begin
  for r in select id, stav from public.sms_brana_fronta
            where (stav = 'ceka' and created_at < now() - interval '2 hours')
               or (stav = 'vydano' and vydano_at < now() - interval '15 minutes')
            for update skip locked loop
    perform public._sms_brana_uzavri(r.id, case r.stav when 'ceka' then 'propadlo' else 'nejiste' end,
                                     case r.stav when 'ceka' then 'iphone_offline' else 'iphone_nejiste' end);
    n := n + 1;
  end loop;
  delete from public.sms_brana_fronta where hotovo_at < now() - interval '30 days';
  perform public._sms_brana_budik();
  return n;
end $$;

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
    'ceka', (select count(*) from public.sms_brana_fronta f where f.brana_id = b.id and f.stav = 'ceka')) order by b.created_at), '[]'::jsonb)
    from public.sms_brany b where b.service_id = p_service_id);
end $$;
