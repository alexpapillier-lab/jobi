-- Testy filtru „Dlouho ve stavu (N)“ na serveru (zapomenuté zakázky):
-- zakazky_seznam / zakazky_pocty s parametrem p_dlouho
-- (migrace 20261231160000_zakazky_dlouho_ve_stavu.sql, v prohlížeči dniVeStavu()).
--
-- Běží proti LOKÁLNÍ databázi se stuby Supabase a všemi migracemi, NIKDY
-- proti produkci (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1).
-- Každý scénář je vlastní transakce s ROLLBACK. status_changed_at plní
-- trigger (při založení = created_at), proto mají zakázky created_at v minulosti.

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
  ('00000000-0000-0000-0000-0000000000e1', 'dlouho-vlastnik@example.com'),
  ('00000000-0000-0000-0000-0000000000e2', 'dlouho-cizi@example.com')
on conflict do nothing;

set client_min_messages = notice;

/*
  Servis se stavy received, done, ready a koncovým vydano. Hlídá:
  done 3 dny, received 5 dní, vydano 2 dny (ready ne).
    e1 done      7 dní   → po limitu
    e2 done      1 den   → ne
    e3 ready    10 dní   → ne (stav se nehlídá)
    e4 received  5 dní   → po limitu (přesně na hranici)
    e5 vydano   30 dní   → po limitu, ale koncový (jen ve Vše / Dokončené)
    e6 stary    20 dní   → ne: neznámý stav se v seznamu ukazuje jako
                           received, limit se ale bere podle skutečného stavu
                           (stejně jako štítek v prohlížeči)
*/
create or replace function testy.dlouho_servis() returns void language plpgsql as $$
begin
  insert into public.services (id, name) values ('e1000000-0000-0000-0000-000000000001', 'Servis dlouho');
  insert into public.service_memberships (service_id, user_id, role) values
    ('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', 'owner');
  insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
    ('e1000000-0000-0000-0000-000000000001', 'access', null, null, 'rucne');
  insert into public.service_statuses (service_id, key, label, is_final, order_index) values
    ('e1000000-0000-0000-0000-000000000001', 'received', 'Přijato', false, 0),
    ('e1000000-0000-0000-0000-000000000001', 'done', 'Dokončeno', false, 1),
    ('e1000000-0000-0000-0000-000000000001', 'ready', 'Připraveno k vyzvednutí', false, 2),
    ('e1000000-0000-0000-0000-000000000001', 'vydano', 'Vydáno', true, 3)
  on conflict do nothing;
  insert into public.tickets (id, service_id, code, title, status, created_at) values
    ('e1000000-0000-0000-0000-0000000000a1', 'e1000000-0000-0000-0000-000000000001', 'DL1', 'Telefon', 'done', now() - interval '7 days'),
    ('e1000000-0000-0000-0000-0000000000a2', 'e1000000-0000-0000-0000-000000000001', 'DL2', 'Telefon', 'done', now() - interval '1 day'),
    ('e1000000-0000-0000-0000-0000000000a3', 'e1000000-0000-0000-0000-000000000001', 'DL3', 'Telefon', 'ready', now() - interval '10 days'),
    ('e1000000-0000-0000-0000-0000000000a4', 'e1000000-0000-0000-0000-000000000001', 'DL4', 'Telefon', 'received', now() - interval '5 days'),
    ('e1000000-0000-0000-0000-0000000000a5', 'e1000000-0000-0000-0000-000000000001', 'DL5', 'Telefon', 'vydano', now() - interval '30 days');
  -- Stav, který servis mezitím smazal: kontrola klíče stavu by ho nepustila,
  -- proto bez triggerů (čas změny stavu se zapíše ručně).
  perform set_config('session_replication_role', 'replica', true);
  insert into public.tickets (id, service_id, code, title, status, created_at, status_changed_at) values
    ('e1000000-0000-0000-0000-0000000000a6', 'e1000000-0000-0000-0000-000000000001', 'DL6', 'Telefon', 'stary', now() - interval '20 days', now() - interval '20 days');
  perform set_config('session_replication_role', 'origin', true);
end $$;

create or replace function testy.dlouho_jako(p_uzivatel uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_uzivatel::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
end $$;

/* Kódy zakázek stránky seznamu (seřazené), s p_dlouho nebo bez něj (null = stará aplikace). */
create or replace function testy.dlouho_seznam(p_skupina text, p_stav text, p_dlouho jsonb, p_hledani text default null)
returns text language plpgsql as $$
declare v text;
begin
  if p_dlouho is null then
    -- volání se 16 parametry jako stará verze aplikace (bez p_dlouho)
    select string_agg(t.code, ',' order by t.code) into v
      from public.zakazky_seznam('e1000000-0000-0000-0000-000000000001', null, p_skupina, p_stav, p_hledani,
             array['received', 'done', 'ready', 'vydano'], 'received', array['vydano'], array['ready'], null, false, now(), true, 'all', 0, 50) s
      join public.tickets t on t.id = s.id;
  else
    select string_agg(t.code, ',' order by t.code) into v
      from public.zakazky_seznam('e1000000-0000-0000-0000-000000000001', null, p_skupina, p_stav, p_hledani,
             array['received', 'done', 'ready', 'vydano'], 'received', array['vydano'], array['ready'], null, false, now(), true, 'all', 0, 50,
             p_dlouho => p_dlouho) s
      join public.tickets t on t.id = s.id;
  end if;
  return coalesce(v, '');
end $$;

create or replace function testy.dlouho_pocty(p_skupina text, p_stav text, p_dlouho jsonb) returns jsonb language sql as $$
  select public.zakazky_pocty('e1000000-0000-0000-0000-000000000001', null, p_skupina, p_stav, null,
           array['received', 'done', 'ready', 'vydano'], 'received', array['vydano'], array['ready'], null, false, now(), true,
           p_dlouho => p_dlouho)
$$;

grant execute on all functions in schema testy to authenticated, anon;

-- ════════════════════════════════════════════════════════════════════════
-- 1. Pomocná funkce: jen platné číslo dní, hranice „aspoň N celých dní“
-- ════════════════════════════════════════════════════════════════════════
select testy.rovno(public.zakazka_dlouho_ve_stavu('done', now() - interval '3 days', '{"done": 3}'), true, '1 přesně 3 dny = po limitu');
select testy.rovno(public.zakazka_dlouho_ve_stavu('done', now() - interval '3 days' + interval '1 minute', '{"done": 3}'), false, '1 o minutu méně = ne');
select testy.rovno(public.zakazka_dlouho_ve_stavu('done', now() - interval '9 days', '{"ready": 3}'), false, '1 nehlídaný stav = ne');
select testy.rovno(public.zakazka_dlouho_ve_stavu('done', now() - interval '9 days', '{"done": "3"}'), false, '1 text místo čísla = ne');
select testy.rovno(public.zakazka_dlouho_ve_stavu('done', now() - interval '9 days', '{"done": 0}'), false, '1 nula dní = ne');
select testy.rovno(public.zakazka_dlouho_ve_stavu('done', null, '{"done": 3}'), false, '1 bez času = ne');
select testy.rovno(public.zakazka_dlouho_ve_stavu(null, now() - interval '9 days', '{"done": 3}'), false, '1 bez stavu = ne');
select testy.rovno(public.zakazka_dlouho_ve_stavu('done', now() - interval '400 days', '{"done": 9999}'), true, '1 strop 365 dní');

-- ════════════════════════════════════════════════════════════════════════
-- 2. Seznam: filtr podle limitu stavu, v záložce i se stavem
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.dlouho_servis();
set local role authenticated;
select testy.dlouho_jako('00000000-0000-0000-0000-0000000000e1');
select testy.rovno(testy.dlouho_seznam('all', null, null), 'DL1,DL2,DL3,DL4,DL5,DL6', '2 bez p_dlouho (stará aplikace) beze změny');
select testy.rovno(testy.dlouho_seznam('all', null, '{"done": 3, "received": 5, "vydano": 2}'), 'DL1,DL4,DL5', '2 Vše: jen po limitu');
select testy.rovno(testy.dlouho_seznam('active', null, '{"done": 3, "received": 5, "vydano": 2}'), 'DL1,DL4', '2 Aktivní: bez koncových');
select testy.rovno(testy.dlouho_seznam('active', 'done', '{"done": 3, "received": 5, "vydano": 2}'), 'DL1', '2 Aktivní + stav Dokončeno');
select testy.rovno(testy.dlouho_seznam('final', null, '{"done": 3, "received": 5, "vydano": 2}'), 'DL5', '2 Dokončené');
select testy.rovno(testy.dlouho_seznam('active', null, '{"done": 3, "received": 5, "vydano": 2}', 'DL4'), 'DL4', '2 s hledáním');
select testy.rovno(testy.dlouho_seznam('active', null, '{}'), '', '2 prázdné nastavení = nic');
select testy.rovno(
  (select max(celkem) from public.zakazky_seznam('e1000000-0000-0000-0000-000000000001', null, 'all', null, null,
     array['received', 'done', 'ready', 'vydano'], 'received', array['vydano'], array['ready'], null, false, now(), true, 'all', 0, 1,
     p_dlouho => '{"done": 3, "received": 5, "vydano": 2}')),
  3::bigint, '2 celkem při stránkování');
reset role;
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 3. Počty: klíč 'dlouho' ve zvolené záložce a stavu, bez p_dlouho chybí
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.dlouho_servis();
set local role authenticated;
select testy.dlouho_jako('00000000-0000-0000-0000-0000000000e1');
select testy.rovno((testy.dlouho_pocty('active', null, '{"done": 3, "received": 5, "vydano": 2}') ->> 'dlouho')::int, 2, '3 Aktivní: 2');
select testy.rovno((testy.dlouho_pocty('all', null, '{"done": 3, "received": 5, "vydano": 2}') ->> 'dlouho')::int, 3, '3 Vše: 3');
select testy.rovno((testy.dlouho_pocty('active', 'received', '{"done": 3, "received": 5, "vydano": 2}') ->> 'dlouho')::int, 1, '3 Aktivní + Přijato: 1');
select testy.rovno(testy.dlouho_pocty('active', null, null) ? 'dlouho', false, '3 bez p_dlouho klíč chybí');
select testy.rovno((testy.dlouho_pocty('active', null, '{"done": 3}') ->> 'active')::int,
  (testy.dlouho_pocty('active', null, null) ->> 'active')::int, '3 ostatní počty se nemění');
reset role;
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 4. Cizí servis: RLS – nic nevidí ani nespočítá
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.dlouho_servis();
set local role authenticated;
select testy.dlouho_jako('00000000-0000-0000-0000-0000000000e2');
select testy.rovno(testy.dlouho_seznam('all', null, '{"done": 3, "received": 5, "vydano": 2}'), '', '4 cizí uživatel nevidí nic');
select testy.rovno((testy.dlouho_pocty('all', null, '{"done": 3, "received": 5, "vydano": 2}') ->> 'dlouho')::int, 0, '4 cizí uživatel počet 0');
reset role;
rollback;
