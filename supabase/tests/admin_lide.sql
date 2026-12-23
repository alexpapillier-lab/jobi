-- Jobi admin: pozvaní lidé a pravomoci (migrace 20270210100000_admin_lide_pravomoci).
--
-- Ověřuje, že pravomoci hlídá DATABÁZE:
--   * spravovat lidi smí jen vlastník (root owner); pozvaný si sám nic nepřidá,
--   * pozvánku přijme jen účet s ověřeným stejným e-mailem, jednou a včas,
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
create or replace function testy.jako(p uuid, p_aal text default 'aal1') returns void language plpgsql security definer as $$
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
grant usage on schema testy to authenticated, anon; grant execute on all functions in schema testy to authenticated, anon;
create table testy.kody (kdo text primary key, kod text, id uuid);
grant all on testy.kody to authenticated;
grant create on schema testy to authenticated;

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
  ('ad000000-0000-4000-8000-0000000000b8', 'mfa@test.local', now())
on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1')
  on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name, zkusebni_do) values ('ad000000-0000-4000-8000-00000000a001', 'Admin test A', now() + interval '2 days');
insert into public.service_memberships (service_id, user_id, role) values
  ('ad000000-0000-4000-8000-00000000a001', 'ad000000-0000-4000-8000-0000000000b6', 'owner');
insert into public.service_settings (service_id, config) values
  ('ad000000-0000-4000-8000-00000000a001', '{"companyData":{"name":"Firma A s.r.o.","email":"firma@test.local","ico":"12345678"}}')
  on conflict (service_id) do update set config = excluded.config;
insert into public.platby_nastaveni (service_id, aktivni, cena_mesicne, fakturacni_email) values
  ('ad000000-0000-4000-8000-00000000a001', true, 1490, 'fakturace@test.local')
  on conflict (service_id) do update set fakturacni_email = excluded.fakturacni_email, cena_mesicne = excluded.cena_mesicne;
insert into auth.mfa_factors (user_id, friendly_name, status) values ('ad000000-0000-4000-8000-0000000000b8', 'test', 'verified');

set local role authenticated;

-- ── 2. Vlastník beze změny ─────────────────────────────────────────────────
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno(public.je_root_owner(), true, '2 root je dál root');
select testy.rovno((public.admin_ja() ->> 'vlastnik')::boolean, true, '2 admin_ja: vlastník');
select testy.rovno(public.admin_smi('trzby') and public.admin_smi('obchod') and public.admin_smi('cokoli'), true, '2 vlastník smí vše');
select testy.rovno(public.admin_lide_seznam(), '[]'::jsonb, '2 seznam lidí je prázdný');

-- ── 3. Správa lidí jen pro vlastníka ───────────────────────────────────────
select testy.jako('ad000000-0000-4000-8000-0000000000b6');
select testy.rovno(public.admin_ja(), null::jsonb, '3 cizí účet: admin_ja null');
select testy.rovno(public.admin_smi('servisy'), false, '3 cizí účet nesmí nic');
select testy.rovno(testy.stav($$select public.admin_lide_seznam()$$), '42501', '3 cizí: seznam lidí odmítnut');
select testy.rovno(testy.stav($$select public.admin_clovek_pozvi('cizi@test.local', null, array['servisy'])$$), '42501', '3 cizí: pozvat sám sebe nejde');
select testy.rovno(testy.stav($$select public.admin_clovek_nastav(gen_random_uuid(), array['servisy'])$$), '42501', '3 cizí: nastavit nejde');
select testy.rovno(testy.stav($$select public.admin_clovek_odeber(gen_random_uuid())$$), '42501', '3 cizí: odebrat nejde');
select testy.rovno(testy.stav($$select public.admin_clovek_pozvi_znovu(gen_random_uuid())$$), '42501', '3 cizí: pozvat znovu nejde');
select testy.rovno(testy.stav($$select public.admin_clovek_email_stav(gen_random_uuid(), true)$$), '42501', '3 cizí: stav e-mailu nejde');
select testy.rovno(testy.stav($$select public.admin_audit_akce('narok_zmena')$$), '42501', '3 cizí: zápis akce do auditu odmítnut');
select testy.rovno(testy.stav($$select count(*) from public.admin_lide$$), '42501', '3 cizí: tabulka admin_lide nečitelná');
select testy.rovno(testy.stav($$insert into public.admin_lide (email, stav, user_id, pravomoci) values ('cizi@test.local', 'aktivni', auth.uid(), array['servisy'])$$), '42501', '3 cizí: přímý zápis do admin_lide odmítnut');
select testy.anon();
set local role anon;
select testy.rovno(testy.stav($$select public.admin_smi('servisy')$$), '42501', '3 anon: admin_smi nespustí');
select testy.rovno(testy.stav($$select public.admin_pozvanka_prijmi(repeat('a', 64))$$), '42501', '3 anon: přijetí nespustí');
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
select testy.rovno(testy.stav($$select public.admin_pozvanka_prijmi(repeat('0', 64))$$), '22023', '5 neznámý kód');
select testy.rovno(testy.stav($$select public.admin_pozvanka_prijmi('kratky')$$), '22023', '5 krátký kód');
-- Cizí účet s platným kódem obchodníka (přeposlaný e-mail).
select testy.jako('ad000000-0000-4000-8000-0000000000b6');
select testy.rovno(testy.stav(format($$select public.admin_pozvanka_prijmi(%L)$$, (select kod from testy.kody where kdo = 'obchodnik'))), '22023', '5 cizí účet s cizím kódem neprojde');
select testy.rovno(public.admin_smi('servisy'), false, '5 cizí účet dál nic nesmí');
-- Neověřený e-mail.
select testy.jako('ad000000-0000-4000-8000-0000000000b5');
select testy.rovno(testy.stav(format($$select public.admin_pozvanka_prijmi(%L)$$, (select kod from testy.kody where kdo = 'neovereny'))), '22023', '5 neověřený e-mail neprojde');
-- Vlastník kód nepřijme (už přístup má) – a hlavně o nic nepřijde.
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno(testy.stav(format($$select public.admin_pozvanka_prijmi(%L)$$, (select kod from testy.kody where kdo = 'ceka'))), '22023', '5 vlastník cizí pozvánku nepřijme');
-- Správně.
select testy.jako('ad000000-0000-4000-8000-0000000000b1');
select testy.rovno((public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'obchodnik')) -> 'pravomoci'), '["servisy","kontakty","obchod"]'::jsonb, '5 obchodník přijal');
select testy.rovno(testy.stav(format($$select public.admin_pozvanka_prijmi(%L)$$, (select kod from testy.kody where kdo = 'obchodnik'))), '22023', '5 kód podruhé neplatí');
select testy.jako('ad000000-0000-4000-8000-0000000000b2');
select public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'tarify'));
select testy.jako('ad000000-0000-4000-8000-0000000000b3');
select public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'oznameni'));
select testy.jako('ad000000-0000-4000-8000-0000000000b4');
select public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'vsechno'));
select testy.jako('ad000000-0000-4000-8000-0000000000b8', 'aal2');
select public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'mfa'));
-- Vypršelá pozvánka.
reset role;
update public.admin_lide set pozvanka_do = now() - interval '1 minute' where email = 'ceka@test.local';
set local role authenticated;
select testy.jako('ad000000-0000-4000-8000-0000000000b7');
select testy.rovno(testy.stav(format($$select public.admin_pozvanka_prijmi(%L)$$, (select kod from testy.kody where kdo = 'ceka'))), '22023', '5 vypršelá pozvánka neprojde');
select testy.rovno(public.admin_smi('servisy'), false, '5 po vypršení nic nesmí');
-- Nový kód: starý neplatí, nový ano.
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno((select o ->> 'stav' from jsonb_array_elements(public.admin_lide_seznam()) o where o ->> 'email' = 'ceka@test.local'), 'vyprsela', '5 vlastník vidí vypršelou pozvánku');
update testy.kody set kod = (public.admin_clovek_pozvi_znovu(id) ->> 'kod') where kdo = 'ceka';
select testy.jako('ad000000-0000-4000-8000-0000000000b7');
select testy.rovno((public.admin_pozvanka_prijmi((select kod from testy.kody where kdo = 'ceka')) ->> 'vlastnik')::boolean, false, '5 nový kód platí');

-- ── 6. Každá pravomoc otevře jen své ───────────────────────────────────────
-- Obchodník: servisy, kontakty, obchod.
select testy.jako('ad000000-0000-4000-8000-0000000000b1');
select testy.rovno((public.admin_ja() -> 'pravomoci'), '["servisy","kontakty","obchod"]'::jsonb, '6 obchodník: admin_ja');
select testy.rovno(public.je_root_owner(), false, '6 obchodník není root');
select testy.rovno(array[public.admin_smi('servisy'), public.admin_smi('kontakty'), public.admin_smi('obchod'), public.admin_smi('trzby'), public.admin_smi('tarify'), public.admin_smi('oznameni')],
                   array[true, true, true, false, false, false], '6 obchodník: admin_smi po pravomocích');
select testy.rovno(testy.stav($$select public.owner_aktivita_servisu(30)$$), 'ok', '6 obchodník: aktivita servisů');
select testy.rovno((public.owner_servis_profil('ad000000-0000-4000-8000-00000000a001') -> 'servis' ->> 'nazev'), 'Admin test A', '6 obchodník: profil servisu');
select testy.rovno(testy.stav($$select public.crm_zajemce_duplicity('Nikdo', null, null)$$), 'ok', '6 obchodník: CRM funkce');
select testy.rovno(((public.crm_zajemce_uloz(null, '{"nazev":"Zájemce obchodníka"}', null, false, 'admin-test-zajemce-01')) ->> 'ok')::boolean, true, '6 obchodník: založí zájemce');
select testy.rovno((select count(*)::int from public.crm_zajemci), 1, '6 obchodník: čte zájemce');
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
select testy.rovno(testy.stav($$select public.owner_zkusebni_prodlouzit('ad000000-0000-4000-8000-00000000a001', now() + interval '5 days', 'test')$$), 'ok', '6 tarify: zkušební dobu prodlouží (včetně zápisu do záznamu)');
reset role;
select testy.rovno((select zkusebni_do > now() + interval '4 days' from public.services where id = 'ad000000-0000-4000-8000-00000000a001'), true, '6 tarify: zkušební doba je posunutá');
select testy.rovno((select count(*)::int from public.owner_audit where entita = 'narok' and akce = 'zkusebni_prodlouzeni'
                      and service_id = 'ad000000-0000-4000-8000-00000000a001' and kdo = 'ad000000-0000-4000-8000-0000000000b2'), 1, '6 tarify: prodloužení je v záznamu pod jeho jménem');
set local role authenticated;
select testy.rovno(testy.stav($$select public.crm_zajemce_duplicity('Nikdo', null, null)$$), '42501', '6 tarify: CRM odmítnuto');
select testy.rovno((select count(*)::int from public.crm_zajemci), 0, '6 tarify: zájemce nečte');
select testy.rovno(testy.stav($$select public.rust_oznameni_seznam()$$), '42501', '6 tarify: oznámení odmítnuta');

-- Oznámení.
select testy.jako('ad000000-0000-4000-8000-0000000000b3');
select testy.rovno(testy.stav($$select public.rust_oznameni_seznam()$$), 'ok', '6 oznámení: seznam');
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
     and pg_get_functiondef(p.oid) ~ '(je_root_owner|admin_smi|_admin_jen_vlastnik|_crm_root)'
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
    'platby_prehled', 'jobi_faktury_servisy', 'admin_audit_akce'];
begin
  -- testy.jen_vlastnik = funkce, které cizí účet odmítnou (42501) – viz níže před tímto blokem.
  for r in select * from testy.jen_vlastnik order by podpis loop
    v_stav := testy.stav(r.volani);
    if r.proname = any (v_povolene) or r.proname ~ '^crm_' then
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

-- ── 7. Dvoufázové ověření platí i pro pozvané ──────────────────────────────
select testy.jako('ad000000-0000-4000-8000-0000000000b8', 'aal2');
select testy.rovno(public.admin_smi('trzby'), true, '7 faktor + aal2: smí');
select testy.jako('ad000000-0000-4000-8000-0000000000b8', 'aal1');
select testy.rovno(public.admin_smi('trzby'), false, '7 faktor + aal1: nesmí');
select testy.rovno(public.admin_ja(), null::jsonb, '7 faktor + aal1: admin_ja null');
select testy.rovno(testy.stav($$select public.platby_prehled(null)$$), '42501', '7 faktor + aal1: platby odmítnuty');

-- ── 8. Záznam ──────────────────────────────────────────────────────────────
select testy.jako('ad000000-0000-4000-8000-0000000000b1');
select public.admin_audit_akce('kontakty_zobrazeni', null, null, true);
select public.admin_audit_akce('kontakty_zobrazeni', null, null, true);
select testy.rovno(testy.stav($$select public.admin_audit_akce('Špatná akce')$$), '22023', '8 neplatný název akce');
select testy.rovno(testy.stav($$insert into public.owner_audit (entita, akce) values ('admin_clovek', 'pozvani')$$), '42501', '8 pozvaný do auditu přímo nezapíše');
select testy.rovno(testy.stav($$delete from public.owner_audit$$), '42501', '8 pozvaný audit nesmaže');
select testy.rovno(testy.stav($$update public.owner_audit set duvod = 'x'$$), '42501', '8 pozvaný audit nezmění');
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno((select count(*)::int from public.owner_audit where entita = 'admin_akce' and akce = 'kontakty_zobrazeni' and kdo = 'ad000000-0000-4000-8000-0000000000b1'), 1, '8 denní akce je v auditu jednou, pod jménem pozvaného');
select testy.rovno((select count(*)::int from public.owner_audit where entita = 'admin_clovek' and akce = 'pozvani'), 7, '8 sedm pozvání v auditu');
select testy.rovno((select count(*)::int from public.owner_audit where entita = 'admin_clovek' and akce = 'prijeti'), 6, '8 šest přijetí v auditu');
select testy.rovno((select kdo from public.owner_audit where entita = 'admin_clovek' and akce = 'prijeti' and entita_id = (select id::text from testy.kody where kdo = 'obchodnik')), 'ad000000-0000-4000-8000-0000000000b1'::uuid, '8 přijetí je zapsané na pozvaného');
select testy.rovno((select count(*)::int from public.owner_audit where entita = 'admin_clovek' and akce = 'pozvani_znovu'), 1, '8 opakované pozvání v auditu');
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
select testy.rovno((select o ->> 'stav' from jsonb_array_elements(public.admin_lide_seznam()) o where o ->> 'email' = 'obchodnik@test.local'), 'odebran', '9 vlastník vidí odebraného');
select testy.rovno(testy.stav($$select public.admin_clovek_nastav((select id from testy.kody where kdo = 'obchodnik'), array['servisy'])$$), '22023', '9 odebranému nejde vrátit pravomoci úpravou');
select testy.jako('ad000000-0000-4000-8000-0000000000b1');
select testy.rovno(public.admin_ja(), null::jsonb, '9 odebraný: admin_ja null');
select testy.rovno(public.admin_smi('servisy') or public.admin_smi('obchod') or public.admin_smi('kontakty'), false, '9 odebraný nesmí nic');
select testy.rovno(testy.stav($$select public.owner_aktivita_servisu(30)$$), '42501', '9 odebraný: aktivita odmítnuta');
select testy.rovno(testy.stav($$select public.crm_zajemce_duplicity('Nikdo', null, null)$$), '42501', '9 odebraný: CRM odmítnuto');
select testy.rovno((select count(*)::int from public.crm_zajemci), 0, '9 odebraný: zájemce nečte');
select testy.rovno(testy.stav($$select public.admin_audit_akce('narok_zmena')$$), '42501', '9 odebraný: do auditu nezapíše');
-- Zrušená čekající pozvánka: kód přestane platit.
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select public.admin_clovek_odeber((select id from testy.kody where kdo = 'neovereny'));
reset role;
update auth.users set email_confirmed_at = now() where id = 'ad000000-0000-4000-8000-0000000000b5';
set local role authenticated;
select testy.jako('ad000000-0000-4000-8000-0000000000b5');
select testy.rovno(testy.stav(format($$select public.admin_pozvanka_prijmi(%L)$$, (select kod from testy.kody where kdo = 'neovereny'))), '22023', '9 zrušená pozvánka neplatí');
-- Odebraného jde pozvat znovu (nový řádek, stará historie zůstává).
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno(testy.stav($$select public.admin_clovek_pozvi('obchodnik@test.local', null, array['servisy'])$$), 'ok', '9 odebraného jde pozvat znovu');
select testy.rovno((select count(*)::int from jsonb_array_elements(public.admin_lide_seznam()) o where o ->> 'email' = 'obchodnik@test.local'), 2, '9 historie odebraného zůstává');

-- ── 10. Vlastník na konci beze změny ───────────────────────────────────────
select testy.rovno(public.je_root_owner() and public.admin_smi('tarify') and (public.admin_ja() ->> 'vlastnik')::boolean, true, '10 vlastník je dál vlastník');
reset role;
select testy.rovno((select count(*)::int from public.admin_lide where user_id = '00000000-0000-0000-0000-0000000000a1' or email = 'root@test.local'), 0, '10 vlastník nemá řádek v admin_lide');

rollback;
\o
select 'admin_lide.sql: OK' as vysledek;
