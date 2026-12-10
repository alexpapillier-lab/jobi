-- Testy migrace 20270107090000_chat_prilohy_viditelnost.sql.
--
-- Přílohu chatu (bucket chat-prilohy) smí číst jen ten, kdo vidí nesmazanou
-- zprávu s touto přílohou, nebo kdo soubor nahrál. Zprávy a soubory se
-- vkládají jako superuživatel – tedy přesně jako řádky, které v produkci
-- vznikly PŘED migrací (cesty `<service_id>/<uuid>/<název>` tak, jak je
-- skládá klient v src/lib/chat.ts → nahrajPrilohu).
--
-- Běží proti LOKÁLNÍ databázi se stuby Supabase a všemi migracemi, NIKDY
-- proti produkci (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1).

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

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000c701', 'chatp-vlastnik@example.com'),
  ('00000000-0000-0000-0000-00000000c702', 'chatp-clen@example.com'),
  ('00000000-0000-0000-0000-00000000c703', 'chatp-technik-pobocka@example.com'),
  ('00000000-0000-0000-0000-00000000c704', 'chatp-kolega@example.com'),
  ('00000000-0000-0000-0000-00000000c705', 'chatp-cizi@example.com')
on conflict do nothing;

set client_min_messages = notice;

-- Servis A: vlastník V, člen M, technik T omezený na pobočku 1, kolega K.
-- Servis B: vlastník C (cizí).
create or replace function testy.chatp_data() returns void language plpgsql as $$
declare
  a constant text := 'c7000000-0000-0000-0000-00000000000a';
begin
  -- Bez triggerů: root owner se do testovacích servisů nepřidává.
  set local session_replication_role = replica;
  insert into public.services (id, name) values
    ('c7000000-0000-0000-0000-00000000000a', 'Servis A'),
    ('c7000000-0000-0000-0000-00000000000b', 'Servis B');
  insert into public.branches (id, service_id, name) values
    ('c7000000-0000-0000-0000-0000000000b1', 'c7000000-0000-0000-0000-00000000000a', 'Pobočka 1'),
    ('c7000000-0000-0000-0000-0000000000b2', 'c7000000-0000-0000-0000-00000000000a', 'Pobočka 2');
  insert into public.service_memberships (service_id, user_id, role) values
    ('c7000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000c701', 'owner'),
    ('c7000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000c702', 'member'),
    ('c7000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000c703', 'member'),
    ('c7000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000c704', 'member'),
    ('c7000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000c705', 'owner');
  insert into public.service_entitlements (service_id, module, zdroj) values
    ('c7000000-0000-0000-0000-00000000000a', 'access', 'rucne'),
    ('c7000000-0000-0000-0000-00000000000a', 'tym', 'rucne'),
    ('c7000000-0000-0000-0000-00000000000a', 'branches', 'rucne');
  update public.service_memberships
     set capabilities = '{"branch_only": true}'::jsonb, home_branch_id = 'c7000000-0000-0000-0000-0000000000b1'
   where user_id = '00000000-0000-0000-0000-00000000c703';

  insert into storage.objects (bucket_id, name, owner) values
    ('chat-prilohy', a || '/11111111-0000-0000-0000-000000000001/foto.jpg',           '00000000-0000-0000-0000-00000000c701'),
    ('chat-prilohy', a || '/11111111-0000-0000-0000-000000000006/Faktura_cerven.pdf', '00000000-0000-0000-0000-00000000c701'),
    ('chat-prilohy', a || '/11111111-0000-0000-0000-000000000002/smlouva.pdf',        '00000000-0000-0000-0000-00000000c701'),
    ('chat-prilohy', a || '/11111111-0000-0000-0000-000000000003/pobocka2.jpg',       '00000000-0000-0000-0000-00000000c702'),
    ('chat-prilohy', a || '/11111111-0000-0000-0000-000000000004/smazana.jpg',        '00000000-0000-0000-0000-00000000c702'),
    ('chat-prilohy', a || '/11111111-0000-0000-0000-000000000005/rozepsano.jpg',      '00000000-0000-0000-0000-00000000c703'),
    ('chat-prilohy', a || '/11111111-0000-0000-0000-000000000007/pobocka1.jpg',       '00000000-0000-0000-0000-00000000c703'),
    ('chat-prilohy', 'c7000000-0000-0000-0000-00000000000b/22222222-0000-0000-0000-000000000001/cizi.jpg', '00000000-0000-0000-0000-00000000c705');

  insert into public.chat_messages (id, service_id, branch_id, recipient_id, sender_id, text, attachments, pinned, deleted_at) values
    -- kanál servisu, dvě přílohy (druhá s diakritikou v názvu, cesta bez ní)
    ('c7100000-0000-0000-0000-000000000001', a::uuid, null, null, '00000000-0000-0000-0000-00000000c701', 'Fotky z pultu',
     jsonb_build_array(
       jsonb_build_object('path', a || '/11111111-0000-0000-0000-000000000001/foto.jpg', 'name', 'foto.jpg', 'type', 'image/jpeg', 'size', 120000),
       jsonb_build_object('path', a || '/11111111-0000-0000-0000-000000000006/Faktura_cerven.pdf', 'name', 'Faktura červen.pdf', 'type', 'application/pdf', 'size', 50000)),
     true, null),
    -- soukromá zpráva V → M
    ('c7100000-0000-0000-0000-000000000002', a::uuid, null, '00000000-0000-0000-0000-00000000c702', '00000000-0000-0000-0000-00000000c701', 'Jen pro tebe',
     jsonb_build_array(jsonb_build_object('path', a || '/11111111-0000-0000-0000-000000000002/smlouva.pdf', 'name', 'smlouva.pdf', 'type', 'application/pdf', 'size', 9000)),
     false, null),
    -- kanál pobočky 2 (technik T ji nemá povolenou)
    ('c7100000-0000-0000-0000-000000000003', a::uuid, 'c7000000-0000-0000-0000-0000000000b2', null, '00000000-0000-0000-0000-00000000c702', 'Pobočka 2',
     jsonb_build_array(jsonb_build_object('path', a || '/11111111-0000-0000-0000-000000000003/pobocka2.jpg', 'name', 'pobocka2.jpg', 'type', 'image/jpeg', 'size', 1)),
     false, null),
    -- kanál pobočky 1 (technik T ano)
    ('c7100000-0000-0000-0000-000000000007', a::uuid, 'c7000000-0000-0000-0000-0000000000b1', null, '00000000-0000-0000-0000-00000000c703', 'Pobočka 1',
     jsonb_build_array(jsonb_build_object('path', a || '/11111111-0000-0000-0000-000000000007/pobocka1.jpg', 'name', 'pobocka1.jpg', 'type', 'image/jpeg', 'size', 1)),
     false, null),
    -- smazaná zpráva: trigger při smazání vyprázdnil přílohy, soubor zůstal
    ('c7100000-0000-0000-0000-000000000004', a::uuid, null, null, '00000000-0000-0000-0000-00000000c702', '',
     '[]'::jsonb, false, now()),
    -- historická zpráva s cestou z cizího servisu (dřív to šlo zapsat)
    ('c7100000-0000-0000-0000-000000000008', a::uuid, null, null, '00000000-0000-0000-0000-00000000c702', 'Stará divná',
     jsonb_build_array(jsonb_build_object('path', 'c7000000-0000-0000-0000-00000000000b/22222222-0000-0000-0000-000000000001/cizi.jpg', 'name', 'cizi.jpg', 'type', 'image/jpeg', 'size', 1)),
     false, null);
  set local session_replication_role = origin;
end $$;

create or replace function testy.chatp_jako(p_uzivatel uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_uzivatel::text, ''), true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uzivatel, 'role', 'authenticated')::text, true);
end $$;

-- Které soubory chatu přihlášený vidí (jen jména souborů, seřazené).
create or replace function testy.chatp_vidi() returns text language sql as $$
  select coalesce(string_agg(storage.filename(name), ',' order by storage.filename(name)), '')
    from storage.objects where bucket_id = 'chat-prilohy';
$$;
grant execute on all functions in schema testy to authenticated, anon;

-- 1. Čtení: existující přílohy vidí ten, kdo vidí zprávu; nikdo jiný
begin;
select testy.chatp_data();
set local role authenticated;
select testy.chatp_jako('00000000-0000-0000-0000-00000000c701');
select testy.rovno('Faktura_cerven.pdf,foto.jpg,pobocka1.jpg,pobocka2.jpg,smlouva.pdf', testy.chatp_vidi(), '1 vlastník: servis, svá soukromá, obě pobočky (ne cizí rozepsanou ani smazanou)');
select testy.chatp_jako('00000000-0000-0000-0000-00000000c702');
select testy.rovno('Faktura_cerven.pdf,foto.jpg,pobocka1.jpg,pobocka2.jpg,smazana.jpg,smlouva.pdf', testy.chatp_vidi(), '1 člen M: příjemce soukromé zprávy + svůj soubor ze smazané zprávy');
select testy.chatp_jako('00000000-0000-0000-0000-00000000c703');
select testy.rovno('Faktura_cerven.pdf,foto.jpg,pobocka1.jpg,rozepsano.jpg', testy.chatp_vidi(), '1 technik omezený na pobočku 1: ne pobočku 2, ne cizí soukromou; svůj neodeslaný soubor ano');
select testy.chatp_jako('00000000-0000-0000-0000-00000000c704');
select testy.rovno('Faktura_cerven.pdf,foto.jpg,pobocka1.jpg,pobocka2.jpg', testy.chatp_vidi(), '1 kolega K: soukromou zprávu V→M ani smazanou přílohu nevidí');
select testy.chatp_jako('00000000-0000-0000-0000-00000000c705');
select testy.rovno('cizi.jpg', testy.chatp_vidi(), '1 cizí servis: jen svůj soubor, nic ze servisu A');
reset role;
set local role anon;
select testy.chatp_jako(null);
select testy.rovno('', testy.chatp_vidi(), '1 anonym nic');
reset role;
-- Migrace nic nesmazala: všech 8 souborů i 6 zpráv je na místě.
select testy.rovno(8::bigint, (select count(*) from storage.objects where bucket_id = 'chat-prilohy'), '1 soubory zůstaly');
select testy.rovno(6::bigint, (select count(*) from public.chat_messages where service_id = 'c7000000-0000-0000-0000-00000000000a'), '1 zprávy zůstaly');
rollback;

-- 2. Smazání zprávy odebere přílohu ostatním, autorovi souboru zůstane
begin;
select testy.chatp_data();
set local role authenticated;
select testy.chatp_jako('00000000-0000-0000-0000-00000000c702');
update public.chat_messages set deleted_at = now() where id = 'c7100000-0000-0000-0000-000000000003';
select testy.chatp_jako('00000000-0000-0000-0000-00000000c701');
select testy.rovno('Faktura_cerven.pdf,foto.jpg,pobocka1.jpg,smlouva.pdf', testy.chatp_vidi(), '2 vlastník po smazání zprávy pobočky 2 její přílohu nevidí');
select testy.chatp_jako('00000000-0000-0000-0000-00000000c702');
select testy.rovno(true, position('pobocka2.jpg' in testy.chatp_vidi()) > 0, '2 kdo soubor nahrál, vidí ho dál');
rollback;

-- 3. Zápis: příloha jen ze složky vlastního servisu
begin;
select testy.chatp_data();
set local role authenticated;
select testy.chatp_jako('00000000-0000-0000-0000-00000000c702');
insert into public.chat_messages (service_id, sender_id, text, attachments) values
  ('c7000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000c702', 'ok',
   '[{"path":"c7000000-0000-0000-0000-00000000000a/33333333-0000-0000-0000-000000000001/nova.jpg","name":"nova.jpg","type":"image/jpeg","size":1}]');
select testy.rovno(1::bigint, (select count(*) from public.chat_messages where text = 'ok' and service_id = 'c7000000-0000-0000-0000-00000000000a'), '3 příloha z vlastního servisu projde');
do $$
begin
  begin
    insert into public.chat_messages (service_id, sender_id, text, attachments) values
      ('c7000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000c702', 'cizí',
       '[{"path":"c7000000-0000-0000-0000-00000000000b/22222222-0000-0000-0000-000000000001/cizi.jpg","name":"cizi.jpg","type":"image/jpeg","size":1}]');
    raise exception 'FAIL 3 příloha z cizího servisu prošla';
  exception when insufficient_privilege then
    raise notice 'ok  3 příloha z cizího servisu odmítnuta';
  end;
  begin
    insert into public.chat_messages (service_id, sender_id, text, attachments) values
      ('c7000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000c702', 'tečky',
       '[{"path":"c7000000-0000-0000-0000-00000000000a/../c7000000-0000-0000-0000-00000000000b/x.jpg","name":"x.jpg","type":"image/jpeg","size":1}]');
    raise exception 'FAIL 3 cesta s .. prošla';
  exception when insufficient_privilege then
    raise notice 'ok  3 cesta s .. odmítnuta';
  end;
  begin
    update public.chat_messages
       set attachments = '[{"path":"c7000000-0000-0000-0000-00000000000b/22222222-0000-0000-0000-000000000001/cizi.jpg","name":"cizi.jpg","type":"image/jpeg","size":1}]'
     where id = 'c7100000-0000-0000-0000-000000000003';
    raise exception 'FAIL 3 úprava na cizí přílohu prošla';
  exception when insufficient_privilege then
    raise notice 'ok  3 úprava na cizí přílohu odmítnuta';
  end;
end $$;
-- Historickou zprávu s cizí cestou jde dál upravit textem i smazat.
update public.chat_messages set text = 'Stará divná, opraveno' where id = 'c7100000-0000-0000-0000-000000000008';
update public.chat_messages set deleted_at = now() where id = 'c7100000-0000-0000-0000-000000000008';
reset role;
select testy.rovno('[]'::jsonb, (select attachments from public.chat_messages where id = 'c7100000-0000-0000-0000-000000000008'), '3 historická zpráva s cizí cestou jde smazat');
rollback;
