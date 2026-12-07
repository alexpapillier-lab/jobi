-- ROLLBACK migrací 20261208100000_vynucovani_tarifu + 20261208110000_tarify_doplneni
-- Vygenerováno scripts/rollback-tarify-generuj.py z katalogu lokálních DB. NESPOUŠTĚT bez schválení.
-- Vrací funkce, politiky RLS, triggery, práva funkcí a cron. Tabulky, sloupce a data zůstávají
-- (nové sloupce mají bezpečné výchozí hodnoty a staré funkce je ignorují).
-- Edge funkce a web vraťte na předchozí verzi PŘED spuštěním (nové volají RPC, které tu zmizí).
begin;
set local lock_timeout = '10s';

-- 1. Plánovač
do $$ begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobname) from cron.job where jobname in ('jobi-naroky-prepocet', 'jobi-uloziste-spotreba');
  end if;
end $$;

-- 2. Triggery
drop trigger if exists "trg_brana_zapisu" on api_tokens;
drop trigger if exists "trg_brana_zapisu" on api_webhook_doruceni;
drop trigger if exists "trg_brana_zapisu" on api_webhooky;
drop trigger if exists "trg_brana_zapisu" on automation_rules;
drop trigger if exists "trg_brana_zapisu" on automation_runs;
drop trigger if exists "trg_brana_zapisu" on automation_schedule;
drop trigger if exists "trg_brana_zapisu" on bookings;
drop trigger if exists "trg_brana_zapisu" on branches;
drop trigger if exists "trg_branches_enforce_quota" on branches;
drop trigger if exists "trg_branches_vychozi_nepozastavit" on branches;
drop trigger if exists "trg_brana_zapisu" on capture_tokens;
drop trigger if exists "trg_brana_zapisu" on chat_messages;
drop trigger if exists "trg_brana_zapisu" on customer_history;
drop trigger if exists "trg_brana_zapisu" on customers;
drop trigger if exists "trg_brana_zapisu" on device_brands;
drop trigger if exists "trg_brana_zapisu" on device_categories;
drop trigger if exists "trg_brana_zapisu" on device_models;
drop trigger if exists "trg_brana_zapisu" on document_profiles;
drop trigger if exists "trg_brana_zapisu" on firmy;
drop trigger if exists "trg_brana_zapisu" on gdpr_anonymizace_log;
drop trigger if exists "trg_brana_zapisu" on inventory_product_categories;
drop trigger if exists "trg_brana_zapisu" on inventory_products;
drop trigger if exists "trg_brana_zapisu" on inventory_purchase_orders;
drop trigger if exists "trg_brana_zapisu" on inventory_reservations;
drop trigger if exists "trg_brana_zapisu" on inventory_stock;
drop trigger if exists "trg_brana_zapisu" on inventory_stocktake_items;
drop trigger if exists "trg_brana_zapisu" on inventory_stocktakes;
drop trigger if exists "trg_brana_zapisu" on inventory_suppliers;
drop trigger if exists "trg_brana_zapisu" on inventory_warehouses;
drop trigger if exists "trg_brana_zapisu" on invoice_series;
drop trigger if exists "trg_brana_zapisu" on invoice_tickets;
drop trigger if exists "trg_brana_zapisu" on invoices;
drop trigger if exists "trg_pobocka_neni_pozastavena" on invoices;
drop trigger if exists "trg_jobi_tolerance_zmenena" on jobi_fakturace;
drop trigger if exists "trg_brana_zapisu" on kontakty_pristupy;
drop trigger if exists "trg_brana_zapisu" on odmeny_auto_schvaleni;
drop trigger if exists "trg_brana_zapisu" on odmeny_rucni;
drop trigger if exists "trg_brana_zapisu" on odmeny_upravy;
drop trigger if exists "trg_brana_zapisu" on odmeny_vyplaty;
drop trigger if exists "trg_brana_zapisu" on pokladna_pohyby;
drop trigger if exists "trg_brana_zapisu" on pokladna_uzaverky;
drop trigger if exists "trg_brana_zapisu" on pokladny;
drop trigger if exists "trg_brana_zapisu" on preprava_dpd;
drop trigger if exists "trg_brana_zapisu" on repairs;
drop trigger if exists "trg_brana_zapisu" on service_document_settings;
drop trigger if exists "trg_brana_zapisu" on service_document_templates;
drop trigger if exists "trg_brana_zapisu" on service_integrations;
drop trigger if exists "trg_brana_zapisu" on service_invites;
drop trigger if exists "trg_brana_zapisu" on service_memberships;
drop trigger if exists "trg_members_enforce_quota" on service_memberships;
drop trigger if exists "trg_brana_zapisu" on service_phone_numbers;
drop trigger if exists "trg_brana_zapisu" on service_settings;
drop trigger if exists "trg_brana_zapisu" on service_statuses;
drop trigger if exists "trg_brana_zapisu" on sms_automations;
drop trigger if exists "trg_brana_zapisu" on sms_conversations;
drop trigger if exists "trg_brana_zapisu" on ticket_code_counters;
drop trigger if exists "trg_brana_zapisu" on ticket_comments;
drop trigger if exists "trg_brana_zapisu" on ticket_documents;
drop trigger if exists "trg_brana_zapisu" on ticket_history;
drop trigger if exists "trg_brana_zapisu" on ticket_portal_events;
drop trigger if exists "trg_brana_zapisu" on ticket_shipment_dpd;
drop trigger if exists "trg_brana_zapisu" on ticket_shipments;
drop trigger if exists "trg_zasilka_jen_s_pobockami" on ticket_shipments;
drop trigger if exists "trg_brana_zapisu" on ticket_work_sessions;
drop trigger if exists "trg_brana_zapisu" on tickets;
drop trigger if exists "trg_pobocka_neni_pozastavena" on tickets;
drop trigger if exists "trg_brana_zapisu" on warranty_claim_code_counters;
drop trigger if exists "trg_brana_zapisu" on warranty_claim_history;
drop trigger if exists "trg_brana_zapisu" on warranty_claims;
drop trigger if exists "trg_pobocka_neni_pozastavena" on warranty_claims;
drop trigger if exists "trg_brana_zapisu" on web_objednavky;
drop trigger if exists "trg_brana_zapisu" on zadosti_o_recenzi;
CREATE TRIGGER trg_branches_enforce_quota BEFORE INSERT ON public.branches FOR EACH ROW EXECUTE FUNCTION branches_enforce_quota();
CREATE TRIGGER trg_members_enforce_quota BEFORE INSERT ON public.service_memberships FOR EACH ROW EXECUTE FUNCTION members_enforce_quota();

-- 3. Politiky RLS
drop policy if exists "automation_runs_jen_zapnuty_servis" on "public"."automation_runs";
drop policy if exists "automation_schedule_jen_zapnuty_servis" on "public"."automation_schedule";
drop policy if exists "chat_reactions_jen_s_pristupem_mazani" on "public"."chat_reactions";
drop policy if exists "chat_reactions_jen_s_pristupem_vlozeni" on "public"."chat_reactions";
drop policy if exists "chat_reactions_jen_zapnuty_servis" on "public"."chat_reactions";
drop policy if exists "chat_reads_jen_zapnuty_servis" on "public"."chat_reads";
drop policy if exists "gdpr_anonymizace_log_jen_zapnuty_servis" on "public"."gdpr_anonymizace_log";
drop policy if exists "inventory_purchase_order_items_jen_s_pristupem_mazani" on "public"."inventory_purchase_order_items";
drop policy if exists "inventory_purchase_order_items_jen_s_pristupem_vlozeni" on "public"."inventory_purchase_order_items";
drop policy if exists "inventory_purchase_order_items_jen_s_pristupem_zmena" on "public"."inventory_purchase_order_items";
drop policy if exists "inventory_purchase_order_items_jen_zapnuty_servis" on "public"."inventory_purchase_order_items";
drop policy if exists "kontakty_pristupy_jen_zapnuty_servis" on "public"."kontakty_pristupy";
drop policy if exists "naroky_prevody_root" on "public"."naroky_prevody";
drop policy if exists "preprava_dpd_jen_zapnuty_servis" on "public"."preprava_dpd";
drop policy if exists "service_invites_jen_zapnuty_servis" on "public"."service_invites";
drop policy if exists "sms_messages_jen_s_pristupem_mazani" on "public"."sms_messages";
drop policy if exists "sms_messages_jen_s_pristupem_vlozeni" on "public"."sms_messages";
drop policy if exists "sms_messages_jen_s_pristupem_zmena" on "public"."sms_messages";
drop policy if exists "sms_messages_jen_zapnuty_servis" on "public"."sms_messages";
drop policy if exists "statistiky_report_odeslani_jen_zapnuty_servis" on "public"."statistiky_report_odeslani";
drop policy if exists "ticket_history_jen_zapnuty_servis" on "public"."ticket_history";
drop policy if exists "ticket_portal_events_jen_zapnuty_servis" on "public"."ticket_portal_events";
drop policy if exists "ticket_shipment_dpd_jen_zapnuty_servis" on "public"."ticket_shipment_dpd";
drop policy if exists "ticket_shipment_items_jen_s_pristupem_mazani" on "public"."ticket_shipment_items";
drop policy if exists "ticket_shipment_items_jen_s_pristupem_vlozeni" on "public"."ticket_shipment_items";
drop policy if exists "ticket_shipment_items_jen_s_pristupem_zmena" on "public"."ticket_shipment_items";
drop policy if exists "ticket_shipment_items_jen_zapnuty_servis" on "public"."ticket_shipment_items";
drop policy if exists "uloziste_spotreba_root" on "public"."uloziste_spotreba";
drop policy if exists "warranty_claim_history_jen_zapnuty_servis" on "public"."warranty_claim_history";
drop policy if exists "zadosti_o_recenzi_jen_zapnuty_servis" on "public"."zadosti_o_recenzi";
drop policy if exists "uloziste_jen_s_pristupem_mazani" on "storage"."objects";
drop policy if exists "uloziste_jen_s_pristupem_vlozeni" on "storage"."objects";
drop policy if exists "uloziste_jen_s_pristupem_zmena" on "storage"."objects";
drop policy if exists "uloziste_jen_zapnuty_servis" on "storage"."objects";

-- 4. Funkce v původní podobě
CREATE OR REPLACE FUNCTION public.branches_enforce_quota()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_count integer;
  v_limit integer;
begin
  select count(*) into v_count from public.branches where service_id = new.service_id;
  -- První (výchozí) pobočku zakládá databáze sama při vzniku servisu – tu nikdy neblokovat.
  if v_count = 0 then
    return new;
  end if;
  v_limit := public.branches_allowed(new.service_id);
  if v_count >= v_limit then
    if v_limit <= 1 then
      raise exception 'Servis nemá zaplacený modul Pobočky, další pobočku nelze přidat.'
        using errcode = 'check_violation';
    else
      raise exception 'Servis má zaplacené pobočky v počtu %. Další pobočku nelze přidat.', v_limit
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION public.invites_enforce_quota()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_seats integer;
  v_limit integer;
begin
  -- Opakovaná pozvánka na stejný e-mail (invite_create dělá upsert) místo nezabírá.
  if exists (select 1 from public.service_invites i
              where i.service_id = new.service_id and i.email = new.email) then
    return new;
  end if;
  v_limit := public.members_allowed(new.service_id);
  v_seats := public.service_seat_count(new.service_id);
  if v_seats >= v_limit then
    if v_limit <= 1 then
      raise exception 'Tarif je pro jednoho člena. Další členy umí Business a vyšší.'
        using errcode = 'check_violation';
    else
      raise exception 'Tarif umožňuje nejvýš % členů (včetně čekajících pozvánek). Další členy umí vyšší tarif.', v_limit
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION public.jobi_faktura_nastav_stav(p_id uuid, p_stav text, p_datum date DEFAULT NULL::date)
 RETURNS jobi_faktury
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r public.jobi_faktury;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  select * into r from public.jobi_faktury where id = p_id for update;
  if r.id is null then
    raise exception 'Faktura neexistuje.';
  end if;
  if r.stav = 'stornovana' then
    raise exception 'Stornovaná faktura se nemění.';
  end if;

  if p_stav = 'zaplacena' then
    update public.jobi_faktury
       set stav = 'zaplacena', zaplaceno = coalesce(p_datum, (now() at time zone 'Europe/Prague')::date)
     where id = p_id returning * into r;
    if r.service_id is not null then
      insert into public.platby (service_id, obdobi, castka, zaplaceno_at, poznamka, created_by)
      values (r.service_id, r.obdobi, r.castka, r.zaplaceno::timestamp at time zone 'Europe/Prague', 'Faktura ' || r.cislo, auth.uid())
      on conflict (service_id, obdobi) do update
        set castka = excluded.castka, zaplaceno_at = excluded.zaplaceno_at, poznamka = excluded.poznamka;
    end if;
  elsif p_stav = 'nezaplacena' then
    if r.stav <> 'zaplacena' then
      return r;
    end if;
    update public.jobi_faktury
       set stav = case when odeslano_at is not null then 'odeslana' else 'vystavena' end, zaplaceno = null
     where id = p_id returning * into r;
    if r.service_id is not null then
      delete from public.platby where service_id = r.service_id and obdobi = r.obdobi and poznamka = 'Faktura ' || r.cislo;
    end if;
  elsif p_stav = 'stornovana' then
    if r.stav = 'zaplacena' then
      raise exception 'Zaplacenou fakturu nejde stornovat – nejdřív zrušte „zaplaceno“.';
    end if;
    update public.jobi_faktury set stav = 'stornovana' where id = p_id returning * into r;
  else
    raise exception 'Neznámý stav %.', p_stav;
  end if;
  return r;
end;
$function$;
CREATE OR REPLACE FUNCTION public.jobi_faktura_vystav(p_service_id uuid, p_obdobi text)
 RETURNS jobi_faktury
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_dnes date := (now() at time zone 'Europe/Prague')::date;
  n public.platby_nastaveni%rowtype;
  f public.jobi_fakturace%rowtype;
  v_servis record;
  v_cd jsonb;
  v_ucet text;
  v_rok integer;
  v_poradi integer;
  v_popis text;
  v_doplnky text[] := array[]::text[];
  v_email text;
  v_mesicu integer;
  v_castka numeric;
  v_konec timestamptz;
  v_moduly text[];
  v_modul text;
  v_quota integer;
  v_byl record;
  v_kolize public.jobi_faktury;
  r public.jobi_faktury;
begin
  if auth.role() is distinct from 'service_role' and not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_obdobi is null or p_obdobi !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Neplatné období (čekám RRRR-MM).';
  end if;

  perform pg_advisory_xact_lock(hashtext('jobi_faktury'));

  select * into n from public.platby_nastaveni where service_id = p_service_id;
  if n.service_id is null or not n.aktivni then
    raise exception 'Servis nemá zapnuté předplatné.';
  end if;
  if coalesce(n.cena_mesicne, 0) <= 0 then
    raise exception 'Servis má nulovou měsíční cenu.';
  end if;
  select id, name into v_servis from public.services where id = p_service_id;
  if v_servis.id is null then
    raise exception 'Servis neexistuje.';
  end if;

  v_mesicu := case when n.rocne then 12 else 1 end;
  -- Žádná nestornovaná faktura se s novou nesmí překrývat.
  select * into v_kolize from public.jobi_faktury x
   where x.service_id = p_service_id and x.stav <> 'stornovana'
     and x.obdobi < public.jobi_obdobi_plus(p_obdobi, v_mesicu)
     and p_obdobi < public.jobi_obdobi_plus(x.obdobi, x.mesicu)
   order by x.obdobi
   limit 1;
  if v_kolize.id is not null then
    raise exception 'Za % už je faktura % (%).', public.jobi_mesic_nazev(greatest(v_kolize.obdobi, p_obdobi)), v_kolize.cislo,
      case when v_kolize.mesicu = 12 then 'roční, ' || public.jobi_mesic_nazev(v_kolize.obdobi) || ' až ' || public.jobi_mesic_nazev(public.jobi_obdobi_plus(v_kolize.obdobi, 11)) else public.jobi_mesic_nazev(v_kolize.obdobi) end;
  end if;

  select * into f from public.jobi_fakturace where id;
  if f.id is null then
    raise exception 'Chybí údaje dodavatele (Owner → Faktury za Jobi).';
  end if;
  select ucet into v_ucet from public.platby_prijem where id;
  if coalesce(trim(v_ucet), '') = '' then
    raise exception 'Chybí číslo účtu pro faktury (Owner → Faktury za Jobi).';
  end if;

  select coalesce(config -> 'companyData', '{}'::jsonb) into v_cd from public.service_settings where service_id = p_service_id;
  v_cd := coalesce(v_cd, '{}'::jsonb);
  v_email := coalesce(nullif(trim(n.fakturacni_email), ''), nullif(trim(v_cd ->> 'email'), ''));

  v_rok := extract(year from v_dnes)::int;
  select coalesce(max(poradi), 0) + 1 into v_poradi from public.jobi_faktury where rok = v_rok;

  if v_mesicu = 12 then
    v_castka := round(n.cena_mesicne * 12 * (100 - f.sleva_rocni_pct) / 100.0, 0);
    v_doplnky := v_doplnky || (case when f.sleva_rocni_pct > 0 then 'roční platba, sleva ' || f.sleva_rocni_pct || ' %' else 'roční platba' end);
  else
    v_castka := n.cena_mesicne;
  end if;
  if n.pobocky_navic > 0 then
    v_doplnky := v_doplnky || (case when n.pobocky_navic = 1 then '1 pobočka navíc' when n.pobocky_navic < 5 then n.pobocky_navic || ' pobočky navíc' else n.pobocky_navic || ' poboček navíc' end);
  end if;
  if n.sms_balicky > 0 then
    v_doplnky := v_doplnky || ((n.sms_balicky * 100) || ' SMS navíc');
  end if;
  v_popis := 'Předplatné Jobi – '
    || coalesce(public.jobi_tarif_nazev(n.tarif) || ' – ', '')
    || public.jobi_mesic_nazev(p_obdobi)
    || case when v_mesicu = 12 then ' až ' || public.jobi_mesic_nazev(public.jobi_obdobi_plus(p_obdobi, 11)) else '' end
    || case when array_length(v_doplnky, 1) > 0 then ' (' || array_to_string(v_doplnky, ', ') || ')' else '' end;

  insert into public.jobi_faktury (
    cislo, rok, poradi, vs, service_id, obdobi, mesicu, tarif, popis, castka,
    odberatel, dodavatel, ucet, email, vystaveno, splatnost, created_by
  ) values (
    v_rok || '-' || lpad(v_poradi::text, 4, '0'),
    v_rok, v_poradi,
    v_rok || lpad(v_poradi::text, 4, '0'),
    p_service_id, p_obdobi, v_mesicu, n.tarif, v_popis, v_castka,
    jsonb_build_object(
      'nazev', coalesce(nullif(trim(v_cd ->> 'name'), ''), v_servis.name),
      'ulice', coalesce(v_cd ->> 'addressStreet', ''),
      'mesto', coalesce(v_cd ->> 'addressCity', ''),
      'psc', coalesce(v_cd ->> 'addressZip', ''),
      'ico', coalesce(v_cd ->> 'ico', ''),
      'dic', coalesce(v_cd ->> 'dic', '')
    ),
    jsonb_build_object(
      'nazev', f.dodavatel_nazev, 'ulice', f.dodavatel_ulice, 'mesto', f.dodavatel_mesto,
      'psc', f.dodavatel_psc, 'ico', f.dodavatel_ico, 'rejstrik', f.rejstrik
    ),
    v_ucet, v_email, v_dnes, v_dnes + f.splatnost_dni, auth.uid()
  ) returning * into r;

  -- Nároky z tarifu: do konce posledního fakturovaného měsíce + splatnost.
  if n.tarif is not null then
    v_konec := ((to_date(p_obdobi || '-01', 'YYYY-MM-DD') + make_interval(months => v_mesicu))::date + f.splatnost_dni)::timestamp at time zone 'Europe/Prague';
    v_moduly := case n.tarif
      when 'starter' then array['access', 'invoices', 'members'] || case when n.sms_balicky > 0 then array['sms'] else array[]::text[] end
      when 'business' then array['access', 'invoices', 'accounting', 'sms', 'branches', 'members']
      else array['access', 'invoices', 'accounting', 'sms', 'branches', 'members', 'api_catalog', 'api_inventory', 'consolidated']
    end;
    foreach v_modul in array v_moduly loop
      v_quota := case v_modul
        when 'branches' then (case n.tarif when 'enterprise' then 2 else 1 end) + n.pobocky_navic
        when 'sms' then (case n.tarif when 'business' then 300 when 'enterprise' then 600 else 0 end) + 100 * n.sms_balicky
        when 'members' then (case n.tarif when 'starter' then 1 else null end)
        else null
      end;
      select active, valid_until into v_byl from public.service_entitlements
       where service_id = p_service_id and module = v_modul;
      -- Ručně udělený nárok bez konce platnosti patří majiteli – nesahat.
      if found and v_byl.active and v_byl.valid_until is null then
        continue;
      end if;
      -- Business+ bez omezení členů = žádný řádek members (members_allowed bez nároku = bez limitu).
      if v_modul = 'members' and v_quota is null then
        delete from public.service_entitlements where service_id = p_service_id and module = 'members' and valid_until is not null;
        continue;
      end if;
      insert into public.service_entitlements (service_id, module, active, valid_until, quota, note, updated_at)
      values (p_service_id, v_modul, true, v_konec, v_quota, public.jobi_tarif_nazev(n.tarif) || ' (faktura ' || r.cislo || ')', now())
      on conflict (service_id, module) do update
        set active = true,
            valid_until = greatest(v_konec, case when public.service_entitlements.active then public.service_entitlements.valid_until end),
            quota = excluded.quota,
            note = excluded.note,
            updated_at = now();
    end loop;
  end if;

  update public.platby_nastaveni set zadost_at = null where service_id = p_service_id and zadost_at is not null;
  return r;
end;
$function$;
CREATE OR REPLACE FUNCTION public.members_enforce_quota()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_count integer;
  v_limit integer;
begin
  -- Skrytý člen ani majitel aplikace (root) místo nezabírá.
  if new.skryty or public.je_root_owner_id(new.user_id) then
    return new;
  end if;
  -- Upsert existujícího členství (invite_create tak zakládá ownera) není nové místo.
  if exists (select 1 from public.service_memberships m
              where m.service_id = new.service_id and m.user_id = new.user_id) then
    return new;
  end if;
  select count(*) into v_count from public.service_memberships m
   where m.service_id = new.service_id and m.skryty = false
     and not public.je_root_owner_id(m.user_id); -- root
  -- První člen je zakladatel servisu – toho nikdy neblokovat.
  if v_count = 0 then
    return new;
  end if;
  v_limit := public.members_allowed(new.service_id);
  if v_count >= v_limit then
    if v_limit <= 1 then
      raise exception 'Tarif je pro jednoho člena. Další členy umí Business a vyšší.'
        using errcode = 'check_violation';
    else
      raise exception 'Tarif umožňuje nejvýš % členů. Další členy umí vyšší tarif.', v_limit
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION public.overit_pristup_ke_statistikam(p_service_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then
    raise exception 'Nemáte přístup k některému z vybraných servisů.' using errcode = '42501';
  end if;
  if (
    select count(distinct s.id)
    from unnest(p_service_ids) s(id)
    where exists (
      select 1 from public.service_memberships m
      where m.service_id = s.id
        and m.user_id = auth.uid()
        and (
          m.role in ('owner', 'admin')
          or coalesce(m.capabilities ->> 'can_view_statistics', 'true') <> 'false'
        )
    )
  ) <> (select count(distinct x) from unnest(p_service_ids) x) then
    raise exception 'Nemáte přístup ke statistikám některého z vybraných servisů.' using errcode = '42501';
  end if;
end;
$function$;
CREATE OR REPLACE FUNCTION public.service_seat_count(p_service_id uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case
    when pg_trigger_depth() > 0
      or auth.role() = 'service_role'
      or exists (select 1 from public.service_memberships x where x.service_id = p_service_id and x.user_id = auth.uid())
    then
      (select count(*)::integer from public.service_memberships m
        where m.service_id = p_service_id and m.skryty = false
          and not public.je_root_owner_id(m.user_id)) -- root
      +
      (select count(*)::integer from public.service_invites i
        where i.service_id = p_service_id
          and i.accepted_at is null
          and i.expires_at > now())
  end;
$function$;
CREATE OR REPLACE FUNCTION public.servis_je_aktivni(p_service_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  select exists (
    select 1
      from public.services s
      join public.service_memberships m
        on m.service_id = s.id and m.user_id = auth.uid()
     where s.id = p_service_id
       and s.active
  );
$function$;
CREATE OR REPLACE FUNCTION public.servis_smi_pracovat(p_service_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  select exists (
    select 1
      from public.services s
      join public.service_memberships m
        on m.service_id = s.id and m.user_id = auth.uid()
     where s.id = p_service_id
       and s.active
  )
  and exists (
    select 1
      from public.service_entitlements e
     where e.service_id = p_service_id
       and e.module = 'access'
       and e.active
       and (e.valid_until is null or e.valid_until > now())
  );
$function$;
CREATE OR REPLACE FUNCTION public.servisy_kde_smim_pracovat()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  select coalesce(array_agg(m.service_id), '{}')
    from public.service_memberships m
    join public.services s on s.id = m.service_id
   where m.user_id = auth.uid()
     and s.active
     and exists (
       select 1 from public.service_entitlements e
        where e.service_id = m.service_id
          and e.module = 'access'
          and e.active
          and (e.valid_until is null or e.valid_until > now())
     );
$function$;
CREATE OR REPLACE FUNCTION public.vypnute_servisy()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  select coalesce(array_agg(s.id), '{}')
    from public.services s
   where s.active is not true;
$function$;

-- 5. Nové funkce pryč (až po politikách a triggerech, které je používaly)
drop function if exists _aktivnich_clenu(uuid);
drop function if exists _aktivnich_pobocek(uuid);
drop function if exists _brana_zapisu();
drop function if exists _jobi_naroky_prepocitej(uuid);
drop function if exists _limit_clenu(uuid);
drop function if exists _servis_konverzace(uuid);
drop function if exists _servis_objednavky_skladu(uuid);
drop function if exists _servis_z_cesty(text);
drop function if exists _servis_zasilky(uuid);
drop function if exists _servis_zpravy_chatu(uuid);
drop function if exists _smim_pracovat_v(uuid);
drop function if exists _sms_spotreba_rezervaci(uuid,text);
drop function if exists branches_vychozi_nepozastavit();
drop function if exists clen_je_pozastaveny(uuid,uuid);
drop function if exists jobi_faktura_plati_do(jobi_faktury,integer);
drop function if exists jobi_naroky_prepocitej(uuid);
drop function if exists jobi_naroky_prepocitej_vse();
drop function if exists jobi_obdobi_od(text);
drop function if exists jobi_prevest_na_fakturaci(uuid,text[]);
drop function if exists jobi_spotreba_prehled();
drop function if exists jobi_tarif_naroky(text,integer,integer);
drop function if exists jobi_tolerance_zmenena();
drop function if exists jobi_vratit_rucni_naroky(uuid);
drop function if exists jobi_zkusebni_moduly();
drop function if exists pobocka_neni_pozastavena();
drop function if exists servis_limity(uuid);
drop function if exists servis_v_limitu(uuid);
drop function if exists servis_vyber_aktivni(uuid,uuid[],uuid[]);
drop function if exists servis_zamceni_duvod(uuid,boolean);
drop function if exists sms_rezervace_dokonci(uuid,text,text,text);
drop function if exists sms_rezervuj(uuid,integer,text,integer,text);
drop function if exists uloziste_spotreba_zaznamenej();
drop function if exists zasilka_jen_s_pobockami();

commit;
