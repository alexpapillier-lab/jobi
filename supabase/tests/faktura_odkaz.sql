-- Odkaz na fakturu pro zákazníka (migrace 20270309100000_faktura_odkaz.sql).
-- Běží proti LOKÁLNÍ databázi, nikdy proti produkci. Vše končí ROLLBACK.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;
create schema if not exists testy;
grant usage on schema testy to authenticated, anon;
create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text)
returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je; end if;
  raise notice 'ok  %', p_popis;
end $$;
create or replace function testy.chyba(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;
create or replace function testy.prihlas(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal1')::text, true),
         set_config('request.jwt.claim.sub', p_uid::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true);
$$;
grant execute on all functions in schema testy to authenticated, anon;
set client_min_messages = notice;

begin;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000f0d01', 'odkaz-vlastnik@example.com'),
  ('00000000-0000-0000-0000-0000000f0d02', 'odkaz-clen@example.com'),
  ('00000000-0000-0000-0000-0000000f0d03', 'odkaz-cizi@example.com') on conflict do nothing;
set local session_replication_role = replica;
insert into public.services (id, name, active) values
  ('f0d00000-0000-4000-8000-00000000000a', 'Servis Odkaz', true),
  ('f0d00000-0000-4000-8000-00000000000b', 'Servis Cizí', true);
insert into public.service_entitlements (service_id, module, zdroj)
select s, m, 'rucne' from unnest(array['f0d00000-0000-4000-8000-00000000000a', 'f0d00000-0000-4000-8000-00000000000b']::uuid[]) s, unnest(array['access', 'members', 'invoices']) m;
insert into public.service_memberships (service_id, user_id, role, capabilities) values
  ('f0d00000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000f0d01', 'owner', '{}'),
  ('f0d00000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000f0d02', 'member', '{"can_manage_invoices": false}'),
  ('f0d00000-0000-4000-8000-00000000000b', '00000000-0000-0000-0000-0000000f0d03', 'owner', '{}');
insert into public.invoices (id, service_id, number, status, total, deleted_at) values
  ('f0d00000-0000-4000-8000-0000000000e1', 'f0d00000-0000-4000-8000-00000000000a', 'O-1', 'draft', 100, null),
  ('f0d00000-0000-4000-8000-0000000000e2', 'f0d00000-0000-4000-8000-00000000000a', 'O-2', 'issued', 200, null),
  ('f0d00000-0000-4000-8000-0000000000e3', 'f0d00000-0000-4000-8000-00000000000a', 'O-3', 'paid', 300, null),
  ('f0d00000-0000-4000-8000-0000000000e4', 'f0d00000-0000-4000-8000-00000000000a', 'O-4', 'cancelled', 400, null),
  ('f0d00000-0000-4000-8000-0000000000e5', 'f0d00000-0000-4000-8000-00000000000a', 'O-5', 'issued', 500, now());
set local session_replication_role = origin;

create temp table t (k text primary key, v text) on commit drop;
grant all on t to authenticated, anon;

-- 1) Kdo a k čemu smí odkaz vytvořit
set local role anon;
select testy.rovno(true, testy.chyba($$select public.faktura_odkaz_vytvor('f0d00000-0000-4000-8000-0000000000e2')$$) like 'permission denied%', 'nepřihlášený odkaz nevytvoří');
select testy.rovno(true, testy.chyba($$select * from public.faktura_odkaz_otevri('x')$$) like 'permission denied%', 'otevření volá jen edge funkce');
select testy.rovno(true, testy.chyba($$select * from public.faktura_odkazy$$) like 'permission denied%', 'tabulka je zavřená');
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000f0d03');
select testy.rovno('Faktura nenalezena.', testy.chyba($$select public.faktura_odkaz_vytvor('f0d00000-0000-4000-8000-0000000000e2')$$), 'cizí faktura');
select testy.rovno('Faktura nenalezena.', testy.chyba($$select public.faktura_odkaz_vytvor('f0d00000-0000-4000-8000-0000000000ff')$$), 'neexistující faktura vypadá stejně');
select testy.rovno('Faktura nenalezena.', testy.chyba($$select public.faktura_odkaz_zrus('f0d00000-0000-4000-8000-0000000000e2')$$), 'cizí odkaz nezruší');
select testy.rovno('Faktura nenalezena.', testy.chyba($$select public.faktura_odkaz_stav('f0d00000-0000-4000-8000-0000000000e2')$$), 'cizí stav nepřečte');
select testy.rovno(true, testy.chyba($$select * from public.faktura_odkazy$$) like 'permission denied%', 'ani člen tabulku nečte');
select testy.prihlas('00000000-0000-0000-0000-0000000f0d02');
select testy.rovno(true, testy.chyba($$select public.faktura_odkaz_vytvor('f0d00000-0000-4000-8000-0000000000e1')$$) like 'Koncept%', 'koncept ne');
select testy.rovno(true, testy.chyba($$select public.faktura_odkaz_vytvor('f0d00000-0000-4000-8000-0000000000e4')$$) like 'Stornovanou%', 'stornovaná ne');
select testy.rovno('Faktura nenalezena.', testy.chyba($$select public.faktura_odkaz_vytvor('f0d00000-0000-4000-8000-0000000000e5')$$), 'smazaná ne');
insert into t select 'issued', public.faktura_odkaz_vytvor('f0d00000-0000-4000-8000-0000000000e2') ->> 'token';
insert into t select 'paid', public.faktura_odkaz_vytvor('f0d00000-0000-4000-8000-0000000000e3') ->> 'token';
select testy.rovno(true, (select v ~ '^[0-9a-f]{32}$' from t where k = 'issued'), 'token má 128 bitů');
reset role;

-- 2) V databázi je jen otisk
select testy.rovno(0::bigint, (select count(*) from public.faktura_odkazy o, t where o::text like '%' || t.v || '%'), 'token se neukládá');

-- 3) Otevření
select testy.rovno('f0d00000-0000-4000-8000-0000000000e2'::uuid, (select o.invoice_id from t, public.faktura_odkaz_otevri(t.v) o where k = 'issued'), 'vystavená');
select testy.rovno('f0d00000-0000-4000-8000-0000000000e3'::uuid, (select o.invoice_id from t, public.faktura_odkaz_otevri(t.v) o where k = 'paid'), 'zaplacená');
select testy.rovno(0::bigint, (select count(*) from public.faktura_odkaz_otevri(repeat('0', 32))), 'vymyšlený token');
select testy.rovno(0::bigint, (select count(*) from public.faktura_odkaz_otevri(null)), 'prázdný token');
set local session_replication_role = replica;
update public.invoices set status = 'draft' where number = 'O-2';
select testy.rovno(0::bigint, (select count(*) from t, public.faktura_odkaz_otevri(t.v) o where k = 'issued'), 'koncept se neukáže');
update public.invoices set status = 'cancelled' where number = 'O-2';
select testy.rovno(1::bigint, (select count(*) from t, public.faktura_odkaz_otevri(t.v) o where k = 'issued'), 'stornovaná se otevře (stránka ukáže STORNO)');
update public.invoices set status = 'issued', deleted_at = now() where number = 'O-2';
select testy.rovno(0::bigint, (select count(*) from t, public.faktura_odkaz_otevri(t.v) o where k = 'issued'), 'smazaná se neukáže');
update public.invoices set deleted_at = null where number = 'O-2';
set local session_replication_role = origin;
update public.faktura_odkazy set plati_do = now() - interval '1 second' where invoice_id = 'f0d00000-0000-4000-8000-0000000000e3';
select testy.rovno(0::bigint, (select count(*) from t, public.faktura_odkaz_otevri(t.v) o where k = 'paid'), 'prošlý odkaz');

-- 4) Strop pěti platných, stav a zrušení
set local role authenticated;
select testy.prihlas('00000000-0000-0000-0000-0000000f0d02');
select count(public.faktura_odkaz_vytvor('f0d00000-0000-4000-8000-0000000000e2')) from generate_series(1, 7);
select testy.rovno('5', public.faktura_odkaz_stav('f0d00000-0000-4000-8000-0000000000e2') ->> 'platnych', 'nejvýš pět platných odkazů');
select testy.rovno('0', public.faktura_odkaz_stav('f0d00000-0000-4000-8000-0000000000e3') ->> 'platnych', 'prošlý se nepočítá');
select testy.rovno(5, public.faktura_odkaz_zrus('f0d00000-0000-4000-8000-0000000000e2'), 'zrušení');
select testy.rovno(0, public.faktura_odkaz_zrus('f0d00000-0000-4000-8000-0000000000e2'), 'podruhé není co');
reset role;
select testy.rovno(0::bigint, (select count(*) from t, public.faktura_odkaz_otevri(t.v) o where k = 'issued'), 'zrušený odkaz neplatí');
select testy.rovno(1::bigint, (select count(*) from public.invoice_events where invoice_id = 'f0d00000-0000-4000-8000-0000000000e2' and type = 'link_revoked'), 'zrušení je v historii');

-- 5) Servis jen pro čtení a bez modulu Faktury
insert into t select 'zamek', null;
set local session_replication_role = replica;
insert into public.faktura_odkazy (service_id, invoice_id, token_otisk, plati_do) values
  ('f0d00000-0000-4000-8000-00000000000a', 'f0d00000-0000-4000-8000-0000000000e2', repeat('a', 64), now() + interval '1 day');
update public.service_entitlements set active = false where service_id = 'f0d00000-0000-4000-8000-00000000000a' and module = 'invoices';
set local session_replication_role = origin;
set local role authenticated;
select testy.rovno(true, testy.chyba($$select public.faktura_odkaz_vytvor('f0d00000-0000-4000-8000-0000000000e2')$$) like 'Modul Faktury%', 'bez modulu ne');
reset role;
set local session_replication_role = replica;
update public.service_entitlements set active = false where service_id = 'f0d00000-0000-4000-8000-00000000000a';
set local session_replication_role = origin;
set local role authenticated;
select testy.rovno(true, testy.chyba($$select public.faktura_odkaz_vytvor('f0d00000-0000-4000-8000-0000000000e2')$$) like 'Servis je teď jen pro čtení%', 'zamčený servis ne');
select testy.rovno(1, public.faktura_odkaz_zrus('f0d00000-0000-4000-8000-0000000000e2'), 'zrušit jde i v zamčeném servisu');
reset role;
rollback;
