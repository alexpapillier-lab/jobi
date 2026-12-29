-- Zkušební SMS v průvodci zapojením iPhonu (migrace 20270304150000_sms_iphone_zkouska.sql).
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
  ('00000000-0000-0000-0000-0000000006a1', 'zkouska-majitel@example.com'),
  ('00000000-0000-0000-0000-0000000006a2', 'zkouska-clen@example.com') on conflict do nothing;
insert into public.services (id, name) values
  ('a6000000-0000-0000-0000-000000000001', 'Servis Zkouška'),
  ('a6000000-0000-0000-0000-000000000002', 'Servis Jiný');
insert into public.service_memberships (service_id, user_id, role) values
  ('a6000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000006a1', 'owner'),
  ('a6000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000006a2', 'member');
insert into public.service_entitlements (service_id, module, active, quota) values
  ('a6000000-0000-0000-0000-000000000001', 'sms', true, 1)
  on conflict (service_id, module) do update set active = true, quota = 1, valid_until = null;
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj)
select 'a6000000-0000-0000-0000-000000000001', m, null, null, 'rucne' from unnest(array['access', 'members']) m
  on conflict (service_id, module) do update set active = true, quota = null, valid_until = null;
create temp table t (k text primary key, v text) on commit drop;
grant all on t to authenticated, anon;
create function pg_temp.jako(p_uid text, p_role text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', p_role)::text, true),
         set_config('request.jwt.claim.sub', p_uid, true), set_config('request.jwt.claim.role', p_role, true) $$;
create function pg_temp.zkus(p_tel text, p_souhlas boolean, p_klic text) returns jsonb language sql as
$$ select public.sms_brana_zkouska('a6000000-0000-0000-0000-000000000001', p_tel, p_souhlas, p_klic) $$;
create function pg_temp.stav() returns jsonb language sql as
$$ select public.sms_brana_zkouska_stav('a6000000-0000-0000-0000-000000000001') $$;

set local role anon;
select pg_temp.jako('', 'anon');
select testy.ma_selhat($$select pg_temp.zkus('601000611', true, 'klic-0001')$$, 'permission denied', 'nepřihlášený');
select testy.ma_selhat($$select pg_temp.stav()$$, 'permission denied', 'nepřihlášený stav');
set local role authenticated;
select pg_temp.jako('00000000-0000-0000-0000-0000000006a2', 'authenticated');
select testy.ma_selhat($$select pg_temp.zkus('601000611', true, 'klic-0001')$$, 'majitel nebo správce', 'běžný člen neposílá');
select testy.ma_selhat($$select pg_temp.stav()$$, 'majitel nebo správce', 'běžný člen stav nevidí');
select pg_temp.jako('00000000-0000-0000-0000-0000000006a1', 'authenticated');
select testy.ma_selhat($$select public.sms_brana_zkouska('a6000000-0000-0000-0000-000000000002', '601000611', true, 'klic-0001')$$, 'majitel nebo správce', 'cizí servis');
select testy.ma_selhat($$select pg_temp.zkus('601000611', true, 'klic-0001')$$, 'není spárovaný', 'bez telefonu');
insert into t values ('kod', public.sms_brana_zaloz('a6000000-0000-0000-0000-000000000001', '601000691'));
select testy.ma_selhat($$select pg_temp.zkus('601000611', true, 'klic-0001')$$, 'není spárovaný', 'rozpracované párování nestačí');
insert into t select 'klic', public.sms_brana_sparuj((select v from t where k = 'kod')) ->> 'klic';

-- ── Odmítnutí ──
select testy.rovno(null::jsonb, pg_temp.stav(), 'zatím žádná zkouška');
select testy.ma_selhat($$select pg_temp.zkus('123', true, 'klic-0001')$$, 'platné číslo', 'krátké číslo');
select testy.ma_selhat($$select pg_temp.zkus('+4915112345678', true, 'klic-0001')$$, 'platné číslo', 'nepovolená předvolba');
select testy.ma_selhat($$select pg_temp.zkus('601000691', true, 'klic-0001')$$, 'jiný telefon', 'sám sobě');
select testy.ma_selhat($$select pg_temp.zkus('601000611', false, 'klic-0001')$$, 'souhlasíte', 'bez potvrzení');
select testy.ma_selhat($$select pg_temp.zkus('601000611', true, 'x')$$, 'klíč', 'bez klíče');
reset role;
select testy.rovno(0::bigint, (select count(*) from public.sms_brana_fronta where service_id = 'a6000000-0000-0000-0000-000000000001'), 'odmítnuté nic nezařadí');

-- ── Odeslání a odpověď ──
set local role authenticated;
select testy.rovno('ok', pg_temp.zkus('601 000 611', true, 'klic-0001') ->> 'vysledek', 'pošle se');
select testy.rovno('ok', pg_temp.zkus('601 000 611', true, 'klic-0001') ->> 'vysledek', 'opakování projde');
select testy.rovno('+420601000611 accepted false false', (select concat_ws(' ', s ->> 'telefon', s ->> 'status', s ->> 'vyzvednuto', s ->> 'odpoved') from pg_temp.stav() s), 'čeká na telefon');
reset role;
select testy.rovno(1::bigint, (select count(*) from public.sms_brana_fronta where service_id = 'a6000000-0000-0000-0000-000000000001'), 'opakování druhou SMS nepošle');
select testy.rovno(true, (select udelen and created_by = '00000000-0000-0000-0000-0000000006a1' from public.sms_souhlasy where service_id = 'a6000000-0000-0000-0000-000000000001'), 'souhlas je v evidenci i s tím, kdo ho potvrdil');
select testy.rovno(0, public._sms_spotreba_rezervaci('a6000000-0000-0000-0000-000000000001', to_char(now() at time zone 'UTC', 'YYYY-MM')), 'do balíčku se nepočítá');
set local role authenticated;
create temp table z on commit drop as select x from jsonb_array_elements(public.sms_brana_vyzvedni((select v from t where k = 'klic'), true) -> 'zpravy') x;
select testy.rovno('+420601000611', (select x ->> 'telefon' from z), 'telefon zprávu dostal');
select testy.rovno(true, (select x ->> 'text' like 'Zkušební zpráva%- Servis Zkouška%STOP.' from z), 'pevný text s podpisem a odhlášením');
select testy.rovno('true', pg_temp.stav() ->> 'vyzvednuto', 'telefon si ji vyzvedl');
select public.sms_brana_vysledek((select v from t where k = 'klic'), (select (x ->> 'id')::uuid from z), true);
select testy.rovno('sent false', (select concat_ws(' ', s ->> 'status', s ->> 'odpoved') from pg_temp.stav() s), 'odešla');
select public.sms_brana_prijmi((select v from t where k = 'klic'), gen_random_uuid(), '+420601000611', 'Ano');
select testy.rovno('true', pg_temp.stav() ->> 'odpoved', 'odpověď dorazila');

-- ── Neúspěch, strop a STOP ──
select pg_temp.zkus('601000612', true, 'klic-0002');
select testy.rovno('false', pg_temp.stav() ->> 'odpoved', 'nová zkouška začíná od začátku');
create temp table z2 on commit drop as select x from jsonb_array_elements(public.sms_brana_vyzvedni((select v from t where k = 'klic'), true) -> 'zpravy') x;
select public.sms_brana_vysledek((select v from t where k = 'klic'), (select (x ->> 'id')::uuid from z2), false);
select testy.rovno('failed iphone_odmitnuto', (select concat_ws(' ', s ->> 'status', s ->> 'chyba_kod') from pg_temp.stav() s), 'důvod neúspěchu');
select public.sms_brana_prijmi((select v from t where k = 'klic'), gen_random_uuid(), '+420601000611', 'STOP');
select testy.ma_selhat($$select pg_temp.zkus('601000611', true, 'klic-0003')$$, 'odhlášené', 'po STOP se nepošle ani s potvrzením');
select pg_temp.zkus('601000613', true, 'klic-0003'), pg_temp.zkus('601000613', false, 'klic-0004'), pg_temp.zkus('601000613', true, 'klic-0005');
select testy.ma_selhat($$select pg_temp.zkus('601000613', true, 'klic-0006')$$, 'Za posledních 24 hodin', 'šestá už ne');
select testy.rovno('ok', pg_temp.zkus('601000613', true, 'klic-0005') ->> 'vysledek', 'opakování poslední strop nezastaví');
select public.sms_brana_odpoj('a6000000-0000-0000-0000-000000000001');
select testy.rovno(null::jsonb, pg_temp.stav(), 'po odpojení se začíná znovu');
reset role;
rollback;
\echo 'OK sms_iphone_zkouska'
