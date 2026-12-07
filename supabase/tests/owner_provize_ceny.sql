-- Testy evidence nákladů (migrace 20261219100000_owner_provize_ceny.sql).
-- Jen LOKÁLNÍ databáze, vše v transakci s ROLLBACK:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/owner_provize_ceny.sql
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
insert into auth.users (id, email, aud, role) values ('00000000-0000-0000-0000-0000000000a1', 'root@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000b1', 'vlastnik@test.local', 'authenticated', 'authenticated') on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1') on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name) values ('aaaaaaaa-0000-0000-0000-0000000000c1', 'Provizní servis');
insert into public.provize_vyuctovani (service_id, oznaceni, pocet, soucet_zaklad, soucet_provize, vyplaceno_at)
values ('aaaaaaaa-0000-0000-0000-0000000000c1', 'Test 12/2026', 3, 10000, 500, now());
select set_config('test.vyuctovani', (select id::text from public.provize_vyuctovani where oznaceni = 'Test 12/2026'), true) \g /dev/null

-- ── Provize ──
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000b1');
select testy.ma_selhat(format($$insert into public.provize_prijmy (vyuctovani_id, prijato, castka, zdroj) values (%s, current_date, 500, 'ucet')$$, current_setting('test.vyuctovani')), 'row-level security', 'vlastník servisu nezapíše příjem provize');
select testy.rovno((select count(*)::int from public.platby_ceny), 0, 'vlastník servisu nevidí historii cen');
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno((select vyplaceno_at is not null from public.provize_vyuctovani where id = current_setting('test.vyuctovani')::bigint), true, 'vyplaceno_at zůstává beze změny');
insert into public.provize_prijmy (vyuctovani_id, prijato, castka, zdroj, klic) values (current_setting('test.vyuctovani')::bigint, '2026-12-05', 300, 'ucet', 'provize-test-01');
select testy.ma_selhat(format($$insert into public.provize_prijmy (vyuctovani_id, prijato, castka, zdroj, klic) values (%s, current_date, 300, 'ucet', 'provize-test-01')$$, current_setting('test.vyuctovani')), 'duplicate', 'stejný klíč = žádný druhý příjem');
select testy.ma_selhat($$update public.provize_prijmy set castka = 400 where klic = 'provize-test-01'$$, 'nejde přepsat', 'částku nejde přepsat');
select testy.ma_selhat($$update public.provize_prijmy set zruseno_at = now() where klic = 'provize-test-01'$$, 'check', 'zrušení bez důvodu odmítnuto');
update public.provize_prijmy set zruseno_at = now(), zruseno_duvod = 'Chybná částka' where klic = 'provize-test-01';
select testy.ma_selhat($$delete from public.provize_prijmy$$, 'permission denied', 'příjem provize nejde smazat');
select testy.ma_selhat(format($$insert into public.provize_prijmy (vyuctovani_id, prijato, castka, zdroj) values (%s, current_date, 10, 'faktura')$$, current_setting('test.vyuctovani')), 'check', 'zdroj faktura potřebuje fakturu');
reset role;

-- ── Historie cen ──
insert into public.platby_nastaveni (service_id, cena_mesicne, tarif) values ('aaaaaaaa-0000-0000-0000-0000000000c1', 990, 'starter');
select testy.rovno((select count(*)::int from public.platby_ceny where service_id = 'aaaaaaaa-0000-0000-0000-0000000000c1' and zdroj = 'novy'), 1, 'nové předplatné = snímek');
update public.platby_nastaveni set poznamka = 'jen poznámka' where service_id = 'aaaaaaaa-0000-0000-0000-0000000000c1';
select testy.rovno((select count(*)::int from public.platby_ceny where service_id = 'aaaaaaaa-0000-0000-0000-0000000000c1'), 1, 'změna poznámky snímek nevytváří');
update public.platby_nastaveni set cena_mesicne = 1490, tarif = 'business' where service_id = 'aaaaaaaa-0000-0000-0000-0000000000c1';
select testy.rovno((select array_agg(cena_mesicne order by id) from public.platby_ceny where service_id = 'aaaaaaaa-0000-0000-0000-0000000000c1'), array[990, 1490]::numeric[], 'změna ceny = nový snímek, starý zůstává');
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.ma_selhat($$insert into public.platby_ceny (service_id, zdroj, cena_mesicne) values ('aaaaaaaa-0000-0000-0000-0000000000c1', 'zmena', 1)$$, 'permission denied', 'historii nezapíše ani majitel ručně (jen trigger)');
select testy.rovno((select count(*)::int from public.platby_ceny where service_id = 'aaaaaaaa-0000-0000-0000-0000000000c1'), 2, 'majitel historii čte');
reset role;
rollback;
\o
\echo 'owner_provize_ceny: vše prošlo'
