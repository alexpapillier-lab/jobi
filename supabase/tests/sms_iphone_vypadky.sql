-- Hlídání výpadku iPhonu pro SMS (migrace 20270304100000_sms_iphone_vypadky.sql).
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
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000002a1', 'vypadek-majitel@example.com', now()),
  ('00000000-0000-0000-0000-0000000002a2', 'vypadek-clen@example.com', now()),
  ('00000000-0000-0000-0000-0000000002a3', 'vypadek-spravce@example.com', now()),
  ('00000000-0000-0000-0000-0000000002a4', 'vypadek-neovereny@example.com', null),
  ('00000000-0000-0000-0000-0000000002a5', 'vypadek-cizi@example.com', now());
insert into public.services (id, name) values
  ('b1000000-0000-0000-0000-000000000001', 'Servis Výpadek'),
  ('b2000000-0000-0000-0000-000000000001', 'Servis Vedle');
insert into public.service_entitlements (service_id, module, zdroj)
select s.id, m, 'rucne' from public.services s, unnest(array['access', 'sms', 'branches', 'tym']) m where s.id in ('b1000000-0000-0000-0000-000000000001', 'b2000000-0000-0000-0000-000000000001')
  on conflict (service_id, module) do update set active = true, quota = null, valid_until = null;
insert into public.service_memberships (service_id, user_id, role) values
  ('b1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000002a1', 'owner'),
  ('b1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000002a2', 'member'),
  ('b1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000002a3', 'admin'),
  ('b1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000002a4', 'admin'),
  ('b2000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000002a5', 'owner');
insert into public.branches (id, service_id, name) values ('b1000000-0000-0000-0000-0000000000b1', 'b1000000-0000-0000-0000-000000000001', 'Praha test');
insert into public.sms_brany (id, service_id, branch_id, cislo, token_otisk, naposledy_at, pripraveno) values
  ('b1000000-0000-0000-0000-0000000000f1', 'b1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-0000000000b1', '+420601000191', 'otisk-vypadek', now(), true);

create function pg_temp.v() returns public.sms_brana_vypadky language sql as
$$ select * from public.sms_brana_vypadky where brana_id = 'b1000000-0000-0000-0000-0000000000f1' order by zacatek desc, konec_at desc nulls first limit 1 $$;
-- Telefon: před kolika minutami se ozval a jestli může posílat.
create function pg_temp.telefon(p_min numeric, p_pripraveno boolean default true) returns void language sql as
$$ update public.sms_brany set naposledy_at = now() - p_min * interval '1 minute', pripraveno = p_pripraveno where id = 'b1000000-0000-0000-0000-0000000000f1' $$;
-- now() v transakci stojí: místo čekání se posune začátek a čas předchozích událostí.
create function pg_temp.uplynulo(p_min numeric) returns void language sql as
$$ update public.sms_brana_vypadky set zacatek = zacatek - p_min * interval '1 minute', dobre_od = dobre_od - p_min * interval '1 minute',
     konec_at = konec_at - p_min * interval '1 minute', ohlaseno_at = ohlaseno_at - p_min * interval '1 minute', mail_zkuseno_at = mail_zkuseno_at - p_min * interval '1 minute';
   update public.sms_brany set naposledy_at = naposledy_at - p_min * interval '1 minute' where id = 'b1000000-0000-0000-0000-0000000000f1' $$;
create function pg_temp.sms(p_min numeric) returns void language sql as
$$ insert into public.sms_brana_fronta (service_id, brana_id, rezervace_id, sid, telefon, text, created_at)
   values ('b1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-0000000000f1', gen_random_uuid(), 'iph_v' || gen_random_uuid(), '+420601000001', 'Tajny text', now() - p_min * interval '1 minute') $$;

-- ── Kdy je den ──
select testy.rovno('t f f f t', concat_ws(' ',
  public._sms_vypadky_denni_doba('2027-03-05 08:00 Europe/Prague'), public._sms_vypadky_denni_doba('2027-03-05 07:59 Europe/Prague'),
  public._sms_vypadky_denni_doba('2027-03-05 18:00 Europe/Prague'), public._sms_vypadky_denni_doba('2027-03-07 12:00 Europe/Prague'),
  public._sms_vypadky_denni_doba('2027-07-03 17:59 Europe/Prague')), 'Po–So 8–18 pražského času');

-- ── Bez čekající SMS: 30 minut a jen ve dne ──
select testy.rovno(0, public.sms_vypadky_hlidej(true), 'telefon v pořádku');
select testy.rovno(null::uuid, (pg_temp.v()).id, 'bez výpadku žádný řádek');
select pg_temp.telefon(4);
select testy.rovno(0, public.sms_vypadky_hlidej(true), 'začátek se jen poznamená');
select pg_temp.uplynulo(10); select pg_temp.telefon(0);
select testy.rovno(0, public.sms_vypadky_hlidej(true), 'krátký výpadek wifi');
select testy.rovno(null::uuid, (pg_temp.v()).id, 'neohlášený krátký výpadek se zahodí');
select pg_temp.telefon(4); select public.sms_vypadky_hlidej(true); select pg_temp.uplynulo(29);
select testy.rovno(0, public.sms_vypadky_hlidej(true), 'po 29 minutách ještě ne');
select pg_temp.uplynulo(400);
select testy.rovno(0, public.sms_vypadky_hlidej(false), 'v noci prázdný telefon nikoho nebudí');
select testy.rovno('[]'::jsonb, public.sms_vypadky_vyzvedni_maily(), 'žádný e-mail');
select testy.rovno(1, public.sms_vypadky_hlidej(true), 'ráno se ohlásí');
select testy.rovno(0, public.sms_vypadky_hlidej(true), 'podruhé už ne');
select testy.rovno('neozyva', (pg_temp.v()).druh, 'druh');

-- ── E-mail: komu, jednou, opakování ──
create temp table m on commit drop as select public.sms_vypadky_vyzvedni_maily() as x;
select testy.rovno(1, (select jsonb_array_length(x) from m), 'jeden e-mail');
select testy.rovno('["vypadek-majitel@example.com", "vypadek-spravce@example.com"]'::jsonb, (select x -> 0 -> 'prijemci' from m), 'jen vlastník a správci s ověřeným e-mailem, bez skrytého člena');
select testy.rovno('vypadek Servis Výpadek Praha test 0', (select concat_ws(' ', x -> 0 ->> 'mail', x -> 0 ->> 'servis', x -> 0 ->> 'pobocka', x -> 0 ->> 'ceka') from m), 'obsah');
select testy.rovno(false, (select x::text like '%+420%' from m), 'bez telefonních čísel');
select testy.rovno('[]'::jsonb, public.sms_vypadky_vyzvedni_maily(), 'zamluvený e-mail druhý běh nedostane');
select pg_temp.uplynulo(6);
select testy.rovno(2, (public.sms_vypadky_vyzvedni_maily() -> 0 ->> 'pokus')::int, 'bez potvrzení se zkusí znovu');
select public.sms_vypadek_mail_hotovo((pg_temp.v()).id, 'vypadek');
select pg_temp.uplynulo(6);
select testy.rovno('[]'::jsonb, public.sms_vypadky_vyzvedni_maily(), 'odeslaný se neopakuje');

-- ── Zvonek ──
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000002a3","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000002a3', true), set_config('request.jwt.claim.role', 'authenticated', true);
select testy.rovno('Praha test', public.sms_vypadky_oznameni('b1000000-0000-0000-0000-000000000001') -> 0 ->> 'pobocka', 'správce výpadek vidí');
select testy.rovno(null::jsonb, public.sms_vypadky_oznameni('b2000000-0000-0000-0000-000000000001'), 'cizí servis nic');
select testy.ma_selhat($$select * from public.sms_brana_vypadky$$, 'permission denied', 'tabulka není čitelná');
select testy.ma_selhat($$select public.sms_vypadky_hlidej()$$, 'permission denied', 'hlídání je jen pro server');
select testy.ma_selhat($$select public.sms_vypadky_vyzvedni_maily()$$, 'permission denied', 'e-maily jen pro server');
select testy.ma_selhat($$select public.sms_vypadek_mail_hotovo(gen_random_uuid(), 'konec')$$, 'permission denied', 'potvrzení jen pro server');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000002a2","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000002a2', true);
select testy.rovno(null::jsonb, public.sms_vypadky_oznameni('b1000000-0000-0000-0000-000000000001'), 'běžný člen oznámení nedostává');
reset role;
select set_config('request.jwt.claim.role', 'service_role', true);

-- ── Konec: až po pěti minutách v kuse ──
select pg_temp.telefon(0);
select testy.rovno(0, public.sms_vypadky_hlidej(true), 'ozval se, ještě se čeká');
select pg_temp.uplynulo(4);
select testy.rovno(0, public.sms_vypadky_hlidej(true), 'zase mlčí');
select testy.rovno(null::timestamptz, (pg_temp.v()).dobre_od, 'pět minut se počítá znovu');
select pg_temp.telefon(0); select public.sms_vypadky_hlidej(true);
select pg_temp.uplynulo(5); select pg_temp.telefon(0);
select testy.rovno(1, public.sms_vypadky_hlidej(false), 'konec se ohlásí');
select testy.rovno(0, public.sms_vypadky_hlidej(true), 'jen jednou');
select testy.rovno('konec', public.sms_vypadky_vyzvedni_maily() -> 0 ->> 'mail', 'e-mail o konci');
select public.sms_vypadek_mail_hotovo((pg_temp.v()).id, 'konec');
select pg_temp.uplynulo(6);
select testy.rovno('[]'::jsonb, public.sms_vypadky_vyzvedni_maily(), 'konec taky jen jednou');

-- ── Kolísání a čekající SMS ──
select pg_temp.telefon(4); select pg_temp.sms(11);
select testy.rovno(0, public.sms_vypadky_hlidej(true), 'další výpadek nejdřív hodinu po předchozím');
select pg_temp.uplynulo(60);
select testy.rovno(1, public.sms_vypadky_hlidej(false), 'čekající SMS se ohlásí i v noci');
select testy.rovno(1, (pg_temp.v()).ceka, 'kolik čeká');
delete from public.sms_brana_vypadky; delete from public.sms_brana_fronta where brana_id = 'b1000000-0000-0000-0000-0000000000f1';
select pg_temp.telefon(4); select pg_temp.sms(9);
select testy.rovno(0, public.sms_vypadky_hlidej(true), 'SMS čeká jen 9 minut');
delete from public.sms_brana_vypadky;
-- Ozývá se, ale nemůže posílat; e-mail si servis vypnul.
insert into public.service_settings (service_id, config) values ('b1000000-0000-0000-0000-000000000001', '{"sms_iphone_vypadek":{"email":false}}')
  on conflict (service_id) do update set config = excluded.config;
select pg_temp.telefon(0, false); select pg_temp.sms(11);
select testy.rovno(1, public.sms_vypadky_hlidej(false), 'telefon bez signálu nebo SIM');
select testy.rovno('nemuze', (pg_temp.v()).druh, 'druh nemůže');
select testy.rovno('[]'::jsonb, public.sms_vypadky_vyzvedni_maily(), 'vypnutý e-mail se neposílá');

-- ── Spící telefon: propadlá SMS není oprava ──
delete from public.sms_brana_vypadky;
update public.sms_brany set rezim = 'server', push_token = repeat('ab', 32) where id = 'b1000000-0000-0000-0000-0000000000f1';
select pg_temp.telefon(300);
select testy.rovno(1, public.sms_vypadky_hlidej(false), 'spící telefon si SMS nevyzvedl');
select pg_temp.uplynulo(120);
update public.sms_brana_fronta set stav = 'propadlo', hotovo_at = now() where brana_id = 'b1000000-0000-0000-0000-0000000000f1';
select testy.rovno(true, public._sms_brana_online(b), 'bez čekající SMS se tváří v pořádku') from public.sms_brany b where b.id = 'b1000000-0000-0000-0000-0000000000f1';
select public.sms_vypadky_hlidej(true); select pg_temp.uplynulo(10);
select testy.rovno(0, public.sms_vypadky_hlidej(true), 'dokud se telefon neozve, výpadek trvá');
select pg_temp.telefon(0); select public.sms_vypadky_hlidej(true); select pg_temp.uplynulo(5);
select testy.rovno(1, public.sms_vypadky_hlidej(true), 'ozval se = konec');
select testy.rovno(2, (pg_temp.v()).propadlo, 'kolik SMS se neodeslalo');

-- ── Jen s otevřenou aplikací: zavřená bez čekající SMS není výpadek ──
delete from public.sms_brana_vypadky;
update public.sms_brany set rezim = 'otevrena' where id = 'b1000000-0000-0000-0000-0000000000f1';
select pg_temp.telefon(300); select public.sms_vypadky_hlidej(true);
select testy.rovno(null::uuid, (pg_temp.v()).id, 'zavřená aplikace');
select pg_temp.sms(11);
select testy.rovno(1, public.sms_vypadky_hlidej(true), 'čekající SMS ano');
-- Zamčený servis se nehlídá, odpojený telefon výpadek smaže.
delete from public.sms_brana_vypadky;
update public.service_entitlements set active = false where service_id = 'b1000000-0000-0000-0000-000000000001' and module = 'sms';
select testy.rovno(0, public.sms_vypadky_hlidej(true), 'servis bez modulu SMS');
update public.service_entitlements set active = true where service_id = 'b1000000-0000-0000-0000-000000000001' and module = 'sms';
select testy.rovno(1, public.sms_vypadky_hlidej(true), 'a zase ano');
select public._sms_brana_odpoj_telefon('b1000000-0000-0000-0000-0000000000f1');
select testy.rovno(0::bigint, (select count(*) from public.sms_brana_vypadky), 'odpojený telefon se už nehlídá');
rollback;
