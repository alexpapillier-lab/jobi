-- SMS přes iPhone: každá pobočka může mít vlastní telefon a vlastní číslo.
--
-- Dosud platilo „jeden servis = jeden telefon“. Teď je telefon spárovaný buď
-- s celým servisem (branch_id null, chování beze změny), nebo s pobočkou:
--   * SMS k zakázce odchází z telefonu pobočky, které zakázka patří. Pobočka bez
--     vlastního telefonu posílá z hlavního čísla servisu (service_phone_numbers);
--   * odpověď v chatu jde z čísla, na které zákazník naposledy psal (14 dní);
--   * příchozí SMS se připojí k zakázce té pobočky, na jejíž číslo přišla.
-- Hlavní číslo zůstává jediný řádek service_phone_numbers: podle něj web pozná,
-- že servis SMS má. Číslo vybírá jediné místo: sms_cislo_pro_odeslani.
-- Staré volání (bez pobočky) funguje dál – parametry mají výchozí hodnotu.

set local lock_timeout = '3s';

-- ── Tabulky ────────────────────────────────────────────────────────────────
alter table public.sms_brany add column if not exists id uuid not null default gen_random_uuid();
alter table public.sms_brany add column if not exists branch_id uuid references public.branches(id) on delete cascade;
alter table public.sms_brany drop constraint if exists sms_brany_pkey;
alter table public.sms_brany add constraint sms_brany_pkey primary key (id);
create unique index if not exists sms_brany_servis_pobocka_uq on public.sms_brany (service_id, branch_id) nulls not distinct;
create index if not exists sms_brany_pobocka_idx on public.sms_brany (branch_id) where branch_id is not null;
comment on column public.sms_brany.branch_id is 'Pobočka, za kterou telefon posílá; null = celý servis.';

alter table public.sms_brana_fronta add column if not exists brana_id uuid references public.sms_brany(id) on delete set null;
update public.sms_brana_fronta f set brana_id = b.id from public.sms_brany b where b.service_id = f.service_id and f.brana_id is null;
drop index if exists public.sms_brana_fronta_ceka_idx;
create index if not exists sms_brana_fronta_brana_idx on public.sms_brana_fronta (brana_id, created_at) where stav in ('ceka', 'vydano');
create index if not exists sms_brana_fronta_brana_vse_idx on public.sms_brana_fronta (brana_id);

alter table public.sms_conversations add column if not exists nase_cislo text;
alter table public.sms_conversations add column if not exists nase_cislo_at timestamptz;
comment on column public.sms_conversations.nase_cislo is 'Číslo servisu, na které zákazník naposledy psal – z něj se mu v chatu odpovídá.';

-- ── Které číslo zprávu pošle ───────────────────────────────────────────────
create or replace function public.sms_cislo_pro_odeslani(
  p_service uuid, p_telefon text default null, p_ticket uuid default null, p_odpoved boolean default false)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  n public.service_phone_numbers;
  k public.sms_conversations;
  v_cislo text;
begin
  select * into n from public.service_phone_numbers where service_id = p_service and active;
  if n.id is null then return null; end if;
  if p_telefon is not null then
    select * into k from public.sms_conversations where service_id = p_service and customer_phone = p_telefon;
  end if;
  -- 1. Odpověď z čísla, na které zákazník psal (pokud ho servis pořád má).
  if p_odpoved and k.nase_cislo is not null and k.nase_cislo_at > now() - interval '14 days' then
    if k.nase_cislo = n.twilio_number then
      return jsonb_build_object('cislo', n.twilio_number, 'druh', n.druh);
    end if;
    select b.cislo into v_cislo from public.sms_brany b
     where b.service_id = p_service and b.cislo = k.nase_cislo and b.token_otisk is not null;
  end if;
  -- 2. Telefon pobočky, které zakázka patří.
  if v_cislo is null then
    select b.cislo into v_cislo
      from public.tickets t join public.sms_brany b on b.service_id = t.service_id and b.branch_id = t.branch_id
     where t.id = coalesce(p_ticket, k.ticket_id) and t.service_id = p_service and b.token_otisk is not null;
  end if;
  -- 3. Hlavní číslo servisu.
  if v_cislo is null then
    return jsonb_build_object('cislo', n.twilio_number, 'druh', n.druh);
  end if;
  return jsonb_build_object('cislo', v_cislo, 'druh', 'iphone');
end $$;
revoke all on function public.sms_cislo_pro_odeslani(uuid, text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.sms_cislo_pro_odeslani(uuid, text, uuid, boolean) to service_role;

-- Totéž pro náhled v aplikaci: z vlastního čísla odchází text s diakritikou.
-- `iphone` = servis má aspoň jeden spárovaný telefon (náhled šablon).
create or replace function public.sms_cislo_nahled(p_service_id uuid, p_telefon text default null, p_ticket_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not exists (select 1 from public.service_memberships m where m.service_id = p_service_id and m.user_id = auth.uid()) then
    raise exception 'K tomuto servisu nemáte přístup.' using errcode = '42501';
  end if;
  return coalesce(public.sms_cislo_pro_odeslani(p_service_id, p_telefon, p_ticket_id, true), '{}'::jsonb)
    || jsonb_build_object('iphone', exists (select 1 from public.sms_brany b where b.service_id = p_service_id and b.token_otisk is not null));
end $$;
revoke all on function public.sms_cislo_nahled(uuid, text, uuid) from public, anon;
grant execute on function public.sms_cislo_nahled(uuid, text, uuid) to authenticated, service_role;

-- ── Nastavení ve webu ──────────────────────────────────────────────────────
create or replace function public._sms_brana_podle_klice(p_klic text)
returns public.sms_brany
language plpgsql stable security definer set search_path = public
as $$
declare b public.sms_brany;
begin
  if length(coalesce(p_klic, '')) >= 40 then
    select * into b from public.sms_brany where token_otisk = public._sms_brana_otisk(p_klic);
  end if;
  if b.id is null then
    raise exception 'Telefon není spárovaný.' using errcode = '28000';
  end if;
  return b;
end $$;

-- Starší web: jen telefon celého servisu.
create or replace function public.sms_brana_stav(p_service_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare b public.sms_brany;
begin
  if not public.pokladna_spravce(p_service_id) then
    raise exception 'Nastavení SMS vidí majitel nebo správce servisu.' using errcode = '42501';
  end if;
  select * into b from public.sms_brany where service_id = p_service_id and branch_id is null;
  if b.id is null then return null; end if;
  return jsonb_build_object(
    'cislo', b.cislo, 'sparovano', b.token_otisk is not null, 'zarizeni', b.zarizeni,
    'naposledy_at', b.naposledy_at, 'pripraveno', b.pripraveno,
    'online', b.token_otisk is not null and coalesce(b.naposledy_at > now() - interval '3 minutes', false),
    'ceka', (select count(*) from public.sms_brana_fronta f where f.brana_id = b.id and f.stav = 'ceka'));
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
    'online', b.token_otisk is not null and coalesce(b.naposledy_at > now() - interval '3 minutes', false),
    'ceka', (select count(*) from public.sms_brana_fronta f where f.brana_id = b.id and f.stav = 'ceka')) order by b.created_at), '[]'::jsonb)
    from public.sms_brany b where b.service_id = p_service_id);
end $$;

drop function if exists public.sms_brana_zaloz(uuid, text);
create or replace function public.sms_brana_zaloz(p_service_id uuid, p_cislo text, p_branch_id uuid default null)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_cislo text := regexp_replace(coalesce(p_cislo, ''), '[^0-9+]', '', 'g');
  v_abeceda constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_nahoda bytea := uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid());
  v_kod text := '';
  i integer;
begin
  if not public.pokladna_spravce(p_service_id) then
    raise exception 'Telefon páruje majitel nebo správce servisu.' using errcode = '42501';
  end if;
  if not public.servis_smi_pracovat(p_service_id) then
    raise exception 'Servis je vypnutý nebo mu skončil přístup.' using errcode = '42501';
  end if;
  if not public.has_entitlement(p_service_id, 'sms') then
    raise exception 'Modul SMS není pro tento servis aktivní.' using errcode = '42501';
  end if;
  if v_cislo ~ '^[0-9]{9}$' then v_cislo := '+420' || v_cislo; end if;
  if v_cislo ~ '^00' then v_cislo := '+' || substr(v_cislo, 3); end if;
  if v_cislo !~ '^\+42[01][0-9]{9}$' then
    raise exception 'Zadejte české nebo slovenské číslo SIM karty v telefonu.' using errcode = '22023';
  end if;
  if p_branch_id is not null and not exists (select 1 from public.branches x where x.id = p_branch_id and x.service_id = p_service_id) then
    raise exception 'Pobočka neexistuje.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('sms_pool'));
  if exists (select 1 from public.sms_cisla c where c.twilio_number = v_cislo and c.brana_service_id is distinct from p_service_id)
     or exists (select 1 from public.sms_brany b where b.cislo = v_cislo and b.service_id <> p_service_id) then
    raise exception 'Tohle číslo už v Jobi používá někdo jiný.' using errcode = '22023';
  end if;
  if exists (select 1 from public.sms_brany b where b.service_id = p_service_id and b.cislo = v_cislo and b.branch_id is distinct from p_branch_id) then
    raise exception 'Tohle číslo už má telefon jiné pobočky.' using errcode = '22023';
  end if;
  if exists (select 1 from public.sms_brany b where b.service_id = p_service_id and b.branch_id is not distinct from p_branch_id and b.token_otisk is not null and b.cislo <> v_cislo) then
    raise exception 'Nejdřív odpojte současný telefon.' using errcode = '22023';
  end if;
  -- Bajty 6 a 8 uuid nejsou náhodné (verze a varianta), ostatní ano.
  foreach i in array array[0, 1, 2, 3, 4, 16, 17, 18, 19, 20] loop
    v_kod := v_kod || substr(v_abeceda, get_byte(v_nahoda, i) % 32 + 1, 1);
  end loop;
  insert into public.sms_brany (service_id, branch_id, cislo, kod_otisk, kod_plati_do, vytvoril)
  values (p_service_id, p_branch_id, v_cislo, public._sms_brana_otisk(v_kod), now() + interval '15 minutes', auth.uid())
  on conflict (service_id, branch_id) do update
    set cislo = excluded.cislo, kod_otisk = excluded.kod_otisk, kod_plati_do = excluded.kod_plati_do, vytvoril = excluded.vytvoril;
  return substr(v_kod, 1, 5) || '-' || substr(v_kod, 6);
end $$;

-- Společné odpojení jednoho telefonu: z webu, z telefonu i při smazání čísla.
drop function if exists public.sms_brana_odpoj(uuid);
create or replace function public._sms_brana_odpoj_telefon(p_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  b public.sms_brany;
  r record;
  v_nahrada text;
begin
  -- Fronta se uzavírá před smazáním telefonu, potom už by nebylo poznat, čí je.
  for r in select id, stav from public.sms_brana_fronta where brana_id = p_id and stav in ('ceka', 'vydano') loop
    perform public._sms_brana_uzavri(r.id, case r.stav when 'ceka' then 'propadlo' else 'nejiste' end,
                                     case r.stav when 'ceka' then 'iphone_odpojen' else 'iphone_nejiste' end);
  end loop;
  delete from public.sms_brany where id = p_id returning * into b;
  if b.id is null then return; end if;
  -- Hlavní číslo servisu se mění, jen když ho držel tenhle telefon.
  if not exists (select 1 from public.service_phone_numbers where service_id = b.service_id and druh = 'iphone' and twilio_number = b.cislo) then
    return;
  end if;
  if b.puvodni_cislo is not null
     and exists (select 1 from public.sms_cisla c where c.twilio_number = b.puvodni_cislo and c.aktivni) then
    begin
      update public.service_phone_numbers set twilio_number = b.puvodni_cislo, druh = 'twilio'
       where service_id = b.service_id and druh = 'iphone';
      return;
    exception when sqlstate 'P0001' then null; -- plně obsazené: servis si SMS aktivuje znovu
    end;
  end if;
  select o.cislo into v_nahrada from public.sms_brany o
   where o.service_id = b.service_id and o.token_otisk is not null order by o.sparovano_at limit 1;
  if v_nahrada is not null then
    update public.service_phone_numbers set twilio_number = v_nahrada, country_code = case when v_nahrada like '+421%' then 'SK' else 'CZ' end
     where service_id = b.service_id;
  else
    delete from public.service_phone_numbers where service_id = b.service_id and druh = 'iphone';
  end if;
end $$;
revoke all on function public._sms_brana_odpoj_telefon(uuid) from public, anon, authenticated;

create or replace function public.sms_brana_odpoj(p_service_id uuid, p_branch_id uuid default null)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.pokladna_spravce(p_service_id) then
    raise exception 'Telefon odpojuje majitel nebo správce servisu.' using errcode = '42501';
  end if;
  perform public._sms_brana_odpoj_telefon(b.id) from public.sms_brany b
   where b.service_id = p_service_id and b.branch_id is not distinct from p_branch_id;
end $$;

-- „Odpojit SMS“ maže řádek hlavního čísla: žádný telefon servisu pak nesmí zůstat spárovaný.
create or replace function public._sms_brana_po_smazani_cisla()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare v_id uuid;
begin
  for v_id in select id from public.sms_brany where service_id = old.service_id loop
    perform public._sms_brana_odpoj_telefon(v_id);
  end loop;
  return null;
end $$;

-- Smazaná pobočka: její telefon se odpojí stejně jako ručně (fronta, hlavní číslo).
create or replace function public._sms_brana_pred_smazanim_pobocky()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare v_id uuid;
begin
  for v_id in select id from public.sms_brany where branch_id = old.id loop
    perform public._sms_brana_odpoj_telefon(v_id);
  end loop;
  return old;
end $$;
revoke all on function public._sms_brana_pred_smazanim_pobocky() from public, anon, authenticated;
drop trigger if exists trg_sms_brana_pred_smazanim_pobocky on public.branches;
create trigger trg_sms_brana_pred_smazanim_pobocky before delete on public.branches
  for each row execute function public._sms_brana_pred_smazanim_pobocky();

-- ── Telefon ────────────────────────────────────────────────────────────────
create or replace function public.sms_brana_sparuj(p_kod text, p_zarizeni text default null, p_verze text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  b public.sms_brany;
  v_klic text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_kod text := upper(regexp_replace(coalesce(p_kod, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  select * into b from public.sms_brany
   where kod_otisk = public._sms_brana_otisk(v_kod) and kod_plati_do > now() for update;
  if b.id is null or length(v_kod) <> 10 then
    raise exception 'Kód neplatí nebo už vypršel. Vytvořte v Jobi nový.' using errcode = '28000';
  end if;
  -- Bez přihlášeného uživatele rozhoduje jen stav servisu (jako v edge funkcích).
  if coalesce(public.servis_zamceni_duvod(b.service_id), '') <> '' or not public.has_entitlement(b.service_id, 'sms') then
    raise exception 'Servis teď nemá aktivní SMS.' using errcode = '42501';
  end if;
  insert into public.sms_cisla (twilio_number, zeme, prijima_nove, poznamka, brana_service_id)
  values (b.cislo, case when b.cislo like '+421%' then 'SK' else 'CZ' end, false, 'Vlastní číslo servisu (iPhone)', b.service_id)
  on conflict (twilio_number) do nothing;
  if not exists (select 1 from public.sms_cisla where twilio_number = b.cislo and brana_service_id = b.service_id) then
    raise exception 'Tohle číslo už v Jobi používá někdo jiný.' using errcode = '22023';
  end if;
  update public.sms_brany
     set token_otisk = public._sms_brana_otisk(v_klic), kod_otisk = null, kod_plati_do = null,
         zarizeni = left(p_zarizeni, 80), verze = left(p_verze, 20), sparovano_at = now(), naposledy_at = now(), pripraveno = false,
         puvodni_cislo = case when b.branch_id is null then coalesce((select n.twilio_number from public.service_phone_numbers n
                                    where n.service_id = b.service_id and n.active and n.druh = 'twilio'), puvodni_cislo) end
   where id = b.id;
  -- Telefon celého servisu převezme hlavní číslo. Telefon pobočky jen tehdy, když
  -- servis žádné nemá – jinak ostatní pobočky posílají dál z hlavního čísla.
  if b.branch_id is null or not exists (select 1 from public.service_phone_numbers n where n.service_id = b.service_id and n.active) then
    insert into public.service_phone_numbers (service_id, twilio_number, country_code, active, is_pool_primary, druh)
    values (b.service_id, b.cislo, case when b.cislo like '+421%' then 'SK' else 'CZ' end, true, false, 'iphone')
    on conflict (service_id) do update
      set twilio_number = excluded.twilio_number, country_code = excluded.country_code, active = true, is_pool_primary = false, druh = 'iphone';
  end if;
  return jsonb_build_object('klic', v_klic, 'cislo', b.cislo,
    'servis', (select s.name || coalesce(' – ' || (select x.name from public.branches x where x.id = b.branch_id), '') from public.services s where s.id = b.service_id));
end $$;

create or replace function public.sms_brana_vyzvedni(p_klic text, p_pripraveno boolean, p_verze text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  b public.sms_brany := public._sms_brana_podle_klice(p_klic);
  v_zpravy jsonb := '[]'::jsonb;
begin
  update public.sms_brany
     set naposledy_at = now(), pripraveno = coalesce(p_pripraveno, false), verze = coalesce(left(p_verze, 20), verze)
   where id = b.id
     and (naposledy_at is null or naposledy_at < now() - interval '30 seconds' or pripraveno is distinct from coalesce(p_pripraveno, false));
  if p_pripraveno and coalesce(public.servis_zamceni_duvod(b.service_id), '') = '' then
    with vyber as (
      select id from public.sms_brana_fronta
       where brana_id = b.id and stav = 'ceka' and created_at > now() - interval '2 hours'
       order by created_at limit 3 for update skip locked
    ), vydane as (
      update public.sms_brana_fronta f set stav = 'vydano', vydano_at = now()
        from vyber where f.id = vyber.id returning f.id, f.telefon, f.text, f.created_at
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'telefon', telefon, 'text', text) order by created_at), '[]'::jsonb)
      into v_zpravy from vydane;
  end if;
  return jsonb_build_object('zpravy', v_zpravy);
end $$;

create or replace function public.sms_brana_vysledek(p_klic text, p_id uuid, p_odeslano boolean)
returns void
language plpgsql security definer set search_path = public
as $$
declare b public.sms_brany := public._sms_brana_podle_klice(p_klic);
begin
  if exists (select 1 from public.sms_brana_fronta where id = p_id and brana_id = b.id and stav = 'vydano') then
    perform public._sms_brana_uzavri(p_id, case when p_odeslano then 'odeslano' else 'chyba' end,
                                     case when p_odeslano then null else 'iphone_odmitnuto' end);
  end if;
end $$;

create or replace function public.sms_brana_prijmi(p_klic text, p_id uuid, p_od text, p_text text, p_kdy timestamptz default now())
returns text
language plpgsql security definer set search_path = public
as $$
declare
  b public.sms_brany := public._sms_brana_podle_klice(p_klic);
  v_sid text := 'ipr_' || replace(p_id::text, '-', '');
  v jsonb;
begin
  if p_id is null or coalesce(p_od, '') !~ '^\+[1-9][0-9]{8,14}$' or p_od = b.cislo then
    return 'neprenasi_se';
  end if;
  v := public.sms_prijmi(v_sid, b.cislo, p_od, left(coalesce(p_text, ''), 4000));
  -- Telefon mohl být bez internetu: v chatu má být skutečný čas zprávy.
  if v ->> 'vysledek' = 'doruceno' and p_kdy between now() - interval '7 days' and now() - interval '1 minute' then
    update public.sms_messages set sent_at = p_kdy where twilio_sid = v_sid;
  end if;
  -- Číslo pobočky: konverzace patří k její zakázce, jinak by ji obsluha omezená
  -- na pobočku neviděla (zákazník může mít zakázku i jinde).
  if v ->> 'vysledek' = 'doruceno' and b.branch_id is not null then
    update public.sms_conversations c set ticket_id = t.id
      from (select x.id from public.tickets x
             where x.service_id = b.service_id and x.branch_id = b.branch_id and x.customer_phone = p_od and x.deleted_at is null
             order by x.updated_at desc nulls last limit 1) t
     where c.id = (v ->> 'conversation_id')::uuid
       and not exists (select 1 from public.tickets y where y.id = c.ticket_id and y.branch_id = b.branch_id);
  end if;
  return v ->> 'vysledek';
end $$;

create or replace function public.sms_brana_konec(p_klic text)
returns void
language plpgsql security definer set search_path = public
as $$
declare b public.sms_brany := public._sms_brana_podle_klice(p_klic);
begin
  perform public._sms_brana_odpoj_telefon(b.id);
end $$;

drop function if exists public._sms_brana_odpoj(uuid);

-- ── Odeslání (edge funkce, service_role) ───────────────────────────────────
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
  insert into public.sms_brana_fronta (service_id, brana_id, rezervace_id, sid, telefon, text)
  values (p_service_id, v_brana, p_rezervace, 'iph_' || replace(gen_random_uuid()::text, '-', ''), p_telefon, p_text)
  returning sid into v_sid;
  return jsonb_build_object('stav', 'ok', 'sid', v_sid);
end $$;

-- Proti 20270226100000: volající může říct, jestli zpráva jde z vlastního čísla
-- (servis může mít zároveň číslo Jobi i telefon pobočky). Bez toho jako dřív.
drop function if exists public.sms_rezervuj(uuid, integer, text, integer, text);
create or replace function public.sms_rezervuj(
  p_service_id uuid,
  p_segmenty integer,
  p_klic text,
  p_zaklad integer default 0,
  p_zdroj text default 'chat',
  p_vlastni boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mesic text := to_char(now() at time zone 'UTC', 'YYYY-MM');
  v_r public.sms_rezervace%rowtype;
  v_narok public.service_entitlements%rowtype;
  v_limit integer;
  v_spotreba integer;
  v_pojistka jsonb;
  v_vlastni boolean := coalesce(p_vlastni, exists (select 1 from public.service_phone_numbers n where n.service_id = p_service_id and n.active and n.druh = 'iphone'));
begin
  if p_segmenty is null or p_segmenty < 1 then
    raise exception 'Počet segmentů musí být aspoň 1.';
  end if;
  -- Jeden zámek na servis: rezervace téhož servisu jdou za sebou.
  perform pg_advisory_xact_lock(hashtext('sms_kvota:' || p_service_id::text));

  -- Prošlé rozpracované rezervace: odešla zpráva (je v chatu), nebo nevíme.
  update public.sms_rezervace r
     set stav = case when exists (select 1 from public.sms_messages m where m.sms_rezervace_id = r.id)
                     then 'odeslano' else 'nejiste' end,
         chyba = coalesce(r.chyba, 'Odesílání nedokončeno včas – stav u Twilia neznámý.'),
         updated_at = now()
   where r.service_id = p_service_id and r.stav = 'rezervovano' and r.plati_do < now();

  select * into v_r from public.sms_rezervace
   where service_id = p_service_id and klic = p_klic
   for update;
  if v_r.id is not null then
    if v_r.stav = 'odeslano' then
      return jsonb_build_object('vysledek', 'uz_odeslano', 'id', v_r.id, 'twilio_sid', v_r.twilio_sid);
    elsif v_r.stav = 'rezervovano' then
      return jsonb_build_object('vysledek', 'probiha', 'id', v_r.id);
    elsif v_r.stav = 'nejiste' then
      return jsonb_build_object('vysledek', 'nejiste', 'id', v_r.id);
    end if;
    -- uvolneno: Twilio zprávu odmítl, opakování se stejným klíčem smí znovu.
  end if;

  -- Pojistka platformy (vypínač, denní a minutové stropy). Zámek kanálu až
  -- po zámku servisu – pořadí je všude stejné, takže nehrozí deadlock.
  perform pg_advisory_xact_lock(hashtext('pojistka:sms'));
  v_pojistka := public._pojistka_kontrola('sms', p_service_id, p_segmenty);
  if v_pojistka is not null then
    return jsonb_build_object('vysledek', 'pojistka') || v_pojistka;
  end if;

  select * into v_narok from public.service_entitlements e
   where e.service_id = p_service_id and e.module = 'sms' and e.active
     and (e.valid_until is null or e.valid_until > now());
  if v_narok.id is null then
    return jsonb_build_object('vysledek', 'bez_naroku');
  end if;
  v_limit := v_narok.quota;  -- null = bez omezení (jen ruční výjimka)

  v_spotreba := greatest(coalesce(p_zaklad, 0), 0) + public._sms_spotreba_rezervaci(p_service_id, v_mesic);
  if not v_vlastni and v_limit is not null and v_spotreba + p_segmenty > v_limit then
    return jsonb_build_object('vysledek', 'vycerpano', 'spotrebovano', v_spotreba, 'limit', v_limit);
  end if;

  if v_r.id is not null then
    update public.sms_rezervace
       set stav = 'rezervovano', segmenty = p_segmenty, mesic = v_mesic, chyba = null, twilio_sid = null,
           plati_do = now() + interval '10 minutes', updated_at = now(), created_at = now(),
           vlastni_cislo = v_vlastni
     where id = v_r.id;
  else
    insert into public.sms_rezervace (service_id, mesic, segmenty, klic, zdroj, vlastni_cislo)
    values (p_service_id, v_mesic, p_segmenty, p_klic, coalesce(p_zdroj, 'chat'), v_vlastni)
    returning * into v_r;
  end if;
  return jsonb_build_object('vysledek', 'rezervovano', 'id', v_r.id,
    'spotrebovano', v_spotreba + case when v_vlastni then 0 else p_segmenty end, 'limit', v_limit);
end;
$$;

-- ── Příjem ─────────────────────────────────────────────────────────────────
-- Proti 20261211100000: vlastní číslo servisu má jednoznačného adresáta, i když
-- není hlavní (telefon pobočky), a konverzace si pamatuje číslo pro odpověď.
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
      select brana_service_id into v_service from public.sms_cisla where twilio_number = v_cislo;
      select array_agg(distinct service_id) into v_servisy
        from public.service_phone_numbers where twilio_number = v_cislo;
      if v_service is not null then
        null;
      elsif cardinality(v_servisy) = 1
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
  update public.sms_conversations set nase_cislo = v_cislo, nase_cislo_at = now() where id = v_konv;
  update public.sms_webhooky set vysledek = 'doruceno' where message_sid = p_sid;
  return jsonb_build_object('vysledek', 'doruceno', 'service_id', v_service, 'conversation_id', v_konv, 'klicove_slovo', v_slovo);
end;
$$;

-- ── Práva ──────────────────────────────────────────────────────────────────
revoke all on function public.sms_brany_prehled(uuid), public.sms_brana_zaloz(uuid, text, uuid), public.sms_brana_odpoj(uuid, uuid) from public, anon;
grant execute on function public.sms_brany_prehled(uuid), public.sms_brana_zaloz(uuid, text, uuid), public.sms_brana_odpoj(uuid, uuid) to authenticated, service_role;
revoke all on function public.sms_rezervuj(uuid, integer, text, integer, text, boolean) from public, anon, authenticated;
grant execute on function public.sms_rezervuj(uuid, integer, text, integer, text, boolean) to service_role;
