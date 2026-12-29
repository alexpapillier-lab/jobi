-- Fotky zákazníků v SMS chatu (migrace 20270304140000_sms_fotky.sql).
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
  ('00000000-0000-0000-0000-00000000f501', 'fotky-majitel@example.com'),
  ('00000000-0000-0000-0000-00000000f502', 'fotky-praha@example.com'),
  ('00000000-0000-0000-0000-00000000f503', 'fotky-brno@example.com'),
  ('00000000-0000-0000-0000-00000000f504', 'fotky-cizi@example.com') on conflict do nothing;
set local session_replication_role = replica;
insert into public.services (id, name) values ('f5000000-0000-4000-8000-00000000000a', 'Fotky A'), ('f5000000-0000-4000-8000-00000000000b', 'Fotky B');
insert into public.branches (id, service_id, name) values
  ('f5000000-0000-4000-8000-0000000000b1', 'f5000000-0000-4000-8000-00000000000a', 'Praha'),
  ('f5000000-0000-4000-8000-0000000000b2', 'f5000000-0000-4000-8000-00000000000a', 'Brno');
insert into public.service_memberships (service_id, user_id, role) values
  ('f5000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-00000000f501', 'owner'),
  ('f5000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-00000000f502', 'member'),
  ('f5000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-00000000f503', 'member'),
  ('f5000000-0000-4000-8000-00000000000b', '00000000-0000-0000-0000-00000000f504', 'owner');
update public.service_memberships set capabilities = '{"branch_only": true}', home_branch_id = 'f5000000-0000-4000-8000-0000000000b1' where user_id = '00000000-0000-0000-0000-00000000f502';
update public.service_memberships set capabilities = '{"branch_only": true}', home_branch_id = 'f5000000-0000-4000-8000-0000000000b2' where user_id = '00000000-0000-0000-0000-00000000f503';
insert into public.service_entitlements (service_id, module, zdroj)
select s, m, 'rucne' from unnest(array['f5000000-0000-4000-8000-00000000000a', 'f5000000-0000-4000-8000-00000000000b']::uuid[]) s, unnest(array['access', 'tym', 'branches', 'sms']) m;
insert into public.service_statuses (service_id, key, label, order_index, is_final) values ('f5000000-0000-4000-8000-00000000000a', 'hotovo', 'Hotovo', 1, true);
insert into public.service_settings (service_id, config) values ('f5000000-0000-4000-8000-00000000000a', '{"gdpr":{"anonymizacePoLetech":3}}');
insert into public.customers (id, service_id, name, phone, phone_norm, created_at) values
  ('f5000000-0000-4000-8000-0000000000c1', 'f5000000-0000-4000-8000-00000000000a', 'Zákazník Pražský', '+420601000001', '+420601000001', now()),
  ('f5000000-0000-4000-8000-0000000000c2', 'f5000000-0000-4000-8000-00000000000a', 'Zákazník Starý', '+420601000002', '+420601000002', now() - interval '6 years');
insert into public.tickets (id, service_id, branch_id, customer_id, code, title, status, customer_name, customer_phone, created_at, updated_at) values
  ('f5000000-0000-4000-8000-0000000000e1', 'f5000000-0000-4000-8000-00000000000a', 'f5000000-0000-4000-8000-0000000000b1', 'f5000000-0000-4000-8000-0000000000c1', 'FOT1', 'x', 'received', 'P', '+420601000001', now(), now()),
  ('f5000000-0000-4000-8000-0000000000e2', 'f5000000-0000-4000-8000-00000000000a', 'f5000000-0000-4000-8000-0000000000b1', 'f5000000-0000-4000-8000-0000000000c2', 'FOT2', 'x', 'hotovo', 'S', '+420601000002', now() - interval '6 years', now() - interval '6 years');
insert into public.sms_cisla (twilio_number, brana_service_id) values
  ('+420601000081', 'f5000000-0000-4000-8000-00000000000a'), ('+420601000082', 'f5000000-0000-4000-8000-00000000000a'), ('+420601000083', 'f5000000-0000-4000-8000-00000000000b');
insert into public.sms_brany (service_id, branch_id, cislo, token_otisk) values
  ('f5000000-0000-4000-8000-00000000000a', 'f5000000-0000-4000-8000-0000000000b1', '+420601000081', public._sms_brana_otisk(repeat('p', 64))),
  ('f5000000-0000-4000-8000-00000000000a', 'f5000000-0000-4000-8000-0000000000b2', '+420601000082', public._sms_brana_otisk(repeat('b', 64))),
  ('f5000000-0000-4000-8000-00000000000b', null, '+420601000083', public._sms_brana_otisk(repeat('c', 64)));
set local session_replication_role = origin;

create function pg_temp.zprava(n int) returns uuid language sql immutable as $$ select ('f5100000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.fotka(n int) returns uuid language sql immutable as $$ select ('f5200000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.text_zpravy(n int) returns text language sql as $$ select body from public.sms_messages where twilio_sid = 'ipr_' || replace(pg_temp.zprava(n)::text, '-', '') $$;
create function pg_temp.priprav(p_klic text, z int, f int, p_bajtu int default 1000) returns jsonb language sql as
$$ select public.sms_fotka_priprav(p_klic, pg_temp.zprava(z), pg_temp.fotka(f), f, p_bajtu, 40, 30) $$;
-- Celé nahrání: příprava, soubor v úložišti, dokončení.
create function pg_temp.nahraj(p_klic text, z int, f int, p_posledni boolean) returns boolean language plpgsql as $$
declare v jsonb := pg_temp.priprav(p_klic, z, f);
begin
  if v ->> 'stav' <> 'ok' then return null; end if;
  if not (v ->> 'hotovo')::boolean then insert into storage.objects (bucket_id, name) values ('sms-fotky', v ->> 'cesta'); end if;
  return public.sms_fotka_dokonci(p_klic, pg_temp.fotka(f), p_posledni);
end $$;
create function pg_temp.jako(p_uid text, p_role text default 'authenticated') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', p_role)::text, true), set_config('request.jwt.claim.sub', coalesce(p_uid, ''), true), set_config('request.jwt.claim.role', p_role, true) $$;
create function pg_temp.vidi() returns text language sql as $$
  select (select count(*) from public.sms_fotky) || ' ' || (select count(*) from storage.objects where bucket_id = 'sms-fotky') $$;

-- ── Text jde první, fotky potom ──
set local role anon;
select pg_temp.jako(null, 'anon');
select testy.rovno('doruceno', public.sms_brana_prijmi(repeat('p', 64), 'f5100000-0000-4000-8000-000000000001', '+420601000001', E'Tady\n[Příloha je v telefonu v aplikaci Jobi SMS]'), 'text s fotkami');
select testy.rovno('doruceno', public.sms_brana_prijmi(repeat('p', 64), 'f5100000-0000-4000-8000-000000000002', '+420601000001', '[Příloha je v telefonu v aplikaci Jobi SMS]'), 'jen fotka');
select testy.rovno('doruceno', public.sms_brana_prijmi(repeat('p', 64), 'f5100000-0000-4000-8000-000000000003', '+420601000002', '[Příloha je v telefonu v aplikaci Jobi SMS]'), 'starý zákazník');
select testy.rovno('doruceno', public.sms_brana_prijmi(repeat('c', 64), 'f5100000-0000-4000-8000-000000000004', '+420601000001', '[Příloha je v telefonu v aplikaci Jobi SMS]'), 'jiný servis');
select testy.ma_selhat($$select public.sms_fotka_priprav('x', gen_random_uuid(), gen_random_uuid(), 0, 1, 1, 1)$$, 'permission denied', 'nahrávat jde jen přes edge funkci');
select testy.ma_selhat($$select public.sms_fotka_dokonci('x', gen_random_uuid(), true)$$, 'permission denied', 'dokončit taky');
select testy.ma_selhat($$select * from public.sms_fotky$$, 'permission denied', 'nepřihlášený fotky nevidí');
reset role;
select pg_temp.jako(null, 'service_role');

-- ── Čí zpráva, toho fotka ──
select testy.ma_selhat($$select pg_temp.priprav('nesmysl', 1, 1)$$, 'není spárovaný', 'bez klíče nic');
select testy.rovno('nejde', pg_temp.priprav(repeat('b', 64), 1, 1) ->> 'stav', 'telefon jiné pobočky k cizí zprávě nenahraje');
select testy.rovno('nejde', pg_temp.priprav(repeat('c', 64), 1, 1) ->> 'stav', 'telefon jiného servisu taky ne');
select testy.rovno('nejde', pg_temp.priprav(repeat('p', 64), 99, 1) ->> 'stav', 'k nepředané zprávě to nejde');
select testy.rovno(true, pg_temp.nahraj(repeat('p', 64), 1, 1, false), 'první fotka');
select testy.rovno(E'Tady\n[Příloha je v telefonu v aplikaci Jobi SMS]', pg_temp.text_zpravy(1), 'věta zůstává, dokud v telefonu něco zbývá');
select testy.rovno(false, public.sms_fotka_dokonci(repeat('c', 64), pg_temp.fotka(1), true), 'cizí telefon fotku nedokončí');
select testy.rovno(true, pg_temp.nahraj(repeat('p', 64), 1, 2, true), 'poslední fotka');
select testy.rovno('Tady', pg_temp.text_zpravy(1), 'po poslední fotce věta zmizí');
select testy.rovno(true, pg_temp.nahraj(repeat('p', 64), 1, 2, true), 'opakování projde');
select testy.rovno(2::bigint, (select count(*) from public.sms_fotky), 'a nic nezdvojí');
select testy.rovno('Tady', pg_temp.text_zpravy(1), 'ani s textem nic neudělá');
select testy.rovno('nejde', pg_temp.priprav(repeat('p', 64), 2, 1) ->> 'stav', 'fotka jedné zprávy nejde přepsat z jiné');
select testy.rovno(true, pg_temp.nahraj(repeat('p', 64), 2, 3, true), 'zpráva jen s fotkou');
select testy.rovno('[Fotka]', pg_temp.text_zpravy(2), 'prázdný text by v přehledu nic neřekl');
select testy.rovno(true, pg_temp.nahraj(repeat('p', 64), 3, 4, true), 'starý zákazník');
select testy.rovno(true, pg_temp.nahraj(repeat('c', 64), 4, 5, true), 'servis B');
select testy.rovno('ok', pg_temp.priprav(repeat('p', 64), 2, 6) ->> 'stav', 'rozdělané nahrání');

-- ── Kdo fotku vidí ──
set local role authenticated;
select pg_temp.jako('00000000-0000-0000-0000-00000000f501');
select testy.rovno('4 4', pg_temp.vidi(), 'majitel vidí hotové fotky svého servisu');
select testy.ma_selhat($$insert into public.sms_fotky (id, message_id, cesta, bajtu, sirka, vyska) select gen_random_uuid(), message_id, 'x', 1, 1, 1 from public.sms_fotky limit 1$$, 'permission denied', 'zapisovat nesmí ani majitel');
select testy.ma_selhat($$insert into storage.objects (bucket_id, name) values ('sms-fotky', 'f5000000-0000-4000-8000-00000000000a/x/y.jpg')$$, 'row-level security', 'ani nahrát soubor');
delete from storage.objects where bucket_id = 'sms-fotky';
select testy.rovno('4 4', pg_temp.vidi(), 'ani smazat');
select pg_temp.jako('00000000-0000-0000-0000-00000000f502');
select testy.rovno('4 4', pg_temp.vidi(), 'člen omezený na Prahu vidí pražské');
select pg_temp.jako('00000000-0000-0000-0000-00000000f503');
select testy.rovno('0 0', pg_temp.vidi(), 'člen omezený na Brno pražské fotky nevidí');
select pg_temp.jako('00000000-0000-0000-0000-00000000f504');
select testy.rovno('1 1', pg_temp.vidi(), 'servis B vidí jen svou');
reset role;
select pg_temp.jako(null, 'service_role');

-- ── Limity ──
savepoint limity;
insert into public.sms_fotky (id, message_id, cesta, bajtu, sirka, vyska)
select gen_random_uuid(), message_id, 'l/' || i, 1, 1, 1 from public.sms_fotky, generate_series(1, 9) i where id = pg_temp.fotka(3);
select testy.rovno('pocet', pg_temp.priprav(repeat('p', 64), 2, 20) ->> 'duvod', 'nejvýš 10 fotek na zprávu');
select testy.rovno('ok', pg_temp.priprav(repeat('p', 64), 2, 6) ->> 'stav', 'rozdělaná se do limitu počítá jen jednou');
update public.sms_fotky set bajtu = 500 * 1024 * 1024 where id = pg_temp.fotka(1);
select testy.rovno('plno', pg_temp.priprav(repeat('p', 64), 1, 21) ->> 'duvod', 'nejvýš 500 MB na servis');
select testy.rovno('ok', pg_temp.priprav(repeat('c', 64), 4, 22) ->> 'stav', 'jiný servis tím netrpí');
update public.sms_fotky set bajtu = 1 where id = pg_temp.fotka(1);
insert into public.sms_fotky (id, message_id, cesta, bajtu, sirka, vyska)
select gen_random_uuid(), message_id, 'd/' || i, 1, 1, 1 from public.sms_fotky, generate_series(1, 200) i where id = pg_temp.fotka(4);
select testy.rovno('pozdeji den', (select (v ->> 'stav') || ' ' || (v ->> 'duvod') from pg_temp.priprav(repeat('p', 64), 1, 23) v), 'nejvýš 200 za den, pak zkusit znovu');
update public.rate_hits set pocet = 30 where kanal = 'sms-fotka';
select testy.rovno('rychle', pg_temp.priprav(repeat('p', 64), 1, 24) ->> 'duvod', 'nejvýš 30 za minutu');
rollback to limity;

-- ── Mazání: řádek pryč = soubor ve frontě ──
create function pg_temp.fronta(f int) returns boolean language sql as $$ select exists (select 1 from public.sms_fotky_smazat where cesta like '%/' || pg_temp.fotka(f) || '.jpg') $$;
savepoint mazani;
delete from public.sms_conversations where customer_phone = '+420601000001' and service_id = 'f5000000-0000-4000-8000-00000000000a';
select testy.rovno('t t t f', concat_ws(' ', pg_temp.fronta(1), pg_temp.fronta(2), pg_temp.fronta(3), pg_temp.fronta(4)), 'smazaná konverzace');
select testy.rovno(false, public.sms_fotka_dokonci(repeat('p', 64), pg_temp.fotka(6), true), 'nahrání do smazané konverzace se nedokončí');
rollback to mazani;

-- Zákazník: konverzace zůstává jako dosud, fotky ne.
delete from public.customers where id = 'f5000000-0000-4000-8000-0000000000c1';
select testy.rovno('t f f', concat_ws(' ', pg_temp.fronta(1), pg_temp.fronta(4), pg_temp.fronta(5)), 'smazaný zákazník: jen jeho fotky a jen v jeho servisu');
select testy.rovno('Tady', pg_temp.text_zpravy(1), 'konverzace zůstává jako dosud');
rollback to mazani;

-- Anonymizace: konverzace bez dění od hranice se maže i s fotkami.
set local session_replication_role = replica;
update public.sms_conversations set updated_at = now() - interval '5 years', ticket_id = 'f5000000-0000-4000-8000-0000000000e2' where customer_phone = '+420601000002';
set local session_replication_role = origin;
select testy.rovno(1, (public.anonymizace_provest('f5000000-0000-4000-8000-00000000000a', 'rucne', null) ->> 'pocetSmsKonverzaci')::int, 'anonymizace smazala konverzaci');
select testy.rovno('t f', concat_ws(' ', pg_temp.fronta(4), pg_temp.fronta(1)), 'a s ní fotku, jiným zákazníkům ne');
rollback to mazani;

-- Servis: soubory najde seznam pro smazání servisu i fronta.
select testy.rovno(4::bigint, (select count(*) from public.service_storage_objects('f5000000-0000-4000-8000-00000000000a') where bucket_id = 'sms-fotky'), 'seznam souborů servisu fotky zná');
select public.delete_service_for_root('f5000000-0000-4000-8000-00000000000a');
select testy.rovno('t t f', concat_ws(' ', pg_temp.fronta(1), pg_temp.fronta(4), pg_temp.fronta(5)), 'smazaný servis');
rollback;
