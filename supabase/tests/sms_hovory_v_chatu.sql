-- Zmeškané hovory v SMS chatech (migrace 20270306100000_sms_hovory_v_chatu.sql).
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
  ('00000000-0000-0000-0000-0000000005a1', 'chat-majitel@example.com'),
  ('00000000-0000-0000-0000-0000000005a2', 'chat-cizi@example.com') on conflict do nothing;
insert into public.services (id, name) values
  ('a5000000-0000-0000-0000-000000000001', 'Servis Chat'), ('a5000000-0000-0000-0000-000000000002', 'Servis Cizí');
insert into public.service_memberships (service_id, user_id, role) values
  ('a5000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000005a1', 'owner'),
  ('a5000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000005a2', 'owner');
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj)
select 'a5000000-0000-0000-0000-000000000001', m, null, case m when 'sms' then 1 end, 'rucne' from unnest(array['access', 'members', 'sms']) m
  on conflict (service_id, module) do update set active = true, quota = excluded.quota, valid_until = null;
insert into public.service_statuses (service_id, key, label, order_index) values ('a5000000-0000-0000-0000-000000000001', 'received', 'Přijato', 1) on conflict do nothing;
insert into public.tickets (id, service_id, title, status, customer_name, customer_phone)
values ('a5000000-0000-0000-0000-0000000000f1', 'a5000000-0000-0000-0000-000000000001', 'Telefon', 'received', 'Jana Zkušební', '+420601000501');

create temp table t (k text primary key, v text) on commit drop;
grant all on t to authenticated, anon;
create function pg_temp.hovor(p_od text, p_id uuid default gen_random_uuid(), p_pred interval default '1 minute') returns text language sql as
$$ select public.sms_brana_hovor((select v from t where k = 'klic'), p_id, p_od, now() - p_pred) $$;
create function pg_temp.vchatu(p_tel text) returns bigint language sql as
$$ select count(*) from public.sms_messages m join public.sms_conversations c on c.id = m.conversation_id
    where c.service_id = 'a5000000-0000-0000-0000-000000000001' and c.customer_phone = p_tel and m.druh = 'hovor' $$;
create function pg_temp.jako(p_uid text) returns void language sql as
$$ select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', p_uid, true), set_config('request.jwt.claim.role', 'authenticated', true); $$;
create function pg_temp.uloz(p_sms boolean, p_chat boolean) returns void language sql as
$$ select public.sms_hovory_uloz('a5000000-0000-0000-0000-000000000001', p_sms, null, '00:00', '23:59:59.999999', true, p_chat) $$;

set local role authenticated;
select pg_temp.jako('00000000-0000-0000-0000-0000000005a1');
select testy.rovno('false', public.sms_hovory_nastaveni('a5000000-0000-0000-0000-000000000001') ->> 'zobrazovat', 'výchozí stav je vypnuto');
insert into t values ('kod', public.sms_brana_zaloz('a5000000-0000-0000-0000-000000000001', '601000591'));
set local role anon;
insert into t select 'klic', public.sms_brana_sparuj(v) ->> 'klic' from t where k = 'kod';
select testy.rovno('vypnuto', pg_temp.hovor('+420601000501'), 'obojí vypnuté');
reset role;
select testy.rovno(0::bigint, (select count(*) from public.sms_brana_hovory) + pg_temp.vchatu('+420601000501'), 'obojí vypnuté nic neuloží');

-- Jen zobrazování, bez SMS.
set local role authenticated;
select pg_temp.uloz(false, true);
set local role anon;
select testy.rovno(true, public.sms_brana_hovory_stav((select v from t where k = 'klic'), true), 'telefon má hovory sledovat i bez SMS');
select testy.rovno('stary_hovor', pg_temp.hovor('+420601000501'), 'hovor před zapnutím');
reset role;
select testy.rovno(0::bigint, (select count(*) from public.sms_brana_hovory), 'číslo z doby před zapnutím se neuloží');
update public.sms_hovory_nastaveni set zobrazovat_at = now() - interval '4 days';

set local role anon;
select testy.rovno('zobrazeno', pg_temp.hovor('+420601000501', 'a5000000-0000-0000-0000-0000000000c1', '3 hours'), 'hovor se zobrazí, i když je starší než půl hodiny');
select testy.rovno('zobrazeno', pg_temp.hovor('+420601000501', 'a5000000-0000-0000-0000-0000000000c1', '3 hours'), 'opakované předání');
select testy.rovno('zobrazeno', pg_temp.hovor(c), 'zobrazí se i ' || c) from unnest(array['+420377000500', '+421212345678', '+4915112345678']) c;
select testy.rovno('neplatne', pg_temp.hovor(c), 'nezobrazí se „' || c || '“') from unnest(array['', '90211']) c;
select testy.rovno('vlastni_cislo', pg_temp.hovor('+420601000591'), 'vlastní číslo');
select testy.rovno('stary_hovor', pg_temp.hovor('+420601000502', gen_random_uuid(), '73 hours'), 'hovor starší než tři dny');
reset role;
select testy.rovno(1::bigint, pg_temp.vchatu('+420601000501'), 'opakované předání nic nezdvojí');
-- I kdyby záznam o hovoru už byl uklizený.
delete from public.sms_brana_hovory where id = 'a5000000-0000-0000-0000-0000000000c1';
set local role anon;
select pg_temp.hovor('+420601000501', 'a5000000-0000-0000-0000-0000000000c1', '3 hours');
reset role;
select testy.rovno(1::bigint, pg_temp.vchatu('+420601000501'), 'hovor drží i podle svého čísla v chatu');
select testy.rovno(1::bigint, pg_temp.vchatu('+420377000500'), 'pevná linka má vlastní konverzaci');
select testy.rovno(0::bigint, (select count(*) from public.sms_brana_fronta) + (select count(*) from public.sms_rezervace where service_id = 'a5000000-0000-0000-0000-000000000001'), 'žádná SMS neodešla ani se nepočítá');
select testy.rovno('a5000000-0000-0000-0000-0000000000f1'::uuid, (select ticket_id from public.sms_conversations where customer_phone = '+420601000501' and service_id = 'a5000000-0000-0000-0000-000000000001'), 'připojí se k zakázce');
select testy.rovno(now() - interval '3 hours', (select sent_at from public.sms_messages where twilio_sid = 'hov_a50000000000000000000000000000c1'), 'v chatu je skutečný čas hovoru');

-- Nepřečtené a přehled vidí jen členové servisu.
set local role authenticated;
select testy.rovno(4, public.sms_neprectene_celkem('a5000000-0000-0000-0000-000000000001')::integer, 'hovory jsou nepřečtené');
select testy.rovno('hovor', (select posledni_druh from public.sms_prehled('a5000000-0000-0000-0000-000000000001') where customer_phone = '+420601000501'), 'přehled pozná hovor');
select testy.rovno(1, (select neprectene from public.sms_prehled('a5000000-0000-0000-0000-000000000001') where customer_phone = '+420601000501'), 'odznak u konverzace');
select pg_temp.jako('00000000-0000-0000-0000-0000000005a2');
select testy.rovno(0::bigint, (select count(*) from public.sms_messages), 'cizí servis hovory nevidí');
select testy.rovno(0::bigint, (select count(*) from public.sms_prehled('a5000000-0000-0000-0000-000000000001')), 'ani v přehledu');
select pg_temp.jako('00000000-0000-0000-0000-0000000005a1');
reset role;

-- Hovor není odpověď zákazníka: bez souhlasu se na něj ručně odpovědět nesmí.
select testy.rovno('false', public.sms_smi_poslat('a5000000-0000-0000-0000-000000000001', '+420601000501', 'servisni', true) ->> 'smi', 'hovor nedává výjimku k odpovědi');
select testy.rovno(0::bigint, (select count(*) from public.sms_souhlasy where service_id = 'a5000000-0000-0000-0000-000000000001') + (select count(*) from public.sms_odhlaseni where customer_phone = '+420601000501'), 'hovor není souhlas ani STOP');
set local role anon;
select public.sms_brana_prijmi((select v from t where k = 'klic'), gen_random_uuid(), '+420601000501', 'Dobrý den');
reset role;
select testy.rovno('true', public.sms_smi_poslat('a5000000-0000-0000-0000-000000000001', '+420601000501', 'servisni', true) ->> 'smi', 'skutečná SMS výjimku dává dál');

-- Zkušební SMS nesplní zavolání, ale odpověď ano.
update public.sms_brany set zkouska_id = gen_random_uuid();
insert into public.sms_rezervace (id, service_id, klic, segmenty, stav, mesic)
select zkouska_id, service_id, 'zkouska:testtest', 1, 'odeslano', to_char(now(), 'YYYY-MM') from public.sms_brany where zkouska_id is not null;
insert into public.sms_conversations (id, service_id, customer_phone) values ('a5000000-0000-0000-0000-0000000000d1', 'a5000000-0000-0000-0000-000000000001', '+420601000503');
insert into public.sms_messages (conversation_id, direction, body, twilio_sid, sent_at, sms_rezervace_id)
select 'a5000000-0000-0000-0000-0000000000d1', 'outbound', 'zkouška', 'iph_zkouska5', now() - interval '5 minutes', zkouska_id from public.sms_brany where zkouska_id is not null;
set local role anon;
select testy.rovno('zobrazeno', pg_temp.hovor('+420601000503'), 'zavolání po zkušební SMS');
set local role authenticated;
select testy.rovno('false', public.sms_brana_zkouska_stav('a5000000-0000-0000-0000-000000000001') ->> 'odpoved', 'zavolání není odpověď na zkušební SMS');
set local role anon;
select public.sms_brana_prijmi((select v from t where k = 'klic'), gen_random_uuid(), '+420601000503', 'ANO');
set local role authenticated;
select testy.rovno('true', public.sms_brana_zkouska_stav('a5000000-0000-0000-0000-000000000001') ->> 'odpoved', 'odpověď zkušební SMS splní');
reset role;

-- Archivovaná konverzace se po hovoru vrátí, číslo pro odpověď se nemění.
update public.sms_conversations set archived = true, nase_cislo = '+420601000599' where customer_phone = '+420601000501' and service_id = 'a5000000-0000-0000-0000-000000000001';
set local role anon;
select pg_temp.hovor('+420601000501');
reset role;
select testy.rovno('false +420601000599', (select archived::text || ' ' || nase_cislo from public.sms_conversations where customer_phone = '+420601000501' and service_id = 'a5000000-0000-0000-0000-000000000001'), 'archiv a číslo pro odpověď');

-- Obojí zapnuté: hovor i SMS v jednom chatu, hovor první. Mimo dobu jen hovor.
set local role authenticated;
select pg_temp.uloz(true, null);
select testy.rovno('true', public.sms_hovory_nastaveni('a5000000-0000-0000-0000-000000000001') ->> 'zobrazovat', 'uložení ze staršího webu zobrazování nevypne');
reset role;
update public.sms_hovory_nastaveni set zapnuto_at = now() - interval '20 minutes';
set local role anon;
select testy.rovno('poslano', pg_temp.hovor('+420601000504'), 'SMS odejde jako dřív');
reset role;
select testy.rovno('hovor,sms', (select string_agg(m.druh, ',' order by m.sent_at) from public.sms_messages m join public.sms_conversations c on c.id = m.conversation_id where c.customer_phone = '+420601000504'), 'hovor je v chatu před SMS');
update public.sms_hovory_nastaveni set "do" = '00:00:00.000001';
set local role anon;
select testy.rovno('mimo_dobu', pg_temp.hovor('+420601000505'), 'mimo dobu bez SMS');
select testy.rovno('neni_mobil', pg_temp.hovor('+420377000505'), 'pevná linka bez SMS');
reset role;
select testy.rovno(2::bigint, pg_temp.vchatu('+420601000505') + pg_temp.vchatu('+420377000505'), 'v chatu jsou i tak');
-- Jen SMS: do chatu se hovor nepíše.
set local role authenticated;
select pg_temp.uloz(true, false);
reset role;
update public.sms_hovory_nastaveni set zapnuto_at = now() - interval '20 minutes';
set local role anon;
select testy.rovno('poslano', pg_temp.hovor('+420601000506'), 'jen SMS');
reset role;
select testy.rovno(0::bigint, pg_temp.vchatu('+420601000506'), 'bez zobrazování není hovor v chatu');

-- Tiché probuzení: jednou za 20 minut, v době, a nikdy místo probuzení kvůli SMS.
delete from public.sms_brana_fronta;
update public.sms_hovory_nastaveni set od = '00:00', "do" = '23:59:59.999999', vikend = true;
update public.sms_brany set rezim = 'server', push_token = repeat('a', 64), naposledy_at = now() - interval '30 minutes', budik_at = null;
select testy.rovno(1, public._sms_brana_budik_hovory(), 'spící telefon se probudí');
select testy.rovno(0, public._sms_brana_budik_hovory(), 'podruhé až za 20 minut');
select testy.rovno(null::timestamptz, (select budik_at from public.sms_brany where rezim = 'server'), 'upomínku na SMS to neodloží');
update public.sms_brany set hovory_budik_at = now() - interval '20 minutes';
select testy.rovno(1, public._sms_brana_budik_hovory(), 'po 20 minutách znovu');
create function pg_temp.neprobudi(p_popis text) returns void language sql as $$ select testy.rovno(0, public._sms_brana_budik_hovory(), p_popis) $$;
update public.sms_brany set hovory_budik_at = null, naposledy_at = now();
select pg_temp.neprobudi('telefon, který se právě ozval');
update public.sms_brany set naposledy_at = now() - interval '30 minutes', budik_at = now() - interval '5 minutes';
select pg_temp.neprobudi('krátce po jiném probuzení');
update public.sms_brany set budik_at = null, rezim = 'zvuk';
select pg_temp.neprobudi('režim zvuku');
update public.sms_brany set rezim = 'server';
update public.sms_hovory_nastaveni set zapnuto = false, zobrazovat = false;
select pg_temp.neprobudi('vypnuté hovory');
update public.sms_hovory_nastaveni set zobrazovat = true, od = '00:00', "do" = '00:00:00.000001';
select testy.rovno(case when (now() at time zone 'Europe/Prague')::time < '00:20' then 1 else 0 end, public._sms_brana_budik_hovory(), 'mimo nastavenou dobu');
rollback;
\echo OK zmeškané hovory v SMS chatu
