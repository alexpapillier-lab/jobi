-- Tarify – doplnění před nasazením (navazuje na 20261208100000_vynucovani_tarifu.sql).
--
--  1. Atomická rezervace SMS kvóty (souběh, idempotence, chyby Twilia).
--  2. Přechod servisu s trvalým ručním nárokem na fakturaci (výslovný krok).
--  3. Přepočet nároků při změně tolerance nezaplacení.
--  4. Monitoring úložiště podle servisů (bez limitů) a přehled spotřeby.
--
-- Nic z toho samo nemění nároky existujících servisů.

-- ════════════════════════════════════════════════════════════════════════
-- 1. Rezervace SMS kvóty
-- ════════════════════════════════════════════════════════════════════════
--
-- Dřív: přečíst spotřebu → odeslat → zapsat. Dvě souběžná odeslání (chat
-- a automatizace) viděla stejnou spotřebu a obě prošla nad strop.
--
-- Teď: každé odeslání si nejdřív pod zámkem servisu zarezervuje segmenty.
-- Rezervace se počítá do spotřeby hned. Po odpovědi Twilia se:
--   * potvrdí (odeslano),
--   * uvolní (uvolneno) – jen když Twilio zprávu jistě odmítl (4xx),
--   * nebo zůstane započítaná jako nejistá (nejiste) – timeout, výpadek
--     sítě, 5xx. Zpráva mohla odejít; započítat ji je bezpečnější než
--     riskovat přesah stropu. Nejistá rezervace se neopakuje (dvojí SMS).
-- Idempotence: (service_id, klic) je unikátní. Opakovaný požadavek se
-- stejným klíčem zprávu znovu neodešle.

create table if not exists public.sms_rezervace (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete cascade,
  -- Měsíc spotřeby (UTC, stejně jako zacatekMesice v _shared/sms.ts).
  mesic text not null check (mesic ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  segmenty integer not null check (segmenty > 0),
  klic text not null check (length(klic) between 1 and 200),
  zdroj text not null default 'chat' check (zdroj in ('chat', 'automatizace')),
  stav text not null default 'rezervovano'
    check (stav in ('rezervovano', 'odeslano', 'nejiste', 'uvolneno')),
  twilio_sid text,
  chyba text,
  -- Do kdy má odesílající funkce rezervaci dokončit. Potom se považuje za
  -- nejistou (funkce mohla spadnout po odeslání).
  plati_do timestamptz not null default now() + interval '10 minutes',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (service_id, klic)
);
create index if not exists sms_rezervace_spotreba_idx on public.sms_rezervace (service_id, mesic) where stav <> 'uvolneno';
alter table public.sms_rezervace enable row level security;
-- Žádná politika: čte a píše jen service_role (edge funkce) a definer RPC.
revoke all on public.sms_rezervace from anon, authenticated;

alter table public.sms_messages
  add column if not exists sms_rezervace_id uuid references public.sms_rezervace(id) on delete set null;
comment on column public.sms_messages.sms_rezervace_id is
  'Rezervace kvóty, ze které zpráva odešla. Zprávy bez rezervace (před 12/2026) se do spotřeby počítají zvlášť (p_zaklad).';

-- Spotřeba měsíce z rezervací (bez uvolněných).
create or replace function public._sms_spotreba_rezervaci(p_service_id uuid, p_mesic text)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(r.segmenty), 0)::integer
    from public.sms_rezervace r
   where r.service_id = p_service_id and r.mesic = p_mesic and r.stav <> 'uvolneno';
$$;
revoke all on function public._sms_spotreba_rezervaci(uuid, text) from public, anon, authenticated;

-- Zarezervuje segmenty. p_zaklad = segmenty zpráv odeslaných tento měsíc
-- BEZ rezervace (starší kód); po nasazení už žádné nepřibývají, takže se
-- mezi výpočtem a zámkem nemění.
--
-- Výsledek (jsonb):
--   vysledek: rezervovano | uz_odeslano | probiha | nejiste | vycerpano | bez_naroku
--   id, spotrebovano, limit, twilio_sid
create or replace function public.sms_rezervuj(
  p_service_id uuid,
  p_segmenty integer,
  p_klic text,
  p_zaklad integer default 0,
  p_zdroj text default 'chat'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mesic text := to_char(now() at time zone 'UTC', 'YYYY-MM');
  v_r public.sms_rezervace%rowtype;
  v_narok public.service_entitlements%rowtype;
  v_limit integer;
  v_spotreba integer;
begin
  if p_segmenty is null or p_segmenty < 1 then
    raise exception 'Počet segmentů musí být aspoň 1.';
  end if;
  -- Jeden zámek na servis: rezervace téhož servisu jdou za sebou.
  perform pg_advisory_xact_lock(hashtext('sms_kvota:' || p_service_id::text));

  -- Prošlé rozpracované rezervace: odešla zpráva (je v chatu), nebo nevíme.
  update public.sms_rezervace r
     set stav = case when exists (select 1 from public.sms_messages m where m.sms_rezervace_id = r.id)
                     then 'odeslano' else 'nejiste' end,
         chyba = coalesce(r.chyba, 'Odesílání nedokončeno včas – stav u Twilia neznámý.'),
         updated_at = now()
   where r.service_id = p_service_id and r.stav = 'rezervovano' and r.plati_do < now();

  select * into v_r from public.sms_rezervace
   where service_id = p_service_id and klic = p_klic
   for update;
  if v_r.id is not null then
    if v_r.stav = 'odeslano' then
      return jsonb_build_object('vysledek', 'uz_odeslano', 'id', v_r.id, 'twilio_sid', v_r.twilio_sid);
    elsif v_r.stav = 'rezervovano' then
      return jsonb_build_object('vysledek', 'probiha', 'id', v_r.id);
    elsif v_r.stav = 'nejiste' then
      return jsonb_build_object('vysledek', 'nejiste', 'id', v_r.id);
    end if;
    -- uvolneno: Twilio zprávu odmítl, opakování se stejným klíčem smí znovu.
  end if;

  select * into v_narok from public.service_entitlements e
   where e.service_id = p_service_id and e.module = 'sms' and e.active
     and (e.valid_until is null or e.valid_until > now());
  if v_narok.id is null then
    return jsonb_build_object('vysledek', 'bez_naroku');
  end if;
  v_limit := v_narok.quota;  -- null = bez omezení (jen ruční výjimka)

  v_spotreba := greatest(coalesce(p_zaklad, 0), 0) + public._sms_spotreba_rezervaci(p_service_id, v_mesic);
  if v_limit is not null and v_spotreba + p_segmenty > v_limit then
    return jsonb_build_object('vysledek', 'vycerpano', 'spotrebovano', v_spotreba, 'limit', v_limit);
  end if;

  if v_r.id is not null then
    update public.sms_rezervace
       set stav = 'rezervovano', segmenty = p_segmenty, mesic = v_mesic, chyba = null, twilio_sid = null,
           plati_do = now() + interval '10 minutes', updated_at = now()
     where id = v_r.id;
  else
    insert into public.sms_rezervace (service_id, mesic, segmenty, klic, zdroj)
    values (p_service_id, v_mesic, p_segmenty, p_klic, coalesce(p_zdroj, 'chat'))
    returning * into v_r;
  end if;
  return jsonb_build_object('vysledek', 'rezervovano', 'id', v_r.id,
    'spotrebovano', v_spotreba + p_segmenty, 'limit', v_limit);
end;
$$;
revoke all on function public.sms_rezervuj(uuid, integer, text, integer, text) from public, anon, authenticated;
grant execute on function public.sms_rezervuj(uuid, integer, text, integer, text) to service_role;

-- Dokončí rezervaci po odpovědi Twilia.
--   odeslano – Twilio zprávu přijal (i z nejisté, když se stav dozvíme později)
--   nejiste  – timeout / výpadek / 5xx: zůstává započítaná
--   uvolneno – Twilio zprávu jistě odmítl (4xx); jen z „rezervovano“
create or replace function public.sms_rezervace_dokonci(
  p_id uuid,
  p_stav text,
  p_twilio_sid text default null,
  p_chyba text default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.sms_rezervace%rowtype;
begin
  if p_stav not in ('odeslano', 'nejiste', 'uvolneno') then
    raise exception 'Neplatný stav rezervace: %', p_stav;
  end if;
  select * into v_r from public.sms_rezervace where id = p_id for update;
  if v_r.id is null then
    raise exception 'Rezervace SMS neexistuje.';
  end if;
  -- Potvrzené odeslání se už nemění (opakované volání nic nerozbije).
  if v_r.stav = 'odeslano' then
    return v_r.stav;
  end if;
  -- Uvolnit smí jen ten, kdo rezervaci drží; nejistou ne (mohla odejít).
  if p_stav = 'uvolneno' and v_r.stav <> 'rezervovano' then
    return v_r.stav;
  end if;
  if v_r.stav = 'uvolneno' then
    return v_r.stav;
  end if;
  update public.sms_rezervace
     set stav = p_stav,
         twilio_sid = coalesce(p_twilio_sid, twilio_sid),
         chyba = case when p_stav = 'odeslano' then null else left(p_chyba, 500) end,
         updated_at = now()
   where id = p_id;
  return p_stav;
end;
$$;
revoke all on function public.sms_rezervace_dokonci(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.sms_rezervace_dokonci(uuid, text, text, text) to service_role;

comment on table public.sms_rezervace is
  'Rezervace SMS kvóty. Spotřeba měsíce = zprávy bez rezervace (starší) + rezervace mimo „uvolneno“. Viz sms_rezervuj / sms_rezervace_dokonci a _shared/sms.ts.';

-- ════════════════════════════════════════════════════════════════════════
-- 2. Souběh kvót: pozvánky pod stejným zámkem jako členové
-- ════════════════════════════════════════════════════════════════════════
-- Triggery členů a poboček (předchozí migrace) berou zámek servisu. Pozvánka
-- zabírá místo stejně jako člen, takže musí čekat na stejný zámek – jinak
-- by dvě souběžné pozvánky (nebo pozvánka a přidání člena) prošly nad limit.
create or replace function public.invites_enforce_quota()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_seats integer;
  v_limit integer;
begin
  -- Opakovaná pozvánka na stejný e-mail (invite_create dělá upsert) místo nezabírá.
  if exists (select 1 from public.service_invites i
              where i.service_id = new.service_id and i.email = new.email) then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('kvota_clenu:' || new.service_id::text));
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
$$;

-- ════════════════════════════════════════════════════════════════════════
-- 3. Jednotná brána zápisu pro přímé REST i SECURITY DEFINER RPC
-- ════════════════════════════════════════════════════════════════════════
--
-- RLS hlídá jen přímé dotazy. Funkce SECURITY DEFINER (change_ticket_status,
-- pokladna_zapis, inventory_*, set_member_role, …) běží jako vlastník
-- tabulek a RLS obcházejí – pozastavený člen nebo servis bez předplatného
-- jimi dál zapisoval. Místo úprav desítek funkcí hlídá zápis trigger na
-- tabulkách servisu: přihlášený uživatel (role authenticated) smí měnit
-- data jen servisu ze servisy_kde_smim_pracovat() – zapnutý, s platným
-- přístupem, v limitu tarifu a člen není pozastavený.
--
-- Neplatí pro: service_role (edge funkce, plánovač), majitele aplikace,
-- vnořené triggery (hlídá se vnější zápis) a výběr aktivních členů
-- (servis_vyber_aktivni nastaví jobi.vyber_aktivni).
-- Fakturace Jobi, nároky a žádost o tarif se neblokují – servis bez
-- předplatného si musí umět tarif objednat.

create or replace function public._smim_pracovat_v(p_service_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  -- Klíč platí jen pro jeden příkaz: změna nároků uprostřed transakce
  -- se v dalším příkazu projeví.
  v_klic text := 'jobi.prace_' || md5(coalesce(auth.uid()::text, 'x') || statement_timestamp()::text);
  v_cache text;
  v_pole uuid[];
begin
  -- Hromadné změny (stovky řádků) se neptají na každý řádek znovu.
  v_cache := current_setting(v_klic, true);
  if v_cache is null or v_cache = '' then
    v_pole := public.servisy_kde_smim_pracovat();
    perform set_config(v_klic, coalesce(v_pole::text, '{}'), true);
  else
    v_pole := v_cache::uuid[];
  end if;
  return p_service_id = any (v_pole);
end;
$$;
revoke all on function public._smim_pracovat_v(uuid) from public, anon, authenticated;

create or replace function public._brana_zapisu()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_nove uuid;
  v_stare uuid;
begin
  if coalesce(auth.role(), '') <> 'authenticated' then
    return coalesce(new, old);
  end if;
  if pg_trigger_depth() > 1 or current_setting('jobi.vyber_aktivni', true) = '1' or public.je_root_owner() then
    return coalesce(new, old);
  end if;
  if tg_op <> 'DELETE' then
    v_nove := (to_jsonb(new) ->> 'service_id')::uuid;
  end if;
  if tg_op <> 'INSERT' then
    v_stare := (to_jsonb(old) ->> 'service_id')::uuid;
  end if;
  if (v_nove is not null and not public._smim_pracovat_v(v_nove))
     or (v_stare is not null and v_stare is distinct from v_nove and not public._smim_pracovat_v(v_stare)) then
    -- „row-level security“ v textu: starší klienti podle něj poznají trvalou
    -- chybu a zápis neopakují donekonečna (fronta zápisů i chatu).
    raise exception 'Servis je jen pro čtení (konec předplatného, servis nad limitem tarifu nebo pozastavený člen). Zápis odmítnut (row-level security).'
      using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;

do $$
declare
  t text;
  -- Fakturace Jobi, nároky a provize (jen majitel aplikace / edge funkce),
  -- technické tabulky edge funkcí a chat přečtení (jen čtení chatu).
  vynechat text[] := array[
    'service_entitlements', 'service_billing', 'platby', 'platby_nastaveni', 'platby_nahlaseni',
    'jobi_faktury', 'provize_nastaveni', 'provize_polozky', 'provize_sdileni', 'provize_vyuctovani',
    'api_idempotency', 'api_read_hits', 'error_logs', 'napoveda_dotazy', 'statistiky_report_odeslani',
    'chat_reads',
    -- interní evidence (zapisuje jen server / majitel aplikace)
    'sms_rezervace', 'naroky_prevody', 'uloziste_spotreba'
  ];
begin
  for t in
    select c.table_name from information_schema.columns c
      join information_schema.tables x using (table_schema, table_name)
     where c.table_schema = 'public' and c.column_name = 'service_id' and x.table_type = 'BASE TABLE'
       and c.table_name <> all (vynechat)
  loop
    execute format('drop trigger if exists trg_brana_zapisu on public.%I', t);
    execute format(
      'create trigger trg_brana_zapisu before insert or update or delete on public.%I for each row execute function public._brana_zapisu()', t);
  end loop;
end
$$;

-- Podřízené tabulky bez service_id: brána přes rodiče (jen přímé REST).
create or replace function public._servis_konverzace(p_id uuid)
returns uuid language sql stable security definer set search_path = public set row_security = off
as $$ select service_id from public.sms_conversations where id = p_id $$;
create or replace function public._servis_zpravy_chatu(p_id uuid)
returns uuid language sql stable security definer set search_path = public set row_security = off
as $$ select service_id from public.chat_messages where id = p_id $$;
create or replace function public._servis_zasilky(p_id uuid)
returns uuid language sql stable security definer set search_path = public set row_security = off
as $$ select service_id from public.ticket_shipments where id = p_id $$;
create or replace function public._servis_objednavky_skladu(p_id uuid)
returns uuid language sql stable security definer set search_path = public set row_security = off
as $$ select service_id from public.inventory_purchase_orders where id = p_id $$;
revoke all on function public._servis_konverzace(uuid), public._servis_zpravy_chatu(uuid),
  public._servis_zasilky(uuid), public._servis_objednavky_skladu(uuid) from public, anon;
grant execute on function public._servis_konverzace(uuid), public._servis_zpravy_chatu(uuid),
  public._servis_zasilky(uuid), public._servis_objednavky_skladu(uuid) to authenticated, service_role;

do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('sms_messages', 'public._servis_konverzace(conversation_id)', 'prace'),
      ('chat_reactions', 'public._servis_zpravy_chatu(message_id)', 'chat'),
      ('ticket_shipment_items', 'public._servis_zasilky(shipment_id)', 'prace'),
      ('inventory_purchase_order_items', 'public._servis_objednavky_skladu(order_id)', 'prace')
    ) v(tabulka, servis, druh)
  loop
    execute format('drop policy if exists %I on public.%I', r.tabulka || '_jen_zapnuty_servis', r.tabulka);
    execute format('drop policy if exists %I on public.%I', r.tabulka || '_jen_s_pristupem_vlozeni', r.tabulka);
    execute format('drop policy if exists %I on public.%I', r.tabulka || '_jen_s_pristupem_zmena', r.tabulka);
    execute format('drop policy if exists %I on public.%I', r.tabulka || '_jen_s_pristupem_mazani', r.tabulka);
    if r.druh = 'chat' then
      execute format('create policy %I on public.%I as restrictive for select to authenticated using (public.servis_je_aktivni(%s))',
        r.tabulka || '_jen_zapnuty_servis', r.tabulka, r.servis);
      execute format('create policy %I on public.%I as restrictive for insert to authenticated with check (public.servis_smi_pracovat(%s))',
        r.tabulka || '_jen_s_pristupem_vlozeni', r.tabulka, r.servis);
      execute format('create policy %I on public.%I as restrictive for delete to authenticated using (public.servis_smi_pracovat(%s))',
        r.tabulka || '_jen_s_pristupem_mazani', r.tabulka, r.servis);
    else
      execute format('create policy %I on public.%I as restrictive for select to authenticated using (not (%s = any (public.vypnute_servisy())))',
        r.tabulka || '_jen_zapnuty_servis', r.tabulka, r.servis);
      execute format('create policy %I on public.%I as restrictive for insert to authenticated with check (%s = any (public.servisy_kde_smim_pracovat()))',
        r.tabulka || '_jen_s_pristupem_vlozeni', r.tabulka, r.servis);
      execute format('create policy %I on public.%I as restrictive for update to authenticated using (%s = any (public.servisy_kde_smim_pracovat()))',
        r.tabulka || '_jen_s_pristupem_zmena', r.tabulka, r.servis);
      execute format('create policy %I on public.%I as restrictive for delete to authenticated using (%s = any (public.servisy_kde_smim_pracovat()))',
        r.tabulka || '_jen_s_pristupem_mazani', r.tabulka, r.servis);
    end if;
  end loop;
end
$$;

-- Čtení: tabulky se service_id, kterým chyběla hradba pro vypnutý servis
-- a pozastaveného člena (realtime postgres_changes se řídí stejným RLS).
do $$
declare
  t text;
begin
  foreach t in array array[
    'automation_runs', 'automation_schedule', 'ticket_portal_events', 'ticket_history',
    'warranty_claim_history', 'preprava_dpd', 'ticket_shipment_dpd', 'zadosti_o_recenzi',
    'statistiky_report_odeslani', 'kontakty_pristupy', 'gdpr_anonymizace_log', 'service_invites'
  ] loop
    execute format('drop policy if exists %I on public.%I', t || '_jen_zapnuty_servis', t);
    execute format('create policy %I on public.%I as restrictive for select to authenticated using (not (service_id = any (public.vypnute_servisy())))',
      t || '_jen_zapnuty_servis', t);
  end loop;
  -- Přečtení chatu: jako chat sám.
  drop policy if exists chat_reads_jen_zapnuty_servis on public.chat_reads;
  create policy chat_reads_jen_zapnuty_servis on public.chat_reads as restrictive for all to authenticated
    using (public.servis_je_aktivni(service_id)) with check (public.servis_je_aktivni(service_id));
end
$$;

-- Úložiště: soubory servisu stejně jako data. Číst jen ze zapnutého servisu
-- a ne jako pozastavený člen; nahrávat/měnit/mazat jen tam, kde smí pracovat.
-- Veřejné obrázky produktů (ceník na webu) se čtou dál bez omezení.
-- Edge funkce (service_role) a podpisy zakázek (signatures/…) se netýkají.
-- Id servisu z první složky cesty, nebo null (jiná cesta, např. signatures/…).
-- Vlastní funkce: v politice není zaručené pořadí podmínek, takže přetypování
-- vedle regexu by u cesty, která není uuid, mohlo spadnout s chybou.
create or replace function public._servis_z_cesty(p_name text)
returns uuid
language sql
immutable
set search_path = public
as $$
  select case when split_part(p_name, '/', 1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
              and position('/' in p_name) > 0
         then split_part(p_name, '/', 1)::uuid end
$$;
grant execute on function public._servis_z_cesty(text) to authenticated, anon, service_role;

drop policy if exists uloziste_jen_zapnuty_servis on storage.objects;
create policy uloziste_jen_zapnuty_servis on storage.objects as restrictive for select to authenticated
  using (
    bucket_id not in ('diagnostic-photos', 'service-document-assets', 'chat-prilohy')
    or public._servis_z_cesty(name) is null
    or not (public._servis_z_cesty(name) = any (public.vypnute_servisy()))
  );
drop policy if exists uloziste_jen_s_pristupem_vlozeni on storage.objects;
create policy uloziste_jen_s_pristupem_vlozeni on storage.objects as restrictive for insert to authenticated
  with check (
    bucket_id not in ('diagnostic-photos', 'service-document-assets', 'chat-prilohy', 'product-images')
    or (bucket_id = 'chat-prilohy' and coalesce(public.servis_smi_pracovat(public._servis_z_cesty(name)), false))
    or (bucket_id <> 'chat-prilohy' and coalesce(public._servis_z_cesty(name) = any (public.servisy_kde_smim_pracovat()), false))
  );
drop policy if exists uloziste_jen_s_pristupem_zmena on storage.objects;
create policy uloziste_jen_s_pristupem_zmena on storage.objects as restrictive for update to authenticated
  using (
    bucket_id not in ('diagnostic-photos', 'service-document-assets', 'chat-prilohy', 'product-images')
    or coalesce(public._servis_z_cesty(name) = any (public.servisy_kde_smim_pracovat()), false)
  );
drop policy if exists uloziste_jen_s_pristupem_mazani on storage.objects;
create policy uloziste_jen_s_pristupem_mazani on storage.objects as restrictive for delete to authenticated
  using (
    bucket_id not in ('diagnostic-photos', 'service-document-assets', 'chat-prilohy', 'product-images')
    or coalesce(public._servis_z_cesty(name) = any (public.servisy_kde_smim_pracovat()), false)
  );

-- ════════════════════════════════════════════════════════════════════════
-- 4. Vypršení bez další fakturační události, tolerance, převod na fakturaci
-- ════════════════════════════════════════════════════════════════════════

-- Přepočet všech servisů s fakturami nebo zkušebním obdobím. Nezaplacená
-- faktura vyprší sama (valid_until je uložené), ale faktura vystavená
-- dopředu a konec zkušebního období potřebují přepočet v čase – proto
-- plánovač každou hodinu.
create or replace function public.jobi_naroky_prepocitej_vse()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_pocet integer := 0;
begin
  for v_id in
    select distinct x.service_id from (
      select f.service_id from public.jobi_faktury f where f.naroky is not null
      union
      select e.service_id from public.service_entitlements e where e.zdroj in ('faktura', 'zkusebni')
    ) x
    join public.services s on s.id = x.service_id
  loop
    perform public._jobi_naroky_prepocitej(v_id);
    v_pocet := v_pocet + 1;
  end loop;
  return v_pocet;
end;
$$;
revoke all on function public.jobi_naroky_prepocitej_vse() from public, anon, authenticated;
grant execute on function public.jobi_naroky_prepocitej_vse() to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('jobi-naroky-prepocet') where exists (select 1 from cron.job where jobname = 'jobi-naroky-prepocet');
    perform cron.schedule('jobi-naroky-prepocet', '7 * * * *', 'SELECT public.jobi_naroky_prepocitej_vse()');
  else
    raise notice 'pg_cron není zapnutý – naplánuj jobi-naroky-prepocet ručně.';
  end if;
end $$;

-- Změna tolerance nezaplacení se projeví hned u všech servisů.
create or replace function public.jobi_tolerance_zmenena()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.tolerance_nezaplaceni_dni is distinct from old.tolerance_nezaplaceni_dni then
    perform public.jobi_naroky_prepocitej_vse();
  end if;
  return new;
end;
$$;
drop trigger if exists trg_jobi_tolerance_zmenena on public.jobi_fakturace;
create trigger trg_jobi_tolerance_zmenena
  after update of tolerance_nezaplaceni_dni on public.jobi_fakturace
  for each row execute function public.jobi_tolerance_zmenena();

-- Převod trvalého ručního nároku na fakturaci.
--
-- Ruční nárok (zdroj rucne) má přednost před fakturami: servis s trvalým
-- ručním přístupem by po přechodu na placený tarif fungoval i bez placení.
-- Převod je výslovný krok majitele aplikace (Owner → Faktury za Jobi),
-- nikdy se neděje sám. Původní řádky se uloží do historie a jdou vrátit
-- (jobi_vratit_rucni_naroky).
--
-- p_moduly: které ruční nároky převést; null = jen 'access' (stačí –
-- bez přístupu servis nepracuje a placené funkce jsou zamčené; ostatní
-- individuální podmínky zůstávají).
-- Převod se odmítne, pokud by servis po něm neměl platný přístup
-- (žádná započítaná faktura, nebo je po splatnosti + toleranci).
create table if not exists public.naroky_prevody (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete cascade,
  module text not null,
  puvodni jsonb not null,
  prevedeno_at timestamptz not null default now(),
  prevedl uuid,
  vraceno_at timestamptz
);
alter table public.naroky_prevody enable row level security;
drop policy if exists naroky_prevody_root on public.naroky_prevody;
create policy naroky_prevody_root on public.naroky_prevody for select to authenticated using (public.je_root_owner());
revoke insert, update, delete on public.naroky_prevody from anon, authenticated;

create or replace function public.jobi_prevest_na_fakturaci(p_service_id uuid, p_moduly text[] default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_moduly text[] := coalesce(p_moduly, array['access']);
  v_prevedeno text[];
  v_faktura public.jobi_faktury%rowtype;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  select * into v_faktura from public.jobi_faktury f
   where f.service_id = p_service_id and f.stav <> 'stornovana' and f.naroky is not null
     and public.jobi_obdobi_od(f.obdobi) <= now()
   order by f.obdobi desc, f.created_at desc limit 1;
  if v_faktura.id is null then
    raise exception 'Servis nemá vystavenou fakturu s tarifem za období, které už začalo. Nejdřív vystavte fakturu.';
  end if;
  -- Převádí se jen to, co tarif na faktuře dává. Modul mimo tarif by
  -- po převodu neměl z čeho platit a vypršel by – zůstává ruční výjimkou.
  v_moduly := array(select m from unnest(v_moduly) m where v_faktura.naroky ? m);
  if cardinality(v_moduly) = 0 then
    raise exception 'Tarif na faktuře % žádný z vybraných modulů nedává.', v_faktura.cislo;
  end if;

  insert into public.naroky_prevody (service_id, module, puvodni, prevedl)
  select e.service_id, e.module, to_jsonb(e), auth.uid()
    from public.service_entitlements e
   where e.service_id = p_service_id and e.zdroj = 'rucne' and e.module = any (v_moduly);

  update public.service_entitlements e
     set zdroj = 'faktura', updated_at = now()
   where e.service_id = p_service_id and e.zdroj = 'rucne' and e.module = any (v_moduly);

  select coalesce(array_agg(module order by module), '{}') into v_prevedeno
    from public.naroky_prevody where service_id = p_service_id and vraceno_at is null
     and prevedeno_at = now();

  perform public._jobi_naroky_prepocitej(p_service_id);

  if 'access' = any (v_prevedeno) and not public.has_entitlement(p_service_id, 'access') then
    raise exception 'Po převodu by servis neměl platný přístup (faktura % je po splatnosti a toleranci). Převod se neprovedl.', v_faktura.cislo;
  end if;

  return jsonb_build_object(
    'prevedeno', to_jsonb(v_prevedeno),
    'faktura', v_faktura.cislo,
    'ponechanoRucne', coalesce((select jsonb_agg(e.module order by e.module) from public.service_entitlements e
                                 where e.service_id = p_service_id and e.zdroj = 'rucne'), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.jobi_prevest_na_fakturaci(uuid, text[]) from public, anon;
grant execute on function public.jobi_prevest_na_fakturaci(uuid, text[]) to authenticated;

-- Vrácení převodu: obnoví uložené ruční řádky (zdroj, platnost, kvótu).
create or replace function public.jobi_vratit_rucni_naroky(p_service_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p record;
  v_pocet integer := 0;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  for v_p in
    select * from public.naroky_prevody
     where service_id = p_service_id and vraceno_at is null
     order by prevedeno_at desc
  loop
    -- Upsert: řádek mohl mezitím přepočet smazat (např. limit členů).
    insert into public.service_entitlements (service_id, module, active, valid_until, quota, note, zdroj)
    values (p_service_id, v_p.module,
            coalesce((v_p.puvodni ->> 'active')::boolean, true),
            (v_p.puvodni ->> 'valid_until')::timestamptz,
            (v_p.puvodni ->> 'quota')::integer,
            v_p.puvodni ->> 'note',
            'rucne')
    on conflict (service_id, module) do update
       set zdroj = 'rucne', active = excluded.active, valid_until = excluded.valid_until,
           quota = excluded.quota, note = excluded.note, updated_at = now();
    update public.naroky_prevody set vraceno_at = now() where id = v_p.id;
    v_pocet := v_pocet + 1;
  end loop;
  return v_pocet;
end;
$$;
revoke all on function public.jobi_vratit_rucni_naroky(uuid) from public, anon;
grant execute on function public.jobi_vratit_rucni_naroky(uuid) to authenticated;

-- ════════════════════════════════════════════════════════════════════════
-- §5 Měření spotřeby: úložiště po servisech (denně) a přehled pro Owner panel
-- ════════════════════════════════════════════════════════════════════════
-- Jen měření, žádné limity. Soubory se přiřazují servisu podle první složky
-- cesty (všechny buckety ji mají jako id servisu); podpisy z portálu
-- (diagnostic-photos/signatures/…) a jiné cesty jdou pod service_id null.

create table if not exists public.uloziste_spotreba (
  den date not null,
  service_id uuid,
  bucket text not null,
  souboru integer not null,
  bajtu bigint not null,
  created_at timestamptz not null default now()
);
create unique index if not exists uloziste_spotreba_klic
  on public.uloziste_spotreba (den, coalesce(service_id, '00000000-0000-0000-0000-000000000000'::uuid), bucket);
create index if not exists uloziste_spotreba_servis on public.uloziste_spotreba (service_id, den desc);
alter table public.uloziste_spotreba enable row level security;
drop policy if exists uloziste_spotreba_root on public.uloziste_spotreba;
create policy uloziste_spotreba_root on public.uloziste_spotreba for select to authenticated using (public.je_root_owner());
revoke insert, update, delete on public.uloziste_spotreba from anon, authenticated;

create or replace function public.uloziste_spotreba_zaznamenej()
returns integer
language plpgsql
security definer
set search_path = public, storage
as $$
declare
  v_den date := (now() at time zone 'Europe/Prague')::date;
  v_pocet integer;
begin
  delete from public.uloziste_spotreba where den = v_den;
  insert into public.uloziste_spotreba (den, service_id, bucket, souboru, bajtu)
  select v_den, s.id, o.bucket_id, count(*)::int,
         coalesce(sum(coalesce((o.metadata ->> 'size')::bigint, 0)), 0)
    from storage.objects o
    left join public.services s
      on s.id = public._servis_z_cesty(o.name)
   group by s.id, o.bucket_id;
  get diagnostics v_pocet = row_count;
  -- Historie stačí na rok.
  delete from public.uloziste_spotreba where den < v_den - 400;
  return v_pocet;
end;
$$;
revoke all on function public.uloziste_spotreba_zaznamenej() from public, anon, authenticated;
grant execute on function public.uloziste_spotreba_zaznamenej() to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('jobi-uloziste-spotreba') where exists (select 1 from cron.job where jobname = 'jobi-uloziste-spotreba');
    perform cron.schedule('jobi-uloziste-spotreba', '40 2 * * *', 'SELECT public.uloziste_spotreba_zaznamenej()');
  else
    raise notice 'pg_cron není zapnutý – naplánuj jobi-uloziste-spotreba ručně.';
  end if;
end $$;

-- Přehled spotřeby pro majitele aplikace: úložiště (poslední měření a před
-- 30 dny), SMS tento měsíc a strop. Jen čtení.
create or replace function public.jobi_spotreba_prehled()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_mesic text := to_char(now() at time zone 'UTC', 'YYYY-MM');
  v_od timestamptz := date_trunc('month', now() at time zone 'UTC') at time zone 'UTC';
  v_posledni date;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  select max(den) into v_posledni from public.uloziste_spotreba;
  return jsonb_build_object(
    'mereno', v_posledni,
    'servisy', coalesce((
      select jsonb_agg(x order by x.bajtu desc nulls last, x.nazev)
        from (
          select s.id as "serviceId", s.name as nazev,
                 (select sum(u.bajtu) from public.uloziste_spotreba u where u.service_id = s.id and u.den = v_posledni) as bajtu,
                 (select sum(u.souboru) from public.uloziste_spotreba u where u.service_id = s.id and u.den = v_posledni) as souboru,
                 (select sum(u.bajtu) from public.uloziste_spotreba u where u.service_id = s.id
                     and u.den = (select max(den) from public.uloziste_spotreba where den <= v_posledni - 30)) as "bajtuPred30",
                 (select jsonb_object_agg(u.bucket, u.bajtu) from public.uloziste_spotreba u where u.service_id = s.id and u.den = v_posledni) as buckety,
                 (select coalesce(sum(r.segmenty), 0) from public.sms_rezervace r
                   where r.service_id = s.id and r.mesic = v_mesic and r.stav <> 'uvolneno') as "smsSegmenty",
                 (select count(*) from public.sms_messages m join public.sms_conversations c on c.id = m.conversation_id
                   where c.service_id = s.id and m.direction = 'outbound' and m.sms_rezervace_id is null and m.sent_at >= v_od) as "smsBezRezervace",
                 (select e.quota from public.service_entitlements e
                   where e.service_id = s.id and e.module = 'sms' and e.active and (e.valid_until is null or e.valid_until > now())) as "smsLimit",
                 exists (select 1 from public.service_entitlements e
                   where e.service_id = s.id and e.module = 'sms' and e.active and (e.valid_until is null or e.valid_until > now())) as "smsZapnuto"
            from public.services s
        ) x
    ), '[]'::jsonb),
    'bezServisu', (select sum(u.bajtu) from public.uloziste_spotreba u where u.service_id is null and u.den = v_posledni)
  );
end;
$$;
revoke all on function public.jobi_spotreba_prehled() from public, anon;
grant execute on function public.jobi_spotreba_prehled() to authenticated;
