-- Zápis do pobočky hlídá i nový způsob omezení (service_memberships.branch_ids).
--
-- 20260913160000 zavedla množinu poboček člena a starý příznak branch_only při
-- jejím uložení maže. Kontrolu čtení převedla, kontrola zápisu ale dál četla
-- jen ten příznak – omezený člen tak směl přijmout či vydat díly a zahájit
-- inventuru i ve skladu pobočky, kterou nevidí. Práva funkce zůstávají.
create or replace function public.pobocka_povolena_zapis(p_service_id uuid, p_branch_id uuid)
returns boolean
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_role text;
  v_caps jsonb;
  v_home uuid;
  v_ids uuid[];
begin
  if auth.uid() is null then
    return true;
  end if;
  select role, capabilities, home_branch_id, branch_ids into v_role, v_caps, v_home, v_ids
    from public.service_memberships
   where service_id = p_service_id and user_id = auth.uid();
  if v_role is null then
    return false;
  end if;
  if v_role in ('owner', 'admin') then
    return true;
  end if;
  -- Množina poboček má přednost; řádek bez pobočky omezený člen nezapíše.
  if v_ids is not null then
    return p_branch_id is not null and p_branch_id = any(v_ids);
  end if;
  if coalesce(v_caps ->> 'branch_only', 'false') <> 'true' then
    return true;
  end if;
  -- Omezený člen zapisuje jen do své pobočky; bez domovské pobočky nezapisuje nikam.
  return v_home is not null and p_branch_id = v_home;
end;
$$;
