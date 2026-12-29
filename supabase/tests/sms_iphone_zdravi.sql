-- Kondice iPhonu pro SMS (migrace 20270304120000_sms_iphone_zdravi.sql).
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
  ('00000000-0000-0000-0000-0000000002a1', 'zdravi-majitel@example.com'),
  ('00000000-0000-0000-0000-0000000002a2', 'zdravi-clen@example.com');
insert into public.services (id, name) values ('b1000000-0000-0000-0000-000000000001', 'Servis Zdraví');
insert into public.service_memberships (service_id, user_id, role) values
  ('b1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000002a1', 'owner'),
  ('b1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000002a2', 'member');
insert into public.sms_brany (service_id, cislo, token_otisk, sparovano_at, naposledy_at, pripraveno)
values ('b1000000-0000-0000-0000-000000000001', '+420601000071', public._sms_brana_otisk(repeat('k', 40)), now(), now(), true);
create function pg_temp.zdravi() returns jsonb language sql as $$ select public.sms_telefony_stav('b1000000-0000-0000-0000-000000000001') -> 0 -> 'zdravi' $$;

-- Telefon (anon s klíčem) hlásí, vstupy se kontrolují.
set local role anon;
select testy.ma_selhat($$select public.sms_brana_zdravi('nesmysl', 'server')$$, 'není spárovaný', 'jen s klíčem telefonu');
select testy.ma_selhat($$select public.sms_brana_zdravi(repeat('k', 40), 'jiny')$$, 'Neznámý režim', 'režim');
select testy.ma_selhat($$select public.sms_brana_zdravi(repeat('k', 40), null)$$, 'Neznámý režim', 'režim je povinný');
select testy.ma_selhat($$select public.sms_brana_zdravi(repeat('k', 40), 'zvuk', 101)$$, 'Baterie', 'baterie nad 100');
select testy.ma_selhat($$select public.sms_brana_zdravi(repeat('k', 40), 'zvuk', -1)$$, 'Baterie', 'záporná baterie');
select testy.ma_selhat($$select public.sms_brana_zdravi(repeat('k', 40), 'zvuk', p_duvod => 'signal')$$, 'Neznámý důvod', 'důvod');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000002a2","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000002a2', true);
select testy.rovno('null'::jsonb, pg_temp.zdravi(), 'starší aplikace nic nehlásí');
select public.sms_brana_zdravi(repeat('k', 40), 'server', 15, false, true, false, false, 'sluzba', '1.0 (4)');
select testy.rovno('{"rezim":"server","baterie":15,"nabijeni":false,"usporny":true,"oznameni":false,"zvuk_chyba":false,"duvod":"sluzba","verze":"1.0 (4)"}'::jsonb,
  pg_temp.zdravi(), 'běžný člen vidí kondici');
select public.sms_brana_zdravi(repeat('k', 40), 'zvuk', p_verze => '<b>' || repeat('x', 500));
select testy.rovno('{"rezim":"zvuk","baterie":null,"nabijeni":null,"usporny":null,"oznameni":null,"zvuk_chyba":null,"duvod":null,"verze":null}'::jsonb,
  pg_temp.zdravi(), 'neznámé údaje jsou null, podivná verze se zahodí');
reset role;
select testy.rovno(true, (select pripraveno and rezim = 'zvuk' and naposledy_at = now() from public.sms_brany where cislo = '+420601000071'), 'hlášení nemění stav pro odesílání');
-- Nově spárovaný telefon neukazuje baterii toho předchozího.
update public.sms_brany set zdravi_at = now() - interval '1 minute' where cislo = '+420601000071';
set local role authenticated;
select testy.rovno('null'::jsonb, pg_temp.zdravi(), 'údaje předchozího telefonu');
rollback;
