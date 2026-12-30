-- SMS chaty a aktivní zakázky v iPhone aplikaci Jobi SMS.
--
-- Telefon dosud uměl jen frontu a příjem. Teď si smí přečíst i konverzace
-- a aktivní zakázky, proto:
--   * jen když to majitel nebo správce zapne (sms_app_nastaveni, výchozí vypnuto);
--   * jen svůj servis a svou pobočku. Telefon celého servisu (branch_id null) vidí
--     všechny pobočky. Telefon pobočky vidí zakázky, které jí patří nebo na ní leží,
--     a konverzace bez zakázky jen na svém čísle. Zakázku bez pobočky nevidí;
--   * jen sloupce, které obrazovka ukazuje: žádná cena, adresa, e-mail ani poznámky;
--   * klíč přestane platit odpojením telefonu (28000 jako u ostatních sms_brana_*).
-- Zprávy odesílá dál jen edge funkce sms-send se všemi kontrolami; příjemce bere
-- z databáze (sms_app_prijemce), telefon ho neposílá.

set local lock_timeout = '3s';

create table if not exists public.sms_app_nastaveni (
  service_id uuid primary key references public.services(id) on delete cascade,
  cteni boolean not null default false,
  zmenil uuid,
  updated_at timestamptz not null default now()
);
comment on table public.sms_app_nastaveni is 'Smí spárovaný iPhone číst SMS chaty a aktivní zakázky servisu? Výchozí ne.';
alter table public.sms_app_nastaveni enable row level security;
revoke all on public.sms_app_nastaveni from public, anon, authenticated;
grant all on public.sms_app_nastaveni to service_role;

-- ── 1. Nastavení ve webu ───────────────────────────────────────────────────
create or replace function public.sms_app_nastaveni(p_service_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.pokladna_spravce(p_service_id) then
    raise exception 'Nastavení SMS vidí majitel nebo správce servisu.' using errcode = '42501';
  end if;
  return jsonb_build_object('cteni', coalesce((select n.cteni from public.sms_app_nastaveni n where n.service_id = p_service_id), false));
end $$;

create or replace function public.sms_app_nastav(p_service_id uuid, p_cteni boolean)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.pokladna_spravce(p_service_id) then
    raise exception 'Chaty a zakázky v telefonu zapíná majitel nebo správce servisu.' using errcode = '42501';
  end if;
  -- Vypnout jde vždycky, i servisu bez platného přístupu.
  if p_cteni and not public.servis_smi_pracovat(p_service_id) then
    raise exception 'Servis je vypnutý nebo mu skončil přístup.' using errcode = '42501';
  end if;
  insert into public.sms_app_nastaveni as n (service_id, cteni, zmenil) values (p_service_id, coalesce(p_cteni, false), auth.uid())
  on conflict (service_id) do update set cteni = excluded.cteni, zmenil = excluded.zmenil, updated_at = now();
end $$;
revoke all on function public.sms_app_nastaveni(uuid), public.sms_app_nastav(uuid, boolean) from public, anon;
grant execute on function public.sms_app_nastaveni(uuid), public.sms_app_nastav(uuid, boolean) to authenticated, service_role;

-- ── 2. Co telefon smí ──────────────────────────────────────────────────────
-- ok | vypnuto | zamceno
create or replace function public._sms_app_stav(p_service_id uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select case
    when not coalesce((select n.cteni from public.sms_app_nastaveni n where n.service_id = p_service_id), false) then 'vypnuto'
    when coalesce(public.servis_zamceni_duvod(p_service_id), '') <> '' or not public.has_entitlement(p_service_id, 'sms') then 'zamceno'
    else 'ok' end;
$$;

create or replace function public._sms_app_pobocka(p_telefon uuid, p_branch uuid, p_location uuid)
returns boolean
language sql immutable
as $$ select p_telefon is null or coalesce(p_branch = p_telefon, false) or coalesce(p_location = p_telefon, false) $$;

-- Číslo ze zakázky na tvar konverzace; stejně jako normalizeE164 v sms.ts. Nečíslo = null.
create or replace function public._sms_app_telefon(p text)
returns text
language sql immutable
as $$
  select case when x ~ '^\+[1-9][0-9]{8,14}$' then x end from (
    select case
      when length(d) = 9 and d ~ '^[679]' then '+420' || d
      when length(d) = 10 and d ~ '^09' then '+421' || substr(d, 2)
      when length(d) = 10 and d ~ '^0[67]' then '+420' || substr(d, 2)
      when d ~ '^00' then '+' || substr(d, 3)
      when btrim(p) like '+%' or length(d) = 12 then '+' || d
    end as x from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') as d) a) b;
$$;

create or replace function public._sms_app_zakazka(t public.tickets)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select case when t.id is null or t.deleted_at is not null then null else jsonb_build_object(
    'id', t.id, 'kod', t.code,
    'zarizeni', coalesce(case when lower(btrim(t.title)) not in ('', 'nová zakázka', 'importovaná zakázka', 'zakázka') then btrim(t.title) end,
                         nullif(btrim(t.device_label), ''), nullif(btrim(concat_ws(' ', t.device_brand, t.device_model)), '')),
    'stav', coalesce(s.label, t.status), 'barva', s.bg, 'hotova', coalesce(s.is_final, false)) end
  from (select 1) x left join public.service_statuses s on s.service_id = t.service_id and s.key = t.status;
$$;

-- Konverzace, které telefon smí vidět.
create or replace function public._sms_app_konverzace(b public.sms_brany, p_id uuid default null)
returns setof public.sms_conversations
language sql stable security definer set search_path = public
as $$
  select c.* from public.sms_conversations c
    left join public.tickets t on t.id = c.ticket_id
   where c.service_id = b.service_id and (p_id is null or c.id = p_id)
     and (b.branch_id is null
          or (c.ticket_id is null and c.nase_cislo = b.cislo)
          or (c.ticket_id is not null and t.service_id = b.service_id and public._sms_app_pobocka(b.branch_id, t.branch_id, t.location_branch_id)));
$$;
revoke all on function public._sms_app_stav(uuid), public._sms_app_pobocka(uuid, uuid, uuid), public._sms_app_telefon(text),
  public._sms_app_zakazka(public.tickets), public._sms_app_konverzace(public.sms_brany, uuid) from public, anon, authenticated;

-- ── 3. Čtení z telefonu ────────────────────────────────────────────────────
-- Stránkuje se podle posledního řádku (čas a id), hledá se bez diakritiky.
create or replace function public.sms_app_chaty(p_klic text, p_hledat text default null, p_pred timestamptz default null, p_pred_id uuid default null, p_limit integer default 50)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  b public.sms_brany := public._sms_brana_podle_klice(p_klic);
  v_stav text := public._sms_app_stav(b.service_id);
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_q text := nullif(public.bez_diakritiky(lower(btrim(left(coalesce(p_hledat, ''), 100)))), '');
  v_cisla text := nullif(regexp_replace(coalesce(p_hledat, ''), '[^0-9]', '', 'g'), '');
  v_radky jsonb;
  v_neprectene integer;
begin
  if v_stav <> 'ok' then return jsonb_build_object('stav', v_stav); end if;
  with vse as (
    select c.id, c.customer_phone, c.archived,
           coalesce(nullif(btrim(c.customer_name), ''), nullif(btrim(cu.name), ''), nullif(btrim(t.customer_name), '')) as jmeno,
           t as tiket, m.body, m.direction, m.status, m.chyba_kod, m.druh,
           coalesce(m.sent_at, c.updated_at) as kdy
      from public._sms_app_konverzace(b) c
      left join public.tickets t on t.id = c.ticket_id
      left join lateral (select x.name from public.customers x where x.service_id = c.service_id and x.phone_norm = c.customer_phone
                          order by x.updated_at desc nulls last limit 1) cu on true
      left join lateral (select y.* from public.sms_messages y where y.conversation_id = c.id order by y.sent_at desc, y.id desc limit 1) m on true
     -- Archiv jen při hledání, stejně jako ve webu má vlastní záložku.
     where not c.archived or v_q is not null
  ), nalezene as (
    select * from vse v
     where (p_pred is null or (v.kdy, v.id) < (p_pred, coalesce(p_pred_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
       and (v_q is null
            or position(v_q in public.bez_diakritiky(lower(concat_ws(' ', v.jmeno, (v.tiket).code, (v.tiket).title, (v.tiket).device_label, (v.tiket).device_brand, (v.tiket).device_model)))) > 0
            or (length(v_cisla) >= 3 and position(v_cisla in v.customer_phone) > 0))
     order by v.kdy desc, v.id desc limit v_limit + 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', n.id, 'telefon', n.customer_phone, 'jmeno', n.jmeno, 'zakazka', public._sms_app_zakazka(n.tiket),
           'text', left(n.body, 200), 'moje', coalesce(n.direction = 'outbound', false), 'hovor', coalesce(n.druh = 'hovor', false),
           'stav', n.status, 'chyba', n.chyba_kod, 'kdy', n.kdy,
           'neprectene', (select count(*) from public.sms_messages z where z.conversation_id = n.id and z.direction = 'inbound' and z.read_at is null))
         order by n.kdy desc, n.id desc), '[]'::jsonb)
    into v_radky from nalezene n;
  select count(*) into v_neprectene from public._sms_app_konverzace(b) c join public.sms_messages z on z.conversation_id = c.id
   where not c.archived and z.direction = 'inbound' and z.read_at is null;
  return jsonb_build_object('stav', 'ok', 'chaty', case when jsonb_array_length(v_radky) > v_limit then v_radky - v_limit else v_radky end,
                            'dalsi', jsonb_array_length(v_radky) > v_limit, 'neprectene', v_neprectene);
end $$;

-- Jedno vlákno podle konverzace, nebo podle zakázky (i když konverzace ještě není).
-- „cizi“ = se zákazníkem už píše jiná pobočka.
create or replace function public.sms_app_vlakno(p_klic text, p_konverzace uuid default null, p_zakazka uuid default null, p_pred timestamptz default null, p_pred_id uuid default null, p_limit integer default 50)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  b public.sms_brany := public._sms_brana_podle_klice(p_klic);
  v_stav text := public._sms_app_stav(b.service_id);
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  c public.sms_conversations;
  t public.tickets;
  v_telefon text;
  v_smi jsonb;
  v_zpravy jsonb := '[]'::jsonb;
begin
  if v_stav <> 'ok' then return jsonb_build_object('stav', v_stav); end if;
  if p_konverzace is not null then
    select * into c from public._sms_app_konverzace(b, p_konverzace);
    if c.id is null then return jsonb_build_object('stav', 'nenalezeno'); end if;
    select * into t from public.tickets where id = c.ticket_id;
    v_telefon := c.customer_phone;
  else
    select * into t from public.tickets x where x.id = p_zakazka and x.service_id = b.service_id and x.deleted_at is null and not x.ukazka
       and public._sms_app_pobocka(b.branch_id, x.branch_id, x.location_branch_id);
    v_telefon := public._sms_app_telefon(t.customer_phone);
    if t.id is null or v_telefon is null then return jsonb_build_object('stav', 'nenalezeno'); end if;
    select * into c from public.sms_conversations x where x.service_id = b.service_id and x.customer_phone = v_telefon;
    if c.id is not null and not exists (select 1 from public._sms_app_konverzace(b, c.id)) then return jsonb_build_object('stav', 'cizi'); end if;
  end if;
  if c.id is not null then
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', m.id, 'text', m.body, 'moje', m.direction = 'outbound', 'hovor', m.druh = 'hovor', 'kdy', m.sent_at,
             'stav', m.status, 'chyba', m.chyba_kod,
             'fotky', (select count(*) from public.sms_fotky f where f.message_id = m.id and f.hotovo),
             -- Id, pod kterým zprávu předal telefon: přílohu má u sebe.
             'v_telefonu', case when m.twilio_sid ~ '^ipr_[0-9a-f]{32}$' then substr(m.twilio_sid, 5)::uuid end)
           order by m.sent_at desc, m.id desc), '[]'::jsonb)
      into v_zpravy
      from (select * from public.sms_messages x
             where x.conversation_id = c.id and (p_pred is null or (x.sent_at, x.id) < (p_pred, coalesce(p_pred_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
             order by x.sent_at desc, x.id desc limit v_limit + 1) m;
  end if;
  v_smi := public.sms_smi_poslat(b.service_id, v_telefon, 'servisni', true);
  return jsonb_build_object('stav', 'ok', 'id', c.id, 'telefon', v_telefon, 'zakazka', public._sms_app_zakazka(t),
    'jmeno', coalesce(nullif(btrim(c.customer_name), ''),
                      (select nullif(btrim(x.name), '') from public.customers x where x.service_id = b.service_id and x.phone_norm = v_telefon order by x.updated_at desc nulls last limit 1),
                      nullif(btrim(t.customer_name), '')),
    'smi_psat', coalesce((v_smi ->> 'smi')::boolean, false), 'duvod', v_smi ->> 'duvod',
    'zpravy', case when jsonb_array_length(v_zpravy) > v_limit then v_zpravy - v_limit else v_zpravy end,
    'dalsi', jsonb_array_length(v_zpravy) > v_limit);
end $$;

-- Přečtení je společné s webem. Jen zprávy, které telefon opravdu ukázal (p_do).
create or replace function public.sms_app_precteno(p_klic text, p_konverzace uuid, p_do timestamptz)
returns void
language plpgsql security definer set search_path = public
as $$
declare b public.sms_brany := public._sms_brana_podle_klice(p_klic);
begin
  if public._sms_app_stav(b.service_id) <> 'ok' or not exists (select 1 from public._sms_app_konverzace(b, p_konverzace)) then return; end if;
  update public.sms_messages set read_at = now()
   where conversation_id = p_konverzace and direction = 'inbound' and read_at is null and sent_at <= p_do;
end $$;

-- Aktivní zakázky (stav není konečný), nejnovější nahoře.
create or replace function public.sms_app_zakazky(p_klic text, p_hledat text default null, p_pred timestamptz default null, p_pred_id uuid default null, p_limit integer default 50)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  b public.sms_brany := public._sms_brana_podle_klice(p_klic);
  v_stav text := public._sms_app_stav(b.service_id);
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_q text := nullif(public.bez_diakritiky(lower(btrim(left(coalesce(p_hledat, ''), 100)))), '');
  v_cisla text := nullif(regexp_replace(coalesce(p_hledat, ''), '[^0-9]', '', 'g'), '');
  v_radky jsonb;
begin
  if v_stav <> 'ok' then return jsonb_build_object('stav', v_stav); end if;
  with nalezene as (
    select x.id, x.created_at, x as tiket
      from public.tickets x
     where x.service_id = b.service_id and x.deleted_at is null and not x.ukazka
       and public._sms_app_pobocka(b.branch_id, x.branch_id, x.location_branch_id)
       and not exists (select 1 from public.service_statuses s where s.service_id = x.service_id and s.key = x.status and s.is_final)
       and (p_pred is null or (x.created_at, x.id) < (p_pred, coalesce(p_pred_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
       and (v_q is null
            or position(v_q in public.bez_diakritiky(lower(concat_ws(' ', x.customer_name, x.code, x.title, x.device_label, x.device_brand, x.device_model)))) > 0
            or (length(v_cisla) >= 3 and position(v_cisla in regexp_replace(coalesce(x.customer_phone, ''), '[^0-9]', '', 'g')) > 0))
     order by x.created_at desc, x.id desc limit v_limit + 1
  )
  select coalesce(jsonb_agg(public._sms_app_zakazka(n.tiket) || jsonb_build_object('zakaznik', nullif(btrim((n.tiket).customer_name), ''),
             'telefon', public._sms_app_telefon((n.tiket).customer_phone), 'kdy', n.created_at) order by n.created_at desc, n.id desc), '[]'::jsonb) into v_radky from nalezene n;
  return jsonb_build_object('stav', 'ok', 'zakazky', case when jsonb_array_length(v_radky) > v_limit then v_radky - v_limit else v_radky end,
                            'dalsi', jsonb_array_length(v_radky) > v_limit);
end $$;

revoke all on function public.sms_app_chaty(text, text, timestamptz, uuid, integer), public.sms_app_vlakno(text, uuid, uuid, timestamptz, uuid, integer),
  public.sms_app_precteno(text, uuid, timestamptz), public.sms_app_zakazky(text, text, timestamptz, uuid, integer) from public;
grant execute on function public.sms_app_chaty(text, text, timestamptz, uuid, integer), public.sms_app_vlakno(text, uuid, uuid, timestamptz, uuid, integer),
  public.sms_app_precteno(text, uuid, timestamptz), public.sms_app_zakazky(text, text, timestamptz, uuid, integer) to anon, authenticated, service_role;

-- ── 4. Odeslání (jen edge funkce sms-send) ─────────────────────────────────
-- Komu telefon píše: z konverzace, nebo ze zakázky. Stav jako u sms_app_vlakno.
create or replace function public.sms_app_prijemce(p_klic text, p_konverzace uuid default null, p_zakazka uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  b public.sms_brany := public._sms_brana_podle_klice(p_klic);
  v jsonb := public.sms_app_vlakno(p_klic, p_konverzace, p_zakazka, null, null, 1);
begin
  if v ->> 'stav' <> 'ok' then return jsonb_build_object('stav', v ->> 'stav'); end if;
  return jsonb_build_object('stav', 'ok', 'service_id', b.service_id, 'telefon', v ->> 'telefon', 'jmeno', v ->> 'jmeno',
    -- U existující konverzace její zakázka, i smazaná: rozhoduje o pobočce a o čísle.
    'ticket_id', coalesce(p_zakazka, (select c.ticket_id from public.sms_conversations c where c.id = p_konverzace)));
end $$;
revoke all on function public.sms_app_prijemce(text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.sms_app_prijemce(text, uuid, uuid) to service_role;

notify pgrst, 'reload schema';
