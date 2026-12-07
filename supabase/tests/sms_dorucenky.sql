-- Doručenky SMS (sms_dorucenka, migrace 20261218120000_sms_dorucenky.sql).
--
-- Hlídá, že stav jde jen dopředu (pozdní „sent“ nepřepíše „delivered“,
-- konečné stavy se nepřepisují), že opakovaná doručenka nic nezmění, že
-- doručenka, která předběhne zápis zprávy, se převezme při insertu, že
-- přihlášený uživatel funkci nezavolá ani nečte odložené doručenky a že člen
-- servisu stav a kód chyby vidí (cizí servis ne).
--
-- Běží proti LOKÁLNÍ databázi se stuby Supabase a všemi migracemi, NIKDY
-- proti produkci (scripts/test-migrace-na-cisto.sh, SQL_TESTY=1).
-- Vše v jedné transakci s ROLLBACK. Telefonní čísla jsou smyšlená.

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
  ('00000000-0000-0000-0000-0000000000d1', 'dorucenky-a@example.com'),
  ('00000000-0000-0000-0000-0000000000d2', 'dorucenky-b@example.com')
on conflict do nothing;
insert into public.services (id, name) values
  ('d1000000-0000-0000-0000-000000000001', 'Dorucenky A'),
  ('d2000000-0000-0000-0000-000000000001', 'Dorucenky B');
insert into public.service_memberships (service_id, user_id, role) values
  ('d1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d1', 'owner'),
  ('d2000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d2', 'owner');
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
  ('d1000000-0000-0000-0000-000000000001', 'access', null, null, 'rucne'),
  ('d2000000-0000-0000-0000-000000000001', 'access', null, null, 'rucne');
insert into public.sms_conversations (id, service_id, customer_phone) values
  ('d1000000-0000-0000-0000-0000000000a1', 'd1000000-0000-0000-0000-000000000001', '+420603000101');
insert into public.sms_messages (conversation_id, direction, body, twilio_sid, status) values
  ('d1000000-0000-0000-0000-0000000000a1', 'outbound', 'Z1', 'SM00000000000000000000000000000001', 'queued'),
  ('d1000000-0000-0000-0000-0000000000a1', 'outbound', 'Z2', 'SM00000000000000000000000000000002', 'queued'),
  ('d1000000-0000-0000-0000-0000000000a1', 'inbound',  'P1', 'SM00000000000000000000000000000009', 'received');

set client_min_messages = notice;
select set_config('request.jwt.claim.role', 'service_role', true);

-- ── 1. Stav jde dopředu: queued → sent → delivered
select testy.rovno('aktualizovano', public.sms_dorucenka('SM00000000000000000000000000000001', 'sent', null), '1 queued → sent');
select testy.rovno('sent', (select status from public.sms_messages where body = 'Z1'), '1 status je sent');
select testy.rovno('aktualizovano', public.sms_dorucenka('SM00000000000000000000000000000001', 'delivered', null), '1 sent → delivered');
select testy.rovno(true, (select status = 'delivered' and status_zmenen_at is not null from public.sms_messages where body = 'Z1'), '1 status je delivered, čas změny vyplněný');

-- ── 2. Nejde zpátky, opakování nic nemění, konečný stav se nepřepisuje
select testy.rovno('beze_zmeny', public.sms_dorucenka('SM00000000000000000000000000000001', 'sent', null), '2 pozdní sent nepřepíše delivered');
select testy.rovno('beze_zmeny', public.sms_dorucenka('SM00000000000000000000000000000001', 'delivered', null), '2 opakovaná doručenka (idempotence)');
select testy.rovno('beze_zmeny', public.sms_dorucenka('SM00000000000000000000000000000001', 'undelivered', '30003'), '2 undelivered po delivered nic nezmění');
select testy.rovno(true, (select status = 'delivered' and chyba_kod is null from public.sms_messages where body = 'Z1'), '2 pořád delivered bez kódu chyby');

-- ── 3. Nedoručeno s kódem chyby
select testy.rovno('aktualizovano', public.sms_dorucenka('SM00000000000000000000000000000002', 'UNDELIVERED', '30003'), '3 queued → undelivered (velikost písmen nevadí)');
select testy.rovno(true, (select status = 'undelivered' and chyba_kod = '30003' from public.sms_messages where body = 'Z2'), '3 undelivered + kód 30003');
select testy.rovno('beze_zmeny', public.sms_dorucenka('SM00000000000000000000000000000002', 'delivered', null), '3 konečné stavy se mezi sebou nepřepisují');

-- ── 4. Neznámý stav, prázdný SID a příchozí zpráva
select testy.rovno('ignorovano', public.sms_dorucenka('SM00000000000000000000000000000001', 'neco', null), '4 neznámý stav se ignoruje');
select testy.rovno('ignorovano', public.sms_dorucenka('', 'sent', null), '4 prázdný SID se ignoruje');
select testy.rovno('odlozeno', public.sms_dorucenka('SM00000000000000000000000000000009', 'delivered', null), '4 příchozí zpráva se nemění (doručenka jen odložena)');
select testy.rovno('received', (select status from public.sms_messages where body = 'P1'), '4 příchozí má pořád received');
delete from public.sms_dorucenky_cekajici where twilio_sid = 'SM00000000000000000000000000000009';

-- ── 5. Doručenka předběhne zápis zprávy → převezme ji insert
select testy.rovno('odlozeno', public.sms_dorucenka('SM00000000000000000000000000000003', 'sent', null), '5 sent před zápisem: odloženo');
select testy.rovno('odlozeno', public.sms_dorucenka('SM00000000000000000000000000000003', 'delivered', null), '5 delivered před zápisem: odloženo');
select testy.rovno('odlozeno', public.sms_dorucenka('SM00000000000000000000000000000003', 'sent', null), '5 pozdní sent před zápisem');
select testy.rovno('delivered', (select status from public.sms_dorucenky_cekajici where twilio_sid = 'SM00000000000000000000000000000003'), '5 odložený stav je delivered (nejde zpátky ani v odkladu)');
insert into public.sms_messages (conversation_id, direction, body, twilio_sid, status) values
  ('d1000000-0000-0000-0000-0000000000a1', 'outbound', 'Z3', 'SM00000000000000000000000000000003', 'queued');
select testy.rovno('delivered', (select status from public.sms_messages where body = 'Z3'), '5 insert s queued převzal delivered');
select testy.rovno(0::bigint, (select count(*) from public.sms_dorucenky_cekajici where twilio_sid = 'SM00000000000000000000000000000003'), '5 odložená doručenka smazána');
select testy.rovno('beze_zmeny', public.sms_dorucenka('SM00000000000000000000000000000003', 'sent', null), '5 další pozdní sent nic nezmění');

-- ── 6. Přihlášený uživatel funkci nezavolá a odložené doručenky nečte
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
do $$
begin
  perform public.sms_dorucenka('SM00000000000000000000000000000002', 'delivered', null);
  raise exception 'FAIL 6: authenticated smí volat sms_dorucenka';
exception when insufficient_privilege then
  raise notice 'ok  6 authenticated nezavolá sms_dorucenka';
end $$;
do $$
begin
  perform 1 from public.sms_dorucenky_cekajici;
  raise exception 'FAIL 6: authenticated čte sms_dorucenky_cekajici';
exception when insufficient_privilege then
  raise notice 'ok  6 authenticated nečte sms_dorucenky_cekajici';
end $$;

-- ── 7. Člen servisu vidí stav a kód chyby, cizí servis ne
select testy.rovno('30003', (select chyba_kod from public.sms_messages where body = 'Z2'), '7 člen servisu A vidí kód chyby');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d2', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select testy.rovno(0::bigint, (select count(*) from public.sms_messages where conversation_id = 'd1000000-0000-0000-0000-0000000000a1'), '7 člen servisu B zprávy servisu A nevidí');
reset role;

-- ── 8. Pořadí stavů (shodné s PORADI_STAVU v smsDorucenky.ts)
select testy.rovno(true,
  public.sms_stav_poradi('queued') < public.sms_stav_poradi('sending')
  and public.sms_stav_poradi('sending') < public.sms_stav_poradi('sent')
  and public.sms_stav_poradi('sent') < public.sms_stav_poradi('delivered')
  and public.sms_stav_poradi('delivered') = public.sms_stav_poradi('failed')
  and public.sms_stav_poradi(null) = 0,
  '8 pořadí stavů');

rollback;
