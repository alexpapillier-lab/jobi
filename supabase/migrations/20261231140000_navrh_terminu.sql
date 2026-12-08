-- ════════════════════════════════════════════════════════════════════════
-- Návrh termínu dokončení při příjmu zakázky (navrh_terminu_vzorky)
-- ════════════════════════════════════════════════════════════════════════
--
-- K čemu: v okně Nová zakázka se pod „Předpokládaný termín dokončení“ ukáže
-- nenápadný návrh „Obvykle hotovo do čt 11. 12. (medián 2 dny, 37 podobných
-- zakázek)“ s tlačítkem Použít. Výběr podobných zakázek, ořez extrémů,
-- medián a otevírací dny počítá klient (src/lib/navrhTerminu.ts); tahle
-- funkce jen vydá vzorky – dobu od přijetí do dokončení u dokončených
-- zakázek servisu za posledních 6 měsíců.
--
-- „Dokončeno“ = první přepnutí do stavu typu „Připraveno / Hotovo /
-- K vyzvednutí“ (podle ticket_history), jinak completed_at (přepnutí do
-- koncového stavu, plní trigger trg_tickets_completed_at). Bez toho by
-- do doby vstupovalo i čekání na zákazníka, než si zařízení vyzvedne.
--
-- Vynechá se: storno (stav_je_storno), ukázkové a smazané zakázky,
-- zakázky bez completed_at a s dokončením před přijetím (import).
--
-- SECURITY INVOKER: platí RLS na tickets a ticket_history, takže technik
-- omezený na pobočky dostane jen vzorky ze svých poboček a cizí servis
-- nic. Nevrací žádné údaje zákazníka – jen časy, typ, model a opravy.
-- Jen čte; nic nemění.

create or replace function public.navrh_terminu_vzorky(p_service_id uuid)
returns table (
  prijato timestamptz,
  hotovo timestamptz,
  typ text,
  model text,
  oprava_nazvy text[],
  oprava_id text[],
  pozadavek text
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with pripraveno as (
    -- Nekoncové stavy servisu, které znamenají „hotovo, čeká na vyzvednutí“.
    select s.key
      from public.service_statuses s
     where s.service_id = p_service_id
       and coalesce(s.is_final, false) = false
       and not public.stav_je_storno(s.key, s.label)
       and (s.key ~* '(ready|pickup|done|complet|finish)'
            or s.label ~* '(připrav|hotov|vyzved|dokonč)')
  ),
  dokoncene as (
    select t.*
      from public.tickets t
      join public.service_statuses st
        on st.service_id = t.service_id
       and st.key = coalesce(nullif(t.status, ''), 'received')
     where t.service_id = p_service_id
       and t.deleted_at is null
       and coalesce(t.ukazka, false) = false
       and st.is_final
       and not public.stav_je_storno(st.key, st.label)
       and t.completed_at is not null
       and t.completed_at >= now() - interval '6 months'
       and t.completed_at > t.created_at
     order by t.completed_at desc
     limit 3000
  )
  select
    d.created_at as prijato,
    coalesce(
      (select min(h.created_at)
         from public.ticket_history h
        where h.ticket_id = d.id
          and h.action = 'updated'
          and h.created_at > d.created_at
          and h.created_at <= d.completed_at
          and coalesce(h.details -> 'changes' -> 'status' ->> 'new', h.details ->> 'status_new')
              in (select p.key from pripraveno p)),
      d.completed_at
    ) as hotovo,
    d.device_type as typ,
    nullif(btrim(coalesce(d.title, '')), '') as model,
    coalesce(array(
      select distinct left(btrim(e ->> 'name'), 120)
        from jsonb_array_elements(case when jsonb_typeof(d.performed_repairs) = 'array' then d.performed_repairs else '[]'::jsonb end) e
       where coalesce(btrim(e ->> 'name'), '') <> ''
         and coalesce(e ->> 'type', '') <> 'hourly'
    ), '{}') as oprava_nazvy,
    coalesce(array(
      select distinct e ->> 'repairId'
        from jsonb_array_elements(case when jsonb_typeof(d.performed_repairs) = 'array' then d.performed_repairs else '[]'::jsonb end) e
       where coalesce(e ->> 'repairId', '') <> ''
    ), '{}') as oprava_id,
    left(split_part(coalesce(d.notes, ''), E'\n', 1), 200) as pozadavek
  from dokoncene d;
$$;

comment on function public.navrh_terminu_vzorky(uuid) is
  'Návrh termínu při příjmu: doba přijetí → dokončení u dokončených (ne storno) zakázek servisu za 6 měsíců. Výpočet mediánu v src/lib/navrhTerminu.ts. SECURITY INVOKER (RLS), jen čtení.';

revoke all on function public.navrh_terminu_vzorky(uuid) from public, anon;
grant execute on function public.navrh_terminu_vzorky(uuid) to authenticated, service_role;
