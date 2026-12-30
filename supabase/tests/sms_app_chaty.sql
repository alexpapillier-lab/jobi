-- Chaty a zakázky v aplikaci Jobi SMS (migrace 20270311100000_sms_app_chaty.sql).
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
  ('00000000-0000-0000-0000-0000000007a1', 'app-majitel@example.com'),
  ('00000000-0000-0000-0000-0000000007a2', 'app-clen@example.com') on conflict do nothing;
insert into public.services (id, name) values
  ('a7000000-0000-0000-0000-000000000001', 'Servis App'), ('a7000000-0000-0000-0000-000000000002', 'Servis Cizí');
insert into public.service_memberships (service_id, user_id, role) values
  ('a7000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000007a1', 'owner'),
  ('a7000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000007a2', 'member');
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj)
select s, m, null, case m when 'members' then 5 when 'branches' then 5 when 'sms' then 5 end, 'rucne'
  from unnest(array['a7000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000002']::uuid[]) s, unnest(array['access', 'members', 'branches', 'sms']) m
  on conflict (service_id, module) do update set active = true, quota = excluded.quota, valid_until = null;
insert into public.branches (id, service_id, name) values
  ('a7000000-0000-0000-0000-0000000000b1', 'a7000000-0000-0000-0000-000000000001', 'Pobočka A'),
  ('a7000000-0000-0000-0000-0000000000b2', 'a7000000-0000-0000-0000-000000000001', 'Pobočka B');
insert into public.service_statuses (service_id, key, label, bg, is_final, order_index) values
  ('a7000000-0000-0000-0000-000000000001', 'oprava7', 'V opravě', '#ffaa00', false, 91), ('a7000000-0000-0000-0000-000000000001', 'hotovo7', 'Vydáno', '#00aa00', true, 92),
  ('a7000000-0000-0000-0000-000000000002', 'oprava7', 'V opravě', '#ffaa00', false, 91);
insert into public.tickets (id, service_id, code, title, status, customer_name, customer_phone, branch_id, location_branch_id, ukazka, deleted_at, created_at) values
  ('a7000000-0000-0000-0000-0000000000f1', 'a7000000-0000-0000-0000-000000000001', 'APP01', 'iPhone 13', 'oprava7', 'Jana Křížová', '601 000 701', 'a7000000-0000-0000-0000-0000000000b1', null, false, null, now() - interval '1 hour'),
  ('a7000000-0000-0000-0000-0000000000f2', 'a7000000-0000-0000-0000-000000000001', 'APP02', 'Galaxy S21', 'oprava7', 'Petr Beta', '+420601000702', 'a7000000-0000-0000-0000-0000000000b2', null, false, null, now() - interval '2 hours'),
  ('a7000000-0000-0000-0000-0000000000f3', 'a7000000-0000-0000-0000-000000000001', 'APP03', 'Přesunutá', 'oprava7', 'Karel Přesun', '601000703', 'a7000000-0000-0000-0000-0000000000b2', 'a7000000-0000-0000-0000-0000000000b1', false, null, now() - interval '3 hours'),
  ('a7000000-0000-0000-0000-0000000000f4', 'a7000000-0000-0000-0000-000000000001', 'APP04', 'Bez čísla', 'oprava7', 'Bez Čísla', null, 'a7000000-0000-0000-0000-0000000000b1', null, false, null, now() - interval '4 hours'),
  ('a7000000-0000-0000-0000-0000000000f5', 'a7000000-0000-0000-0000-000000000001', 'APP05', 'Smazaná', 'oprava7', 'Smazaná', '601000705', 'a7000000-0000-0000-0000-0000000000b1', null, false, now(), now()),
  ('a7000000-0000-0000-0000-0000000000f6', 'a7000000-0000-0000-0000-000000000001', 'APP06', 'Ukázka', 'oprava7', 'Ukázka', null, 'a7000000-0000-0000-0000-0000000000b1', null, true, null, now()),
  ('a7000000-0000-0000-0000-0000000000f7', 'a7000000-0000-0000-0000-000000000001', 'APP07', 'Hotová', 'hotovo7', 'Hotová', '601000707', 'a7000000-0000-0000-0000-0000000000b1', null, false, null, now()),
  ('a7000000-0000-0000-0000-0000000000f8', 'a7000000-0000-0000-0000-000000000001', 'APP08', 'Bez pobočky', 'oprava7', 'Bez Pobočky', '601000708', null, null, false, null, now() - interval '5 hours'),
  ('a7000000-0000-0000-0000-0000000000f9', 'a7000000-0000-0000-0000-000000000002', 'APP09', 'Cizí servis', 'oprava7', 'Cizí', '601000709', null, null, false, null, now());
insert into public.sms_conversations (id, service_id, ticket_id, customer_phone, nase_cislo) values
  ('a7000000-0000-0000-0000-0000000000c1', 'a7000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-0000000000f1', '+420601000701', null),
  ('a7000000-0000-0000-0000-0000000000c2', 'a7000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-0000000000f2', '+420601000702', null),
  ('a7000000-0000-0000-0000-0000000000c3', 'a7000000-0000-0000-0000-000000000001', null, '+420601000710', '+420601000792'),
  ('a7000000-0000-0000-0000-0000000000c4', 'a7000000-0000-0000-0000-000000000001', null, '+420601000711', '+420601000791'),
  ('a7000000-0000-0000-0000-0000000000c9', 'a7000000-0000-0000-0000-000000000002', 'a7000000-0000-0000-0000-0000000000f9', '+420601000709', null);
insert into public.sms_messages (conversation_id, direction, body, twilio_sid, sent_at, status)
select c.id, d.smer, d.txt || right(c.customer_phone, 1), 'app7_' || d.smer || right(c.id::text, 2), now() - d.pred - (right(c.customer_phone, 2) || ' seconds')::interval, d.st
  from public.sms_conversations c, (values ('outbound', 'Naše zpráva ', interval '3 hours', 'delivered'), ('inbound', 'Odpověď ', interval '2 hours', null)) d(smer, txt, pred, st)
 where c.id::text like 'a7000000%';

create temp table t (k text primary key, v text) on commit drop;
grant all on t to authenticated, anon;
create function pg_temp.jako(p_uid text) returns void language sql as
$$ select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', p_uid, true), set_config('request.jwt.claim.role', 'authenticated', true); $$;
create function pg_temp.k(p text) returns text language sql as $$ select v from t where k = p $$;
create function pg_temp.kody(p jsonb) returns text language sql as $$ select coalesce(string_agg(x ->> 'kod', ',' order by x ->> 'kod'), '') from jsonb_array_elements(p -> 'zakazky') x $$;
create function pg_temp.cisla(p jsonb) returns text language sql as $$ select coalesce(string_agg(right(x ->> 'telefon', 2), ',' order by x ->> 'telefon'), '') from jsonb_array_elements(p -> 'chaty') x $$;
create function pg_temp.chyba(p_sql text) returns text language plpgsql as $$ begin execute p_sql; return 'prošlo'; exception when others then return sqlstate; end $$;
create function pg_temp.klic(p_sql text) returns text language sql as $$ select pg_temp.chyba(format(p_sql, 'spatny-klic')) $$;

set local role authenticated;
select pg_temp.jako('00000000-0000-0000-0000-0000000007a1');
insert into t values ('kodS', public.sms_brana_zaloz('a7000000-0000-0000-0000-000000000001', '601000790')),
  ('kodA', public.sms_brana_zaloz('a7000000-0000-0000-0000-000000000001', '601000791', 'a7000000-0000-0000-0000-0000000000b1'));
set local role anon;
insert into t select 'servis', public.sms_brana_sparuj(pg_temp.k('kodS')) ->> 'klic';
insert into t select 'A', public.sms_brana_sparuj(pg_temp.k('kodA')) ->> 'klic';

-- Vypnutý přepínač: ani řádek, a telefon ví proč.
select testy.rovno('{"stav": "vypnuto"}'::jsonb, public.sms_app_chaty(pg_temp.k('servis')), 'vypnuto: chaty');
select testy.rovno('{"stav": "vypnuto"}'::jsonb, public.sms_app_zakazky(pg_temp.k('servis')), 'vypnuto: zakázky');
select testy.rovno('{"stav": "vypnuto"}'::jsonb, public.sms_app_vlakno(pg_temp.k('servis'), 'a7000000-0000-0000-0000-0000000000c1'), 'vypnuto: vlákno');
select public.sms_app_precteno(pg_temp.k('servis'), 'a7000000-0000-0000-0000-0000000000c1', now());
reset role;
select testy.rovno(1::bigint, (select count(*) from public.sms_messages where conversation_id = 'a7000000-0000-0000-0000-0000000000c1' and read_at is null and direction = 'inbound'), 'vypnuto: nic se nepřečte');
select testy.rovno('{"stav": "vypnuto"}'::jsonb, public.sms_app_prijemce(pg_temp.k('servis'), 'a7000000-0000-0000-0000-0000000000c1'), 'vypnuto: odeslání');

-- Přepínač mění jen majitel nebo správce.
set local role authenticated;
select pg_temp.jako('00000000-0000-0000-0000-0000000007a2');
select testy.rovno('42501', pg_temp.chyba($$select public.sms_app_nastav('a7000000-0000-0000-0000-000000000001', true)$$), 'člen nezapne');
select testy.rovno('42501', pg_temp.chyba($$select public.sms_app_nastaveni('a7000000-0000-0000-0000-000000000001')$$), 'člen nastavení nevidí');
select testy.rovno('42501', pg_temp.chyba($$insert into public.sms_app_nastaveni (service_id, cteni) values ('a7000000-0000-0000-0000-000000000001', true)$$), 'ani přímo do tabulky');
select pg_temp.jako('00000000-0000-0000-0000-0000000007a1');
select testy.rovno('42501', pg_temp.chyba($$select public.sms_app_nastav('a7000000-0000-0000-0000-000000000002', true)$$), 'cizí servis nezapne');
select testy.rovno('{"cteni": false}'::jsonb, public.sms_app_nastaveni('a7000000-0000-0000-0000-000000000001'), 'výchozí vypnuto');
select public.sms_app_nastav('a7000000-0000-0000-0000-000000000001', true);
select testy.rovno('{"cteni": true}'::jsonb, public.sms_app_nastaveni('a7000000-0000-0000-0000-000000000001'), 'zapnuto');

-- Bez klíče, s cizím klíčem a s pomocnými funkcemi nic.
set local role anon;
select testy.rovno('28000', pg_temp.klic('select public.sms_app_chaty(%L)'), 'špatný klíč: chaty');
select testy.rovno('28000', pg_temp.klic('select public.sms_app_zakazky(%L)'), 'špatný klíč: zakázky');
select testy.rovno('28000', pg_temp.klic($$select public.sms_app_vlakno(%L, 'a7000000-0000-0000-0000-0000000000c1')$$), 'špatný klíč: vlákno');
select testy.rovno('28000', pg_temp.klic($$select public.sms_app_precteno(%L, 'a7000000-0000-0000-0000-0000000000c1', now())$$), 'špatný klíč: přečtení');
select testy.rovno('28000', pg_temp.chyba('select public.sms_app_chaty(null)'), 'bez klíče');
select testy.rovno('42501', pg_temp.chyba($$select public.sms_app_prijemce('x', 'a7000000-0000-0000-0000-0000000000c1')$$), 'příjemce jen pro edge funkci');
select testy.rovno('42501', pg_temp.chyba('select * from public.sms_app_nastaveni'), 'tabulka není veřejná');

-- Telefon celého servisu: všechny pobočky, nic smazaného, ukázkového, hotového ani cizího.
select testy.rovno('APP01,APP02,APP03,APP04,APP08', pg_temp.kody(public.sms_app_zakazky(pg_temp.k('servis'))), 'servis: zakázky');
select testy.rovno('01,02,10,11', pg_temp.cisla(public.sms_app_chaty(pg_temp.k('servis'))), 'servis: chaty');
-- Telefon pobočky: její zakázky a ty, co na ní leží; konverzace bez zakázky jen na svém čísle.
select testy.rovno('APP01,APP03,APP04', pg_temp.kody(public.sms_app_zakazky(pg_temp.k('A'))), 'pobočka: zakázky');
select testy.rovno('01,11', pg_temp.cisla(public.sms_app_chaty(pg_temp.k('A'))), 'pobočka: chaty');
select testy.rovno('2', public.sms_app_chaty(pg_temp.k('A')) ->> 'neprectene', 'pobočka: počet nepřečtených');
select testy.rovno('nenalezeno', public.sms_app_vlakno(pg_temp.k('A'), 'a7000000-0000-0000-0000-0000000000c2') ->> 'stav', 'cizí pobočka: vlákno');
select testy.rovno('nenalezeno', public.sms_app_vlakno(pg_temp.k('A'), null, 'a7000000-0000-0000-0000-0000000000f2') ->> 'stav', 'cizí pobočka: zakázka');
select testy.rovno('nenalezeno', public.sms_app_vlakno(pg_temp.k('servis'), 'a7000000-0000-0000-0000-0000000000c9') ->> 'stav', 'cizí servis: vlákno');
select testy.rovno('nenalezeno', public.sms_app_vlakno(pg_temp.k('servis'), null, 'a7000000-0000-0000-0000-0000000000f9') ->> 'stav', 'cizí servis: zakázka');
select testy.rovno('nenalezeno', public.sms_app_vlakno(pg_temp.k('servis'), null, u::uuid) ->> 'stav', 'nedostupná zakázka ' || u)
  from unnest(array['a7000000-0000-0000-0000-0000000000f4', 'a7000000-0000-0000-0000-0000000000f5', 'a7000000-0000-0000-0000-0000000000f6']) u;
select public.sms_app_precteno(pg_temp.k('A'), 'a7000000-0000-0000-0000-0000000000c2', now());

-- Jen potřebné sloupce.
select testy.rovno('barva,hotova,id,kdy,kod,stav,telefon,zakaznik,zarizeni', (select string_agg(k, ',' order by k) from jsonb_object_keys(public.sms_app_zakazky(pg_temp.k('A')) #> '{zakazky,0}') k), 'sloupce zakázky');
select testy.rovno('+420601000701|iPhone 13|V opravě|#ffaa00', (select concat_ws('|', x ->> 'telefon', x ->> 'zarizeni', x ->> 'stav', x ->> 'barva') from jsonb_array_elements(public.sms_app_zakazky(pg_temp.k('A')) -> 'zakazky') x where x ->> 'kod' = 'APP01'), 'obsah zakázky');
select testy.rovno(true, (select x -> 'telefon' = 'null'::jsonb from jsonb_array_elements(public.sms_app_zakazky(pg_temp.k('A')) -> 'zakazky') x where x ->> 'kod' = 'APP04'), 'bez čísla');
select testy.rovno('APP01|Odpověď 1|1|false', (select concat_ws('|', x #>> '{zakazka,kod}', x ->> 'text', x ->> 'neprectene', x ->> 'moje') from jsonb_array_elements(public.sms_app_chaty(pg_temp.k('A')) -> 'chaty') x where x ->> 'telefon' like '%701'), 'řádek chatu');

-- Hledání a stránky.
select testy.rovno('APP01', pg_temp.kody(public.sms_app_zakazky(pg_temp.k('servis'), 'krizova')), 'hledání bez diakritiky');
select testy.rovno('APP02', pg_temp.kody(public.sms_app_zakazky(pg_temp.k('servis'), '601 000 702')), 'hledání podle čísla');
select testy.rovno('', pg_temp.kody(public.sms_app_zakazky(pg_temp.k('A'), 'APP02')), 'hledání neobejde pobočku');
select testy.rovno('02', pg_temp.cisla(public.sms_app_chaty(pg_temp.k('servis'), 'app02')), 'chat podle zakázky');
select testy.rovno('', pg_temp.cisla(public.sms_app_chaty(pg_temp.k('servis'), '%')), 'zástupný znak nic neznamená');
do $$ declare v jsonb; v_kdy timestamptz; v_id uuid; v_vse text := ''; n int := 0; begin
  loop
    v := public.sms_app_zakazky(pg_temp.k('servis'), null, v_kdy, v_id, 2); n := n + 1;
    v_vse := v_vse || pg_temp.kody(v) || ';';
    exit when not (v ->> 'dalsi')::boolean or n > 9;
    v_kdy := (v #>> '{zakazky,-1,kdy}')::timestamptz; v_id := (v #>> '{zakazky,-1,id}')::uuid;
  end loop;
  perform testy.rovno('APP01,APP02;APP03,APP04;APP08;', v_vse, 'stránky zakázek');
  v := public.sms_app_vlakno(pg_temp.k('A'), 'a7000000-0000-0000-0000-0000000000c1', null, null, null, 1);
  perform testy.rovno('Odpověď 1 true', (v #>> '{zpravy,0,text}') || ' ' || (v ->> 'dalsi'), 'nejnovější zpráva');
  v := public.sms_app_vlakno(pg_temp.k('A'), 'a7000000-0000-0000-0000-0000000000c1', null, (v #>> '{zpravy,0,kdy}')::timestamptz, (v #>> '{zpravy,0,id}')::uuid, 1);
  perform testy.rovno('Naše zpráva 1 delivered false', (v #>> '{zpravy,0,text}') || ' ' || (v #>> '{zpravy,0,stav}') || ' ' || (v ->> 'dalsi'), 'starší zpráva');
end $$;

-- Vlákno zakázky bez konverzace a zakázky, jejíž zákazník píše jiné pobočce.
select testy.rovno('ok||+420601000703|APP03|bez_souhlasu', (select concat_ws('|', v ->> 'stav', coalesce(v ->> 'id', ''), v ->> 'telefon', v #>> '{zakazka,kod}', v ->> 'duvod') from public.sms_app_vlakno(pg_temp.k('A'), null, 'a7000000-0000-0000-0000-0000000000f3') v), 'nová konverzace');
select testy.rovno('true', public.sms_app_vlakno(pg_temp.k('A'), 'a7000000-0000-0000-0000-0000000000c1') ->> 'smi_psat', 'odpověď do 24 h i bez souhlasu');
reset role;
update public.tickets set customer_phone = '601000702' where id = 'a7000000-0000-0000-0000-0000000000f4';
select testy.rovno('cizi', public.sms_app_prijemce(pg_temp.k('A'), null, 'a7000000-0000-0000-0000-0000000000f4') ->> 'stav', 'konverzace jiné pobočky');
select testy.rovno('nenalezeno', public.sms_app_prijemce(pg_temp.k('A'), 'a7000000-0000-0000-0000-0000000000c2') ->> 'stav', 'odeslání do cizí pobočky');
select testy.rovno('a7000000-0000-0000-0000-000000000001|+420601000701|a7000000-0000-0000-0000-0000000000f1',
  (select concat_ws('|', v ->> 'service_id', v ->> 'telefon', v ->> 'ticket_id') from public.sms_app_prijemce(pg_temp.k('A'), 'a7000000-0000-0000-0000-0000000000c1') v), 'příjemce z databáze');
select testy.rovno(1::bigint, (select count(*) from public.sms_messages where conversation_id = 'a7000000-0000-0000-0000-0000000000c2' and read_at is null and direction = 'inbound'), 'cizí pobočka nepřečte');
set local role anon;
select public.sms_app_precteno(pg_temp.k('A'), 'a7000000-0000-0000-0000-0000000000c1', now() - interval '1 day');
select testy.rovno('2', public.sms_app_chaty(pg_temp.k('A')) ->> 'neprectene', 'novější zpráva zůstane nepřečtená');
select public.sms_app_precteno(pg_temp.k('A'), 'a7000000-0000-0000-0000-0000000000c1', now());
select testy.rovno('1', public.sms_app_chaty(pg_temp.k('A')) ->> 'neprectene', 'přečteno');
reset role;

-- Archiv: v seznamu ne, hledáním ano.
update public.sms_conversations set archived = true where id = 'a7000000-0000-0000-0000-0000000000c1';
set local role anon;
select testy.rovno('11', pg_temp.cisla(public.sms_app_chaty(pg_temp.k('A'))), 'archiv není v seznamu');
select testy.rovno('01', pg_temp.cisla(public.sms_app_chaty(pg_temp.k('A'), 'jana')), 'archiv jde najít');
reset role;

-- Servis bez platného přístupu: žádná data, vypnout jde dál.
update public.service_entitlements set active = false where service_id = 'a7000000-0000-0000-0000-000000000001' and module = 'access';
select testy.rovno('{"stav": "zamceno"}'::jsonb, public.sms_app_chaty(pg_temp.k('servis')), 'zamčený servis');
set local role authenticated;
select testy.rovno('42501', pg_temp.chyba($$select public.sms_app_nastav('a7000000-0000-0000-0000-000000000001', true)$$), 'zamčený servis nezapne');
select public.sms_app_nastav('a7000000-0000-0000-0000-000000000001', false);
reset role;
update public.service_entitlements set active = true where service_id = 'a7000000-0000-0000-0000-000000000001' and module = 'access';
select testy.rovno('{"stav": "vypnuto"}'::jsonb, public.sms_app_chaty(pg_temp.k('servis')), 'vypnutí platí hned');

-- Zrušené párování: konec hned, i se zapnutým přepínačem. Druhý telefon běží dál.
set local role authenticated;
select public.sms_app_nastav('a7000000-0000-0000-0000-000000000001', true);
select public.sms_brana_odpoj('a7000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-0000000000b1');
reset role;
select testy.rovno('28000', pg_temp.chyba(format('select public.sms_app_chaty(%L)', pg_temp.k('A'))), 'odpojený: chaty');
select testy.rovno('28000', pg_temp.chyba(format('select public.sms_app_zakazky(%L)', pg_temp.k('A'))), 'odpojený: zakázky');
select testy.rovno('28000', pg_temp.chyba(format($$select public.sms_app_prijemce(%L, 'a7000000-0000-0000-0000-0000000000c1')$$, pg_temp.k('A'))), 'odpojený: odeslání');
select testy.rovno('ok', public.sms_app_chaty(pg_temp.k('servis')) ->> 'stav', 'druhý telefon');
rollback;
\echo OK chaty a zakázky v aplikaci Jobi SMS
