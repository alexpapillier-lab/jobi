-- Testy limit_zapocitej (migrace 20261231120000_limity_uzivatelu.sql):
-- frekvenční limity edge funkcí document-pdf a service-create.
--
-- Běží proti LOKÁLNÍ databázi se stuby Supabase a všemi migracemi, NIKDY
-- proti produkci (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1).
-- Každý scénář je vlastní transakce s ROLLBACK. now() je v transakci stálé,
-- uplynulý čas se proto simuluje posunem sloupce zacatek.

\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create schema if not exists testy;
grant usage on schema testy to authenticated, anon;

create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text)
returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then
    raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je;
  end if;
  raise notice 'ok  %', p_popis;
end $$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000001a1', 'limit-a@example.com'),
  ('00000000-0000-0000-0000-0000000001a2', 'limit-b@example.com')
on conflict do nothing;

set client_min_messages = notice;

-- ════════════════════════════════════════════════════════════════════════
-- 1. 30 za minutu projde, 31. ne a nezapočítá se
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.rovno(
  (select bool_and(public.limit_zapocitej('00000000-0000-0000-0000-0000000001a1', 'document-pdf', 60, 30)) from generate_series(1, 30)),
  true, '1 prvních 30 PDF za minutu projde');
select testy.rovno(public.limit_zapocitej('00000000-0000-0000-0000-0000000001a1', 'document-pdf', 60, 30), false, '1 31. PDF neprojde');
select testy.rovno(public.limit_zapocitej('00000000-0000-0000-0000-0000000001a1', 'document-pdf', 60, 30), false, '1 ani 32.');
select testy.rovno((select pocet from public.limity_uzivatelu where user_id = '00000000-0000-0000-0000-0000000001a1' and akce = 'document-pdf' and okno_s = 60),
  30, '1 odmítnuté pokusy se nepočítají');
-- Jiný uživatel, jiná akce i jiné okno mají vlastní počítadlo.
select testy.rovno(public.limit_zapocitej('00000000-0000-0000-0000-0000000001a2', 'document-pdf', 60, 30), true, '1 jiný uživatel má vlastní limit');
select testy.rovno(public.limit_zapocitej('00000000-0000-0000-0000-0000000001a1', 'service-create', 60, 30), true, '1 jiná akce má vlastní limit');
select testy.rovno(public.limit_zapocitej('00000000-0000-0000-0000-0000000001a1', 'document-pdf', 86400, 400), true, '1 denní okno se počítá zvlášť');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 2. Po uplynutí okna se počítá znovu od jedné
-- ════════════════════════════════════════════════════════════════════════
begin;
select public.limit_zapocitej('00000000-0000-0000-0000-0000000001a1', 'service-create', 600, 1);
select testy.rovno(public.limit_zapocitej('00000000-0000-0000-0000-0000000001a1', 'service-create', 600, 1), false, '2 druhý servis do 10 minut neprojde');
update public.limity_uzivatelu set zacatek = now() - interval '9 minutes 59 seconds'
 where user_id = '00000000-0000-0000-0000-0000000001a1' and akce = 'service-create';
select testy.rovno(public.limit_zapocitej('00000000-0000-0000-0000-0000000001a1', 'service-create', 600, 1), false, '2 ani po 9:59');
update public.limity_uzivatelu set zacatek = now() - interval '10 minutes'
 where user_id = '00000000-0000-0000-0000-0000000001a1' and akce = 'service-create';
select testy.rovno(public.limit_zapocitej('00000000-0000-0000-0000-0000000001a1', 'service-create', 600, 1), true, '2 po 10 minutách projde');
select testy.rovno((select pocet || ':' || (zacatek = now())::text from public.limity_uzivatelu
                     where user_id = '00000000-0000-0000-0000-0000000001a1' and akce = 'service-create'),
  '1:true'::text, '2 nové okno začíná teď s počtem 1');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 3. Úklid starých řádků (funkce ho dělá náhodně; tady se vynutí opakováním)
-- ════════════════════════════════════════════════════════════════════════
begin;
insert into public.limity_uzivatelu (user_id, akce, okno_s, zacatek, pocet) values
  ('00000000-0000-0000-0000-0000000001a2', 'document-pdf', 60, now() - interval '3 days', 5),
  ('00000000-0000-0000-0000-0000000001a2', 'document-pdf', 86400, now() - interval '30 hours', 5);
select public.limit_zapocitej('00000000-0000-0000-0000-0000000001a1', 'uklid-test', 60, 1000000) from generate_series(1, 1000);
select testy.rovno((select count(*)::int from public.limity_uzivatelu where user_id = '00000000-0000-0000-0000-0000000001a2' and okno_s = 60),
  0, '3 řádek s oknem skončeným před víc než dnem se smaže');
select testy.rovno((select count(*)::int from public.limity_uzivatelu where user_id = '00000000-0000-0000-0000-0000000001a2' and okno_s = 86400),
  1, '3 denní okno skončené před 6 hodinami zůstane');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 4. Klient na limity nedosáhne
-- ════════════════════════════════════════════════════════════════════════
select testy.rovno(has_function_privilege('authenticated', 'public.limit_zapocitej(uuid, text, integer, integer)', 'execute'),
  false, '4 authenticated nesmí volat limit_zapocitej');
select testy.rovno(has_function_privilege('anon', 'public.limit_zapocitej(uuid, text, integer, integer)', 'execute'),
  false, '4 anon nesmí volat limit_zapocitej');
select testy.rovno(has_function_privilege('service_role', 'public.limit_zapocitej(uuid, text, integer, integer)', 'execute'),
  true, '4 service_role smí');
select testy.rovno(has_table_privilege('authenticated', 'public.limity_uzivatelu', 'select'),
  false, '4 authenticated tabulku nečte');

-- Neplatné parametry spadnou, ne že by se tiše pustily.
do $$
begin
  perform public.limit_zapocitej('00000000-0000-0000-0000-0000000001a1', 'x', 0, 1);
  raise exception 'FAIL 4 okno 0 mělo spadnout';
exception when invalid_parameter_value then
  raise notice 'ok  4 neplatné okno spadne';
end $$;
