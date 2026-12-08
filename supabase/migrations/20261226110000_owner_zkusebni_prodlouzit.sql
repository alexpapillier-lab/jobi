-- Owner 2.0 – prodloužení zkušebního období přímo (rozhodnutí majitele 8. 12. 2026)
-- ============================================================================
--
-- PROČ: nový admin dosud prodlužoval zkušební období tak, že zkušební nároky
-- přepsal na ruční výjimku do data. Servis pak v přehledech nevypadal jako
-- servis ve zkušebním období a automat fakturace počítal začátek fakturace
-- z původního services.zkusebni_do.
--
-- CO: owner_zkusebni_prodlouzit posune services.zkusebni_do a přepočte nároky
-- existující funkcí _jobi_naroky_prepocitej (zdroj zůstává „zkusebni“). Jen root
-- owner, jen prodloužení (ne zkrácení), jen budoucí datum, zápis do Owner Audit
-- Trail. Ruční výjimky, faktury, ceny ani platby se nemění.
--
-- ROLLBACK: drop function if exists public.owner_zkusebni_prodlouzit(uuid, timestamptz, text);

create or replace function public.owner_zkusebni_prodlouzit(p_service_id uuid, p_do timestamptz, p_duvod text default null)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pred timestamptz;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_do is null or p_do <= now() then
    raise exception 'Datum musí být v budoucnu.' using errcode = '22023';
  end if;
  select zkusebni_do into v_pred from public.services where id = p_service_id for update;
  if not found then
    raise exception 'Servis neexistuje.' using errcode = 'P0002';
  end if;
  if v_pred is null then
    raise exception 'Servis nemá zkušební období.' using errcode = '22023';
  end if;
  if p_do < v_pred then
    raise exception 'Nové datum je dřív než současný konec zkušebního období.' using errcode = '22023';
  end if;

  update public.services set zkusebni_do = p_do where id = p_service_id;
  perform public._jobi_naroky_prepocitej(p_service_id);
  perform public.owner_audit_zapis(p_service_id, 'narok.zkusebni_prodlouzeni',
    jsonb_build_object('zkusebniDo', v_pred), jsonb_build_object('zkusebniDo', p_do), p_duvod);
  return p_do;
end $$;
revoke all on function public.owner_zkusebni_prodlouzit(uuid, timestamptz, text) from public, anon;
grant execute on function public.owner_zkusebni_prodlouzit(uuid, timestamptz, text) to authenticated;
comment on function public.owner_zkusebni_prodlouzit(uuid, timestamptz, text) is
  'Owner 2.0: prodlouží services.zkusebni_do a přepočte nároky (zdroj zůstává zkusebni). Jen root owner, zapisuje audit.';
