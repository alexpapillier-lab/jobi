-- Owner 2.0: prodloužení zkušebního období přímo (owner_zkusebni_prodlouzit).
-- Jen lokální / čistá DB, vše v transakci s ROLLBACK.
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
-- Odmítnuto oprávněním: 42501 (permission denied, RLS, „Jen majitel“), nebo zápis přes RLS nic nezměnil.
create or replace function testy.odmitnuto(p_sql text, p_popis text) returns void language plpgsql as $$
declare n bigint;
begin
  begin
    execute p_sql;
    get diagnostics n = row_count;
  exception when others then
    if sqlstate = '42501' or sqlerrm ~* '(permission denied|row-level security|Jen majitel)' then raise notice 'ok  %', p_popis; return; end if;
    raise exception 'FAIL %: čekal jsem odmítnutí oprávněním, přišla „%“ (%)', p_popis, sqlerrm, sqlstate;
  end;
  if p_sql ~* '^\s*(update|delete)' and n = 0 then raise notice 'ok  % (RLS: 0 řádků)', p_popis; return; end if;
  raise exception 'FAIL %: mělo být odmítnuto, prošlo (% řádků).', p_popis, n;
end $$;
-- Čtení: buď permission denied, nebo 0 řádků přes RLS.
create or replace function testy.necte(p_tabulka text, p_popis text) returns void language plpgsql as $$
declare n bigint;
begin
  begin execute format('select count(*) from %s', p_tabulka) into n;
  exception when insufficient_privilege then raise notice 'ok  % (permission denied)', p_popis; return;
  end;
  if n <> 0 then raise exception 'FAIL %: vidí % řádků z %', p_popis, n, p_tabulka; end if;
  raise notice 'ok  % (0 řádků)', p_popis;
end $$;
-- Nastavuje obě podoby JWT (claims i claim.role/sub): skript test-migrace-na-cisto.sh pouští
-- testy s PGOPTIONS request.jwt.claim.role=service_role a auth.role() dává claim.role přednost –
-- bez přepsání by „klient“ prošel kontrolami jako backend.
create or replace function testy.jako(p_uzivatel uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uzivatel, 'role', 'authenticated', 'email', 'tok@test.local')::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', p_uzivatel::text, true);
end $$;
create or replace function testy.anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('request.jwt.claim.role', 'anon', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;
create or replace function testy.server() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;
grant usage on schema testy to authenticated, anon;
grant execute on all functions in schema testy to authenticated, anon;


insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-0000000000a1', 'root@test.local'),
 ('7a000000-0000-4000-8000-0000000000b1', 'zk-vlastnik@test.local')
on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1')
on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name, zkusebni_do) values
 ('7a000000-0000-4000-8000-000000000001', 'Zkušební servis', now() + interval '5 days'),
 ('7a000000-0000-4000-8000-000000000002', 'Servis bez zkoušky', null);
insert into public.service_memberships (service_id, user_id, role) values ('7a000000-0000-4000-8000-000000000001', '7a000000-0000-4000-8000-0000000000b1', 'owner');
-- Zkušební nároky jako při založení servisu (edge service-create).
insert into public.service_entitlements (service_id, module, active, valid_until, zdroj, note)
select '7a000000-0000-4000-8000-000000000001', m, true, now() + interval '5 days', 'zkusebni', 'Zkušební období'
  from unnest(array['access', 'branches']) m;
-- Ruční výjimka na faktury: přepočet ji nesmí přepsat.
insert into public.service_entitlements (service_id, module, active, valid_until, zdroj, note)
values ('7a000000-0000-4000-8000-000000000001', 'invoices', true, now() + interval '400 days', 'rucne', 'výjimka');
select public._jobi_naroky_prepocitej('7a000000-0000-4000-8000-000000000001');
select testy.rovno('zkusebni', (select zdroj from public.service_entitlements where service_id = '7a000000-0000-4000-8000-000000000001' and module = 'access'), 'výchozí: přístup ze zkušebního období');

-- Negativní: vlastník servisu, anon
set local role authenticated;
select testy.jako('7a000000-0000-4000-8000-0000000000b1');
select testy.odmitnuto($$select public.owner_zkusebni_prodlouzit('7a000000-0000-4000-8000-000000000001', now() + interval '60 days')$$, 'vlastník servisu si zkoušku neprodlouží');
reset role;
set local role anon;
select testy.anon();
select testy.odmitnuto($$select public.owner_zkusebni_prodlouzit('7a000000-0000-4000-8000-000000000001', now() + interval '60 days')$$, 'anon neprodlouží');
reset role;

-- Root
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.ma_selhat($$select public.owner_zkusebni_prodlouzit('7a000000-0000-4000-8000-000000000001', now() - interval '1 day')$$, 'v budoucnu', 'minulé datum odmítnuto');
select testy.ma_selhat($$select public.owner_zkusebni_prodlouzit('7a000000-0000-4000-8000-000000000001', now() + interval '1 day')$$, 'dřív než současný konec', 'zkrácení odmítnuto');
select testy.ma_selhat($$select public.owner_zkusebni_prodlouzit('7a000000-0000-4000-8000-000000000002', now() + interval '30 days')$$, 'nemá zkušební', 'servis bez zkoušky odmítnut');
select public.owner_zkusebni_prodlouzit('7a000000-0000-4000-8000-000000000001', date_trunc('day', now()) + interval '30 days', 'domluva po telefonu');
reset role;

select testy.rovno((select zkusebni_do from public.services where id = '7a000000-0000-4000-8000-000000000001'), date_trunc('day', now()) + interval '30 days', 'services.zkusebni_do posunuto');
select testy.rovno((select zdroj || '|' || (valid_until = date_trunc('day', now()) + interval '30 days')::text from public.service_entitlements where service_id = '7a000000-0000-4000-8000-000000000001' and module = 'access'), 'zkusebni|true', 'přístup: zdroj dál zkušební, nový konec');
select testy.rovno((select zdroj from public.service_entitlements where service_id = '7a000000-0000-4000-8000-000000000001' and module = 'invoices'), 'rucne', 'ruční výjimka zůstala');
select testy.rovno((select count(*)::int from public.service_entitlements where service_id = '7a000000-0000-4000-8000-000000000001' and zdroj = 'rucne'), 1, 'žádný nový ruční nárok');
select testy.rovno((select count(*)::int from public.owner_audit where service_id = '7a000000-0000-4000-8000-000000000001' and akce = 'zkusebni_prodlouzeni' and duvod = 'domluva po telefonu'), 1, 'zápis v auditu s důvodem');

\o
select 'owner_zkusebni.sql: OK' as vysledek;
rollback;
