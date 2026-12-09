-- ════════════════════════════════════════════════════════════════════════
-- Zapomenuté zakázky: filtr „Dlouho ve stavu (N)“ v seznamu zakázek
-- ════════════════════════════════════════════════════════════════════════
--
-- Navazuje na 20261230100000_zakazka_ve_stavu_od.sql (tickets.status_changed_at)
-- a nastavení Dlouho ve stavu (src/lib/dniVeStavu.ts). Seznam zakázek ukáže
-- jen zakázky, které ve svém stavu leží déle, než servis pro ten stav nastavil.
--
-- Při serverovém stránkování (docs/SERVEROVE_STRANKOVANI.md) to musí umět
-- server, proto:
--   * zakazky_seznam   dostal parametr p_dlouho (stav → počet dní);
--                      vyplněný = jen zakázky po limitu, bez reklamací,
--   * zakazky_pocty    dostal stejný parametr; vyplněný = navíc klíč
--                      'dlouho' (počet ve zvolené záložce a stavu, bez hledání).
-- Parametr je poslední a má výchozí null, takže stará verze aplikace, která
-- ho neposílá, volá funkce beze změny (PostgREST hledá podle jmen parametrů).
-- Těla jsou kopie předchozích verzí (zakazky_seznam z 20261230100000,
-- zakazky_pocty z 20261228090000); nové řádky jsou označené „dlouho“.
--
-- Pravidlo je stejné jako dniVeStavu() v prohlížeči: stav zakázky (sloupec
-- status, ne náhradní stav) je v p_dlouho a od změny stavu uběhlo aspoň
-- tolik celých 24h dní. Čte se jen RLS přihlášeného (security invoker).

-- Pomocná: je zakázka po limitu svého stavu? Inline SQL funkce bez SET,
-- ať ji planner rozbalí do volajícího dotazu.
create or replace function public.zakazka_dlouho_ve_stavu(p_status text, p_od timestamptz, p_dlouho jsonb)
returns boolean
language sql
stable
security invoker
as $$
  select coalesce(
    p_status is not null
      and p_od is not null
      and jsonb_typeof(p_dlouho -> p_status) = 'number'
      and (p_dlouho ->> p_status)::numeric >= 1
      and p_od <= now() - make_interval(hours => 24 * least(floor((p_dlouho ->> p_status)::numeric), 365)::int),
    false)
$$;

comment on function public.zakazka_dlouho_ve_stavu(text, timestamptz, jsonb) is
  'Zakázka je ve stavu p_status od p_od aspoň tolik dní, kolik je u stavu v p_dlouho ({stav: dni}). Kopie dniVeStavu() z src/lib/dniVeStavu.ts.';

revoke all on function public.zakazka_dlouho_ve_stavu(text, timestamptz, jsonb) from public, anon;
grant execute on function public.zakazka_dlouho_ve_stavu(text, timestamptz, jsonb) to authenticated, service_role;

-- ────────────────────────────────────────────────────────────────────────
-- zakazky_seznam + p_dlouho
-- ────────────────────────────────────────────────────────────────────────
drop function if exists public.zakazky_seznam(uuid, uuid, text, text, text, text[], text, text[], text[], uuid, boolean, timestamptz, boolean, text, int, int);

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
  p_dlouho jsonb default null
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
  ), rek as (
    select 'claim'::text as typ, c.id, c.created_at, null::timestamptz as expected_completion_at
      from public.zakazky_seznam_reklamace(p_service, p_pobocka, p_hledani, p_znama, p_nahradni, p_finalni) c
     where c.hledani
       -- dlouho: reklamace čas změny stavu nemají, s filtrem se neukazují
       and p_dlouho is null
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
             'status_changed_at', t.status_changed_at)
             from public.tickets t where t.id = s.id)
         else (select to_jsonb(c) from public.warranty_claims c where c.id = s.id) end as radek,
         s.celkem
    from stranka s
   order by s.poradi
$$;

comment on function public.zakazky_seznam(uuid, uuid, text, text, text, text[], text, text[], text[], uuid, boolean, timestamptz, boolean, text, int, int, jsonb) is
  'Stránka seznamu zakázek (server). Stejná pravidla jako src/pages/Orders/pravidlaSeznamu.ts; p_dlouho = jen zakázky po limitu stavu. RLS přihlášeného.';

revoke all on function public.zakazky_seznam(uuid, uuid, text, text, text, text[], text, text[], text[], uuid, boolean, timestamptz, boolean, text, int, int, jsonb) from public, anon;
grant execute on function public.zakazky_seznam(uuid, uuid, text, text, text, text[], text, text[], text[], uuid, boolean, timestamptz, boolean, text, int, int, jsonb) to authenticated, service_role;

-- ────────────────────────────────────────────────────────────────────────
-- zakazky_pocty + p_dlouho (klíč 'dlouho')
-- ────────────────────────────────────────────────────────────────────────
drop function if exists public.zakazky_pocty(uuid, uuid, text, text, text, text[], text, text[], text[], uuid, boolean, timestamptz, boolean);

create or replace function public.zakazky_pocty(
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
  p_dlouho jsonb default null
)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with r as (
    select *
      from public.zakazky_seznam_pravidla(p_service, p_pobocka, null, p_znama, p_nahradni, p_finalni,
                                          p_k_prevzeti, p_moje, p_filtr_presunu, p_hranice_terminu)
  ), hledam as (
    select regexp_replace(coalesce(p_hledani, ''), '^\s+|\s+$', '', 'g') <> '' as h
  ), zs as (
    select r.* from r where p_stav is null or r.st = p_stav
  ), c as (
    select * from public.zakazky_seznam_reklamace(p_service, p_pobocka, null, p_znama, p_nahradni, p_finalni)
  ), cs as (
    select * from c where p_stav is null or c.st = p_stav
  ), ve_skupine as (
    select r.*
      from r cross join hledam
     where (p_skupina in ('presun', 'all') or hledam.h or not r.skryta)
       and case p_skupina
             when 'all' then true
             when 'final' then r.finalni
             when 'moje' then r.moje and not r.finalni
             when 'presun' then r.presun
             when 'termin' then r.termin
             else not r.finalni
           end
  ), stavy as (
    select st, count(*) as n from ve_skupine group by st
  )
  select jsonb_build_object(
    'all', (select count(*) filter (where not skryta) from zs)
           + case when coalesce(p_s_reklamacemi, false) then (select count(*) from cs) else 0 end,
    'active', (select count(*) filter (where not skryta and not finalni) from zs) + (select count(*) filter (where not finalni) from cs),
    'final', (select count(*) filter (where not skryta and finalni) from zs)
             + case when coalesce(p_s_reklamacemi, false) then (select count(*) filter (where finalni) from cs) else 0 end,
    'moje', (select count(*) filter (where not skryta and not finalni and moje) from zs),
    'presun', (select count(*) filter (where presun) from zs),
    'termin', (select count(*) filter (where not skryta and termin) from zs),
    'reklamace', (select count(*) from c),
    'stavy', coalesce((select jsonb_object_agg(st, n) from stavy), '{}'::jsonb)
  )
  -- dlouho: zakázky po limitu ve zvolené záložce a stavu (jako počet u filtru v prohlížeči)
  || case when p_dlouho is null then '{}'::jsonb else jsonb_build_object('dlouho', (
       select count(*) from ve_skupine v
        where (p_stav is null or v.st = p_stav)
          and exists (select 1 from public.tickets t
                       where t.id = v.id and public.zakazka_dlouho_ve_stavu(t.status, t.status_changed_at, p_dlouho)))) end
$$;

comment on function public.zakazky_pocty(uuid, uuid, text, text, text, text[], text, text[], text[], uuid, boolean, timestamptz, boolean, jsonb) is
  'Počty v záložkách seznamu zakázek a v nabídce stavů (server). Pravidla jako spoctiSkupiny; s p_dlouho i počet zakázek po limitu stavu. RLS přihlášeného.';

revoke all on function public.zakazky_pocty(uuid, uuid, text, text, text, text[], text, text[], text[], uuid, boolean, timestamptz, boolean, jsonb) from public, anon;
grant execute on function public.zakazky_pocty(uuid, uuid, text, text, text, text[], text, text[], text[], uuid, boolean, timestamptz, boolean, jsonb) to authenticated, service_role;
