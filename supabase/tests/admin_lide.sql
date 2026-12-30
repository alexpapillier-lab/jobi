-- Jobi admin: pozvaní lidé a pravomoci (migrace 20270210100000_admin_lide_pravomoci).
--
-- Ověřuje, že pravomoci hlídá DATABÁZE:
--   * spravovat lidi smí jen vlastník (root owner); pozvaný si sám nic nepřidá,
--   * pozvánku přijme jen účet se stejným e-mailem, jednou, včas a JEN s ověřovacím
--     kódem poslaným na pozvaný e-mail (nezávisle na potvrzování e-mailu při registraci),
--   * pozvaný smí jen s relací po dvoufázovém ověření (aal2),
--   * obchod bez „kontakty“ nevidí kontaktní osoby a bez „trzby“ nevidí částky,
--   * neúspěšné pokusy, čtení kontaktů a změny oznámení jsou v záznamu,
--   * každá pravomoc otevře jen své objekty; pozvaný se VŠEMI pravomocemi se
--     nedostane k ničemu dalšímu z Owneru (objekty se berou z katalogu),
--   * odebrání a změna pravomocí platí okamžitě,
--   * vše je v auditu, který pozvaný nečte a nikdo ho nezmění ani nesmaže,
--   * vlastník zůstává vlastníkem bez řádku v admin_lide.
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
create or replace function testy.jako(p uuid, p_aal text default 'aal2') returns void language plpgsql security definer as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated', 'aal', p_aal, 'email', (select email from auth.users where id = p))::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
end $$;
create or replace function testy.anon() returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', '{"role":"anon"}', true); perform set_config('request.jwt.claim.role', 'anon', true); end $$;
-- SQLSTATE dotazu, nebo „ok“.
create or replace function testy.stav(p_sql text) returns text language plpgsql as $$
begin
  begin execute p_sql; exception when others then return sqlstate; end;
  return 'ok';
end $$;
grant usage on schema testy to authenticated, anon;
create table testy.kody (kdo text primary key, kod text, id uuid);
-- Ověřovací kód, jak ho dostane edge funkce (service_role) a pošle e-mailem.
create or replace function testy.overeni(p_kdo text, p_user uuid) returns jsonb language sql security definer as $$
  select public.admin_pozvanka_overeni((select kod from testy.kody where kdo = p_kdo), p_user);
$$;
-- Celé přijetí: kód ze schránky + přijetí přihlášeným účtem.
create or replace function testy.prijmi(p_kdo text) returns jsonb language sql as $$
  select public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = p_kdo), testy.overeni(p_kdo, auth.uid()) ->> 'overeni');
$$;
create or replace function testy.cil(p uuid) returns int language sql security definer as $$ select count(*)::int from public._oznameni_cil(p); $$;
create or replace function testy.pokusu(p_co text, p_kdo uuid) returns int language sql security definer as $$
  select count(*)::int from public.owner_audit where entita = 'admin_pokus' and akce = p_co and kdo = p_kdo;
$$;
grant all on testy.kody to authenticated;
grant create on schema testy to authenticated;
grant execute on all functions in schema testy to authenticated, anon;

-- ── 0. Katalog ─────────────────────────────────────────────────────────────
do $$
declare v text;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.admin_lide'::regclass) then raise exception 'FAIL katalog: admin_lide bez RLS'; end if;
  if has_table_privilege('authenticated', 'public.admin_lide', 'select,insert,update,delete,truncate')
     or has_table_privilege('anon', 'public.admin_lide', 'select,insert,update,delete,truncate') then
    raise exception 'FAIL katalog: klient má práva na admin_lide';
  end if;
  select string_agg(p.oid::regprocedure::text, ', ') into v from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname ~ '^_?admin_' and has_function_privilege('anon', p.oid, 'execute');
  if v is not null then raise exception 'FAIL katalog: anon smí spustit %', v; end if;
  select string_agg(p.oid::regprocedure::text, ', ') into v from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname ~ '^_admin_' and has_function_privilege('authenticated', p.oid, 'execute');
  if v is not null then raise exception 'FAIL katalog: pomocná funkce spustitelná klientem: %', v; end if;
  select string_agg(p.oid::regprocedure::text, ', ') into v from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname ~ '^_?admin_' and p.prosecdef
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%');
  if v is not null then raise exception 'FAIL katalog: security definer bez search_path: %', v; end if;
  -- Funkce jen pro server: klient je nespustí.
  if has_function_privilege('authenticated', 'public.admin_audit_server(uuid, text, uuid, jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.admin_pozvanka_overeni(text, uuid)', 'execute') then
    raise exception 'FAIL katalog: serverová funkce spustitelná klientem';
  end if;
  if to_regprocedure('public.admin_audit_akce(text, uuid, jsonb, boolean)') is not null then
    raise exception 'FAIL katalog: klientský zápis do záznamu (admin_audit_akce) nemá existovat';
  end if;
  raise notice 'ok  katalog: admin_lide a funkce admin_*';
end $$;
select testy.rovno((select count(*)::int from public.admin_lide), 0, '0 migrace nezaložila žádného člověka');

-- ── 1. Účty a data ─────────────────────────────────────────────────────────
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000a1', 'root@test.local', now()),
  ('ad000000-0000-4000-8000-0000000000b1', 'obchodnik@test.local', now()),
  ('ad000000-0000-4000-8000-0000000000b2', 'tarify@test.local', now()),
  ('ad000000-0000-4000-8000-0000000000b3', 'oznameni@test.local', now()),
  ('ad000000-0000-4000-8000-0000000000b4', 'vsechno@test.local', now()),
  ('ad000000-0000-4000-8000-0000000000b5', 'neovereny@test.local', null),
  ('ad000000-0000-4000-8000-0000000000b6', 'cizi@test.local', now()),
  ('ad000000-0000-4000-8000-0000000000b7', 'ceka@test.local', now()),
  ('ad000000-0000-4000-8000-0000000000b8', 'mfa@test.local', now()),
  ('ad000000-0000-4000-8000-0000000000b9', 'jenobchod@test.local', now())
on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1')
  on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name, zkusebni_do) values ('ad000000-0000-4000-8000-00000000a001', 'Admin test A', now() + interval '2 days');
insert into public.services (id, name, zkusebni_do) values ('ad000000-0000-4000-8000-00000000a002', 'Admin test B', now() + interval '2 days');
-- b2 (tarify) je členem servisu B – u něj nároky měnit nesmí.
insert into public.service_memberships (service_id, user_id, role) values
  ('ad000000-0000-4000-8000-00000000a001', 'ad000000-0000-4000-8000-0000000000b6', 'owner'),
  ('ad000000-0000-4000-8000-00000000a002', 'ad000000-0000-4000-8000-0000000000b2', 'owner');
insert into public.service_settings (service_id, config) values
  ('ad000000-0000-4000-8000-00000000a001', '{"companyData":{"name":"Firma A s.r.o.","email":"firma@test.local","ico":"12345678"}}')
  on conflict (service_id) do update set config = excluded.config;
insert into public.platby_nastaveni (service_id, aktivni, cena_mesicne, fakturacni_email, poznamka) values
  ('ad000000-0000-4000-8000-00000000a001', true, 1490, 'fakturace@test.local', 'interní poznámka')
  on conflict (service_id) do update set fakturacni_email = excluded.fakturacni_email, cena_mesicne = excluded.cena_mesicne, poznamka = excluded.poznamka;
insert into auth.mfa_factors (user_id, friendly_name, status) values ('ad000000-0000-4000-8000-0000000000b8', 'test', 'verified');
insert into public.api_tokens (service_id, name, token_hash) values ('ad000000-0000-4000-8000-00000000a001', 'Sklad u dodavatele X', 'hash-admin-test');
insert into public.api_webhooky (service_id, url, tajemstvi, posledni_chyba) values ('ad000000-0000-4000-8000-00000000a001', 'https://interni.firma-a.test/hook', 'tajne', 'HTTP 500 od interni.firma-a.test');

set local role authenticated;

-- ── 2. Vlastník beze změny ─────────────────────────────────────────────────
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno(public.je_root_owner(), true, '2 root je dál root');
select testy.rovno((public.admin_ja() ->> 'vlastnik')::boolean, true, '2 admin_ja: vlastník');
select testy.rovno(public.admin_smi('trzby') and public.admin_smi('obchod') and public.admin_smi('cokoli'), true, '2 vlastník smí vše');
select testy.rovno(public.admin_lide_seznam(), '{"ok":true,"lide":[]}'::jsonb, '2 seznam lidí je prázdný');

-- ── 3. Správa lidí jen pro vlastníka ───────────────────────────────────────
select testy.jako('ad000000-0000-4000-8000-0000000000b6');
select testy.rovno(public.admin_ja(), null::jsonb, '3 cizí účet: admin_ja null');
select testy.rovno(public.admin_smi('servisy'), false, '3 cizí účet nesmí nic');
-- Ne-vlastník dostane {"ok": false} (ne výjimku), aby se pokus zapsal do záznamu.
select testy.rovno(public.admin_lide_seznam() ->> 'kod', '42501', '3 cizí: seznam lidí odmítnut');
select testy.rovno(public.admin_clovek_pozvi('cizi@test.local', null, array['servisy']) ->> 'kod', '42501', '3 cizí: pozvat sám sebe nejde');
select testy.rovno(public.admin_clovek_nastav(gen_random_uuid(), array['servisy']) ->> 'kod', '42501', '3 cizí: nastavit nejde');
select testy.rovno(public.admin_clovek_odeber(gen_random_uuid()) ->> 'kod', '42501', '3 cizí: odebrat nejde');
select testy.rovno(public.admin_clovek_pozvi_znovu(gen_random_uuid()) ->> 'kod', '42501', '3 cizí: pozvat znovu nejde');
select testy.rovno(public.admin_clovek_email_stav(gen_random_uuid(), true) ->> 'kod', '42501', '3 cizí: stav e-mailu nejde');
select public.admin_clovek_pozvi('cizi@test.local', null, array['servisy']);
select testy.rovno(testy.pokusu('sprava_lidi', 'ad000000-0000-4000-8000-0000000000b6'), 6, '3 cizí: každý druh pokusu o správu lidí je v záznamu (jednou za hodinu)');
select testy.rovno(testy.stav($$select public.admin_audit_server(auth.uid(), 'narok_udelen')$$), '42501', '3 cizí: serverový zápis do záznamu nespustí');
select testy.rovno(testy.stav($$select public.admin_pozvanka_overeni(repeat('a', 64), auth.uid())$$), '42501', '3 cizí: ověřovací kód si sám nevydá');
select testy.rovno(testy.stav($$select count(*) from public.admin_lide$$), '42501', '3 cizí: tabulka admin_lide nečitelná');
select testy.rovno(testy.stav($$insert into public.admin_lide (email, stav, user_id, pravomoci) values ('cizi@test.local', 'aktivni', auth.uid(), array['servisy'])$$), '42501', '3 cizí: přímý zápis do admin_lide odmítnut');
select testy.anon();
set local role anon;
select testy.rovno(testy.stav($$select public.admin_smi('servisy')$$), '42501', '3 anon: admin_smi nespustí');
select testy.rovno(testy.stav($$select public.admin_pozvanka_prijmi(repeat('a', 64), '123456')$$), '42501', '3 anon: přijetí nespustí');
set local role authenticated;

-- ── 4. Pozvání ─────────────────────────────────────────────────────────────
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno(testy.stav($$select public.admin_clovek_pozvi('neni-email', null, array['servisy'])$$), '22023', '4 neplatný e-mail');
select testy.rovno(testy.stav($$select public.admin_clovek_pozvi('x@test.local', null, array[]::text[])$$), '22023', '4 bez pravomocí nejde');
select testy.rovno(testy.stav($$select public.admin_clovek_pozvi('x@test.local', null, array['servisy', 'vsechno'])$$), '22023', '4 neznámá pravomoc odmítnuta');
select testy.rovno(testy.stav($$select public.admin_clovek_pozvi('x@test.local', null, array['provoz'])$$), '22023', '4 pravomoc mimo katalog (provoz) neexistuje');
select testy.rovno(testy.stav($$select public.admin_clovek_pozvi('ROOT@test.local', null, array['servisy'])$$), '22023', '4 vlastník nejde pozvat');

with p as (select public.admin_clovek_pozvi(' Obchodnik@Test.local ', 'Obchod', array['kontakty', 'obchod'], 'obchodnik') as o)
insert into testy.kody select 'obchodnik', o ->> 'kod', (o ->> 'id')::uuid from p;
with p as (select public.admin_clovek_pozvi('tarify@test.local', null, array['tarify']) as o)
insert into testy.kody select 'tarify', o ->> 'kod', (o ->> 'id')::uuid from p;
with p as (select public.admin_clovek_pozvi('oznameni@test.local', null, array['oznameni']) as o)
insert into testy.kody select 'oznameni', o ->> 'kod', (o ->> 'id')::uuid from p;
with p as (select public.admin_clovek_pozvi('vsechno@test.local', null, public.admin_pravomoci_katalog()) as o)
insert into testy.kody select 'vsechno', o ->> 'kod', (o ->> 'id')::uuid from p;
with p as (select public.admin_clovek_pozvi('neovereny@test.local', null, array['servisy']) as o)
insert into testy.kody select 'neovereny', o ->> 'kod', (o ->> 'id')::uuid from p;
with p as (select public.admin_clovek_pozvi('ceka@test.local', null, array['servisy', 'trzby']) as o)
insert into testy.kody select 'ceka', o ->> 'kod', (o ->> 'id')::uuid from p;
with p as (select public.admin_clovek_pozvi('mfa@test.local', null, array['servisy', 'trzby']) as o)
insert into testy.kody select 'mfa', o ->> 'kod', (o ->> 'id')::uuid from p;
with p as (select public.admin_clovek_pozvi('jenobchod@test.local', null, array['obchod']) as o)
insert into testy.kody select 'jenobchod', o ->> 'kod', (o ->> 'id')::uuid from p;

select testy.rovno(testy.stav($$select public.admin_clovek_pozvi('obchodnik@test.local', null, array['servisy'])$$), '23505', '4 stejný e-mail podruhé nejde');
select testy.rovno((select length(kod) from testy.kody where kdo = 'obchodnik'), 64, '4 kód má 64 znaků');
reset role;
select testy.rovno((select pravomoci from public.admin_lide where email = 'obchodnik@test.local'), array['servisy', 'kontakty', 'obchod'], '4 „servisy“ se doplní, pořadí podle katalogu');
select testy.rovno((select pravomoci from public.admin_lide where email = 'tarify@test.local'), array['servisy', 'trzby', 'tarify'], '4 „tarify“ si vynutí „trzby“');
select testy.rovno((select count(*)::int from public.admin_lide where kod_hash in (select kod from testy.kody)), 0, '4 kód není v databázi čitelně (jen otisk)');
set local role authenticated;

-- ── 5. Přijetí pozvánky ────────────────────────────────────────────────────
-- Pozvaný, který ještě nepřijal, nic nesmí.
select testy.jako('ad000000-0000-4000-8000-0000000000b1');
select testy.rovno(public.admin_smi('servisy'), false, '5 před přijetím nic nesmí');
select testy.rovno(public.admin_pozvanka_prijmi(repeat('0', 64), '123456') ->> 'kod', 'neplatna', '5 neznámý kód');
select testy.rovno(public.admin_pozvanka_prijmi('kratky', '123456') ->> 'kod', 'neplatna', '5 krátký kód');
select testy.rovno(testy.pokusu('prijeti', 'ad000000-0000-4000-8000-0000000000b1'), 1, '5 neplatný pokus o přijetí je v záznamu');
-- Cizí účet s platným kódem obchodníka (přeposlaný e-mail): ověřovací kód nedostane, nepřijme.
select testy.jako('ad000000-0000-4000-8000-0000000000b6');
select testy.rovno(testy.overeni('obchodnik', 'ad000000-0000-4000-8000-0000000000b6'), '{"ok":false,"kod":"neplatna"}'::jsonb, '5 cizí účet: ověřovací kód se nevydá');
select testy.rovno(public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'obchodnik'), '123456') ->> 'kod', 'neplatna', '5 cizí účet s cizím kódem neprojde');
select testy.rovno(testy.pokusu('prijeti', 'ad000000-0000-4000-8000-0000000000b6'), 2, '5 přijetí cizím účtem je v záznamu (žádost o kód i přijetí)');
select testy.rovno(public.admin_smi('servisy'), false, '5 cizí účet dál nic nesmí');
-- Neověřený e-mail.
select testy.jako('ad000000-0000-4000-8000-0000000000b5');
select testy.rovno(testy.overeni('neovereny', 'ad000000-0000-4000-8000-0000000000b5') ->> 'kod', 'neplatna', '5 neověřený e-mail: kód se nevydá');
select testy.rovno(public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'neovereny'), '123456') ->> 'kod', 'neplatna', '5 neověřený e-mail neprojde');
-- Vlastník kód nepřijme (už přístup má) – a hlavně o nic nepřijde.
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno(public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'ceka'), '123456') ->> 'kod', 'neplatna', '5 vlastník cizí pozvánku nepřijme');

-- Správný účet, ale BEZ ověřovacího kódu ze schránky (účet založený na pozvanou
-- adresu bez potvrzení e-mailu): samotný odkaz nestačí.
select testy.jako('ad000000-0000-4000-8000-0000000000b1');
select testy.rovno(public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'obchodnik'), null) ->> 'kod', 'overeni_chybi', '5 bez vyžádaného ověřovacího kódu nejde přijmout');
create table testy.oc as select testy.overeni('obchodnik', 'ad000000-0000-4000-8000-0000000000b1') as o;
select testy.rovno((select (o ->> 'overeni') ~ '^[0-9]{6}$' and o ->> 'email' = 'obchodnik@test.local' from testy.oc), true, '5 ověřovací kód má 6 číslic a jde na pozvaný e-mail');
reset role;
select testy.rovno((select count(*)::int from public.admin_lide where overeni_hash = (select o ->> 'overeni' from testy.oc)), 0, '5 ověřovací kód není v databázi čitelně');
set local role authenticated;
select testy.rovno(public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'obchodnik'), '') ->> 'kod', 'overeni_spatne', '5 prázdný ověřovací kód');
select testy.rovno((public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'obchodnik'), 'x' || (select o ->> 'overeni' from testy.oc)) ->> 'zbyva')::int, 3, '5 špatný ověřovací kód: pokusy ubývají');
select testy.rovno(public.admin_smi('servisy'), false, '5 po špatném kódu nic nesmí');
select testy.rovno(testy.pokusu('prijeti', 'ad000000-0000-4000-8000-0000000000b1'), 2, '5 špatný ověřovací kód je v záznamu');
select public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'obchodnik'), '000000x');
select public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'obchodnik'), '000000x');
select public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'obchodnik'), '000000x');
select testy.rovno(public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'obchodnik'), (select o ->> 'overeni' from testy.oc)) ->> 'kod', 'overeni_vycerpano', '5 po pěti špatných pokusech neprojde ani správný kód');
-- Nový ověřovací kód (mezery při opisování nevadí) a přijetí.
update testy.oc set o = testy.overeni('obchodnik', 'ad000000-0000-4000-8000-0000000000b1');
select testy.rovno((public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'obchodnik'), (select ' ' || substr(o ->> 'overeni', 1, 3) || ' ' || substr(o ->> 'overeni', 4) from testy.oc)) -> 'pravomoci'), '["servisy","kontakty","obchod"]'::jsonb, '5 obchodník přijal');
select testy.rovno(public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'obchodnik'), (select o ->> 'overeni' from testy.oc)) ->> 'kod', 'neplatna', '5 kód podruhé neplatí');
select testy.jako('ad000000-0000-4000-8000-0000000000b2');
select testy.rovno((testy.prijmi('tarify') ->> 'ok')::boolean, true, '5 tarify přijal');
select testy.jako('ad000000-0000-4000-8000-0000000000b3');
select testy.prijmi('oznameni');
select testy.jako('ad000000-0000-4000-8000-0000000000b4');
select testy.prijmi('vsechno');
select testy.jako('ad000000-0000-4000-8000-0000000000b8');
select testy.prijmi('mfa');
-- Přijmout jde i bez dvoufázového ověření – ale do adminu pak bez něj nepustí (viz 7).
select testy.jako('ad000000-0000-4000-8000-0000000000b9', 'aal1');
select testy.rovno((testy.prijmi('jenobchod') ->> 'ok')::boolean, true, '5 přijetí bez 2FA projde');
-- Nejvýš 5 ověřovacích kódů za hodinu na pozvánku.
select testy.jako('ad000000-0000-4000-8000-0000000000b7');
select testy.overeni('ceka', 'ad000000-0000-4000-8000-0000000000b7') from generate_series(1, 5);
select testy.rovno(testy.overeni('ceka', 'ad000000-0000-4000-8000-0000000000b7') ->> 'kod', 'limit', '5 šestý ověřovací kód za hodinu se nevydá');
-- Vypršelá pozvánka.
reset role;
update public.admin_lide set pozvanka_do = now() - interval '1 minute' where email = 'ceka@test.local';
set local role authenticated;
select testy.rovno(testy.overeni('ceka', 'ad000000-0000-4000-8000-0000000000b7') ->> 'kod', 'neplatna', '5 vypršelá pozvánka: kód se nevydá');
select testy.rovno(public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'ceka'), '123456') ->> 'kod', 'neplatna', '5 vypršelá pozvánka neprojde');
select testy.rovno(public.admin_smi('servisy'), false, '5 po vypršení nic nesmí');
-- Celkový strop špatných ověřovacích kódů: po dvacátém pozvánka končí, ani správný kód nepomůže.
select testy.jako('00000000-0000-0000-0000-0000000000a1');
update testy.kody set kod = (public.admin_clovek_pozvi_znovu(id) ->> 'kod') where kdo = 'ceka';
reset role;
update public.admin_lide set overeni_okno = now() - interval '2 hours' where email = 'ceka@test.local';
set local role authenticated;
select testy.jako('ad000000-0000-4000-8000-0000000000b7');
create table testy.oc2 as select testy.overeni('ceka', 'ad000000-0000-4000-8000-0000000000b7') as o;
select testy.rovno(public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'ceka'), '000000x') ->> 'kod', 'overeni_spatne', '5 strop: první špatný kód se jen počítá');
reset role;
select testy.rovno((select overeni_spatne from public.admin_lide where email = 'ceka@test.local'), 1, '5 strop: špatné kódy se sčítají za celou pozvánku');
update public.admin_lide set overeni_spatne = 19, overeni_pokusu = 0 where email = 'ceka@test.local';
set local role authenticated;
select testy.rovno(public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'ceka'), '000000x') ->> 'kod', 'zneplatnena', '5 strop: dvacátý špatný kód pozvánku zneplatní');
select testy.rovno(public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'ceka'), (select o ->> 'overeni' from testy.oc2)) ->> 'kod', 'neplatna', '5 strop: po zneplatnění neprojde ani správný kód');
select testy.rovno(testy.overeni('ceka', 'ad000000-0000-4000-8000-0000000000b7') ->> 'kod', 'neplatna', '5 strop: další ověřovací kód se nevydá');
select testy.rovno(public.admin_smi('servisy'), false, '5 strop: nic nesmí');
reset role;
select testy.rovno((select count(*)::int from public.owner_audit where entita = 'admin_pokus' and kdo = 'ad000000-0000-4000-8000-0000000000b7' and nove ->> 'duvod' = 'prilis_mnoho_pokusu'), 1, '5 strop: zneplatnění je v záznamu');
set local role authenticated;
-- Nový kód: starý neplatí, nový ano (a limit ověřovacích kódů běží dál po hodině).
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno((select o ->> 'stav' from jsonb_array_elements(public.admin_lide_seznam() -> 'lide') o where o ->> 'email' = 'ceka@test.local'), 'vyprsela', '5 vlastník vidí vypršelou pozvánku');
update testy.kody set kod = (public.admin_clovek_pozvi_znovu(id) ->> 'kod') where kdo = 'ceka';
reset role;
update public.admin_lide set overeni_okno = now() - interval '2 hours' where email = 'ceka@test.local';
set local role authenticated;
select testy.jako('ad000000-0000-4000-8000-0000000000b7');
select testy.rovno((testy.prijmi('ceka') ->> 'vlastnik')::boolean, false, '5 nový kód platí');

-- ── 6. Každá pravomoc otevře jen své ───────────────────────────────────────
-- Obchodník: servisy, kontakty, obchod.
select testy.jako('ad000000-0000-4000-8000-0000000000b1');
select testy.rovno((public.admin_ja() -> 'pravomoci'), '["servisy","kontakty","obchod"]'::jsonb, '6 obchodník: admin_ja');
select testy.rovno(public.je_root_owner(), false, '6 obchodník není root');
select testy.rovno(array[public.admin_smi('servisy'), public.admin_smi('kontakty'), public.admin_smi('obchod'), public.admin_smi('trzby'), public.admin_smi('tarify'), public.admin_smi('oznameni')],
                   array[true, true, true, false, false, false], '6 obchodník: admin_smi po pravomocích');
select testy.rovno(testy.stav($$select public.owner_aktivita_servisu(30)$$), 'ok', '6 obchodník: aktivita servisů');
select testy.rovno((public.owner_servis_profil('ad000000-0000-4000-8000-00000000a001') -> 'servis' ->> 'nazev'), 'Admin test A', '6 obchodník: profil servisu');
select testy.rovno((select jsonb_build_array(o -> 'api' -> 'tokeny' -> 0 ? 'nazev', o -> 'api' -> 'tokeny' -> 0 ? 'zalozen', o -> 'webhooky' -> 0 -> 'host', o -> 'webhooky' -> 0 -> 'chyba', jsonb_array_length(o -> 'webhooky'))
                      from (select public.owner_servis_profil('ad000000-0000-4000-8000-00000000a001') as o) x),
                   '[false, true, null, "chyba – podrobnosti vidí vlastník", 1]'::jsonb, '6 pozvaný: profil bez názvů tokenů, adres webhooků a textů chyb');
select testy.rovno(position('firma-a' in public.owner_servis_profil('ad000000-0000-4000-8000-00000000a001')::text) + position('dodavatele' in public.owner_servis_profil('ad000000-0000-4000-8000-00000000a001')::text), 0, '6 pozvaný: v profilu není hostitel ani název tokenu nikde');
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno((select jsonb_build_array(o -> 'api' -> 'tokeny' -> 0 -> 'nazev', o -> 'webhooky' -> 0 -> 'host', o -> 'webhooky' -> 0 -> 'chyba') from (select public.owner_servis_profil('ad000000-0000-4000-8000-00000000a001') as o) x),
                   '["Sklad u dodavatele X", "interni.firma-a.test", "HTTP 500 od interni.firma-a.test"]'::jsonb, '6 vlastník vidí profil celý jako dřív');
select testy.jako('ad000000-0000-4000-8000-0000000000b1');
select testy.rovno(testy.stav($$select public.crm_zajemce_duplicity('Nikdo', null, null)$$), 'ok', '6 obchodník: CRM funkce');
select testy.rovno(((public.crm_zajemce_uloz(null, '{"nazev":"Zájemce obchodníka"}', null, false, 'admin-test-zajemce-01')) ->> 'ok')::boolean, true, '6 obchodník: založí zájemce');
select testy.rovno((select count(*)::int from public.crm_zajemci_cti()), 1, '6 obchodník: čte zájemce (přes funkci)');
select testy.rovno((select count(*)::int from public.crm_zajemci) + (select count(*)::int from public.crm_kontakty) + (select count(*)::int from public.crm_prilezitosti) + (select count(*)::int from public.crm_zakaznici), 0, '6 obchodník: tabulky s částkami a kontakty přímo nečte');
select testy.rovno(testy.stav($$select count(*) from public.crm_poznamky$$) || testy.stav($$select count(*) from public.crm_ukoly$$), 'okok', '6 obchodník: poznámky a úkoly čte');
select testy.rovno(testy.stav($$select public.platby_prehled(null)$$), '42501', '6 obchodník: platby odmítnuty');
select testy.rovno(testy.stav($$select public.jobi_faktury_servisy()$$), '42501', '6 obchodník: tarify odmítnuty');
select testy.rovno(testy.stav($$select public.owner_zkusebni_prodlouzit('ad000000-0000-4000-8000-00000000a001', now() + interval '5 days', 'test')$$), '42501', '6 obchodník: zkušební dobu neprodlouží');
select testy.rovno(testy.stav($$select public.rust_oznameni_seznam()$$), '42501', '6 obchodník: oznámení odmítnuta');
select testy.rovno((select count(*)::int from public.oznameni_prijemci), 0, '6 obchodník: příjemce oznámení nečte');

-- Tarify: servisy, trzby, tarify (bez kontaktů).
select testy.jako('ad000000-0000-4000-8000-0000000000b2');
select testy.rovno(testy.stav($$select public.platby_prehled(null)$$), 'ok', '6 tarify: platby');
select testy.rovno((select (o ->> 'cenaMesicne')::numeric from jsonb_array_elements(public.jobi_faktury_servisy()) o where o ->> 'serviceId' = 'ad000000-0000-4000-8000-00000000a001'), 1490::numeric, '6 tarify: vidí cenu');
select testy.rovno((select o -> 'fakturacniEmail' from jsonb_array_elements(public.jobi_faktury_servisy()) o where o ->> 'serviceId' = 'ad000000-0000-4000-8000-00000000a001'), 'null'::jsonb, '6 tarify bez kontaktů: fakturační e-mail skrytý');
select testy.rovno((select o -> 'firma' from jsonb_array_elements(public.jobi_faktury_servisy()) o where o ->> 'serviceId' = 'ad000000-0000-4000-8000-00000000a001'),
                   '{"nazev":null,"ulice":null,"mesto":null,"psc":null,"ico":null,"dic":null,"email":null}'::jsonb, '6 tarify bez kontaktů: firma skrytá');
select testy.rovno((select o -> 'poznamka' from jsonb_array_elements(public.platby_prehled(null)) o where o ->> 'serviceId' = 'ad000000-0000-4000-8000-00000000a001'), 'null'::jsonb, '6 tarify: interní poznámku k platbě nevidí');
select testy.rovno(testy.stav($$select public.owner_zkusebni_prodlouzit('ad000000-0000-4000-8000-00000000a001', now() + interval '31 days', 'test')$$), '22023', '6 tarify: víc než 30 dní dopředu neprodlouží');
select testy.rovno(testy.stav($$select public.owner_zkusebni_prodlouzit('ad000000-0000-4000-8000-00000000a002', now() + interval '5 days', 'test')$$), '42501', '6 tarify: u servisu, kde je členem, neprodlouží');
select testy.rovno(testy.stav($$select public.owner_zkusebni_prodlouzit('ad000000-0000-4000-8000-00000000a001', now() + interval '5 days', 'test')$$), 'ok', '6 tarify: zkušební dobu prodlouží (včetně zápisu do záznamu)');
reset role;
select testy.rovno((select zkusebni_do > now() + interval '4 days' from public.services where id = 'ad000000-0000-4000-8000-00000000a001'), true, '6 tarify: zkušební doba je posunutá');
select testy.rovno((select count(*)::int from public.owner_audit where entita = 'narok' and akce = 'zkusebni_prodlouzeni'
                      and service_id = 'ad000000-0000-4000-8000-00000000a001' and kdo = 'ad000000-0000-4000-8000-0000000000b2'), 1, '6 tarify: prodloužení je v záznamu pod jeho jménem');
set local role authenticated;
select testy.rovno(testy.stav($$select public.crm_zajemce_duplicity('Nikdo', null, null)$$), '42501', '6 tarify: CRM odmítnuto');
select testy.rovno(testy.stav($$select * from public.crm_zajemci_cti()$$), '42501', '6 tarify: zájemce nečte');
select testy.rovno(testy.stav($$select public.rust_oznameni_seznam()$$), '42501', '6 tarify: oznámení odmítnuta');

-- Oznámení.
select testy.jako('ad000000-0000-4000-8000-0000000000b3');
select testy.rovno(testy.stav($$select public.rust_oznameni_seznam()$$), 'ok', '6 oznámení: seznam');
-- Uložení, zveřejnění a stažení pozvaným je v záznamu pod jeho jménem.
create table testy.ozn as select public.rust_oznameni_uloz(null, jsonb_build_object('typ', 'novinka', 'nazev', 'Od pozvaného', 'text', 'Text', 'cil', 'vsichni',
  'zobrazit_od', (current_date - 1)::text, 'zobrazit_do', (current_date + 5)::text)) as id;
select public.rust_oznameni_zverejnit((select id from testy.ozn), testy.cil((select id from testy.ozn)), 'ZVEŘEJNIT');
select public.rust_oznameni_stahnout((select id from testy.ozn), 'Test stažení');
select testy.rovno(testy.stav($$select public.rust_oznameni_stahnout((select id from testy.ozn), 'Podruhé nejde')$$), '22023', '6 oznámení: neprovedená akce');
reset role;
select testy.rovno((select string_agg(akce, ',' order by id) from public.owner_audit where entita = 'oznameni' and kdo = 'ad000000-0000-4000-8000-0000000000b3'),
                   'ulozeni,zverejneni,stazeni', '6 oznámení: uložení, zveřejnění i stažení je v záznamu pod jeho jménem; neprovedená akce ne');
select testy.rovno((select entita_id from public.owner_audit where entita = 'oznameni' and akce = 'stazeni'), (select id::text from testy.ozn), '6 oznámení: záznam říká které');
set local role authenticated;
select testy.rovno(testy.stav($$select public.platby_prehled(null)$$), '42501', '6 oznámení: platby odmítnuty');
select testy.rovno(testy.stav($$select public.crm_zajemce_duplicity('Nikdo', null, null)$$), '42501', '6 oznámení: CRM odmítnuto');
select testy.rovno(testy.stav($$select public.owner_aktivita_servisu(30)$$), 'ok', '6 oznámení: základní „servisy“ má každý');

-- Které funkce jsou „jen pro vlastníka“: všechny, které běžný cizí účet odmítnou
-- (42501) při volání se samými NULL. Seznam se bere z katalogu, takže nová funkce
-- Owneru se sem dostane sama.
select testy.jako('ad000000-0000-4000-8000-0000000000b6');
create table testy.jen_vlastnik as
  select p.proname::text as proname, p.oid::regprocedure::text as podpis, v.volani
    from pg_proc p
    cross join lateral (select format('select * from %s(%s)', p.oid::regproc,
        coalesce((select string_agg('null::' || format_type(a.t, null), ', ' order by a.i) from unnest(p.proargtypes::oid[]) with ordinality a(t, i)), '')) as volani) v
   where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype
     and has_function_privilege('authenticated', p.oid, 'execute')
     and pg_get_functiondef(p.oid) ~ '(je_root_owner|admin_smi|_crm_smi|_admin_brana|_crm_root)'
     and testy.stav(v.volani) = '42501';
select testy.rovno((select count(*) from testy.jen_vlastnik) > 60, true, '6 katalog funkcí jen pro vlastníka je neprázdný');

-- Všechny pravomoci: kontakty vidí, ale NIC dalšího z Owneru.
select testy.jako('ad000000-0000-4000-8000-0000000000b4');
select testy.rovno((select o ->> 'fakturacniEmail' from jsonb_array_elements(public.jobi_faktury_servisy()) o where o ->> 'serviceId' = 'ad000000-0000-4000-8000-00000000a001'), 'fakturace@test.local', '6 s kontakty: fakturační e-mail');
select testy.rovno((select o -> 'firma' ->> 'ico' from jsonb_array_elements(public.jobi_faktury_servisy()) o where o ->> 'serviceId' = 'ad000000-0000-4000-8000-00000000a001'), '12345678', '6 s kontakty: firma');
do $$
declare r record; v_stav text; n bigint; v_pocet int := 0;
  -- Jediné funkce Owneru, které pozvaný s pravomocemi smí spustit.
  v_povolene text[] := array['owner_aktivita_servisu', 'owner_servis_profil', 'owner_zkusebni_prodlouzit',
    'rust_oznameni_seznam', 'rust_oznameni_prijemci', 'rust_oznameni_uloz', 'rust_oznameni_zverejnit', 'rust_oznameni_stahnout',
    'platby_prehled', 'jobi_faktury_servisy',
    -- Obchod: výslovný seznam. Nová crm_* funkce sem NEPATŘÍ sama od sebe.
    'crm_zakaznik_uloz', 'crm_zajemce_uloz', 'crm_prilezitost_uloz', 'crm_zajemce_duplicity', 'crm_zajemce_archivuj',
    'crm_zajemce_propojit', 'crm_zajemce_odpojit', 'crm_poznamka_uloz', 'crm_poznamka_archivuj', 'crm_ukol_uloz',
    'crm_kontakt_uloz', 'crm_kontakt_archivuj', 'crm_zajemci_cti', 'crm_prilezitosti_cti', 'crm_zakaznici_cti', 'crm_kontakty_cti'];
begin
  -- testy.jen_vlastnik = funkce, které cizí účet odmítnou (42501) – viz níže před tímto blokem.
  for r in select * from testy.jen_vlastnik order by podpis loop
    v_stav := testy.stav(r.volani);
    if r.proname = any (v_povolene) then
      if v_stav = '42501' then raise exception 'FAIL všechny pravomoci: % má být povolena, je 42501', r.podpis; end if;
    else
      if v_stav <> '42501' then raise exception 'FAIL všechny pravomoci: % není jen pro vlastníka (%)', r.podpis, v_stav; end if;
      v_pocet := v_pocet + 1;
    end if;
  end loop;
  if v_pocet < 40 then raise exception 'FAIL všechny pravomoci: podezřele málo ověřených funkcí (%)', v_pocet; end if;
  raise notice 'ok  6 všechny pravomoci: % dalších funkcí Owneru zůstává jen vlastníkovi', v_pocet;

  -- Tabulky s politikou „jen root“: pozvaný se všemi pravomocemi nečte nic.
  v_pocet := 0;
  for r in select distinct tablename from pg_policies where schemaname = 'public' and coalesce(qual, '') ~ 'je_root_owner\(\)' and coalesce(qual, '') !~ 'admin_smi' loop
    begin
      execute format('select count(*) from public.%I', r.tablename) into n;
      if n <> 0 then raise exception 'FAIL všechny pravomoci: vidí % řádků v %', n, r.tablename; end if;
    exception when insufficient_privilege then null; end;
    v_pocet := v_pocet + 1;
  end loop;
  if v_pocet < 25 then raise exception 'FAIL všechny pravomoci: podezřele málo tabulek (%)', v_pocet; end if;
  raise notice 'ok  6 všechny pravomoci: % tabulek „jen root“ nečte', v_pocet;
end $$;
select testy.rovno((select count(*)::int from public.owner_audit), 0, '6 všechny pravomoci: audit nečte');
select testy.rovno(testy.stav($$select public.owner_audit_vrat(1, 'test', 'admin-test-vrat-01')$$), '42501', '6 všechny pravomoci: vracení změn z auditu jen vlastník');
select testy.rovno(testy.stav($$select public._crm_root()$$), '42501', '6 všechny pravomoci: _crm_root je dál jen vlastník');

-- ── 6a. Co je pozvaným otevřené, je výslovný seznam ────────────────────────
-- Kterákoli funkce, která se ptá na pravomoc (admin_smi / _crm_smi / _admin_brana_*),
-- musí být tady. Nová nebo později přepsaná funkce test shodí, dokud ji někdo
-- vědomě nezařadí – nic se neotevře „samo“.
reset role;
select testy.rovno(
  (select array_agg(p.proname::text order by p.proname::text) from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prosrc ~ '(admin_smi|_crm_smi|_admin_brana_[a-z]+)\s*\('
      and p.proname !~ '^_'),
  array['crm_kontakt_archivuj', 'crm_kontakt_uloz', 'crm_kontakty_cti', 'crm_poznamka_archivuj', 'crm_poznamka_uloz',
        'crm_prilezitost_uloz', 'crm_prilezitosti_cti', 'crm_ukol_uloz', 'crm_zajemce_archivuj', 'crm_zajemce_duplicity',
        'crm_zajemce_odpojit', 'crm_zajemce_propojit', 'crm_zajemce_uloz', 'crm_zajemci_cti', 'crm_zakaznici_cti', 'crm_zakaznik_uloz',
        'jobi_faktury_servisy', 'owner_aktivita_servisu', 'owner_servis_profil', 'owner_zkusebni_prodlouzit', 'platby_prehled',
        'rust_oznameni_prijemci', 'rust_oznameni_seznam', 'rust_oznameni_stahnout', 'rust_oznameni_uloz', 'rust_oznameni_zverejnit']::text[],
  '6a funkce otevřené pozvaným = výslovný seznam');
select testy.rovno(
  (select array_agg(tablename::text || ':' || policyname::text order by tablename::text, policyname::text) from pg_policies where schemaname = 'public' and coalesce(qual, '') || coalesce(with_check, '') ~ 'admin_smi'),
  array['crm_poznamky:crm_poznamky_root', 'crm_ukoly:crm_ukoly_root', 'oznameni_prijemci:oznameni_prijemci_root']::text[],
  '6a politiky otevřené pozvaným = výslovný seznam');
select testy.rovno(
  (select array_agg(tablename::text || ':' || cmd || ':' || (replace(qual, ' ', '') ~ '^\(*SELECT\(*(public\.)?je_root_owner\(\)') order by 1) from pg_policies
    where schemaname = 'public' and tablename in ('crm_zajemci', 'crm_prilezitosti', 'crm_zakaznici', 'crm_kontakty')),
  array['crm_kontakty:SELECT:true', 'crm_prilezitosti:SELECT:true', 'crm_zajemci:SELECT:true', 'crm_zakaznici:SELECT:true']::text[],
  '6a tabulky s částkami a kontakty: jediná politika, čtení jen vlastník');
select testy.rovno(position('je_root_owner()' in (select prosrc from pg_proc where oid = 'public._crm_root()'::regprocedure)) > 0
               and position('_crm_root()' in (select prosrc from pg_proc where oid = 'public.owner_audit_vrat(bigint, text, text)'::regprocedure)) > 0,
  true, '6a _crm_root a owner_audit_vrat zůstaly jen vlastníkovi');
set local role authenticated;

-- ── 6b. Obchod: kontakty jen s „kontakty“, částky jen s „trzby“ ────────────
select testy.jako('00000000-0000-0000-0000-0000000000a1');
create table testy.z as select (public.crm_zajemce_uloz(null, '{"nazev":"Zájemce s hodnotou","hodnota_mesicne":990,"kontakt":{"jmeno":"Jan Kontakt","email":"jan@test.local","telefon":"+420111222333"}}', null, false, 'admin-test-zajemce-02') ->> 'id')::uuid as id;
select public.crm_prilezitost_uloz(null, jsonb_build_object('nazev', 'Navýšení', 'zajemce_id', (select id from testy.z), 'mrr_navyseni', 500), null, 'admin-test-prilez-01');
select public.crm_zakaznik_uloz('ad000000-0000-4000-8000-00000000a001', '{"podminky":"Sleva 20 % na rok"}', null, null, 'admin-test-zakaznik-01');
select testy.rovno((select count(*)::int from public.crm_kontakty), 1, '6b vlastník čte kontakty přímo jako dřív');
-- Jen „obchod“ (bez kontaktů a tržeb).
select testy.jako('ad000000-0000-4000-8000-0000000000b9');
select testy.rovno((select count(*)::int from public.crm_zajemci_cti()), 2, '6b jen obchod: zájemce čte');
select testy.rovno((select count(*)::int from public.crm_zajemci_cti() where hodnota_mesicne is not null), 0, '6b jen obchod: odhad hodnoty zájemce nevidí');
select testy.rovno((select count(*)::int from public.crm_prilezitosti_cti() where mrr_navyseni is not null), 0, '6b jen obchod: navýšení příjmu nevidí');
select testy.rovno((select count(*)::int from public.crm_zakaznici_cti() where podminky is not null), 0, '6b jen obchod: sjednané podmínky nevidí');
select testy.rovno((select count(*)::int from public.crm_prilezitosti_cti()), 1, '6b jen obchod: příležitost samotnou vidí');
select testy.rovno(testy.stav($$select * from public.crm_kontakty_cti()$$), '42501', '6b jen obchod: kontaktní osoby nečte');
select testy.rovno((select count(*)::int from public.crm_kontakty), 0, '6b jen obchod: kontakty nečte ani přímo z tabulky');
select testy.rovno(testy.stav(format($$select public.crm_kontakt_uloz(null, null, %L, '{"jmeno":"X"}', 'admin-test-kontakt-01')$$, (select id from testy.z))), '42501', '6b jen obchod: kontakt nezaloží');
-- Ani oklikou přes založení zájemce: klíč „kontakt“ se bez „kontakty“ vypustí.
select testy.rovno((public.crm_zajemce_uloz(null, '{"nazev":"Zájemce od obchodu","kontakt":{"jmeno":"Podstrčený","email":"podstrceny@test.local"}}', null, false, 'admin-test-zajemce-05') ->> 'id') is not null, true, '6b jen obchod: zájemce založí');
reset role;
select testy.rovno((select count(*)::int from public.crm_kontakty), 1, '6b jen obchod: kontaktní osobu při založení zájemce nezapíše');
set local role authenticated;
-- Zápis částky bez „trzby“ se vypustí, ostatní pole se uloží; uložená částka zůstane.
select public.crm_zajemce_uloz((select id from testy.z), '{"mesto":"Brno","hodnota_mesicne":5}', null, false, 'admin-test-zajemce-03');
select public.crm_zakaznik_uloz('ad000000-0000-4000-8000-00000000a001', '{"vztah":"rozvoj","podminky":"přepsáno"}', null, null, 'admin-test-zakaznik-02');
reset role;
select testy.rovno((select mesto || ':' || hodnota_mesicne::int from public.crm_zajemci where id = (select id from testy.z)), 'Brno:990', '6b jen obchod: částku nepřepíše, zbytek uloží');
select testy.rovno((select vztah || ':' || podminky from public.crm_zakaznici where service_id = 'ad000000-0000-4000-8000-00000000a001'), 'rozvoj:Sleva 20 % na rok', '6b jen obchod: podmínky nepřepíše');
select testy.rovno((select count(*)::int from public.owner_audit where akce = 'kontakty_zobrazeni' and kdo = 'ad000000-0000-4000-8000-0000000000b9'), 0, '6b jen obchod: žádné čtení kontaktů v záznamu');
set local role authenticated;
-- Obchodník (obchod + kontakty, bez tržeb): kontakty čte a je to v záznamu.
select testy.jako('ad000000-0000-4000-8000-0000000000b1');
-- Záznam o čtení nejde předem potlačit: serverové zápisy nemají klíč, který by klient obsadil.
select public.crm_ukol_uloz(null, jsonb_build_object('nazev', 'Obsazení klíče', 'zajemce_id', (select id from testy.z)), 'admin:kontakty:crm:ad000000-0000-4000-8000-0000000000b1:' || to_char(now() at time zone 'Europe/Prague', 'YYYY-MM-DD'));
select public.crm_ukol_uloz(null, jsonb_build_object('nazev', 'Obsazení klíče 2', 'zajemce_id', (select id from testy.z)), 'pokus:sprava_lidi:ad000000-0000-4000-8000-0000000000b1:' || to_char(now(), 'YYYY-MM-DD-HH24'));
select testy.rovno((public.admin_clovek_pozvi('podstrceny2@test.local', null, array['servisy'], null) ->> 'ok')::boolean, false, '6b obchodník lidi nepozve');
select testy.rovno((select email from public.crm_kontakty_cti()), 'jan@test.local', '6b obchodník: kontaktní osoby čte');
select count(*) from public.crm_kontakty_cti();
select testy.rovno((select count(*)::int from public.crm_zajemci_cti() where hodnota_mesicne is not null), 0, '6b obchodník: částky nevidí');
-- Všechny pravomoci: částky vidí a mění, fakturační kontakty čte se záznamem.
select testy.jako('ad000000-0000-4000-8000-0000000000b4');
select testy.rovno((select hodnota_mesicne::int from public.crm_zajemci_cti() where id = (select id from testy.z)), 990, '6b s tržbami: odhad hodnoty vidí');
select public.crm_zajemce_uloz((select id from testy.z), '{"hodnota_mesicne":1200}', null, false, 'admin-test-zajemce-04');
select testy.rovno((select hodnota_mesicne::int from public.crm_zajemci_cti() where id = (select id from testy.z)), 1200, '6b s tržbami: částku změní');
reset role;
select testy.rovno((select string_agg(nove ->> 'zdroj', ',' order by nove ->> 'zdroj') from public.owner_audit where entita = 'admin_akce' and akce = 'kontakty_zobrazeni' and kdo = 'ad000000-0000-4000-8000-0000000000b1'),
                   'crm', '6b obchodník: čtení kontaktů z obchodu je v záznamu jednou za den');
select testy.rovno(testy.pokusu('sprava_lidi', 'ad000000-0000-4000-8000-0000000000b1') >= 1, true, '6b pokus je v záznamu i po pokusu obsadit klíč');
select testy.rovno((select count(*)::int from public.owner_audit where entita in ('admin_akce', 'admin_pokus', 'admin_clovek', 'oznameni') and klic is not null), 0, '6b serverové zápisy nemají klíč (nejde je předem obsadit)');
select testy.rovno((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname in ('_admin_audit', '_admin_audit_za', '_admin_pokus', '_admin_kontakty_zaznam') and prosrc ~ 'klic'), 0, '6b zápisové funkce s klíčem vůbec nepracují');
select testy.rovno((select string_agg(nove ->> 'zdroj', ',' order by nove ->> 'zdroj') from public.owner_audit where entita = 'admin_akce' and akce = 'kontakty_zobrazeni' and kdo = 'ad000000-0000-4000-8000-0000000000b4'),
                   'crm,fakturace', '6b čtení fakturačních kontaktů (jobi_faktury_servisy) i kontaktů z obchodu je v záznamu, každé jednou za den');
select testy.rovno((select count(*)::int from public.owner_audit where akce = 'kontakty_zobrazeni' and kdo = '00000000-0000-0000-0000-0000000000a1'), 0, '6b čtení vlastníka se nezapisuje');
select testy.rovno((select count(*)::int from public.owner_audit where akce = 'kontakty_zobrazeni' and kdo = 'ad000000-0000-4000-8000-0000000000b2'), 0, '6b bez „kontakty“ se čtení tarifů jako čtení kontaktů nezapisuje');
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno((select o ->> 'poznamka' from jsonb_array_elements(public.platby_prehled(null)) o where o ->> 'serviceId' = 'ad000000-0000-4000-8000-00000000a001'), 'interní poznámka', '6b vlastník interní poznámku k platbě vidí dál');

-- ── 7. Dvoufázové ověření: pro pozvané VŽDY ────────────────────────────────
-- b8 má ověřený faktor, b4 žádný – bez relace aal2 nesmí ani jeden.
select testy.jako('ad000000-0000-4000-8000-0000000000b8', 'aal2');
select testy.rovno(public.admin_smi('trzby'), true, '7 aal2: smí');
select testy.jako('ad000000-0000-4000-8000-0000000000b8', 'aal1');
select testy.rovno(public.admin_smi('trzby'), false, '7 faktor + aal1: nesmí');
select testy.rovno(public.admin_ja(), '{"vlastnik":false,"pravomoci":[],"jmeno":null,"potreba2fa":true}'::jsonb, '7 aal1: admin_ja říká „zapněte dvoufázové ověření“ a žádné pravomoci');
select testy.rovno(testy.stav($$select public.platby_prehled(null)$$), '42501', '7 faktor + aal1: platby odmítnuty');
select testy.jako('ad000000-0000-4000-8000-0000000000b4', 'aal1');
select testy.rovno(array[public.admin_smi('servisy'), public.admin_smi('obchod'), public.admin_smi('tarify')], array[false, false, false], '7 bez zapnutého 2FA (aal1) nesmí nic, i když má všechny pravomoci');
select testy.rovno((public.admin_ja() ->> 'potreba2fa')::boolean, true, '7 bez 2FA: admin_ja potreba2fa');
select testy.rovno(testy.stav($$select public.owner_aktivita_servisu(30)$$) || testy.stav($$select * from public.crm_zajemci_cti()$$) || testy.stav($$select public.rust_oznameni_seznam()$$), '425014250142501', '7 bez 2FA: funkce odmítnuty');
select testy.rovno((select count(*)::int from public.crm_poznamky) + (select count(*)::int from public.crm_ukoly), 0, '7 bez 2FA: tabulky nečte');
-- Vlastník se řídí pravidlem jako dosud (bez faktoru projde i aal1).
select testy.jako('00000000-0000-0000-0000-0000000000a1', 'aal1');
select testy.rovno(public.admin_smi('trzby'), true, '7 vlastník beze změny');

-- ── 8. Záznam ──────────────────────────────────────────────────────────────
select testy.jako('ad000000-0000-4000-8000-0000000000b1');
-- Záznam z edge funkcí zapisuje jen server (service_role), pod skutečným člověkem.
reset role;
select public.admin_audit_server('ad000000-0000-4000-8000-0000000000b1', 'kontakty_zobrazeni');
select public.admin_audit_server('ad000000-0000-4000-8000-0000000000b1', 'kontakty_zobrazeni');
select public.admin_audit_server('ad000000-0000-4000-8000-0000000000b2', 'narok_udelen', 'ad000000-0000-4000-8000-00000000a001',
  '{"modul":"sms","platnost":"2027-03-01","kvota":null,"puvodni":null}');
select testy.rovno(testy.stav($$select public.admin_audit_server('ad000000-0000-4000-8000-0000000000b1', 'pozvani')$$), '22023', '8 akce mimo povolený výčet');
select testy.rovno(testy.stav($$select public.admin_audit_server('ad000000-0000-4000-8000-0000000000b1', 'Špatná akce')$$), '22023', '8 neplatný název akce');
select testy.rovno(testy.stav($$select public.admin_audit_server('ad000000-0000-4000-8000-0000000000b1', 'narok_udelen', null, jsonb_build_object('x', repeat('a', 3000)))$$), '22023', '8 příliš velké podrobnosti');
select testy.rovno(testy.stav($$select public.admin_audit_server('ad000000-0000-4000-8000-0000000000b1', 'narok_udelen', null, '[1]')$$), '22023', '8 podrobnosti musí být objekt');
select testy.rovno(testy.stav($$select public.admin_audit_server('ad000000-0000-4000-8000-0000000000b6', 'narok_udelen')$$), '42501', '8 zápis pod člověkem mimo admin odmítnut');
select testy.rovno((select nove from public.owner_audit where entita = 'admin_akce' and akce = 'narok_udelen' and kdo = 'ad000000-0000-4000-8000-0000000000b2'),
                   '{"modul":"sms","platnost":"2027-03-01","kvota":null,"puvodni":null}'::jsonb, '8 změna nároku je v záznamu včetně platnosti a počtu');
set local role authenticated;
select testy.jako('ad000000-0000-4000-8000-0000000000b1');
select testy.rovno(testy.stav($$insert into public.owner_audit (entita, akce) values ('admin_clovek', 'pozvani')$$), '42501', '8 pozvaný do auditu přímo nezapíše');
select testy.rovno(testy.stav($$delete from public.owner_audit$$), '42501', '8 pozvaný audit nesmaže');
select testy.rovno(testy.stav($$update public.owner_audit set duvod = 'x'$$), '42501', '8 pozvaný audit nezmění');
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno((select count(*)::int from public.owner_audit where entita = 'admin_akce' and akce = 'kontakty_zobrazeni' and kdo = 'ad000000-0000-4000-8000-0000000000b1' and nove ->> 'zdroj' = 'servisy'), 1, '8 denní akce je v auditu jednou, pod jménem pozvaného');
select testy.rovno((select kdo_email from public.owner_audit where entita = 'admin_akce' and akce = 'kontakty_zobrazeni' and kdo = 'ad000000-0000-4000-8000-0000000000b1' and nove ->> 'zdroj' = 'servisy'), 'obchodnik@test.local', '8 serverový zápis nese e-mail člověka');
select testy.rovno((select count(*)::int from public.owner_audit where entita = 'admin_clovek' and akce = 'pozvani'), 8, '8 osm pozvání v auditu');
select testy.rovno((select count(*)::int from public.owner_audit where entita = 'admin_clovek' and akce = 'prijeti'), 7, '8 sedm přijetí v auditu');
select testy.rovno((select count(*) > 0 from public.owner_audit where entita = 'admin_pokus' and akce = 'sprava_lidi' and kdo = 'ad000000-0000-4000-8000-0000000000b6'), true, '8 vlastník vidí pokusy cizího účtu o správu lidí');
select testy.rovno((select count(*)::int from public.owner_audit where nove ? 'overeni' or puvodni ? 'overeni' or nove::text ~ (select o ->> 'overeni' from testy.oc) or nove::text ~ (select o ->> 'overeni' from testy.oc2)), 0, '8 ověřovací kódy v auditu nejsou');
select testy.rovno((select kdo from public.owner_audit where entita = 'admin_clovek' and akce = 'prijeti' and entita_id = (select id::text from testy.kody where kdo = 'obchodnik')), 'ad000000-0000-4000-8000-0000000000b1'::uuid, '8 přijetí je zapsané na pozvaného');
select testy.rovno((select count(*)::int from public.owner_audit where entita = 'admin_clovek' and akce = 'pozvani_znovu'), 2, '8 opakovaná pozvání v auditu');
select testy.rovno((select count(*)::int from public.owner_audit where nove::text ~ (select string_agg(kod, '|') from testy.kody)), 0, '8 kódy pozvánek v auditu nejsou');
select testy.rovno(testy.stav($$delete from public.owner_audit where entita = 'admin_clovek'$$), '42501', '8 ani vlastník audit nesmaže');
select testy.rovno(testy.stav($$update public.owner_audit set duvod = 'x' where entita = 'admin_clovek'$$), '42501', '8 ani vlastník audit nezmění');

-- ── 9. Změna a odebrání platí okamžitě ─────────────────────────────────────
select public.admin_clovek_nastav((select id from testy.kody where kdo = 'tarify'), array['servisy', 'trzby']);
select testy.rovno((select count(*)::int from public.owner_audit where entita = 'admin_clovek' and akce = 'pravomoci'), 1, '9 změna pravomocí v auditu');
select public.admin_clovek_nastav((select id from testy.kody where kdo = 'tarify'), array['servisy', 'trzby'], 'Jen jméno');
select testy.rovno((select count(*)::int from public.owner_audit where entita = 'admin_clovek' and akce = 'pravomoci'), 1, '9 změna jen jména se jako změna pravomocí nepočítá');
select testy.jako('ad000000-0000-4000-8000-0000000000b2');
select testy.rovno(public.admin_smi('tarify'), false, '9 odebraná pravomoc neplatí hned');
select testy.rovno(testy.stav($$select public.owner_zkusebni_prodlouzit('ad000000-0000-4000-8000-00000000a001', now() + interval '5 days', 'test')$$), '42501', '9 zkušební dobu už neprodlouží');
select testy.rovno(testy.stav($$select public.platby_prehled(null)$$), 'ok', '9 ponechaná pravomoc platí dál');

select testy.jako('00000000-0000-0000-0000-0000000000a1');
select public.admin_clovek_odeber((select id from testy.kody where kdo = 'obchodnik'), 'Konec spolupráce');
select public.admin_clovek_odeber((select id from testy.kody where kdo = 'obchodnik'), 'podruhé nic');
select testy.rovno((select count(*)::int from public.owner_audit where entita = 'admin_clovek' and akce = 'odebrani'), 1, '9 odebrání v auditu jednou');
select testy.rovno((select o ->> 'stav' from jsonb_array_elements(public.admin_lide_seznam() -> 'lide') o where o ->> 'email' = 'obchodnik@test.local'), 'odebran', '9 vlastník vidí odebraného');
select testy.rovno(testy.stav($$select public.admin_clovek_nastav((select id from testy.kody where kdo = 'obchodnik'), array['servisy'])$$), '22023', '9 odebranému nejde vrátit pravomoci úpravou');
select testy.jako('ad000000-0000-4000-8000-0000000000b1');
select testy.rovno(public.admin_ja(), null::jsonb, '9 odebraný: admin_ja null');
select testy.rovno(public.admin_smi('servisy') or public.admin_smi('obchod') or public.admin_smi('kontakty'), false, '9 odebraný nesmí nic');
select testy.rovno(testy.stav($$select public.owner_aktivita_servisu(30)$$), '42501', '9 odebraný: aktivita odmítnuta');
select testy.rovno(testy.stav($$select public.crm_zajemce_duplicity('Nikdo', null, null)$$), '42501', '9 odebraný: CRM odmítnuto');
select testy.rovno(testy.stav($$select * from public.crm_zajemci_cti()$$) || testy.stav($$select * from public.crm_kontakty_cti()$$), '4250142501', '9 odebraný: zájemce ani kontakty nečte');
select testy.rovno(public.admin_lide_seznam() ->> 'kod', '42501', '9 odebraný: správa lidí odmítnuta');
-- Zrušená čekající pozvánka: kód přestane platit.
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select public.admin_clovek_odeber((select id from testy.kody where kdo = 'neovereny'));
reset role;
update auth.users set email_confirmed_at = now() where id = 'ad000000-0000-4000-8000-0000000000b5';
set local role authenticated;
select testy.jako('ad000000-0000-4000-8000-0000000000b5');
select testy.rovno(testy.overeni('neovereny', 'ad000000-0000-4000-8000-0000000000b5') ->> 'kod', 'neplatna', '9 zrušená pozvánka: ověřovací kód se nevydá');
select testy.rovno(public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'neovereny'), '123456') ->> 'kod', 'neplatna', '9 zrušená pozvánka neplatí');
-- Odebraného jde pozvat znovu (nový řádek, stará historie zůstává).
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno(testy.stav($$select public.admin_clovek_pozvi('obchodnik@test.local', null, array['servisy'])$$), 'ok', '9 odebraného jde pozvat znovu');
select testy.rovno((select count(*)::int from jsonb_array_elements(public.admin_lide_seznam() -> 'lide') o where o ->> 'email' = 'obchodnik@test.local'), 2, '9 historie odebraného zůstává');

-- ── 10. Vlastník na konci beze změny ───────────────────────────────────────
select testy.rovno(public.je_root_owner() and public.admin_smi('tarify') and (public.admin_ja() ->> 'vlastnik')::boolean, true, '10 vlastník je dál vlastník');
reset role;
select testy.rovno((select count(*)::int from public.admin_lide where user_id = '00000000-0000-0000-0000-0000000000a1' or email = 'root@test.local'), 0, '10 vlastník nemá řádek v admin_lide');

rollback;
\o
select 'admin_lide.sql: OK' as vysledek;
