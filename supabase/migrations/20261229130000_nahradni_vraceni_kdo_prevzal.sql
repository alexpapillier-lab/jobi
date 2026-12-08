-- ============================================================================
-- Náhradní zařízení: při automatickém vrácení zapsat i to, kdo ho převzal
-- ============================================================================
--
-- PROČ: Detail náhradního zařízení (Nastavení → Zakázky → Náhradní zařízení)
-- ukazuje historii zápůjček: kdo zařízení půjčil a kdo ho převzal zpět.
-- Aplikace to do tickets.loaner zapisuje sama (pujcil/pujcilJmeno při
-- půjčení, prevzal/prevzalJmeno při ručním „Vráceno“). Automatické vrácení
-- při vydání (trigger z migrace 20261228093000) ale doplňoval jen datum.
--
-- Co se mění: tickets_zapujcka_vraceni_pri_vydani() navíc doplní
--   * loaner.prevzal      = auth.uid() – kdo zakázku vydal,
--   * loaner.prevzalJmeno = přezdívka z profiles (v okamžiku vydání; zůstane,
--                           i když člověk ze servisu odejde).
-- Když auth.uid() není (automatizace pod service_role), zůstane jen datum.
-- Prázdnou přezdívku nezapisuje – aplikace pak jméno dohledá podle id.
--
-- Pravidla, kdy se vrací, jsou beze změny (viz 20261228093000).
-- Jen CREATE OR REPLACE FUNCTION: žádná změna tabulek, žádné zámky na
-- tickets, trigger samotný se nepřevytváří. Stávající zakázky se nemění.
-- Zrcadlo pro klienta: doplnKdo / zapujckaPoVydani v src/lib/zapujcka.ts.
-- ============================================================================

create or replace function public.tickets_zapujcka_vraceni_pri_vydani()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg jsonb;
  v_kdo uuid;
  v_jmeno text;
begin
  if new.status is not distinct from old.status then
    return new;
  end if;
  -- Volající loaner změnil sám (ruční úprava ve stejném zápisu) – má přednost.
  if new.loaner is distinct from old.loaner then
    return new;
  end if;
  if new.loaner is null or jsonb_typeof(new.loaner) <> 'object' then
    return new;
  end if;
  if nullif(trim(coalesce(new.loaner ->> 'vraceno', '')), '') is not null then
    return new;
  end if;

  select ss.config into v_cfg
    from public.service_settings ss
   where ss.service_id = new.service_id;
  if coalesce(v_cfg -> 'nahradni_vratit_pri_vydani', 'false'::jsonb) <> 'true'::jsonb then
    return new;
  end if;

  if not public.stav_je_vydany(new.service_id, coalesce(nullif(new.status, ''), 'received'), null) then
    return new;
  end if;

  new.loaner := jsonb_set(
    new.loaner,
    '{vraceno}',
    to_jsonb(to_char((coalesce(new.completed_at, now()) at time zone 'Europe/Prague')::date, 'YYYY-MM-DD'))
  );

  -- Kdo zařízení převzal zpět: ten, kdo zakázku vydal.
  v_kdo := auth.uid();
  if v_kdo is not null then
    new.loaner := (new.loaner - 'prevzal' - 'prevzalJmeno') || jsonb_build_object('prevzal', v_kdo::text);
    select nullif(trim(p.nickname), '') into v_jmeno
      from public.profiles p
     where p.id = v_kdo;
    if v_jmeno is not null then
      new.loaner := new.loaner || jsonb_build_object('prevzalJmeno', v_jmeno);
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.tickets_zapujcka_vraceni_pri_vydani() from public, anon, authenticated;

comment on function public.tickets_zapujcka_vraceni_pri_vydani() is
  'Trigger: když má servis zapnuté config.nahradni_vratit_pri_vydani a zakázka přejde do vydaného stavu (stav_je_vydany), doplní loaner.vraceno = datum vydání a loaner.prevzal/prevzalJmeno = kdo vydal (auth.uid(), přezdívka z profiles). Ruční datum ani loaner změněný ve stejném zápisu nepřepíše. Zrcadlo zapujckaPoVydani v src/lib/zapujcka.ts.';
