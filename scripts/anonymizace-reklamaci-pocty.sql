-- Kolika reklamací bez zakázky i karty zákazníka by se dotkla anonymizace.
-- Jen SELECT, jen počty. Funguje i před nasazením migrace 20270225130000;
-- pravidlo je stejné jako v anonymizace_kandidati_reklamace.
-- servis = pořadové číslo; NULL = součet za všechny servisy.
with servisy as (
  select s.id, row_number() over (order by s.id) as servis,
    case when jsonb_typeof(ss.config #> '{gdpr,anonymizacePoLetech}') = 'number'
          and (ss.config #>> '{gdpr,anonymizacePoLetech}')::numeric in (3, 4, 5, 6, 7, 8, 9, 10)
         then (ss.config #>> '{gdpr,anonymizacePoLetech}')::numeric::integer end as nastaveno
  from public.services s
  left join public.service_settings ss on ss.service_id = s.id
),
rekl as (
  select s.servis, s.nastaveno, coalesce(s.nastaveno, 5) as po_letech,
    exists (select 1 from public.gdpr_anonymizace_log l
            where l.service_id = s.id and l.zdroj = 'rucne' and l.po_letech <= s.nastaveno) as potvrzeno,
    extract(year from a.posledni at time zone 'Europe/Prague')::integer as rok,
    coalesce(nullif(w.status, ''), 'received') as stav,
    a.posledni < now() - make_interval(years => coalesce(s.nastaveno, 5)) as stara,
    w.converted_ticket_id is not null as prevedena,
    exists (select 1 from public.tickets t
            where t.id = w.converted_ticket_id and t.service_id = w.service_id
              and t.customer_name like 'Anonymizovaný zákazník%') as zakazka_hotova,
    w.converted_at is not null or exists (
      select 1 from public.service_statuses st
      where st.service_id = w.service_id and st.is_final
        and st.key = coalesce(nullif(w.status, ''), 'received')) as uzavrena,
    (nullif(btrim(w.customer_name), '') is not null and w.customer_name not like 'Anonymizovaný zákazník%')
      or nullif(btrim(w.customer_phone), '') is not null or nullif(btrim(w.customer_email), '') is not null
      or nullif(btrim(w.customer_address_street), '') is not null or nullif(btrim(w.customer_address_city), '') is not null
      or nullif(btrim(w.customer_address_zip), '') is not null or nullif(btrim(w.customer_info), '') is not null
      or nullif(btrim(w.device_passcode), '') is not null
      or (w.intake_photos is not null and w.intake_photos not in ('[]'::jsonb, 'null'::jsonb))
      or coalesce(jsonb_typeof(w.intake_consent) = 'object'
                  and w.intake_consent ?| array['signer_name', 'ip', 'user_agent', 'signature_url'], false) as ma_udaje
  from public.warranty_claims w
  join servisy s on s.id = w.service_id
  cross join lateral (
    select greatest(w.created_at, w.received_at, w.released_at, w.completed_at, w.converted_at) as posledni
  ) a
  where w.customer_id is null and w.source_ticket_id is null
),
zarazene as (
  select r.*,
    case
      when not r.ma_udaje then '7 nic k anonymizaci'
      when r.prevedena and not r.zakazka_hotova then '6 zůstává: převedená, čeká na svou zakázku'
      when not r.prevedena and not r.uzavrena then '4 zůstává: otevřená'
      when not r.stara then '5 zůstává: ve lhůtě'
      when r.nastaveno is null then '3 zůstává: servis má pravidlo vypnuté (počítáno 5 let)'
      when not r.potvrzeno then '2 čeká na ruční potvrzení správce servisu'
      else '1 anonymizovalo by se hned'
    end as vysledek
  from rekl r
)
select z.vysledek, z.servis, z.po_letech, z.rok as rok_posledni_aktivity, z.stav, count(*) as pocet
from zarazene z
group by grouping sets ((z.vysledek, z.servis, z.po_letech, z.rok, z.stav), (z.vysledek))
order by z.vysledek, z.servis nulls first, z.rok, z.stav;
