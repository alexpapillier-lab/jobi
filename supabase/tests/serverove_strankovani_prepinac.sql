-- Přepínač serverového stránkování (public.serverove_strankovani):
-- mění ho jen majitel aplikace přes nastav_serverove_strankovani(),
-- servis ani jeho admin ne (ani RPC, ani přímým zápisem); členové servisu
-- režim čtou, cizí ne. Vše v transakci s rollbackem.
\set ON_ERROR_STOP 1
\set QUIET 1
begin;

create schema if not exists testy;
create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text) returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then raise exception 'FAIL %: čekám %, je %', p_popis, p_ma, p_je; end if;
  raise notice 'ok  %', p_popis;
end $$;
create or replace function testy.jako(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_uid::text, true);
$$;
grant usage on schema testy to authenticated;
grant execute on all functions in schema testy to authenticated;

set local session_replication_role = replica;
insert into public.services (id, name) values
  ('5e700000-0000-4000-8000-000000000001', 'Servis A'),
  ('5e700000-0000-4000-8000-000000000002', 'Servis B');
insert into auth.users (id, email) values
  ('c7000000-0000-4000-8000-000000000001', 'root@prepinac.test'),
  ('c7000000-0000-4000-8000-000000000002', 'vlastnik@prepinac.test'),
  ('c7000000-0000-4000-8000-000000000003', 'admin@prepinac.test'),
  ('c7000000-0000-4000-8000-000000000004', 'cizi@prepinac.test');
insert into public.service_memberships (service_id, user_id, role, capabilities, pozastaveno) values
  ('5e700000-0000-4000-8000-000000000001', 'c7000000-0000-4000-8000-000000000002', 'owner', '{}', false),
  ('5e700000-0000-4000-8000-000000000001', 'c7000000-0000-4000-8000-000000000003', 'admin', '{}', false),
  ('5e700000-0000-4000-8000-000000000002', 'c7000000-0000-4000-8000-000000000004', 'owner', '{}', false);
set local session_replication_role = origin;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', 'c7000000-0000-4000-8000-000000000001')
  on conflict (klic) do update set hodnota = excluded.hodnota;

create temp table vysledek (co text, hodnota text) on commit drop;
grant all on vysledek to authenticated;

set local role authenticated;

-- Vlastník a admin servisu: RPC odmítne, přímý zápis taky.
do $$
declare v_uid uuid;
begin
  foreach v_uid in array array['c7000000-0000-4000-8000-000000000002', 'c7000000-0000-4000-8000-000000000003']::uuid[] loop
    perform testy.jako(v_uid);
    begin
      perform public.nastav_serverove_strankovani('5e700000-0000-4000-8000-000000000001', 'zapnuto');
      insert into vysledek values ('rpc ' || v_uid, 'prošlo');
    exception when insufficient_privilege then insert into vysledek values ('rpc ' || v_uid, 'odmítnuto');
    end;
    begin
      insert into public.serverove_strankovani (service_id, rezim) values ('5e700000-0000-4000-8000-000000000001', 'zapnuto');
      insert into vysledek values ('insert ' || v_uid, 'prošlo');
    exception when insufficient_privilege then insert into vysledek values ('insert ' || v_uid, 'odmítnuto');
    end;
  end loop;
end $$;

-- Majitel aplikace: zapne servis A.
select testy.jako('c7000000-0000-4000-8000-000000000001');
select public.nastav_serverove_strankovani('5e700000-0000-4000-8000-000000000001', 'zapnuto') \g /dev/null

-- Admin zkusí přepsat existující řádek (update/delete).
select testy.jako('c7000000-0000-4000-8000-000000000003');
do $$
begin
  begin
    update public.serverove_strankovani set rezim = 'vypnuto' where service_id = '5e700000-0000-4000-8000-000000000001';
    insert into vysledek values ('update admin', 'prošlo');
  exception when insufficient_privilege then insert into vysledek values ('update admin', 'odmítnuto');
  end;
  begin
    delete from public.serverove_strankovani where service_id = '5e700000-0000-4000-8000-000000000001';
    insert into vysledek values ('delete admin', 'prošlo');
  exception when insufficient_privilege then insert into vysledek values ('delete admin', 'odmítnuto');
  end;
end $$;
insert into vysledek select 'admin čte', coalesce((select rezim from public.serverove_strankovani where service_id = '5e700000-0000-4000-8000-000000000001'), '-');

select testy.jako('c7000000-0000-4000-8000-000000000004');
insert into vysledek select 'cizí čte', coalesce((select rezim from public.serverove_strankovani where service_id = '5e700000-0000-4000-8000-000000000001'), '-');

-- Majitel aplikace: neznámý režim odmítne, vypnutí projde.
select testy.jako('c7000000-0000-4000-8000-000000000001');
do $$
begin
  perform public.nastav_serverove_strankovani('5e700000-0000-4000-8000-000000000001', 'vse');
  insert into vysledek values ('root neznámý režim', 'prošlo');
exception when invalid_parameter_value then insert into vysledek values ('root neznámý režim', 'odmítnuto');
end $$;
select public.nastav_serverove_strankovani('5e700000-0000-4000-8000-000000000001', 'vypnuto') \g /dev/null
insert into vysledek select 'po vypnutí', (select rezim from public.serverove_strankovani where service_id = '5e700000-0000-4000-8000-000000000001');

reset role;
set client_min_messages = notice;
select testy.rovno('odmítnuto', (select hodnota from vysledek where co = 'rpc c7000000-0000-4000-8000-000000000002'), 'vlastník servisu nemůže přepnout (RPC)');
select testy.rovno('odmítnuto', (select hodnota from vysledek where co = 'rpc c7000000-0000-4000-8000-000000000003'), 'admin servisu nemůže přepnout (RPC)');
select testy.rovno('odmítnuto', (select hodnota from vysledek where co = 'insert c7000000-0000-4000-8000-000000000002'), 'vlastník servisu nemůže zapsat přímo');
select testy.rovno('odmítnuto', (select hodnota from vysledek where co = 'insert c7000000-0000-4000-8000-000000000003'), 'admin servisu nemůže zapsat přímo');
select testy.rovno('odmítnuto', (select hodnota from vysledek where co = 'update admin'), 'admin nemůže změnit režim');
select testy.rovno('odmítnuto', (select hodnota from vysledek where co = 'delete admin'), 'admin nemůže smazat režim');
select testy.rovno('zapnuto', (select hodnota from vysledek where co = 'admin čte'), 'člen servisu režim čte');
select testy.rovno('-', (select hodnota from vysledek where co = 'cizí čte'), 'cizí servis režim nevidí');
select testy.rovno('odmítnuto', (select hodnota from vysledek where co = 'root neznámý režim'), 'neznámý režim se odmítne');
select testy.rovno('vypnuto', (select hodnota from vysledek where co = 'po vypnutí'), 'majitel aplikace vypne');
select testy.rovno(false, has_function_privilege('anon', 'public.nastav_serverove_strankovani(uuid,text)', 'execute'), 'anon RPC nevolá');
select testy.rovno(false, has_table_privilege('authenticated', 'public.serverove_strankovani', 'insert'), 'authenticated nemá insert');

rollback;
