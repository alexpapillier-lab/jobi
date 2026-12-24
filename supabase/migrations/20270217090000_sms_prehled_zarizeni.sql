-- SMS chaty: název zařízení u zakázky.
--
-- Aplikace ukládá název zařízení do tickets.title; device_label mají vyplněný
-- jen starší zakázky. Přehled četl jen device_label a značku s modelem, takže
-- u nových zakázek zůstalo zařízení v seznamu chatů prázdné.
-- Jinak je funkce beze změny proti 20270108100000.

create or replace function public.sms_prehled(p_service_id uuid, p_archiv boolean default false)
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
  neprectene integer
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
    coalesce(n.pocet, 0) as neprectene
  from public.sms_conversations c
  left join public.tickets t on t.id = c.ticket_id
  left join lateral (
    select x.id, x.name from public.customers x
     where x.service_id = c.service_id and x.phone_norm = c.customer_phone
     order by x.updated_at desc nulls last
     limit 1
  ) cu on true
  left join lateral (
    select y.body, y.direction, y.sent_at, y.status, y.chyba_kod from public.sms_messages y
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
