-- Testy migrace 20270108100000_sms_prehled.sql (sms_prehled, sms_neprectene_celkem).
--
-- Běží proti LOKÁLNÍ databázi se stuby Supabase a všemi migracemi, NIKDY
-- proti produkci (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1).
-- Telefony a jména jsou smyšlené.

\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create schema if not exists testy;
grant usage on schema testy to authenticated, anon;

create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text)
returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then
    raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je;
  end if;
  raise notice 'ok  %', p_popis;
end $$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000d901', 'smspr-vlastnik@example.com'),
  ('00000000-0000-0000-0000-00000000d902', 'smspr-technik@example.com'),
  ('00000000-0000-0000-0000-00000000d903', 'smspr-cizi@example.com')
on conflict do nothing;

set client_min_messages = notice;

-- Servis A (2 pobočky): vlastník V, technik T omezený na pobočku 1. Servis B: C.
-- Konverzace v A: K1 (zakázka pobočky 1, 2 nepřečtené), K2 (zakázka pobočky 2,
-- 1 nepřečtená), K3 (bez zakázky, poslední odchozí nedoručená), K4 archivovaná.
-- Konverzace v B: KB (1 nepřečtená).
create or replace function testy.smspr_data() returns void language plpgsql as $$
declare
  a constant uuid := 'd9000000-0000-0000-0000-00000000000a';
  b constant uuid := 'd9000000-0000-0000-0000-00000000000b';
  b1 constant uuid := 'd9000000-0000-0000-0000-0000000000b1';
  b2 constant uuid := 'd9000000-0000-0000-0000-0000000000b2';
  t1 constant uuid := 'd9000000-0000-0000-0000-0000000000e1';
  t2 constant uuid := 'd9000000-0000-0000-0000-0000000000e2';
  k1 constant uuid := 'd9000000-0000-0000-0000-0000000000c1';
  k2 constant uuid := 'd9000000-0000-0000-0000-0000000000c2';
  k3 constant uuid := 'd9000000-0000-0000-0000-0000000000c3';
  k4 constant uuid := 'd9000000-0000-0000-0000-0000000000c4';
  kb constant uuid := 'd9000000-0000-0000-0000-0000000000cb';
begin
  set local session_replication_role = replica;
  insert into public.services (id, name) values (a, 'Servis A'), (b, 'Servis B');
  insert into public.branches (id, service_id, name) values (b1, a, 'Pobočka 1'), (b2, a, 'Pobočka 2');
  insert into public.service_memberships (service_id, user_id, role) values
    (a, '00000000-0000-0000-0000-00000000d901', 'owner'),
    (a, '00000000-0000-0000-0000-00000000d902', 'member'),
    (b, '00000000-0000-0000-0000-00000000d903', 'owner');
  update public.service_memberships set capabilities = '{"branch_only": true}'::jsonb, home_branch_id = b1
   where service_id = a and user_id = '00000000-0000-0000-0000-00000000d902';

  insert into public.tickets (id, service_id, branch_id, code, title, status, customer_name, device_label) values
    (t1, a, b1, 'Z-1', 'Telefon Ukázka 1', 'hotovo', 'Jméno ze zakázky', null),
    (t2, a, b2, 'Z-2', 'Nová zakázka', 'prijato', null, 'Starší název');
  insert into public.customers (id, service_id, name, phone_norm) values
    ('d9000000-0000-0000-0000-0000000000f2', a, 'Zákazník Dva', '+420700000002');

  insert into public.sms_conversations (id, service_id, ticket_id, customer_phone, customer_name, archived) values
    (k1, a, t1, '+420700000001', null, false),
    (k2, a, t2, '+420700000002', null, false),
    (k3, a, null, '+420700000003', 'Zákazník Tři', false),
    (k4, a, null, '+420700000004', 'Archivní', true),
    (kb, b, null, '+420700000001', 'Cizí', false);

  insert into public.sms_messages (conversation_id, direction, body, sent_at, read_at, status, chyba_kod) values
    (k1, 'outbound', 'Oprava je hotová', now() - interval '3 hours', null, 'delivered', null),
    (k1, 'inbound', 'Díky', now() - interval '2 hours', null, null, null),
    (k1, 'inbound', 'Přijdu dnes', now() - interval '1 hour', null, null, null),
    (k2, 'inbound', 'Schvaluji', now() - interval '30 minutes', null, null, null),
    (k3, 'inbound', 'Máte otevřeno?', now() - interval '2 days', now() - interval '1 day', null, null),
    (k3, 'outbound', 'Ano', now() - interval '1 day', null, 'undelivered', '30003'),
    (k4, 'inbound', 'Stará', now() - interval '20 days', null, null, null),
    (kb, 'inbound', 'Cizí zpráva', now(), null, null, null);
  set local session_replication_role = origin;
end $$;

create or replace function testy.smspr_jako(p_uzivatel uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_uzivatel::text, ''), true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uzivatel, 'role', 'authenticated')::text, true);
end $$;
grant execute on all functions in schema testy to authenticated, anon;

begin;
select testy.smspr_data();
set local role authenticated;

-- 1. Vlastník: tři aktivní konverzace, nejnovější poslední zpráva nahoře
select testy.smspr_jako('00000000-0000-0000-0000-00000000d901');
select testy.rovno(3, (select count(*)::int from public.sms_prehled('d9000000-0000-0000-0000-00000000000a')), '1 vlastník: 3 aktivní konverzace');
select testy.rovno('d9000000-0000-0000-0000-0000000000c2'::uuid, (select id from public.sms_prehled('d9000000-0000-0000-0000-00000000000a') limit 1), '1 nahoře konverzace s nejnovější zprávou');
select testy.rovno(2, (select neprectene from public.sms_prehled('d9000000-0000-0000-0000-00000000000a') where id = 'd9000000-0000-0000-0000-0000000000c1'), '1 K1: 2 nepřečtené');
select testy.rovno('Přijdu dnes', (select posledni_text from public.sms_prehled('d9000000-0000-0000-0000-00000000000a') where id = 'd9000000-0000-0000-0000-0000000000c1'), '1 K1: poslední zpráva');
select testy.rovno('Z-1', (select ticket_code from public.sms_prehled('d9000000-0000-0000-0000-00000000000a') where id = 'd9000000-0000-0000-0000-0000000000c1'), '1 K1: kód zakázky');
select testy.rovno('Telefon Ukázka 1', (select ticket_zarizeni from public.sms_prehled('d9000000-0000-0000-0000-00000000000a') where id = 'd9000000-0000-0000-0000-0000000000c1'), '1 K1: zařízení (nová zakázka ho má jen v title)');
select testy.rovno('Starší název', (select ticket_zarizeni from public.sms_prehled('d9000000-0000-0000-0000-00000000000a') where id = 'd9000000-0000-0000-0000-0000000000c2'), '1 K2: náhradní title se nepoužije, platí device_label');
select testy.rovno('Jméno ze zakázky', (select zobrazene_jmeno from public.sms_prehled('d9000000-0000-0000-0000-00000000000a') where id = 'd9000000-0000-0000-0000-0000000000c1'), '1 K1: jméno ze zakázky, když konverzace ani karta jméno nemá');
select testy.rovno('Zákazník Dva', (select zobrazene_jmeno from public.sms_prehled('d9000000-0000-0000-0000-00000000000a') where id = 'd9000000-0000-0000-0000-0000000000c2'), '1 K2: jméno z karty zákazníka');
select testy.rovno('d9000000-0000-0000-0000-0000000000f2'::uuid, (select customer_id from public.sms_prehled('d9000000-0000-0000-0000-00000000000a') where id = 'd9000000-0000-0000-0000-0000000000c2'), '1 K2: id karty zákazníka');
select testy.rovno('undelivered', (select posledni_stav from public.sms_prehled('d9000000-0000-0000-0000-00000000000a') where id = 'd9000000-0000-0000-0000-0000000000c3'), '1 K3: poslední odchozí nedoručená');
select testy.rovno(0, (select neprectene from public.sms_prehled('d9000000-0000-0000-0000-00000000000a') where id = 'd9000000-0000-0000-0000-0000000000c3'), '1 K3: přečtená');
select testy.rovno(1, (select count(*)::int from public.sms_prehled('d9000000-0000-0000-0000-00000000000a', true)), '1 archiv: jedna konverzace');
select testy.rovno(4, public.sms_neprectene_celkem('d9000000-0000-0000-0000-00000000000a'), '1 celkem nepřečtené včetně archivované (jako dřívější odznak v menu)');

-- 2. Technik omezený na pobočku 1 nevidí konverzaci se zakázkou pobočky 2
select testy.smspr_jako('00000000-0000-0000-0000-00000000d902');
select testy.rovno(0, (select count(*)::int from public.sms_prehled('d9000000-0000-0000-0000-00000000000a') where id = 'd9000000-0000-0000-0000-0000000000c2'), '2 technik: K2 (pobočka 2) nevidí');
select testy.rovno(2, (select count(*)::int from public.sms_prehled('d9000000-0000-0000-0000-00000000000a')), '2 technik: K1 a K3');
select testy.rovno(3, public.sms_neprectene_celkem('d9000000-0000-0000-0000-00000000000a'), '2 technik: nepřečtené bez pobočky 2');

-- 3. Cizí servis nic
select testy.smspr_jako('00000000-0000-0000-0000-00000000d903');
select testy.rovno(0, (select count(*)::int from public.sms_prehled('d9000000-0000-0000-0000-00000000000a')), '3 cizí: přehled prázdný');
select testy.rovno(0, public.sms_neprectene_celkem('d9000000-0000-0000-0000-00000000000a'), '3 cizí: nepřečtené 0');
reset role;

-- 4. Anonym funkci nezavolá
set local role anon;
select testy.smspr_jako(null);
do $$
begin
  perform public.sms_prehled('d9000000-0000-0000-0000-00000000000a');
  raise exception 'FAIL 4 anonym zavolal sms_prehled';
exception when insufficient_privilege then
  raise notice 'ok  4 anonym sms_prehled nezavolá';
end $$;
reset role;
rollback;

-- ── sms_zbyva (migrace 20270108110000) ─────────────────────────────────────
begin;
select testy.smspr_data();
set local session_replication_role = replica;
insert into public.service_entitlements (service_id, module, active, quota)
values ('d9000000-0000-0000-0000-00000000000a', 'sms', true, 100);
insert into public.sms_rezervace (service_id, mesic, segmenty, klic, stav) values
  ('d9000000-0000-0000-0000-00000000000a', to_char(now() at time zone 'UTC', 'YYYY-MM'), 3, 't1', 'odeslano'),
  ('d9000000-0000-0000-0000-00000000000a', to_char(now() at time zone 'UTC', 'YYYY-MM'), 5, 't2', 'uvolneno'),
  ('d9000000-0000-0000-0000-00000000000a', '2000-01', 7, 't3', 'odeslano');
-- dlouhá odchozí bez rezervace tento měsíc = 2 segmenty (161–306 znaků)
insert into public.sms_messages (conversation_id, direction, body, sent_at)
values ('d9000000-0000-0000-0000-0000000000c3', 'outbound', repeat('a', 200), now());
set local session_replication_role = origin;
set local role authenticated;
select testy.smspr_jako('00000000-0000-0000-0000-00000000d902');
-- rezervace 3 (uvolněná a jiný měsíc ne) + bez rezervace: „Oprava je hotová“ (3 h),
-- „Ano“ (1 den; jen pokud je tento měsíc) a 200 znaků = 2
select testy.rovno(100, (public.sms_zbyva('d9000000-0000-0000-0000-00000000000a') ->> 'limit')::int, 'Z technik vidí limit balíčku');
select testy.rovno(
  100 - (3 + 2 + (select count(*)::int from public.sms_messages m join public.sms_conversations c on c.id = m.conversation_id
                    where c.service_id = 'd9000000-0000-0000-0000-00000000000a' and m.direction = 'outbound'
                      and m.sent_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC' and length(m.body) <= 160)),
  (public.sms_zbyva('d9000000-0000-0000-0000-00000000000a') ->> 'zbyva')::int,
  'Z zbývá = limit − rezervace − odhad zpráv bez rezervace (i z pobočky, kterou technik nevidí)');
select testy.smspr_jako('00000000-0000-0000-0000-00000000d903');
do $$
begin
  perform public.sms_zbyva('d9000000-0000-0000-0000-00000000000a');
  raise exception 'FAIL Z cizí servis zjistil balíček';
exception when insufficient_privilege then
  raise notice 'ok  Z cizí servis balíček nezjistí';
end $$;
select testy.rovno(false, (public.sms_zbyva('d9000000-0000-0000-0000-00000000000b') ->> 'aktivni')::boolean, 'Z vlastní servis bez modulu SMS: neaktivní');
reset role;
rollback;
