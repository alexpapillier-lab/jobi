-- Přečtení SMS konverzace (read_at) pod RLS – tak, jak ho zapisuje aplikace
-- (src/lib/smsPrecteni.ts: update read_at where conversation_id = … and
-- direction = 'inbound' and read_at is null).
--
-- Hlídá, že člen servisu přečtení uloží (odznak pak sedí i po obnovení
-- stránky a novém přihlášení), že otevření jedné konverzace neoznačí jiné,
-- že nová příchozí zpráva počet znovu zvýší a že cizí ani pozastavený člen
-- přečtení nezapíše.
--
-- Běží proti LOKÁLNÍ databázi se stuby Supabase a všemi migracemi, NIKDY
-- proti produkci (scripts/test-migrace-na-cisto.sh, SQL_TESTY=1).
-- Vše v jedné transakci s ROLLBACK. Selhání assertu ukončí skript s chybou.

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
grant execute on all functions in schema testy to authenticated, anon;

begin;
set client_min_messages = warning;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000c1', 'precteni-a@example.com'),
  ('00000000-0000-0000-0000-0000000000c2', 'precteni-b@example.com')
on conflict do nothing;
insert into public.services (id, name) values
  ('c1000000-0000-0000-0000-000000000001', 'Precteni A'),
  ('c2000000-0000-0000-0000-000000000001', 'Precteni B');
insert into public.service_memberships (service_id, user_id, role) values
  ('c1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'owner'),
  ('c2000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c2', 'owner');
-- Aktivní předplatné (nárok access): bez něj je servis jen ke čtení a nezapíše nic, ani přečtení.
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
  ('c1000000-0000-0000-0000-000000000001', 'access', null, null, 'rucne'),
  ('c2000000-0000-0000-0000-000000000001', 'access', null, null, 'rucne');
-- Servis A: dvě konverzace (K1, K2), servis B: jedna (K3).
insert into public.sms_conversations (id, service_id, customer_phone) values
  ('c1000000-0000-0000-0000-0000000000a1', 'c1000000-0000-0000-0000-000000000001', '+420603000001'),
  ('c1000000-0000-0000-0000-0000000000a2', 'c1000000-0000-0000-0000-000000000001', '+420603000002'),
  ('c2000000-0000-0000-0000-0000000000b1', 'c2000000-0000-0000-0000-000000000001', '+420603000003');
insert into public.sms_messages (conversation_id, direction, body, sent_at) values
  ('c1000000-0000-0000-0000-0000000000a1', 'inbound',  'K1 prichozi 1', now() - interval '3 min'),
  ('c1000000-0000-0000-0000-0000000000a1', 'outbound', 'K1 odchozi',    now() - interval '2 min'),
  ('c1000000-0000-0000-0000-0000000000a1', 'inbound',  'K1 prichozi 2', now() - interval '1 min'),
  ('c1000000-0000-0000-0000-0000000000a2', 'inbound',  'K2 prichozi',   now() - interval '1 min'),
  ('c2000000-0000-0000-0000-0000000000b1', 'inbound',  'K3 prichozi',   now() - interval '1 min');

create temp table vysledek (n int);
grant all on vysledek to authenticated;

set client_min_messages = notice;

-- ── 1. Člen servisu A označí K1 – zápis projde přes všechny RLS politiky
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select testy.rovno(2::bigint, (select count(*) from public.sms_messages
  where conversation_id = 'c1000000-0000-0000-0000-0000000000a1' and direction = 'inbound' and read_at is null), '1 před otevřením K1: 2 nepřečtené');
with u as (
  update public.sms_messages set read_at = now()
   where conversation_id = 'c1000000-0000-0000-0000-0000000000a1' and direction = 'inbound' and read_at is null
  returning id
) insert into vysledek select count(*) from u;
select testy.rovno(2, (select n from vysledek), '1 označí obě příchozí zprávy K1');
select testy.rovno(0::bigint, (select count(*) from public.sms_messages
  where conversation_id = 'c1000000-0000-0000-0000-0000000000a1' and direction = 'inbound' and read_at is null), '1 K1 po přečtení: 0 (odznak zmizí)');
select testy.rovno(1::bigint, (select count(*) from public.sms_messages
  where conversation_id = 'c1000000-0000-0000-0000-0000000000a2' and direction = 'inbound' and read_at is null), '1 K2 zůstává nepřečtená (otevření jedné konverzace neoznačí jiné)');
select testy.rovno(true, (select read_at is null from public.sms_messages where body = 'K1 odchozi'), '1 odchozí zpráva se nemění');
-- Celkový počet pro menu (stejný dotaz jako useGlobalSmsUnreadCount).
select testy.rovno(1::bigint, (select count(*) from public.sms_messages m join public.sms_conversations c on c.id = m.conversation_id
  where c.service_id = 'c1000000-0000-0000-0000-000000000001' and m.direction = 'inbound' and m.read_at is null), '1 menu servisu A: 1');
reset role;

-- ── 2. Stav je v databázi: nové „přihlášení“ (jiná relace téhož uživatele) vidí 0
select set_config('request.jwt.claim.role', 'service_role', true);
select testy.rovno(2::bigint, (select count(*) from public.sms_messages
  where conversation_id = 'c1000000-0000-0000-0000-0000000000a1' and read_at is not null), '2 read_at je uložené v DB');

-- ── 3. Nová příchozí SMS počet znovu zvýší
insert into public.sms_messages (conversation_id, direction, body) values
  ('c1000000-0000-0000-0000-0000000000a1', 'inbound', 'K1 prichozi 3');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select testy.rovno(1::bigint, (select count(*) from public.sms_messages
  where conversation_id = 'c1000000-0000-0000-0000-0000000000a1' and direction = 'inbound' and read_at is null), '3 nová příchozí: K1 znovu 1');
reset role;

-- ── 4. Cizí servis přečtení nezapíše (a o zprávách se nedozví)
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c2', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
delete from vysledek;
with u as (
  update public.sms_messages set read_at = now()
   where conversation_id = 'c1000000-0000-0000-0000-0000000000a2' and direction = 'inbound' and read_at is null
  returning id
) insert into vysledek select count(*) from u;
select testy.rovno(0, (select n from vysledek), '4 člen servisu B neoznačí konverzaci servisu A');
reset role;
select set_config('request.jwt.claim.role', 'service_role', true);
select testy.rovno(true, (select read_at is null from public.sms_messages where body = 'K2 prichozi'), '4 K2 je pořád nepřečtená');

-- ── 5. Pozastavený člen přečtení nezapíše (nevidí data servisu)
update public.service_memberships set pozastaveno = true
 where user_id = '00000000-0000-0000-0000-0000000000c1' and service_id = 'c1000000-0000-0000-0000-000000000001';
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
delete from vysledek;
with u as (
  update public.sms_messages set read_at = now()
   where conversation_id = 'c1000000-0000-0000-0000-0000000000a2' and direction = 'inbound' and read_at is null
  returning id
) insert into vysledek select count(*) from u;
select testy.rovno(0, (select n from vysledek), '5 pozastavený člen neoznačí nic');
reset role;

rollback;
