-- ============================================================================
-- Náhradní zařízení: při vydání zakázky ho označit jako vrácené (volitelné)
-- ============================================================================
--
-- PROČ: Servis vydá opravené zařízení a zákazník při tom vrátí náhradní.
-- Datum vrácení (tickets.loaner.vraceno) se ale vyplňovalo jen ručně
-- tlačítkem „Vráceno“ v kartě náhradního zařízení. Když na to obsluha
-- zapomněla, zařízení dál „viselo u zákazníka“ a v seznamu náhradních
-- zařízení vypadalo půjčené.
--
-- Co se mění:
--   Nastavení → Zakázky → Náhradní zařízení má přepínač „Při vydání zakázky
--   označit náhradní zařízení jako vrácené“ (service_settings.config.
--   nahradni_vratit_pri_vydani, výchozí vypnuto). Když je zapnutý a zakázka
--   přejde do „vydaného“ stavu (stav_je_vydany: koncový, ne storno, ne
--   vráceno bez opravy – stejně jako žádost o recenzi a záruka na opravu),
--   trigger doplní loaner.vraceno = datum vydání (completed_at, pražský čas).
--
-- PROČ TRIGGER, NE KLIENT:
--   * Stav se mění na mnoha místech: detail a seznam zakázek, pokladna po
--     zaplacení, automatizace na serveru (automations-run), API. Trigger
--     pokryje všechna stejně, klient by musel každé zvlášť.
--   * Je to tentýž UPDATE jako změna stavu: `version` se zvedne jednou
--     (bump_tickets_version), historie zakázky (ticket_history_log) zapíše
--     jeden řádek se stavem i vrácením, nic se nemůže rozejít.
--   * Člen, který smí jen přepínat stav, nesmí z klienta měnit loaner
--     (enforce_ticket_basic_update_permissions). Hodnota doplněná triggerem
--     po kontrolách oprávnění (BEFORE triggery běží podle abecedy:
--     trg_enforce_* < trg_tickets_completed_at < trg_tickets_zapujcka_*)
--     žádné právo navíc nepotřebuje – stejně jako warranty_until.
--
-- Pravidla triggeru:
--   * Jen UPDATE se změnou stavu. Zakázka vložená rovnou jako vydaná se
--     neřeší (import, nikdo při tom nic nepůjčuje).
--   * Jen když zakázka má náhradní zařízení (loaner je objekt) a to ještě
--     nemá vyplněné vraceno. Ruční datum se nikdy nepřepíše.
--   * Volající, který loaner ve stejném zápisu změnil sám, má přednost.
--   * Návrat z vydaného stavu vrácení neruší (zařízení už servis má).
--
-- Stávající zakázky se zpětně nemění. RLS beze změny. Idempotentní.
-- Zrcadlo pro klienta a testy: zapujckaPoVydani v src/lib/zapujcka.ts.
-- ============================================================================

create or replace function public.tickets_zapujcka_vraceni_pri_vydani()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg jsonb;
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
  return new;
end;
$$;

revoke all on function public.tickets_zapujcka_vraceni_pri_vydani() from public, anon, authenticated;

comment on function public.tickets_zapujcka_vraceni_pri_vydani() is
  'Trigger: když má servis zapnuté config.nahradni_vratit_pri_vydani a zakázka přejde do vydaného stavu (stav_je_vydany), doplní loaner.vraceno = datum vydání. Ruční datum ani loaner změněný ve stejném zápisu nepřepíše. Zrcadlo zapujckaPoVydani v src/lib/zapujcka.ts.';

drop trigger if exists trg_tickets_zapujcka_vraceni on public.tickets;
create trigger trg_tickets_zapujcka_vraceni
  before update of status on public.tickets
  for each row execute function public.tickets_zapujcka_vraceni_pri_vydani();
