-- Testy evidence nákladů (migrace 20261219100000_owner_spotreba.sql).
-- Jen LOKÁLNÍ databáze, vše v transakci s ROLLBACK:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/owner_spotreba.sql
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null
begin;
create schema if not exists testy;
create or replace function testy.ma_selhat(p_sql text, p_vzor text, p_popis text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then
    if sqlerrm not ilike '%' || p_vzor || '%' then raise exception 'FAIL %: čekal jsem „%“, přišla „%“', p_popis, p_vzor, sqlerrm; end if;
    raise notice 'ok  %', p_popis; return; end;
  raise exception 'FAIL %: mělo selhat, prošlo.', p_popis;
end $$;
create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text) returns void language plpgsql as $$
begin if p_ma is distinct from p_je then raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je; end if; raise notice 'ok  %', p_popis; end $$;
create or replace function testy.jako(p uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true); end $$;
grant usage on schema testy to authenticated, anon; grant execute on all functions in schema testy to authenticated, anon;
insert into auth.users (id, email, aud, role) values ('00000000-0000-0000-0000-0000000000a1', 'root@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000b1', 'vlastnik@test.local', 'authenticated', 'authenticated') on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1') on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name) values ('aaaaaaaa-0000-0000-0000-0000000000d1', 'SMS servis');
insert into public.sms_conversations (id, service_id, customer_phone) values ('aaaaaaaa-0000-0000-0000-0000000000e1', 'aaaaaaaa-0000-0000-0000-0000000000d1', '+420000000000');
insert into public.sms_messages (conversation_id, direction, body, sent_at) values
  ('aaaaaaaa-0000-0000-0000-0000000000e1', 'inbound', 'Dobrý den, kdy to bude?', now() - interval '1 day'),
  ('aaaaaaaa-0000-0000-0000-0000000000e1', 'inbound', repeat('ř', 140), now() - interval '1 day'),
  ('aaaaaaaa-0000-0000-0000-0000000000e1', 'outbound', 'Hotovo', now() - interval '1 day'),
  ('aaaaaaaa-0000-0000-0000-0000000000e1', 'inbound', 'stará', now() - interval '90 days');
insert into public.sms_rezervace (service_id, mesic, segmenty, klic, stav, created_at) values
  ('aaaaaaaa-0000-0000-0000-0000000000d1', to_char(now(), 'YYYY-MM'), 3, 'k1', 'odeslano', now() - interval '1 day'),
  ('aaaaaaaa-0000-0000-0000-0000000000d1', to_char(now(), 'YYYY-MM'), 5, 'k2', 'uvolneno', now() - interval '1 day');
insert into public.service_phone_numbers (service_id, twilio_number) values ('aaaaaaaa-0000-0000-0000-0000000000d1', '+420000000001');

set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000b1');
select testy.ma_selhat($$select * from public.owner_spotreba_servisu(now() - interval '30 days')$$, 'Jen majitel', 'vlastník servisu spotřebu všech nevidí');
select testy.ma_selhat($$select public._sms_segmentu('x')$$, 'permission denied', 'pomocná funkce není veřejná');
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno((select sms_odchozi_segmenty from public.owner_spotreba_servisu(now() - interval '30 days') where service_id = 'aaaaaaaa-0000-0000-0000-0000000000d1'), 4, 'odchozí: 3 segmenty z rezervace + 1 zpráva bez rezervace, uvolněná se nepočítá');
select testy.rovno((select sms_prichozi_zprav from public.owner_spotreba_servisu(now() - interval '30 days') where service_id = 'aaaaaaaa-0000-0000-0000-0000000000d1'), 2, 'příchozí jen v období');
select testy.rovno((select sms_prichozi_segmenty from public.owner_spotreba_servisu(now() - interval '30 days') where service_id = 'aaaaaaaa-0000-0000-0000-0000000000d1'), 4, 'příchozí segmenty: 1 + 3 (140 znaků s diakritikou)');
select testy.rovno((select telefonnich_cisel from public.owner_spotreba_servisu(now() - interval '30 days') where service_id = 'aaaaaaaa-0000-0000-0000-0000000000d1'), 1, 'aktivní číslo');
select testy.rovno((select count(*)::int from information_schema.columns where table_schema = 'public' and table_name = 'sms_messages' and column_name = 'body'), 1, 'kontrola: text zpráv existuje, ale funkce vrací jen počty');
select testy.ma_selhat($$select * from public.owner_spotreba_servisu(now() - interval '900 days')$$, '800 dní', 'limit období');
reset role;
rollback;
\o
\echo 'owner_spotreba: vše prošlo'
