-- Testy migrací 20261220100000_owner_platby_audit, 20261220110000_owner_platby_casti,
-- 20261220120000_owner_faktury_rozpis (auditovaná oprava, částečné platby, rozpis faktury).
--
-- Jen LOKÁLNÍ databáze se všemi migracemi, nikdy produkce:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/owner_platby_opravy.sql
-- Vše v jedné transakci s ROLLBACK.

\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null
begin;

create schema if not exists testy;
create or replace function testy.ma_selhat(p_sql text, p_vzor text, p_popis text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlerrm not ilike '%' || p_vzor || '%' then raise exception 'FAIL %: čekal jsem chybu „%“, přišla „%“', p_popis, p_vzor, sqlerrm; end if;
    raise notice 'ok  %', p_popis; return;
  end;
  raise exception 'FAIL %: mělo selhat, prošlo.', p_popis;
end $$;
create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text) returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je; end if;
  raise notice 'ok  %', p_popis;
end $$;
create or replace function testy.jako(p_uzivatel uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', p_uzivatel, 'role', 'authenticated')::text, true); end $$;
grant usage on schema testy to authenticated, anon;
grant execute on all functions in schema testy to authenticated, anon;

-- ── Data ───────────────────────────────────────────────────────────────────
insert into auth.users (id, email, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1', 'root@test.local', 'authenticated', 'authenticated'),
 ('00000000-0000-0000-0000-0000000000b1', 'vlastnik@test.local', 'authenticated', 'authenticated')
on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1')
on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name) values
 ('cccccccc-0000-0000-0000-000000000001', 'Platby měsíčně'),
 ('cccccccc-0000-0000-0000-000000000002', 'Platby ročně');
insert into public.service_memberships (service_id, user_id, role) values ('cccccccc-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000b1', 'owner');
insert into public.platby_nastaveni (service_id, cena_mesicne, tarif, doplnky, rocne) values
 ('cccccccc-0000-0000-0000-000000000001', 990, 'starter', '{web}', false),
 ('cccccccc-0000-0000-0000-000000000002', 990, 'starter', '{}', true);
insert into public.platby (service_id, obdobi, castka, poznamka) values
 ('cccccccc-0000-0000-0000-000000000001', '2026-09', 990, null),
 ('cccccccc-0000-0000-0000-000000000001', '2026-10', 990, 'Faktura 2026-0001');

-- ── Oprávnění ──────────────────────────────────────────────────────────────
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000b1');
select testy.ma_selhat($$select public.owner_oprav_platbu('cccccccc-0000-0000-0000-000000000001', '2026-09', 100, null, 'chyba', 'klic-vlastnik-1')$$, 'Jen majitel', 'vlastník servisu: oprava platby odmítnuta');
select testy.ma_selhat($$select public.owner_platba_cast('cccccccc-0000-0000-0000-000000000001', '2026-11', 100, current_date, null, 'klic-vlastnik-2')$$, 'Jen majitel', 'vlastník servisu: částečná platba odmítnuta');
select testy.rovno((select count(*)::int from public.platby_audit), 0, 'vlastník servisu: audit plateb nevidí');
select testy.rovno((select count(*)::int from public.platby_casti), 0, 'vlastník servisu: části plateb nevidí');
reset role;
set local role anon;
select testy.ma_selhat($$select public.owner_oprav_platbu('cccccccc-0000-0000-0000-000000000001', '2026-09', 100, null, 'chyba', 'klic-anon-01')$$, 'permission denied', 'anon: bez práva');
reset role;
select testy.rovno((select bool_and(p.prosecdef and p.proconfig @> array['search_path=public'] and not has_function_privilege('anon', p.oid, 'execute'))
  from pg_proc p where p.proname in ('owner_oprav_platbu', 'owner_platba_cast', 'owner_platba_cast_zrus')), true, 'security definer, pevný search_path, anon nemá execute');

set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.ma_selhat($$insert into public.platby_casti (service_id, obdobi, castka, prijato, klic) values ('cccccccc-0000-0000-0000-000000000001', '2026-11', 1, current_date, 'primy-zapis-1')$$, 'permission denied', 'části jen přes RPC (přímý zápis odmítnut)');
select testy.ma_selhat($$delete from public.platby_audit$$, 'permission denied', 'audit nejde smazat');

-- ── Audit a oprava ─────────────────────────────────────────────────────────
select testy.ma_selhat($$select public.owner_oprav_platbu('cccccccc-0000-0000-0000-000000000001', '2026-09', 900, null, '', 'klic-oprava-01')$$, 'důvod', 'oprava bez důvodu odmítnuta');
select testy.ma_selhat($$select public.owner_oprav_platbu('cccccccc-0000-0000-0000-000000000001', '2026-10', 900, null, 'jiná částka', 'klic-oprava-02')$$, 'na faktuře', 'platba z faktury se opravuje na faktuře');
select testy.ma_selhat($$select public.owner_oprav_platbu('cccccccc-0000-0000-0000-000000000001', '2026-08', 900, null, 'jiná částka', 'klic-oprava-03')$$, 'není zapsaná', 'oprava nezapsaného měsíce');
select testy.ma_selhat($$select public.owner_oprav_platbu('cccccccc-0000-0000-0000-000000000001', '2026-09', 900, current_date + 3, 'jiná částka', 'klic-oprava-04')$$, 'budoucnu', 'datum v budoucnu');
select testy.rovno((public.owner_oprav_platbu('cccccccc-0000-0000-0000-000000000001', '2026-09', 900, '2026-09-15', 'Servis poslal 900, ne 990', 'klic-oprava-05') ->> 'ok')::boolean, true, 'oprava s důvodem');
select testy.rovno((select castka from public.platby where service_id = 'cccccccc-0000-0000-0000-000000000001' and obdobi = '2026-09'), 900::numeric, 'částka opravena');
select testy.rovno((select (zaplaceno_at at time zone 'Europe/Prague')::date from public.platby where service_id = 'cccccccc-0000-0000-0000-000000000001' and obdobi = '2026-09'), date '2026-09-15', 'datum platby opraveno (pražský den)');
select testy.rovno((select (puvodni ->> 'castka') || '>' || (nove ->> 'castka') || '|' || duvod || '|' || zdroj || '|' || kdo from public.platby_audit where klic = 'klic-oprava-05'),
  '990>900|Servis poslal 900, ne 990|oprava|00000000-0000-0000-0000-0000000000a1', 'audit: původní, nová, důvod, zdroj a autor');
select testy.rovno((public.owner_oprav_platbu('cccccccc-0000-0000-0000-000000000001', '2026-09', 800, null, 'dvojklik', 'klic-oprava-05') ->> 'opakovani')::boolean, true, 'stejný klíč = stejná oprava (nic dalšího)');
select testy.rovno((select castka from public.platby where service_id = 'cccccccc-0000-0000-0000-000000000001' and obdobi = '2026-09'), 900::numeric, 'opakování nezměnilo částku');
-- Úprava „postaru“ (Původní evidence) se zachytí taky, jen bez důvodu.
update public.platby set poznamka = 'ručně' where service_id = 'cccccccc-0000-0000-0000-000000000001' and obdobi = '2026-09';
select testy.rovno((select zdroj || ':' || coalesce(duvod, '-') from public.platby_audit where akce = 'uprava' order by id desc limit 1), 'tabulka:-', 'audit zachytí i úpravu z Původní evidence');
select testy.rovno((public.owner_oprav_platbu('cccccccc-0000-0000-0000-000000000001', '2026-09', null, null, 'Platba patřila jinému servisu', 'klic-oprava-06') ->> 'zruseno')::boolean, true, 'zrušení platby s důvodem');
select testy.rovno((select count(*)::int from public.platby where service_id = 'cccccccc-0000-0000-0000-000000000001' and obdobi = '2026-09'), 0, 'měsíc je po zrušení nezaplacený');
select testy.rovno((select (puvodni ->> 'castka') || '|' || duvod from public.platby_audit where klic = 'klic-oprava-06' and akce = 'smazani'), '900|Platba patřila jinému servisu', 'smazaná platba zůstává v auditu');

-- ── Částečné platby ────────────────────────────────────────────────────────
select testy.ma_selhat($$select public.owner_platba_cast('cccccccc-0000-0000-0000-000000000002', '2026-11', 100, current_date, null, 'klic-rocne-01')$$, 'Roční', 'roční předplatné se po měsících neplatí');
select testy.ma_selhat($$select public.owner_platba_cast('cccccccc-0000-0000-0000-000000000001', '2026-10', 100, current_date, null, 'klic-zapl-001')$$, 'už zaplacený', 'do zaplaceného měsíce část nejde');
select testy.ma_selhat($$select public.owner_platba_cast('cccccccc-0000-0000-0000-000000000001', '2026-13', 100, current_date, null, 'klic-mesic-01')$$, 'Neplatný měsíc', 'neplatný měsíc');
select testy.ma_selhat($$select public.owner_platba_cast('cccccccc-0000-0000-0000-000000000001', '2026-11', 0, current_date, null, 'klic-nula-001')$$, 'Neplatná částka', 'nulová částka');
select testy.rovno((public.owner_platba_cast('cccccccc-0000-0000-0000-000000000001', '2026-11', 400, '2026-11-05', 'VS 2026', 'klic-cast-001') ->> 'zbyva')::numeric, 590::numeric, 'první část 400: zbývá 590');
select testy.rovno((select count(*)::int from public.platby where service_id = 'cccccccc-0000-0000-0000-000000000001' and obdobi = '2026-11'), 0, 'po části měsíc NENÍ zaplacený (platby beze změny)');
select testy.rovno((public.owner_platba_cast('cccccccc-0000-0000-0000-000000000001', '2026-11', 400, '2026-11-05', 'VS 2026', 'klic-cast-001') ->> 'opakovani')::boolean, true, 'dvojklik: stejná část jen jednou');
select testy.rovno((select count(*)::int from public.platby_casti where obdobi = '2026-11'), 1, 'pořád jedna část');
select testy.rovno((public.owner_platba_cast('cccccccc-0000-0000-0000-000000000001', '2026-11', 100, '2026-11-08', null, 'klic-cast-002') ->> 'zaplaceno')::boolean, false, 'chybná část 100');
select testy.rovno((select (public.owner_platba_cast_zrus(id, 'Přišlo od jiného servisu') ->> 'ok')::boolean from public.platby_casti where klic = 'klic-cast-002'), true, 'zrušení chybné části s důvodem');
select testy.rovno((public.owner_platba_cast('cccccccc-0000-0000-0000-000000000001', '2026-11', 590, '2026-11-20', null, 'klic-cast-003') ->> 'zaplaceno')::boolean, true, 'doplatek 590: měsíc zaplacen');
select testy.rovno((select castka || '|' || (zaplaceno_at at time zone 'Europe/Prague')::date || '|' || poznamka from public.platby where service_id = 'cccccccc-0000-0000-0000-000000000001' and obdobi = '2026-11'),
  '990.00|2026-11-20|Částečné platby (2)', 'platba měsíce = součet bez zrušené části, datum poslední části');
select testy.rovno((select count(*)::int from public.platby_casti where obdobi = '2026-11' and uzavreno_platba_id is not null), 2, 'obě platné části jsou uzavřené');
select testy.rovno((select zdroj from public.platby_audit where akce = 'vlozeni' and obdobi = '2026-11'), 'castecna', 'vznik platby z částí je v auditu');
select testy.ma_selhat($$select public.owner_platba_cast_zrus((select id from public.platby_casti where klic = 'klic-cast-003'), 'omyl')$$, 'už zaplacený', 'část uzavřeného měsíce nejde zrušit (jen oprava měsíce)');
select testy.ma_selhat($$select public.owner_platba_cast('cccccccc-0000-0000-0000-000000000001', '2026-12', 500, current_date, null, 'klic-cast-004', true, '')$$, 'důvod', 'uzavření s nižší částkou bez důvodu odmítnuto');
select testy.rovno((public.owner_platba_cast('cccccccc-0000-0000-0000-000000000001', '2026-12', 500, current_date, null, 'klic-cast-005', true, 'Dohodnutá sleva za výpadek') ->> 'zaplaceno')::boolean, true, 'uzavření s nižší částkou a důvodem');
select testy.rovno((select duvod from public.platby_audit where akce = 'vlozeni' and obdobi = '2026-12'), 'Dohodnutá sleva za výpadek', 'důvod uzavření v auditu');
-- Zrušení měsíce složeného z částí zruší i části.
select public.owner_oprav_platbu('cccccccc-0000-0000-0000-000000000001', '2026-11', null, null, 'Platby patřily pobočce', 'klic-oprava-07');
select testy.rovno((select count(*)::int from public.platby_casti where obdobi = '2026-11' and zruseno_at is not null), 3, 'zrušená platba měsíce zruší i jeho části');
select testy.rovno((select zruseno_duvod from public.platby_casti where klic = 'klic-cast-003'), 'Zrušena platba měsíce: Platby patřily pobočce', 'důvod se přenese na části');
reset role;

-- ── Rozpis faktury ─────────────────────────────────────────────────────────
update public.platby_nastaveni set sms_balicky = 1, doplnky = '{web,ucetni}', doplnky_zdarma = '{ucetni}' where service_id = 'cccccccc-0000-0000-0000-000000000001';
insert into public.jobi_faktury (id, cislo, rok, poradi, vs, service_id, obdobi, mesicu, tarif, popis, castka, odberatel, dodavatel, ucet, vystaveno, splatnost)
values ('dddddddd-0000-0000-0000-000000000001', 'T-1', 2099, 1, 'T1', 'cccccccc-0000-0000-0000-000000000001', '2026-12', 1, 'starter', 'Předplatné', 1000, '{}', '{}', 'x', current_date, current_date + 14),
       ('dddddddd-0000-0000-0000-000000000002', 'T-2', 2099, 2, 'T2', 'cccccccc-0000-0000-0000-000000000001', '2026-12', 1, null, 'Individuální', 700, '{}', '{}', 'x', current_date, current_date + 14);
insert into public.jobi_faktury_polozky (faktura_id, poradi, druh, nazev, mnozstvi, cena_jednotkova, castka) values
 ('dddddddd-0000-0000-0000-000000000001', 1, 'predplatne', 'Předplatné Jobi Starter – 1 měsíc', 1, 1000, 1000),
 ('dddddddd-0000-0000-0000-000000000001', 2, 'jednorazova', 'Import dat', 1, 500, 500);
select testy.rovno((select string_agg(slozka || coalesce(':' || kod, '') || '=' || castka::int, ' ' order by id) from public.jobi_faktury_rozpis where faktura_id = 'dddddddd-0000-0000-0000-000000000001'),
  'tarif:starter=590 sms=249 doplnek:web=199 uprava=-38', 'rozpis: tarif, SMS, placený doplněk (zdarma ne), úprava do součtu');
select testy.rovno((select sum(castka) from public.jobi_faktury_rozpis where faktura_id = 'dddddddd-0000-0000-0000-000000000001'), 1000::numeric, 'součet rozpisu = částka řádku předplatného');
update public.platby_nastaveni set tarif = null where service_id = 'cccccccc-0000-0000-0000-000000000001';
insert into public.jobi_faktury_polozky (faktura_id, poradi, druh, nazev, mnozstvi, cena_jednotkova, castka) values
 ('dddddddd-0000-0000-0000-000000000002', 1, 'predplatne', 'Předplatné – individuální', 1, 700, 700);
select testy.rovno((select count(*)::int from public.jobi_faktury_rozpis where faktura_id = 'dddddddd-0000-0000-0000-000000000002'), 0, 'bez tarifu se nerozepisuje (žádný odhad)');
select testy.rovno((select count(*)::int from public.jobi_faktury_polozky where faktura_id = 'dddddddd-0000-0000-0000-000000000002'), 1, 'řádek faktury vznikl i bez rozpisu');
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000b1');
select testy.rovno((select count(*)::int from public.jobi_faktury_rozpis), 0, 'vlastník servisu rozpis nevidí');
reset role;

rollback;
\o
\echo 'owner_platby_opravy: vše prošlo'
