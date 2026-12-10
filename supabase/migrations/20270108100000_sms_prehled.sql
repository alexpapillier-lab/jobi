-- SMS chaty: přehled konverzací jedním dotazem.
--
-- Stránka SMS chatů dřív skládala seznam z 4–5 dotazů: konverzace, zákazníci
-- podle telefonu, až 4000 zakázek (jen kvůli jménu), kódy zakázek a VŠECHNY
-- nepřečtené řádky zpráv přes `.in(conversation_id, [id všech konverzací])`.
-- U stovek konverzací tahle adresa přerostla limit délky URL a dotaz selhal
-- (odznaky pak ukázaly 0). Navíc chyběla poslední zpráva, takže v seznamu
-- nešlo poznat, o čem konverzace je.
--
-- sms_prehled vrátí na řádek konverzace: poslední zprávu (text, směr, čas,
-- stav doručení), počet nepřečtených, zakázku (kód, stav, zařízení) a kartu
-- zákazníka podle telefonu. sms_neprectene_celkem vrátí součet pro odznak
-- v menu.
--
-- Obě funkce jsou SECURITY INVOKER: platí běžné RLS (člen servisu, technik
-- omezený na pobočky vidí jen konverzace bez zakázky nebo se zakázkou své
-- pobočky – restriktivní politiky z 20260909160000). Nic nezapisují.

create index if not exists idx_sms_messages_neprectene
  on public.sms_messages (conversation_id)
  where direction = 'inbound' and read_at is null;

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
    coalesce(nullif(btrim(t.device_label), ''), nullif(btrim(concat_ws(' ', t.device_brand, t.device_model)), '')) as ticket_zarizeni,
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

comment on function public.sms_prehled(uuid, boolean) is
  'Přehled SMS konverzací servisu (poslední zpráva, nepřečtené, zakázka, zákazník). SECURITY INVOKER – platí RLS.';

revoke all on function public.sms_prehled(uuid, boolean) from public, anon;
grant execute on function public.sms_prehled(uuid, boolean) to authenticated;

create or replace function public.sms_neprectene_celkem(p_service_id uuid)
returns integer
language sql
stable
security invoker
set search_path = public
as $$
  select count(*)::integer
    from public.sms_messages m
    join public.sms_conversations c on c.id = m.conversation_id
   where c.service_id = p_service_id
     and m.direction = 'inbound'
     and m.read_at is null
$$;

comment on function public.sms_neprectene_celkem(uuid) is
  'Počet nepřečtených příchozích SMS servisu (odznak v menu). SECURITY INVOKER – platí RLS.';

revoke all on function public.sms_neprectene_celkem(uuid) from public, anon;
grant execute on function public.sms_neprectene_celkem(uuid) to authenticated;
