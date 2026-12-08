-- ============================================================================
-- Omezení příjemců: faktury e-mailem, potvrzení online rezervace, předvolby SMS.
-- ============================================================================
--
-- PROČ: Bezpečnostní audit (8. 12. 2026), nálezy V2, S2 a S7.
--   V2 – invoice-send-email bral příjemce, předmět i text od klienta a neměl
--        limit: přihlášený člen servisu s modulem Faktury tak měl odesílač
--        libovolného textu na libovolnou adresu z domény jobi.
--   S2 – veřejný rezervační formulář posílá potvrzení na adresu, kterou do
--        něj kdokoli napíše, bez CAPTCHA a bez limitu na adresu.
--   S7 – SMS šla na libovolné mezinárodní číslo (drahé destinace, SMS pumping).
--
-- CO:
--   1. limity_prijemcu          – nastavení (jeden řádek): denní limity faktur,
--                                 potvrzení rezervací a výchozí předvolby SMS.
--      sms_predvolby_servis     – výjimka předvoleb pro jeden servis.
--   2. faktury_odeslani         – rezervace odeslání faktury (bez adresy).
--      faktura_email_povol      – kontrola příjemce a denního limitu (service_role).
--   3. rezervace_potvrzeni      – odeslaná potvrzení rezervací (otisk adresy).
--      rezervace_potvrzeni_povol – limit na adresu a na servis (service_role).
--   4. sms_predvolby            – povolené předvolby servisu (service_role).
--   5. Owner RPC: owner_limity_prijemcu_stav, owner_limity_prijemcu_nastav,
--      owner_sms_predvolby_servis.
--
-- ZÁMKY: jen nové (prázdné) tabulky a výměna CHECK na owner_provoz_audit
-- (pár řádků). Žádná velká tabulka se nezamyká.
--
-- ROLLBACK:
--   drop function if exists public.owner_sms_predvolby_servis(uuid, text[], text, text),
--     public.owner_limity_prijemcu_nastav(jsonb, text, text), public.owner_limity_prijemcu_stav(),
--     public.sms_predvolby(uuid), public.rezervace_potvrzeni_povol(uuid, text),
--     public.faktura_email_povol(uuid, uuid, uuid, text, boolean), public._predvolby_platne(text[]);
--   drop table if exists public.rezervace_potvrzeni, public.faktury_odeslani,
--     public.sms_predvolby_servis, public.limity_prijemcu;
--   a CHECK owner_provoz_audit vrátit z 20261229100000.

-- ════════════════════════════════════════════════════════════════════════
-- 1. Nastavení
-- ════════════════════════════════════════════════════════════════════════

-- Předvolba: „+“ a 1–4 číslice. Pole 1–30 položek, bez duplicit.
create or replace function public._predvolby_platne(p text[])
returns boolean
language sql
immutable
set search_path = public
as $$
  select p is not null
     and cardinality(p) between 1 and 30
     and (select bool_and(x ~ '^\+[1-9][0-9]{0,3}$') from unnest(p) x)
     and (select count(distinct x) from unnest(p) x) = cardinality(p);
$$;

create table if not exists public.limity_prijemcu (
  id boolean primary key default true check (id),
  -- Faktury e-mailem za servis a 24 hodin.
  faktura_den integer not null default 100 check (faktura_den between 0 and 10000),
  -- Totéž ve zkušebním období (nárok na Faktury ze zdroje „zkusebni“).
  faktura_den_zkusebni integer not null default 20 check (faktura_den_zkusebni between 0 and 10000),
  -- Kolik z nich smí jít na jinou adresu, než má zákazník u dokladu.
  faktura_jina_adresa_den integer not null default 10 check (faktura_jina_adresa_den between 0 and 1000),
  -- Potvrzení online rezervací za servis a 24 hodin.
  rezervace_potvrzeni_den integer not null default 100 check (rezervace_potvrzeni_den between 0 and 10000),
  -- Potvrzení na jednu adresu za 24 hodin (napříč servisy).
  rezervace_na_adresu_den integer not null default 3 check (rezervace_na_adresu_den between 0 and 100),
  -- Předvolby, na které smí jít SMS, když servis nemá výjimku.
  sms_predvolby text[] not null default array['+420', '+421'] check (public._predvolby_platne(sms_predvolby)),
  zmeneno_at timestamptz not null default now(),
  zmenil uuid
);
insert into public.limity_prijemcu (id) values (true) on conflict (id) do nothing;
comment on table public.limity_prijemcu is 'Limity příjemců (jeden řádek): faktury e-mailem, potvrzení rezervací, povolené předvolby SMS. Mění jen majitel aplikace (owner_limity_prijemcu_nastav).';

create table if not exists public.sms_predvolby_servis (
  service_id uuid primary key references public.services(id) on delete cascade,
  predvolby text[] not null check (public._predvolby_platne(predvolby)),
  duvod text not null,
  zmeneno_at timestamptz not null default now(),
  zmenil uuid
);
comment on table public.sms_predvolby_servis is 'Povolené předvolby SMS pro jeden servis (nahrazuje výchozí z limity_prijemcu). Mění jen majitel aplikace.';

-- ════════════════════════════════════════════════════════════════════════
-- 2. Faktura e-mailem
-- ════════════════════════════════════════════════════════════════════════

create table if not exists public.faktury_odeslani (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  service_id uuid not null,
  invoice_id uuid not null,
  user_id uuid,
  jina_adresa boolean not null default false
);
create index if not exists faktury_odeslani_servis on public.faktury_odeslani (service_id, at);
comment on table public.faktury_odeslani is 'Odeslání faktur e-mailem (pro denní limit). Bez adresy – ta je v invoice_events. Drží se 30 dní.';

create or replace function public._shodna_adresa(a text, b text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select nullif(lower(btrim(coalesce(a, ''))), '') = nullif(lower(btrim(coalesce(b, ''))), '');
$$;

-- Povolí odeslání faktury a rovnou ho započítá. Příjemce musí být e-mail
-- zákazníka z dokladu, z karty zákazníka nebo ze zakázky, ke které doklad
-- patří. Jinou adresu jen s p_jina_adresa (obsluha ji výslovně potvrdila)
-- a s vlastním nižším limitem.
--   {ok: true, jina_adresa}
--   {ok: false, duvod: 'nenalezeno' | 'adresa' | 'limit' | 'limit_jina_adresa', strop?}
create or replace function public.faktura_email_povol(
  p_service_id uuid,
  p_invoice_id uuid,
  p_user_id uuid,
  p_prijemce text,
  p_jina_adresa boolean default false
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_inv record;
  v_shoda boolean;
  v_zkusebni boolean;
  v_lim public.limity_prijemcu%rowtype;
  v_strop integer;
  v_pocet integer;
  v_jinych integer;
begin
  p_prijemce := btrim(p_prijemce);
  if p_prijemce is null or p_prijemce !~ '^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$' or char_length(p_prijemce) > 254 then
    return jsonb_build_object('ok', false, 'duvod', 'adresa');
  end if;

  select i.id, i.customer_email, i.customer_id, i.ticket_id into v_inv
    from public.invoices i
   where i.id = p_invoice_id and i.service_id = p_service_id and i.deleted_at is null;
  if not found then
    return jsonb_build_object('ok', false, 'duvod', 'nenalezeno');
  end if;

  v_shoda := public._shodna_adresa(p_prijemce, v_inv.customer_email)
    or exists (select 1 from public.customers c
                where c.id = v_inv.customer_id and c.service_id = p_service_id
                  and public._shodna_adresa(p_prijemce, c.email))
    or exists (select 1 from public.tickets t
                where t.id = v_inv.ticket_id and t.service_id = p_service_id
                  and public._shodna_adresa(p_prijemce, t.customer_email));
  if not v_shoda and not coalesce(p_jina_adresa, false) then
    return jsonb_build_object('ok', false, 'duvod', 'adresa');
  end if;

  -- Souběžná odeslání jednoho servisu se řadí za sebe, ať limit nepřetáhnou.
  perform pg_advisory_xact_lock(hashtext('faktura_email:' || p_service_id::text));

  select * into v_lim from public.limity_prijemcu where id;
  if not found then
    -- Chybějící nastavení = zavřeno (stejně jako pojistky).
    return jsonb_build_object('ok', false, 'duvod', 'limit', 'strop', 0);
  end if;

  v_zkusebni := exists (
    select 1 from public.service_entitlements e
     where e.service_id = p_service_id and e.module = 'invoices' and e.active
       and (e.valid_until is null or e.valid_until > now()) and e.zdroj = 'zkusebni')
    and not exists (
    select 1 from public.service_entitlements e
     where e.service_id = p_service_id and e.module = 'invoices' and e.active
       and (e.valid_until is null or e.valid_until > now()) and e.zdroj <> 'zkusebni');
  v_strop := case when v_zkusebni then v_lim.faktura_den_zkusebni else v_lim.faktura_den end;

  select count(*), count(*) filter (where jina_adresa) into v_pocet, v_jinych
    from public.faktury_odeslani
   where service_id = p_service_id and at > now() - interval '24 hours';

  if v_pocet >= v_strop then
    return jsonb_build_object('ok', false, 'duvod', 'limit', 'strop', v_strop, 'zkusebni', v_zkusebni);
  end if;
  if not v_shoda and v_jinych >= v_lim.faktura_jina_adresa_den then
    return jsonb_build_object('ok', false, 'duvod', 'limit_jina_adresa', 'strop', v_lim.faktura_jina_adresa_den);
  end if;

  insert into public.faktury_odeslani (service_id, invoice_id, user_id, jina_adresa)
  values (p_service_id, p_invoice_id, p_user_id, not v_shoda);
  delete from public.faktury_odeslani where at < now() - interval '30 days';
  return jsonb_build_object('ok', true, 'jina_adresa', not v_shoda);
end $$;
revoke all on function public.faktura_email_povol(uuid, uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.faktura_email_povol(uuid, uuid, uuid, text, boolean) to service_role;
revoke all on function public._shodna_adresa(text, text) from public, anon, authenticated;

-- ════════════════════════════════════════════════════════════════════════
-- 3. Potvrzení online rezervace
-- ════════════════════════════════════════════════════════════════════════

create table if not exists public.rezervace_potvrzeni (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  service_id uuid not null,
  -- SHA-256 adresy (malými písmeny) – adresa sama se tu nedrží.
  adresa_otisk text not null check (adresa_otisk ~ '^[0-9a-f]{64}$')
);
create index if not exists rezervace_potvrzeni_servis on public.rezervace_potvrzeni (service_id, at);
create index if not exists rezervace_potvrzeni_adresa on public.rezervace_potvrzeni (adresa_otisk, at);
comment on table public.rezervace_potvrzeni is 'Odeslaná potvrzení online rezervací (otisk adresy, pro limit). Drží se 2 dny.';

-- {ok: true} | {ok: false, duvod: 'limit_adresa' | 'limit_servis'}
create or replace function public.rezervace_potvrzeni_povol(p_service_id uuid, p_adresa_otisk text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_lim public.limity_prijemcu%rowtype;
begin
  if p_adresa_otisk is null or p_adresa_otisk !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'duvod', 'limit_adresa');
  end if;
  perform pg_advisory_xact_lock(hashtext('rezervace_potvrzeni:' || p_service_id::text));
  select * into v_lim from public.limity_prijemcu where id;
  if not found then return jsonb_build_object('ok', false, 'duvod', 'limit_servis'); end if;

  if (select count(*) from public.rezervace_potvrzeni
       where adresa_otisk = p_adresa_otisk and at > now() - interval '24 hours') >= v_lim.rezervace_na_adresu_den then
    return jsonb_build_object('ok', false, 'duvod', 'limit_adresa');
  end if;
  if (select count(*) from public.rezervace_potvrzeni
       where service_id = p_service_id and at > now() - interval '24 hours') >= v_lim.rezervace_potvrzeni_den then
    return jsonb_build_object('ok', false, 'duvod', 'limit_servis');
  end if;

  insert into public.rezervace_potvrzeni (service_id, adresa_otisk) values (p_service_id, p_adresa_otisk);
  delete from public.rezervace_potvrzeni where at < now() - interval '2 days';
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.rezervace_potvrzeni_povol(uuid, text) from public, anon, authenticated;
grant execute on function public.rezervace_potvrzeni_povol(uuid, text) to service_role;

-- ════════════════════════════════════════════════════════════════════════
-- 4. Předvolby SMS
-- ════════════════════════════════════════════════════════════════════════

create or replace function public.sms_predvolby(p_service_id uuid)
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select predvolby from public.sms_predvolby_servis where service_id = p_service_id),
    (select sms_predvolby from public.limity_prijemcu where id),
    array['+420', '+421']);
$$;
revoke all on function public.sms_predvolby(uuid) from public, anon, authenticated;
grant execute on function public.sms_predvolby(uuid) to service_role;

-- ── RLS: čte jen majitel aplikace, klient nezapisuje nikam ─────────────────
do $$
declare t text;
begin
  foreach t in array array['limity_prijemcu', 'sms_predvolby_servis', 'faktury_odeslani', 'rezervace_potvrzeni'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_root', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.je_root_owner()))', t || '_root', t);
    execute format('revoke all on public.%I from anon, public', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- ════════════════════════════════════════════════════════════════════════
-- 5. Owner: stav a nastavení (Owner → Provoz → Pojistky)
-- ════════════════════════════════════════════════════════════════════════

alter table public.owner_provoz_audit drop constraint if exists owner_provoz_audit_objekt_check;
alter table public.owner_provoz_audit add constraint owner_provoz_audit_objekt_check
  check (objekt in ('chyba', 'incident', 'flag', 'skupina', 'pojistka', 'hlidani', 'limity'));

create or replace function public.owner_limity_prijemcu_stav()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'limity', (select to_jsonb(l) - 'id' from public.limity_prijemcu l where l.id),
    'predvolby_servisu', coalesce((
      select jsonb_agg(jsonb_build_object('service_id', p.service_id, 'nazev', s.name, 'predvolby', p.predvolby,
                                          'duvod', p.duvod, 'zmeneno_at', p.zmeneno_at) order by s.name)
        from public.sms_predvolby_servis p left join public.services s on s.id = p.service_id), '[]'::jsonb),
    'dnes', jsonb_build_object(
      'faktury', (select count(*) from public.faktury_odeslani where at > now() - interval '24 hours'),
      'faktury_jina_adresa', (select count(*) from public.faktury_odeslani where jina_adresa and at > now() - interval '24 hours'),
      'potvrzeni_rezervaci', (select count(*) from public.rezervace_potvrzeni where at > now() - interval '24 hours')));
end $$;
revoke all on function public.owner_limity_prijemcu_stav() from public, anon;
grant execute on function public.owner_limity_prijemcu_stav() to authenticated;

-- p_zmeny: jen klíče, které se mění. Čísla jako číslo, předvolby jako pole.
create or replace function public.owner_limity_prijemcu_nastav(p_zmeny jsonb, p_duvod text, p_klic text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_pred jsonb;
  v_po jsonb;
  k text;
  v_povolene text[] := array['faktura_den', 'faktura_den_zkusebni', 'faktura_jina_adresa_den',
                             'rezervace_potvrzeni_den', 'rezervace_na_adresu_den', 'sms_predvolby'];
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_duvod, ''))) < 5 then raise exception 'Změna potřebuje důvod (aspoň 5 znaků).' using errcode = '22023'; end if;
  if p_klic is null or char_length(p_klic) < 8 then raise exception 'Chybí klíč operace.' using errcode = '22023'; end if;
  if p_zmeny is null or jsonb_typeof(p_zmeny) <> 'object' or p_zmeny = '{}'::jsonb then
    raise exception 'Není co měnit.' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p_zmeny) loop
    if not k = any (v_povolene) then raise exception 'Neznámé nastavení: %', k using errcode = '22023'; end if;
  end loop;
  if exists (select 1 from public.owner_provoz_audit where klic = p_klic) then
    return jsonb_build_object('ok', true, 'opakovani', true);
  end if;

  select to_jsonb(l) - 'id' - 'zmeneno_at' - 'zmenil' into v_pred from public.limity_prijemcu l where l.id for update;
  update public.limity_prijemcu set
    faktura_den = coalesce((p_zmeny->>'faktura_den')::integer, faktura_den),
    faktura_den_zkusebni = coalesce((p_zmeny->>'faktura_den_zkusebni')::integer, faktura_den_zkusebni),
    faktura_jina_adresa_den = coalesce((p_zmeny->>'faktura_jina_adresa_den')::integer, faktura_jina_adresa_den),
    rezervace_potvrzeni_den = coalesce((p_zmeny->>'rezervace_potvrzeni_den')::integer, rezervace_potvrzeni_den),
    rezervace_na_adresu_den = coalesce((p_zmeny->>'rezervace_na_adresu_den')::integer, rezervace_na_adresu_den),
    sms_predvolby = coalesce(
      case when p_zmeny ? 'sms_predvolby' then array(select jsonb_array_elements_text(p_zmeny->'sms_predvolby')) end,
      sms_predvolby),
    zmeneno_at = now(),
    zmenil = auth.uid()
  where id;
  select to_jsonb(l) - 'id' - 'zmeneno_at' - 'zmenil' into v_po from public.limity_prijemcu l where l.id;

  insert into public.owner_provoz_audit (objekt, objekt_id, akce, puvodni, nove, duvod, klic, kdo)
  values ('limity', 'prijemci', 'nastaveni', v_pred, v_po, btrim(p_duvod), p_klic, auth.uid());
  return jsonb_build_object('ok', true, 'opakovani', false);
end $$;
revoke all on function public.owner_limity_prijemcu_nastav(jsonb, text, text) from public, anon;
grant execute on function public.owner_limity_prijemcu_nastav(jsonb, text, text) to authenticated;

-- p_predvolby null = výjimku zrušit (platí výchozí).
create or replace function public.owner_sms_predvolby_servis(p_service_id uuid, p_predvolby text[], p_duvod text, p_klic text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_pred text[];
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if p_service_id is null or not exists (select 1 from public.services where id = p_service_id) then
    raise exception 'Servis neexistuje.' using errcode = '22023';
  end if;
  if p_predvolby is not null and not public._predvolby_platne(p_predvolby) then
    raise exception 'Předvolby zadej jako +420, +421 … (1–30, bez opakování).' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_duvod, ''))) < 5 then raise exception 'Změna potřebuje důvod (aspoň 5 znaků).' using errcode = '22023'; end if;
  if p_klic is null or char_length(p_klic) < 8 then raise exception 'Chybí klíč operace.' using errcode = '22023'; end if;
  if exists (select 1 from public.owner_provoz_audit where klic = p_klic) then
    return jsonb_build_object('ok', true, 'opakovani', true);
  end if;

  select predvolby into v_pred from public.sms_predvolby_servis where service_id = p_service_id for update;
  if p_predvolby is null then
    delete from public.sms_predvolby_servis where service_id = p_service_id;
  else
    insert into public.sms_predvolby_servis (service_id, predvolby, duvod, zmenil)
    values (p_service_id, p_predvolby, btrim(p_duvod), auth.uid())
    on conflict (service_id) do update set predvolby = excluded.predvolby, duvod = excluded.duvod,
      zmeneno_at = now(), zmenil = excluded.zmenil;
  end if;

  insert into public.owner_provoz_audit (objekt, objekt_id, akce, puvodni, nove, duvod, klic, kdo)
  values ('limity', p_service_id::text, 'sms_predvolby', jsonb_build_object('predvolby', v_pred),
          jsonb_build_object('predvolby', p_predvolby), btrim(p_duvod), p_klic, auth.uid());
  return jsonb_build_object('ok', true, 'opakovani', false);
end $$;
revoke all on function public.owner_sms_predvolby_servis(uuid, text[], text, text) from public, anon;
grant execute on function public.owner_sms_predvolby_servis(uuid, text[], text, text) to authenticated;
