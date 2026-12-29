-- SMS po zmeškaném hovoru (migrace 20270304130000_sms_zmeskane_hovory.sql).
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
  ('00000000-0000-0000-0000-0000000004a1', 'hovory-majitel@example.com'),
  ('00000000-0000-0000-0000-0000000004a2', 'hovory-clen@example.com') on conflict do nothing;
insert into public.services (id, name) values ('a4000000-0000-0000-0000-000000000001', 'Servis Hovor');
insert into public.service_memberships (service_id, user_id, role) values
  ('a4000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000004a1', 'owner'),
  ('a4000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000004a2', 'member');
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj)
select 'a4000000-0000-0000-0000-000000000001', m, null, case m when 'sms' then 1 end, 'rucne' from unnest(array['access', 'members', 'sms']) m
  on conflict (service_id, module) do update set active = true, quota = excluded.quota, valid_until = null;

create temp table t (k text primary key, v text) on commit drop;
grant all on t to authenticated, anon;
-- Zmeškaný hovor před minutou, pokud test neřekne jinak.
create function pg_temp.hovor(p_od text, p_id uuid default gen_random_uuid(), p_pred interval default '1 minute') returns text language sql as
$$ select public.sms_brana_hovor((select v from t where k = 'klic'), p_id, p_od, now() - p_pred) $$;
create function pg_temp.front() returns bigint language sql as
$$ select count(*) from public.sms_brana_fronta where service_id = 'a4000000-0000-0000-0000-000000000001' $$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000004a2","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000004a2', true), set_config('request.jwt.claim.role', 'authenticated', true);
select testy.ma_selhat($$select public.sms_hovory_uloz('a4000000-0000-0000-0000-000000000001', true, null, '08:00', '18:00', false)$$, 'majitel nebo správce', 'běžný člen nezapne');
select testy.ma_selhat($$select public.sms_hovory_nastaveni('a4000000-0000-0000-0000-000000000001')$$, 'majitel nebo správce', 'běžný člen nastavení nevidí');
select testy.ma_selhat($$select * from public.sms_brana_hovory$$, 'permission denied', 'hovory nejsou čitelné');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000004a1","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000004a1', true);
select testy.rovno('false', public.sms_hovory_nastaveni('a4000000-0000-0000-0000-000000000001') ->> 'zapnuto', 'výchozí stav je vypnuto');
insert into t values ('kod', public.sms_brana_zaloz('a4000000-0000-0000-0000-000000000001', '601000491'));
set local role anon;
insert into t select 'klic', public.sms_brana_sparuj(v) ->> 'klic' from t where k = 'kod';
select testy.ma_selhat($$select public.sms_brana_hovor('x', gen_random_uuid(), '+420601000401', now())$$, 'není spárovaný', 'cizí klíč');
select testy.rovno(false, public.sms_brana_hovory_stav((select v from t where k = 'klic'), true), 'telefon ví, že je vypnuto');
select testy.rovno('vypnuto', pg_temp.hovor('+420601000401'), 'vypnuté nic nepošle');
reset role;
select testy.rovno(0::bigint, (select count(*) from public.sms_brana_hovory), 'vypnuté si číslo volajícího neuloží');

set local role authenticated;
select testy.ma_selhat($$select public.sms_hovory_uloz('a4000000-0000-0000-0000-000000000001', true, 'x', '08:00', '18:00', false)$$, '10 až 300', 'krátký text');
select testy.ma_selhat($$select public.sms_hovory_uloz('a4000000-0000-0000-0000-000000000001', true, null, '18:00', '08:00', false)$$, 'dřív než konec', 'obrácená doba');
select public.sms_hovory_uloz('a4000000-0000-0000-0000-000000000001', true, null, '00:00', '23:59:59.999999', true);
select testy.rovno('true', public.sms_hovory_nastaveni('a4000000-0000-0000-0000-000000000001') ->> 'telefon_vidi', 'telefon ohlásil přístup k hovorům');
reset role;
-- now() je v jedné transakci stejné, zapnutí proto posunout do minulosti.
update public.sms_hovory_nastaveni set zapnuto_at = now() - interval '20 minutes';

set local role anon;
select testy.rovno('poslano', pg_temp.hovor('+420601000401', 'a4000000-0000-0000-0000-0000000000c1'), 'zmeškaný hovor z mobilu');
select testy.rovno('poslano', pg_temp.hovor('+420601000401', 'a4000000-0000-0000-0000-0000000000c1'), 'totéž předání podruhé vrátí původní výsledek');
select testy.rovno('uz_poslano', pg_temp.hovor('+420601000401'), 'druhý hovor týž den');
select testy.rovno('neni_mobil', pg_temp.hovor(c), 'nepíše se na ' || c) from unnest(array['+420377000000', '+420800000000', '+420900000000', '+421900000000', '+421212345678', '+4915112345678', '90211', '']) c;
select testy.rovno('vlastni_cislo', pg_temp.hovor('+420601000491'), 'vlastní číslo');
select testy.rovno('stary_hovor', pg_temp.hovor('+420601000402', gen_random_uuid(), '31 minutes'), 'starý hovor');
select testy.rovno('stary_hovor', pg_temp.hovor('+420601000402', gen_random_uuid(), '25 minutes'), 'hovor před zapnutím');
reset role;
select testy.rovno(1::bigint, pg_temp.front(), 've frontě je právě jedna SMS');
select testy.rovno(E'Volali jste nám, ozveme se. Můžete nám napsat i sem.\n- Servis Hovor\nPro odhlášení odpovězte STOP.',
  (select text from public.sms_brana_fronta where service_id = 'a4000000-0000-0000-0000-000000000001'), 'text s podpisem a odhlášením');
select testy.rovno('+420601000491', (select c.nase_cislo from public.sms_messages m join public.sms_conversations c on c.id = m.conversation_id
  join public.sms_brana_fronta f on f.sid = m.twilio_sid where m.direction = 'outbound' and c.customer_phone = '+420601000401'), 'zpráva je v chatu a odpoví se ze stejného čísla');
select testy.rovno('odeslano', (select stav from public.sms_rezervace where service_id = 'a4000000-0000-0000-0000-000000000001'), 'rezervace je uzavřená');

-- STOP platí hned, i když volá znovu další den.
set local role anon;
select testy.rovno('doruceno', public.sms_brana_prijmi((select v from t where k = 'klic'), gen_random_uuid(), '+420601000401', 'STOP'), 'STOP dojde');
reset role;
update public.sms_brana_hovory set created_at = now() - interval '25 hours';
set local role anon;
select testy.rovno('odhlaseno', pg_temp.hovor('+420601000401'), 'po STOP nic');
reset role;
insert into public.sms_souhlasy (service_id, customer_phone, druh, udelen, zpusob) values ('a4000000-0000-0000-0000-000000000001', '+420601000403', 'servisni', false, 'karta_zakaznika');
set local role anon;
select testy.rovno('odhlaseno', pg_temp.hovor('+420601000403'), 'odvolané servisní SMS');
reset role;

-- Doba: hovor mimo ni se neodkládá.
update public.sms_hovory_nastaveni set od = '00:00', "do" = '00:00:00.000001';
set local role anon;
select testy.rovno('mimo_dobu', pg_temp.hovor('+420601000404', 'a4000000-0000-0000-0000-0000000000c4'), 'mimo dobu');
reset role;
update public.sms_hovory_nastaveni set "do" = '23:59:59.999999', vikend = false;
set local role anon;
select testy.rovno('mimo_dobu', pg_temp.hovor('+420601000404', 'a4000000-0000-0000-0000-0000000000c4'), 'po změně doby se starý hovor nedožene');
select testy.rovno(case when extract(isodow from (now() - interval '1 minute') at time zone 'Europe/Prague') > 5 then 'mimo_dobu' else 'poslano' end, pg_temp.hovor('+421901000401'), 'víkend podle nastavení');
reset role;

-- Bez nároku na SMS se nepošle nic a číslo nezůstane navázané.
update public.sms_hovory_nastaveni set vikend = true;
update public.service_entitlements set active = false where service_id = 'a4000000-0000-0000-0000-000000000001' and module = 'sms';
set local role anon;
select testy.rovno('nejde', pg_temp.hovor('+420601000405'), 'bez nároku');
reset role;
select testy.rovno(0::bigint, (select count(*) from public.sms_vazby where customer_phone = '+420601000405'), 'vazba čísla se zrušila');

update public.sms_brana_hovory set created_at = now() - interval '31 days';
select public.sms_brana_hovory_uklid();
select testy.rovno(0::bigint, (select count(*) from public.sms_brana_hovory), 'po 30 dnech se hovory smažou');
rollback;
\echo OK SMS po zmeškaném hovoru
