-- Testy evidence souhlasů se SMS (migrace 20261212100000_sms_souhlasy.sql).
-- Jen proti LOKÁLNÍ databázi se stuby a všemi migracemi, nikdy proti produkci.
-- Vše v jedné transakci s ROLLBACK.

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
    raise notice 'ok  %', p_popis;
    return;
  end;
  raise exception 'FAIL %: mělo selhat, prošlo (%).', p_popis, p_sql;
end $$;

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
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'obsluha@example.com'),
  ('00000000-0000-0000-0000-0000000000b1', 'cizi@example.com')
on conflict do nothing;
insert into public.sms_cisla (twilio_number) values ('+420700000101') on conflict do nothing;
insert into public.services (id, name) values
  ('a1000000-0000-0000-0000-000000000001', 'Souhlas A'),
  ('b1000000-0000-0000-0000-000000000001', 'Souhlas B');
insert into public.service_memberships (service_id, user_id, role) values
  ('a1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'owner'),
  ('b1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000b1', 'owner');
insert into public.service_phone_numbers (service_id, twilio_number, is_pool_primary) values
  ('a1000000-0000-0000-0000-000000000001', '+420700000101', true);
insert into public.service_statuses (service_id, key, label) values
  ('a1000000-0000-0000-0000-000000000001', 'received', 'Přijato'),
  ('b1000000-0000-0000-0000-000000000001', 'received', 'Přijato') on conflict do nothing;
insert into public.tickets (id, service_id, customer_phone) values
  ('a1000000-0000-0000-0000-0000000000f1', 'a1000000-0000-0000-0000-000000000001', '+420602000001'),
  ('b1000000-0000-0000-0000-0000000000f1', 'b1000000-0000-0000-0000-000000000001', '+420602000001');
set client_min_messages = notice;

-- ── 1. Bez evidence nic: ani servisní (předchozí výslovný souhlas), žádné fiktivní souhlasy
select testy.rovno('bez_souhlasu', public.sms_smi_poslat('a1000000-0000-0000-0000-000000000001', '+420602000001', 'servisni') ->> 'duvod', '1 servisní bez souhlasu ne');
select testy.rovno('bez_souhlasu', public.sms_smi_poslat('a1000000-0000-0000-0000-000000000001', '+420602000001', 'servisni', true) ->> 'duvod', '1 ani ruční zpráva bez podnětu zákazníka');
select testy.rovno('bez_souhlasu', public.sms_smi_poslat('a1000000-0000-0000-0000-000000000001', '+420602000001', 'recenze') ->> 'duvod', '1 recenze bez souhlasu ne');
select testy.rovno('bez_souhlasu', public.sms_smi_poslat('a1000000-0000-0000-0000-000000000001', '+420602000001', 'marketing') ->> 'duvod', '1 marketing bez souhlasu ne');
select testy.rovno(0::bigint, (select count(*) from public.sms_souhlasy), '1 migrace nic nevytvořila');

-- ── 2. Obsluha v aplikaci: doložitelnost, oprávnění, povolené způsoby
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select testy.ma_selhat($$select public.sms_souhlas_zapis('a1000000-0000-0000-0000-000000000001', '+420602000001', 'recenze', true, 'karta_zakaznika', 'Souhlasím…', '{}')$$,
  'doložen', '2 karta bez dokladu neprojde');
select testy.ma_selhat($$select public.sms_souhlas_zapis('a1000000-0000-0000-0000-000000000001', '+420602000001', 'recenze', true, 'prijem_zakazky', 'Souhlasím…', '{"ticket_id":"b1000000-0000-0000-0000-0000000000f1"}')$$,
  'zakázku servisu', '2 příjem s cizí zakázkou neprojde');
select testy.ma_selhat($$select public.sms_souhlas_zapis('a1000000-0000-0000-0000-000000000001', '+420602000001', 'marketing', true, 'webova_objednavka', 'Souhlasím…', '{}')$$,
  'jen server', '2 aplikace nesmí zapsat způsob webová objednávka');
select testy.ma_selhat($$select public.sms_souhlas_zapis('a1000000-0000-0000-0000-000000000001', '602000001', 'recenze', true, 'karta_zakaznika', 'x', '{"poznamka":"y"}')$$,
  'mezinárodním', '2 telefon bez předvolby neprojde');
select testy.ma_selhat($$select public.sms_souhlas_zapis('a1000000-0000-0000-0000-000000000001', '+420602000001', 'recenze', true, 'karta_zakaznika', '', '{"poznamka":"formulář"}')$$,
  'check', '2 udělení bez znění neprojde');
select public.sms_souhlas_zapis('a1000000-0000-0000-0000-000000000001', '+420602000001', 'recenze', true, 'prijem_zakazky',
  'Souhlasím se zasláním SMS se žádostí o hodnocení servisu Souhlas A.', '{"ticket_id":"a1000000-0000-0000-0000-0000000000f1"}');
select public.sms_souhlas_zapis('a1000000-0000-0000-0000-000000000001', '+420602000001', 'marketing', true, 'karta_zakaznika',
  'Souhlasím se zasíláním obchodních sdělení SMS od servisu Souhlas A.', '{"poznamka":"podepsaný formulář 12. 12."}');
select testy.ma_selhat($$update public.sms_souhlasy set udelen = false$$, 'permission denied', '2 klient nemění evidenci');
select testy.rovno(2::bigint, (select count(*) from public.sms_souhlasy), '2 člen vidí své záznamy');
select testy.rovno(true, (public.sms_souhlasy_stav('a1000000-0000-0000-0000-000000000001', '+420602000001') -> 'aktualni' -> 'recenze' ->> 'udelen')::boolean, '2 stav: recenze udělena');

-- Cizí člen nevidí ani nezapíše.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
select testy.rovno(0::bigint, (select count(*) from public.sms_souhlasy), '2 cizí servis nevidí záznamy');
select testy.ma_selhat($$select public.sms_souhlas_zapis('a1000000-0000-0000-0000-000000000001', '+420602000001', 'marketing', false, 'karta_zakaznika')$$,
  'oprávnění', '2 cizí servis nezapíše');
select testy.ma_selhat($$select public.sms_souhlasy_stav('a1000000-0000-0000-0000-000000000001', '+420602000001')$$, 'členem', '2 cizí servis nečte stav');
select testy.ma_selhat($$select public.sms_smi_poslat('a1000000-0000-0000-0000-000000000001', '+420602000001', 'servisni')$$, 'permission denied', '2 klient nevolá sms_smi_poslat');
reset role;
select set_config('request.jwt.claim.role', 'service_role', true);
select testy.ma_selhat($$update public.sms_souhlasy set udelen = false$$, 'nemění', '2 ani server evidenci nepřepíše');

select testy.rovno(true, (public.sms_smi_poslat('a1000000-0000-0000-0000-000000000001', '+420602000001', 'recenze') ->> 'smi')::boolean, '2 recenze se souhlasem smí');

-- ── 3. STOP odvolá vše, START obnoví jen servisní
select public.sms_vazba_pro_odeslani('a1000000-0000-0000-0000-000000000001', '+420700000101', '+420602000001');
select public.sms_prijmi('SMSOUHLAS1', '+420700000101', '+420602000001', 'STOP');
select testy.rovno('odvolano', public.sms_smi_poslat('a1000000-0000-0000-0000-000000000001', '+420602000001', 'servisni', true) ->> 'duvod', '3 po STOP ani odpověď');
select testy.rovno('odvolano', public.sms_smi_poslat('a1000000-0000-0000-0000-000000000001', '+420602000001', 'recenze') ->> 'duvod', '3 po STOP recenze ne');
select testy.rovno(3::bigint, (select count(*) from public.sms_souhlasy where zpusob = 'sms_stop' and not udelen), '3 STOP zapsal 3 odvolání');
select public.sms_prijmi('SMSOUHLAS2', '+420700000101', '+420602000001', 'START');
select testy.rovno(true, (public.sms_smi_poslat('a1000000-0000-0000-0000-000000000001', '+420602000001', 'servisni') ->> 'smi')::boolean, '3 START obnovil servisní');
select testy.rovno('odvolano', public.sms_smi_poslat('a1000000-0000-0000-0000-000000000001', '+420602000001', 'recenze') ->> 'duvod', '3 START neobnovil recenze');
select testy.rovno('odvolano', public.sms_smi_poslat('a1000000-0000-0000-0000-000000000001', '+420602000001', 'marketing') ->> 'duvod', '3 START neobnovil marketing');
select testy.rovno(1::bigint, (select count(*) from public.sms_souhlasy where zpusob = 'sms_start'), '3 START jen jeden záznam (servisní)');

-- ── 4. Výjimka: odpověď na zprávu od zákazníka (odvoláno v kartě, ne STOP)
select public.sms_souhlas_zapis('a1000000-0000-0000-0000-000000000001', '+420602000001', 'servisni', false, 'karta_zakaznika');
select testy.rovno('odvolano', public.sms_smi_poslat('a1000000-0000-0000-0000-000000000001', '+420602000001', 'servisni', true) ->> 'duvod', '4 bez zprávy od zákazníka ani odpověď');
-- Zákazník napíše až po odvolání (v jedné transakci je now() stejné, proto +1 s).
insert into public.sms_messages (conversation_id, direction, body, sent_at)
select id, 'inbound', 'Dobrý den, je hotovo?', now() + interval '1 second' from public.sms_conversations
 where service_id = 'a1000000-0000-0000-0000-000000000001' and customer_phone = '+420602000001';
select testy.rovno('odpoved_zakaznikovi', public.sms_smi_poslat('a1000000-0000-0000-0000-000000000001', '+420602000001', 'servisni', true) ->> 'vyjimka', '4 ruční odpověď na zprávu zákazníka smí');
select testy.rovno('odvolano', public.sms_smi_poslat('a1000000-0000-0000-0000-000000000001', '+420602000001', 'servisni', false) ->> 'duvod', '4 automatizace ani tak ne');
select testy.rovno('odvolano', public.sms_smi_poslat('a1000000-0000-0000-0000-000000000001', '+420602000001', 'recenze', true) ->> 'duvod', '4 výjimka neplatí pro recenze');
select testy.rovno('odvolano', public.sms_smi_poslat('a1000000-0000-0000-0000-000000000001', '+420602000001', 'marketing', true) ->> 'duvod', '4 výjimka neplatí pro marketing');

-- ── 5. Zákazník bez jakéhokoli záznamu napíše sám: jen ruční odpověď, nic víc
insert into public.sms_conversations (service_id, customer_phone) values ('a1000000-0000-0000-0000-000000000001', '+420602000009');
insert into public.sms_messages (conversation_id, direction, body, sent_at)
select id, 'inbound', 'Dotaz', now() from public.sms_conversations
 where service_id = 'a1000000-0000-0000-0000-000000000001' and customer_phone = '+420602000009';
select testy.rovno('odpoved_zakaznikovi', public.sms_smi_poslat('a1000000-0000-0000-0000-000000000001', '+420602000009', 'servisni', true) ->> 'vyjimka', '5 ruční odpověď bez evidence smí');
select testy.rovno('bez_souhlasu', public.sms_smi_poslat('a1000000-0000-0000-0000-000000000001', '+420602000009', 'servisni', false) ->> 'duvod', '5 automatizace bez souhlasu ne');
select testy.rovno('bez_souhlasu', public.sms_smi_poslat('a1000000-0000-0000-0000-000000000001', '+420602000009', 'recenze', true) ->> 'duvod', '5 recenze bez souhlasu ne');
select testy.rovno(0::bigint, (select count(*) from public.sms_souhlasy where customer_phone = '+420602000009'), '5 výjimka nezapsala souhlas');

-- ── 6. Pozastavený člen a vypnutý servis: nic nečtou ani nezapíší; server (STOP/START, historie) dál
update public.service_memberships set pozastaveno = true
 where service_id = 'a1000000-0000-0000-0000-000000000001' and user_id = '00000000-0000-0000-0000-0000000000a1';
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select testy.rovno(0::bigint, (select count(*) from public.sms_souhlasy), '6 pozastavený člen nevidí souhlasy');
select testy.ma_selhat($$select public.sms_souhlasy_stav('a1000000-0000-0000-0000-000000000001', '+420602000001')$$, 'pozastavené', '6 pozastavený nečte stav');
select testy.ma_selhat($$select public.sms_souhlas_zapis('a1000000-0000-0000-0000-000000000001', '+420602000001', 'marketing', false, 'karta_zakaznika')$$, 'pozastavené', '6 pozastavený nezapíše');
reset role;
select set_config('request.jwt.claim.role', 'service_role', true);
update public.service_memberships set pozastaveno = false
 where service_id = 'a1000000-0000-0000-0000-000000000001' and user_id = '00000000-0000-0000-0000-0000000000a1';
update public.services set active = false where id = 'a1000000-0000-0000-0000-000000000001';
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select testy.rovno(0::bigint, (select count(*) from public.sms_souhlasy), '6 člen vypnutého servisu nevidí souhlasy');
select testy.ma_selhat($$select public.sms_souhlasy_stav('a1000000-0000-0000-0000-000000000001', '+420602000001')$$, 'vypnutý', '6 vypnutý servis nečte stav');
reset role;
select set_config('request.jwt.claim.role', 'service_role', true);
select public.sms_prijmi('SMSOUHLAS6', '+420700000101', '+420602000001', 'STOP');
select testy.rovno(true, (select count(*) from public.sms_souhlasy where service_id = 'a1000000-0000-0000-0000-000000000001') > 0, '6 historie zůstává');

rollback;
\echo 'sms_souhlasy: vše prošlo'
