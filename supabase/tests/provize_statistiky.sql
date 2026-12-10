-- Testy statistik provizí (migrace 20270113100000_provize_statistiky.sql).
-- Jen LOKÁLNÍ databáze, vše v transakci s ROLLBACK:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/provize_statistiky.sql
--
-- Hlídá: data vidí jen majitel aplikace; vlastník, člen ani anon ne; funkce
-- je security definer s pevným search_path; vrací jen servisy se zapnutými
-- provizemi a s řádky; nevrací technika ani jeho přezdívku; částky jsou ty
-- uložené (nic nepřepočítává).
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null
begin;
create schema if not exists testy;
create or replace function testy.ma_selhat(p_sql text, p_vzor text, p_popis text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then
    if sqlerrm not ilike '%' || p_vzor || '%' then raise exception 'FAIL %: čekal jsem „%“, přišla „%“', p_popis, p_vzor, sqlerrm; end if;
    raise notice 'ok  %', p_popis; return; end;
  raise exception 'FAIL %: mělo selhat, prošlo.', p_popis;
end $$;
create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text) returns void language plpgsql as $$
begin if p_ma is distinct from p_je then raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je; end if; raise notice 'ok  %', p_popis; end $$;
create or replace function testy.jako(p uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true); end $$;
grant usage on schema testy to authenticated, anon; grant execute on all functions in schema testy to authenticated, anon;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'root@test.local'),
  ('5a7a0000-0000-4000-8000-0000000000b1', 'vlastnik@test.local'),
  ('5a7a0000-0000-4000-8000-0000000000b2', 'technik@test.local')
on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1')
on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.profiles (id, nickname) values ('5a7a0000-0000-4000-8000-0000000000b2', 'Přezdívka-Technika-XYZ')
on conflict (id) do update set nickname = excluded.nickname;

insert into public.services (id, name) values
  ('5a7a0000-0000-4000-8000-0000000000c1', 'Statistiky A'),
  ('5a7a0000-0000-4000-8000-0000000000c2', 'Statistiky B (vypnuto)'),
  ('5a7a0000-0000-4000-8000-0000000000c3', 'Statistiky C (bez řádků)');
insert into public.service_memberships (service_id, user_id, role, capabilities) values
  ('5a7a0000-0000-4000-8000-0000000000c1', '5a7a0000-0000-4000-8000-0000000000b1', 'owner', '{}'::jsonb),
  ('5a7a0000-0000-4000-8000-0000000000c1', '5a7a0000-0000-4000-8000-0000000000b2', 'member', '{}'::jsonb);
insert into public.provize_nastaveni (service_id, zapnuto, sazba, vylouceny_opravy) values
  ('5a7a0000-0000-4000-8000-0000000000c1', true, 0.075, array['bater']),
  ('5a7a0000-0000-4000-8000-0000000000c2', false, 0.05, null),
  ('5a7a0000-0000-4000-8000-0000000000c3', true, 0.10, null);

insert into public.service_statuses (service_id, key, label, bg, fg, is_final, order_index)
values ('5a7a0000-0000-4000-8000-0000000000c1', 'received', 'Přijato', '#3b82f6', '#ffffff', false, 0);
insert into public.tickets (id, service_id, code, title, status, assigned_to, device_brand, branch_id, performed_repairs)
values ('5a7a0000-0000-4000-8000-0000000000d1', '5a7a0000-0000-4000-8000-0000000000c1', 'STA0001', 'Telefon', 'received',
        '5a7a0000-0000-4000-8000-0000000000b2', 'Značka Test',
        (select id from public.branches where service_id = '5a7a0000-0000-4000-8000-0000000000c1' and is_default),
        '[{"name": "Výměna displeje", "price": 2000}, {"name": "Výměna baterie", "price": 1000}]'::jsonb);

insert into public.provize_polozky (service_id, ticket_id, zakazka_kod, poradi, zaklad, zaklad_plny, sazba, provize, status, zapsano_at) values
  ('5a7a0000-0000-4000-8000-0000000000c1', '5a7a0000-0000-4000-8000-0000000000d1', 'STA0001', 0, 2000, 3000, 0.075, 150.00, 'Vydáno', '2026-11-10T10:00:00Z'),
  ('5a7a0000-0000-4000-8000-0000000000c1', null, 'RUCNI-1', 0, 0, null, null, -50.00, 'Ruční položka', '2026-11-12T10:00:00Z'),
  ('5a7a0000-0000-4000-8000-0000000000c1', null, 'STARY-1', 0, 1000, null, 0.075, 75.00, 'Vydáno', '2025-01-05T10:00:00Z'),
  ('5a7a0000-0000-4000-8000-0000000000c2', null, 'B-1', 0, 1000, null, 0.05, 50.00, 'Vydáno', '2026-11-10T10:00:00Z');
insert into public.provize_vyuctovani (id, service_id, oznaceni, pocet, soucet_zaklad, soucet_provize, created_at)
overriding system value values
  (987001, '5a7a0000-0000-4000-8000-0000000000c1', '11/2026', 2, 2000, 100, '2026-12-02T10:00:00Z'),
  (987002, '5a7a0000-0000-4000-8000-0000000000c2', '11/2026 B', 1, 1000, 50, '2026-12-02T10:00:00Z');
insert into public.provize_prijmy (vyuctovani_id, prijato, castka, zdroj, klic) values
  (987001, '2026-12-05', 60, 'ucet', 'statistiky-test-1'),
  (987002, '2026-12-05', 50, 'ucet', 'statistiky-test-2');

-- ── Katalog ──
select testy.rovno((select p.prosecdef and p.proconfig @> array['search_path=public']
                      and not has_function_privilege('anon', p.oid, 'execute')
                      and not has_function_privilege('public', p.oid, 'execute')
                      and has_function_privilege('authenticated', p.oid, 'execute')
                      and p.provolatile = 's'
                    from pg_proc p where p.oid = 'public.provize_statistiky(date)'::regprocedure), true,
  'security definer, search_path, stable, anon ani public nespustí');

-- ── Kdo smí ──
set local role anon;
select testy.ma_selhat($$select public.provize_statistiky('2026-01-01')$$, 'permission denied', 'anon funkci nespustí');
reset role;
set local role authenticated;
select testy.jako('5a7a0000-0000-4000-8000-0000000000b1');
select testy.ma_selhat($$select public.provize_statistiky('2026-01-01')$$, 'Jen majitel aplikace', 'vlastník servisu statistiky provizí nevidí');
select testy.jako('5a7a0000-0000-4000-8000-0000000000b2');
select testy.ma_selhat($$select public.provize_statistiky('2026-01-01')$$, 'Jen majitel aplikace', 'člen servisu statistiky provizí nevidí');
select testy.rovno((select count(*)::int from public.provize_polozky), 0, 'člen ani přímo nepřečte provize_polozky (RLS)');

-- ── Majitel aplikace ──
select testy.jako('00000000-0000-0000-0000-0000000000a1');
create temporary table vysl on commit drop as select public.provize_statistiky('2026-01-01') as x;
select testy.rovno((select jsonb_agg(s ->> 'nazev') from vysl, jsonb_array_elements(x -> 'servisy') s where s ->> 'id' like '5a7a0000-%'), '["Statistiky A"]'::jsonb,
  'jen servis se zapnutými provizemi a s řádky');
select testy.rovno((select jsonb_agg(p ->> 'kod' order by p ->> 'kod') from vysl, jsonb_array_elements(x -> 'polozky') p where p ->> 'servis' like '5a7a0000-%'), '["RUCNI-1", "STA0001"]'::jsonb,
  'řádky jen od zadaného data a jen zobrazených servisů');
select testy.rovno((select sum((p ->> 'provize')::numeric) from vysl, jsonb_array_elements(x -> 'polozky') p where p ->> 'servis' like '5a7a0000-%'), 100.00::numeric,
  'částky jsou uložené provize beze změny');
select testy.rovno((select p -> 'opravy' from vysl, jsonb_array_elements(x -> 'polozky') p where p ->> 'kod' = 'STA0001'),
  '[{"cena": 2000, "nazev": "Výměna displeje", "pocita": true}, {"cena": 1000, "nazev": "Výměna baterie", "pocita": false}]'::jsonb,
  'opravy zakázky s příznakem vyloučené opravy');
select testy.rovno((select (p ->> 'znacka') || ' / ' || (p ->> 'pobocka') from vysl, jsonb_array_elements(x -> 'polozky') p where p ->> 'kod' = 'STA0001'),
  'Značka Test / Hlavní pobočka', 'značka a pobočka zakázky');
select testy.rovno((select x::text like '%Přezdívka-Technika-XYZ%' or x::text like '%5a7a0000-0000-4000-8000-0000000000b2%' or x::text ilike '%technik%' or x::text like '%assigned%' from vysl), false,
  'nevrací technika ani jeho přezdívku');
select testy.rovno((select jsonb_agg(v ->> 'id') from vysl, jsonb_array_elements(x -> 'vyuctovani') v where (v ->> 'id')::bigint in (987001, 987002)), '["987001"]'::jsonb, 'vyúčtování jen zobrazených servisů');
select testy.rovno((select jsonb_agg(p ->> 'castka') from vysl, jsonb_array_elements(x -> 'prijmy') p where (p ->> 'vyuctovani_id')::bigint in (987001, 987002)), '["60.00"]'::jsonb, 'příjmy jen zobrazených servisů');
select testy.rovno((select count(*)::int from public.provize_polozky where service_id::text like '5a7a0000-%'), 4, 'funkce nic nezapsala ani nesmazala');
reset role;
rollback;
\o
\echo 'provize_statistiky: vše prošlo'
