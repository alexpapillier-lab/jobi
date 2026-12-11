-- ════════════════════════════════════════════════════════════════════════
-- Další filtry seznamu zakázek: převzetí, odevzdání, stáří, čeká na díl,
-- technik, typ zařízení, záruka, faktura, firma, B2B zákazník
-- ════════════════════════════════════════════════════════════════════════
--
-- Filtry si každý zapíná v Nastavení → Rozhraní → Filtry a stránkování
-- (osobní předvolba) a vybírá je nad seznamem zakázek. Pravidla jsou
-- v src/pages/Orders/dalsiFiltry.ts; při serverovém stránkování
-- (docs/SERVEROVE_STRANKOVANI.md) je musí umět i server, proto:
--   * public.zakazka_odpovida_filtrum(tickets, jsonb) – kopie
--     odpovidaFiltrum(); druh předání přes public.druh_predani (stejné
--     pravidlo jako přiřazení firem), B2B jako public.firmy_je_b2b,
--     faktura = aktivní vazba v invoice_tickets (štítek faktury v seznamu),
--     čeká na díl = stav z cekaNaDilStavy (role stavů zná prohlížeč, jako
--     p_k_prevzeti) nebo díl na cestě (zakazkySDilemNaCeste ze stránky Dnes),
--   * zakazky_seznam dostal parametr p_filtry (poslední, výchozí null –
--     stará verze aplikace volá funkci beze změny); vyplněný = jen
--     zakázky, které filtrům odpovídají, bez reklamací (jako p_dlouho),
--   * řádek stránky nese navíc customer_id, customer_company,
--     handoff_method, handback_method a warranty_claim (SLOUPCE_SEZNAMU – filtr v prohlížeči
--     je potřebuje u každé zakázky).
-- zakazky_pocty se nemění: počty v záložkách a stavech filtry neovlivňují
-- (stejně jako „Dlouho ve stavu“).
--
-- Nic nového se neukládá a funkce je SECURITY INVOKER: vidí jen zakázky
-- a karty zákazníků, které přihlášenému dovolí RLS.

-- p_filtry: {"prevzeti": "osobne|posta|kuryr", "odevzdani": …,
--   "technik": uuid | "__nic", "typZarizeni": id | "__nic",
--   "firma": uuid | "__nic" (hlavní firma), "b2b": "ano" | "ne",
--   "stariPred": timestamptz (přijatá před), "zaruka": "ano" | "ne",
--   "faktura": "ano" | "ne", "cekaNaDil": "ano" | "ne",
--   "cekaNaDilStavy": [klíče stavů typu „Čeká na díl“]}.
-- Neznámé klíče se ignorují.
create or replace function public.zakazka_odpovida_filtrum(t public.tickets, p jsonb)
returns boolean
language sql
stable
security invoker
as $$
  select coalesce(p, '{}'::jsonb) = '{}'::jsonb or (
        (not (p ? 'prevzeti') or public.druh_predani(t.handoff_method) = p ->> 'prevzeti')
    and (not (p ? 'odevzdani') or public.druh_predani(t.handback_method) = p ->> 'odevzdani')
    and (not (p ? 'technik') or case when p ->> 'technik' = '__nic' then t.assigned_to is null
                                     else t.assigned_to is not null and t.assigned_to::text = p ->> 'technik' end)
    and (not (p ? 'typZarizeni') or case when p ->> 'typZarizeni' = '__nic' then coalesce(t.device_type, '') = ''
                                         else t.device_type is not distinct from p ->> 'typZarizeni' end)
    and (not (p ? 'firma') or case when p ->> 'firma' = '__nic' then t.firma_id is null
                                   else t.firma_id is not null and t.firma_id::text = p ->> 'firma' end)
    and (not (p ? 'b2b') or (p ->> 'b2b' = 'ano') = (
          public.zakaznik_je_b2b(false, t.customer_name, t.customer_company)
          or coalesce((select public.zakaznik_je_b2b(c.b2b, c.name, c.company)
                         from public.customers c where c.id = t.customer_id), false)))
    and (not (p ? 'stariPred') or t.created_at < (p ->> 'stariPred')::timestamptz)
    and (not (p ? 'zaruka') or coalesce(t.warranty_claim, false) = (p ->> 'zaruka' = 'ano'))
    and (not (p ? 'faktura') or exists (
          select 1 from public.invoice_tickets it where it.ticket_id = t.id and it.aktivni) = (p ->> 'faktura' = 'ano'))
    and (not (p ? 'cekaNaDil') or (
          coalesce(t.status in (select jsonb_array_elements_text(case when jsonb_typeof(p -> 'cekaNaDilStavy') = 'array'
                                                                       then p -> 'cekaNaDilStavy' else '[]'::jsonb end)), false)
          or exists (
            select 1 from public.inventory_purchase_order_items i
              join public.inventory_purchase_orders o on o.id = i.order_id
             where i.ticket_id = t.id and o.status in ('draft', 'ordered') and i.received_qty < i.qty)
        ) = (p ->> 'cekaNaDil' = 'ano'))
  )
$$;

comment on function public.zakazka_odpovida_filtrum(public.tickets, jsonb) is
  'Zakázka odpovídá dalším filtrům seznamu (p_filtry). Kopie odpovidaFiltrum() z src/pages/Orders/dalsiFiltry.ts; RLS přihlášeného.';

revoke all on function public.zakazka_odpovida_filtrum(public.tickets, jsonb) from public, anon;
grant execute on function public.zakazka_odpovida_filtrum(public.tickets, jsonb) to authenticated, service_role;

-- ────────────────────────────────────────────────────────────────────────
-- zakazky_seznam + p_filtry (tělo z 20261231160000, nové řádky „filtry“)
-- ────────────────────────────────────────────────────────────────────────
drop function if exists public.zakazky_seznam(uuid, uuid, text, text, text, text[], text, text[], text[], uuid, boolean, timestamptz, boolean, text, int, int, jsonb);

create or replace function public.zakazky_seznam(
  p_service uuid,
  p_pobocka uuid,
  p_skupina text,
  p_stav text,
  p_hledani text,
  p_znama text[],
  p_nahradni text,
  p_finalni text[],
  p_k_prevzeti text[],
  p_moje uuid,
  p_filtr_presunu boolean,
  p_hranice_terminu timestamptz,
  p_s_reklamacemi boolean,
  p_reklamace_podskupina text,
  p_offset int,
  p_limit int,
  p_dlouho jsonb default null,
  p_filtry jsonb default null
)
returns table (typ text, id uuid, radek jsonb, celkem bigint)
language sql
stable
security invoker
set search_path = public
as $$
  with hledam as (
    select regexp_replace(coalesce(p_hledani, ''), '^\s+|\s+$', '', 'g') <> '' as h
  ), zak as (
    select 'ticket'::text as typ, r.id, r.created_at, r.expected_completion_at
      from public.zakazky_seznam_pravidla(p_service, p_pobocka, p_hledani, p_znama, p_nahradni, p_finalni,
                                          p_k_prevzeti, p_moje, p_filtr_presunu, p_hranice_terminu) r
      cross join hledam
     where p_skupina <> 'reklamace'
       and r.hledani
       and (p_stav is null or r.st = p_stav)
       -- patriDoSkupiny
       and (p_skupina in ('presun', 'all') or hledam.h or not r.skryta)
       and case p_skupina
             when 'all' then true
             when 'final' then r.finalni
             when 'moje' then r.moje and not r.finalni
             when 'presun' then r.presun
             when 'termin' then r.termin
             else not r.finalni
           end
       -- dlouho: jen zakázky po limitu svého stavu
       and (p_dlouho is null or exists (
             select 1 from public.tickets t
              where t.id = r.id and public.zakazka_dlouho_ve_stavu(t.status, t.status_changed_at, p_dlouho)))
       -- filtry: převzetí, odevzdání, technik, typ zařízení, firma, B2B
       and (p_filtry is null or exists (
             select 1 from public.tickets t
              where t.id = r.id and public.zakazka_odpovida_filtrum(t, p_filtry)))
  ), rek as (
    select 'claim'::text as typ, c.id, c.created_at, null::timestamptz as expected_completion_at
      from public.zakazky_seznam_reklamace(p_service, p_pobocka, p_hledani, p_znama, p_nahradni, p_finalni) c
     where c.hledani
       -- dlouho: reklamace čas změny stavu nemají, s filtrem se neukazují
       and p_dlouho is null
       -- filtry: týkají se jen zakázek, s filtrem se reklamace neukazují
       and p_filtry is null
       and (
         -- záložka Reklamace (bez filtru stavu, jako dnes)
         (p_skupina = 'reklamace'
           and (coalesce(p_reklamace_podskupina, 'all') = 'all'
             or (p_reklamace_podskupina = 'final' and c.finalni)
             or (p_reklamace_podskupina = 'active' and not c.finalni)))
         -- míchání do Vše a Dokončené
         or (coalesce(p_s_reklamacemi, false) and p_skupina in ('all', 'final')
           and (p_stav is null or c.st = p_stav)
           and (p_skupina = 'all' or c.finalni))
       )
  ), vse as (
    select * from zak union all select * from rek
  ), stranka as (
    select v.typ, v.id, count(*) over () as celkem,
           row_number() over (order by
             case when p_skupina = 'termin' then v.expected_completion_at end asc,
             case when p_skupina = 'termin' then v.created_at end asc,
             -- při shodě termínu i přijetí zůstává pořadí od nejnovějších (stabilní řazení v prohlížeči)
             v.created_at desc,
             (v.typ = 'ticket') desc,
             v.id desc) as poradi
      from vse v
     order by poradi
    offset greatest(coalesce(p_offset, 0), 0)
     limit least(greatest(coalesce(p_limit, 50), 1), 500)
  )
  -- Řádek (sloupce SLOUPCE_SEZNAMU – hlídá serverovySeznam.test.ts) se sestaví jen pro stránku, ne pro
  -- všechny odpovídající – to byla polovina času u 100 000 zakázek.
  select s.typ, s.id,
         case when s.typ = 'ticket' then (
           select jsonb_build_object(
             'id', t.id, 'service_id', t.service_id, 'code', t.code, 'title', t.title, 'status', t.status,
             'notes', t.notes, 'customer_name', t.customer_name, 'customer_phone', t.customer_phone,
             'device_serial', t.device_serial, 'external_id', t.external_id,
             'performed_repairs', t.performed_repairs, 'discount_type', t.discount_type,
             'discount_value', t.discount_value, 'created_at', t.created_at, 'version', t.version,
             'branch_id', t.branch_id, 'firma_id', t.firma_id, 'assigned_to', t.assigned_to,
             'location_branch_id', t.location_branch_id, 'transit_shipment_id', t.transit_shipment_id,
             'updated_at', t.updated_at, 'expected_completion_at', t.expected_completion_at,
             'ukazka', t.ukazka, 'device_type', t.device_type, 'device_fields_hledani', t.device_fields_hledani,
             'status_changed_at', t.status_changed_at,
             'customer_id', t.customer_id, 'customer_company', t.customer_company,
             'handoff_method', t.handoff_method, 'handback_method', t.handback_method,
             'warranty_claim', t.warranty_claim)
             from public.tickets t where t.id = s.id)
         else (select to_jsonb(c) from public.warranty_claims c where c.id = s.id) end as radek,
         s.celkem
    from stranka s
   order by s.poradi
$$;

comment on function public.zakazky_seznam(uuid, uuid, text, text, text, text[], text, text[], text[], uuid, boolean, timestamptz, boolean, text, int, int, jsonb, jsonb) is
  'Stránka seznamu zakázek (server). Stejná pravidla jako src/pages/Orders/pravidlaSeznamu.ts; p_dlouho = jen zakázky po limitu stavu; p_filtry = další filtry (dalsiFiltry.ts). RLS přihlášeného.';

revoke all on function public.zakazky_seznam(uuid, uuid, text, text, text, text[], text, text[], text[], uuid, boolean, timestamptz, boolean, text, int, int, jsonb, jsonb) from public, anon;
grant execute on function public.zakazky_seznam(uuid, uuid, text, text, text, text[], text, text[], text[], uuid, boolean, timestamptz, boolean, text, int, int, jsonb, jsonb) to authenticated, service_role;
