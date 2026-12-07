-- Přidání oboru k existujícímu servisu (E3, docs/ONBOARDING_A_OBOROVE_SABLONY.md).
--
-- Klient spočítá náhled ze šablony a z configu, jak ho načetl
-- (supabase/functions/_shared/obory.ts: naplanujZmeny – jen přidává).
-- Uloží ho jen tehdy, když se config od načtení nezměnil: otisk (md5 textu
-- configu) musí sedět. Jinak chyba 40001 a klient náhled spočítá znovu.
-- Nic se tak nepřepíše změnou, kterou člověk v náhledu neviděl.
--
-- nastaveni_otisk(servis)            → config, otisk, klíče stavů
-- obor_pridat(servis, otisk, stavy, patch) → nový otisk
--
-- Jen vlastník a správce. Patch smí obsahovat jen klíče šablony; stavy se
-- jen vkládají (existující klíč se přeskočí, nic se nepřejmenuje).

create or replace function public.nastaveni_otisk(p_service_id uuid)
returns table (config jsonb, otisk text, klice_stavu text[])
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Nepřihlášený uživatel.' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.service_memberships m
    where m.service_id = p_service_id and m.user_id = auth.uid() and m.role in ('owner', 'admin')
  ) then
    raise exception 'Obor může přidat jen vlastník nebo správce servisu.' using errcode = '42501';
  end if;
  -- SECURITY DEFINER obchází RLS: pozastavený člen ani vlastník vypnutého
  -- servisu nesmí nastavení číst ani měnit (stejně jako politiky).
  if p_service_id = any ((select public.vypnute_servisy())::uuid[]) then
    raise exception 'Servis je vypnutý nebo je vaše členství pozastavené.' using errcode = '42501';
  end if;
  return query
    select coalesce(ss.config, '{}'::jsonb),
           md5(coalesce(ss.config, '{}'::jsonb)::text),
           coalesce((select array_agg(s.key order by s.order_index, s.key) from public.service_statuses s where s.service_id = p_service_id), '{}')
    from (select 1) x
    left join public.service_settings ss on ss.service_id = p_service_id;
end;
$$;

create or replace function public.obor_pridat(
  p_service_id uuid,
  p_otisk text,
  p_stavy jsonb,
  p_patch jsonb
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_config jsonb;
  v_klic text;
  v_stav jsonb;
  v_povolene text[] := array['typyZarizeni', 'typyUkonu', 'kontrolniSeznamy', 'deviceOptions', 'obory'];
  v_poradi int;
begin
  if auth.uid() is null then
    raise exception 'Nepřihlášený uživatel.' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.service_memberships m
    where m.service_id = p_service_id and m.user_id = auth.uid() and m.role in ('owner', 'admin')
  ) then
    raise exception 'Obor může přidat jen vlastník nebo správce servisu.' using errcode = '42501';
  end if;
  -- SECURITY DEFINER obchází RLS: pozastavený člen ani vlastník vypnutého
  -- servisu nesmí nastavení číst ani měnit (stejně jako politiky).
  if p_service_id = any ((select public.vypnute_servisy())::uuid[]) then
    raise exception 'Servis je vypnutý nebo je vaše členství pozastavené.' using errcode = '42501';
  end if;

  p_patch := coalesce(p_patch, '{}'::jsonb);
  p_stavy := coalesce(p_stavy, '[]'::jsonb);
  if jsonb_typeof(p_patch) <> 'object' or jsonb_typeof(p_stavy) <> 'array' then
    raise exception 'Neplatná data šablony.' using errcode = '22023';
  end if;
  for v_klic in select jsonb_object_keys(p_patch) loop
    if not v_klic = any(v_povolene) then
      raise exception 'Šablona nesmí měnit „%“.', v_klic using errcode = '22023';
    end if;
  end loop;
  if jsonb_array_length(p_stavy) > 30 or octet_length(p_patch::text) > 200000 then
    raise exception 'Šablona je příliš velká.' using errcode = '22023';
  end if;

  -- Jeden zápis šablony naráz; souběžné uložení configu jinou cestou
  -- odhalí otisk (řádek je zamčený for update).
  perform pg_advisory_xact_lock(hashtext('obor_pridat:' || p_service_id::text));
  select coalesce(ss.config, '{}'::jsonb) into v_config
  from public.service_settings ss where ss.service_id = p_service_id for update;
  v_config := coalesce(v_config, '{}'::jsonb);
  if md5(v_config::text) is distinct from p_otisk then
    raise exception 'Nastavení servisu se mezitím změnilo. Náhled se načte znovu.' using errcode = '40001';
  end if;

  select coalesce(max(order_index), -1) + 1 into v_poradi from public.service_statuses where service_id = p_service_id;
  for v_stav in select value from jsonb_array_elements(p_stavy) loop
    if coalesce(v_stav ->> 'key', '') !~ '^[a-z0-9_]{1,40}$' or char_length(coalesce(v_stav ->> 'label', '')) not between 1 and 60 then
      raise exception 'Neplatný stav v šabloně.' using errcode = '22023';
    end if;
    insert into public.service_statuses (service_id, key, label, bg, fg, is_final, order_index)
    values (p_service_id, v_stav ->> 'key', v_stav ->> 'label', nullif(v_stav ->> 'bg', ''), nullif(v_stav ->> 'fg', ''),
            coalesce((v_stav ->> 'isFinal')::boolean, false), v_poradi)
    on conflict (service_id, key) do nothing;
    if found then v_poradi := v_poradi + 1; end if;
  end loop;

  v_config := v_config || p_patch;
  insert into public.service_settings (service_id, config) values (p_service_id, v_config)
  on conflict (service_id) do update set config = excluded.config;
  return md5(v_config::text);
end;
$$;

revoke all on function public.nastaveni_otisk(uuid) from public, anon;
revoke all on function public.obor_pridat(uuid, text, jsonb, jsonb) from public, anon;
grant execute on function public.nastaveni_otisk(uuid) to authenticated;
grant execute on function public.obor_pridat(uuid, text, jsonb, jsonb) to authenticated;
