-- SMS přes vlastní iPhone servisu (migrace 20270226100000_sms_iphone_brana.sql).
-- Běží proti LOKÁLNÍ databázi, nikdy proti produkci. Vše končí ROLLBACK.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;
create schema if not exists testy;
grant usage on schema testy to authenticated, anon;
create or replace function testy.ma_selhat(p_sql text, p_vzor text, p_popis text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm not ilike '%' || p_vzor || '%' then
      raise exception 'FAIL %: čekal jsem chybu „%“, přišla „%“', p_popis, p_vzor, sqlerrm;
    end if;
    return;
  end;
  raise exception 'FAIL %: mělo selhat, prošlo (%).', p_popis, p_sql;
end $$;
create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text)
returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je; end if;
end $$;
grant execute on all functions in schema testy to authenticated, anon;

begin;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000001a1', 'brana-majitel@example.com'),
  ('00000000-0000-0000-0000-0000000001a2', 'brana-clen@example.com') on conflict do nothing;
insert into public.services (id, name) values
  ('a1000000-0000-0000-0000-000000000001', 'Servis Brána'),
  ('a2000000-0000-0000-0000-000000000001', 'Servis Cizí');
insert into public.service_memberships (service_id, user_id, role) values
  ('a1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000001a1', 'owner'),
  ('a2000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000001a1', 'owner'),
  ('a1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000001a2', 'member');
insert into public.service_entitlements (service_id, module, active, quota) values
  ('a1000000-0000-0000-0000-000000000001', 'sms', true, 1),
  ('a2000000-0000-0000-0000-000000000001', 'sms', true, 1)
  on conflict (service_id, module) do update set active = true, quota = 1, valid_until = null;
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj)
select s.id, m, null, null, 'rucne' from public.services s cross join unnest(array['access', 'members']) m
 where s.name in ('Servis Brána', 'Servis Cizí') on conflict (service_id, module) do update set active = true, quota = null, valid_until = null;
insert into public.sms_cisla (twilio_number) values ('+420700000091') on conflict do nothing;
insert into public.service_phone_numbers (service_id, twilio_number) values ('a1000000-0000-0000-0000-000000000001', '+420700000091');

create temp table t (k text primary key, v text) on commit drop;
grant all on t to authenticated, anon;

-- ── Párování ──
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000001a2","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000001a2', true), set_config('request.jwt.claim.role', 'authenticated', true);
select testy.ma_selhat($$select public.sms_brana_zaloz('a1000000-0000-0000-0000-000000000001', '601000091')$$, 'majitel nebo správce', 'běžný člen telefon nespáruje');
select testy.ma_selhat($$select public.sms_brana_stav('a1000000-0000-0000-0000-000000000001')$$, 'majitel nebo správce', 'běžný člen stav nevidí');
select testy.ma_selhat($$select * from public.sms_brany$$, 'permission denied', 'tabulka brány není čitelná');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000001a1","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000001a1', true);
select testy.ma_selhat($$select public.sms_brana_zaloz('a1000000-0000-0000-0000-000000000001', '123')$$, 'číslo SIM', 'neplatné číslo');
select testy.ma_selhat($$select public.sms_brana_zaloz('a1000000-0000-0000-0000-000000000001', '+420700000091')$$, 'někdo jiný', 'číslo Jobi z poolu nejde přivlastnit');
insert into t values ('kod', public.sms_brana_zaloz('a1000000-0000-0000-0000-000000000001', '601 000 091'));
select testy.rovno(11, (select length(v) from t where k = 'kod'), 'kód má 10 znaků a pomlčku');
select testy.ma_selhat($$select public.sms_brana_zarad('a1000000-0000-0000-0000-000000000001', '+420601000091', '+420601000001', 'x', gen_random_uuid())$$, 'permission denied', 'přihlášený nesmí přímo do fronty');
select testy.ma_selhat($$select public.sms_brana_zaloz('a2000000-0000-0000-0000-000000000001', '601000091')$$, 'někdo jiný', 'cizí servis nedostane totéž číslo');
reset role;
select testy.rovno('+420700000091', (select twilio_number from public.service_phone_numbers where service_id = 'a1000000-0000-0000-0000-000000000001'), 'do spárování zůstává původní číslo');

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true), set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'anon', true);
select testy.ma_selhat($$select public.sms_brana_sparuj('AAAAA-AAAAA')$$, 'neplatí', 'špatný kód');
select testy.ma_selhat($$select public.sms_brana_vyzvedni('nesmysl', true)$$, 'není spárovaný', 'bez klíče nic');
select testy.ma_selhat($$select public._sms_brana_podle_klice('nesmysl')$$, 'permission denied', 'pomocná funkce není veřejná');
insert into t select 'klic', public.sms_brana_sparuj(lower((select v from t where k = 'kod')), 'iPhone', '1.0') ->> 'klic';
select testy.ma_selhat(format('select public.sms_brana_sparuj(%L)', (select v from t where k = 'kod')), 'neplatí', 'kód jde použít jen jednou');
reset role;
select set_config('request.jwt.claim.role', 'service_role', true);
select testy.rovno('+420601000091iphone', (select twilio_number || druh from public.service_phone_numbers where service_id = 'a1000000-0000-0000-0000-000000000001'), 'číslo se přepnulo');
select testy.rovno(true, (select token_otisk <> (select v from t where k = 'klic') and kod_otisk is null from public.sms_brany where service_id = 'a1000000-0000-0000-0000-000000000001'), 'klíč jen jako otisk');

-- ── Odeslání: balíček 1 SMS vlastní číslo neomezuje ──
insert into t select 'r1', public.sms_rezervuj('a1000000-0000-0000-0000-000000000001', 2, 'test-1') ->> 'id';
insert into t select 'r2', public.sms_rezervuj('a1000000-0000-0000-0000-000000000001', 2, 'test-2') ->> 'id';
select testy.rovno(0, public._sms_spotreba_rezervaci('a1000000-0000-0000-0000-000000000001', to_char(now() at time zone 'UTC', 'YYYY-MM')), 'do balíčku se nepočítá');
select testy.rovno('vycerpano', public.sms_rezervuj('a2000000-0000-0000-0000-000000000001', 2, 'test-1') ->> 'vysledek', 'servisu bez iPhonu balíček platí dál');
insert into t select 's1', public.sms_brana_zarad('a1000000-0000-0000-0000-000000000001', '+420601000091', '+420601000001', 'Prvni', (select v::uuid from t where k = 'r1')) ->> 'sid';
select testy.rovno((select v from t where k = 's1'), public.sms_brana_zarad('a1000000-0000-0000-0000-000000000001', '+420601000091', '+420601000001', 'Prvni', (select v::uuid from t where k = 'r1')) ->> 'sid', 'opakované zařazení nic nezdvojí');
insert into t select 's2', public.sms_brana_zarad('a1000000-0000-0000-0000-000000000001', '+420601000091', '+420601000002', 'Druha', (select v::uuid from t where k = 'r2')) ->> 'sid';
select testy.rovno('nesparovano', public.sms_brana_zarad('a2000000-0000-0000-0000-000000000001', '+420601000091', '+420601000002', 'x', gen_random_uuid()) ->> 'stav', 'cizí servis přes telefon neodešle');
insert into public.sms_conversations (id, service_id, customer_phone) values ('a1000000-0000-0000-0000-0000000000c1', 'a1000000-0000-0000-0000-000000000001', '+420601000001');
insert into public.sms_messages (conversation_id, direction, body, twilio_sid, status) select 'a1000000-0000-0000-0000-0000000000c1', 'outbound', k, v, 'accepted' from t where k in ('s1', 's2');

set local role anon;
select set_config('request.jwt.claim.role', 'anon', true);
select testy.rovno(0, jsonb_array_length(public.sms_brana_vyzvedni((select v from t where k = 'klic'), false) -> 'zpravy'), 'nepřipravený telefon zprávy nedostane');
create temp table z on commit drop as select x from jsonb_array_elements(public.sms_brana_vyzvedni((select v from t where k = 'klic'), true) -> 'zpravy') x;
select testy.rovno(2::bigint, (select count(*) from z), 'telefon dostal obě zprávy');
select testy.rovno(0, jsonb_array_length(public.sms_brana_vyzvedni((select v from t where k = 'klic'), true) -> 'zpravy'), 'podruhé už nic – žádná dvojí SMS');
select public.sms_brana_vysledek((select v from t where k = 'klic'), (select (x ->> 'id')::uuid from z where x ->> 'text' = 'Prvni'), true);
-- ── Příjem ──
select testy.rovno('doruceno', public.sms_brana_prijmi((select v from t where k = 'klic'), 'a1000000-0000-0000-0000-0000000000d1', '+420601000001', 'Diky', now() - interval '1 hour'), 'odpověď zákazníka');
select testy.rovno('duplicitni', public.sms_brana_prijmi((select v from t where k = 'klic'), 'a1000000-0000-0000-0000-0000000000d1', '+420601000001', 'Diky'), 'opakované předání se nezdvojí');
select testy.rovno('doruceno', public.sms_brana_prijmi((select v from t where k = 'klic'), 'a1000000-0000-0000-0000-0000000000d2', '+420601000077', 'Dobry den, mate volno?'), 'nový zákazník taky');
select testy.rovno('neprenasi_se', public.sms_brana_prijmi((select v from t where k = 'klic'), 'a1000000-0000-0000-0000-0000000000d3', 'BANKA', 'Kod 123456'), 'textový odesílatel do Jobi nejde');
select testy.rovno('neprenasi_se', public.sms_brana_prijmi((select v from t where k = 'klic'), 'a1000000-0000-0000-0000-0000000000d4', '90211', 'Kod 123456'), 'krátké číslo do Jobi nejde');
reset role;
select set_config('request.jwt.claim.role', 'service_role', true);
select testy.rovno('sent', (select status from public.sms_messages where twilio_sid = (select v from t where k = 's1')), 'chat ví, že SMS odešla');
select testy.rovno(null::text, (select text from public.sms_brana_fronta where sid = (select v from t where k = 's1')), 'text ve frontě se po odeslání smazal');
select testy.rovno(2::bigint, (select count(*) from public.sms_conversations where service_id = 'a1000000-0000-0000-0000-000000000001'), 'obě konverzace jsou u servisu');
select testy.rovno(true, (select sent_at < now() - interval '50 minutes' from public.sms_messages where twilio_sid = 'ipr_a10000000000000000000000000000d1'), 'v chatu je skutečný čas');
select testy.rovno(0::bigint, (select count(*) from public.sms_neprirazene where body like 'Kod%'), 'kódy se neukládají ani bokem');

-- ── Úklid a odpojení ──
update public.sms_brana_fronta set vydano_at = now() - interval '20 minutes' where stav = 'vydano';
select testy.rovno(1, public.sms_brana_uklid(), 'zpráva bez výsledku se uzavře');
select testy.rovno('failed iphone_nejiste', (select status || ' ' || chyba_kod from public.sms_messages where twilio_sid = (select v from t where k = 's2')), 'nejistá zpráva je v chatu označená');
insert into t select 'r3', public.sms_rezervuj('a1000000-0000-0000-0000-000000000001', 1, 'test-3') ->> 'id';
select public.sms_brana_zarad('a1000000-0000-0000-0000-000000000001', '+420601000091', '+420601000001', 'Treti', (select v::uuid from t where k = 'r3'));
update public.sms_brana_fronta set created_at = now() - interval '3 hours' where stav = 'ceka';
select testy.rovno(0, jsonb_array_length(public.sms_brana_vyzvedni((select v from t where k = 'klic'), true) -> 'zpravy'), 'opožděná zpráva se už nevydá');
select testy.rovno(1, public.sms_brana_uklid(), 'nevyzvednutá po 2 h propadne');
select public.sms_brana_konec((select v from t where k = 'klic'));
select testy.rovno('+420700000091twilio', (select twilio_number || druh from public.service_phone_numbers where service_id = 'a1000000-0000-0000-0000-000000000001'), 'po odpojení zpět na číslo Jobi');
select testy.ma_selhat(format('select public.sms_brana_vyzvedni(%L, true)', (select v from t where k = 'klic')), 'není spárovaný', 'starý klíč neplatí');
-- ── Telefony poboček (migrace 20270302100000) ──
insert into public.service_entitlements (service_id, module, zdroj)
select id, 'branches', 'rucne' from public.services where name in ('Servis Brána', 'Servis Cizí')
  on conflict (service_id, module) do update set active = true, quota = null, valid_until = null;
insert into public.branches (id, service_id, name) values
  ('a1000000-0000-0000-0000-0000000000b1', 'a1000000-0000-0000-0000-000000000001', 'Praha test'),
  ('a1000000-0000-0000-0000-0000000000b2', 'a1000000-0000-0000-0000-000000000001', 'Brno test'),
  ('a1000000-0000-0000-0000-0000000000b3', 'a1000000-0000-0000-0000-000000000001', 'Bez telefonu'),
  ('a2000000-0000-0000-0000-0000000000b1', 'a2000000-0000-0000-0000-000000000001', 'Cizí pobočka');
insert into public.service_statuses (service_id, key, label, order_index, is_final)
  values ('a1000000-0000-0000-0000-000000000001', 'received', 'Přijato', 1, false) on conflict do nothing;
insert into public.tickets (id, service_id, branch_id, code, title, status, customer_name, customer_phone) values
  ('a1000000-0000-0000-0000-0000000000e1', 'a1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-0000000000b1', 'SMSP1', 'x', 'received', 'A', '+420601000055'),
  ('a1000000-0000-0000-0000-0000000000e2', 'a1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-0000000000b2', 'SMSP2', 'x', 'received', 'A', '+420601000055'),
  ('a1000000-0000-0000-0000-0000000000e3', 'a1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-0000000000b3', 'SMSP3', 'x', 'received', 'B', '+420601000056');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000001a1","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000001a1', true), set_config('request.jwt.claim.role', 'authenticated', true);
insert into t values ('kp', public.sms_brana_zaloz('a1000000-0000-0000-0000-000000000001', '601000081', 'a1000000-0000-0000-0000-0000000000b1'));
insert into t values ('kb', public.sms_brana_zaloz('a1000000-0000-0000-0000-000000000001', '601000082', 'a1000000-0000-0000-0000-0000000000b2'));
select testy.ma_selhat($$select public.sms_brana_zaloz('a1000000-0000-0000-0000-000000000001', '601000081', 'a1000000-0000-0000-0000-0000000000b2')$$, 'jiné pobočky', 'jedno číslo nemají dvě pobočky');
select testy.ma_selhat($$select public.sms_brana_zaloz('a1000000-0000-0000-0000-000000000001', '601000083', 'a2000000-0000-0000-0000-0000000000b1')$$, 'Pobočka neexistuje', 'cizí pobočka');
select testy.ma_selhat($$select public.sms_cislo_pro_odeslani('a1000000-0000-0000-0000-000000000001')$$, 'permission denied', 'výběr čísla je jen pro server');
set local role anon;
insert into t select 'kl' || right(k, 1), public.sms_brana_sparuj(v) ->> 'klic' from t where k in ('kp', 'kb');
reset role;
select set_config('request.jwt.claim.role', 'service_role', true);
select testy.rovno('+420700000091twilio', (select twilio_number || druh from public.service_phone_numbers where service_id = 'a1000000-0000-0000-0000-000000000001'), 'telefon pobočky hlavní číslo nepřevezme');
create function pg_temp.cislo(p_tel text, p_ticket uuid, p_odp boolean default false) returns text language sql as
$$ select public.sms_cislo_pro_odeslani('a1000000-0000-0000-0000-000000000001', p_tel, p_ticket, p_odp) ->> 'cislo' $$;
select testy.rovno('+420601000081', pg_temp.cislo('+420601000055', 'a1000000-0000-0000-0000-0000000000e1'), 'pražská zakázka z Prahy');
select testy.rovno('+420601000082', pg_temp.cislo('+420601000055', 'a1000000-0000-0000-0000-0000000000e2'), 'brněnská zakázka z Brna');
select testy.rovno('+420700000091', pg_temp.cislo('+420601000056', 'a1000000-0000-0000-0000-0000000000e3'), 'pobočka bez telefonu z hlavního čísla');
select testy.rovno('+420700000091', pg_temp.cislo('+420601000057', null), 'bez zakázky z hlavního čísla');
select testy.rovno('+420700000091', pg_temp.cislo('+420601000057', 'a2000000-0000-0000-0000-0000000000e9'), 'neznámá zakázka z hlavního čísla');
-- Fronta: každý telefon dostane jen svoje.
insert into t select 'rp', public.sms_rezervuj('a1000000-0000-0000-0000-000000000001', 5, 'pob-1', 0, 'chat', true) ->> 'id';
select testy.rovno(true, (select v is not null from t where k = 'rp'), 'telefon pobočky neomezuje balíček, i když je hlavní číslo z Twilia');
select testy.rovno('vycerpano', public.sms_rezervuj('a1000000-0000-0000-0000-000000000001', 5, 'pob-2', 0, 'chat', false) ->> 'vysledek', 'z čísla Jobi balíček platí');
select public.sms_brana_zarad('a1000000-0000-0000-0000-000000000001', '+420601000081', '+420601000055', 'Z Prahy', (select v::uuid from t where k = 'rp'));
set local role anon;
select testy.rovno(0, jsonb_array_length(public.sms_brana_vyzvedni((select v from t where k = 'klb'), true) -> 'zpravy'), 'Brno pražskou zprávu nedostane');
create temp table zp on commit drop as select public.sms_brana_vyzvedni((select v from t where k = 'klp'), true) -> 'zpravy' -> 0 as x;
select testy.rovno('Z Prahy', (select x ->> 'text' from zp), 'Praha ji dostane');
select public.sms_brana_vysledek((select v from t where k = 'klb'), (select (x ->> 'id')::uuid from zp), false);
reset role;
select testy.rovno('vydano', (select stav from public.sms_brana_fronta where id = (select (x ->> 'id')::uuid from zp)), 'cizí telefon výsledek nezmění');
-- Příjem na číslo Brna: správná zakázka i číslo pro odpověď.
insert into public.sms_conversations (service_id, customer_phone, ticket_id) values ('a1000000-0000-0000-0000-000000000001', '+420601000055', 'a1000000-0000-0000-0000-0000000000e1');
set local role anon;
select testy.rovno('doruceno', public.sms_brana_prijmi((select v from t where k = 'klb'), 'a1000000-0000-0000-0000-0000000000f1', '+420601000055', 'Ahoj Brno'), 'zpráva na číslo pobočky dojde, i když není hlavní');
reset role;
select testy.rovno('a1000000-0000-0000-0000-0000000000e2'::uuid, (select ticket_id from public.sms_conversations where customer_phone = '+420601000055' and service_id = 'a1000000-0000-0000-0000-000000000001'), 'konverzace se připojí k brněnské zakázce');
select testy.rovno('+420601000082', pg_temp.cislo('+420601000055', 'a1000000-0000-0000-0000-0000000000e1', true), 'odpověď z čísla, na které zákazník psal');
select testy.rovno('+420601000081', pg_temp.cislo('+420601000055', 'a1000000-0000-0000-0000-0000000000e1', false), 'automatická zpráva z pobočky zakázky');
update public.sms_conversations set nase_cislo_at = now() - interval '15 days' where customer_phone = '+420601000055';
select testy.rovno('+420601000081', pg_temp.cislo('+420601000055', 'a1000000-0000-0000-0000-0000000000e1', true), 'po 14 dnech zase podle zakázky');
-- Ikonka v liště: stav vidí i běžný člen, cizí ne, a bez párovacích údajů.
update public.sms_brany set naposledy_at = now(), pripraveno = true where branch_id = 'a1000000-0000-0000-0000-0000000000b1';
update public.sms_brany set naposledy_at = now() - interval '4 minutes' where branch_id = 'a1000000-0000-0000-0000-0000000000b2';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000001a2","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000001a2', true);
select testy.rovno('Brno test false, Praha test true', (select string_agg((x ->> 'pobocka') || ' ' || (x ->> 'online'), ', ' order by x ->> 'pobocka') from jsonb_array_elements(public.sms_telefony_stav('a1000000-0000-0000-0000-000000000001')) x where x ->> 'pobocka' is not null), 'člen vidí stav telefonů');
select testy.rovno(false, (select bool_or(x ? 'cislo' or x ? 'token_otisk' or x ? 'kod_otisk') from jsonb_array_elements(public.sms_telefony_stav('a1000000-0000-0000-0000-000000000001')) x), 'stav nenese číslo ani klíče');
select testy.ma_selhat($$select public.sms_telefony_stav('a2000000-0000-0000-0000-000000000001')$$, 'nemáte přístup', 'cizí servis stav nevidí');
reset role;
-- Probouzení ze serveru: spící telefon je v pořádku, dokud si zprávu vyzvedává.
set local role anon;
select testy.ma_selhat(format('select public.sms_brana_rezim(%L, %L)', (select v from t where k = 'klp'), 'jiny'), 'Neznámý režim', 'režim se kontroluje');
select testy.ma_selhat($$select public.sms_brana_rezim('nesmysl', 'server')$$, 'není spárovaný', 'režim jen s klíčem telefonu');
select testy.ma_selhat($$select public.sms_brana_zahod_token(gen_random_uuid(), 'x')$$, 'permission denied', 'token zahazuje jen server');
select public.sms_brana_rezim((select v from t where k = 'klp'), 'server', repeat('AB', 32), true);
reset role;
create function pg_temp.praha() returns public.sms_brany language sql as $$ select * from public.sms_brany where branch_id = 'a1000000-0000-0000-0000-0000000000b1' $$;
select testy.rovno(repeat('ab', 32) || ' true', (select push_token || ' ' || push_vyvoj from pg_temp.praha()), 'token uložený');
update public.sms_brany set naposledy_at = now() - interval '5 hours' where id = (select id from pg_temp.praha());
select testy.rovno(true, public._sms_brana_online(pg_temp.praha()), 'spící telefon je v pořádku');
select testy.rovno(0, public._sms_brana_budik(), 'není co budit');
insert into public.sms_brana_fronta (service_id, brana_id, rezervace_id, sid, telefon, text, created_at)
select service_id, id, gen_random_uuid(), 'iph_budik', '+420601000001', 'x', now() - interval '4 minutes' from pg_temp.praha();
select testy.rovno(false, public._sms_brana_online(pg_temp.praha()), 'nevyzvednutá zpráva = probudit');
select testy.rovno(1, public._sms_brana_budik(), 'upomínka');
select testy.rovno(0, public._sms_brana_budik(), 'další až za 10 minut');
delete from public.sms_brana_fronta where sid = 'iph_budik';
update public.sms_brany set naposledy_at = now() - interval '7 hours', budik_at = null where id = (select id from pg_temp.praha());
select testy.rovno(1, public._sms_brana_budik(), 'kontrola po 6 hodinách');
select public.sms_brana_zahod_token((select id from pg_temp.praha()), repeat('ab', 32));
select testy.rovno(false, public._sms_brana_online(pg_temp.praha()), 'bez tokenu není jak probudit');
-- Odpojení jednoho telefonu druhý nechá být.
set local role anon;
select public.sms_brana_konec((select v from t where k = 'klp'));
reset role;
select testy.rovno('nejiste', (select stav from public.sms_brana_fronta where id = (select (x ->> 'id')::uuid from zp)), 'rozdělaná zpráva odpojeného telefonu je nejistá');
select testy.rovno(1::bigint, (select count(*) from public.sms_brany where service_id = 'a1000000-0000-0000-0000-000000000001'), 'Brno zůstalo spárované');
select testy.rovno('+420700000091', pg_temp.cislo('+420601000055', 'a1000000-0000-0000-0000-0000000000e1'), 'Praha bez telefonu jede z hlavního čísla');
delete from public.service_phone_numbers where service_id = 'a1000000-0000-0000-0000-000000000001';
select testy.rovno(0::bigint, (select count(*) from public.sms_brany where service_id = 'a1000000-0000-0000-0000-000000000001'), 'Odpojit SMS odpojí i telefony poboček');
rollback;
