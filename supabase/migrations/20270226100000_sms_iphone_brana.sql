-- SMS přes vlastní iPhone servisu („brána“).
--
-- Servis si do vyhrazeného iPhonu se SIM kartou nainstaluje aplikaci Jobi SMS
-- a spáruje ji kódem z Nastavení → SMS. Od té chvíle:
--   * odchozí SMS (chat, automatizace, připomínky rezervací) nejdou přes Twilio,
--     ale do fronty sms_brana_fronta, kterou si telefon vyzvedává;
--   * příchozí SMS telefon předá funkci sms_brana_prijmi → sms_prijmi, takže
--     skončí ve stejných SMS chatech jako dosud.
-- Souhlasy, STOP, vazby čísel, pojistky i podpis platí beze změny. Do balíčku
-- SMS se zprávy z vlastního čísla nepočítají (platí je tarif SIM karty).
--
-- Telefon není přihlášený uživatel: prokazuje se náhodným klíčem (v databázi je
-- jen otisk). Klíč umí jen frontu a příjem svého servisu, nic jiného.
--
-- Zpráva se NIKDY neposílá dvakrát: telefon ji dostane jednou. Když po vyzvednutí
-- nepřijde výsledek, označí se jako nejistá a znovu se nevydá. Zpráva, kterou si
-- telefon nevyzvedne do dvou hodin, se zruší (nemá chodit v noci opožděná).

set local lock_timeout = '3s';

-- ── Tabulky ────────────────────────────────────────────────────────────────
alter table public.service_phone_numbers
  add column if not exists druh text not null default 'twilio' check (druh in ('twilio', 'iphone'));
comment on column public.service_phone_numbers.druh is 'twilio = číslo Jobi u Twilia; iphone = vlastní číslo servisu, SMS posílá spárovaný iPhone (sms_brany).';

alter table public.sms_cisla add column if not exists brana_service_id uuid;
comment on column public.sms_cisla.brana_service_id is 'Vlastní číslo servisu (iPhone brána). Nikdy se nepřidělí jinému servisu.';

alter table public.sms_rezervace add column if not exists vlastni_cislo boolean not null default false;
comment on column public.sms_rezervace.vlastni_cislo is 'Odesláno z vlastního čísla servisu (iPhone brána) – nepočítá se do balíčku SMS.';

create table if not exists public.sms_brany (
  service_id uuid primary key references public.services(id) on delete cascade,
  cislo text not null check (cislo ~ '^\+[1-9][0-9]{6,14}$'),
  kod_otisk text unique,
  kod_plati_do timestamptz,
  token_otisk text unique,
  zarizeni text,
  verze text,
  sparovano_at timestamptz,
  naposledy_at timestamptz,
  pripraveno boolean not null default false,
  puvodni_cislo text,
  vytvoril uuid,
  created_at timestamptz not null default now()
);
comment on table public.sms_brany is 'iPhone, přes který servis posílá a přijímá SMS z vlastního čísla. Klíč telefonu jen jako otisk.';

create table if not exists public.sms_brana_fronta (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete cascade,
  rezervace_id uuid not null unique,
  sid text not null unique,
  telefon text not null,
  -- Po vyřízení se maže, zpráva zůstává jen v chatu.
  text text,
  stav text not null default 'ceka' check (stav in ('ceka', 'vydano', 'odeslano', 'chyba', 'nejiste', 'propadlo')),
  created_at timestamptz not null default now(),
  vydano_at timestamptz,
  hotovo_at timestamptz
);
create index if not exists sms_brana_fronta_ceka_idx on public.sms_brana_fronta (service_id, created_at) where stav in ('ceka', 'vydano');

alter table public.sms_brany enable row level security;
alter table public.sms_brana_fronta enable row level security;
revoke all on public.sms_brany, public.sms_brana_fronta from public, anon, authenticated;
grant all on public.sms_brany, public.sms_brana_fronta to service_role;

-- ── Pomocné ────────────────────────────────────────────────────────────────
create or replace function public._sms_brana_otisk(p text)
returns text language sql immutable set search_path = public
as $$ select encode(sha256(convert_to(coalesce(p, ''), 'UTF8')), 'hex') $$;
revoke all on function public._sms_brana_otisk(text) from public, anon, authenticated;

-- Telefon podle klíče. Neznámý klíč = chyba, kterou aplikace pozná a odpojí se.
create or replace function public._sms_brana_podle_klice(p_klic text)
returns public.sms_brany
language plpgsql stable security definer set search_path = public
as $$
declare b public.sms_brany;
begin
  if length(coalesce(p_klic, '')) >= 40 then
    select * into b from public.sms_brany where token_otisk = public._sms_brana_otisk(p_klic);
  end if;
  if b.service_id is null then
    raise exception 'Telefon není spárovaný.' using errcode = '28000';
  end if;
  return b;
end $$;
revoke all on function public._sms_brana_podle_klice(text) from public, anon, authenticated;

-- Uzavře zprávu a propíše stav do chatu.
create or replace function public._sms_brana_uzavri(p_id uuid, p_stav text, p_kod text)
returns void
language plpgsql security definer set search_path = public
as $$
declare v_sid text;
begin
  update public.sms_brana_fronta set stav = p_stav, text = null, hotovo_at = now()
   where id = p_id and stav in ('ceka', 'vydano') returning sid into v_sid;
  if v_sid is not null then
    perform public.sms_dorucenka(v_sid, case when p_stav = 'odeslano' then 'sent' else 'failed' end, p_kod);
  end if;
end $$;
revoke all on function public._sms_brana_uzavri(uuid, text, text) from public, anon, authenticated;

-- ── Nastavení ve webu (majitel nebo správce) ───────────────────────────────
create or replace function public.sms_brana_stav(p_service_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare b public.sms_brany;
begin
  if not public.pokladna_spravce(p_service_id) then
    raise exception 'Nastavení SMS vidí majitel nebo správce servisu.' using errcode = '42501';
  end if;
  select * into b from public.sms_brany where service_id = p_service_id;
  if b.service_id is null then return null; end if;
  return jsonb_build_object(
    'cislo', b.cislo, 'sparovano', b.token_otisk is not null, 'zarizeni', b.zarizeni,
    'naposledy_at', b.naposledy_at, 'pripraveno', b.pripraveno,
    'online', b.token_otisk is not null and coalesce(b.naposledy_at > now() - interval '3 minutes', false),
    'ceka', (select count(*) from public.sms_brana_fronta f where f.service_id = p_service_id and f.stav = 'ceka'));
end $$;

-- Založí párování a vrátí jednorázový kód (platí 15 minut). Dokud telefon kód
-- nepoužije, posílají se SMS jako dosud.
create or replace function public.sms_brana_zaloz(p_service_id uuid, p_cislo text)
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
  perform pg_advisory_xact_lock(hashtext('sms_pool'));
  if exists (select 1 from public.sms_cisla c where c.twilio_number = v_cislo and c.brana_service_id is distinct from p_service_id)
     or exists (select 1 from public.sms_brany b where b.cislo = v_cislo and b.service_id <> p_service_id) then
    raise exception 'Tohle číslo už v Jobi používá někdo jiný.' using errcode = '22023';
  end if;
  if exists (select 1 from public.sms_brany b where b.service_id = p_service_id and b.token_otisk is not null and b.cislo <> v_cislo) then
    raise exception 'Nejdřív odpojte současný telefon.' using errcode = '22023';
  end if;
  -- Bajty 6 a 8 uuid nejsou náhodné (verze a varianta), ostatní ano.
  foreach i in array array[0, 1, 2, 3, 4, 16, 17, 18, 19, 20] loop
    v_kod := v_kod || substr(v_abeceda, get_byte(v_nahoda, i) % 32 + 1, 1);
  end loop;
  insert into public.sms_brany (service_id, cislo, kod_otisk, kod_plati_do, vytvoril)
  values (p_service_id, v_cislo, public._sms_brana_otisk(v_kod), now() + interval '15 minutes', auth.uid())
  on conflict (service_id) do update
    set cislo = excluded.cislo, kod_otisk = excluded.kod_otisk, kod_plati_do = excluded.kod_plati_do, vytvoril = excluded.vytvoril;
  return substr(v_kod, 1, 5) || '-' || substr(v_kod, 6);
end $$;

-- Společné odpojení: z webu, z telefonu i při smazání čísla.
create or replace function public._sms_brana_odpoj(p_service_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  b public.sms_brany;
  r record;
begin
  delete from public.sms_brany where service_id = p_service_id returning * into b;
  if b.service_id is null then return; end if;
  for r in select id, stav from public.sms_brana_fronta where service_id = p_service_id and stav in ('ceka', 'vydano') loop
    perform public._sms_brana_uzavri(r.id, case r.stav when 'ceka' then 'propadlo' else 'nejiste' end,
                                     case r.stav when 'ceka' then 'iphone_odpojen' else 'iphone_nejiste' end);
  end loop;
  -- Zpět na dřívější číslo Jobi, pokud ho servis měl a je na něm místo.
  if b.puvodni_cislo is not null
     and exists (select 1 from public.sms_cisla c where c.twilio_number = b.puvodni_cislo and c.aktivni) then
    begin
      update public.service_phone_numbers set twilio_number = b.puvodni_cislo, druh = 'twilio'
       where service_id = p_service_id and druh = 'iphone';
      return;
    exception when sqlstate 'P0001' then null; -- plně obsazené: servis si SMS aktivuje znovu
    end;
  end if;
  delete from public.service_phone_numbers where service_id = p_service_id and druh = 'iphone';
end $$;
revoke all on function public._sms_brana_odpoj(uuid) from public, anon, authenticated;

create or replace function public.sms_brana_odpoj(p_service_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.pokladna_spravce(p_service_id) then
    raise exception 'Telefon odpojuje majitel nebo správce servisu.' using errcode = '42501';
  end if;
  perform public._sms_brana_odpoj(p_service_id);
end $$;

-- „Odpojit SMS“ maže řádek čísla přímo: telefon pak nesmí zůstat spárovaný.
create or replace function public._sms_brana_po_smazani_cisla()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if old.druh = 'iphone' then perform public._sms_brana_odpoj(old.service_id); end if;
  return null;
end $$;
revoke all on function public._sms_brana_po_smazani_cisla() from public, anon, authenticated;
drop trigger if exists trg_sms_brana_po_smazani_cisla on public.service_phone_numbers;
create trigger trg_sms_brana_po_smazani_cisla after delete on public.service_phone_numbers
  for each row execute function public._sms_brana_po_smazani_cisla();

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
  if b.service_id is null or length(v_kod) <> 10 then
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
         puvodni_cislo = coalesce((select n.twilio_number from public.service_phone_numbers n
                                    where n.service_id = b.service_id and n.active and n.druh = 'twilio'), puvodni_cislo)
   where service_id = b.service_id;
  insert into public.service_phone_numbers (service_id, twilio_number, country_code, active, is_pool_primary, druh)
  values (b.service_id, b.cislo, case when b.cislo like '+421%' then 'SK' else 'CZ' end, true, false, 'iphone')
  on conflict (service_id) do update
    set twilio_number = excluded.twilio_number, country_code = excluded.country_code, active = true, is_pool_primary = false, druh = 'iphone';
  return jsonb_build_object('klic', v_klic, 'cislo', b.cislo,
    'servis', (select name from public.services where id = b.service_id));
end $$;

-- Pravidelné ohlášení telefonu; je-li připravený odesílat, dostane další zprávy.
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
   where service_id = b.service_id
     and (naposledy_at is null or naposledy_at < now() - interval '30 seconds' or pripraveno is distinct from coalesce(p_pripraveno, false));
  if p_pripraveno and coalesce(public.servis_zamceni_duvod(b.service_id), '') = '' then
    with vyber as (
      select id from public.sms_brana_fronta
       where service_id = b.service_id and stav = 'ceka' and created_at > now() - interval '2 hours'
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
  if exists (select 1 from public.sms_brana_fronta where id = p_id and service_id = b.service_id and stav = 'vydano') then
    perform public._sms_brana_uzavri(p_id, case when p_odeslano then 'odeslano' else 'chyba' end,
                                     case when p_odeslano then null else 'iphone_odmitnuto' end);
  end if;
end $$;

-- Příchozí SMS. p_id vytvoří telefon; opakované předání téže zprávy nic nezdvojí.
-- Zprávy z krátkých čísel a od textových odesílatelů (banky, ověřovací kódy) se
-- do Jobi nepřenášejí – filtruje je telefon a pro jistotu i databáze.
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
  return v ->> 'vysledek';
end $$;

create or replace function public.sms_brana_konec(p_klic text)
returns void
language plpgsql security definer set search_path = public
as $$
declare b public.sms_brany := public._sms_brana_podle_klice(p_klic);
begin
  perform public._sms_brana_odpoj(b.service_id);
end $$;

-- ── Odeslání (edge funkce, service_role) ───────────────────────────────────
create or replace function public.sms_brana_zarad(p_service_id uuid, p_cislo text, p_telefon text, p_text text, p_rezervace uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v_sid text;
begin
  select sid into v_sid from public.sms_brana_fronta where rezervace_id = p_rezervace;
  if v_sid is not null then return jsonb_build_object('stav', 'ok', 'sid', v_sid); end if;
  if not exists (select 1 from public.sms_brany where service_id = p_service_id and cislo = p_cislo and token_otisk is not null) then
    return jsonb_build_object('stav', 'nesparovano');
  end if;
  insert into public.sms_brana_fronta (service_id, rezervace_id, sid, telefon, text)
  values (p_service_id, p_rezervace, 'iph_' || replace(gen_random_uuid()::text, '-', ''), p_telefon, p_text)
  returning sid into v_sid;
  return jsonb_build_object('stav', 'ok', 'sid', v_sid);
end $$;

-- Minutový úklid: nevyzvednuté po 2 h, bez výsledku po 15 min, staré řádky po 30 dnech.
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
  return n;
end $$;

-- ── Balíček: vlastní číslo se do něj nepočítá ──────────────────────────────
create or replace function public._sms_spotreba_rezervaci(p_service_id uuid, p_mesic text)
returns integer
language sql stable security definer set search_path = public
as $$
  select coalesce(sum(r.segmenty), 0)::integer
    from public.sms_rezervace r
   where r.service_id = p_service_id and r.mesic = p_mesic and r.stav <> 'uvolneno' and not r.vlastni_cislo;
$$;
revoke all on function public._sms_spotreba_rezervaci(uuid, text) from public, anon, authenticated;

-- Proti 20261229100000: jen výjimka z limitu balíčku a příznak vlastni_cislo.
create or replace function public.sms_rezervuj(
  p_service_id uuid,
  p_segmenty integer,
  p_klic text,
  p_zaklad integer default 0,
  p_zdroj text default 'chat'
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
  v_vlastni boolean := exists (select 1 from public.service_phone_numbers n where n.service_id = p_service_id and n.active and n.druh = 'iphone');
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

-- ── Práva ──────────────────────────────────────────────────────────────────
revoke all on function public.sms_brana_stav(uuid), public.sms_brana_zaloz(uuid, text), public.sms_brana_odpoj(uuid) from public, anon;
grant execute on function public.sms_brana_stav(uuid), public.sms_brana_zaloz(uuid, text), public.sms_brana_odpoj(uuid) to authenticated, service_role;
-- Telefon volá jako anon a prokazuje se klíčem (sparuj: jednorázovým kódem).
revoke all on function public.sms_brana_sparuj(text, text, text), public.sms_brana_vyzvedni(text, boolean, text),
  public.sms_brana_vysledek(text, uuid, boolean), public.sms_brana_prijmi(text, uuid, text, text, timestamptz), public.sms_brana_konec(text) from public;
grant execute on function public.sms_brana_sparuj(text, text, text), public.sms_brana_vyzvedni(text, boolean, text),
  public.sms_brana_vysledek(text, uuid, boolean), public.sms_brana_prijmi(text, uuid, text, text, timestamptz), public.sms_brana_konec(text) to anon, authenticated, service_role;
revoke all on function public.sms_brana_zarad(uuid, text, text, text, uuid), public.sms_brana_uklid() from public, anon, authenticated;
grant execute on function public.sms_brana_zarad(uuid, text, text, text, uuid), public.sms_brana_uklid() to service_role;

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron není k dispozici – sms_brana_uklid() naplánuj ručně.';
    return;
  end if;
  create extension if not exists pg_cron;
  perform cron.unschedule('jobi-sms-brana') where exists (select 1 from cron.job where jobname = 'jobi-sms-brana');
  perform cron.schedule('jobi-sms-brana', '* * * * *', 'SELECT public.sms_brana_uklid()');
exception
  when insufficient_privilege or undefined_table or undefined_function or undefined_object then
    raise notice 'pg_cron se nepodařilo nastavit (%).', sqlerrm;
end $$;
