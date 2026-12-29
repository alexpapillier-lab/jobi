-- Kondice iPhonu pro SMS: baterie, nabíječka, režim nízké spotřeby, oznámení,
-- zvolený režim, verze aplikace a důvod, proč telefon nemůže posílat.
-- Telefon ji hlásí zvlášť (sms_brana_zdravi), jen při změně a nejvýš jednou za
-- dvě minuty; vyzvedávání SMS (sms_brana_vyzvedni) se nemění. Sílu signálu iOS
-- aplikacím neposkytuje, proto tu není.
set local lock_timeout = '3s';

alter table public.sms_brany add column if not exists zdravi jsonb;
alter table public.sms_brany add column if not exists zdravi_at timestamptz;
comment on column public.sms_brany.zdravi is 'Poslední hlášená kondice telefonu; tvar určuje jen sms_brana_zdravi.';

create or replace function public.sms_brana_zdravi(
  p_klic text, p_rezim text, p_baterie integer default null, p_nabijeni boolean default null,
  p_usporny boolean default null, p_oznameni boolean default null, p_zvuk_chyba boolean default null,
  p_duvod text default null, p_verze text default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare b public.sms_brany := public._sms_brana_podle_klice(p_klic);
begin
  if p_rezim is null or p_rezim not in ('zvuk', 'server', 'otevrena') then
    raise exception 'Neznámý režim.' using errcode = '22023';
  end if;
  if p_baterie not between 0 and 100 then
    raise exception 'Baterie musí být 0 až 100 %%.' using errcode = '22023';
  end if;
  -- vychozi = není výchozí aplikace pro zprávy, sim = žádná aktivní SIM,
  -- vyber_sim = víc SIM a žádná vybraná, sluzba = iOS hlásí, že SMS teď nejdou.
  if p_duvod not in ('vychozi', 'sim', 'vyber_sim', 'sluzba') then
    raise exception 'Neznámý důvod.' using errcode = '22023';
  end if;
  update public.sms_brany
     set zdravi_at = now(),
         zdravi = jsonb_build_object('rezim', p_rezim, 'baterie', p_baterie, 'nabijeni', p_nabijeni, 'usporny', p_usporny,
           'oznameni', p_oznameni, 'zvuk_chyba', p_zvuk_chyba, 'duvod', p_duvod,
           'verze', case when p_verze ~ '^[0-9A-Za-z.() -]{1,20}$' then p_verze end)
   where id = b.id;
end $$;
revoke all on function public.sms_brana_zdravi(text, text, integer, boolean, boolean, boolean, boolean, text, text) from public;
grant execute on function public.sms_brana_zdravi(text, text, integer, boolean, boolean, boolean, boolean, text, text) to anon, authenticated, service_role;

-- Beze změny z 20270303100000, přibyl jen klíč 'zdravi'. Údaje z doby před
-- posledním spárováním patří předchozímu telefonu, proto se neukazují.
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
    'zdravi', case when b.zdravi_at >= b.sparovano_at then b.zdravi end,
    'ceka', (select count(*) from public.sms_brana_fronta f where f.brana_id = b.id and f.stav = 'ceka')) order by b.created_at), '[]'::jsonb)
    from public.sms_brany b left join public.branches p on p.id = b.branch_id
   where b.service_id = p_service_id and b.token_otisk is not null);
end $$;
revoke all on function public.sms_telefony_stav(uuid) from public, anon;
grant execute on function public.sms_telefony_stav(uuid) to authenticated, service_role;
