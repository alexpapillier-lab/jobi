-- Typ zařízení a vlastní pole zakázky (E1 + E2 oborových šablon,
-- docs/ONBOARDING_A_OBOROVE_SABLONY.md, oddíl 8.2).
--
-- tickets.device_type    id typu z service_settings.config.typyZarizeni
-- tickets.device_fields  { poleId: { v, n, t, j?, neznamo? } }
--                        v = hodnota, n/t/j = název, typ a jednotka pole
--                        v době zápisu (historie a staré doklady nezávisí
--                        na pozdějším přejmenování nebo archivaci pole),
--                        neznamo = zákazník údaj nezná.
-- tickets.device_fields_hledani  text necitlivých hodnot pro hledání
--                        v seznamu, plní trigger (hesla a kódy nikdy).
--
-- Server ověřuje tvar a typ hodnot. Proti definici v nastavení ověřuje jen
-- ZMĚNĚNÉ hodnoty: stará zakázka s polem, které mezitím zmizelo, jde dál
-- upravovat. Povinná pole jen při založení a vždy je splní „zákazník neví“.
-- Zakázky bez typu (dnešní stav, API, portál, import) se nemění.

alter table public.tickets
  add column if not exists device_type text,
  add column if not exists device_fields jsonb not null default '{}'::jsonb,
  add column if not exists device_fields_hledani text;

alter table public.tickets drop constraint if exists tickets_device_fields_tvar;
alter table public.tickets add constraint tickets_device_fields_tvar check (
  jsonb_typeof(device_fields) = 'object' and octet_length(device_fields::text) <= 30000
);
alter table public.tickets drop constraint if exists tickets_device_type_tvar;
alter table public.tickets add constraint tickets_device_type_tvar check (
  device_type is null or device_type ~ '^[a-z0-9_]{1,64}$'
);

create or replace function public.tickets_pole_zarizeni()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_typy jsonb;
  v_typ jsonb;
  v_def jsonb;
  v_klic text;
  v_h jsonb;
  v_t text;
  v_v jsonb;
  v_text text;
  v_kdyz jsonb;
  v_podm jsonb;
  v_podm_text text;
  v_hledani text[] := '{}';
  v_typ_zmenen boolean;
begin
  if tg_op = 'UPDATE'
     and new.device_type is not distinct from old.device_type
     and new.device_fields is not distinct from old.device_fields then
    -- Text pro hledání plní jen databáze, klient ho nepřepíše.
    new.device_fields_hledani := old.device_fields_hledani;
    return new;
  end if;

  new.device_fields := coalesce(new.device_fields, '{}'::jsonb);
  if jsonb_typeof(new.device_fields) <> 'object' then
    raise exception 'Pole zařízení mají špatný tvar.' using errcode = '22023';
  end if;
  if (select count(*) from jsonb_object_keys(new.device_fields)) > 60 then
    raise exception 'Zakázka může mít nejvýš 60 polí zařízení.' using errcode = '22023';
  end if;

  select coalesce(ss.config -> 'typyZarizeni', '[]'::jsonb) into v_typy
  from public.service_settings ss where ss.service_id = new.service_id;
  if v_typy is null or jsonb_typeof(v_typy) <> 'array' then v_typy := '[]'::jsonb; end if;

  if new.device_type is not null then
    select t into v_typ from jsonb_array_elements(v_typy) t where t ->> 'id' = new.device_type limit 1;
  end if;

  v_typ_zmenen := tg_op = 'INSERT' or new.device_type is distinct from old.device_type;
  if v_typ_zmenen and new.device_type is not null then
    if v_typ is null then
      raise exception 'Typ zařízení „%“ v nastavení servisu neexistuje.', new.device_type using errcode = '22023';
    end if;
    if coalesce((v_typ ->> 'archivovano')::boolean, false) then
      raise exception 'Typ zařízení „%“ je archivovaný, vyberte jiný.', v_typ ->> 'nazev' using errcode = '22023';
    end if;
  end if;

  for v_klic, v_h in select key, value from jsonb_each(new.device_fields) loop
    if v_klic !~ '^[a-z0-9_]{1,64}$' or jsonb_typeof(v_h) <> 'object' then
      raise exception 'Pole zařízení mají špatný tvar.' using errcode = '22023';
    end if;
    v_t := v_h ->> 't';
    v_v := v_h -> 'v';
    if v_t is null or v_t not in ('text', 'cislo', 'datum', 'vyber', 'ano_ne')
       or jsonb_typeof(v_h -> 'n') is distinct from 'string' or char_length(v_h ->> 'n') not between 1 and 200
       or (v_h ? 'j' and (jsonb_typeof(v_h -> 'j') <> 'string' or char_length(v_h ->> 'j') > 20)) then
      raise exception 'Pole zařízení mají špatný tvar.' using errcode = '22023';
    end if;

    if coalesce((v_h ->> 'neznamo')::boolean, false) then
      if v_v is not null and jsonb_typeof(v_v) <> 'null' then
        raise exception 'Pole „%“: „zákazník neví“ nemůže mít hodnotu.', v_h ->> 'n' using errcode = '22023';
      end if;
    elsif v_t = 'cislo' and jsonb_typeof(v_v) is distinct from 'number' then
      raise exception 'Pole „%“ musí být číslo.', v_h ->> 'n' using errcode = '22023';
    elsif v_t = 'ano_ne' and jsonb_typeof(v_v) is distinct from 'boolean' then
      raise exception 'Pole „%“ musí být ano, nebo ne.', v_h ->> 'n' using errcode = '22023';
    elsif v_t in ('text', 'vyber', 'datum')
          and (jsonb_typeof(v_v) is distinct from 'string' or char_length(v_v #>> '{}') not between 1 and 500) then
      raise exception 'Pole „%“: zadejte text do 500 znaků.', v_h ->> 'n' using errcode = '22023';
    elsif v_t = 'datum' and (v_v #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'Pole „%“ musí být datum.', v_h ->> 'n' using errcode = '22023';
    end if;

    v_def := null;
    if v_typ is not null then
      select p into v_def from jsonb_array_elements(coalesce(v_typ -> 'pole', '[]'::jsonb)) p where p ->> 'id' = v_klic limit 1;
    end if;

    -- Proti nastavení jen nové a změněné hodnoty.
    if tg_op = 'INSERT' or v_typ_zmenen or (old.device_fields -> v_klic) is distinct from v_h then
      if v_def is null then
        raise exception 'Pole „%“ u tohoto typu zařízení neexistuje.', v_h ->> 'n' using errcode = '22023';
      end if;
      if coalesce((v_def ->> 'archivovano')::boolean, false) then
        raise exception 'Pole „%“ je archivované.', v_def ->> 'nazev' using errcode = '22023';
      end if;
      if v_def ->> 'typ' is distinct from v_t then
        raise exception 'Pole „%“ má v nastavení jiný typ, obnovte stránku.', v_def ->> 'nazev' using errcode = '22023';
      end if;
      if v_t = 'vyber' and not coalesce((v_h ->> 'neznamo')::boolean, false)
         and jsonb_typeof(v_def -> 'moznosti') = 'array' and jsonb_array_length(v_def -> 'moznosti') > 0
         and not (v_def -> 'moznosti') @> jsonb_build_array(v_v) then
        raise exception 'Pole „%“: vyberte z nabídky.', v_def ->> 'nazev' using errcode = '22023';
      end if;
    end if;

    -- Hledání: jen necitlivá pole se známou definicí a hodnotou.
    if v_def is not null and not coalesce((v_def ->> 'citlive')::boolean, false)
       and not coalesce((v_h ->> 'neznamo')::boolean, false) and v_t <> 'ano_ne' then
      v_hledani := v_hledani || (v_v #>> '{}');
    end if;
  end loop;

  -- Povinná pole: jen při založení zakázky s typem.
  if tg_op = 'INSERT' and v_typ is not null then
    for v_def in select p from jsonb_array_elements(coalesce(v_typ -> 'pole', '[]'::jsonb)) p loop
      continue when not coalesce((v_def ->> 'povinne')::boolean, false)
                 or coalesce((v_def ->> 'archivovano')::boolean, false);
      v_kdyz := v_def -> 'kdyz';
      if jsonb_typeof(v_kdyz) = 'object' then
        v_podm := new.device_fields -> (v_kdyz ->> 'pole') -> 'v';
        v_podm_text := case jsonb_typeof(v_podm)
          when 'boolean' then case when (v_podm #>> '{}')::boolean then 'ano' else 'ne' end
          when 'null' then null
          else v_podm #>> '{}' end;
        continue when v_podm_text is null or lower(btrim(v_podm_text)) <> lower(btrim(v_kdyz ->> 'je'));
      end if;
      v_h := new.device_fields -> (v_def ->> 'id');
      if v_h is null then
        raise exception 'Vyplňte pole „%“, nebo zaškrtněte „zákazník neví“.', v_def ->> 'nazev' using errcode = '23502';
      end if;
    end loop;
  end if;

  v_text := nullif(array_to_string(v_hledani, ' '), '');
  new.device_fields_hledani := left(v_text, 2000);
  return new;
end;
$$;

revoke all on function public.tickets_pole_zarizeni() from public, anon, authenticated;

drop trigger if exists tickets_pole_zarizeni on public.tickets;
create trigger tickets_pole_zarizeni
  before insert or update of device_type, device_fields, device_fields_hledani on public.tickets
  for each row execute function public.tickets_pole_zarizeni();

comment on column public.tickets.device_type is 'Typ zařízení (id z config.typyZarizeni), null = bez typu.';
comment on column public.tickets.device_fields is 'Vlastní pole zařízení: {poleId: {v, n, t, j?, neznamo?}} se snímkem názvu, typu a jednotky.';
comment on column public.tickets.device_fields_hledani is 'Necitlivé hodnoty vlastních polí pro hledání, plní trigger tickets_pole_zarizeni.';
