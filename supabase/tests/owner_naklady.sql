-- Testy evidence nákladů (migrace 20261219100000_owner_naklady.sql).
-- Jen LOKÁLNÍ databáze, vše v transakci s ROLLBACK:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/owner_naklady.sql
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

-- ── Oprávnění ──
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000b1');
select testy.rovno((select count(*)::int from public.naklady_kategorie), 0, 'vlastník servisu nevidí kategorie');
select testy.ma_selhat($$insert into public.naklady (kategorie_id, nazev, castka, obdobi_od, obdobi_do) values (gen_random_uuid(), 'X', 1, current_date, current_date)$$, 'row-level security', 'vlastník servisu nezapíše náklad');
select testy.ma_selhat($$select public.naklady_pripravit_ocekavane()$$, 'Jen majitel', 'vlastník servisu nespustí přípravu');
reset role; set local role anon;
select testy.ma_selhat($$select * from public.naklady$$, 'permission denied', 'anon bez práv');
reset role;

-- ── Majitel Jobi ──
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno((select count(*)::int from public.naklady_kategorie where kod is not null), 10, '10 výchozích kategorií');
insert into public.naklady_dodavatele (nazev) values ('Supabase'), ('Twilio');
insert into public.naklady (kategorie_id, dodavatel_id, nazev, castka, mena, castka_czk, kurz, kurz_zdroj, kurz_datum, obdobi_od, obdobi_do, stav, uhrazeno, klic)
select k.id, d.id, 'Supabase Pro', 25, 'USD', 590.25, 23.61, 'cnb', '2026-11-30', '2026-12-01', '2026-12-31', 'uhrazeny', '2026-12-02', 'test-klic-0001'
  from public.naklady_kategorie k, public.naklady_dodavatele d where k.kod = 'databaze' and d.nazev = 'Supabase';
select testy.rovno((select count(*)::int from public.naklady_audit where akce = 'vytvoren'), 1, 'audit při vytvoření');
select testy.ma_selhat($$insert into public.naklady (kategorie_id, nazev, castka, obdobi_od, obdobi_do, klic) select id, 'Dvojklik', 1, current_date, current_date, 'test-klic-0001' from public.naklady_kategorie limit 1$$, 'duplicate', 'stejný klíč = žádný druhý náklad');
select testy.ma_selhat($$insert into public.naklady (kategorie_id, nazev, castka, mena, castka_czk, obdobi_od, obdobi_do) select id, 'EUR bez kurzu', 10, 'EUR', 250, current_date, current_date from public.naklady_kategorie limit 1$$, 'check', 'cizí měna s korunovou částkou potřebuje zdroj kurzu');
select testy.ma_selhat($$insert into public.naklady (kategorie_id, nazev, castka, stav, obdobi_od, obdobi_do) select id, 'Uhrazeno bez data', 10, 'uhrazeny', current_date, current_date from public.naklady_kategorie limit 1$$, 'check', 'uhrazený potřebuje datum a korunovou částku');
select testy.ma_selhat($$update public.naklady set castka_czk = 600 where klic = 'test-klic-0001'$$, 'potřebuje důvod', 'oprava uhrazeného bez důvodu odmítnuta');
update public.naklady set castka_czk = 600, oprava_duvod = 'Výpis z banky: 600 Kč' where klic = 'test-klic-0001';
select testy.rovno((select duvod from public.naklady_audit where akce = 'opraven'), 'Výpis z banky: 600 Kč', 'oprava v auditu s důvodem');
select testy.rovno((select (puvodni->>'castka_czk')::numeric from public.naklady_audit where akce = 'opraven'), 590.25, 'audit drží původní hodnotu');
select testy.ma_selhat($$delete from public.naklady$$, 'permission denied', 'náklad nejde smazat (jen storno)');
update public.naklady set stav = 'storno', oprava_duvod = 'Duplicitní doklad' where klic = 'test-klic-0001';
select testy.rovno((select count(*)::int from public.naklady_audit where akce = 'stornovan'), 1, 'storno v auditu');

-- ── Pravidelné náklady ──
insert into public.naklady_pravidelne (kategorie_id, nazev, perioda, castka, mena, dalsi_platba, rozpocitat)
select id, 'Doména appjobi.com', 'rok', 450, 'CZK', '2026-12-10', true from public.naklady_kategorie where kod = 'domeny';
insert into public.naklady_pravidelne (kategorie_id, nazev, perioda, druh_castky, castka, mena, dalsi_platba)
select id, 'Twilio SMS', 'mesic', 'variabilni', 40, 'USD', '2026-11-05' from public.naklady_kategorie where kod = 'sms';
select testy.rovno(public.naklady_pripravit_ocekavane('2027-01-31'), 4, 'očekávané: doména 1× + Twilio 11/12/1 = 4');
select testy.rovno(public.naklady_pripravit_ocekavane('2027-01-31'), 0, 'druhé spuštění nic nepřidá (idempotence)');
select testy.rovno((select count(*)::int from public.naklady where stav = 'ocekavany' and uhrazeno is null), 4, 'očekávané nejsou zaplacené');
select testy.rovno((select obdobi_do from public.naklady where nazev = 'Doména appjobi.com'), '2027-11-30'::date, 'roční náklad pokrývá 12 měsíců');
select testy.rovno((select count(*)::int from public.naklady where nazev = 'Twilio SMS' and castka is null), 3, 'variabilní očekávaná položka bez částky');
select testy.rovno((select dalsi_platba from public.naklady_pravidelne where nazev = 'Twilio SMS'), '2027-02-05'::date, 'další platba posunutá');
update public.naklady set stav = 'storno' where nazev = 'Twilio SMS' and obdobi_od = '2026-11-01';
update public.naklady_pravidelne set dalsi_platba = '2026-11-05' where nazev = 'Twilio SMS';
select testy.rovno(public.naklady_pripravit_ocekavane('2027-01-31'), 0, 'stornovaná očekávaná se znovu nevytvoří');
select testy.ma_selhat($$select public.naklady_pripravit_ocekavane(current_date + 500)$$, 'rok dopředu', 'limit dopředu');

reset role;
rollback;
\o
\echo 'owner_naklady: vše prošlo'
