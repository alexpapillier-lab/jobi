-- Zmeškané hovory v SMS chatech: hovor je řádek konverzace volajícího vedle zpráv.
--
-- Hovor je příchozí řádek v sms_messages s druhem „hovor“. Díky tomu platí bez
-- další práce stejná oprávnění a pobočky, odznaky nepřečtených, upozornění,
-- export, archiv i anonymizace jako u SMS. Není to ale zpráva od zákazníka:
-- nedává výjimku k odpovědi bez souhlasu, není STOP ani START, nepočítá se do
-- SMS ve statistikách a nesplní zkušební SMS (část 2).
--
--   * Zobrazování a automatická SMS jsou dva samostatné přepínače, oba výchozí
--     vypnuto. Telefon předává čísla volajících, jen když je zapnutý aspoň jeden.
--   * V chatu jsou i pevné linky, cizina a hovory mimo dobu. Pravidla pro SMS
--     se nemění. Skrytá čísla telefon nepředává.
--   * V režimu „Probuzení z Jobi“ se telefon v nastavené době nejvýš jednou za
--     20 minut tiše probudí, aby se podíval do historie hovorů.

set local lock_timeout = '3s';

alter table public.sms_messages add column if not exists druh text not null default 'sms' check (druh in ('sms', 'hovor'));
comment on column public.sms_messages.druh is 'sms = zpráva, hovor = zmeškaný hovor zákazníka (jen záznam v chatu, nikdy neplatí jako jeho odpověď).';

alter table public.sms_hovory_nastaveni add column if not exists zobrazovat boolean not null default false;
-- Hovory před zapnutím se do chatů nedoplňují.
alter table public.sms_hovory_nastaveni add column if not exists zobrazovat_at timestamptz;
-- Vlastní čas, ať tiché probuzení kvůli hovorům nikdy neoddálí upomínku na čekající SMS (budik_at).
alter table public.sms_brany add column if not exists hovory_budik_at timestamptz;

-- ── 1. Přehled konverzací: druh poslední položky ───────────────────────────
-- Beze změny proti 20270217090000 kromě sloupce posledni_druh.
drop function if exists public.sms_prehled(uuid, boolean);
create function public.sms_prehled(p_service_id uuid, p_archiv boolean default false)
returns table (
  id uuid,
  customer_phone text,
  customer_name text,
  ticket_id uuid,
  updated_at timestamptz,
  archived boolean,
  zobrazene_jmeno text,
  customer_id uuid,
  ticket_code text,
  ticket_status text,
  ticket_zarizeni text,
  posledni_text text,
  posledni_smer text,
  posledni_at timestamptz,
  posledni_stav text,
  posledni_chyba text,
  neprectene integer,
  posledni_druh text
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    c.id,
    c.customer_phone,
    c.customer_name,
    c.ticket_id,
    c.updated_at,
    c.archived,
    coalesce(nullif(btrim(c.customer_name), ''), nullif(btrim(cu.name), ''), nullif(btrim(t.customer_name), '')) as zobrazene_jmeno,
    cu.id as customer_id,
    t.code as ticket_code,
    t.status as ticket_status,
    coalesce(case when lower(btrim(t.title)) not in ('', 'nová zakázka', 'importovaná zakázka', 'zakázka') then btrim(t.title) end, nullif(btrim(t.device_label), ''), nullif(btrim(concat_ws(' ', t.device_brand, t.device_model)), '')) as ticket_zarizeni,
    m.body as posledni_text,
    m.direction as posledni_smer,
    m.sent_at as posledni_at,
    m.status as posledni_stav,
    m.chyba_kod as posledni_chyba,
    coalesce(n.pocet, 0) as neprectene,
    m.druh as posledni_druh
  from public.sms_conversations c
  left join public.tickets t on t.id = c.ticket_id
  left join lateral (
    select x.id, x.name from public.customers x
     where x.service_id = c.service_id and x.phone_norm = c.customer_phone
     order by x.updated_at desc nulls last
     limit 1
  ) cu on true
  left join lateral (
    select y.body, y.direction, y.sent_at, y.status, y.chyba_kod, y.druh from public.sms_messages y
     where y.conversation_id = c.id
     order by y.sent_at desc
     limit 1
  ) m on true
  left join lateral (
    select count(*)::integer as pocet from public.sms_messages z
     where z.conversation_id = c.id and z.direction = 'inbound' and z.read_at is null
  ) n on true
  where c.service_id = p_service_id
    and c.archived = coalesce(p_archiv, false)
  order by coalesce(m.sent_at, c.updated_at) desc, c.id
$$;
comment on function public.sms_prehled(uuid, boolean) is
  'Přehled SMS konverzací: poslední položka (SMS nebo zmeškaný hovor), nepřečtené, zakázka a karta zákazníka. SECURITY INVOKER.';
revoke all on function public.sms_prehled(uuid, boolean) from public, anon;
grant execute on function public.sms_prehled(uuid, boolean) to authenticated;

-- ── 2. Hovor není zpráva od zákazníka ──────────────────────────────────────
-- V těchto funkcích se mění jen podmínka na příchozí zprávu. Úprava vychází
-- z definice v databázi a skončí chybou, kdyby v ní podmínka nebyla tolikrát,
-- kolikrát má být.
do $$
declare
  r record;
  v text;
  n integer;
begin
  for r in select * from (values
    -- Ruční odpověď bez souhlasu smí jen na skutečnou zprávu zákazníka.
    ('public.sms_smi_poslat(uuid, text, text, boolean)', 'm.direction = ''inbound''', 'm.direction = ''inbound'' and m.druh = ''sms''', 1),
    -- Zkušební SMS potvrdí jen odpověď, ne zavolání.
    ('public.sms_brana_zkouska_stav(uuid, uuid)', 'o.direction = ''inbound''', 'o.direction = ''inbound'' and o.druh = ''sms''', 1),
    -- Statistiky majitele aplikace počítají SMS.
    ('public.owner_spotreba_servisu(timestamptz, timestamptz)', 'm.direction = ''inbound''', 'm.direction = ''inbound'' and m.druh = ''sms''', 2),
    ('public.owner_provoz_stav()', 'direction = ''inbound''', 'direction = ''inbound'' and druh = ''sms''', 1),
    ('public.owner_sms_doruceni(integer)', 'm.direction = ''inbound''', 'm.direction = ''inbound'' and m.druh = ''sms''', 2)
  ) x(fce, co, cim, kolikrat) loop
    v := pg_get_functiondef(r.fce::regprocedure);
    continue when position(r.cim in v) > 0;
    n := (length(v) - length(replace(v, r.co, ''))) / length(r.co);
    if n <> r.kolikrat then
      raise exception 'Funkce % má podmínku na příchozí zprávu %×, čekal jsem %×.', r.fce, n, r.kolikrat;
    end if;
    execute replace(v, r.co, r.cim);
  end loop;
end $$;

-- ── 3. Nastavení ve webu ───────────────────────────────────────────────────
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
    'zobrazovat', coalesce(n.zobrazovat, false),
    'zapnuto', coalesce(n.zapnuto, false),
    'text', coalesce(n.text, public._sms_hovor_vychozi_text()),
    'od', to_char(coalesce(n.od, '08:00'::time), 'HH24:MI'),
    'do', to_char(coalesce(n."do", '18:00'::time), 'HH24:MI'),
    'vikend', coalesce(n.vikend, false),
    'odejde', public._sms_hovor_text(p_service_id, n.text),
    -- Všechny spárované telefony vidí na hovory (jinak web napíše, co nastavit).
    -- Telefon buzený z Jobi mlčí právem, viz _sms_brana_online.
    'telefon_vidi', coalesce((select bool_and(coalesce(b.hovory_at > now() - case b.rezim when 'server' then interval '13 hours' else interval '15 minutes' end, false))
                                from public.sms_brany b where b.service_id = p_service_id and b.token_otisk is not null), false),
    'poslano', (select count(*) from public.sms_brana_hovory h where h.service_id = p_service_id and h.vysledek = 'poslano'));
end $$;

-- Nový parametr má výchozí null = beze změny, takže projde i volání ze staršího webu.
drop function if exists public.sms_hovory_uloz(uuid, boolean, text, time, time, boolean);
create or replace function public.sms_hovory_uloz(p_service_id uuid, p_zapnuto boolean, p_text text, p_od time, p_do time, p_vikend boolean, p_zobrazovat boolean default null)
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
  insert into public.sms_hovory_nastaveni as n (service_id, zapnuto, text, od, "do", vikend, zapnuto_at, zobrazovat, zobrazovat_at, zmenil)
  values (p_service_id, coalesce(p_zapnuto, false), v_text, p_od, p_do, coalesce(p_vikend, false), case when p_zapnuto then now() end,
          coalesce(p_zobrazovat, false), case when p_zobrazovat then now() end, auth.uid())
  on conflict (service_id) do update
    set zapnuto = excluded.zapnuto, text = excluded.text, od = excluded.od, "do" = excluded."do", vikend = excluded.vikend,
        zapnuto_at = case when excluded.zapnuto then case when n.zapnuto then n.zapnuto_at else now() end end,
        zobrazovat = coalesce(p_zobrazovat, n.zobrazovat),
        zobrazovat_at = case when coalesce(p_zobrazovat, n.zobrazovat) then case when n.zobrazovat then n.zobrazovat_at else now() end end,
        zmenil = excluded.zmenil, updated_at = now();
end $$;
revoke all on function public.sms_hovory_uloz(uuid, boolean, text, time, time, boolean, boolean) from public, anon;
grant execute on function public.sms_hovory_uloz(uuid, boolean, text, time, time, boolean, boolean) to authenticated, service_role;

-- ── 4. Telefon ─────────────────────────────────────────────────────────────
-- Má telefon hovory sledovat? Ano, když je zapnuté zobrazování nebo SMS.
create or replace function public.sms_brana_hovory_stav(p_klic text, p_pristup boolean default null)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare b public.sms_brany := public._sms_brana_podle_klice(p_klic);
begin
  if p_pristup is not null then
    update public.sms_brany set hovory_at = case when p_pristup then now() end where id = b.id;
  end if;
  return coalesce((select zapnuto or zobrazovat from public.sms_hovory_nastaveni where service_id = b.service_id), false);
end $$;

-- Hovor do chatu volajícího. Konverzaci založí a připojí k zakázce stejně jako
-- příchozí SMS (sms_doruc a sms_brana_prijmi). Číslo, ze kterého se zákazníkovi
-- odpovídá, u existující konverzace nemění.
create or replace function public._sms_hovor_do_chatu(b public.sms_brany, p_id uuid, p_od text, p_kdy timestamptz)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_konv uuid;
  v_ticket uuid;
begin
  insert into public.sms_conversations (service_id, customer_phone, customer_name, nase_cislo, nase_cislo_at)
  values (b.service_id, p_od, (select c.name from public.customers c where c.service_id = b.service_id and c.phone_norm = p_od order by c.updated_at desc nulls last limit 1), b.cislo, now())
  on conflict (service_id, customer_phone) do nothing;
  select id, ticket_id into v_konv, v_ticket from public.sms_conversations where service_id = b.service_id and customer_phone = p_od;

  insert into public.sms_messages (conversation_id, direction, druh, body, twilio_sid, sent_at)
  values (v_konv, 'inbound', 'hovor', 'Zmeškaný hovor', 'hov_' || replace(p_id::text, '-', ''), least(p_kdy, now()))
  on conflict (twilio_sid) do nothing;
  if not found then return; end if;

  -- Bez zakázky k poslední zákazníkově, u čísla pobočky vždy k zakázce té pobočky.
  if v_ticket is null or (b.branch_id is not null and not exists (select 1 from public.tickets y where y.id = v_ticket and y.branch_id = b.branch_id)) then
    select t.id into v_ticket from public.tickets t
     where t.service_id = b.service_id and t.customer_phone = p_od and t.deleted_at is null
       and (v_ticket is null or t.branch_id = b.branch_id)
     order by (t.branch_id is not distinct from b.branch_id) desc, t.updated_at desc nulls last limit 1;
  end if;
  update public.sms_conversations c set archived = false, ticket_id = coalesce(v_ticket, c.ticket_id)
   where c.id = v_konv and (c.archived or c.ticket_id is distinct from coalesce(v_ticket, c.ticket_id));
end $$;
revoke all on function public._sms_hovor_do_chatu(public.sms_brany, uuid, text, timestamptz) from public, anon, authenticated;

-- Zmeškaný hovor. Nejdřív záznam do chatu, potom rozhodnutí o SMS beze změny
-- proti 20270305100000. „zobrazeno“ = SMS jsou vypnuté, hovor je v chatu.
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
  v_vlastni boolean;
begin
  select * into n from public.sms_hovory_nastaveni where service_id = b.service_id;
  if not coalesce(n.zapnuto or n.zobrazovat, false) then return 'vypnuto'; end if;
  if p_id is null or p_kdy is null or p_od is null then return 'neplatne'; end if;
  -- Hovor z doby, kdy bylo obojí vypnuté, nebo pozdě předaný a jen kvůli SMS:
  -- nic se s ním nestane, proto se číslo ani neuloží.
  if p_kdy < least(n.zapnuto_at, n.zobrazovat_at) or (not n.zobrazovat and p_kdy < now() - interval '30 minutes') then return 'stary_hovor'; end if;

  -- Dva hovory (i na dva telefony servisu) z téhož čísla jdou za sebou.
  perform pg_advisory_xact_lock(hashtext('sms_hovor:' || b.service_id::text || ':' || p_od));
  select vysledek into v from public.sms_brana_hovory where id = p_id;
  if v is not null then return v; end if;

  v_vlastni := exists (select 1 from public.sms_cisla c where c.twilio_number = p_od)
            or exists (select 1 from public.sms_brany x where x.cislo = p_od);

  -- Telefon mohl být bez internetu: do chatu se doplní i hovor starý až tři dny (víkend).
  if n.zobrazovat and not v_vlastni and p_od ~ '^\+[1-9][0-9]{8,14}$'
     and p_kdy >= n.zobrazovat_at and p_kdy between now() - interval '3 days' and now() + interval '5 minutes' then
    perform public._sms_hovor_do_chatu(b, p_id, p_od, p_kdy);
    if not n.zapnuto then v := 'zobrazeno'; end if;
  elsif not n.zapnuto then
    v := case when v_vlastni then 'vlastni_cislo' when p_od !~ '^\+[1-9][0-9]{8,14}$' then 'neplatne' else 'stary_hovor' end;
  end if;

  v_text := public._sms_hovor_text(b.service_id, n.text);
  if v is null then
    v := case
      -- Mobilní rozsahy: ČR 60x, 702–709, 72x, 73x, 77x, 79x; SR 901–959.
      when p_od !~ '^\+420(60[1-9]|70[2-9]|7[2379][0-9])[0-9]{6}$' and p_od !~ '^\+4219(0[1-9]|[1-5][0-9])[0-9]{6}$' then 'neni_mobil'
      when v_vlastni then 'vlastni_cislo'
      when p_kdy < now() - interval '30 minutes' or p_kdy > now() + interval '5 minutes' or p_kdy < n.zapnuto_at then 'stary_hovor'
      when exists (select 1 from public.sms_brana_hovory h where h.service_id = b.service_id and h.telefon = p_od
                      and h.vysledek = 'poslano' and h.created_at > now() - interval '24 hours') then 'uz_poslano'
      when v_mistni::time < n.od or v_mistni::time >= n."do" or (not n.vikend and extract(isodow from v_mistni) > 5) then 'mimo_dobu'
      when coalesce(public.servis_zamceni_duvod(b.service_id), '') <> '' then 'nejde'
      when (select not s.udelen from public.sms_souhlasy s where s.service_id = b.service_id and s.customer_phone = p_od and s.druh = 'servisni'
             order by s.poradi desc limit 1) then 'odhlaseno'
    end;
  end if;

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

-- ── 5. Tiché probuzení kvůli hovorům ───────────────────────────────────────
-- Uspané aplikaci iOS o zmeškaném hovoru neřekne, do historie se musí podívat
-- sama. Apple doporučuje nejvýš dvě až tři tichá probuzení za hodinu, proto
-- jednou za 20 minut, jen v nastavené době (a 20 minut po ní, kvůli hovoru těsně
-- před koncem) a jen telefon, který se mezitím neozval sám. Čeká-li SMS, má
-- přednost její vlastní probuzení.
create or replace function public._sms_brana_budik_hovory()
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  r record;
  n integer := 0;
  v_ted timestamp := now() at time zone 'Europe/Prague';
begin
  for r in
    select b.id from public.sms_brany b join public.sms_hovory_nastaveni h on h.service_id = b.service_id
     where b.rezim = 'server' and b.push_token is not null and (h.zapnuto or h.zobrazovat)
       and v_ted::time >= h.od and (v_ted - interval '20 minutes')::time < h."do"
       and (h.vikend or extract(isodow from v_ted) <= 5)
       and (b.hovory_budik_at is null or b.hovory_budik_at <= now() - interval '20 minutes')
       and (b.budik_at is null or b.budik_at <= now() - interval '20 minutes')
       and (b.naposledy_at is null or b.naposledy_at <= now() - interval '19 minutes')
       and not exists (select 1 from public.sms_brana_fronta f where f.brana_id = b.id and f.stav in ('ceka', 'vydano'))
     for update of b skip locked
  loop
    update public.sms_brany set hovory_budik_at = now() where id = r.id;
    -- „kontrola“ je tiché oznámení, funkce sms-budik ho už umí.
    perform public._sms_brana_probud(r.id, 'kontrola');
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public._sms_brana_budik_hovory() from public, anon, authenticated;

-- Beze změny proti 20270303100000 kromě posledního kroku.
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
  -- Chyba kvůli hovorům nesmí zastavit nic, co se týká SMS.
  begin
    perform public._sms_brana_budik_hovory();
  exception when others then
    raise warning 'budík hovorů: %', sqlerrm;
  end;
  return n;
end $$;

notify pgrst, 'reload schema';
