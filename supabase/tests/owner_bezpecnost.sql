-- Globální bezpečnostní audit Owneru 2.0 (bod 32 zadání, jobi-interni:docs/OWNER_2_BEZPECNOST.md).
--
-- Průřezový test přes VŠECHNY tabulky a RPC Owneru, ne po modulech (ty mají
-- vlastní owner_*.sql). Seznamy objektů se berou z katalogu, takže nová
-- owner_/rust_/crm_ funkce nebo tabulka bez ochrany test shodí sama.
--
-- Role: nepřihlášený (anon), běžný člen servisu, admin servisu, vlastník
-- servisu, vlastník jiného servisu, pozastavený člen, root owner Jobi.
--
-- Jen LOKÁLNÍ databáze, vše v transakci s ROLLBACK:
--   PGPORT_TEST=55446 SQL_TESTY=1 bash scripts/test-migrace-na-cisto.sh
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null
begin;
create schema if not exists testy;
create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text) returns void language plpgsql as $$
begin if p_ma is distinct from p_je then raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je; end if; raise notice 'ok  %', p_popis; end $$;
create or replace function testy.jako(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated', 'email', p::text || '@test.local')::text, true);
  -- Runner nastavuje starou GUC claim.role=service_role (backend); klient ji nemá.
  perform set_config('request.jwt.claim.role', 'authenticated', true);
end $$;
create or replace function testy.anon() returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', '{"role":"anon"}', true); perform set_config('request.jwt.claim.role', 'anon', true); end $$;
grant usage on schema testy to authenticated, anon; grant execute on all functions in schema testy to authenticated, anon;

-- ── Objekty Owneru ─────────────────────────────────────────────────────────
-- Tabulky, které smí číst a měnit jen root owner (nové z Owneru 2.0 + starší
-- finanční tabulky, které Owner čte). oznameni zvlášť: čtou ho cíloví členové.
create table testy.tabulky (t text primary key);
insert into testy.tabulky values
  ('clen_aktivita'), ('onboarding_kroky'),
  ('naklady'), ('naklady_audit'), ('naklady_dodavatele'), ('naklady_kategorie'), ('naklady_pravidelne'), ('naklady_sazby'),
  ('provize_prijmy'), ('platby_audit'), ('platby_casti'), ('platby_ceny'), ('jobi_faktury_rozpis'),
  ('owner_audit'), ('crm_zakaznici'), ('crm_zajemci'), ('crm_kontakty'), ('crm_poznamky'), ('crm_ukoly'), ('crm_prilezitosti'),
  ('owner_chyby_stav'), ('owner_incidenty'), ('owner_provoz_audit'),
  ('feature_flagy'), ('feature_flagy_vybrane'), ('feature_skupiny_servisu'),
  ('feedback_pozadavky'), ('feedback_zdroje'), ('feedback_audit'), ('oznameni_prijemci'),
  ('platby'), ('platby_nastaveni'), ('platby_nahlaseni'), ('provize_nastaveni'), ('provize_polozky'), ('provize_vyuctovani'),
  ('jobi_fakturace'), ('jobi_fakturace_audit'), ('jobi_jednorazove'), ('jobi_kredity'), ('jobi_platby_prijate'), ('jobi_platby_alokace'),
  ('app_nastaveni'), ('sms_owner_audit');
grant select on testy.tabulky to authenticated, anon;

-- RPC jen pro roota: všechny owner_/rust_/crm_ a naklady_ funkce, které smí
-- authenticated spustit, + starší přehledy z jobi-interni:docs/OWNER_2.md 4.1.
create table testy.rpc (f regprocedure primary key);
insert into testy.rpc
select p.oid::regprocedure from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.prorettype <> 'trigger'::regtype
   and (p.proname ~ '^(owner_|rust_|crm_|naklady_)'
        or p.proname in ('platby_prehled', 'jobi_faktury_servisy', 'jobi_spotreba_prehled', 'sms_owner_prehled', 'jobi_fakturace_prehled'))
   and has_function_privilege('authenticated', p.oid, 'execute');
grant select on testy.rpc to authenticated, anon;

-- Volání se samými NULL: kontrola role musí přijít dřív než cokoli jiného,
-- takže ne-root dostane 42501 bez ohledu na argumenty.
create or replace function testy.zavolej(p_f regprocedure) returns text language plpgsql as $$
declare v_sql text;
begin
  select format('select * from %s(%s)', pr.oid::regproc,
                coalesce(string_agg('null::' || format_type(a.t, null), ', ' order by a.i), ''))
    into v_sql
    from pg_proc pr left join lateral unnest(pr.proargtypes::oid[]) with ordinality a(t, i) on true
   where pr.oid = p_f
   group by pr.oid;
  begin execute v_sql; exception when others then return sqlstate || ' ' || sqlerrm; end;
  return 'ok';
end $$;
grant execute on function testy.zavolej(regprocedure) to authenticated, anon;

-- Ne-root: tabulka je nečitelná (42501) nebo prázdná; zápis odmítnut nebo nic nezmění.
create or replace function testy.neprolomi(p_kdo text) returns void language plpgsql as $$
declare r record; n bigint; v_sl text; v_stav text;
begin
  for r in select t from testy.tabulky order by t loop
    begin
      execute format('select count(*) from public.%I', r.t) into n;
      if n <> 0 then raise exception 'FAIL %: vidí % řádků v %', p_kdo, n, r.t; end if;
    exception when insufficient_privilege then null; end;
    begin
      execute format('insert into public.%I default values', r.t);
      raise exception 'FAIL %: insert do % prošel', p_kdo, r.t;
    exception when insufficient_privilege then null;
              when others then
                if sqlerrm like 'FAIL%' then raise; end if;
                raise exception 'FAIL %: insert do % neodmítlo RLS, ale „%“', p_kdo, r.t, sqlerrm;
    end;
    select a.attname into v_sl from pg_attribute a
     where a.attrelid = ('public.' || r.t)::regclass and a.attnum > 0 and not a.attisdropped
       and a.attidentity = '' and a.attgenerated = '' order by a.attnum limit 1;
    begin
      execute format('update public.%I set %I = %I', r.t, v_sl, v_sl);
      get diagnostics n = row_count;
      if n <> 0 then raise exception 'FAIL %: update % změnil % řádků', p_kdo, r.t, n; end if;
    exception when insufficient_privilege then null; end;
    begin
      execute format('delete from public.%I', r.t);
      get diagnostics n = row_count;
      if n <> 0 then raise exception 'FAIL %: delete z % smazal % řádků', p_kdo, r.t, n; end if;
    exception when insufficient_privilege then null; end;
  end loop;
  raise notice 'ok  %: % tabulek nečte ani nemění', p_kdo, (select count(*) from testy.tabulky);
  for r in select f from testy.rpc order by f::text loop
    v_stav := testy.zavolej(r.f);
    if left(v_stav, 5) <> '42501' then raise exception 'FAIL %: % → %', p_kdo, r.f, v_stav; end if;
  end loop;
  raise notice 'ok  %: % RPC odmítnuto', p_kdo, (select count(*) from testy.rpc);
end $$;
grant execute on function testy.neprolomi(text) to authenticated, anon;

-- ── 1. Katalog: RLS, granty, politiky, security definer ────────────────────
do $$
declare v text;
begin
  select string_agg(t, ', ') into v from testy.tabulky
   where not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass);
  if v is not null then raise exception 'FAIL katalog: bez RLS: %', v; end if;
  select string_agg(t, ', ') into v from testy.tabulky
   where has_table_privilege('anon', 'public.' || t, 'select,insert,update,delete,truncate,references,trigger');
  if v is not null then raise exception 'FAIL katalog: anon má práva na: %', v; end if;
  select string_agg(t, ', ') into v from testy.tabulky
   where has_table_privilege('authenticated', 'public.' || t, 'truncate');
  if v is not null then raise exception 'FAIL katalog: authenticated smí TRUNCATE: %', v; end if;
  -- Každá politika na tabulkách Owneru se opírá o je_root_owner() (USING i WITH CHECK).
  -- Výjimka: čtení poznámek a úkolů CRM a příjemců oznámení jde přes admin_smi('<pravomoc>') – vlastník
  -- vše, pozvaný do adminu jen se zaškrtnutou pravomocí (migrace 20270210100000,
  -- podrobný test admin_lide.sql). Běžní členové servisů v téhle matici dál nic nevidí.
  select string_agg(tablename || '.' || policyname, ', ') into v from pg_policies
   where schemaname = 'public' and tablename in (select t from testy.tabulky)
     and not ((tablename in ('crm_poznamky', 'crm_ukoly') and cmd = 'SELECT' and qual ~ 'admin_smi\(''obchod''::text\)' and with_check is null)
           or (tablename = 'oznameni_prijemci' and cmd = 'SELECT' and qual ~ 'admin_smi\(''oznameni''::text\)' and with_check is null))
     and (coalesce(qual, '') !~ 'je_root_owner\(\)' or (with_check is not null and with_check !~ 'je_root_owner\(\)'));
  if v is not null then raise exception 'FAIL katalog: politiky bez je_root_owner(): %', v; end if;
  -- oznameni: jediná politika, jen čtení zveřejněného pro vlastní servis; bez zápisu.
  select string_agg(policyname || ':' || cmd, ', ') into v from pg_policies
   where schemaname = 'public' and tablename = 'oznameni' and not (policyname = 'oznameni_clen_cte' and cmd = 'SELECT');
  if v is not null then raise exception 'FAIL katalog: oznameni má navíc politiky %', v; end if;
  if has_table_privilege('authenticated', 'public.oznameni', 'insert,update,delete,truncate')
     or has_column_privilege('authenticated', 'public.oznameni', 'cil_servisy', 'select') then
    raise exception 'FAIL katalog: oznameni – authenticated smí zapisovat nebo číst cílení';
  end if;
  raise notice 'ok  katalog: RLS, granty a politiky % tabulek', (select count(*) from testy.tabulky) + 1;

  -- Funkce Owneru: security definer jen s pevným search_path, anon nic,
  -- pomocné (_…) a triggerové bez EXECUTE pro klienty.
  select string_agg(p.oid::regprocedure::text, ', ') into v from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prosecdef
     and p.proname ~ '^_?(owner_|rust_|crm_|naklady_|telemetrie_|feature_|flag_|feedback_|oznameni_|platby_|provize_prijmy|chyba_|provoz_|clen_aktivita|jobi_faktury_rozpis)'
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%');
  if v is not null then raise exception 'FAIL katalog: security definer bez search_path: %', v; end if;
  select string_agg(p.oid::regprocedure::text, ', ') into v from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname ~ '^_?(owner_|rust_|crm_|naklady_|telemetrie_|feature_|flag_|feedback_|oznameni_|provize_prijmy|chyba_|provoz_|clen_aktivita|jobi_faktury_rozpis)'
     and has_function_privilege('anon', p.oid, 'execute');
  if v is not null then raise exception 'FAIL katalog: anon smí spustit: %', v; end if;
  select string_agg(p.oid::regprocedure::text, ', ') into v from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prosecdef
     and (p.proname like '\_%' or p.prorettype = 'trigger'::regtype)
     and p.proname ~ '^_?(owner_|rust_|crm_|naklady_|telemetrie_|feature_|flag_|feedback_|oznameni_|platby_|provize_prijmy|chyba_|provoz_|clen_aktivita|jobi_faktury_rozpis)'
     and p.proname <> '_oznameni_pro_clena'  -- volá ji politika oznameni_clen_cte, vrací jen „jsem příjemce“
     and has_function_privilege('authenticated', p.oid, 'execute');
  if v is not null then raise exception 'FAIL katalog: pomocná/triggerová security definer funkce spustitelná klientem: %', v; end if;
  if has_function_privilege('authenticated', 'public.owner_audit_zapis(uuid, uuid, text, text, text, jsonb, jsonb, text, text, boolean, bigint)', 'execute') then
    raise exception 'FAIL katalog: interní zápis auditu je spustitelný klientem';
  end if;
  raise notice 'ok  katalog: funkce Owneru (search_path, granty)';
  if (select count(*) from testy.rpc) < 50 then raise exception 'FAIL katalog: podezřele málo RPC (%)', (select count(*) from testy.rpc); end if;
end $$;

-- ── 2. Data dvou servisů a role ────────────────────────────────────────────
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'root@test.local'),
  ('b5ec0000-0000-4000-8000-0000000000c1', 'clen@test.local'),
  ('b5ec0000-0000-4000-8000-0000000000c2', 'admin@test.local'),
  ('b5ec0000-0000-4000-8000-0000000000c3', 'vlastnik@test.local'),
  ('b5ec0000-0000-4000-8000-0000000000c4', 'cizi@test.local'),
  ('b5ec0000-0000-4000-8000-0000000000c5', 'pozastaveny@test.local')
on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1')
  on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name) values
  ('b5ec0000-0000-4000-8000-00000000a001', 'Bezpečnost A'),
  ('b5ec0000-0000-4000-8000-00000000a002', 'Bezpečnost B');
insert into public.service_memberships (service_id, user_id, role, pozastaveno) values
  ('b5ec0000-0000-4000-8000-00000000a001', 'b5ec0000-0000-4000-8000-0000000000c1', 'member', false),
  ('b5ec0000-0000-4000-8000-00000000a001', 'b5ec0000-0000-4000-8000-0000000000c2', 'admin', false),
  ('b5ec0000-0000-4000-8000-00000000a001', 'b5ec0000-0000-4000-8000-0000000000c3', 'owner', false),
  ('b5ec0000-0000-4000-8000-00000000a002', 'b5ec0000-0000-4000-8000-0000000000c4', 'owner', false),
  ('b5ec0000-0000-4000-8000-00000000a001', 'b5ec0000-0000-4000-8000-0000000000c5', 'member', true);

-- Root naplní co nejvíc tabulek skutečnými cestami (RPC a REST zápisy).
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
insert into public.naklady_dodavatele (nazev) values ('Bezpečnost dodavatel');
insert into public.naklady_kategorie (nazev, poradi, rozpocet_mesicne_czk) values ('Bezpečnost kategorie', 500, 1000);
update public.naklady_kategorie set rozpocet_mesicne_czk = 2000 where nazev = 'Bezpečnost kategorie';
insert into public.naklady_sazby (klic, platnost_od, cena, zdroj) values ('sms_odchozi_segment', '2026-01-01', 0.5, 'test');
update public.naklady_sazby set cena = 0.6 where klic = 'sms_odchozi_segment' and platnost_od = '2026-01-01';
delete from public.naklady_sazby where klic = 'sms_odchozi_segment' and platnost_od = '2026-01-01';
insert into public.naklady_sazby (klic, platnost_od, cena, zdroj) values ('sms_odchozi_segment', '2026-02-01', 0.7, 'test');
insert into public.naklady_pravidelne (kategorie_id, nazev, perioda, castka, dalsi_platba, service_id)
  select id, 'Bezpečnost šablona', 'mesic', 100, current_date, 'b5ec0000-0000-4000-8000-00000000a001' from public.naklady_kategorie where kod = 'infrastruktura';
insert into public.naklady (kategorie_id, nazev, castka, obdobi_od, obdobi_do, service_id, klic)
  select id, 'Bezpečnost náklad', 100, current_date, current_date, 'b5ec0000-0000-4000-8000-00000000a001', 'bezp-naklad-0001' from public.naklady_kategorie where kod = 'infrastruktura';
select public.crm_zajemce_uloz(null, '{"nazev":"Bezpečnost zájemce","kontakt":{"jmeno":"Jan Tajný","telefon":"+420 777 000 999"}}', null, false, 'bezp-crm-0001');
select public.crm_poznamka_uloz(null, '{"service_id":"b5ec0000-0000-4000-8000-00000000a001","text":"Interní poznámka"}', 'bezp-crm-0002');
select public.crm_ukol_uloz(null, '{"nazev":"Zavolat"}', 'bezp-crm-0003');
select public.owner_flag_uloz('bezp_modul', 'Bezpečnostní flag', null, 'vsichni', 'Test auditu', '{}', null, null, 'bezp-flag-0001');
select public.owner_flag_uloz('bezp_placeny', 'Placený flag', null, 'vsichni', 'Test nároku', '{}', 'sms', null, 'bezp-flag-0002');
select public.owner_flag_skupina('b5ec0000-0000-4000-8000-00000000a002', 'beta', 'bezp-flag-0003');
select public.owner_incident_uloz(null, '{"nazev":"Test výpadku","zavaznost":"nizka"}', 'bezp-inc-0001');
select public.rust_feedback_uloz(null, '{"typ":"funkce","nazev":"Bezpečnostní požadavek"}'::jsonb, 'bezp-fb-0001');
select public.rust_feedback_zdroj((select id from public.feedback_pozadavky where klic = 'bezp-fb-0001'), 'b5ec0000-0000-4000-8000-00000000a002', null, 'email', current_date, null, 'bezp-fb-0002');
select public.rust_oznameni_uloz(null, jsonb_build_object('typ', 'novinka', 'nazev', 'Jen pro A', 'text', 'Text', 'cil', 'vybrane',
  'cil_servisy', jsonb_build_array('b5ec0000-0000-4000-8000-00000000a001'), 'zobrazit_od', now() - interval '1 hour', 'zobrazit_do', now() + interval '7 days'), 'bezp-ozn-0001');
select public.rust_oznameni_zverejnit((select id from public.rust_oznameni_seznam() where klic = 'bezp-ozn-0001'), 1, 'ZVEŘEJNIT');
reset role;
-- Telemetrie: zapisuje člen sám za sebe.
set local role authenticated;
select testy.jako('b5ec0000-0000-4000-8000-0000000000c1');
select public.telemetrie_aktivita('b5ec0000-0000-4000-8000-00000000a001', 'web', '1.0.0');
select public.telemetrie_onboarding('b5ec0000-0000-4000-8000-00000000a001', array['firma']);
reset role;

create table testy.pocty (t text primary key, n bigint);
do $$ declare r record; n bigint; begin
  for r in select t from testy.tabulky loop
    execute format('select count(*) from public.%I', r.t) into n;
    insert into testy.pocty values (r.t, n);
  end loop;
end $$;
grant select on testy.pocty to authenticated, anon;
select testy.rovno((select count(*) from testy.pocty where n > 0) >= 20, true, 'příprava: aspoň 20 tabulek Owneru s daty');

-- ── 3. Nepřihlášený ────────────────────────────────────────────────────────
select testy.anon();
set local role anon;
select testy.neprolomi('nepřihlášený');
select testy.rovno(left(testy.zavolej('public.telemetrie_aktivita(uuid, text, text)'), 5), '42501', 'nepřihlášený: telemetrie');
select testy.rovno(left(testy.zavolej('public.feature_flagy_servisu(uuid)'), 5), '42501', 'nepřihlášený: čtečka flagů');
do $$ begin perform count(*) from public.oznameni; raise exception 'FAIL nepřihlášený čte oznameni'; exception when insufficient_privilege then raise notice 'ok  nepřihlášený: oznámení'; end $$;
reset role;

-- ── 4. Členové servisů (běžný, admin, vlastník, cizí vlastník, pozastavený) ──
set local role authenticated;
select testy.jako('b5ec0000-0000-4000-8000-0000000000c1');
select testy.neprolomi('člen servisu');
select testy.jako('b5ec0000-0000-4000-8000-0000000000c2');
select testy.neprolomi('admin servisu');
select testy.jako('b5ec0000-0000-4000-8000-0000000000c3');
select testy.neprolomi('vlastník servisu');
select testy.jako('b5ec0000-0000-4000-8000-0000000000c4');
select testy.neprolomi('vlastník jiného servisu');
select testy.jako('b5ec0000-0000-4000-8000-0000000000c5');
select testy.neprolomi('pozastavený člen');

-- Oznámení: vidí jen cílový servis, jen veřejné sloupce.
select testy.jako('b5ec0000-0000-4000-8000-0000000000c3');
select testy.rovno((select count(*)::int from public.oznameni where nazev = 'Jen pro A'), 1, 'vlastník A: vidí oznámení pro A');
select testy.jako('b5ec0000-0000-4000-8000-0000000000c4');
select testy.rovno((select count(*)::int from public.oznameni where nazev = 'Jen pro A'), 0, 'vlastník B: oznámení pro A nevidí');
select testy.jako('b5ec0000-0000-4000-8000-0000000000c5');
select testy.rovno((select count(*)::int from public.oznameni where nazev = 'Jen pro A'), 0, 'pozastavený člen A: oznámení nevidí');

-- Manipulace s identifikátorem servisu: cizí servis = nic.
select testy.jako('b5ec0000-0000-4000-8000-0000000000c4');
select public.telemetrie_aktivita('b5ec0000-0000-4000-8000-00000000a001', 'web', '6.6.6');
select public.telemetrie_onboarding('b5ec0000-0000-4000-8000-00000000a001', array['tym']);
select testy.rovno(public.feature_flagy_servisu('b5ec0000-0000-4000-8000-00000000a001'), '{}'::text[], 'vlastník B: flagy servisu A nevidí');
select testy.rovno(public.feature_flagy_servisu('b5ec0000-0000-4000-8000-00000000a002'), array['bezp_modul'], 'vlastník B: vlastní flagy bez placeného (chybí nárok sms)');
select testy.jako('b5ec0000-0000-4000-8000-0000000000c5');
select public.telemetrie_aktivita('b5ec0000-0000-4000-8000-00000000a001', 'web', '5.5.5');
select testy.rovno(public.feature_flagy_servisu('b5ec0000-0000-4000-8000-00000000a001'), '{}'::text[], 'pozastavený člen: flagy nečte');
select testy.jako('b5ec0000-0000-4000-8000-0000000000c1');
select testy.rovno(public.feature_flagy_servisu('b5ec0000-0000-4000-8000-00000000a001'), array['bezp_modul'], 'člen A: zapnutý flag ano, placený bez nároku ne');
reset role;
select testy.rovno((select count(*)::int from public.clen_aktivita where service_id = 'b5ec0000-0000-4000-8000-00000000a001'), 1, 'telemetrie: cizí ani pozastavený do servisu A nic nezapsal');
select testy.rovno((select count(*)::int from public.onboarding_kroky where service_id = 'b5ec0000-0000-4000-8000-00000000a001'), 1, 'telemetrie: cizí krok onboardingu nezapsán');
-- Nic se nezměnilo ani jinou cestou.
do $$ declare r record; n bigint; begin
  for r in select t, p.n from testy.tabulky join testy.pocty p using (t) loop
    execute format('select count(*) from public.%I', r.t) into n;
    if n <> r.n then raise exception 'FAIL integrita: % má % řádků místo %', r.t, n, r.n; end if;
  end loop;
  raise notice 'ok  integrita: ne-root nic nepřidal ani nesmazal';
end $$;

-- ── 5. Root owner ──────────────────────────────────────────────────────────
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
do $$ declare r record; n bigint; v_stav text; begin
  -- Tabulky bez SELECT grantu (app_nastaveni, sms_owner_audit) čte i root jen přes RPC.
  for r in select t, p.n from testy.tabulky join testy.pocty p using (t)
            where has_table_privilege('authenticated', 'public.' || t, 'select') loop
    execute format('select count(*) from public.%I', r.t) into n;
    if n <> r.n then raise exception 'FAIL root: v % vidí % řádků z %', r.t, n, r.n; end if;
  end loop;
  raise notice 'ok  root: čte celé všechny tabulky s grantem (% z %)',
    (select count(*) from testy.tabulky where has_table_privilege('authenticated', 'public.' || t, 'select')), (select count(*) from testy.tabulky);
  for r in select f from testy.rpc order by f::text loop
    v_stav := testy.zavolej(r.f);
    if left(v_stav, 5) = '42501' then raise exception 'FAIL root: % → %', r.f, v_stav; end if;
  end loop;
  raise notice 'ok  root: % RPC projde kontrolou oprávnění', (select count(*) from testy.rpc);
end $$;
select testy.rovno(public.feature_flagy_servisu('b5ec0000-0000-4000-8000-00000000a001'), array['bezp_modul'], 'root: ani root nemá placený flag bez nároku');
select testy.rovno((select count(*)::int from public.rust_oznameni_seznam() where klic = 'bezp-ozn-0001'), 1, 'root: oznámení v přehledu');
reset role;

-- ── 6. Audit přímých zápisů Ekonomiky (oprava 20261226100000) ──────────────
select testy.rovno((select string_agg(akce, ',' order by id) from public.owner_audit where entita = 'naklady_sazby'), 'vytvoren,zmenen,smazan,vytvoren', 'audit: sazby – založení, změna, smazání');
select testy.rovno((select nove ->> 'cena' from public.owner_audit where entita = 'naklady_sazby' and akce = 'zmenen'), '0.600000', 'audit: změna sazby jen se změněnými poli');
select testy.rovno((select puvodni ->> 'cena' from public.owner_audit where entita = 'naklady_sazby' and akce = 'smazan'), '0.600000', 'audit: smazaná sazba zůstává v auditu');
select testy.rovno((select string_agg(akce, ',' order by id) from public.owner_audit where entita = 'naklady_kategorie' and (nove ->> 'nazev' = 'Bezpečnost kategorie' or puvodni ? 'rozpocet_mesicne_czk')), 'vytvoren,zmenen', 'audit: kategorie a změna rozpočtu');
select testy.rovno((select count(*)::int from public.owner_audit where entita in ('naklady_dodavatele', 'naklady_pravidelne')), 2, 'audit: dodavatel a šablona');
select testy.rovno((select kdo from public.owner_audit where entita = 'naklady_sazby' order by id limit 1), '00000000-0000-0000-0000-0000000000a1'::uuid, 'audit: kdo = root');
select testy.rovno((select service_id from public.owner_audit where entita = 'naklady_pravidelne'), 'b5ec0000-0000-4000-8000-00000000a001'::uuid, 'audit: šablona u servisu');
select testy.rovno((select created_by from public.naklady_pravidelne where nazev = 'Bezpečnost šablona'), '00000000-0000-0000-0000-0000000000a1'::uuid, 'created_by: šablona');
select testy.rovno((select created_by from public.naklady where klic = 'bezp-naklad-0001'), '00000000-0000-0000-0000-0000000000a1'::uuid, 'created_by: náklad');
-- Audit je jen pro čtení – ani root ho nepřepíše.
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
do $$ begin
  begin delete from public.owner_audit; raise exception 'FAIL root smazal audit'; exception when insufficient_privilege then null; end;
  begin update public.owner_audit set duvod = 'x'; raise exception 'FAIL root přepsal audit'; exception when insufficient_privilege then null; end;
  begin delete from public.naklady; raise exception 'FAIL root smazal náklad'; exception when insufficient_privilege then null; end;
  raise notice 'ok  root: audit ani náklady nesmaže';
end $$;
reset role;

-- Tajemství a osobní údaje v auditu CRM: kontaktní osoba ani telefon se neukládají.
select testy.rovno((select count(*)::int from public.owner_audit where (coalesce(puvodni, '{}') || coalesce(nove, '{}'))::text ~* '(777 000 999|Jan Tajný)'), 0, 'audit: bez telefonu a jména kontaktu');

rollback;
\o
\echo 'owner_bezpecnost: vše prošlo'
