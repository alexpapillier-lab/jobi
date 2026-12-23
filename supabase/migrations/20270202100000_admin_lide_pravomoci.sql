-- Jobi admin: další lidé s jednotlivými pravomocemi
-- ============================================================================
--
-- PROČ: Admin provozovatele (/servisadmin) dosud znal jediného člověka – majitele
-- aplikace (root owner). Všechna pravidla se ptala „je to root?“. Majitel chce
-- pozvat další lidi (obchodník, podpora) a každému vybrat, co smí.
--
-- CO:
--   admin_lide                 – pozvaní lidé, jejich pravomoci a stav. Klient na tabulku
--                                nemá žádná práva; vše jde přes funkce níže.
--   admin_smi(pravomoc)        – JEDINÉ místo, které rozhoduje. Vlastník (root owner) smí
--                                vše; pozvaný jen to, co má zaškrtnuté, je-li aktivní.
--                                Platí stejné pravidlo dvoufázového ověření jako pro roota.
--   admin_ja()                 – kdo jsem v adminu (pro rozhraní; ochranou není).
--   admin_lide_seznam, admin_clovek_pozvi, _pozvi_znovu, _nastav, _odeber, _email_stav
--                              – správa lidí, JEN vlastník.
--   admin_pozvanka_prijmi(kod) – přijetí pozvánky: jednorázový kód + ověřený e-mail účtu
--                                musí sedět s pozvaným e-mailem.
--   admin_audit_akce           – zápis citlivé akce z edge funkce pod jménem toho, kdo ji dělá.
--
-- PRAVOMOCI (admin_pravomoci_katalog):
--   servisy  – vidět servisy a jejich stav (má ji každý pozvaný)
--   kontakty – vidět kontakty servisů (e-mail zakladatele, fakturační údaje)
--   obchod   – zájemci, úkoly, příležitosti (CRM)
--   trzby    – vidět tarify, platby a měsíční příjem
--   tarify   – měnit tarif a moduly, prodloužit zkušební dobu (vyžaduje trzby)
--   oznameni – spravovat oznámení servisům
-- Všechno ostatní (náklady, provize, fakturace Jobi, provoz, analytika, nastavení,
-- zakládání a mazání servisů, týmy servisů, správa lidí, čtení auditu) zůstává
-- jen vlastníkovi – ty objekty se dál ptají je_root_owner() a tahle migrace je nemění.
--
-- AUDIT: pozvání, opakované pozvání, přijetí, změna pravomocí a odebrání se zapisují
-- do owner_audit (entita admin_clovek), citlivé akce jako admin_akce. owner_audit čte
-- jen vlastník a nikdo – ani vlastník – ho nemůže upravit ani smazat (triggery z
-- 20261221100000). Pozvaný audit nevidí, nevypne ani nesmaže.
--
-- DOPAD NA DATA: žádné existující řádky se nemění. Vlastník zůstává vlastníkem bez
-- jakéhokoli kroku: určuje ho app_nastaveni.root_owner_id jako dosud, v admin_lide
-- řádek nemá. Dokud nikdo není pozván, chová se všechno přesně jako před migrací
-- (admin_smi = je_root_owner).
--
-- EXISTUJÍCÍ FUNKCE se nepřepisují opisem těla (souběžně je mění jiné větve), ale
-- přepsáním jediné podmínky v tom, co je v databázi právě nasazené: „je_root_owner()“
-- → „admin_smi('<pravomoc>')“. Migrace spadne, když podmínku nenajde právě jednou.
--
-- ROLLBACK: viz konec souboru.

-- ── 1. Tabulka ──────────────────────────────────────────────────────────────
create table if not exists public.admin_lide (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(btrim(email)) and length(email) <= 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  jmeno text check (jmeno is null or length(btrim(jmeno)) between 1 and 80),
  user_id uuid references auth.users(id) on delete set null,
  pravomoci text[] not null default '{}',
  sablona text not null default 'vlastni' check (sablona in ('obchodnik', 'podpora', 'vlastni')),
  stav text not null default 'pozvan' check (stav in ('pozvan', 'aktivni', 'odebran')),
  -- Jen otisk jednorázového kódu z e-mailu; kód sám se neukládá.
  kod_hash text,
  pozvanka_do timestamptz,
  pozval uuid,
  pozvano_at timestamptz not null default now(),
  email_stav text check (email_stav in ('odeslano', 'neodeslano')),
  email_odeslan_at timestamptz,
  prijato_at timestamptz,
  odebrano_at timestamptz,
  naposledy_at timestamptz,
  updated_at timestamptz not null default now()
);
comment on table public.admin_lide is
  'Lidé pozvaní do Jobi adminu a jejich pravomoci. Vlastník (root owner) tu řádek nemá. Klient nemá na tabulku žádná práva – jen přes funkce admin_*.';
-- Jeden živý záznam na e-mail a na účet; odebraní zůstávají kvůli historii.
create unique index if not exists admin_lide_email_zivy on public.admin_lide (email) where stav <> 'odebran';
create unique index if not exists admin_lide_ucet_aktivni on public.admin_lide (user_id) where stav = 'aktivni';

alter table public.admin_lide enable row level security;
revoke all on public.admin_lide from anon, authenticated, public;

-- ── 2. Katalog pravomocí ────────────────────────────────────────────────────
create or replace function public.admin_pravomoci_katalog()
returns text[] language sql immutable set search_path = public as $$
  select array['servisy', 'kontakty', 'obchod', 'trzby', 'tarify', 'oznameni']::text[];
$$;
revoke all on function public.admin_pravomoci_katalog() from public, anon;
grant execute on function public.admin_pravomoci_katalog() to authenticated, service_role;

-- Ověří a doplní: neznámá pravomoc = chyba; „servisy“ má každý; „tarify“ vyžaduje „trzby“.
create or replace function public._admin_pravomoci_norm(p text[])
returns text[] language plpgsql immutable set search_path = public as $$
declare v text[]; x text;
begin
  if p is null or coalesce(array_length(p, 1), 0) = 0 then
    raise exception 'Vyberte aspoň jednu pravomoc.' using errcode = '22023';
  end if;
  foreach x in array p loop
    if x is null or not (x = any (public.admin_pravomoci_katalog())) then
      raise exception 'Neznámá pravomoc: %', coalesce(x, 'null') using errcode = '22023';
    end if;
  end loop;
  v := p || array['servisy'];
  if 'tarify' = any (v) then v := v || array['trzby']; end if;
  return (select array_agg(k order by array_position(public.admin_pravomoci_katalog(), k))
            from (select distinct unnest(v) as k) d);
end $$;
revoke all on function public._admin_pravomoci_norm(text[]) from public, anon, authenticated;

-- ── 3. Rozhodnutí: smím? ────────────────────────────────────────────────────
create or replace function public.admin_smi(p_pravomoc text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.je_root_owner()
      or (auth.uid() is not null
          and public._mfa_splneno()
          and exists (select 1 from public.admin_lide l
                       where l.user_id = auth.uid() and l.stav = 'aktivni'
                         and p_pravomoc = any (l.pravomoci)));
$$;
revoke all on function public.admin_smi(text) from public, anon;
grant execute on function public.admin_smi(text) to authenticated, service_role;
comment on function public.admin_smi(text) is
  'Jobi admin: smí přihlášený účet tuhle pravomoc? Vlastník (root owner) vše, pozvaný jen zaškrtnuté a jen dokud je aktivní. Jediné místo rozhodnutí pro RLS, RPC i edge funkce.';

-- Chyba 42501 pro ne-vlastníka (správa lidí).
create or replace function public._admin_jen_vlastnik()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.je_root_owner() then
    raise exception 'Jen vlastník Jobi adminu.' using errcode = '42501';
  end if;
end $$;
revoke all on function public._admin_jen_vlastnik() from public, anon, authenticated;

-- Zápis do owner_audit (jen zevnitř security definer funkcí).
create or replace function public._admin_audit(
  p_entita text, p_entita_id text, p_akce text, p_puvodni jsonb, p_nove jsonb,
  p_duvod text default null, p_service_id uuid default null, p_klic text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.owner_audit (kdo, kdo_email, service_id, entita, entita_id, akce, puvodni, nove, duvod, klic)
  values (auth.uid(), nullif(auth.jwt() ->> 'email', ''), p_service_id, p_entita, p_entita_id, p_akce,
          public._owner_audit_bez_tajemstvi(p_puvodni), public._owner_audit_bez_tajemstvi(p_nove),
          nullif(btrim(left(p_duvod, 1000)), ''), p_klic)
  on conflict (klic) do nothing;
end $$;
revoke all on function public._admin_audit(text, text, text, jsonb, jsonb, text, uuid, text) from public, anon, authenticated;

-- Zápis změny nároku do Owner Audit Trail z funkcí, které smí i pozvaný s pravomocí
-- (veřejná owner_audit_zapis(uuid, text, …) je jen pro vlastníka). Stejný řádek jako dřív.
create or replace function public._admin_audit_narok(p_service_id uuid, p_typ text, p_pred jsonb, p_po jsonb, p_duvod text default null)
returns bigint language sql security definer set search_path = public as $$
  select public.owner_audit_zapis(p_service_id, null::uuid, split_part(p_typ, '.', 1), null::text, split_part(p_typ, '.', 2),
                                  p_pred, p_po, left(p_duvod, 1000), null::text, false, null::bigint);
$$;
revoke all on function public._admin_audit_narok(uuid, text, jsonb, jsonb, text) from public, anon, authenticated;

create or replace function public._admin_kod_hash(p_kod text)
returns text language sql immutable set search_path = public as $$
  select encode(sha256(convert_to(coalesce(p_kod, ''), 'UTF8')), 'hex');
$$;
revoke all on function public._admin_kod_hash(text) from public, anon, authenticated;

-- ── 4. Kdo jsem (pro rozhraní) ──────────────────────────────────────────────
create or replace function public.admin_ja()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare r public.admin_lide;
begin
  if auth.uid() is null then return null; end if;
  if public.je_root_owner() then
    return jsonb_build_object('vlastnik', true, 'pravomoci', to_jsonb(public.admin_pravomoci_katalog()), 'jmeno', null);
  end if;
  if not public._mfa_splneno() then return null; end if;
  select * into r from public.admin_lide where user_id = auth.uid() and stav = 'aktivni';
  if not found then return null; end if;
  -- „Naposledy v adminu“ pro vlastníka; nejvýš jeden zápis za 10 minut.
  if r.naposledy_at is null or r.naposledy_at < now() - interval '10 minutes' then
    update public.admin_lide set naposledy_at = now() where id = r.id;
  end if;
  return jsonb_build_object('vlastnik', false, 'pravomoci', to_jsonb(r.pravomoci), 'jmeno', r.jmeno);
end $$;
revoke all on function public.admin_ja() from public, anon;
grant execute on function public.admin_ja() to authenticated;
comment on function public.admin_ja() is
  'Jobi admin: role a pravomoci přihlášeného účtu (null = do adminu nepatří). Jen pro rozhraní; data chrání admin_smi().';

-- ── 5. Správa lidí (jen vlastník) ───────────────────────────────────────────
create or replace function public.admin_lide_seznam()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._admin_jen_vlastnik();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', l.id, 'email', l.email, 'jmeno', l.jmeno, 'pravomoci', to_jsonb(l.pravomoci), 'sablona', l.sablona,
      'stav', case when l.stav = 'pozvan' and l.pozvanka_do < now() then 'vyprsela' else l.stav end,
      'pozvanoAt', l.pozvano_at, 'pozvankaDo', l.pozvanka_do, 'emailStav', l.email_stav, 'emailOdeslanAt', l.email_odeslan_at,
      'prijatoAt', l.prijato_at, 'odebranoAt', l.odebrano_at, 'naposledyAt', l.naposledy_at)
      order by (l.stav = 'odebran'), l.pozvano_at desc)
    from public.admin_lide l), '[]'::jsonb);
end $$;
revoke all on function public.admin_lide_seznam() from public, anon;
grant execute on function public.admin_lide_seznam() to authenticated;

-- Pozve člověka. Vrací jednorázový kód (jen teď – v databázi je pouze otisk);
-- e-mail s odkazem posílá edge funkce admin-lide.
create or replace function public.admin_clovek_pozvi(p_email text, p_jmeno text, p_pravomoci text[], p_sablona text default 'vlastni')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_prav text[];
  v_kod text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_id uuid;
  v_do timestamptz := now() + interval '7 days';
begin
  perform public._admin_jen_vlastnik();
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or length(v_email) > 254 then
    raise exception 'Zadejte platný e-mail.' using errcode = '22023';
  end if;
  if exists (select 1 from auth.users u where u.id = public.root_owner_id() and lower(u.email) = v_email) then
    raise exception 'To je váš vlastní e-mail – vlastník přístup má.' using errcode = '22023';
  end if;
  v_prav := public._admin_pravomoci_norm(p_pravomoci);
  if exists (select 1 from public.admin_lide where email = v_email and stav <> 'odebran') then
    raise exception 'Tenhle e-mail už v adminu je nebo má platnou pozvánku.' using errcode = '23505';
  end if;
  insert into public.admin_lide (email, jmeno, pravomoci, sablona, kod_hash, pozvanka_do, pozval)
  values (v_email, nullif(btrim(p_jmeno), ''), v_prav, coalesce(p_sablona, 'vlastni'), public._admin_kod_hash(v_kod), v_do, auth.uid())
  returning id into v_id;
  perform public._admin_audit('admin_clovek', v_id::text, 'pozvani', null,
    jsonb_build_object('email', v_email, 'pravomoci', to_jsonb(v_prav), 'sablona', coalesce(p_sablona, 'vlastni')));
  return jsonb_build_object('id', v_id, 'email', v_email, 'kod', v_kod, 'platiDo', v_do);
end $$;
revoke all on function public.admin_clovek_pozvi(text, text, text[], text) from public, anon;
grant execute on function public.admin_clovek_pozvi(text, text, text[], text) to authenticated;

-- Nový kód pro čekající (nebo vypršelou) pozvánku; starý přestává platit.
create or replace function public.admin_clovek_pozvi_znovu(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r public.admin_lide;
  v_kod text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_do timestamptz := now() + interval '7 days';
begin
  perform public._admin_jen_vlastnik();
  select * into r from public.admin_lide where id = p_id for update;
  if not found or r.stav <> 'pozvan' then
    raise exception 'Pozvánka už neexistuje nebo byla přijata.' using errcode = '22023';
  end if;
  update public.admin_lide set kod_hash = public._admin_kod_hash(v_kod), pozvanka_do = v_do, email_stav = null, updated_at = now() where id = p_id;
  perform public._admin_audit('admin_clovek', p_id::text, 'pozvani_znovu', null, jsonb_build_object('email', r.email));
  return jsonb_build_object('id', p_id, 'email', r.email, 'kod', v_kod, 'platiDo', v_do);
end $$;
revoke all on function public.admin_clovek_pozvi_znovu(uuid) from public, anon;
grant execute on function public.admin_clovek_pozvi_znovu(uuid) to authenticated;

-- Výsledek odeslání e-mailu (volá edge funkce pod účtem vlastníka).
create or replace function public.admin_clovek_email_stav(p_id uuid, p_odeslano boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._admin_jen_vlastnik();
  update public.admin_lide
     set email_stav = case when p_odeslano then 'odeslano' else 'neodeslano' end,
         email_odeslan_at = case when p_odeslano then now() else email_odeslan_at end
   where id = p_id and stav = 'pozvan';
end $$;
revoke all on function public.admin_clovek_email_stav(uuid, boolean) from public, anon;
grant execute on function public.admin_clovek_email_stav(uuid, boolean) to authenticated;

-- Změna pravomocí (a jména). Platí okamžitě – admin_smi čte tabulku při každém dotazu.
create or replace function public.admin_clovek_nastav(p_id uuid, p_pravomoci text[], p_jmeno text default null, p_sablona text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.admin_lide; v_prav text[];
begin
  perform public._admin_jen_vlastnik();
  select * into r from public.admin_lide where id = p_id for update;
  if not found or r.stav = 'odebran' then
    raise exception 'Člověk v adminu není.' using errcode = '22023';
  end if;
  v_prav := public._admin_pravomoci_norm(p_pravomoci);
  update public.admin_lide
     set pravomoci = v_prav,
         jmeno = case when p_jmeno is null then jmeno else nullif(btrim(p_jmeno), '') end,
         sablona = coalesce(p_sablona, sablona),
         updated_at = now()
   where id = p_id;
  if v_prav is distinct from r.pravomoci then
    perform public._admin_audit('admin_clovek', p_id::text, 'pravomoci',
      jsonb_build_object('pravomoci', to_jsonb(r.pravomoci)),
      jsonb_build_object('email', r.email, 'pravomoci', to_jsonb(v_prav)));
  end if;
  return jsonb_build_object('id', p_id, 'pravomoci', to_jsonb(v_prav));
end $$;
revoke all on function public.admin_clovek_nastav(uuid, text[], text, text) from public, anon;
grant execute on function public.admin_clovek_nastav(uuid, text[], text, text) to authenticated;

-- Odebrání přístupu (i zrušení čekající pozvánky). Okamžité a konečné – znovu jen novým pozváním.
create or replace function public.admin_clovek_odeber(p_id uuid, p_duvod text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r public.admin_lide;
begin
  perform public._admin_jen_vlastnik();
  select * into r from public.admin_lide where id = p_id for update;
  if not found or r.stav = 'odebran' then return; end if;
  update public.admin_lide set stav = 'odebran', odebrano_at = now(), kod_hash = null, updated_at = now() where id = p_id;
  perform public._admin_audit('admin_clovek', p_id::text, 'odebrani',
    jsonb_build_object('stav', r.stav, 'pravomoci', to_jsonb(r.pravomoci)),
    jsonb_build_object('email', r.email, 'stav', 'odebran'), p_duvod);
end $$;
revoke all on function public.admin_clovek_odeber(uuid, text) from public, anon;
grant execute on function public.admin_clovek_odeber(uuid, text) to authenticated;

-- ── 6. Přijetí pozvánky ─────────────────────────────────────────────────────
-- Kód z e-mailu + přihlášený účet s OVĚŘENÝM stejným e-mailem. Přeposlaný odkaz
-- cizímu účtu nepomůže; účet založený na cizí adresu bez ověření taky ne.
create or replace function public.admin_pozvanka_prijmi(p_kod text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.admin_lide; v_email text;
begin
  if auth.uid() is null then
    raise exception 'Nejste přihlášeni.' using errcode = '42501';
  end if;
  if length(coalesce(p_kod, '')) < 32 then
    raise exception 'Pozvánka není platná.' using errcode = '22023';
  end if;
  select lower(u.email) into v_email from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null;
  select * into r from public.admin_lide
   where kod_hash = public._admin_kod_hash(p_kod) and stav = 'pozvan' for update;
  -- Stejná hláška pro neznámý kód, vypršelou pozvánku i jiný e-mail: nic neprozrazuje.
  if not found or r.pozvanka_do < now() or v_email is null or v_email <> r.email then
    raise exception 'Pozvánka není platná, vypršela, nebo patří jinému e-mailu.' using errcode = '22023';
  end if;
  if public.je_root_owner() or exists (select 1 from public.admin_lide where user_id = auth.uid() and stav = 'aktivni') then
    raise exception 'Tenhle účet už do adminu přístup má.' using errcode = '22023';
  end if;
  update public.admin_lide
     set stav = 'aktivni', user_id = auth.uid(), prijato_at = now(), kod_hash = null, naposledy_at = now(), updated_at = now()
   where id = r.id;
  perform public._admin_audit('admin_clovek', r.id::text, 'prijeti', null, jsonb_build_object('email', r.email));
  return jsonb_build_object('vlastnik', false, 'pravomoci', to_jsonb(r.pravomoci), 'jmeno', r.jmeno);
end $$;
revoke all on function public.admin_pozvanka_prijmi(text) from public, anon;
grant execute on function public.admin_pozvanka_prijmi(text) to authenticated;

-- ── 7. Záznam citlivé akce (edge funkce pod účtem toho, kdo ji dělá) ────────
-- Zapsat smí jen člověk z adminu a jen pod svým jménem. p_denne = nejvýš jeden
-- záznam akce za den a člověka (čtení kontaktů by jinak zaplavilo záznam).
create or replace function public.admin_audit_akce(p_akce text, p_service_id uuid default null, p_detail jsonb default null, p_denne boolean default false)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.admin_smi('servisy') then
    raise exception 'Jen pro lidi z Jobi adminu.' using errcode = '42501';
  end if;
  if p_akce is null or p_akce !~ '^[a-z_]{2,40}$' then
    raise exception 'Neplatná akce.' using errcode = '22023';
  end if;
  perform public._admin_audit('admin_akce', null, p_akce, null, p_detail, null, p_service_id,
    case when p_denne then 'admin:' || p_akce || ':' || auth.uid()::text || ':' || to_char(now() at time zone 'Europe/Prague', 'YYYY-MM-DD') end);
end $$;
revoke all on function public.admin_audit_akce(text, uuid, jsonb, boolean) from public, anon;
grant execute on function public.admin_audit_akce(text, uuid, jsonb, boolean) to authenticated;

-- ── 8. Existující objekty: „jen root“ → konkrétní pravomoc ──────────────────
do $$
declare
  r record;
  v_def text;
  v_n int;
begin
  -- 8a. Funkce: přepis jediné podmínky v nasazeném těle.
  for r in
    select * from (values
      ('public._crm_root()',                               'obchod'),
      ('public.owner_aktivita_servisu(integer)',           'servisy'),
      ('public.owner_servis_profil(uuid)',                 'servisy'),
      ('public.platby_prehled(text)',                      'trzby'),
      ('public.jobi_faktury_servisy()',                    'trzby'),
      ('public.owner_zkusebni_prodlouzit(uuid, timestamp with time zone, text)', 'tarify'),
      ('public.rust_oznameni_seznam()',                    'oznameni'),
      ('public.rust_oznameni_prijemci(uuid)',              'oznameni'),
      ('public.rust_oznameni_uloz(uuid, jsonb, text)',     'oznameni'),
      ('public.rust_oznameni_zverejnit(uuid, integer, text)', 'oznameni'),
      ('public.rust_oznameni_stahnout(uuid, text)',        'oznameni')
    ) as t(f, pravomoc)
  loop
    v_def := pg_get_functiondef(r.f::regprocedure);
    v_n := (length(v_def) - length(replace(v_def, 'public.je_root_owner()', ''))) / length('public.je_root_owner()');
    -- Opakované spuštění: funkce už přepsaná je.
    continue when v_n = 0 and position(format('public.admin_smi(%L)', r.pravomoc) in v_def) > 0;
    if v_n <> 1 then
      raise exception 'admin_lide: % má % výskytů public.je_root_owner(), čekal jsem 1 – přepis by nebyl jistý', r.f, v_n;
    end if;
    v_def := replace(v_def, 'public.je_root_owner()', format('public.admin_smi(%L)', r.pravomoc));
    -- Fakturační kontakt servisu jen s pravomocí „kontakty“ (tarify a ceny s „trzby“).
    if r.f = 'public.jobi_faktury_servisy()' then
      if position('n.fakturacni_email,' in v_def) = 0 or position('cd ->> ' in v_def) = 0 then
        raise exception 'admin_lide: jobi_faktury_servisy nemá očekávaná kontaktní pole – maskování by nebylo jisté';
      end if;
      v_def := replace(v_def, 'n.fakturacni_email,', 'case when (select public.admin_smi(''kontakty'')) then n.fakturacni_email end,');
      v_def := replace(v_def, 'cd ->> ', '(case when (select public.admin_smi(''kontakty'')) then cd end) ->> ');
    end if;
    -- Prodloužení zkušební doby zapisuje audit veřejnou owner_audit_zapis, která je jen
    -- pro vlastníka – pozvanému s pravomocí „tarify“ by celé volání spadlo.
    if r.f like 'public.owner_zkusebni_prodlouzit(%' then
      if (length(v_def) - length(replace(v_def, 'public.owner_audit_zapis(p_service_id, ''narok.zkusebni_prodlouzeni'',', '')))
           / length('public.owner_audit_zapis(p_service_id, ''narok.zkusebni_prodlouzeni'',') <> 1 then
        raise exception 'admin_lide: owner_zkusebni_prodlouzit nemá očekávaný zápis auditu – přepis by nebyl jistý';
      end if;
      v_def := replace(v_def, 'public.owner_audit_zapis(p_service_id, ''narok.zkusebni_prodlouzeni'',',
                              'public._admin_audit_narok(p_service_id, ''narok.zkusebni_prodlouzeni'',');
    end if;
    execute v_def;
  end loop;

  -- Vracení změn z auditu používá stejnou bránu jako CRM (_crm_root). CRM se otevírá
  -- pravomoci „obchod“, vracení auditních záznamů ale zůstává jen vlastníkovi.
  v_def := pg_get_functiondef('public.owner_audit_vrat(bigint, text, text)'::regprocedure);
  v_n := (length(v_def) - length(replace(v_def, 'perform public._crm_root();', ''))) / length('perform public._crm_root();');
  if not (v_n = 0 and position('if not public.je_root_owner() then' in v_def) > 0) then
    if v_n <> 1 then
      raise exception 'admin_lide: owner_audit_vrat má % volání _crm_root(), čekal jsem 1', v_n;
    end if;
    execute replace(v_def, 'perform public._crm_root();',
      'if not public.je_root_owner() then raise exception ''Jen majitel aplikace.'' using errcode = ''42501''; end if;');
  end if;

  -- 8b. Politiky čtení (zápis do těchto tabulek jde jen přes RPC výše).
  for r in
    select * from (values
      ('crm_zakaznici', 'obchod'), ('crm_zajemci', 'obchod'), ('crm_kontakty', 'obchod'),
      ('crm_poznamky', 'obchod'), ('crm_ukoly', 'obchod'), ('crm_prilezitosti', 'obchod'),
      ('oznameni_prijemci', 'oznameni')
    ) as t(tabulka, pravomoc)
  loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = r.tabulka and policyname = r.tabulka || '_root' and cmd = 'SELECT') then
      raise exception 'admin_lide: politika %_root neexistuje', r.tabulka;
    end if;
    execute format('alter policy %I on public.%I using ((select public.admin_smi(%L)))', r.tabulka || '_root', r.tabulka, r.pravomoc);
  end loop;
end $$;

-- Hlášky „Jen majitel aplikace.“ v přepsaných funkcích zůstávají – pro pozvaného bez
-- pravomoci znamenají totéž (SQLSTATE 42501) a rozhraní je překládá.

-- ROLLBACK (pozvaní lidé přijdou o přístup; auditní záznamy zůstanou):
--   Funkce a politiky z kroku 8 vrátit opačným přepisem:
--     replace(pg_get_functiondef(f), 'public.admin_smi(''<pravomoc>'')', 'public.je_root_owner()')
--     alter policy <tabulka>_root on public.<tabulka> using ((select public.je_root_owner()));
--   (u jobi_faktury_servisy vrátit i obě maskování kontaktů, u owner_zkusebni_prodlouzit
--   _admin_audit_narok zpět na owner_audit_zapis, u owner_audit_vrat
--   kontrolu je_root_owner() zpět na „perform public._crm_root();“), potom:
--   drop function if exists public.admin_audit_akce(text, uuid, jsonb, boolean), public.admin_pozvanka_prijmi(text),
--     public.admin_clovek_odeber(uuid, text), public.admin_clovek_nastav(uuid, text[], text, text),
--     public.admin_clovek_email_stav(uuid, boolean), public.admin_clovek_pozvi_znovu(uuid),
--     public.admin_clovek_pozvi(text, text, text[], text), public.admin_lide_seznam(), public.admin_ja(),
--     public._admin_audit_narok(uuid, text, jsonb, jsonb, text), public._admin_kod_hash(text), public._admin_audit(text, text, text, jsonb, jsonb, text, uuid, text),
--     public._admin_jen_vlastnik(), public.admin_smi(text), public._admin_pravomoci_norm(text[]),
--     public.admin_pravomoci_katalog();
--   drop table if exists public.admin_lide;
