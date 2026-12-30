-- Kdo poslal SMS (migrace 20270315100000_sms_kdo_poslal.sql).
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
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000009a1', 'kdo-1@example.com'), ('00000000-0000-0000-0000-0000000009a2', 'kdo-2@example.com') on conflict do nothing;
insert into public.services (id, name) values ('a9000000-0000-0000-0000-000000000001', 'Servis Kdo'), ('a9000000-0000-0000-0000-000000000002', 'Cizí');
insert into public.service_memberships (service_id, user_id, role) values ('a9000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000009a1', 'owner'), ('a9000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000009a2', 'member');
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj)
select 'a9000000-0000-0000-0000-000000000001', m, null, case m when 'sms' then 100 end, 'rucne' from unnest(array['access', 'members', 'sms']) m
  on conflict (service_id, module) do update set active = true, quota = excluded.quota, valid_until = null;
insert into public.service_statuses (service_id, key, label, order_index, is_final) values ('a9000000-0000-0000-0000-000000000001', 'received', 'Přijato', 1, false), ('a9000000-0000-0000-0000-000000000002', 'received', 'Přijato', 1, false) on conflict do nothing;
insert into public.tickets (id, service_id, title, status, code) values
  ('a9000000-0000-0000-0000-000000000011', 'a9000000-0000-0000-0000-000000000001', 'A', 'received', 'KDO1'), ('a9000000-0000-0000-0000-000000000012', 'a9000000-0000-0000-0000-000000000001', 'B', 'received', 'KDO2'), ('a9000000-0000-0000-0000-000000000013', 'a9000000-0000-0000-0000-000000000002', 'C', 'received', 'KDO3');
insert into public.sms_conversations (id, service_id, customer_phone, ticket_id) values ('a9000000-0000-0000-0000-000000000021', 'a9000000-0000-0000-0000-000000000001', '+420601000901', 'a9000000-0000-0000-0000-000000000011');
insert into public.sms_rezervace (id, service_id, mesic, segmenty, klic, zdroj) values
  ('a9000000-0000-0000-0000-000000000031', 'a9000000-0000-0000-0000-000000000001', to_char(now(), 'YYYY-MM'), 1, 'k1', 'automatizace'), ('a9000000-0000-0000-0000-000000000032', 'a9000000-0000-0000-0000-000000000001', to_char(now(), 'YYYY-MM'), 1, 'k2', 'chat');
create function pg_temp.z(p_id text) returns text language sql as
$$ select concat_ws('|', coalesce(right(poslal::text, 2), '-'), coalesce(poslal_jak, '-'), coalesce(poslal_telefon, '-'), coalesce(right(zakazka_id::text, 2), '-')) from public.sms_messages where id = p_id::uuid $$;

-- Funkce (bez přihlášení): autor tak, jak ho předají, zakázka jen z téhož servisu.
insert into public.sms_messages (id, conversation_id, direction, body, poslal, poslal_jak, poslal_telefon, zakazka_id, sms_rezervace_id) values
  ('a9000000-0000-0000-0000-000000000041', 'a9000000-0000-0000-0000-000000000021', 'outbound', 'x', '00000000-0000-0000-0000-0000000009a2', 'clovek', null, 'a9000000-0000-0000-0000-000000000012', 'a9000000-0000-0000-0000-000000000032'),
  ('a9000000-0000-0000-0000-000000000042', 'a9000000-0000-0000-0000-000000000021', 'outbound', 'x', null, 'telefon', 'Brno', null, 'a9000000-0000-0000-0000-000000000032'),
  ('a9000000-0000-0000-0000-000000000043', 'a9000000-0000-0000-0000-000000000021', 'outbound', 'x', null, null, null, 'a9000000-0000-0000-0000-000000000013', 'a9000000-0000-0000-0000-000000000031'),
  ('a9000000-0000-0000-0000-000000000044', 'a9000000-0000-0000-0000-000000000021', 'outbound', 'x', null, null, null, null, 'a9000000-0000-0000-0000-000000000032'),
  ('a9000000-0000-0000-0000-000000000045', 'a9000000-0000-0000-0000-000000000021', 'inbound', 'x', '00000000-0000-0000-0000-0000000009a2', 'clovek', 'Brno', 'a9000000-0000-0000-0000-000000000012', null);
select testy.rovno('a2|clovek|-|12', pg_temp.z('a9000000-0000-0000-0000-000000000041'), 'člověk a jeho zakázka');
select testy.rovno('-|telefon|Brno|11', pg_temp.z('a9000000-0000-0000-0000-000000000042'), 'telefon pobočky, zakázka z chatu');
select testy.rovno('-|automaticky|-|11', pg_temp.z('a9000000-0000-0000-0000-000000000043'), 'automatická podle rezervace, cizí zakázka se nepřevezme');
select testy.rovno('-|-|-|11', pg_temp.z('a9000000-0000-0000-0000-000000000044'), 'neznámý autor zůstane prázdný');
select testy.rovno('-|-|-|-', pg_temp.z('a9000000-0000-0000-0000-000000000045'), 'příchozí autora nemá');
select testy.ma_selhat($$insert into public.sms_messages (conversation_id, direction, body, poslal_jak) values ('a9000000-0000-0000-0000-000000000021', 'outbound', 'x', 'jinak')$$, 'poslal_jak', 'neznámý způsob');

-- Přihlášený člen: nejde psát ani přepsat za někoho jiného.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000009a2","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000009a2', true), set_config('request.jwt.claim.role', 'authenticated', true);
insert into public.sms_messages (id, conversation_id, direction, body, poslal, poslal_jak, poslal_telefon) values ('a9000000-0000-0000-0000-000000000046', 'a9000000-0000-0000-0000-000000000021', 'outbound', 'x', '00000000-0000-0000-0000-0000000009a1', 'automaticky', 'Brno');
select testy.rovno('a2|clovek|-|11', pg_temp.z('a9000000-0000-0000-0000-000000000046'), 'přihlášený zapisuje sám za sebe');
update public.sms_messages set poslal = '00000000-0000-0000-0000-0000000009a1', poslal_jak = 'telefon', poslal_telefon = 'x', zakazka_id = null, read_at = now() where id = 'a9000000-0000-0000-0000-000000000041';
select testy.rovno('a2|clovek|-|12', pg_temp.z('a9000000-0000-0000-0000-000000000041'), 'autora člen nepřepíše');
update public.sms_messages set poslal = null where id = 'a9000000-0000-0000-0000-000000000041';
select testy.rovno('a2|clovek|-|12', pg_temp.z('a9000000-0000-0000-0000-000000000041'), 'ani nesmaže');
select testy.rovno(true, (select read_at is not null from public.sms_messages where id = 'a9000000-0000-0000-0000-000000000041'), 'přečtení se zapsalo');

-- Zrušený účet: zpráva zůstane, jen bez odkazu na člověka.
reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000009a1","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000009a1', true), set_config('request.jwt.claim.role', 'authenticated', true);
delete from auth.users where id = '00000000-0000-0000-0000-0000000009a2';
select testy.rovno('-|clovek|-|12', pg_temp.z('a9000000-0000-0000-0000-000000000041'), 'po zrušení účtu zůstane zpráva');
select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', '', true);
rollback;
\echo 'OK sms_kdo_poslal'
