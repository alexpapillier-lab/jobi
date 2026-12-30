-- Jména volajících a poznámka po hovoru (migrace 20270312100000_sms_volajici.sql).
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
end $$;
grant execute on all functions in schema testy to authenticated, anon;

begin;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000006a1', 'vol-majitel@example.com'),
  ('00000000-0000-0000-0000-0000000006a2', 'vol-cizi@example.com'),
  ('00000000-0000-0000-0000-0000000006a3', 'vol-clen@example.com') on conflict do nothing;
insert into public.services (id, name) values
  ('a6000000-0000-0000-0000-000000000001', 'Servis Volající'), ('a6000000-0000-0000-0000-000000000002', 'Servis Cizí');
insert into public.service_memberships (service_id, user_id, role) values
  ('a6000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000006a1', 'owner'),
  ('a6000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000006a2', 'owner'),
  ('a6000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000006a3', 'member');
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj)
select 'a6000000-0000-0000-0000-000000000001', m, null, case m when 'sms' then 1 when 'branches' then 5 when 'members' then 5 end, 'rucne' from unnest(array['access', 'members', 'sms', 'branches']) m
  on conflict (service_id, module) do update set active = true, quota = excluded.quota, valid_until = null;
insert into public.service_statuses (service_id, key, label, order_index, is_final) values
  ('a6000000-0000-0000-0000-000000000001', 'received', 'Přijato', 1, false), ('a6000000-0000-0000-0000-000000000001', 'ready', 'Připraveno', 2, false),
  ('a6000000-0000-0000-0000-000000000001', 'issued', 'Vydáno', 3, true),
  ('a6000000-0000-0000-0000-000000000002', 'received', 'Přijato', 1, false)
  on conflict (service_id, key) do update set label = excluded.label, is_final = excluded.is_final;
insert into public.branches (id, service_id, name) values
  ('a6000000-0000-0000-0000-0000000000b1', 'a6000000-0000-0000-0000-000000000001', 'Pobočka A'), ('a6000000-0000-0000-0000-0000000000b2', 'a6000000-0000-0000-0000-000000000001', 'Pobočka B');
insert into public.tickets (id, service_id, branch_id, title, device_label, status, customer_name, customer_phone, created_at) values
  ('a6000000-0000-0000-0000-0000000000f1', 'a6000000-0000-0000-0000-000000000001', 'a6000000-0000-0000-0000-0000000000b1', 'iPhone 13', 'iPhone 13', 'ready', 'Jan Zkušební', '+420601000601', now() - interval '1 day'),
  ('a6000000-0000-0000-0000-0000000000f2', 'a6000000-0000-0000-0000-000000000001', 'a6000000-0000-0000-0000-0000000000b1', 'iPad', 'iPad', 'received', 'Jan Zkušební', '601 000 601', now() - interval '2 days'),
  ('a6000000-0000-0000-0000-0000000000f3', 'a6000000-0000-0000-0000-000000000001', 'a6000000-0000-0000-0000-0000000000b2', 'Galaxy', 'Galaxy', 'received', 'Eva Zkušební', '601000600', now()),
  ('a6000000-0000-0000-0000-0000000000f4', 'a6000000-0000-0000-0000-000000000001', 'a6000000-0000-0000-0000-0000000000b1', 'Stará', 'Stará', 'issued', 'Dávno Vydaný', '+420601000604', now() - interval '90 days'),
  ('a6000000-0000-0000-0000-0000000000f5', 'a6000000-0000-0000-0000-000000000001', 'a6000000-0000-0000-0000-0000000000b1', 'Nedávná', 'Nedávná', 'issued', 'Nedávno Vydaný', '+420601000605', now() - interval '20 days'),
  ('a6000000-0000-0000-0000-0000000000f6', 'a6000000-0000-0000-0000-000000000001', 'a6000000-0000-0000-0000-0000000000b1', 'Bez čísla', 'Bez čísla', 'received', 'Bez Čísla', null, now()),
  ('a6000000-0000-0000-0000-0000000000f7', 'a6000000-0000-0000-0000-000000000001', 'a6000000-0000-0000-0000-0000000000b1', 'Smazaná', 'Smazaná', 'received', 'Smazaný', '+420601000607', now()),
  ('a6000000-0000-0000-0000-0000000000f9', 'a6000000-0000-0000-0000-000000000002', null, 'Cizí', 'Cizí', 'received', 'Cizí Zákazník', '+420601000609', now());
update public.tickets set completed_at = now() - interval '80 days' where id = 'a6000000-0000-0000-0000-0000000000f4';
update public.tickets set completed_at = now() - interval '3 days' where id = 'a6000000-0000-0000-0000-0000000000f5';
update public.tickets set deleted_at = now() where id = 'a6000000-0000-0000-0000-0000000000f7';
-- Ukázková zakázka telefon mít nesmí (hlídá tickets_ukazka_ochrana), proto tu není.

create temp table t (k text primary key, v text) on commit drop;
grant all on t to authenticated, anon;
create function pg_temp.jako(p_uid text) returns void language sql as
$$ select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', p_uid, true), set_config('request.jwt.claim.role', 'authenticated', true); $$;
create function pg_temp.volajici(p_k text default 'servis', p_otisk text default null, p_pocet int default 0) returns jsonb language sql as
$$ select public.sms_brana_volajici((select v from t where k = p_k), p_otisk, true, p_pocet) $$;
create function pg_temp.cisla(p_k text) returns text language sql as
$$ select coalesce(string_agg(right(x ->> 'telefon', 3), ',' order by n), '') from jsonb_array_elements(pg_temp.volajici(p_k) -> 'zakaznici') with ordinality e(x, n) $$;
create function pg_temp.poznamka(p_k text, p_ticket text, p_id uuid default gen_random_uuid(), p_text text default 'Přijde zítra') returns text language sql as
$$ select public.sms_brana_poznamka((select v from t where k = p_k), p_id, p_ticket::uuid, p_text, '2026-12-30 13:05:00+00', now()) $$;

-- Telefon celého servisu a telefon pobočky A.
set local role authenticated;
select pg_temp.jako('00000000-0000-0000-0000-0000000006a1');
insert into t values ('kod1', public.sms_brana_zaloz('a6000000-0000-0000-0000-000000000001', '601000691'));
insert into t values ('kod2', public.sms_brana_zaloz('a6000000-0000-0000-0000-000000000001', '601000692', 'a6000000-0000-0000-0000-0000000000b1'));
set local role anon;
insert into t select 'servis', public.sms_brana_sparuj(v) ->> 'klic' from t where k = 'kod1';
insert into t select 'pobocka', public.sms_brana_sparuj(v) ->> 'klic' from t where k = 'kod2';

-- Výchozí stav: vypnuto, žádná data, žádné poznámky.
select testy.rovno('{"zapnuto": false}'::jsonb, pg_temp.volajici(), 'výchozí stav nic nevydá');
select testy.rovno('vypnuto', pg_temp.poznamka('servis', 'a6000000-0000-0000-0000-0000000000f1'), 'vypnutý přepínač poznámku nepřijme');
do $$ begin
  perform public.sms_volajici_uloz('a6000000-0000-0000-0000-000000000001', true); raise exception 'FAIL: anon smí zapnout';
exception when insufficient_privilege then null; end $$;

set local role authenticated;
select testy.rovno('false', public.sms_volajici_nastaveni('a6000000-0000-0000-0000-000000000001') ->> 'zapnuto', 'web: výchozí vypnuto');
do $$ declare u text; begin
  foreach u in array array['00000000-0000-0000-0000-0000000006a2', '00000000-0000-0000-0000-0000000006a3'] loop
    perform pg_temp.jako(u);
    begin perform public.sms_volajici_uloz('a6000000-0000-0000-0000-000000000001', true); raise exception 'FAIL: % smí zapnout', u; exception when insufficient_privilege then null; end;
    begin perform public.sms_volajici_nastaveni('a6000000-0000-0000-0000-000000000001'); raise exception 'FAIL: % smí číst', u; exception when insufficient_privilege then null; end;
  end loop;
end $$;
select pg_temp.jako('00000000-0000-0000-0000-0000000006a1');
select public.sms_volajici_uloz('a6000000-0000-0000-0000-000000000001', true);

-- Obsah: vzestupně, bez duplicit, jen vlastní servis a pobočka.
set local role anon;
select testy.rovno('600,601,605', pg_temp.cisla('servis'), 'telefon servisu: aktivní a nedávno vydané, vzestupně');
select testy.rovno('+420601000600', pg_temp.volajici('servis') #>> '{zakaznici,0,telefon}', 'číslo bez předvolby dostane +420');
select testy.rovno('601,605', pg_temp.cisla('pobocka'), 'telefon pobočky jen své zakázky');
select testy.rovno('Jan Zkušební – iPhone 13, připraveno (+1)', pg_temp.volajici('pobocka') #>> '{zakaznici,0,popis}', 'popisek');
select testy.rovno(2, jsonb_array_length(pg_temp.volajici('pobocka') #> '{zakaznici,0,zakazky}'), 'obě zakázky na výběr');
select testy.rovno(0::bigint, (select count(*) from jsonb_object_keys(pg_temp.volajici('pobocka') #> '{zakaznici,0}') k where k not in ('telefon', 'popis', 'zakazky')), 'jen nutná pole');
insert into t select 'otisk', pg_temp.volajici() ->> 'otisk';
select testy.rovno(false, pg_temp.volajici('servis', (select v from t where k = 'otisk'), 3) ? 'zakaznici', 'beze změny se seznam neposílá znovu');
do $$ begin
  perform public.sms_brana_volajici('spatny-klic-spatny-klic-spatny-klic-spatny-klic'); raise exception 'FAIL: cizí klíč prošel';
exception when sqlstate '28000' then null; end $$;

-- Poznámka: jednou, interně, jen k dostupné zakázce.
select testy.rovno('ok', pg_temp.poznamka('pobocka', 'a6000000-0000-0000-0000-0000000000f1', 'a6000000-0000-0000-0000-0000000000c1'), 'poznámka se uloží');
select testy.rovno('ok', pg_temp.poznamka('pobocka', 'a6000000-0000-0000-0000-0000000000f1', 'a6000000-0000-0000-0000-0000000000c1'), 'opakované odeslání je v pořádku');
select testy.rovno('neni', pg_temp.poznamka('pobocka', 'a6000000-0000-0000-0000-0000000000f2', 'a6000000-0000-0000-0000-0000000000c1'), 'id jiné poznámky se nepřepíše');
select testy.rovno('neni', pg_temp.poznamka('pobocka', 'a6000000-0000-0000-0000-0000000000f3'), 'zakázka cizí pobočky');
select testy.rovno('ok', pg_temp.poznamka('servis', 'a6000000-0000-0000-0000-0000000000f3'), 'telefon servisu smí na všechny pobočky');
select testy.rovno('neni', pg_temp.poznamka('servis', 'a6000000-0000-0000-0000-0000000000f9'), 'zakázka cizího servisu');
select testy.rovno('neni', pg_temp.poznamka('servis', 'a6000000-0000-0000-0000-0000000000f7'), 'smazaná zakázka');
do $$ declare x text; begin
  foreach x in array array['', '   ', repeat('a', 1001)] loop
    begin perform pg_temp.poznamka('servis', 'a6000000-0000-0000-0000-0000000000f1', gen_random_uuid(), x); raise exception 'FAIL: špatná délka prošla'; exception when sqlstate '22023' then null; end;
  end loop;
end $$;
reset role;
select testy.rovno(1::bigint, (select count(*) from public.ticket_comments where ticket_id = 'a6000000-0000-0000-0000-0000000000f1'), 'komentář je jen jeden');
select testy.rovno('Telefon servisu|Po hovoru 30. 12. 2026 14:05: Přijde zítra|t', (select concat_ws('|', author, content, author_id is null) from public.ticket_comments where id = 'a6000000-0000-0000-0000-0000000000c1'), 'autor, čas hovoru a text');

-- Web vidí, co telefon hlásí; po vypnutí se nic nevydá.
set local role authenticated;
select testy.rovno(2, jsonb_array_length(public.sms_volajici_nastaveni('a6000000-0000-0000-0000-000000000001') -> 'telefony'), 'web vidí oba telefony');
select public.sms_volajici_uloz('a6000000-0000-0000-0000-000000000001', false);
set local role anon;
select testy.rovno('{"zapnuto": false}'::jsonb, pg_temp.volajici(), 'po vypnutí se nic nevydá');
select testy.rovno('vypnuto', pg_temp.poznamka('servis', 'a6000000-0000-0000-0000-0000000000f1'), 'po vypnutí se poznámka nepřijme');

-- Budík: náhrada za pg_net zapisuje, co by odešlo (lokální databáze pg_net nemá).
reset role;
create temp table budiky (telo jsonb) on commit drop;
create schema if not exists net;
create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
returns bigint language plpgsql as $$ begin insert into pg_temp.budiky values (body); return 1; end $$;
create or replace function public.automations_cron_secret() returns text language sql security definer set search_path = public as $$ select 'zkusebni'::text $$;
-- _sms_brana_probud bez rozšíření pg_net nic nedělá, proto má tady náhradu taky.
create or replace function public._sms_brana_probud(p_brana uuid, p_druh text) returns void language sql security definer set search_path = public as $$ insert into pg_temp.budiky values (jsonb_build_object('druh', p_druh)) $$;
update public.sms_brany set rezim = 'server', push_token = repeat('ab', 32) where service_id = 'a6000000-0000-0000-0000-000000000001' and branch_id is not null;

-- Zrušené párování: klíč přestane platit okamžitě.
set local role authenticated;
select public.sms_volajici_uloz('a6000000-0000-0000-0000-000000000001', true);
select public.sms_brana_odpoj('a6000000-0000-0000-0000-000000000001', 'a6000000-0000-0000-0000-0000000000b1');
set local role anon;
do $$ begin
  perform pg_temp.volajici('pobocka'); raise exception 'FAIL: odpojený telefon čte zákazníky';
exception when sqlstate '28000' then null; end $$;
do $$ begin
  perform pg_temp.poznamka('pobocka', 'a6000000-0000-0000-0000-0000000000f1'); raise exception 'FAIL: odpojený telefon píše poznámky';
exception when sqlstate '28000' then null; end $$;
reset role;
select testy.rovno('kontrola,odpojeno', (select string_agg(telo ->> 'druh', ',') from budiky), 'zapnutí i odpojení telefon probudí');
select testy.rovno(repeat('ab', 32), (select telo ->> 'push_token' from budiky where telo ->> 'druh' = 'odpojeno'), 'odpojený telefon se budí svou adresou');
select testy.rovno(1::bigint, (select count(*) from public.sms_volajici_telefony), 'hlášení odpojeného telefonu zmizelo');
do $$ begin
  set local role authenticated;
  perform 1 from public.sms_volajici_nastaveni; raise exception 'FAIL: tabulka je čitelná přímo';
exception when insufficient_privilege then null; end $$;
rollback;
