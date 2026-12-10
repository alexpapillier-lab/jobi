-- Testy migrace 20270107100000_chat_prehled.sql (chat_prehled, chat_neprectene).
--
-- Běží proti LOKÁLNÍ databázi se stuby Supabase a všemi migracemi, NIKDY
-- proti produkci (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1).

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
  ('00000000-0000-0000-0000-00000000c801', 'chatpr-vlastnik@example.com'),
  ('00000000-0000-0000-0000-00000000c802', 'chatpr-clen@example.com'),
  ('00000000-0000-0000-0000-00000000c803', 'chatpr-technik@example.com'),
  ('00000000-0000-0000-0000-00000000c804', 'chatpr-novacek@example.com'),
  ('00000000-0000-0000-0000-00000000c805', 'chatpr-cizi@example.com')
on conflict do nothing;

set client_min_messages = notice;

-- Servis A (2 pobočky): vlastník V (v týmu rok), člen M (rok), technik T
-- omezený na pobočku 1 (rok), nováček N (od dneška). Servis B: C.
create or replace function testy.chatpr_data() returns void language plpgsql as $$
declare
  a constant uuid := 'c8000000-0000-0000-0000-00000000000a';
  v constant uuid := '00000000-0000-0000-0000-00000000c801';
  m constant uuid := '00000000-0000-0000-0000-00000000c802';
  t constant uuid := '00000000-0000-0000-0000-00000000c803';
  b1 constant uuid := 'c8000000-0000-0000-0000-0000000000b1';
  b2 constant uuid := 'c8000000-0000-0000-0000-0000000000b2';
begin
  set local session_replication_role = replica;
  insert into public.services (id, name) values (a, 'Servis A'), ('c8000000-0000-0000-0000-00000000000b', 'Servis B');
  insert into public.branches (id, service_id, name) values (b1, a, 'Pobočka 1'), (b2, a, 'Pobočka 2');
  insert into public.service_memberships (service_id, user_id, role, created_at) values
    (a, v, 'owner', now() - interval '1 year'),
    (a, m, 'member', now() - interval '1 year'),
    (a, t, 'member', now() - interval '1 year'),
    (a, '00000000-0000-0000-0000-00000000c804', 'member', now() - interval '1 minute'),
    ('c8000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000c805', 'owner', now() - interval '1 year');
  update public.service_memberships set capabilities = '{"branch_only": true}'::jsonb, home_branch_id = b1
   where service_id = a and user_id = t;

  insert into public.chat_messages (service_id, branch_id, recipient_id, sender_id, text, mentions, created_at, deleted_at) values
    -- kanál servisu: 3 staré (před nováčkem), 1 dnešní se zmínkou T, 1 smazaná
    (a, null, null, v, 'stará 1', '[]', now() - interval '10 days', null),
    (a, null, null, m, 'stará 2', '[]', now() - interval '9 days', null),
    (a, null, null, m, 'velmi stará', '[]', now() - interval '200 days', null),
    (a, null, null, v, '@Technik mrkni', jsonb_build_array(jsonb_build_object('typ', 'clen', 'id', t::text, 'popis', 'Technik')), now() - interval '10 seconds', null),
    (a, null, null, m, '', '[]', now() - interval '5 seconds', now()),
    -- pobočka 2 (T ji nevidí)
    (a, b2, null, m, 'jen pobočka 2', '[]', now() - interval '1 hour', null),
    -- pobočka 1
    (a, b1, null, v, 'pobočka 1', '[]', now() - interval '2 hours', null),
    -- soukromá V → M
    (a, null, m, v, 'jen pro M', '[]', now() - interval '3 hours', null);
  set local session_replication_role = origin;
end $$;

create or replace function testy.chatpr_jako(p_uzivatel uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_uzivatel::text, ''), true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uzivatel, 'role', 'authenticated')::text, true);
end $$;
grant execute on all functions in schema testy to authenticated, anon;

begin;
select testy.chatpr_data();
set local role authenticated;

-- 1. Technik T: bez značek přečtení
select testy.chatpr_jako('00000000-0000-0000-0000-00000000c803');
select testy.rovno(
  '{"servis": 3, "pobocka:c8000000-0000-0000-0000-0000000000b1": 1}'::jsonb,
  public.chat_neprectene('c8000000-0000-0000-0000-00000000000a'),
  '1 technik: servis 3 (bez smazané a bez starší než 90 dní), pobočka 1; ne pobočka 2 ani cizí soukromá');
select testy.rovno(1, (public.chat_prehled('c8000000-0000-0000-0000-00000000000a') -> 'servis' ->> 'zminky')::int, '1 technik: jedna zmínka v kanálu servisu');
select testy.rovno(true, (public.chat_prehled('c8000000-0000-0000-0000-00000000000a') -> 'servis' -> 'posledni' ->> 'smazana')::boolean, '1 poslední zpráva kanálu servisu je smazaná');
select testy.rovno('', public.chat_prehled('c8000000-0000-0000-0000-00000000000a') -> 'servis' -> 'posledni' ->> 'text', '1 smazaná zpráva v přehledu nemá text');
select testy.rovno(false, public.chat_prehled('c8000000-0000-0000-0000-00000000000a') ? 'pobocka:c8000000-0000-0000-0000-0000000000b2', '1 technik pobočku 2 v přehledu nemá');
select testy.rovno(true, public.chat_prehled('c8000000-0000-0000-0000-00000000000a') ? 'dm:00000000-0000-0000-0000-00000000c802', '1 soukromý kanál s kolegou je v přehledu');
select testy.rovno('null', (public.chat_prehled('c8000000-0000-0000-0000-00000000000a') -> 'dm:00000000-0000-0000-0000-00000000c802' -> 'posledni')::text, '1 cizí soukromou zprávu V→M technik v přehledu nevidí');

-- 2. Značka přečtení vynuluje kanál
select public.chat_precteno('c8000000-0000-0000-0000-00000000000a', 'servis');
select testy.rovno(
  '{"pobocka:c8000000-0000-0000-0000-0000000000b1": 1}'::jsonb,
  public.chat_neprectene('c8000000-0000-0000-0000-00000000000a'),
  '2 po přečtení kanálu servisu zbývá pobočka 1');
select testy.rovno(0, (public.chat_prehled('c8000000-0000-0000-0000-00000000000a') -> 'servis' ->> 'zminky')::int, '2 přečtená zmínka se nepočítá');

-- 3. Člen M: soukromá zpráva od V a obě pobočky
select testy.chatpr_jako('00000000-0000-0000-0000-00000000c802');
select testy.rovno(
  '{"servis": 2, "pobocka:c8000000-0000-0000-0000-0000000000b1": 1, "dm:00000000-0000-0000-0000-00000000c801": 1}'::jsonb,
  public.chat_neprectene('c8000000-0000-0000-0000-00000000000a'),
  '3 člen M: vlastní zprávy se nepočítají, soukromá od V ano');
select testy.rovno('jen pro M', public.chat_prehled('c8000000-0000-0000-0000-00000000000a') -> 'dm:00000000-0000-0000-0000-00000000c801' -> 'posledni' ->> 'text', '3 přehled ukazuje poslední soukromou zprávu');

-- 4. Nováček: stará historie není nepřečtená, dnešní zpráva ano
select testy.chatpr_jako('00000000-0000-0000-0000-00000000c804');
select testy.rovno('{"servis": 1}'::jsonb, public.chat_neprectene('c8000000-0000-0000-0000-00000000000a'), '4 nováček: jen zpráva po vstupu do týmu');
select testy.rovno('pobočka 1', public.chat_prehled('c8000000-0000-0000-0000-00000000000a') -> 'pobocka:c8000000-0000-0000-0000-0000000000b1' -> 'posledni' ->> 'text', '4 nováček v přehledu vidí poslední zprávu pobočky (historie se dá číst)');

-- 5. Cizí servis a anonym nic
select testy.chatpr_jako('00000000-0000-0000-0000-00000000c805');
select testy.rovno('{}'::jsonb, public.chat_prehled('c8000000-0000-0000-0000-00000000000a'), '5 cizí: přehled prázdný');
select testy.rovno('{}'::jsonb, public.chat_neprectene('c8000000-0000-0000-0000-00000000000a'), '5 cizí: nepřečtené prázdné');
do $$
begin
  perform public._chat_prehled_radky('c8000000-0000-0000-0000-00000000000a');
  raise exception 'FAIL 5 interní funkce jde volat přímo';
exception when insufficient_privilege then
  raise notice 'ok  5 interní funkci přihlášený přímo nezavolá';
end $$;
reset role;
set local role anon;
select testy.chatpr_jako(null);
do $$
begin
  perform public.chat_prehled('c8000000-0000-0000-0000-00000000000a');
  raise exception 'FAIL 5 anonym zavolal chat_prehled';
exception when insufficient_privilege then
  raise notice 'ok  5 anonym chat_prehled nezavolá';
end $$;
reset role;

-- 6. Servis s jedinou pobočkou: kanál pobočky v přehledu není (jako chat_kanaly)
set local session_replication_role = replica;
delete from public.chat_messages where branch_id = 'c8000000-0000-0000-0000-0000000000b2';
delete from public.branches where id = 'c8000000-0000-0000-0000-0000000000b2';
set local session_replication_role = origin;
set local role authenticated;
select testy.chatpr_jako('00000000-0000-0000-0000-00000000c801');
select testy.rovno(false, public.chat_prehled('c8000000-0000-0000-0000-00000000000a') ? 'pobocka:c8000000-0000-0000-0000-0000000000b1', '6 jediná pobočka: bez kanálu pobočky');
reset role;
rollback;
