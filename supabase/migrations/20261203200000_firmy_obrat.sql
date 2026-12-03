-- Více firem – obrat firem za kalendářní rok (hlídání limitu plátce DPH)
-- ============================================================================
--
-- Obrat firmy = vydané zakázky roku (koncový stav, ne storno, podle data
-- vydání – stejně jako tržba ve Statistikách; cena po slevě přes
-- provize_cena) + faktury bez zakázky (druh faktura, vystavené/zaplacené,
-- podle data vystavení) minus dobropisy k nim. firma_id null = hlavní firma.
--
-- Jen informace pro majitele: obrat mimo Jobi si doplní ručně v Nastavení
-- a skutečný výpočet obratu pro DPH dělá účetní.

create or replace function public.firmy_obrat(p_service_id uuid, p_rok integer)
returns table (firma_id uuid, obrat numeric, zakazek bigint, faktur bigint)
language sql
stable
security definer
set search_path = public
as $$
  with povoleno as (
    select public.is_owner_or_admin(p_service_id) as ok
  ),
  hranice as (
    select make_timestamptz(p_rok, 1, 1, 0, 0, 0, 'Europe/Prague') as od,
           make_timestamptz(p_rok + 1, 1, 1, 0, 0, 0, 'Europe/Prague') as do_
  ),
  zakazky as (
    select t.firma_id,
           public.provize_cena(t.performed_repairs, t.discount_type, t.discount_value, '{}'::text[]) as cena
      from public.tickets t
      join public.service_statuses st on st.service_id = t.service_id and st.key = t.status
      cross join hranice h
     where t.service_id = p_service_id
       and t.deleted_at is null
       and st.is_final
       and not public.stav_je_storno(st.key, st.label)
       and t.completed_at >= h.od and t.completed_at < h.do_
  ),
  faktury as (
    select i.firma_id,
           case when i.kind = 'credit_note' then -abs(coalesce(i.total, 0)) else coalesce(i.total, 0) end as cena
      from public.invoices i
      cross join hranice h
     where i.service_id = p_service_id
       and i.deleted_at is null
       and i.kind in ('invoice', 'credit_note')
       and i.status in ('issued', 'paid', 'overdue')
       and i.issue_date >= (p_rok::text || '-01-01')::date
       and i.issue_date < ((p_rok + 1)::text || '-01-01')::date
       -- Faktura za zakázku je už v obratu zakázky.
       and i.ticket_id is null
       and not exists (select 1 from public.invoice_tickets it where it.invoice_id = i.id)
  ),
  vse as (
    select firma_id, cena, 1 as z, 0 as f from zakazky
    union all
    select firma_id, cena, 0, 1 from faktury
  )
  select v.firma_id, round(sum(v.cena), 2), sum(v.z)::bigint, sum(v.f)::bigint
    from vse v, povoleno p
   where p.ok
   group by v.firma_id;
$$;

revoke all on function public.firmy_obrat(uuid, integer) from public, anon;
grant execute on function public.firmy_obrat(uuid, integer) to authenticated;
comment on function public.firmy_obrat(uuid, integer) is
  'Více firem: obrat firem servisu za kalendářní rok (vydané zakázky + faktury bez zakázky). Jen majitel a správce.';
