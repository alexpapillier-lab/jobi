-- Testy profilu servisu v Owneru (migrace 20261222100000_owner_servis_profil.sql).
-- Jen LOKÁLNÍ databáze, vše v transakci s ROLLBACK:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/owner_servis_profil.sql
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

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1', 'root@test.local'),
  ('00000000-0000-0000-0000-0000000000b7', 'profil-vlastnik@test.local') on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1')
  on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name, public_webhook_url) values
  ('bbbbbbbb-0000-0000-0000-0000000000d7', 'Profil servis', 'https://hook.example.test/tajna/cesta?token=TAJNE');
insert into public.service_memberships (service_id, user_id, role) values
  ('bbbbbbbb-0000-0000-0000-0000000000d7', '00000000-0000-0000-0000-0000000000b7', 'owner') on conflict do nothing;
insert into public.service_integrations (service_id, provider, config, active, last_ok_at, last_error)
values ('bbbbbbbb-0000-0000-0000-0000000000d7', 'idoklad', '{"client_secret":"TAJNE"}', true, now() - interval '2 days', repeat('x', 500));
insert into public.api_tokens (service_id, name, token_hash, scopes) values
  ('bbbbbbbb-0000-0000-0000-0000000000d7', 'E-shop', 'TAJNYHASH', array['catalog:read']);
insert into public.api_webhooky (service_id, url, tajemstvi, udalosti, aktivni) values
  ('bbbbbbbb-0000-0000-0000-0000000000d7', 'https://shop.example.test/hook/TAJNE', 'TAJNE', array['ticket.completed'], true);
insert into public.preprava_dpd (service_id, zapnuto, dsw, testovaci, ma_klic) values
  ('bbbbbbbb-0000-0000-0000-0000000000d7', true, '123', true, true) on conflict (service_id) do nothing;

set local role authenticated;

select testy.jako('00000000-0000-0000-0000-0000000000b7');
select testy.ma_selhat($$select public.owner_servis_profil('bbbbbbbb-0000-0000-0000-0000000000d7')$$, 'Jen majitel', 'vlastník servisu profil nečte (ani svůj)');

select testy.jako('00000000-0000-0000-0000-0000000000a1');
create temp table p on commit drop as select public.owner_servis_profil('bbbbbbbb-0000-0000-0000-0000000000d7') as j;
select testy.rovno((select j -> 'servis' ->> 'nazev' from p), 'Profil servis', 'majitel Jobi čte profil i bez členství');
select testy.rovno((select (j -> 'aktivita' ->> 'clenu')::int from p), 1, 'počet viditelných členů');
select testy.rovno((select jsonb_array_length(j -> 'pobocky') from p), 1, 'výchozí pobočka ze triggeru');
select testy.rovno((select j -> 'ucetnictvi' -> 0 ->> 'provider' from p), 'idoklad', 'účetní integrace');
select testy.rovno((select length(j -> 'ucetnictvi' -> 0 ->> 'chyba') from p), 200, 'chyba zkrácená na 200 znaků');
select testy.rovno((select j -> 'webhooky' -> 0 ->> 'host' from p), 'shop.example.test', 'webhook jen hostitel');
select testy.rovno((select j -> 'verejnyWebhook' ->> 'host' from p), 'hook.example.test', 'veřejný webhook jen hostitel');
select testy.rovno((select (j -> 'dpd' ->> 'maKlic')::boolean from p), true, 'DPD jen příznak klíče');
select testy.rovno((select jsonb_array_length(j -> 'api' -> 'tokeny') from p), 1, 'API tokeny');
select testy.rovno((select position('TAJN' in j::text) from p), 0, 'v odpovědi není žádné tajemství (config, hash, tajemství webhooku, cesta adresy)');
select testy.rovno((select public.owner_servis_profil('bbbbbbbb-0000-0000-0000-0000000000ff')), null::jsonb, 'neexistující servis = null');

reset role;
select testy.rovno((select has_function_privilege('anon', 'public.owner_servis_profil(uuid)', 'execute')), false, 'anon funkci nespustí');
rollback;
\o
\echo 'owner_servis_profil: vše prošlo'
