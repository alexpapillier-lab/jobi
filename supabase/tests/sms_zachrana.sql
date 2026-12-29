-- Záchrana neodeslané SMS (migrace 20270304110000_sms_zachrana_neodeslane.sql).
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
  ('00000000-0000-0000-0000-0000000002a1', 'zachrana-majitel@example.com'),
  ('00000000-0000-0000-0000-0000000002a2', 'zachrana-brno@example.com'),
  ('00000000-0000-0000-0000-0000000002a3', 'zachrana-cizi@example.com') on conflict do nothing;
insert into public.services (id, name) values
  ('b1000000-0000-0000-0000-000000000001', 'Servis Záchrana'),
  ('b2000000-0000-0000-0000-000000000001', 'Servis Soused');
insert into public.service_memberships (service_id, user_id, role) values
  ('b1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000002a1', 'owner'),
  ('b1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000002a2', 'member'),
  ('b2000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000002a3', 'owner');
insert into public.service_entitlements (service_id, module, active, quota, zdroj)
select s.id, m, true, case m when 'sms' then 1 end, 'rucne' from public.services s cross join unnest(array['sms', 'access', 'members', 'branches']) m
 where s.id in ('b1000000-0000-0000-0000-000000000001', 'b2000000-0000-0000-0000-000000000001')
  on conflict (service_id, module) do update set active = true, quota = excluded.quota, valid_until = null;
insert into public.sms_cisla (twilio_number) values ('+420700000092') on conflict do nothing;
insert into public.service_phone_numbers (service_id, twilio_number) values
  ('b1000000-0000-0000-0000-000000000001', '+420700000092'), ('b2000000-0000-0000-0000-000000000001', '+420700000092');
create temp table t (k text primary key, v text) on commit drop;
grant all on t to authenticated, anon;
create function pg_temp.jako(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p::text, true), set_config('request.jwt.claim.role', 'authenticated', true) $$;

-- ── Číslo Jobi ──
select testy.rovno('+420700000092', public.sms_cislo_jobi('b1000000-0000-0000-0000-000000000001'), 'hlavní číslo z Twilia');
select pg_temp.jako('00000000-0000-0000-0000-0000000002a1');
set local role authenticated;
insert into t values ('kod', public.sms_brana_zaloz('b1000000-0000-0000-0000-000000000001', '601000071'));
reset role;
insert into t select 'klic', public.sms_brana_sparuj((select v from t where k = 'kod')) ->> 'klic';
select testy.rovno('+420601000071iphone', (select twilio_number || druh from public.service_phone_numbers where service_id = 'b1000000-0000-0000-0000-000000000001'), 'hlavní číslo je iPhone');
set local role authenticated;
select testy.rovno('+420700000092', public.sms_cislo_jobi('b1000000-0000-0000-0000-000000000001'), 'dřívější číslo Jobi zůstává k dispozici');
select testy.ma_selhat($$select public.sms_cislo_jobi('b2000000-0000-0000-0000-000000000001')$$, 'nemáte přístup', 'cizí servis číslo nezjistí');
reset role;
update public.sms_cisla set aktivni = false where twilio_number = '+420700000092';
select testy.rovno(null::text, public.sms_cislo_jobi('b1000000-0000-0000-0000-000000000001'), 'vyřazené číslo se nenabízí');
update public.sms_cisla set aktivni = true where twilio_number = '+420700000092';

-- ── Stažení z fronty ──
select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'service_role', true);
insert into public.branches (id, service_id, name) values
  ('b1000000-0000-0000-0000-0000000000b1', 'b1000000-0000-0000-0000-000000000001', 'Praha'),
  ('b1000000-0000-0000-0000-0000000000b2', 'b1000000-0000-0000-0000-000000000001', 'Brno');
update public.service_memberships set home_branch_id = 'b1000000-0000-0000-0000-0000000000b2', capabilities = '{"branch_only": true}'
 where user_id = '00000000-0000-0000-0000-0000000002a2';
insert into public.service_statuses (service_id, key, label, order_index, is_final)
  values ('b1000000-0000-0000-0000-000000000001', 'received', 'Přijato', 1, false) on conflict do nothing;
insert into public.tickets (id, service_id, branch_id, code, title, status, customer_name, customer_phone) values
  ('b1000000-0000-0000-0000-0000000000e1', 'b1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-0000000000b1', 'SMSZ1', 'x', 'received', 'A', '+420601000061');
insert into public.sms_conversations (id, service_id, customer_phone, ticket_id) values
  ('b1000000-0000-0000-0000-0000000000c1', 'b1000000-0000-0000-0000-000000000001', '+420601000061', 'b1000000-0000-0000-0000-0000000000e1');
create function pg_temp.zprava(p_id uuid) returns void language sql as $$
  insert into public.sms_messages (id, conversation_id, direction, body, status, twilio_sid)
  select p_id, 'b1000000-0000-0000-0000-0000000000c1', 'outbound', 'Hotovo', 'accepted',
         public.sms_brana_zarad('b1000000-0000-0000-0000-000000000001', '+420601000071', '+420601000061', 'Hotovo', gen_random_uuid()) ->> 'sid' $$;
create function pg_temp.stav(p_id uuid) returns text language sql as $$ select status || ' ' || coalesce(chyba_kod, '-') from public.sms_messages where id = p_id $$;
select pg_temp.zprava('b1000000-0000-0000-0000-0000000000d1');
select pg_temp.jako('00000000-0000-0000-0000-0000000002a3');
set local role authenticated;
select testy.ma_selhat($$select public.sms_brana_stahni('b1000000-0000-0000-0000-0000000000d1')$$, 'nemáte přístup', 'cizí servis zprávu nestáhne');
reset role;
select pg_temp.jako('00000000-0000-0000-0000-0000000002a2');
set local role authenticated;
select testy.ma_selhat($$select public.sms_brana_stahni('b1000000-0000-0000-0000-0000000000d1')$$, 'nemáte přístup', 'člen jiné pobočky zprávu nestáhne');
select testy.ma_selhat($$select public.sms_brana_stahni(gen_random_uuid())$$, 'nemáte přístup', 'neznámá zpráva');
reset role;
select testy.rovno('accepted -', pg_temp.stav('b1000000-0000-0000-0000-0000000000d1'), 'zpráva dál čeká');
select pg_temp.jako('00000000-0000-0000-0000-0000000002a1');
set local role authenticated;
select testy.rovno('stazeno', public.sms_brana_stahni('b1000000-0000-0000-0000-0000000000d1'), 'majitel ji stáhne');
select testy.rovno('stazeno', public.sms_brana_stahni('b1000000-0000-0000-0000-0000000000d1'), 'druhé kliknutí nevadí');
reset role;
select testy.rovno('canceled iphone_stazeno', pg_temp.stav('b1000000-0000-0000-0000-0000000000d1'), 'chat ví, že neodejde');
select testy.rovno(0, jsonb_array_length(public.sms_brana_vyzvedni((select v from t where k = 'klic'), true) -> 'zpravy'), 'telefon staženou zprávu nedostane');
select testy.rovno(0::bigint, (select count(*) from public.sms_brana_fronta where stav = 'propadlo' and text is not null), 'text z fronty zmizel');
-- Vyzvednutá už stáhnout nejde.
select pg_temp.zprava('b1000000-0000-0000-0000-0000000000d2');
insert into t select 'z2', public.sms_brana_vyzvedni((select v from t where k = 'klic'), true) -> 'zpravy' -> 0 ->> 'id';
set local role authenticated;
select testy.rovno('nejde', public.sms_brana_stahni('b1000000-0000-0000-0000-0000000000d2'), 'telefon ji už má');
reset role;
select public.sms_brana_vysledek((select v from t where k = 'klic'), (select v::uuid from t where k = 'z2'), true);
select testy.rovno('sent -', pg_temp.stav('b1000000-0000-0000-0000-0000000000d2'), 'výsledek telefonu platí');
set local role authenticated;
select testy.rovno('nejde', public.sms_brana_stahni('b1000000-0000-0000-0000-0000000000d2'), 'odeslaná se nestahuje');
set local role anon;
select testy.ma_selhat($$select public.sms_brana_stahni('b1000000-0000-0000-0000-0000000000d2')$$, 'permission denied', 'bez přihlášení nic');
reset role;
select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'service_role', true);

-- ── Jedna náhrada na zprávu, z čísla Jobi platí balíček ──
insert into t select 'r', public.sms_rezervuj('b1000000-0000-0000-0000-000000000001', 1, 'nahrada:d1', 0, 'chat', true) ->> 'id';
select testy.rovno('probiha', public.sms_rezervuj('b1000000-0000-0000-0000-000000000001', 1, 'nahrada:d1', 0, 'chat', false) ->> 'vysledek', 'druhé okno neodešle ani druhou cestou');
select public.sms_rezervace_dokonci((select v::uuid from t where k = 'r'), 'uvolneno', null, 'odmítnuto');
select testy.rovno('rezervovano', public.sms_rezervuj('b1000000-0000-0000-0000-000000000001', 1, 'nahrada:d1', 0, 'chat', false) ->> 'vysledek', 'po jistém odmítnutí jde zkusit druhá cesta');
select testy.rovno(1, public._sms_spotreba_rezervaci('b1000000-0000-0000-0000-000000000001', to_char(now() at time zone 'UTC', 'YYYY-MM')), 'z čísla Jobi se počítá do balíčku');
select public.sms_rezervace_dokonci((select v::uuid from t where k = 'r'), 'odeslano', 'SMx');
select testy.rovno('uz_odeslano', public.sms_rezervuj('b1000000-0000-0000-0000-000000000001', 1, 'nahrada:d1', 0, 'chat', true) ->> 'vysledek', 'potom už nikdy');
select testy.rovno('vycerpano', public.sms_rezervuj('b1000000-0000-0000-0000-000000000001', 1, 'nahrada:d2', 0, 'chat', false) ->> 'vysledek', 'balíček platí i pro náhradu');
insert into public.sms_messages (conversation_id, direction, body, nahrazuje_id) values ('b1000000-0000-0000-0000-0000000000c1', 'outbound', 'Hotovo', 'b1000000-0000-0000-0000-0000000000d1');
select testy.ma_selhat($$insert into public.sms_messages (conversation_id, direction, body, nahrazuje_id) values ('b1000000-0000-0000-0000-0000000000c1', 'outbound', 'Hotovo', 'b1000000-0000-0000-0000-0000000000d1')$$, 'sms_messages_nahrazuje_uq', 'dvě náhrady téže zprávy');

-- ── Po přepnutí na iPhone je číslo Jobi pořád bezpečné ──
select testy.rovno('ok', public.sms_vazba_pro_odeslani('b1000000-0000-0000-0000-000000000001', '+420700000092', '+420601000061') ->> 'stav', 'vazba na dřívější číslo');
select testy.rovno('kolize', public.sms_vazba_pro_odeslani('b2000000-0000-0000-0000-000000000001', '+420700000092', '+420601000061') ->> 'stav', 'soused zákazníka nepřevezme');
select testy.rovno('b1000000-0000-0000-0000-000000000001', public.sms_prijmi('SMZACHRANA1', '+420700000092', '+420601000061', 'Diky') ->> 'service_id', 'odpověď na číslo Jobi dojde do správného servisu');
select testy.rovno('+420601000071', public.sms_cislo_pro_odeslani('b1000000-0000-0000-0000-000000000001', '+420601000061', null, true) ->> 'cislo', 'další zprávy jdou zase z iPhonu');
select public.sms_vazba_pro_odeslani('b2000000-0000-0000-0000-000000000001', '+420700000092', '+420601000062');
select testy.rovno('kolize', public.sms_vazba_pro_odeslani('b1000000-0000-0000-0000-000000000001', '+420700000092', '+420601000062') ->> 'stav', 'zákazníka jiného servisu číslo Jobi nepustí');
select public.sms_vazba_pro_odeslani('b1000000-0000-0000-0000-000000000001', '+420601000071', '+420601000061');
select public.sms_prijmi('SMZACHRANA2', '+420700000092', '+420601000061', 'STOP');
select testy.rovno('odhlaseno', public.sms_vazba_pro_odeslani('b1000000-0000-0000-0000-000000000001', '+420601000071', '+420601000061') ->> 'stav', 'STOP na číslo Jobi platí i pro iPhone');
rollback;
