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
--                                vše; pozvaný jen to, co má zaškrtnuté, je-li aktivní
--                                A má relaci po dvoufázovém ověření (aal2) – vždy.
--   admin_ja()                 – kdo jsem v adminu (pro rozhraní; ochranou není).
--   admin_lide_seznam, admin_clovek_pozvi, _pozvi_znovu, _nastav, _odeber, _email_stav
--                              – správa lidí, JEN vlastník. Ne-vlastník dostane
--                                {"ok": false} a pokus je v záznamu.
--   admin_pozvanka_overeni     – (jen service_role) vydá šestimístný ověřovací kód, který
--                                edge funkce pošle na pozvaný e-mail.
--   admin_pozvanka_prijmi      – přijetí: kód z odkazu + stejný e-mail účtu + ověřovací kód.
--   admin_audit_server         – (jen service_role) zápis citlivé akce z edge funkce.
--   crm_*_cti()                – čtení obchodu pro pozvané se skrytím částek a kontaktů.
--
-- PRAVOMOCI (admin_pravomoci_katalog):
--   servisy  – vidět servisy a jejich stav (má ji každý pozvaný)
--   kontakty – vidět kontakty servisů a zájemců (e-mail zakladatele, fakturační údaje,
--              kontaktní osoby v obchodu); každé čtení se zapisuje do záznamu
--   obchod   – zájemci, úkoly, příležitosti, poznámky (CRM). Kontaktní osoby jen spolu
--              s „kontakty“, částky (odhad hodnoty, navýšení příjmu, sjednané podmínky)
--              jen spolu s „trzby“
--   trzby    – vidět tarify, platby a měsíční příjem (bez interních poznámek)
--   tarify   – měnit moduly a prodloužit zkušební dobu nejvýš o 30 dní (vyžaduje trzby);
--              ne u servisu, jehož je člověk sám členem; přístup do aplikace (modul
--              „access“) mění jen vlastník
--   oznameni – spravovat oznámení servisům (každá změna je v záznamu)
-- Všechno ostatní (náklady, provize, fakturace Jobi, provoz, analytika, nastavení,
-- zakládání a mazání servisů, týmy servisů, správa lidí, čtení a vracení auditu) zůstává
-- jen vlastníkovi – ty objekty se dál ptají je_root_owner() a tahle migrace je nemění.
--
-- AUDIT (owner_audit; čte jen vlastník, nikdo ho nezmění ani nesmaže – triggery z
-- 20261221100000): pozvání, opakované pozvání, přijetí, změna pravomocí a odebrání
-- (entita admin_clovek); neúspěšné pokusy – správa lidí ne-vlastníkem, přijetí cizí
-- pozvánky, špatný ověřovací kód (admin_pokus); čtení kontaktů a změny nároků
-- (admin_akce); změny oznámení (oznameni); zkušební doba (narok).
--
-- DOPAD NA DATA: žádné existující řádky se nemění. Vlastník zůstává vlastníkem bez
-- jakéhokoli kroku: určuje ho app_nastaveni.root_owner_id jako dosud, v admin_lide
-- řádek nemá. Dokud nikdo není pozván, vidí a smí vlastník přesně to co před migrací.
-- Jediná změna pro vlastníka: jeho uložení, zveřejnění a stažení oznámení se nově
-- zapisuje do záznamu.
--
-- EXISTUJÍCÍ FUNKCE se nepřepisují opisem těla (souběžně je mění jiné větve), ale
-- přepsáním jediné podmínky v tom, co je v databázi právě nasazené: „je_root_owner()“
-- → brána pro konkrétní pravomoc. Migrace spadne, když podmínku nenajde právě jednou.
-- Obchod: _crm_root() zůstává jen vlastníkovi; pozvaným se otevírá výslovný seznam
-- funkcí (krok 10b), takže nová crm_* funkce není povolená sama od sebe.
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
  -- Ověřovací kód poslaný na pozvaný e-mail ve chvíli přijetí (jen otisk).
  overeni_hash text,
  overeni_do timestamptz,
  overeni_pokusu integer not null default 0,
  -- Špatné ověřovací kódy celkem za život pozvánky; po 20 se pozvánka zneplatní.
  overeni_spatne integer not null default 0,
  overeni_poslano integer not null default 0,
  overeni_okno timestamptz,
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
-- Pozvaný smí JEN s relací po dvoufázovém ověření (aal2) – vždy, ne až když si
-- 2FA sám zapne. Bez zapnutého 2FA se do adminu nedostane vůbec.
create or replace function public.admin_smi(p_pravomoc text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.je_root_owner()
      or (auth.uid() is not null
          and coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
          and exists (select 1 from public.admin_lide l
                       where l.user_id = auth.uid() and l.stav = 'aktivni'
                         and p_pravomoc = any (l.pravomoci)));
$$;
revoke all on function public.admin_smi(text) from public, anon;
grant execute on function public.admin_smi(text) to authenticated, service_role;
comment on function public.admin_smi(text) is
  'Jobi admin: smí přihlášený účet tuhle pravomoc? Vlastník (root owner) vše, pozvaný jen zaškrtnuté, jen dokud je aktivní a jen s relací po dvoufázovém ověření (aal2). Jediné místo rozhodnutí pro RLS, RPC i edge funkce.';

-- ── 3a. Záznam (owner_audit) ────────────────────────────────────────────────
-- Zápis pod konkrétním člověkem. Jen zevnitř security definer funkcí.
-- ZÁMĚRNĚ BEZ KLÍČE (owner_audit.klic): klíče posílá klient do funkcí obchodu
-- (idempotence), takže by si pozvaný mohl předem „obsadit“ klíč serverového záznamu
-- a ten by se pak tiše nezapsal. Co se má zapsat jen jednou za období, se hlídá
-- dotazem na už zapsané řádky – tam klient nic podvrhnout nemůže.
drop function if exists public._admin_audit(text, text, text, jsonb, jsonb, text, uuid, text);
drop function if exists public._admin_audit_za(uuid, text, text, text, jsonb, jsonb, text, uuid, text);
create or replace function public._admin_audit_za(
  p_kdo uuid, p_entita text, p_entita_id text, p_akce text, p_puvodni jsonb, p_nove jsonb,
  p_duvod text default null, p_service_id uuid default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.owner_audit (kdo, kdo_email, service_id, entita, entita_id, akce, puvodni, nove, duvod)
  values (p_kdo,
          coalesce(case when p_kdo = auth.uid() then nullif(auth.jwt() ->> 'email', '') end,
                   (select u.email from auth.users u where u.id = p_kdo)),
          p_service_id, p_entita, p_entita_id, p_akce,
          public._owner_audit_bez_tajemstvi(p_puvodni), public._owner_audit_bez_tajemstvi(p_nove),
          nullif(btrim(left(p_duvod, 1000)), ''));
end $$;
revoke all on function public._admin_audit_za(uuid, text, text, text, jsonb, jsonb, text, uuid) from public, anon, authenticated;

create or replace function public._admin_audit(
  p_entita text, p_entita_id text, p_akce text, p_puvodni jsonb, p_nove jsonb,
  p_duvod text default null, p_service_id uuid default null)
returns void language sql security definer set search_path = public as $$
  select public._admin_audit_za(auth.uid(), p_entita, p_entita_id, p_akce, p_puvodni, p_nove, p_duvod, p_service_id);
$$;
revoke all on function public._admin_audit(text, text, text, jsonb, jsonb, text, uuid) from public, anon, authenticated;

-- Neúspěšný pokus (správa lidí ne-vlastníkem, přijetí cizí pozvánky, špatný ověřovací
-- kód). Funkce, které pokus zapisují, proto NEVYHAZUJÍ výjimku – ta by vrátila i tento
-- zápis – a vracejí {"ok": false}. Nejvýš jeden řádek za hodinu, člověka a druh pokusu
-- (p_cast), aby záznam nešlo zaplavit.
create or replace function public._admin_pokus(p_co text, p_cast text, p_detail jsonb, p_kdo uuid default auth.uid())
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_kdo is null then return; end if;
  if exists (select 1 from public.owner_audit a
              where a.entita = 'admin_pokus' and a.akce = p_co and a.kdo = p_kdo
                and a.nove ->> 'cast' = coalesce(p_cast, '') and a.at > now() - interval '1 hour') then
    return;
  end if;
  perform public._admin_audit_za(p_kdo, 'admin_pokus', null, p_co, null,
    coalesce(p_detail, '{}'::jsonb) || jsonb_build_object('cast', coalesce(p_cast, '')));
end $$;
revoke all on function public._admin_pokus(text, text, jsonb, uuid) from public, anon, authenticated;

-- Správa lidí: jen vlastník. Ne-vlastník = zapsaný pokus a false.
create or replace function public._admin_vlastnik(p_funkce text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if public.je_root_owner() then return true; end if;
  perform public._admin_pokus('sprava_lidi', p_funkce, jsonb_build_object('funkce', p_funkce));
  return false;
end $$;
revoke all on function public._admin_vlastnik(text) from public, anon, authenticated;

create or replace function public._admin_odmitnuto()
returns jsonb language sql immutable set search_path = public as $$
  select jsonb_build_object('ok', false, 'kod', '42501', 'chyba', 'Jen vlastník Jobi adminu.');
$$;
revoke all on function public._admin_odmitnuto() from public, anon, authenticated;

-- Zápis změny nároku do Owner Audit Trail z funkcí, které smí i pozvaný s pravomocí
-- (veřejná owner_audit_zapis(uuid, text, …) je jen pro vlastníka). Stejný řádek jako dřív.
create or replace function public._admin_audit_narok(p_service_id uuid, p_typ text, p_pred jsonb, p_po jsonb, p_duvod text default null)
returns bigint language sql security definer set search_path = public as $$
  select public.owner_audit_zapis(p_service_id, null::uuid, split_part(p_typ, '.', 1), null::text, split_part(p_typ, '.', 2),
                                  p_pred, p_po, left(p_duvod, 1000), null::text, false, null::bigint);
$$;
revoke all on function public._admin_audit_narok(uuid, text, jsonb, jsonb, text) from public, anon, authenticated;

-- Čtení kontaktů pozvaným: jeden řádek za den, člověka a zdroj (servisy / fakturace / crm).
create or replace function public._admin_kontakty_zaznam(p_zdroj text, p_kdo uuid default auth.uid())
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_kdo is null or p_kdo = public.root_owner_id() then return; end if;
  if exists (select 1 from public.owner_audit a
              where a.entita = 'admin_akce' and a.akce = 'kontakty_zobrazeni' and a.kdo = p_kdo
                and a.nove ->> 'zdroj' = p_zdroj
                and a.at >= date_trunc('day', now() at time zone 'Europe/Prague') at time zone 'Europe/Prague') then
    return;
  end if;
  perform public._admin_audit_za(p_kdo, 'admin_akce', null, 'kontakty_zobrazeni', null, jsonb_build_object('zdroj', p_zdroj));
end $$;
revoke all on function public._admin_kontakty_zaznam(text, uuid) from public, anon, authenticated;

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
  select * into r from public.admin_lide where user_id = auth.uid() and stav = 'aktivni';
  if not found then return null; end if;
  -- Pozvaný bez relace po dvoufázovém ověření: nic nesmí, rozhraní mu řekne proč.
  if coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    return jsonb_build_object('vlastnik', false, 'pravomoci', '[]'::jsonb, 'jmeno', r.jmeno, 'potreba2fa', true);
  end if;
  -- „Naposledy v adminu“ pro vlastníka; nejvýš jeden zápis za 10 minut.
  if r.naposledy_at is null or r.naposledy_at < now() - interval '10 minutes' then
    update public.admin_lide set naposledy_at = now() where id = r.id;
  end if;
  return jsonb_build_object('vlastnik', false, 'pravomoci', to_jsonb(r.pravomoci), 'jmeno', r.jmeno);
end $$;
revoke all on function public.admin_ja() from public, anon;
grant execute on function public.admin_ja() to authenticated;
comment on function public.admin_ja() is
  'Jobi admin: role a pravomoci přihlášeného účtu (null = do adminu nepatří; potreba2fa = patří, ale relace není po dvoufázovém ověření). Jen pro rozhraní; data chrání admin_smi().';

-- ── 5. Správa lidí (jen vlastník) ───────────────────────────────────────────
-- Ne-vlastník dostane {"ok": false, "kod": "42501"} a pokus je v záznamu.
create or replace function public.admin_lide_seznam()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public._admin_vlastnik('admin_lide_seznam') then return public._admin_odmitnuto(); end if;
  return jsonb_build_object('ok', true, 'lide', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', l.id, 'email', l.email, 'jmeno', l.jmeno, 'pravomoci', to_jsonb(l.pravomoci), 'sablona', l.sablona,
      'stav', case when l.stav = 'pozvan' and l.pozvanka_do < now() then 'vyprsela' else l.stav end,
      'pozvanoAt', l.pozvano_at, 'pozvankaDo', l.pozvanka_do, 'emailStav', l.email_stav, 'emailOdeslanAt', l.email_odeslan_at,
      'prijatoAt', l.prijato_at, 'odebranoAt', l.odebrano_at, 'naposledyAt', l.naposledy_at)
      order by (l.stav = 'odebran'), l.pozvano_at desc)
    from public.admin_lide l), '[]'::jsonb));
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
  if not public._admin_vlastnik('admin_clovek_pozvi') then return public._admin_odmitnuto(); end if;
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
  return jsonb_build_object('ok', true, 'id', v_id, 'email', v_email, 'kod', v_kod, 'platiDo', v_do, 'pravomoci', to_jsonb(v_prav));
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
  if not public._admin_vlastnik('admin_clovek_pozvi_znovu') then return public._admin_odmitnuto(); end if;
  select * into r from public.admin_lide where id = p_id for update;
  if not found or r.stav <> 'pozvan' then
    raise exception 'Pozvánka už neexistuje nebo byla přijata.' using errcode = '22023';
  end if;
  update public.admin_lide
     set kod_hash = public._admin_kod_hash(v_kod), pozvanka_do = v_do, email_stav = null,
         overeni_hash = null, overeni_do = null, overeni_pokusu = 0, overeni_spatne = 0, updated_at = now()
   where id = p_id;
  perform public._admin_audit('admin_clovek', p_id::text, 'pozvani_znovu', null, jsonb_build_object('email', r.email));
  return jsonb_build_object('ok', true, 'id', p_id, 'email', r.email, 'kod', v_kod, 'platiDo', v_do, 'pravomoci', to_jsonb(r.pravomoci));
end $$;
revoke all on function public.admin_clovek_pozvi_znovu(uuid) from public, anon;
grant execute on function public.admin_clovek_pozvi_znovu(uuid) to authenticated;

-- Výsledek odeslání e-mailu (volá edge funkce pod účtem vlastníka).
drop function if exists public.admin_clovek_email_stav(uuid, boolean);
create or replace function public.admin_clovek_email_stav(p_id uuid, p_odeslano boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public._admin_vlastnik('admin_clovek_email_stav') then return public._admin_odmitnuto(); end if;
  update public.admin_lide
     set email_stav = case when p_odeslano then 'odeslano' else 'neodeslano' end,
         email_odeslan_at = case when p_odeslano then now() else email_odeslan_at end
   where id = p_id and stav = 'pozvan';
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.admin_clovek_email_stav(uuid, boolean) from public, anon;
grant execute on function public.admin_clovek_email_stav(uuid, boolean) to authenticated;

-- Změna pravomocí (a jména). Platí okamžitě – admin_smi čte tabulku při každém dotazu.
create or replace function public.admin_clovek_nastav(p_id uuid, p_pravomoci text[], p_jmeno text default null, p_sablona text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.admin_lide; v_prav text[];
begin
  if not public._admin_vlastnik('admin_clovek_nastav') then return public._admin_odmitnuto(); end if;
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
  return jsonb_build_object('ok', true, 'id', p_id, 'pravomoci', to_jsonb(v_prav));
end $$;
revoke all on function public.admin_clovek_nastav(uuid, text[], text, text) from public, anon;
grant execute on function public.admin_clovek_nastav(uuid, text[], text, text) to authenticated;

-- Odebrání přístupu (i zrušení čekající pozvánky). Okamžité a konečné – znovu jen novým pozváním.
drop function if exists public.admin_clovek_odeber(uuid, text);
create or replace function public.admin_clovek_odeber(p_id uuid, p_duvod text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.admin_lide;
begin
  if not public._admin_vlastnik('admin_clovek_odeber') then return public._admin_odmitnuto(); end if;
  select * into r from public.admin_lide where id = p_id for update;
  if not found or r.stav = 'odebran' then return jsonb_build_object('ok', true); end if;
  update public.admin_lide
     set stav = 'odebran', odebrano_at = now(), kod_hash = null, overeni_hash = null, updated_at = now()
   where id = p_id;
  perform public._admin_audit('admin_clovek', p_id::text, 'odebrani',
    jsonb_build_object('stav', r.stav, 'pravomoci', to_jsonb(r.pravomoci)),
    jsonb_build_object('email', r.email, 'stav', 'odebran'), p_duvod);
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.admin_clovek_odeber(uuid, text) from public, anon;
grant execute on function public.admin_clovek_odeber(uuid, text) to authenticated;

-- ── 6. Přijetí pozvánky ─────────────────────────────────────────────────────
-- Dva kroky, oba prokazují přístup do POZVANÉ schránky:
--   1. odkaz z e-mailu (64znakový kód) + přihlášený účet se stejným e-mailem,
--   2. šestimístný ověřovací kód, který server při přijetí pošle na pozvaný e-mail
--      (admin_pozvanka_overeni – jen service_role, kód se klientovi nikdy nevrací).
-- Přijetí tak NEZÁVISÍ na tom, jestli Supabase při registraci vyžaduje potvrzení
-- e-mailu: kdo získá přeposlaný odkaz a založí si na pozvanou adresu účet bez
-- ověření, ověřovací kód ze schránky nemá. (email_confirmed_at se kontroluje dál
-- jako pojistka navíc.)
create or replace function public.admin_pozvanka_overeni(p_kod text, p_user uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r public.admin_lide; v_email text; v_nalezeno boolean; v_c text;
  c_neplatna constant jsonb := jsonb_build_object('ok', false, 'kod', 'neplatna');
begin
  if p_user is null then return c_neplatna; end if;
  if length(coalesce(p_kod, '')) < 32 then
    perform public._admin_pokus('prijeti', 'overeni', jsonb_build_object('duvod', 'neznamy_kod'), p_user);
    return c_neplatna;
  end if;
  select lower(u.email) into v_email from auth.users u where u.id = p_user and u.email_confirmed_at is not null;
  select * into r from public.admin_lide
   where kod_hash = public._admin_kod_hash(p_kod) and stav = 'pozvan' for update;
  v_nalezeno := found;
  if not v_nalezeno or r.pozvanka_do < now() or v_email is null or v_email <> r.email then
    perform public._admin_pokus('prijeti', 'overeni', jsonb_build_object('pozvanka', r.id,
      'duvod', case when not v_nalezeno then 'neznamy_kod' when r.pozvanka_do < now() then 'vyprsela' else 'jiny_ucet' end), p_user);
    return c_neplatna;
  end if;
  if p_user = public.root_owner_id() or exists (select 1 from public.admin_lide where user_id = p_user and stav = 'aktivni') then
    return jsonb_build_object('ok', false, 'kod', 'uz_ma');
  end if;
  -- Nejvýš 5 ověřovacích kódů za hodinu na pozvánku.
  if r.overeni_okno is null or r.overeni_okno < now() - interval '1 hour' then
    r.overeni_okno := now(); r.overeni_poslano := 0;
  end if;
  if r.overeni_poslano >= 5 then
    return jsonb_build_object('ok', false, 'kod', 'limit');
  end if;
  v_c := lpad(((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint) % 1000000)::text, 6, '0');
  update public.admin_lide
     set overeni_hash = public._admin_kod_hash(r.id::text || ':' || v_c), overeni_do = now() + interval '15 minutes',
         overeni_pokusu = 0, overeni_poslano = r.overeni_poslano + 1, overeni_okno = r.overeni_okno
   where id = r.id;
  return jsonb_build_object('ok', true, 'email', r.email, 'overeni', v_c, 'platiMinut', 15);
end $$;
revoke all on function public.admin_pozvanka_overeni(text, uuid) from public, anon, authenticated;
grant execute on function public.admin_pozvanka_overeni(text, uuid) to service_role;

drop function if exists public.admin_pozvanka_prijmi(text);
create or replace function public.admin_pozvanka_prijmi(p_kod text, p_overeni text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r public.admin_lide; v_email text; v_nalezeno boolean;
  -- Stejná odpověď pro neznámý kód, vypršelou pozvánku i jiný e-mail: nic neprozrazuje.
  c_neplatna constant jsonb := jsonb_build_object('ok', false, 'kod', 'neplatna',
    'chyba', 'Pozvánka není platná, vypršela, nebo patří jinému e-mailu.');
begin
  if auth.uid() is null then
    raise exception 'Nejste přihlášeni.' using errcode = '42501';
  end if;
  if length(coalesce(p_kod, '')) < 32 then
    perform public._admin_pokus('prijeti', 'prijeti', jsonb_build_object('duvod', 'neznamy_kod'));
    return c_neplatna;
  end if;
  select lower(u.email) into v_email from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null;
  select * into r from public.admin_lide
   where kod_hash = public._admin_kod_hash(p_kod) and stav = 'pozvan' for update;
  v_nalezeno := found;
  if not v_nalezeno or r.pozvanka_do < now() or v_email is null or v_email <> r.email then
    perform public._admin_pokus('prijeti', 'prijeti', jsonb_build_object('pozvanka', r.id,
      'duvod', case when not v_nalezeno then 'neznamy_kod' when r.pozvanka_do < now() then 'vyprsela' else 'jiny_ucet' end));
    return c_neplatna;
  end if;
  if public.je_root_owner() or exists (select 1 from public.admin_lide where user_id = auth.uid() and stav = 'aktivni') then
    return jsonb_build_object('ok', false, 'kod', 'uz_ma', 'chyba', 'Tenhle účet už do adminu přístup má.');
  end if;
  if r.overeni_hash is null or r.overeni_do is null or r.overeni_do < now() then
    return jsonb_build_object('ok', false, 'kod', 'overeni_chybi', 'chyba', 'Ověřovací kód vypršel nebo ještě nebyl poslán. Nechte si poslat nový.');
  end if;
  if r.overeni_pokusu >= 5 then
    return jsonb_build_object('ok', false, 'kod', 'overeni_vycerpano', 'chyba', 'Příliš mnoho špatných pokusů. Nechte si poslat nový kód.');
  end if;
  if public._admin_kod_hash(r.id::text || ':' || regexp_replace(coalesce(p_overeni, ''), '\s', '', 'g')) is distinct from r.overeni_hash then
    -- Celkový strop: po 20 špatných kódech (přes všechny vyžádané kódy) pozvánka končí.
    -- Vlastník ji uvidí jako vypršelou a může poslat novou.
    if r.overeni_spatne + 1 >= 20 then
      update public.admin_lide
         set kod_hash = null, overeni_hash = null, overeni_do = null, overeni_spatne = overeni_spatne + 1,
             pozvanka_do = least(pozvanka_do, now() - interval '1 second'), updated_at = now()
       where id = r.id;
      perform public._admin_pokus('prijeti', 'zneplatneni', jsonb_build_object('pozvanka', r.id, 'duvod', 'prilis_mnoho_pokusu'));
      return jsonb_build_object('ok', false, 'kod', 'zneplatnena',
        'chyba', 'Pozvánka byla po mnoha špatných pokusech zneplatněna. Požádejte o novou.');
    end if;
    update public.admin_lide set overeni_pokusu = overeni_pokusu + 1, overeni_spatne = overeni_spatne + 1 where id = r.id;
    perform public._admin_pokus('prijeti', 'kod', jsonb_build_object('pozvanka', r.id, 'duvod', 'spatny_overovaci_kod'));
    return jsonb_build_object('ok', false, 'kod', 'overeni_spatne', 'zbyva', 4 - r.overeni_pokusu,
      'chyba', 'Ověřovací kód nesedí.');
  end if;
  update public.admin_lide
     set stav = 'aktivni', user_id = auth.uid(), prijato_at = now(), kod_hash = null, overeni_hash = null,
         naposledy_at = now(), updated_at = now()
   where id = r.id;
  perform public._admin_audit('admin_clovek', r.id::text, 'prijeti', null, jsonb_build_object('email', r.email));
  return jsonb_build_object('ok', true, 'vlastnik', false, 'pravomoci', to_jsonb(r.pravomoci), 'jmeno', r.jmeno);
end $$;
revoke all on function public.admin_pozvanka_prijmi(text, text) from public, anon;
grant execute on function public.admin_pozvanka_prijmi(text, text) to authenticated;

-- ── 7. Záznam citlivé akce z edge funkcí ────────────────────────────────────
-- Jen service_role: pozvaný (ani vlastník) si z prohlížeče do záznamu nic nezapíše,
-- takže nemůže podvrhnout akce vyhrazené serveru. Povolený výčet akcí, omezená
-- velikost podrobností, zapisuje se pod skutečným člověkem.
drop function if exists public.admin_audit_akce(text, uuid, jsonb, boolean);
create or replace function public.admin_audit_server(p_kdo uuid, p_akce text, p_service_id uuid default null, p_detail jsonb default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_kdo is null or not (p_kdo = public.root_owner_id()
       or exists (select 1 from public.admin_lide l where l.user_id = p_kdo and l.stav = 'aktivni')) then
    raise exception 'Jen pro lidi z Jobi adminu.' using errcode = '42501';
  end if;
  if p_akce is null or p_akce <> all (array['kontakty_zobrazeni', 'narok_udelen', 'narok_odebran']) then
    raise exception 'Neplatná akce.' using errcode = '22023';
  end if;
  if p_detail is not null and (jsonb_typeof(p_detail) <> 'object' or length(p_detail::text) > 2000) then
    raise exception 'Podrobnosti akce jsou moc velké.' using errcode = '22023';
  end if;
  if p_akce = 'kontakty_zobrazeni' then
    perform public._admin_kontakty_zaznam('servisy', p_kdo);
  else
    perform public._admin_audit_za(p_kdo, 'admin_akce', null, p_akce, null, p_detail, null, p_service_id);
  end if;
end $$;
revoke all on function public.admin_audit_server(uuid, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.admin_audit_server(uuid, text, uuid, jsonb) to service_role;

-- ── 8. Brány pro existující funkce ──────────────────────────────────────────
-- Zkušební doba: pozvaný s „tarify“ nejvýš 30 dní dopředu a ne u servisu, jehož je členem.
create or replace function public._admin_brana_zkusebni(p_service_id uuid, p_do timestamptz)
returns boolean language plpgsql stable security definer set search_path = public as $$
begin
  if public.je_root_owner() then return true; end if;
  if not public.admin_smi('tarify') then return false; end if;
  if exists (select 1 from public.service_memberships m where m.service_id = p_service_id and m.user_id = auth.uid()) then
    raise exception 'U servisu, jehož jste členem, nároky měnit nesmíte.' using errcode = '42501';
  end if;
  if p_do > now() + interval '30 days' then
    raise exception 'Zkušební dobu můžete prodloužit nejvýš na 30 dní dopředu. Delší prodloužení udělá vlastník.' using errcode = '22023';
  end if;
  return true;
end $$;
revoke all on function public._admin_brana_zkusebni(uuid, timestamptz) from public, anon, authenticated;

-- Oznámení: uložení, zveřejnění i stažení se zapisuje do záznamu (kdo, které, co).
-- Když akce potom selže, vrátí se i tento zápis – v záznamu jsou jen provedené.
create or replace function public._admin_brana_oznameni(p_akce text, p_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not public.admin_smi('oznameni') then return false; end if;
  perform public._admin_audit('oznameni', p_id::text, p_akce,
    (select jsonb_build_object('nazev', left(o.nazev, 200), 'stav', o.stav) from public.oznameni o where o.id = p_id), null);
  return true;
end $$;
revoke all on function public._admin_brana_oznameni(text, uuid) from public, anon, authenticated;

-- Tarify a fakturace: s „kontakty“ jsou v odpovědi i fakturační kontakty → záznam o čtení.
create or replace function public._admin_brana_faktury()
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not public.admin_smi('trzby') then return false; end if;
  if not public.je_root_owner() and public.admin_smi('kontakty') then
    perform public._admin_kontakty_zaznam('fakturace');
  end if;
  return true;
end $$;
revoke all on function public._admin_brana_faktury() from public, anon, authenticated;

-- Profil servisu pro pozvané: bez názvů API tokenů, adres webhooků a textů chyb
-- integrací (mohou prozradit, s čím a jak je servis propojený). Stav a časy zůstávají.
create or replace function public._admin_profil_pro(v jsonb)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when v is null or public.je_root_owner() then v else
    v || jsonb_build_object(
      'api', jsonb_build_object('tokeny', coalesce((
        select jsonb_agg(t.x - 'nazev' order by t.i) from jsonb_array_elements(v -> 'api' -> 'tokeny') with ordinality t(x, i)), '[]'::jsonb)),
      'webhooky', coalesce((
        select jsonb_agg(w.x || jsonb_build_object('host', null, 'chyba', case when w.x ->> 'chyba' is not null then 'chyba – podrobnosti vidí vlastník' end) order by w.i)
          from jsonb_array_elements(v -> 'webhooky') with ordinality w(x, i)), '[]'::jsonb),
      'ucetnictvi', coalesce((
        select jsonb_agg(u.x || jsonb_build_object('chyba', case when u.x ->> 'chyba' is not null then 'chyba – podrobnosti vidí vlastník' end) order by u.i)
          from jsonb_array_elements(v -> 'ucetnictvi') with ordinality u(x, i)), '[]'::jsonb),
      'verejnyWebhook', case when jsonb_typeof(v -> 'verejnyWebhook') = 'object'
                             then (v -> 'verejnyWebhook') || jsonb_build_object('host', null) else v -> 'verejnyWebhook' end)
  end;
$$;
revoke all on function public._admin_profil_pro(jsonb) from public, anon, authenticated;

-- Interní poznámky k platbám vidí jen vlastník (a serverové úlohy).
create or replace function public._admin_vidi_poznamky()
returns boolean language sql stable security definer set search_path = public as $$
  select auth.role() = 'service_role' or public.je_root_owner();
$$;
revoke all on function public._admin_vidi_poznamky() from public, anon, authenticated;

-- ── 9. Obchod (CRM) ─────────────────────────────────────────────────────────
-- _crm_root() zůstává „jen vlastník“. Funkce otevřené pozvaným se VÝSLOVNĚ přepisují
-- na _crm_smi(…) – nová crm_* funkce tak není povolená sama od sebe (hlídá test).
create or replace function public._crm_smi(variadic p_pravomoci text[])
returns void language plpgsql stable security definer set search_path = public as $$
declare x text;
begin
  foreach x in array p_pravomoci loop
    if not public.admin_smi(x) then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  end loop;
end $$;
revoke all on function public._crm_smi(text[]) from public, anon, authenticated;

-- Částky (odhad hodnoty, navýšení příjmu, sjednané podmínky) smí měnit jen ten, kdo
-- vidí tržby. Ostatním se pole ze zápisu tiše vypustí – uložená hodnota zůstane.
create or replace function public._crm_bez_penez(p jsonb, p_pole text)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when p is null or public.admin_smi('trzby') then p else p - p_pole end;
$$;
revoke all on function public._crm_bez_penez(jsonb, text) from public, anon, authenticated;

-- Kontaktní osobu při založení zájemce smí zapsat jen ten, kdo kontakty i vidí;
-- ostatním se klíč „kontakt“ vypustí (zájemce se založí bez ní).
create or replace function public._crm_bez_kontaktu(p jsonb)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when p is null or public.admin_smi('kontakty') then p else p - 'kontakt' end;
$$;
revoke all on function public._crm_bez_kontaktu(jsonb) from public, anon, authenticated;

-- Čtení pro pozvané. Tabulky crm_zajemci, crm_prilezitosti, crm_zakaznici a crm_kontakty
-- zůstávají v RLS jen vlastníkovi; pozvaný čte přes tyto funkce, které skryjí částky
-- (bez „trzby“) a kontakty vydají jen s „kontakty“ a se zápisem do záznamu.
create or replace function public.crm_zajemci_cti()
returns setof public.crm_zajemci language plpgsql stable security definer set search_path = public as $$
declare v_maska jsonb;
begin
  perform public._crm_smi('obchod');
  v_maska := case when public.admin_smi('trzby') then '{}'::jsonb else '{"hodnota_mesicne": null}'::jsonb end;
  return query select x.* from public.crm_zajemci z, lateral jsonb_populate_record(z, v_maska) x;
end $$;
create or replace function public.crm_prilezitosti_cti()
returns setof public.crm_prilezitosti language plpgsql stable security definer set search_path = public as $$
declare v_maska jsonb;
begin
  perform public._crm_smi('obchod');
  v_maska := case when public.admin_smi('trzby') then '{}'::jsonb else '{"mrr_navyseni": null}'::jsonb end;
  return query select x.* from public.crm_prilezitosti z, lateral jsonb_populate_record(z, v_maska) x;
end $$;
create or replace function public.crm_zakaznici_cti()
returns setof public.crm_zakaznici language plpgsql stable security definer set search_path = public as $$
declare v_maska jsonb;
begin
  perform public._crm_smi('obchod');
  v_maska := case when public.admin_smi('trzby') then '{}'::jsonb else '{"podminky": null}'::jsonb end;
  return query select x.* from public.crm_zakaznici z, lateral jsonb_populate_record(z, v_maska) x;
end $$;
create or replace function public.crm_kontakty_cti()
returns setof public.crm_kontakty language plpgsql security definer set search_path = public as $$
begin
  perform public._crm_smi('obchod', 'kontakty');
  perform public._admin_kontakty_zaznam('crm');
  return query select k.* from public.crm_kontakty k;
end $$;
do $$
declare f text;
begin
  foreach f in array array['crm_zajemci_cti()', 'crm_prilezitosti_cti()', 'crm_zakaznici_cti()', 'crm_kontakty_cti()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ── 10. Existující objekty: „jen root“ → konkrétní pravomoc ─────────────────
do $$
declare
  r record;
  v_def text;
  v_n int;
  c_root constant text := 'public.je_root_owner()';
  c_crm constant text := 'perform public._crm_root();';
  c_zkus constant text := 'public.owner_audit_zapis(p_service_id, ''narok.zkusebni_prodlouzeni'',';
  c_pozn constant text := '''poznamka'', n.poznamka,';
begin
  -- 10a. Funkce Owneru: přepis jediné podmínky v nasazeném těle.
  for r in
    select * from (values
      ('public.owner_aktivita_servisu(integer)',           'public.admin_smi(''servisy'')'),
      ('public.owner_servis_profil(uuid)',                 'public.admin_smi(''servisy'')'),
      ('public.platby_prehled(text)',                      'public.admin_smi(''trzby'')'),
      ('public.jobi_faktury_servisy()',                    'public._admin_brana_faktury()'),
      ('public.owner_zkusebni_prodlouzit(uuid, timestamp with time zone, text)', 'public._admin_brana_zkusebni(p_service_id, p_do)'),
      ('public.rust_oznameni_seznam()',                    'public.admin_smi(''oznameni'')'),
      ('public.rust_oznameni_prijemci(uuid)',              'public.admin_smi(''oznameni'')'),
      ('public.rust_oznameni_uloz(uuid, jsonb, text)',     'public._admin_brana_oznameni(''ulozeni'', p_id)'),
      ('public.rust_oznameni_zverejnit(uuid, integer, text)', 'public._admin_brana_oznameni(''zverejneni'', p_id)'),
      ('public.rust_oznameni_stahnout(uuid, text)',        'public._admin_brana_oznameni(''stazeni'', p_id)')
    ) as t(f, vyraz)
  loop
    v_def := pg_get_functiondef(r.f::regprocedure);
    v_n := (length(v_def) - length(replace(v_def, c_root, ''))) / length(c_root);
    -- Opakované spuštění: funkce už přepsaná je.
    continue when v_n = 0 and position(r.vyraz in v_def) > 0;
    if v_n <> 1 then
      raise exception 'admin_lide: % má % výskytů public.je_root_owner(), čekal jsem 1 – přepis by nebyl jistý', r.f, v_n;
    end if;
    v_def := replace(v_def, c_root, r.vyraz);

    if r.f = 'public.jobi_faktury_servisy()' then
      -- Fakturační kontakt servisu jen s pravomocí „kontakty“ (tarify a ceny s „trzby“).
      if position('n.fakturacni_email,' in v_def) = 0 or position('cd ->> ' in v_def) = 0 then
        raise exception 'admin_lide: jobi_faktury_servisy nemá očekávaná kontaktní pole – maskování by nebylo jisté';
      end if;
      v_def := replace(v_def, 'n.fakturacni_email,', 'case when (select public.admin_smi(''kontakty'')) then n.fakturacni_email end,');
      v_def := replace(v_def, 'cd ->> ', '(case when (select public.admin_smi(''kontakty'')) then cd end) ->> ');
      -- Brána zapisuje čtení kontaktů do záznamu, funkce proto nesmí být STABLE.
      if position(' STABLE SECURITY DEFINER' in v_def) = 0 then
        raise exception 'admin_lide: jobi_faktury_servisy není STABLE SECURITY DEFINER – přepis by nebyl jistý';
      end if;
      v_def := replace(v_def, ' STABLE SECURITY DEFINER', ' SECURITY DEFINER');
    end if;

    if r.f = 'public.platby_prehled(text)' then
      -- Interní poznámka k platbě jen vlastníkovi.
      if (length(v_def) - length(replace(v_def, c_pozn, ''))) / length(c_pozn) <> 1 then
        raise exception 'admin_lide: platby_prehled nemá očekávané pole poznamka – skrytí by nebylo jisté';
      end if;
      v_def := replace(v_def, c_pozn, '''poznamka'', case when (select public._admin_vidi_poznamky()) then n.poznamka end,');
    end if;

    if r.f = 'public.owner_servis_profil(uuid)' then
      -- Výsledek pro pozvané projde filtrem (názvy tokenů, adresy webhooků, texty chyb).
      if (length(v_def) - length(replace(v_def, 'return v;', ''))) / length('return v;') <> 1 then
        raise exception 'admin_lide: owner_servis_profil nemá očekávané „return v;“ – filtr pro pozvané by nebyl jistý';
      end if;
      v_def := replace(v_def, 'return v;', 'return public._admin_profil_pro(v);');
    end if;

    if r.f like 'public.owner_zkusebni_prodlouzit(%' then
      -- Zápis auditu veřejnou owner_audit_zapis je jen pro vlastníka – pozvanému by volání spadlo.
      if (length(v_def) - length(replace(v_def, c_zkus, ''))) / length(c_zkus) <> 1 then
        raise exception 'admin_lide: owner_zkusebni_prodlouzit nemá očekávaný zápis auditu – přepis by nebyl jistý';
      end if;
      v_def := replace(v_def, c_zkus, 'public._admin_audit_narok(p_service_id, ''narok.zkusebni_prodlouzeni'',');
    end if;
    execute v_def;
  end loop;

  -- 10b. Obchod: výslovný seznam funkcí. Kontakty navíc vyžadují „kontakty“,
  -- zápis částek „trzby“ (jinak se pole vypustí).
  for r in
    select * from (values
      ('public.crm_zakaznik_uloz(uuid, jsonb, integer, text, text)',      'perform public._crm_smi(''obchod''); p_zmeny := public._crm_bez_penez(p_zmeny, ''podminky'');'),
      ('public.crm_zajemce_uloz(uuid, jsonb, integer, boolean, text)',    'perform public._crm_smi(''obchod''); p_data := public._crm_bez_kontaktu(public._crm_bez_penez(p_data, ''hodnota_mesicne''));'),
      ('public.crm_prilezitost_uloz(uuid, jsonb, integer, text)',         'perform public._crm_smi(''obchod''); p_data := public._crm_bez_penez(p_data, ''mrr_navyseni'');'),
      ('public.crm_zajemce_duplicity(text, text, uuid)',                  'perform public._crm_smi(''obchod'');'),
      ('public.crm_zajemce_archivuj(uuid, text, text)',                   'perform public._crm_smi(''obchod'');'),
      ('public.crm_zajemce_propojit(uuid, uuid, text)',                   'perform public._crm_smi(''obchod'');'),
      ('public.crm_zajemce_odpojit(uuid, text, text)',                    'perform public._crm_smi(''obchod'');'),
      ('public.crm_poznamka_uloz(uuid, jsonb, text)',                     'perform public._crm_smi(''obchod'');'),
      ('public.crm_poznamka_archivuj(uuid, text)',                        'perform public._crm_smi(''obchod'');'),
      ('public.crm_ukol_uloz(uuid, jsonb, text)',                         'perform public._crm_smi(''obchod'');'),
      ('public.crm_kontakt_uloz(uuid, uuid, uuid, jsonb, text)',          'perform public._crm_smi(''obchod'', ''kontakty'');'),
      ('public.crm_kontakt_archivuj(uuid, text)',                         'perform public._crm_smi(''obchod'', ''kontakty'');')
    ) as t(f, vyraz)
  loop
    v_def := pg_get_functiondef(r.f::regprocedure);
    v_n := (length(v_def) - length(replace(v_def, c_crm, ''))) / length(c_crm);
    continue when v_n = 0 and position(r.vyraz in v_def) > 0;
    if v_n <> 1 then
      raise exception 'admin_lide: % má % volání _crm_root(), čekal jsem 1 – přepis by nebyl jistý', r.f, v_n;
    end if;
    execute replace(v_def, c_crm, r.vyraz);
  end loop;

  -- 10c. Politiky čtení (zápis do těchto tabulek jde jen přes RPC výše). Tabulky
  -- s částkami a kontakty (crm_zajemci, crm_prilezitosti, crm_zakaznici, crm_kontakty)
  -- se NEOTEVÍRAJÍ – čtou se funkcemi crm_*_cti().
  for r in
    select * from (values
      ('crm_poznamky', 'obchod'), ('crm_ukoly', 'obchod'), ('oznameni_prijemci', 'oznameni')
    ) as t(tabulka, pravomoc)
  loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = r.tabulka and policyname = r.tabulka || '_root' and cmd = 'SELECT') then
      raise exception 'admin_lide: politika %_root neexistuje', r.tabulka;
    end if;
    execute format('alter policy %I on public.%I using ((select public.admin_smi(%L)))', r.tabulka || '_root', r.tabulka, r.pravomoc);
  end loop;

  -- 10d. Tabulky s částkami a kontakty: politika čtení VÝSLOVNĚ „jen vlastník“,
  -- ať výsledek nezávisí na tom, co na které databázi běželo dřív.
  foreach v_def in array array['crm_zajemci', 'crm_prilezitosti', 'crm_zakaznici', 'crm_kontakty'] loop
    execute format('drop policy if exists %I on public.%I', v_def || '_root', v_def);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.je_root_owner()))', v_def || '_root', v_def);
  end loop;
end $$;

-- Hlášky „Jen majitel aplikace.“ v přepsaných funkcích zůstávají – pro pozvaného bez
-- pravomoci znamenají totéž (SQLSTATE 42501) a rozhraní je překládá.

-- ROLLBACK (pozvaní lidé přijdou o přístup; auditní záznamy zůstanou):
--   Funkce z kroku 10a vrátit opačným přepisem výrazu brány na public.je_root_owner()
--   (u owner_servis_profil „return public._admin_profil_pro(v);“ zpět na „return v;“,
--   u jobi_faktury_servisy vrátit i obě maskování kontaktů a STABLE, u platby_prehled
--   pole poznamka, u owner_zkusebni_prodlouzit _admin_audit_narok zpět na owner_audit_zapis),
--   funkce z kroku 10b vrátit na „perform public._crm_root();“, politiky z 10c:
--     alter policy <tabulka>_root on public.<tabulka> using ((select public.je_root_owner()));
--   potom:
--   drop function if exists public.crm_zajemci_cti(), public.crm_prilezitosti_cti(), public.crm_zakaznici_cti(),
--     public.crm_kontakty_cti(), public._crm_bez_penez(jsonb, text), public._crm_smi(text[]),
--     public._admin_vidi_poznamky(), public._admin_brana_faktury(), public._admin_brana_oznameni(text, uuid),
--     public._admin_brana_zkusebni(uuid, timestamptz), public.admin_audit_server(uuid, text, uuid, jsonb),
--     public.admin_pozvanka_prijmi(text, text), public.admin_pozvanka_overeni(text, uuid),
--     public.admin_clovek_odeber(uuid, text), public.admin_clovek_nastav(uuid, text[], text, text),
--     public.admin_clovek_email_stav(uuid, boolean), public.admin_clovek_pozvi_znovu(uuid),
--     public.admin_clovek_pozvi(text, text, text[], text), public.admin_lide_seznam(), public.admin_ja(),
--     public._admin_kod_hash(text), public._admin_kontakty_zaznam(text, uuid), public._admin_audit_narok(uuid, text, jsonb, jsonb, text),
--     public._admin_odmitnuto(), public._admin_vlastnik(text), public._admin_pokus(text, text, jsonb, uuid),
--     public._admin_audit(text, text, text, jsonb, jsonb, text, uuid),
--     public._admin_audit_za(uuid, text, text, text, jsonb, jsonb, text, uuid),
--     public._admin_profil_pro(jsonb), public._crm_bez_kontaktu(jsonb),
--     public.admin_smi(text), public._admin_pravomoci_norm(text[]), public.admin_pravomoci_katalog();
--   drop table if exists public.admin_lide;
