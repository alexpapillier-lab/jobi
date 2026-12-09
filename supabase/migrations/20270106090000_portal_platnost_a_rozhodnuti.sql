-- Zákaznický portál: platnost odkazu, zneplatnění odkazu a ochrana toho,
-- co zapisuje jen zákazník (revize portálu 9. 12. 2026, body B1 a B3).
--
-- B1 – PLATNOST ODKAZU
-- Sloupec `portal_token_expires_at` existuje od 20260912160000, ale nikdo
-- ho nenastavoval: odkaz z SMS platil navždy. Kdo se k němu dostal
-- (přeposlaná zpráva, prodaný telefon), viděl zařízení, ceny a fotky i po
-- letech. Teď:
--   - otevřená zakázka: bez omezení (zákazník musí vidět rozpracovanou opravu),
--   - uzavřená (koncový stav): 90 dní od uzavření; znovuotevření omezení zruší,
--   - staré uzavřené zakázky: 90 dní od uzavření, ale nejdřív 30 dní od
--     nasazení – zákazníci se na odkazy ještě můžou dívat,
--   - servis může odkaz zneplatnit a vytvořit nový (portal_zneplatnit_odkaz).
-- Vypršelý odkaz ukáže portál jako „Platnost odkazu vypršela“ s kontaktem
-- na servis (portal-ticket, kontaktPoVyprseni) – nic ze zakázky.
--
-- B3 – CO ZAPISUJE JEN ZÁKAZNÍK
-- Podpis převzetí (sloupce i obrázek ve složce signatures/) už servis
-- přepsat nemohl. Rozhodnutí o nabídce ano: člen týmu mohl nastavit
-- quote_status = 'approved' i s otiskem rozhodnutí, nebo po schválení
-- změnit částku – a zakázka by tvrdila, že zákazník souhlasil s něčím,
-- co nikdy neviděl. Teď přihlášený uživatel:
--   - nesmí nabídku označit za schválenou/zamítnutou ani zapsat čas a otisk
--     rozhodnutí (to dělá jen edge funkce portal-ticket pod service_role),
--   - nesmí rozhodnutou nabídku zrušit ani změnit; smí poslat novou
--     (quote_status → 'sent'), čímž se rozhodnutí vynuluje – doklad
--     o původním rozhodnutí zůstává v ticket_portal_events,
--   - nesmí zakázku rovnou založit s rozhodnutím nebo podpisem,
--   - do ticket_portal_events smí zapsat jen to, co posílá servis
--     (link_sent, quote_sent), a jen k zakázce svého servisu, kterou vidí.
--
-- Bez auth.uid() (service_role: portal-ticket, migrace) se nic nemění.

set local lock_timeout = '5s';

-- ────────────────────────────────────────────────────────────────────────
-- 1) Nový typ události: odkaz zneplatněn
-- ────────────────────────────────────────────────────────────────────────
alter table public.ticket_portal_events drop constraint if exists ticket_portal_events_type_check;
alter table public.ticket_portal_events add constraint ticket_portal_events_type_check
  check (type in (
    'opened', 'quote_approved', 'quote_rejected', 'signed', 'pickup_confirmed', 'link_sent', 'quote_sent',
    'link_revoked'
  ));

-- ────────────────────────────────────────────────────────────────────────
-- 2) Zápis událostí z aplikace: jen to, co posílá servis
-- ────────────────────────────────────────────────────────────────────────
drop policy if exists "ticket_portal_events_insert_service_members" on public.ticket_portal_events;
create policy "ticket_portal_events_insert_service_members"
  on public.ticket_portal_events
  for insert
  to authenticated
  with check (
    type in ('link_sent', 'quote_sent')
    and exists (
      select 1 from public.service_memberships m
      where m.service_id = ticket_portal_events.service_id and m.user_id = (select auth.uid())
    )
    -- Zakázka musí patřit témuž servisu a uživatel ji musí vidět (RLS
    -- tickets včetně poboček) – jinak by šla „událost“ přilepit k cizí zakázce.
    and exists (
      select 1 from public.tickets t
      where t.id = ticket_portal_events.ticket_id and t.service_id = ticket_portal_events.service_id
    )
  );

-- ────────────────────────────────────────────────────────────────────────
-- 3) Kontrola zápisu do tickets: rozhodnutí o nabídce a platnost odkazu
--    Tělo vychází z 20260907130000_audit2_opravneni.sql; přibyly bloky
--    „nabídka“ a platnost odkazu vedle portal_token.
-- ────────────────────────────────────────────────────────────────────────
create or replace function public.enforce_ticket_basic_update_permissions()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  c_volne constant text[] := array['status', 'completed_at', 'deleted_at', 'updated_at', 'version'];
  c_portal constant text[] := array['portal_last_opened_at', 'intake_signature_url', 'intake_signed_at'];
  -- Odkaz a jeho platnost: jen přes ensure_portal_token / portal_zneplatnit_odkaz
  -- (nastaví app.portal_token_ticket) a trigger trg_tickets_portal_platnost.
  c_odkaz constant text[] := array['portal_token', 'portal_token_expires_at'];
  j_old jsonb;
  j_new jsonb;
  k text;
  v_rozhodnuto boolean;
begin
  if tg_op <> 'UPDATE' or uid is null then
    return new;
  end if;

  j_old := to_jsonb(old);
  j_new := to_jsonb(new);

  foreach k in array c_portal loop
    if j_new -> k is distinct from j_old -> k then
      raise exception 'Sloupec % zapisuje jen zákaznický portál.', k using errcode = '42501';
    end if;
  end loop;

  if (new.portal_token is distinct from old.portal_token
      or new.portal_token_expires_at is distinct from old.portal_token_expires_at)
     and current_setting('app.portal_token_ticket', true) is distinct from new.id::text then
    raise exception 'Portálový odkaz a jeho platnost se mění jen přes ensure_portal_token a portal_zneplatnit_odkaz.' using errcode = '42501';
  end if;

  -- Nabídka: o schválení / zamítnutí rozhoduje jen zákazník v portálu.
  v_rozhodnuto := old.quote_status in ('approved', 'rejected');
  if new.quote_status is distinct from old.quote_status and new.quote_status in ('approved', 'rejected') then
    raise exception 'O cenové nabídce rozhoduje jen zákazník v portálu.' using errcode = '42501';
  end if;
  if (new.quote_decided_at is distinct from old.quote_decided_at and new.quote_decided_at is not null)
     or (new.quote_decision_meta is distinct from old.quote_decision_meta and new.quote_decision_meta is not null) then
    raise exception 'Čas a otisk rozhodnutí o nabídce zapisuje jen zákaznický portál.' using errcode = '42501';
  end if;
  if v_rozhodnuto and new.quote_status = 'none' then
    raise exception 'Nabídku, o které zákazník rozhodl, nejde zrušit. Můžete poslat novou.' using errcode = '42501';
  end if;
  if v_rozhodnuto and new.quote_status = old.quote_status and (
       new.quote_amount is distinct from old.quote_amount
       or new.quote_items is distinct from old.quote_items
       or new.quote_note is distinct from old.quote_note
       or new.quote_sent_at is distinct from old.quote_sent_at
       or new.quote_decided_at is distinct from old.quote_decided_at
       or new.quote_decision_meta is distinct from old.quote_decision_meta) then
    raise exception 'Nabídku, o které zákazník rozhodl, nejde změnit. Můžete poslat novou.' using errcode = '42501';
  end if;

  if (j_new - c_volne - c_portal - c_odkaz) = (j_old - c_volne - c_portal - c_odkaz) then
    return new;
  end if;

  if not public.has_capability(new.service_id, uid, 'can_manage_tickets_basic') then
    raise exception 'Not authorized: missing can_manage_tickets_basic for ticket updates' using errcode = '42501';
  end if;

  return new;
end;
$$;

-- ────────────────────────────────────────────────────────────────────────
-- 4) Založení zakázky: bez rozhodnutí o nabídce a bez podpisu z portálu
-- ────────────────────────────────────────────────────────────────────────
create or replace function public.tickets_portal_zapisy_pri_zalozeni()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if new.quote_status in ('approved', 'rejected')
     or new.quote_decided_at is not null
     or new.quote_decision_meta is not null
     or new.intake_signature_url is not null
     or new.intake_signed_at is not null then
    raise exception 'Rozhodnutí o nabídce a podpis převzetí zapisuje jen zákaznický portál.' using errcode = '42501';
  end if;
  if new.portal_token is not null or new.portal_token_expires_at is not null then
    raise exception 'Portálový odkaz se zakládá jen přes ensure_portal_token.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_tickets_portal_zapisy_pri_zalozeni on public.tickets;
create trigger trg_tickets_portal_zapisy_pri_zalozeni
  before insert on public.tickets
  for each row execute function public.tickets_portal_zapisy_pri_zalozeni();

-- ────────────────────────────────────────────────────────────────────────
-- 5) Platnost odkazu podle stavu
--    Název triggeru řadí abecedně ZA trg_enforce_ticket_basic_update_permissions
--    a trg_tickets_completed_at: kontrola oprávnění změnu platnosti nevidí
--    (technik, který smí jen přepínat stav, zakázku uzavře) a datum
--    uzavření už je nastavené.
-- ────────────────────────────────────────────────────────────────────────
create or replace function public.portal_platnost_po_uzavreni()
returns interval
language sql
immutable
as $$ select interval '90 days' $$;

comment on function public.portal_platnost_po_uzavreni() is
  'Jak dlouho po uzavření zakázky platí odkaz do zákaznického portálu.';

create or replace function public.tickets_portal_platnost()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_final boolean;
begin
  if new.status is not distinct from old.status then
    return new;
  end if;

  select coalesce(s.is_final, false) into v_final
  from public.service_statuses s
  where s.service_id = new.service_id
    and s.key = coalesce(nullif(new.status, ''), 'received')
  limit 1;

  if coalesce(v_final, false) then
    new.portal_token_expires_at := now() + public.portal_platnost_po_uzavreni();
  else
    -- Znovu otevřená zakázka: zákazník musí opravu zase sledovat.
    new.portal_token_expires_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_tickets_portal_platnost on public.tickets;
-- Jen změna stavu: zakázka založená rovnou uzavřená (import) odkaz nemá
-- a platnost jí nastaví až ensure_portal_token.
create trigger trg_tickets_portal_platnost
  before update of status on public.tickets
  for each row execute function public.tickets_portal_platnost();

-- ────────────────────────────────────────────────────────────────────────
-- 6) ensure_portal_token: nový odkaz u uzavřené zakázky dostane platnost;
--    vypršelý odkaz se nahradí novým (servis jinak pošle zákazníkovi odkaz,
--    který mu ukáže jen „Platnost vypršela“). Zbytek beze změny
--    (20260908180000_pobocka_dotazeni.sql).
-- ────────────────────────────────────────────────────────────────────────
create or replace function public.ensure_portal_token(p_ticket_id uuid)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_service_id uuid;
  v_token text;
  v_branch_id uuid;
  v_expires timestamptz;
  v_final boolean;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select t.service_id, t.portal_token, t.branch_id, t.portal_token_expires_at, coalesce(s.is_final, false)
    into v_service_id, v_token, v_branch_id, v_expires, v_final
  from public.tickets t
  left join public.service_statuses s
    on s.service_id = t.service_id and s.key = coalesce(nullif(t.status, ''), 'received')
  where t.id = p_ticket_id
    and t.deleted_at is null;

  if v_service_id is null then
    raise exception 'Zakázka nenalezena' using errcode = 'P0002';
  end if;

  if not exists (
    select 1 from public.service_memberships m
    where m.service_id = v_service_id and m.user_id = v_uid
  ) then
    raise exception 'Nemáte oprávnění k této zakázce' using errcode = '42501';
  end if;
  if not public.pobocka_povolena(v_service_id, v_branch_id) then
    raise exception 'Zakázka patří jiné pobočce' using errcode = '42501';
  end if;

  if v_token is not null and (v_expires is null or v_expires > now()) then
    return v_token;
  end if;

  perform set_config('app.portal_token_ticket', p_ticket_id::text, true);

  -- Kolize je při 192 bitech prakticky vyloučená, ale UNIQUE constraint
  -- ji stejně chytí – v tom případě zkusíme znovu.
  loop
    v_token := translate(
      rtrim(encode(gen_random_bytes(24), 'base64'), '='),
      '+/', '-_'
    );
    begin
      update public.tickets
         set portal_token = v_token,
             portal_token_expires_at = case when v_final then now() + public.portal_platnost_po_uzavreni() end
       where id = p_ticket_id
         and (portal_token is null or portal_token_expires_at <= now());
      exit;
    exception when unique_violation then
      null; -- zkusit jiný token
    end;
  end loop;

  -- Pokud mezitím token založil kolega (souběh), vrátíme ten jeho.
  select portal_token into v_token from public.tickets where id = p_ticket_id;
  return v_token;
end;
$$;

revoke all on function public.ensure_portal_token(uuid) from public, anon;
grant execute on function public.ensure_portal_token(uuid) to authenticated, service_role;

-- ────────────────────────────────────────────────────────────────────────
-- 7) Zneplatnit odkaz a vytvořit nový
--    Pro případ, kdy se odkaz dostal ke komu nemá (přeposlaná SMS, prodaný
--    telefon). Starý token zmizí, portál na něj odpoví „Odkaz není platný“.
--    Smí člen s „Úpravy zakázek“, který zakázku vidí (pobočka).
-- ────────────────────────────────────────────────────────────────────────
create or replace function public.portal_zneplatnit_odkaz(p_ticket_id uuid)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_service_id uuid;
  v_branch_id uuid;
  v_final boolean;
  v_token text;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select t.service_id, t.branch_id, coalesce(s.is_final, false)
    into v_service_id, v_branch_id, v_final
  from public.tickets t
  left join public.service_statuses s
    on s.service_id = t.service_id and s.key = coalesce(nullif(t.status, ''), 'received')
  where t.id = p_ticket_id
    and t.deleted_at is null;

  if v_service_id is null then
    raise exception 'Zakázka nenalezena' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from public.service_memberships m
    where m.service_id = v_service_id and m.user_id = v_uid
  ) then
    raise exception 'Nemáte oprávnění k této zakázce' using errcode = '42501';
  end if;
  if not public.pobocka_povolena(v_service_id, v_branch_id) then
    raise exception 'Zakázka patří jiné pobočce' using errcode = '42501';
  end if;
  if not public.has_capability(v_service_id, v_uid, 'can_manage_tickets_basic') then
    raise exception 'Odkaz může zneplatnit jen člen s oprávněním upravovat zakázky.' using errcode = '42501';
  end if;

  perform set_config('app.portal_token_ticket', p_ticket_id::text, true);

  loop
    v_token := translate(
      rtrim(encode(gen_random_bytes(24), 'base64'), '='),
      '+/', '-_'
    );
    begin
      update public.tickets
         set portal_token = v_token,
             portal_token_expires_at = case when v_final then now() + public.portal_platnost_po_uzavreni() end
       where id = p_ticket_id;
      exit;
    exception when unique_violation then
      null;
    end;
  end loop;

  -- Bez hodnot tokenů: událost čte celý tým a starý odkaz už nic neotevře.
  insert into public.ticket_portal_events (ticket_id, service_id, type, meta)
  values (p_ticket_id, v_service_id, 'link_revoked', jsonb_build_object('by', v_uid));

  return v_token;
end;
$$;

revoke all on function public.portal_zneplatnit_odkaz(uuid) from public, anon;
grant execute on function public.portal_zneplatnit_odkaz(uuid) to authenticated, service_role;

comment on function public.portal_zneplatnit_odkaz(uuid) is
  'Zneplatní odkaz do zákaznického portálu a vrátí nový. Člen s can_manage_tickets_basic, který zakázku vidí; zapíše událost link_revoked.';

-- ────────────────────────────────────────────────────────────────────────
-- 8) Historie zakázky bez platnosti odkazu
--    Kopie 20260908180000_pobocka_dotazeni.sql (bod 4); v c_skip přibyl
--    jen 'portal_token_expires_at'.
-- ────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.ticket_history_log()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_action text;
  v_details jsonb := '{}'::jsonb;
  v_changes jsonb := '{}'::jsonb;
  v_old jsonb;
  v_new jsonb;
  v_key text;
  c_skip constant text[] := array[
    'id', 'service_id', 'code', 'created_at', 'updated_at', 'version', 'deleted_at',
    'portal_token', 'portal_last_opened_at', 'discount_type', 'discount_value',
    -- Kód k odemknutí zařízení a podpis do historie nepatří: zůstaly by tam i po smazání ze zakázky.
    'device_passcode', 'intake_signature_url',
    -- Platnost odkazu se mění sama se stavem (trg_tickets_portal_platnost) – šum.
    'portal_token_expires_at'
  ];
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_action := 'created';
    v_details := jsonb_build_object('title', COALESCE(NEW.title, ''), 'changes', '{}'::jsonb);
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
      v_action := 'deleted';
    ELSIF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL THEN
      v_action := 'restored';
    ELSE
      v_action := 'updated';
      v_old := to_jsonb(OLD);
      v_new := to_jsonb(NEW);
      FOR v_key IN SELECT jsonb_object_keys(v_new) LOOP
        IF v_key = ANY (c_skip) THEN
          CONTINUE;
        END IF;
        IF v_old -> v_key IS DISTINCT FROM v_new -> v_key THEN
          IF v_key = 'performed_repairs' THEN
            v_changes := v_changes || jsonb_build_object(v_key, jsonb_build_object(
              'old', COALESCE(v_old -> v_key, '[]'::jsonb), 'new', COALESCE(v_new -> v_key, '[]'::jsonb)));
          ELSE
            v_changes := v_changes || jsonb_build_object(v_key, jsonb_build_object('old', v_old -> v_key, 'new', v_new -> v_key));
          END IF;
        END IF;
      END LOOP;
      IF OLD.discount_type IS DISTINCT FROM NEW.discount_type OR OLD.discount_value IS DISTINCT FROM NEW.discount_value THEN
        v_changes := v_changes || jsonb_build_object('discount', jsonb_build_object(
          'old', jsonb_build_object('type', to_jsonb(OLD.discount_type), 'value', to_jsonb(OLD.discount_value)),
          'new', jsonb_build_object('type', to_jsonb(NEW.discount_type), 'value', to_jsonb(NEW.discount_value))));
      END IF;
      -- Nic, co by člověka zajímalo (jen updated_at, version, portál) – bez záznamu.
      IF v_changes = '{}'::jsonb THEN
        RETURN NEW;
      END IF;
      v_details := jsonb_build_object('changes', v_changes);
    END IF;
  ELSE
    RETURN NULL;
  END IF;

  INSERT INTO public.ticket_history (ticket_id, service_id, action, changed_by, details)
  VALUES (NEW.id, NEW.service_id, v_action, auth.uid(), v_details);
  RETURN COALESCE(NEW, OLD);
END;
$$;

-- ────────────────────────────────────────────────────────────────────────
-- 9) Jednorázově: platnost odkazů u už uzavřených zakázek
--    90 dní od uzavření, nejdřív ale 30 dní od nasazení. Jen zakázky
--    s odkazem a bez nastavené platnosti – opakované spuštění nic nemění.
--    Uživatelské triggery vypnuté (stejně jako 20261230100000): doplnění
--    nesmí posunout updated_at, verzi ani zapsat řádek do historie.
-- ────────────────────────────────────────────────────────────────────────
alter table public.tickets disable trigger user;

update public.tickets t
   set portal_token_expires_at = greatest(
         coalesce(t.completed_at, t.status_changed_at, t.updated_at, t.created_at) + public.portal_platnost_po_uzavreni(),
         now() + interval '30 days')
  from public.service_statuses s
 where s.service_id = t.service_id
   and s.key = coalesce(nullif(t.status, ''), 'received')
   and s.is_final
   and t.portal_token is not null
   and t.portal_token_expires_at is null;

alter table public.tickets enable trigger user;

comment on column public.tickets.portal_token_expires_at is
  'Do kdy platí odkaz do zákaznického portálu. NULL = bez omezení (otevřená zakázka). '
  'Nastavuje trigger trg_tickets_portal_platnost (90 dní po uzavření), ensure_portal_token '
  'a portal_zneplatnit_odkaz; servis ho přímo nezapisuje.';
