-- Testy provizí v měsíční platbě za Jobi (migrace 20270228110000_provize_v_platbe.sql).
-- Jen LOKÁLNÍ databáze, vše v transakci s ROLLBACK.
--
-- Hlídá: částka = předplatné + provize zapsané před dnem platby, „Zaplaceno“
-- je vyúčtuje právě jednou, vypnutá volba i faktury beze změny, kdo smí.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null
begin;
create schema if not exists testy;
create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text) returns void language plpgsql as $$
begin if p_ma is distinct from p_je then raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_je, p_ma; end if; raise notice 'ok  %', p_popis; end $$;
create or replace function testy.ma_selhat(p_sql text, p_vzor text, p_popis text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then
    if sqlerrm not ilike '%' || p_vzor || '%' then raise exception 'FAIL %: čekal jsem „%“, přišla „%“', p_popis, p_vzor, sqlerrm; end if;
    raise notice 'ok  %', p_popis; return; end;
  raise exception 'FAIL %: mělo selhat, prošlo.', p_popis;
end $$;
create or replace function testy.jako(p uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true); end $$;
grant usage on schema testy to authenticated, anon; grant execute on all functions in schema testy to authenticated, anon;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'root@test.local'),
  ('b0c00000-0000-4000-8000-0000000000b1', 'spravce@test.local'),
  ('b0c00000-0000-4000-8000-0000000000b2', 'technik@test.local')
on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1')
on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name)
select ('b0c00000-0000-4000-8000-0000000000c' || i)::uuid, 'Platba ' || i from generate_series(1, 3) i;
insert into public.service_memberships (service_id, user_id, role, capabilities)
select ('b0c00000-0000-4000-8000-0000000000c' || i)::uuid, 'b0c00000-0000-4000-8000-0000000000b1', 'admin', '{}'::jsonb from generate_series(1, 3) i;
insert into public.service_memberships (service_id, user_id, role, capabilities) values
  ('b0c00000-0000-4000-8000-0000000000c1', 'b0c00000-0000-4000-8000-0000000000b2', 'member', '{}'::jsonb);
-- Den platby 1. = dnes už je vždycky splatné.
insert into public.platby_nastaveni (service_id, cena_mesicne, den_platby, aktivni)
select ('b0c00000-0000-4000-8000-0000000000c' || i)::uuid, 400, 1, true from generate_series(1, 3) i
on conflict (service_id) do update set cena_mesicne = 400, den_platby = 1, aktivni = true;
-- c1 zapnuto, c2 vypnuto, c3 zapnuto, ale jen odečty
insert into public.provize_nastaveni (service_id, zapnuto, sazba, statusy, v_platbe) values
  ('b0c00000-0000-4000-8000-0000000000c1', true, 0.05, array['Opraveno'], true),
  ('b0c00000-0000-4000-8000-0000000000c2', true, 0.05, array['Opraveno'], false),
  ('b0c00000-0000-4000-8000-0000000000c3', true, 0.05, array['Opraveno'], true);
create temporary table hranice on commit drop as
  select date_trunc('month', public.jobi_dnes()::timestamp) at time zone 'Europe/Prague' as t;
insert into public.provize_polozky (service_id, zakazka_kod, poradi, zaklad, sazba, provize, status, zapsano_at, vyrazeno, ke_kontrole)
select s, k, 0, z, 0.05, p, 'Opraveno', h.t + posun, v, ko
from hranice h, (values ('b0c00000-0000-4000-8000-0000000000c1'::uuid), ('b0c00000-0000-4000-8000-0000000000c2'::uuid)) sl(s),
  (values ('P1', 2000, 100.50, interval '-10 days', false, false), ('P2', 4000, 200, interval '-1 minute', false, false),
          ('P3', 1000, 50, interval '0', false, false), ('PV', 1000, 50, interval '-5 days', true, false),
          ('PK', 1000, 50, interval '-5 days', false, true)) r(k, z, p, posun, v, ko);
insert into public.provize_polozky (service_id, zakazka_kod, poradi, zaklad, provize, status, zapsano_at)
select 'b0c00000-0000-4000-8000-0000000000c3', 'O1', 0, 0, -60, 'Ruční položka', t - interval '3 days' from hranice;

select testy.rovno(has_function_privilege('authenticated', 'public._platba_provize_radky(uuid, text)', 'execute'), false, 'pomocnou funkci nikdo přímo nespustí');
select testy.rovno(has_function_privilege('anon', 'public.platba_nahlasit_zaplaceno(uuid, numeric, text)', 'execute'), false, 'anon nenahlásí');

set local role authenticated;
select testy.jako('b0c00000-0000-4000-8000-0000000000b2');
select testy.rovno(public.platba_meho_servisu('b0c00000-0000-4000-8000-0000000000c1'), null::jsonb, 'technik okno nevidí');
select testy.ma_selhat($$select public.platba_nahlasit_zaplaceno('b0c00000-0000-4000-8000-0000000000c1')$$, 'vlastník nebo admin', 'technik nenahlásí');
select testy.jako('b0c00000-0000-4000-8000-0000000000b1');
create temporary table okno on commit drop as select public.platba_meho_servisu('b0c00000-0000-4000-8000-0000000000c1') j;
select testy.rovno((select row((j ->> 'castka')::numeric, (j ->> 'provize')::numeric, (j ->> 'provizeZakazek')::int)::text from okno),
  row(700.50, 300.50, 2)::text, 'částka = předplatné + provize před dnem platby (bez vyřazených a ke kontrole)');
select testy.rovno((select public.platba_meho_servisu('b0c00000-0000-4000-8000-0000000000c2') - 'nazev' - 'vs' - 'ucet' - 'obdobi' - 'splatnost' - 'dniPoSplatnosti'),
  '{"castka": 400}'::jsonb, 'vypnutá volba: jen předplatné');
select testy.rovno((select (public.platba_meho_servisu('b0c00000-0000-4000-8000-0000000000c3') ->> 'castka')::numeric), 400::numeric, 'odečty platbu nesnižují');
select testy.ma_selhat($$select public.platba_nahlasit_zaplaceno('b0c00000-0000-4000-8000-0000000000c1', 700.50, '2020-01')$$, 'období', 'cizí období nejde nahlásit');

select public.platba_nahlasit_zaplaceno('b0c00000-0000-4000-8000-0000000000c1', 700.50, (select j ->> 'obdobi' from okno));
select public.platba_nahlasit_zaplaceno('b0c00000-0000-4000-8000-0000000000c1', 700.50, (select j ->> 'obdobi' from okno));
select public.platba_nahlasit_zaplaceno('b0c00000-0000-4000-8000-0000000000c2');
select testy.rovno(public.platba_meho_servisu('b0c00000-0000-4000-8000-0000000000c1'), null::jsonb, 'po nahlášení okno zmizí');
reset role;

select testy.rovno((select jsonb_agg(jsonb_build_array(pocet, soucet_zaklad, soucet_provize, vyplaceno_at)) from public.provize_vyuctovani where service_id = 'b0c00000-0000-4000-8000-0000000000c1'),
  '[[2, 6000.00, 300.50, null]]'::jsonb, 'vzniklo právě jedno vyúčtování, nevyplacené');
select testy.rovno((select jsonb_agg(zakazka_kod order by zakazka_kod) from public.provize_polozky where service_id = 'b0c00000-0000-4000-8000-0000000000c1' and vyuctovani_id is not null),
  '["P1", "P2"]'::jsonb, 'vyúčtované jsou jen řádky z platby');
select testy.rovno((select count(*)::int from public.provize_vyuctovani where service_id = 'b0c00000-0000-4000-8000-0000000000c2'), 0, 'vypnutá volba nic nevyúčtuje');
select testy.rovno((select jsonb_object_agg(right(service_id::text, 1), castka) from public.platby_nahlaseni where service_id::text like 'b0c00000%'),
  '{"1": 700.50, "2": 400.00}'::jsonb, 'nahlášená částka, i když ji okno nepošle');
select testy.rovno((select count(*)::int from public.platby where service_id::text like 'b0c00000%'), 0, 'nahlášení není přijatá platba');

set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno((select jsonb_build_array(x -> 'cenaMesicne', x -> 'nahlasenoCastka', x -> 'provize') from jsonb_array_elements(public.platby_prehled()) x where x ->> 'serviceId' = 'b0c00000-0000-4000-8000-0000000000c1'),
  '[400.00, 700.50, 300.50]'::jsonb, 'majitel vidí celkovou částku i provize');
select public.provize_zrus_vyuctovani((select id from public.provize_vyuctovani where service_id = 'b0c00000-0000-4000-8000-0000000000c1'));
reset role;
select testy.rovno((select count(*)::int from public.platby_nahlaseni where service_id = 'b0c00000-0000-4000-8000-0000000000c1' and provize_vyuctovani_id is null), 1, 'zrušení vyúčtování nahlášení nesmaže');
rollback;
\o
\echo 'provize_v_platbe: vše prošlo'
