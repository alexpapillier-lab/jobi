-- Testy migrace 20270112130000_statistiky_podrobnosti_clenove.sql
-- (statistiky_podrobnosti, statistiky_clenove, interní _statistiky_zakazky).
--
-- Běží proti LOKÁLNÍ databázi se stuby Supabase a všemi migracemi, NIKDY
-- proti produkci (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1).
--
-- Hlídá: čísla vidí jen člen s can_view_statistics (správce a majitel vždy),
-- cizí servis ani anonym nic; omezený technik jen své pobočky; interní
-- funkce nejde volat přímo; součty sedí s statistiky_prehled (Tržby) a
-- s statistiky_technici (Tým); storno a ukázky bez peněz; minulé období.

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
  ('00000000-0000-0000-0000-00000000d701', 'stp-vlastnik@example.com'),
  ('00000000-0000-0000-0000-00000000d702', 'stp-technik@example.com'),
  ('00000000-0000-0000-0000-00000000d703', 'stp-bezprava@example.com'),
  ('00000000-0000-0000-0000-00000000d704', 'stp-pobocka@example.com'),
  ('00000000-0000-0000-0000-00000000d705', 'stp-cizi@example.com')
on conflict do nothing;

set client_min_messages = notice;

-- Servis A (pobočky 1 a 2): vlastník V, technik T, člen M bez práva na
-- statistiky, člen P omezený na pobočku 1. Servis B: vlastník C.
--  z1 pob. 1, T, vydaná před 1 dnem, ležela 4 dny: Displej 1210 Kč, práce 400 + díl (nákup 250, ceník 900)
--  z2 pob. 2, V, vydaná, 2 dny: Baterie 500 Kč, náklad 100
--  z3 bez pobočky, bez technika, vydaná, 8 dní: Displej 300 Kč
--  z4 pob. 1, T, STORNO (5 dní): 999 Kč – do peněz nesmí
--  z5 pob. 1, T, UKÁZKA vydaná: 5000 Kč – nikde
--  z6 pob. 1, T, vydaná před 40 dny: 100 Kč – minulé období
--  zb servis B, C, vydaná: 7777 Kč – nikde v A
create or replace function testy.stp_data() returns void language plpgsql as $$
declare
  a constant uuid := 'd7000000-0000-0000-0000-00000000000a';
  b constant uuid := 'd7000000-0000-0000-0000-00000000000b';
  b1 constant uuid := 'd7000000-0000-0000-0000-0000000000b1';
  b2 constant uuid := 'd7000000-0000-0000-0000-0000000000b2';
  v constant uuid := '00000000-0000-0000-0000-00000000d701';
  t constant uuid := '00000000-0000-0000-0000-00000000d702';
  p1 constant uuid := 'd7000000-0000-0000-0000-0000000000f1';
begin
  set local session_replication_role = replica;
  insert into public.services (id, name) values (a, 'Servis A'), (b, 'Servis B');
  insert into public.branches (id, service_id, name) values (b1, a, 'Pobočka 1'), (b2, a, 'Pobočka 2');
  insert into public.service_memberships (service_id, user_id, role, capabilities, home_branch_id) values
    (a, v, 'owner', '{}'::jsonb, null),
    (a, t, 'member', '{}'::jsonb, null),
    (a, '00000000-0000-0000-0000-00000000d703', 'member', '{"can_view_statistics": false}'::jsonb, null),
    (a, '00000000-0000-0000-0000-00000000d704', 'member', '{"branch_only": true}'::jsonb, b1),
    (b, '00000000-0000-0000-0000-00000000d705', 'owner', '{}'::jsonb, null);
  insert into public.profiles (id, nickname) values (v, 'Vlastník'), (t, 'Technik')
    on conflict (id) do update set nickname = excluded.nickname;
  insert into public.service_statuses (service_id, key, label, is_final, order_index) values
    (a, 'received', 'Přijato', false, 0), (a, 'completed', 'Vydáno', true, 1), (a, 'cancelled', 'Storno', true, 2),
    (b, 'received', 'Přijato', false, 0), (b, 'completed', 'Vydáno', true, 1)
  on conflict do nothing;
  insert into public.inventory_products (id, service_id, name, price, purchase_price) values (p1, a, 'Displej X', 900, 250);

  insert into public.tickets (id, service_id, branch_id, code, title, status, assigned_to, created_at, completed_at, updated_at, performed_repairs) values
    ('d7000000-0000-0000-0000-0000000000a1', a, b1, 'STP1', 'Telefon 1', 'completed', t, now() - interval '5 days', now() - interval '1 day', now() - interval '1 day',
     jsonb_build_array(jsonb_build_object('name', 'Displej', 'price', 1210, 'costs', 400, 'productIds', jsonb_build_array(p1::text)))),
    ('d7000000-0000-0000-0000-0000000000a2', a, b2, 'STP2', 'Telefon 2', 'completed', v, now() - interval '3 days', now() - interval '1 day', now() - interval '1 day',
     '[{"name":"Baterie","price":500,"costs":100}]'),
    ('d7000000-0000-0000-0000-0000000000a3', a, null, 'STP3', 'Telefon 1', 'completed', null, now() - interval '10 days', now() - interval '2 days', now() - interval '2 days',
     '[{"name":"Displej","price":300}]'),
    ('d7000000-0000-0000-0000-0000000000a4', a, b1, 'STP4', 'Telefon 4', 'cancelled', t, now() - interval '6 days', now() - interval '1 day', now() - interval '1 day',
     '[{"name":"Displej","price":999,"costs":1}]'),
    ('d7000000-0000-0000-0000-0000000000a6', a, b1, 'STP6', 'Telefon 6', 'completed', t, now() - interval '45 days', now() - interval '40 days', now() - interval '40 days',
     '[{"name":"Baterie","price":100}]'),
    ('d7000000-0000-0000-0000-0000000000bb', b, null, 'STPB', 'Telefon B', 'completed', null, now() - interval '3 days', now() - interval '1 day', now() - interval '1 day',
     '[{"name":"Displej","price":7777}]');
  insert into public.tickets (id, service_id, branch_id, code, title, status, assigned_to, customer_name, ukazka, created_at, completed_at, performed_repairs) values
    ('d7000000-0000-0000-0000-0000000000a5', a, b1, 'STP5', 'Ukázka', 'completed', t, 'Ukázka – Jana', true, now() - interval '3 days', now() - interval '1 day',
     '[{"name":"Displej","price":5000}]');

  -- Tým (statistiky_technici): T zakázku 1 přijal i dokončil.
  insert into public.ticket_history (ticket_id, service_id, created_at, changed_by, action, details) values
    ('d7000000-0000-0000-0000-0000000000a1', a, now() - interval '5 days', t, 'created', '{}'::jsonb),
    ('d7000000-0000-0000-0000-0000000000a1', a, now() - interval '1 day', t, 'updated', '{"changes":{"status":{"old":"received","new":"completed"}}}'::jsonb);

  insert into public.warranty_claims (service_id, source_ticket_id, code, created_at, branch_id) values
    (a, 'd7000000-0000-0000-0000-0000000000a1', 'R1', now() - interval '1 hour', b1),
    (b, 'd7000000-0000-0000-0000-0000000000bb', 'RB', now() - interval '1 hour', null);
  set local session_replication_role = origin;
end $$;

create or replace function testy.stp_jako(p_uzivatel uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_uzivatel::text, ''), true);
  perform set_config('request.jwt.claim.role', case when p_uzivatel is null then 'anon' else 'authenticated' end, true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uzivatel, 'role', case when p_uzivatel is null then 'anon' else 'authenticated' end)::text, true);
end $$;

-- Řádek člena podle klíče (userId nebo 'bez').
create or replace function testy.stp_clen(p_data jsonb, p_klic text) returns jsonb language sql as $$
  select e from jsonb_array_elements(p_data) e where e ->> 'klic' = p_klic limit 1
$$;
grant execute on all functions in schema testy to authenticated, anon;

begin;
select testy.stp_data();
set local role authenticated;

-- 1. Vlastník: díly, doba, heatmapa
select testy.stp_jako('00000000-0000-0000-0000-00000000d701');
create temp table stp_pod as
  select public.statistiky_podrobnosti(array['d7000000-0000-0000-0000-00000000000a'::uuid], now() - interval '30 days', now()) as d;
select testy.rovno(1, ((select d from stp_pod) -> 'dilySouhrn' ->> 'kusu')::int, '1 jeden díl na vydaných zakázkách (storno a ukázka ne)');
select testy.rovno(250::numeric, ((select d from stp_pod) -> 'dilySouhrn' ->> 'naklad')::numeric, '1 nákupní náklad dílu');
select testy.rovno(900::numeric, ((select d from stp_pod) -> 'dilySouhrn' ->> 'prodej')::numeric, '1 ceníková cena dílu');
select testy.rovno('Displej X', (select d from stp_pod) -> 'dily' -> 0 ->> 'name', '1 název dílu');
select testy.rovno(4, ((select d from stp_pod) -> 'doba' ->> 'pocet')::int, '1 doba: 4 uzavřené zakázky (i storno, bez ukázky)');
select testy.rovno(4.5, round(((select d from stp_pod) -> 'doba' ->> 'median')::numeric, 1), '1 medián doby 4,5 dne (2, 4, 5, 8)');
select testy.rovno(
  round((public.statistiky_prehled(array['d7000000-0000-0000-0000-00000000000a'::uuid], now() - interval '30 days', now()) -> 'kpi' ->> 'averageTicketDurationDays')::numeric, 2),
  round(((select d from stp_pod) -> 'doba' ->> 'prumer')::numeric, 2),
  '1 průměr doby = Průměrná doba ze statistiky_prehled');
select testy.rovno(5.0, round((select (e ->> 'median')::numeric from jsonb_array_elements((select d from stp_pod) -> 'dobaOpravy') e where e ->> 'name' = 'Displej'), 1),
  '1 medián opravy Displej = 5 dní (4, 5 storno, 8)');
select testy.rovno(4, (select sum((e ->> 'pocet')::int)::int from jsonb_array_elements((select d from stp_pod) -> 'hodiny') e where e ->> 'udalost' = 'prijem'),
  '1 heatmapa: 4 příjmy v období (bez ukázky)');
select testy.rovno(3, (select sum((e ->> 'pocet')::int)::int from jsonb_array_elements((select d from stp_pod) -> 'hodiny') e where e ->> 'udalost' = 'vydej'),
  '1 heatmapa: 3 výdeje (storno se nevydává)');
select testy.rovno(false, (select d from stp_pod)::text ~ '[^0-9.](5000|7777)[^0-9]', '1 podrobnosti bez ukázky a bez cizího servisu');

-- 2. Členové: součty = Tržby, Tým, minulé období, reklamace
create temp table stp_cl as
  select public.statistiky_clenove(array['d7000000-0000-0000-0000-00000000000a'::uuid],
    now() - interval '30 days', now(), null, now() - interval '60 days', now() - interval '30 days') as d;
select testy.rovno(
  (public.statistiky_prehled(array['d7000000-0000-0000-0000-00000000000a'::uuid], now() - interval '30 days', now()) -> 'kpi' ->> 'totalRevenue')::numeric,
  (select sum((e ->> 'trzba')::numeric) from jsonb_array_elements((select d from stp_cl)) e),
  '2 součet tržeb členů = Tržby ze statistiky_prehled');
select testy.rovno(
  (public.statistiky_prehled(array['d7000000-0000-0000-0000-00000000000a'::uuid], now() - interval '30 days', now()) -> 'kpi' ->> 'profit')::numeric,
  (select sum((e ->> 'zisk')::numeric) from jsonb_array_elements((select d from stp_cl)) e),
  '2 součet zisku členů = Zisk ze statistiky_prehled');
select testy.rovno(1210::numeric, (testy.stp_clen((select d from stp_cl), '00000000-0000-0000-0000-00000000d702') ->> 'trzba')::numeric, '2 technik: tržba 1210 (storno ne)');
select testy.rovno(560::numeric, (testy.stp_clen((select d from stp_cl), '00000000-0000-0000-0000-00000000d702') ->> 'zisk')::numeric, '2 technik: zisk 1210 − 400 − 250');
select testy.rovno(1, (testy.stp_clen((select d from stp_cl), '00000000-0000-0000-0000-00000000d702') ->> 'opraveno')::int, '2 technik: 1 opravená');
select testy.rovno(1, (testy.stp_clen((select d from stp_cl), '00000000-0000-0000-0000-00000000d702') ->> 'reklamace')::int, '2 technik: 1 reklamace');
select testy.rovno(100::numeric, (testy.stp_clen((select d from stp_cl), '00000000-0000-0000-0000-00000000d702') -> 'predchozi' ->> 'trzba')::numeric, '2 technik: minulé období 100');
select testy.rovno(300::numeric, (testy.stp_clen((select d from stp_cl), 'bez') ->> 'trzba')::numeric, '2 bez technika: 300');
select testy.rovno('Technik', testy.stp_clen((select d from stp_cl), '00000000-0000-0000-0000-00000000d702') ->> 'name', '2 jméno z přezdívky');
-- Tým: Přijal a Dokončil jsou přesně čísla ze statistiky_technici.
select testy.rovno(
  (select jsonb_agg(jsonb_build_array(e ->> 'userId', e ->> 'prijato', e ->> 'dokonceno', e ->> 'odpracovanoHodin') order by e ->> 'name')
     from jsonb_array_elements(public.statistiky_technici(array['d7000000-0000-0000-0000-00000000000a'::uuid], now() - interval '30 days', now())) e),
  (select jsonb_agg(jsonb_build_array(e ->> 'userId', e ->> 'prijato', e ->> 'dokonceno', e ->> 'odpracovanoHodin') order by e ->> 'name')
     from jsonb_array_elements((select d from stp_cl)) e
    where (e ->> 'prijato')::int > 0 or (e ->> 'dokonceno')::int > 0 or (e ->> 'odpracovanoHodin')::numeric > 0),
  '2 Přijal / Dokončil / Odpracováno = Tým (statistiky_technici)');
select testy.rovno(false, (select d from stp_cl)::text ~ '[^0-9.](5000|7777|999)[^0-9]', '2 členové bez ukázky, storna a cizího servisu');

-- 3. Člen omezený na pobočku 1: jen pobočka 1 a zakázky bez pobočky
select testy.stp_jako('00000000-0000-0000-0000-00000000d704');
select testy.rovno(1510::numeric,
  (select sum((e ->> 'trzba')::numeric) from jsonb_array_elements(public.statistiky_clenove(array['d7000000-0000-0000-0000-00000000000a'::uuid], now() - interval '30 days', now())) e),
  '3 pobočka 1: 1210 + 300 (bez pobočky), ne pobočka 2');
-- O pobočku 2 si neřekne: dostane jen zakázky bez pobočky – stejně jako statistiky_prehled.
select testy.rovno(
  (public.statistiky_prehled(array['d7000000-0000-0000-0000-00000000000a'::uuid], now() - interval '30 days', now(), 'd7000000-0000-0000-0000-0000000000b2') -> 'kpi' ->> 'totalRevenue')::numeric,
  coalesce((select sum((e ->> 'trzba')::numeric) from jsonb_array_elements(public.statistiky_clenove(array['d7000000-0000-0000-0000-00000000000a'::uuid], now() - interval '30 days', now(), 'd7000000-0000-0000-0000-0000000000b2')) e), 0),
  '3 o cizí pobočku si neřekne (jen zakázky bez pobočky, shodně s přehledem)');
select testy.rovno(300::numeric,
  coalesce((select sum((e ->> 'trzba')::numeric) from jsonb_array_elements(public.statistiky_clenove(array['d7000000-0000-0000-0000-00000000000a'::uuid], now() - interval '30 days', now(), 'd7000000-0000-0000-0000-0000000000b2')) e), 0),
  '3 cizí pobočka = jen 300 bez pobočky, ne 500 z pobočky 2');
select testy.rovno(3, ((public.statistiky_podrobnosti(array['d7000000-0000-0000-0000-00000000000a'::uuid], now() - interval '30 days', now()) -> 'doba') ->> 'pocet')::int,
  '3 doba jen z pobočky 1 a bez pobočky (z1, z3, storno z4)');

-- 4. Bez práva na statistiky a cizí servis: nic
select testy.stp_jako('00000000-0000-0000-0000-00000000d703');
do $$
begin
  perform public.statistiky_clenove(array['d7000000-0000-0000-0000-00000000000a'::uuid]);
  raise exception 'FAIL 4 člen bez can_view_statistics vidí členy';
exception when insufficient_privilege then raise notice 'ok  4 bez práva: statistiky_clenove 42501';
end $$;
do $$
begin
  perform public.statistiky_podrobnosti(array['d7000000-0000-0000-0000-00000000000a'::uuid]);
  raise exception 'FAIL 4 člen bez can_view_statistics vidí podrobnosti';
exception when insufficient_privilege then raise notice 'ok  4 bez práva: statistiky_podrobnosti 42501';
end $$;
select testy.stp_jako('00000000-0000-0000-0000-00000000d705');
do $$
begin
  perform public.statistiky_clenove(array['d7000000-0000-0000-0000-00000000000a'::uuid]);
  raise exception 'FAIL 4 cizí servis vidí členy servisu A';
exception when insufficient_privilege then raise notice 'ok  4 cizí: statistiky_clenove 42501';
end $$;
do $$
begin
  perform public.statistiky_podrobnosti(array['d7000000-0000-0000-0000-00000000000a'::uuid, 'd7000000-0000-0000-0000-00000000000b'::uuid]);
  raise exception 'FAIL 4 cizí servis přimíchá servis A';
exception when insufficient_privilege then raise notice 'ok  4 cizí: nejde přimíchat servis A';
end $$;
select testy.rovno(7777::numeric,
  (select sum((e ->> 'trzba')::numeric) from jsonb_array_elements(public.statistiky_clenove(array['d7000000-0000-0000-0000-00000000000b'::uuid], now() - interval '30 days', now())) e),
  '4 vlastník B vidí jen svůj servis');
select testy.rovno(false,
  public.statistiky_clenove(array['d7000000-0000-0000-0000-00000000000b'::uuid])::text ~ '([^0-9.]1210[^0-9]|Technik)',
  '4 ve výsledku B nic ze servisu A');

-- 5. Interní funkce přímo nejdou; anonym nic
do $$
begin
  perform * from public._statistiky_zakazky(array['d7000000-0000-0000-0000-00000000000a'::uuid], null, null);
  raise exception 'FAIL 5 _statistiky_zakazky jde volat přímo';
exception when insufficient_privilege then raise notice 'ok  5 _statistiky_zakazky přihlášený nezavolá';
end $$;
do $$
begin
  perform public._statistiky_pobocky(array['d7000000-0000-0000-0000-00000000000a'::uuid], null);
  raise exception 'FAIL 5 _statistiky_pobocky jde volat přímo';
exception when insufficient_privilege then raise notice 'ok  5 _statistiky_pobocky přihlášený nezavolá';
end $$;
reset role;
set local role anon;
select testy.stp_jako(null);
do $$
begin
  perform public.statistiky_clenove(array['d7000000-0000-0000-0000-00000000000a'::uuid]);
  raise exception 'FAIL 5 anonym zavolal statistiky_clenove';
exception when insufficient_privilege then raise notice 'ok  5 anonym statistiky_clenove nezavolá';
end $$;
do $$
begin
  perform public.statistiky_podrobnosti(array['d7000000-0000-0000-0000-00000000000a'::uuid]);
  raise exception 'FAIL 5 anonym zavolal statistiky_podrobnosti';
exception when insufficient_privilege then raise notice 'ok  5 anonym statistiky_podrobnosti nezavolá';
end $$;
reset role;
rollback;
