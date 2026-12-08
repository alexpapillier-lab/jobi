-- Pojistky odchozích SMS a e-mailů, bezpečnostní audit a hlídání hlídače.
-- ============================================================================
--
-- PROČ: Blue team audit (8. 12. 2026) našel, že SMS mají jen měsíční kvótu
-- na servis (quota null = bez omezení), e-maily přes Resend nemají strop
-- vůbec a jediná nouzová brzda je smazat klíč u poskytovatele. Změny rolí se
-- nikam nezapisují a o tom, že hlídač na GitHubu běží jednou za 6–14 hodin
-- místo každých 15 minut, se nikdo nedozví.
--
-- CO:
--   1. pojistky_odesilani  – vypínač a stropy pro kanál (sms, email); mění se
--                            v DB bez nasazení (Owner → Provoz → Pojistky).
--      pojistky_servis     – výjimka stropu pro jeden servis.
--      pojistky_udalosti   – co pojistka zastavila (log).
--      email_odeslane      – počítadlo odeslaných e-mailů (bez adres a obsahu).
--   2. sms_rezervuj        – před rezervací kvóty projde pojistkou.
--      email_rezervuj      – totéž pro e-maily (volá _shared/resend.ts).
--   3. bezpecnostni_audit  – změny členství a rolí, API tokenů a nároků
--                            (triggery; jen zápis, čte jen majitel aplikace).
--   4. hlidac_behy         – heartbeat syntetického hlídače (alerts-check)
--      hlidani_nastaveni   – po kolika minutách ticha je to poplach.
--      bezpecnost_podnety  – podklady pro poplachy v alerts-check.
--   5. Owner RPC: owner_pojistky_stav, owner_pojistka_nastav,
--      owner_pojistka_servis, owner_hlidani_nastav, owner_bezpecnostni_audit.
--
-- ZÁMKY: nové tabulky jsou prázdné; ALTER se týká jen owner_provoz_audit
-- (výměna CHECK, v produkci 0 řádků) – žádná velká tabulka se nezamyká.
--
-- ROLLBACK (audit a log se ztratí – před rollbackem export):
--   drop function if exists public.owner_bezpecnostni_audit(integer),
--     public.owner_hlidani_nastav(integer, text, text), public.owner_pojistka_servis(uuid, text, integer, text, text),
--     public.owner_pojistka_nastav(text, jsonb, text, text), public.owner_pojistky_stav(),
--     public.bezpecnost_podnety(timestamptz), public.hlidac_zapis_beh(text, integer, integer, boolean),
--     public.email_rezervuj(uuid, text, integer), public._pojistka_kontrola(text, uuid, integer),
--     public._pojistka_zablokuj(text, uuid, text, jsonb), public._bezpecnostni_audit_zapis() cascade,
--     public._bezpecnostni_audit_jen_zapis() cascade;
--   drop table if exists public.bezpecnostni_audit, public.hlidac_behy, public.hlidani_nastaveni,
--     public.email_odeslane, public.pojistky_udalosti, public.pojistky_servis, public.pojistky_odesilani;
--   a sms_rezervuj vrátit z 20261208110000_tarify_doplneni.sql.

-- ════════════════════════════════════════════════════════════════════════
-- 1. Nastavení pojistek
-- ════════════════════════════════════════════════════════════════════════
--
-- Stropy jsou za posledních 24 hodin (klouzavé okno, ne kalendářní den:
-- útok kolem půlnoci tak nedostane dvojnásobek). SMS se počítají v segmentech
-- (to, co platíme Twiliu), e-maily v příjemcích (to, co počítá Resend).
-- null = bez stropu. Výchozí hodnoty jsou řádově nad dnešním provozem.

create table if not exists public.pojistky_odesilani (
  kanal text primary key check (kanal in ('sms', 'email')),
  vypnuto boolean not null default false,
  duvod text check (duvod is null or char_length(duvod) <= 1000),
  strop_den_platforma integer check (strop_den_platforma is null or strop_den_platforma >= 0),
  strop_den_servis integer check (strop_den_servis is null or strop_den_servis >= 0),
  strop_minuta_platforma integer check (strop_minuta_platforma is null or strop_minuta_platforma >= 0),
  strop_minuta_servis integer check (strop_minuta_servis is null or strop_minuta_servis >= 0),
  -- Poplach (alerts-check): víc než tolik za hodinu na celé platformě.
  poplach_hodina integer check (poplach_hodina is null or poplach_hodina >= 1),
  zmeneno_at timestamptz not null default now(),
  zmenil uuid
);
comment on table public.pojistky_odesilani is
  'Vypínač a stropy odchozích SMS a e-mailů za celou platformu. Mění jen majitel aplikace (owner_pojistka_nastav), čtou sms_rezervuj a email_rezervuj.';

insert into public.pojistky_odesilani (kanal, strop_den_platforma, strop_den_servis, strop_minuta_platforma, strop_minuta_servis, poplach_hodina)
values ('sms', 500, 150, 60, 20, 50),
       ('email', 600, 200, 60, 30, 80)
on conflict (kanal) do nothing;

create table if not exists public.pojistky_servis (
  service_id uuid not null references public.services(id) on delete cascade,
  kanal text not null check (kanal in ('sms', 'email')),
  -- Denní strop jen pro tento servis (přebíjí strop_den_servis).
  strop_den integer not null check (strop_den >= 0),
  duvod text check (duvod is null or char_length(duvod) <= 1000),
  zmeneno_at timestamptz not null default now(),
  zmenil uuid,
  primary key (service_id, kanal)
);
comment on table public.pojistky_servis is 'Výjimka denního stropu SMS/e-mailů pro jeden servis. Mění jen majitel aplikace (owner_pojistka_servis).';

create table if not exists public.pojistky_udalosti (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kanal text not null check (kanal in ('sms', 'email')),
  -- Bez FK: záznam přežije smazání servisu.
  service_id uuid,
  duvod text not null check (duvod in ('vypnuto', 'strop_den_platforma', 'strop_den_servis', 'strop_minuta_platforma', 'strop_minuta_servis')),
  detail jsonb
);
create index if not exists pojistky_udalosti_at on public.pojistky_udalosti (at desc);
comment on table public.pojistky_udalosti is 'Odeslání, která zastavila pojistka (vypínač nebo strop). Bez textu zprávy a adres.';

-- Počítadlo odchozích e-mailů. Žádné adresy ani obsah – jen kdo, kolik, kdy.
create table if not exists public.email_odeslane (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  service_id uuid,
  druh text not null check (druh ~ '^[a-z_]{2,40}$'),
  prijemcu integer not null check (prijemcu between 1 and 1000)
);
create index if not exists email_odeslane_at on public.email_odeslane (at);
create index if not exists email_odeslane_servis on public.email_odeslane (service_id, at) where service_id is not null;
comment on table public.email_odeslane is 'Odchozí e-maily přes Resend (počty pro stropy a poplachy). Bez adres a obsahu. Zapisuje jen email_rezervuj.';

-- SMS: spotřeba za časové okno (rezervace mimo „uvolneno“).
create index if not exists sms_rezervace_cas_idx on public.sms_rezervace (created_at) where stav <> 'uvolneno';

-- ════════════════════════════════════════════════════════════════════════
-- 2. Kontrola pojistky
-- ════════════════════════════════════════════════════════════════════════

create or replace function public._pojistka_zablokuj(p_kanal text, p_service_id uuid, p_duvod text, p_detail jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.pojistky_udalosti (kanal, service_id, duvod, detail) values (p_kanal, p_service_id, p_duvod, p_detail);
  return jsonb_build_object('duvod', p_duvod) || coalesce(p_detail, '{}'::jsonb);
end $$;
revoke all on function public._pojistka_zablokuj(text, uuid, text, jsonb) from public, anon, authenticated;

-- Vrací null (smí se odeslat), nebo jsonb s důvodem (a zapíše událost).
-- Volající drží zámek kanálu (pojistka:<kanal>), takže souběžná odeslání
-- strop nepřetáhnou.
create or replace function public._pojistka_kontrola(p_kanal text, p_service_id uuid, p_pocet integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.pojistky_odesilani%rowtype;
  v_strop_servis integer;
  v_den_platforma integer;
  v_den_servis integer;
  v_min_platforma integer;
  v_min_servis integer;
begin
  select * into c from public.pojistky_odesilani where kanal = p_kanal;
  -- Chybějící řádek = nikdo pojistky nenastavil → vypnuto (fail closed).
  if c.kanal is null then
    return public._pojistka_zablokuj(p_kanal, p_service_id, 'vypnuto', jsonb_build_object('chybi_nastaveni', true));
  end if;
  if c.vypnuto then
    return public._pojistka_zablokuj(p_kanal, p_service_id, 'vypnuto', null);
  end if;

  if p_kanal = 'sms' then
    select coalesce(sum(segmenty), 0), coalesce(sum(segmenty) filter (where service_id = p_service_id), 0),
           count(*) filter (where created_at > now() - interval '1 minute'),
           count(*) filter (where created_at > now() - interval '1 minute' and service_id = p_service_id)
      into v_den_platforma, v_den_servis, v_min_platforma, v_min_servis
      from public.sms_rezervace
     where created_at > now() - interval '24 hours' and stav <> 'uvolneno';
  else
    select coalesce(sum(prijemcu), 0), coalesce(sum(prijemcu) filter (where service_id = p_service_id), 0),
           count(*) filter (where at > now() - interval '1 minute'),
           count(*) filter (where at > now() - interval '1 minute' and service_id = p_service_id)
      into v_den_platforma, v_den_servis, v_min_platforma, v_min_servis
      from public.email_odeslane
     where at > now() - interval '24 hours';
  end if;

  if c.strop_minuta_platforma is not null and v_min_platforma + 1 > c.strop_minuta_platforma then
    return public._pojistka_zablokuj(p_kanal, p_service_id, 'strop_minuta_platforma', jsonb_build_object('pocet', v_min_platforma, 'strop', c.strop_minuta_platforma));
  end if;
  if c.strop_den_platforma is not null and v_den_platforma + p_pocet > c.strop_den_platforma then
    return public._pojistka_zablokuj(p_kanal, p_service_id, 'strop_den_platforma', jsonb_build_object('pocet', v_den_platforma, 'strop', c.strop_den_platforma));
  end if;
  if p_service_id is not null then
    if c.strop_minuta_servis is not null and v_min_servis + 1 > c.strop_minuta_servis then
      return public._pojistka_zablokuj(p_kanal, p_service_id, 'strop_minuta_servis', jsonb_build_object('pocet', v_min_servis, 'strop', c.strop_minuta_servis));
    end if;
    select strop_den into v_strop_servis from public.pojistky_servis where service_id = p_service_id and kanal = p_kanal;
    v_strop_servis := coalesce(v_strop_servis, c.strop_den_servis);
    if v_strop_servis is not null and v_den_servis + p_pocet > v_strop_servis then
      return public._pojistka_zablokuj(p_kanal, p_service_id, 'strop_den_servis', jsonb_build_object('pocet', v_den_servis, 'strop', v_strop_servis));
    end if;
  end if;
  return null;
end $$;
revoke all on function public._pojistka_kontrola(text, uuid, integer) from public, anon, authenticated;

-- ── SMS: sms_rezervuj s pojistkou ───────────────────────────────────────────
-- Stejné jako v 20261208110000_tarify_doplneni.sql, navíc krok „pojistka“
-- mezi idempotencí a nárokem. Opakovaný požadavek na už odeslanou zprávu
-- projde i při vypnutí (nic se neodesílá, jen se vrátí původní výsledek).
-- Výsledek navíc: vysledek = 'pojistka', duvod.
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
  v_pojistka jsonb;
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

  -- Pojistka platformy (vypínač, denní a minutové stropy). Zámek kanálu až
  -- po zámku servisu – pořadí je všude stejné, takže nehrozí deadlock.
  perform pg_advisory_xact_lock(hashtext('pojistka:sms'));
  v_pojistka := public._pojistka_kontrola('sms', p_service_id, p_segmenty);
  if v_pojistka is not null then
    return jsonb_build_object('vysledek', 'pojistka') || v_pojistka;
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
           plati_do = now() + interval '10 minutes', updated_at = now(), created_at = now()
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

-- ── E-mail: email_rezervuj ──────────────────────────────────────────────────
-- Volá _shared/resend.ts před každým odesláním. p_service_id = servis, za
-- který e-mail odchází (null = platforma: pozvánky bez servisu, kontaktní
-- formulář webu, faktury Jobi…). p_prijemcu = počet adres (to+cc+bcc).
--
-- Druh 'poplach' (e-mail majiteli z alerts-check) vypínač ani stropy
-- nezastaví: když se něco děje, majitel se to dozvědět musí. Poplachy tlumí
-- alert_events (stejný druh nejvýš jednou za 6 h), takže je nejde zneužít.
-- Do počítadla se ale zapíšou.
--
-- Výsledek: { ok: true } nebo { ok: false, duvod, pocet?, strop? }.
create or replace function public.email_rezervuj(p_service_id uuid, p_druh text, p_prijemcu integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pojistka jsonb;
  v_druh text := coalesce(nullif(btrim(p_druh), ''), 'ostatni');
begin
  if p_prijemcu is null or p_prijemcu < 1 then
    raise exception 'Počet příjemců musí být aspoň 1.';
  end if;
  if v_druh !~ '^[a-z_]{2,40}$' then v_druh := 'ostatni'; end if;
  perform pg_advisory_xact_lock(hashtext('pojistka:email'));
  if v_druh <> 'poplach' then
    v_pojistka := public._pojistka_kontrola('email', p_service_id, p_prijemcu);
    if v_pojistka is not null then
      return jsonb_build_object('ok', false) || v_pojistka;
    end if;
  end if;
  insert into public.email_odeslane (service_id, druh, prijemcu) values (p_service_id, v_druh, least(p_prijemcu, 1000));
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.email_rezervuj(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.email_rezervuj(uuid, text, integer) to service_role;

-- ════════════════════════════════════════════════════════════════════════
-- 3. Bezpečnostní audit: členství, role, API tokeny, nároky
-- ════════════════════════════════════════════════════════════════════════
--
-- Triggery, ne zápis z aplikace: změnu zachytí ať jde přes edge funkci
-- (service_role), RPC, migraci nebo ruční SQL. owner_audit to neuměl – psal
-- ho jen klient nového adminu (fire-and-forget), takže změny přes edge
-- funkce (team-update-role, entitlements-manage) nebo starší panel nikde
-- nebyly. kdo = auth.uid(); u service_role je null, pak se vezme hlavička
-- x-jobi-kdo (posílá ji team-update-role), ale jen od service_role.

create table if not exists public.bezpecnostni_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  tabulka text not null check (tabulka in ('service_memberships', 'api_tokens', 'service_entitlements')),
  akce text not null check (akce in ('insert', 'update', 'delete')),
  -- Bez FK: záznam přežije smazání servisu i uživatele.
  service_id uuid,
  -- Koho/čeho se změna týká (user_id člena, id tokenu, modul nároku).
  subjekt text,
  kdo uuid,
  -- Role, pod kterou změna prošla (authenticated, service_role, postgres…).
  kdo_role text,
  pred jsonb,
  po jsonb
);
create index if not exists bezpecnostni_audit_at on public.bezpecnostni_audit (at desc);
create index if not exists bezpecnostni_audit_servis on public.bezpecnostni_audit (service_id, at desc) where service_id is not null;
comment on table public.bezpecnostni_audit is
  'Změny členství a rolí, API tokenů a nároků (triggery). Jen zápis, nikdo needituje ani nemaže; čte jen majitel aplikace. Tajemství (hash tokenu) se neukládají.';

create or replace function public._bezpecnostni_audit_jen_zapis()
returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'Bezpečnostní audit nelze upravit ani smazat.' using errcode = '42501';
end $$;
drop trigger if exists bezpecnostni_audit_jen_zapis on public.bezpecnostni_audit;
create trigger bezpecnostni_audit_jen_zapis before update or delete on public.bezpecnostni_audit
  for each row execute function public._bezpecnostni_audit_jen_zapis();
drop trigger if exists bezpecnostni_audit_bez_truncate on public.bezpecnostni_audit;
create trigger bezpecnostni_audit_bez_truncate before truncate on public.bezpecnostni_audit
  for each statement execute function public._bezpecnostni_audit_jen_zapis();

create or replace function public._bezpecnostni_audit_zapis()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), auth.jwt() ->> 'role', current_user);
  v_kdo uuid := auth.uid();
  v_hlavicka text;
  v_pred jsonb;
  v_po jsonb;
  v_service uuid;
  v_subjekt text;
begin
  if v_kdo is null and v_role = 'service_role' then
    begin
      v_hlavicka := nullif(current_setting('request.headers', true), '')::json ->> 'x-jobi-kdo';
      if v_hlavicka ~* '^[0-9a-f-]{36}$' then v_kdo := v_hlavicka::uuid; end if;
    exception when others then
      v_kdo := null;
    end;
  end if;

  if tg_table_name = 'service_memberships' then
    if tg_op = 'UPDATE' and old.role is not distinct from new.role and old.pozastaveno is not distinct from new.pozastaveno then
      return null;
    end if;
    if tg_op <> 'INSERT' then v_pred := jsonb_build_object('role', old.role, 'pozastaveno', old.pozastaveno); end if;
    if tg_op <> 'DELETE' then v_po := jsonb_build_object('role', new.role, 'pozastaveno', new.pozastaveno); end if;
    v_service := case when tg_op = 'DELETE' then old.service_id else new.service_id end;
    v_subjekt := (case when tg_op = 'DELETE' then old.user_id else new.user_id end)::text;
  elsif tg_table_name = 'api_tokens' then
    if tg_op = 'UPDATE' and old.revoked_at is not distinct from new.revoked_at and old.scopes is not distinct from new.scopes then
      return null;
    end if;
    -- Nikdy token_hash.
    if tg_op <> 'INSERT' then v_pred := jsonb_build_object('nazev', old.name, 'scopes', to_jsonb(old.scopes), 'odvolan', old.revoked_at is not null); end if;
    if tg_op <> 'DELETE' then v_po := jsonb_build_object('nazev', new.name, 'scopes', to_jsonb(new.scopes), 'odvolan', new.revoked_at is not null, 'vytvoril', new.created_by); end if;
    v_service := case when tg_op = 'DELETE' then old.service_id else new.service_id end;
    v_subjekt := (case when tg_op = 'DELETE' then old.id else new.id end)::text;
  else -- service_entitlements
    if tg_op <> 'INSERT' then v_pred := jsonb_build_object('aktivni', old.active, 'kvota', old.quota, 'plati_do', old.valid_until, 'zdroj', old.zdroj); end if;
    if tg_op <> 'DELETE' then v_po := jsonb_build_object('aktivni', new.active, 'kvota', new.quota, 'plati_do', new.valid_until, 'zdroj', new.zdroj); end if;
    if tg_op = 'UPDATE' and v_pred = v_po then return null; end if;
    v_service := case when tg_op = 'DELETE' then old.service_id else new.service_id end;
    v_subjekt := case when tg_op = 'DELETE' then old.module else new.module end;
  end if;

  insert into public.bezpecnostni_audit (tabulka, akce, service_id, subjekt, kdo, kdo_role, pred, po)
  values (tg_table_name, lower(tg_op), v_service, v_subjekt, v_kdo, left(v_role, 40), v_pred, v_po);
  return null;
end $$;
revoke all on function public._bezpecnostni_audit_zapis() from public, anon, authenticated;

drop trigger if exists trg_bezpecnostni_audit on public.service_memberships;
create trigger trg_bezpecnostni_audit after insert or update or delete on public.service_memberships
  for each row execute function public._bezpecnostni_audit_zapis();
drop trigger if exists trg_bezpecnostni_audit on public.api_tokens;
create trigger trg_bezpecnostni_audit after insert or update or delete on public.api_tokens
  for each row execute function public._bezpecnostni_audit_zapis();
drop trigger if exists trg_bezpecnostni_audit on public.service_entitlements;
create trigger trg_bezpecnostni_audit after insert or update or delete on public.service_entitlements
  for each row execute function public._bezpecnostni_audit_zapis();

-- ════════════════════════════════════════════════════════════════════════
-- 4. Hlídání hlídače
-- ════════════════════════════════════════════════════════════════════════

create table if not exists public.hlidac_behy (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  zdroj text not null check (zdroj in ('hlidac')),
  selhani integer not null default 0 check (selhani >= 0),
  pokusy integer not null default 1 check (pokusy between 1 and 10),
  nanecisto boolean not null default false
);
create index if not exists hlidac_behy_at on public.hlidac_behy (at desc);
comment on table public.hlidac_behy is 'Heartbeat syntetického hlídače (scripts/hlidac → alerts-check). Drží se 30 dní.';

create table if not exists public.hlidani_nastaveni (
  id boolean primary key default true check (id),
  -- Poplach, když hlídač neproběhl déle než tolik minut (null = nehlídat).
  hlidac_max_minut integer check (hlidac_max_minut is null or hlidac_max_minut between 15 and 10080),
  zmeneno_at timestamptz not null default now(),
  zmenil uuid
);
insert into public.hlidani_nastaveni (id, hlidac_max_minut) values (true, 60) on conflict (id) do nothing;
comment on table public.hlidani_nastaveni is 'Nastavení hlídání (jeden řádek). Mění jen majitel aplikace (owner_hlidani_nastav).';

-- Zápis běhu z alerts-check (service_role) + úklid starších než 30 dní.
create or replace function public.hlidac_zapis_beh(p_zdroj text, p_selhani integer, p_pokusy integer, p_nanecisto boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.hlidac_behy (zdroj, selhani, pokusy, nanecisto)
  values (p_zdroj, greatest(coalesce(p_selhani, 0), 0), least(greatest(coalesce(p_pokusy, 1), 1), 10), coalesce(p_nanecisto, false));
  delete from public.hlidac_behy where at < now() - interval '30 days';
end $$;
revoke all on function public.hlidac_zapis_beh(text, integer, integer, boolean) from public, anon, authenticated;
grant execute on function public.hlidac_zapis_beh(text, integer, integer, boolean) to service_role;

-- ── RLS: čte jen majitel aplikace, klient nezapisuje nikam ─────────────────
do $$
declare t text;
begin
  foreach t in array array['pojistky_odesilani', 'pojistky_servis', 'pojistky_udalosti', 'email_odeslane', 'bezpecnostni_audit', 'hlidac_behy', 'hlidani_nastaveni'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_root', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.je_root_owner()))', t || '_root', t);
    execute format('revoke all on public.%I from anon, public', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- ════════════════════════════════════════════════════════════════════════
-- 5. Podklady pro poplachy (alerts-check)
-- ════════════════════════════════════════════════════════════════════════
--
-- Jen počty a identifikátory, žádné osobní údaje. Vyhodnocení (co už je
-- poplach) dělá _shared/bezpecnost.ts – je to čistá funkce s testy.
create or replace function public.bezpecnost_podnety(p_od timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with
  nast as (select * from public.pojistky_odesilani),
  sms as (
    select coalesce(sum(segmenty) filter (where created_at >= p_od), 0) as okno,
           coalesce(sum(segmenty) filter (where created_at < p_od and created_at >= p_od - interval '7 days'), 0) as tyden
      from public.sms_rezervace
     where created_at >= p_od - interval '7 days' and stav <> 'uvolneno'),
  em as (
    select coalesce(sum(prijemcu) filter (where at >= p_od), 0) as okno,
           coalesce(sum(prijemcu) filter (where at < p_od and at >= p_od - interval '7 days'), 0) as tyden
      from public.email_odeslane
     where at >= p_od - interval '7 days')
  select jsonb_build_object(
    'okno_minut', greatest(1, round(extract(epoch from (now() - p_od)) / 60))::int,
    'sms', (select jsonb_build_object('okno', sms.okno, 'tyden', sms.tyden,
              'prah', (select poplach_hodina from nast where kanal = 'sms'),
              'vypnuto', coalesce((select vypnuto from nast where kanal = 'sms'), true)) from sms),
    'email', (select jsonb_build_object('okno', em.okno, 'tyden', em.tyden,
              'prah', (select poplach_hodina from nast where kanal = 'email'),
              'vypnuto', coalesce((select vypnuto from nast where kanal = 'email'), true)) from em),
    'zablokovano', coalesce((select jsonb_agg(jsonb_build_object('kanal', kanal, 'duvod', duvod, 'pocet', n, 'servisu', s))
        from (select kanal, duvod, count(*) n, count(distinct service_id) s from public.pojistky_udalosti
               where at >= p_od group by kanal, duvod) z), '[]'::jsonb),
    'api_tokeny', coalesce((select jsonb_agg(jsonb_build_object('service_id', service_id, 'nazev', left(name, 80), 'scopes', to_jsonb(scopes), 'at', created_at) order by created_at)
        from (select * from public.api_tokens where created_at >= p_od order by created_at limit 20) t), '[]'::jsonb),
    -- Nová role admin/owner: změna role, nebo nový člen v servisu, který
    -- existoval už předtím (založení servisu s prvním majitelem je běžné).
    -- Skrytý root owner (přidává ho trigger ke každému servisu) se nepočítá.
    'role', coalesce((select jsonb_agg(jsonb_build_object('service_id', a.service_id, 'user_id', a.subjekt, 'akce', a.akce,
                       'pred', a.pred ->> 'role', 'po', a.po ->> 'role', 'kdo_role', a.kdo_role, 'at', a.at) order by a.at)
        from (select a.* from public.bezpecnostni_audit a
               left join public.services s on s.id = a.service_id
              where a.at >= p_od and a.tabulka = 'service_memberships'
                and a.po ->> 'role' in ('owner', 'admin')
                and (a.akce = 'update' and a.pred ->> 'role' is distinct from a.po ->> 'role'
                     or a.akce = 'insert' and (s.created_at is null or s.created_at < a.at - interval '10 minutes'))
                and not public.je_root_owner_id(case when a.subjekt ~* '^[0-9a-f-]{36}$' then a.subjekt::uuid end)
              order by a.at limit 20) a), '[]'::jsonb),
    -- SMS bez stropu (quota null) – jen ruční výjimka; z billingu nikdy.
    'sms_bez_stropu', coalesce((select jsonb_agg(jsonb_build_object('service_id', service_id, 'kdo_role', kdo_role, 'at', at) order by at)
        from (select * from public.bezpecnostni_audit
               where at >= p_od and tabulka = 'service_entitlements' and subjekt = 'sms' and akce <> 'delete'
                 and (po ? 'kvota') and po -> 'kvota' = 'null'::jsonb and coalesce((po ->> 'aktivni')::boolean, false)
                 and (pred is null or pred -> 'kvota' is distinct from 'null'::jsonb)
               order by at limit 20) e), '[]'::jsonb),
    'hlidac', jsonb_build_object(
      'posledni', (select max(at) from public.hlidac_behy),
      'max_minut', (select hlidac_max_minut from public.hlidani_nastaveni where id))
  )
$$;
revoke all on function public.bezpecnost_podnety(timestamptz) from public, anon, authenticated;
grant execute on function public.bezpecnost_podnety(timestamptz) to service_role;

-- ════════════════════════════════════════════════════════════════════════
-- 6. Owner: stav a nastavení (Owner → Provoz → Pojistky)
-- ════════════════════════════════════════════════════════════════════════

alter table public.owner_provoz_audit drop constraint if exists owner_provoz_audit_objekt_check;
alter table public.owner_provoz_audit add constraint owner_provoz_audit_objekt_check
  check (objekt in ('chyba', 'incident', 'flag', 'skupina', 'pojistka', 'hlidani'));

create or replace function public.owner_pojistky_stav()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'kanaly', coalesce((select jsonb_agg(to_jsonb(p) || jsonb_build_object(
        'den', case p.kanal
                 when 'sms' then (select coalesce(sum(segmenty), 0) from public.sms_rezervace where created_at > now() - interval '24 hours' and stav <> 'uvolneno')
                 else (select coalesce(sum(prijemcu), 0) from public.email_odeslane where at > now() - interval '24 hours') end,
        'hodina', case p.kanal
                 when 'sms' then (select coalesce(sum(segmenty), 0) from public.sms_rezervace where created_at > now() - interval '1 hour' and stav <> 'uvolneno')
                 else (select coalesce(sum(prijemcu), 0) from public.email_odeslane where at > now() - interval '1 hour') end,
        'zablokovano_den', (select count(*) from public.pojistky_udalosti u where u.kanal = p.kanal and u.at > now() - interval '24 hours'))
      order by p.kanal) from public.pojistky_odesilani p), '[]'::jsonb),
    'vyjimky', coalesce((select jsonb_agg(to_jsonb(v) order by v.kanal, v.service_id) from public.pojistky_servis v), '[]'::jsonb),
    'udalosti', coalesce((select jsonb_agg(to_jsonb(u) order by u.at desc) from (select * from public.pojistky_udalosti order by at desc limit 50) u), '[]'::jsonb),
    'hlidac', jsonb_build_object(
      'posledni', (select max(at) from public.hlidac_behy),
      'behu_24h', (select count(*) from public.hlidac_behy where at > now() - interval '24 hours'),
      'max_minut', (select hlidac_max_minut from public.hlidani_nastaveni where id)),
    'historie', coalesce((select jsonb_agg(to_jsonb(a) order by a.at desc) from (
        select objekt, objekt_id, akce, puvodni, nove, duvod, at from public.owner_provoz_audit
         where objekt in ('pojistka', 'hlidani') order by at desc limit 50) a), '[]'::jsonb)
  );
end $$;
revoke all on function public.owner_pojistky_stav() from public, anon;
grant execute on function public.owner_pojistky_stav() to authenticated;

-- Vypínač a stropy kanálu. p_zmeny: { vypnuto?, strop_den_platforma?, strop_den_servis?,
-- strop_minuta_platforma?, strop_minuta_servis?, poplach_hodina? } – klíč s null = bez stropu,
-- chybějící klíč = beze změny. Důvod je povinný (aspoň 5 znaků).
create or replace function public.owner_pojistka_nastav(p_kanal text, p_zmeny jsonb, p_duvod text, p_klic text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_pred public.pojistky_odesilani;
  v_po public.pojistky_odesilani;
  k text;
  v_cislo integer;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if p_kanal not in ('sms', 'email') then raise exception 'Neznámý kanál.' using errcode = '22023'; end if;
  if p_zmeny is null or jsonb_typeof(p_zmeny) <> 'object' or p_zmeny = '{}'::jsonb then raise exception 'Nic ke změně.' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_duvod, ''))) < 5 then raise exception 'Změna pojistky potřebuje důvod (aspoň 5 znaků).' using errcode = '22023'; end if;
  if p_klic is null or char_length(p_klic) < 8 then raise exception 'Chybí klíč operace.' using errcode = '22023'; end if;
  if exists (select 1 from public.owner_provoz_audit where klic = p_klic) then
    return jsonb_build_object('ok', true, 'opakovani', true);
  end if;
  for k in select jsonb_object_keys(p_zmeny) loop
    if k not in ('vypnuto', 'strop_den_platforma', 'strop_den_servis', 'strop_minuta_platforma', 'strop_minuta_servis', 'poplach_hodina') then
      raise exception 'Neznámé nastavení %.', k using errcode = '22023';
    end if;
    if k = 'vypnuto' then
      if jsonb_typeof(p_zmeny -> k) <> 'boolean' then raise exception 'Vypínač musí být ano/ne.' using errcode = '22023'; end if;
    elsif jsonb_typeof(p_zmeny -> k) <> 'null' then
      if jsonb_typeof(p_zmeny -> k) <> 'number' then raise exception 'Strop % musí být číslo.', k using errcode = '22023'; end if;
      v_cislo := (p_zmeny ->> k)::numeric::integer;
      if v_cislo < (case when k = 'poplach_hodina' then 1 else 0 end) or v_cislo > 1000000 then
        raise exception 'Strop % je mimo rozsah.', k using errcode = '22023';
      end if;
    end if;
  end loop;

  select * into v_pred from public.pojistky_odesilani where kanal = p_kanal for update;
  if v_pred.kanal is null then
    insert into public.pojistky_odesilani (kanal, vypnuto) values (p_kanal, true) returning * into v_pred;
  end if;
  update public.pojistky_odesilani set
    vypnuto = case when p_zmeny ? 'vypnuto' then (p_zmeny ->> 'vypnuto')::boolean else vypnuto end,
    strop_den_platforma = case when p_zmeny ? 'strop_den_platforma' then (p_zmeny ->> 'strop_den_platforma')::numeric::integer else strop_den_platforma end,
    strop_den_servis = case when p_zmeny ? 'strop_den_servis' then (p_zmeny ->> 'strop_den_servis')::numeric::integer else strop_den_servis end,
    strop_minuta_platforma = case when p_zmeny ? 'strop_minuta_platforma' then (p_zmeny ->> 'strop_minuta_platforma')::numeric::integer else strop_minuta_platforma end,
    strop_minuta_servis = case when p_zmeny ? 'strop_minuta_servis' then (p_zmeny ->> 'strop_minuta_servis')::numeric::integer else strop_minuta_servis end,
    poplach_hodina = case when p_zmeny ? 'poplach_hodina' then (p_zmeny ->> 'poplach_hodina')::numeric::integer else poplach_hodina end,
    duvod = btrim(p_duvod),
    zmeneno_at = now(),
    zmenil = auth.uid()
  where kanal = p_kanal
  returning * into v_po;

  insert into public.owner_provoz_audit (objekt, objekt_id, akce, puvodni, nove, duvod, klic, kdo)
  values ('pojistka', p_kanal,
          case when (p_zmeny ? 'vypnuto') and v_pred.vypnuto is distinct from v_po.vypnuto
               then case when v_po.vypnuto then 'vypnuto' else 'zapnuto' end else 'stropy' end,
          to_jsonb(v_pred) - 'zmenil' - 'zmeneno_at' - 'duvod', to_jsonb(v_po) - 'zmenil' - 'zmeneno_at' - 'duvod',
          btrim(p_duvod), p_klic, auth.uid());
  return jsonb_build_object('ok', true, 'opakovani', false, 'vypnuto', v_po.vypnuto);
end $$;
revoke all on function public.owner_pojistka_nastav(text, jsonb, text, text) from public, anon;
grant execute on function public.owner_pojistka_nastav(text, jsonb, text, text) to authenticated;

-- Výjimka denního stropu pro jeden servis (p_strop_den null = výjimku zrušit).
create or replace function public.owner_pojistka_servis(p_service_id uuid, p_kanal text, p_strop_den integer, p_duvod text, p_klic text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_pred public.pojistky_servis;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if p_kanal not in ('sms', 'email') then raise exception 'Neznámý kanál.' using errcode = '22023'; end if;
  if p_strop_den is not null and (p_strop_den < 0 or p_strop_den > 1000000) then raise exception 'Strop je mimo rozsah.' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_duvod, ''))) < 5 then raise exception 'Výjimka potřebuje důvod (aspoň 5 znaků).' using errcode = '22023'; end if;
  if p_klic is null or char_length(p_klic) < 8 then raise exception 'Chybí klíč operace.' using errcode = '22023'; end if;
  if exists (select 1 from public.owner_provoz_audit where klic = p_klic) then
    return jsonb_build_object('ok', true, 'opakovani', true);
  end if;
  if not exists (select 1 from public.services where id = p_service_id) then raise exception 'Servis neexistuje.' using errcode = '22023'; end if;
  select * into v_pred from public.pojistky_servis where service_id = p_service_id and kanal = p_kanal for update;
  if p_strop_den is null then
    delete from public.pojistky_servis where service_id = p_service_id and kanal = p_kanal;
  else
    insert into public.pojistky_servis (service_id, kanal, strop_den, duvod, zmenil)
    values (p_service_id, p_kanal, p_strop_den, btrim(p_duvod), auth.uid())
    on conflict (service_id, kanal) do update set strop_den = excluded.strop_den, duvod = excluded.duvod, zmeneno_at = now(), zmenil = excluded.zmenil;
  end if;
  insert into public.owner_provoz_audit (objekt, objekt_id, akce, puvodni, nove, duvod, klic, kdo)
  values ('pojistka', p_kanal || ':' || p_service_id::text, case when p_strop_den is null then 'vyjimka_zrusena' else 'vyjimka' end,
          case when v_pred.service_id is null then null else jsonb_build_object('strop_den', v_pred.strop_den) end,
          case when p_strop_den is null then null else jsonb_build_object('strop_den', p_strop_den) end,
          btrim(p_duvod), p_klic, auth.uid());
  return jsonb_build_object('ok', true, 'opakovani', false);
end $$;
revoke all on function public.owner_pojistka_servis(uuid, text, integer, text, text) from public, anon;
grant execute on function public.owner_pojistka_servis(uuid, text, integer, text, text) to authenticated;

create or replace function public.owner_hlidani_nastav(p_max_minut integer, p_duvod text, p_klic text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_pred integer;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if p_max_minut is not null and (p_max_minut < 15 or p_max_minut > 10080) then raise exception 'Zadej 15 až 10080 minut.' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_duvod, ''))) < 5 then raise exception 'Změna potřebuje důvod (aspoň 5 znaků).' using errcode = '22023'; end if;
  if p_klic is null or char_length(p_klic) < 8 then raise exception 'Chybí klíč operace.' using errcode = '22023'; end if;
  if exists (select 1 from public.owner_provoz_audit where klic = p_klic) then
    return jsonb_build_object('ok', true, 'opakovani', true);
  end if;
  select hlidac_max_minut into v_pred from public.hlidani_nastaveni where id for update;
  insert into public.hlidani_nastaveni (id, hlidac_max_minut, zmenil) values (true, p_max_minut, auth.uid())
  on conflict (id) do update set hlidac_max_minut = excluded.hlidac_max_minut, zmeneno_at = now(), zmenil = excluded.zmenil;
  insert into public.owner_provoz_audit (objekt, objekt_id, akce, puvodni, nove, duvod, klic, kdo)
  values ('hlidani', 'hlidac', 'max_minut', jsonb_build_object('max_minut', v_pred), jsonb_build_object('max_minut', p_max_minut), btrim(p_duvod), p_klic, auth.uid());
  return jsonb_build_object('ok', true, 'opakovani', false);
end $$;
revoke all on function public.owner_hlidani_nastav(integer, text, text) from public, anon;
grant execute on function public.owner_hlidani_nastav(integer, text, text) to authenticated;
