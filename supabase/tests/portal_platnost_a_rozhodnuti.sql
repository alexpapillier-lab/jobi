-- Zákaznický portál: platnost odkazu, zneplatnění odkazu a ochrana
-- rozhodnutí zákazníka (migrace 20270106090000_portal_platnost_a_rozhodnuti.sql).
--
-- Běží proti LOKÁLNÍ databázi se stuby Supabase a všemi migracemi, NIKDY
-- proti produkci (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1).
-- Každý scénář je vlastní transakce s ROLLBACK.

\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create schema if not exists testy;
grant usage on schema testy to authenticated, anon;

create or replace function testy.projde(p_sql text, p_popis text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise notice 'ok  %', p_popis;
exception when others then
  raise exception 'FAIL %: %', p_popis, sqlerrm;
end $$;

create or replace function testy.selze(p_sql text, p_popis text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    raise notice 'ok  % (%)', p_popis, sqlerrm;
    return;
  end;
  raise exception 'FAIL %: mělo selhat, prošlo', p_popis;
end $$;

create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text)
returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then
    raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je;
  end if;
  raise notice 'ok  %', p_popis;
end $$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000c1', 'portal-vlastnik@example.com'),
  ('00000000-0000-0000-0000-0000000000c2', 'portal-technik@example.com'),
  ('00000000-0000-0000-0000-0000000000c3', 'portal-cizi@example.com')
on conflict do nothing;

set client_min_messages = notice;

-- Servis P (vlastník c1, technik c2 jen se změnou stavu), cizí servis Q (c3).
-- Zakázky: d1 otevřená s odkazem, d2 uzavřená bez platnosti (stará), d3 otevřená bez odkazu.
create or replace function testy.portal_servis() returns void language plpgsql as $$
begin
  insert into public.services (id, name) values
    ('c1000000-0000-0000-0000-000000000001', 'Servis P'),
    ('c1000000-0000-0000-0000-000000000002', 'Servis Q');
  insert into public.service_memberships (service_id, user_id, role) values
    ('c1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'owner'),
    ('c1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c2', 'member'),
    ('c1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c3', 'owner');
  update public.service_memberships set capabilities = '{"can_change_ticket_status": true}'::jsonb
   where service_id = 'c1000000-0000-0000-0000-000000000001' and user_id = '00000000-0000-0000-0000-0000000000c2';
  insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
    ('c1000000-0000-0000-0000-000000000001', 'access', null, null, 'rucne'),
    ('c1000000-0000-0000-0000-000000000002', 'access', null, null, 'rucne');
  insert into public.service_statuses (service_id, key, label, is_final, order_index) values
    ('c1000000-0000-0000-0000-000000000001', 'received', 'Přijato', false, 0),
    ('c1000000-0000-0000-0000-000000000001', 'completed', 'Vydáno', true, 1),
    ('c1000000-0000-0000-0000-000000000002', 'received', 'Přijato', false, 0)
  on conflict do nothing;
  insert into public.tickets (id, service_id, code, title, status, device_label, customer_name) values
    ('c1000000-0000-0000-0000-0000000000d1', 'c1000000-0000-0000-0000-000000000001', 'PT1', 'Telefon', 'received', 'Telefon', 'Jan'),
    ('c1000000-0000-0000-0000-0000000000d2', 'c1000000-0000-0000-0000-000000000001', 'PT2', 'Telefon', 'received', 'Telefon', 'Eva'),
    ('c1000000-0000-0000-0000-0000000000d3', 'c1000000-0000-0000-0000-000000000001', 'PT3', 'Telefon', 'received', 'Telefon', 'Petr');
  -- Jako backend (bez uživatele): odkazy a stará uzavřená zakázka.
  update public.tickets set portal_token = 'tok-d1-aaaaaaaaaaaaaaaaaaaaaaaaaaaa' where id = 'c1000000-0000-0000-0000-0000000000d1';
  update public.tickets set portal_token = 'tok-d2-aaaaaaaaaaaaaaaaaaaaaaaaaaaa', status = 'completed'
   where id = 'c1000000-0000-0000-0000-0000000000d2';
  update public.tickets set portal_token_expires_at = null, completed_at = now() - interval '200 days'
   where id = 'c1000000-0000-0000-0000-0000000000d2';
end $$;

create or replace function testy.portal_jako(p_uzivatel uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_uzivatel::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
end $$;
grant execute on all functions in schema testy to authenticated, anon;

-- ════════════════════════════════════════════════════════════════════════
-- 1. Platnost odkazu podle stavu
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.portal_servis();
set local role authenticated;
select testy.portal_jako('00000000-0000-0000-0000-0000000000c2');
-- Technik smí jen přepínat stav – uzavření ho nesmí zastavit kvůli platnosti.
select testy.projde($$update public.tickets set status = 'completed' where id = 'c1000000-0000-0000-0000-0000000000d1'$$, '1 technik zakázku uzavře');
reset role;
select testy.rovno((select portal_token_expires_at between now() + interval '89 days' and now() + interval '91 days'
                      from public.tickets where id = 'c1000000-0000-0000-0000-0000000000d1'),
  true, '1 uzavřená zakázka: odkaz platí 90 dní');
select testy.rovno((select count(*) from public.ticket_history
                     where ticket_id = 'c1000000-0000-0000-0000-0000000000d1' and action = 'updated'
                       and details -> 'changes' ? 'portal_token_expires_at'),
  0::bigint, '1 platnost se do historie nezapisuje');
set local role authenticated;
select testy.portal_jako('00000000-0000-0000-0000-0000000000c2');
select testy.projde($$update public.tickets set status = 'received' where id = 'c1000000-0000-0000-0000-0000000000d1'$$, '1 technik zakázku znovu otevře');
reset role;
select testy.rovno((select portal_token_expires_at from public.tickets where id = 'c1000000-0000-0000-0000-0000000000d1'),
  null::timestamptz, '1 znovu otevřená zakázka: bez omezení');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 2. Servis platnost ani odkaz přímo nemění
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.portal_servis();
set local role authenticated;
select testy.portal_jako('00000000-0000-0000-0000-0000000000c1');
select testy.selze($$update public.tickets set portal_token_expires_at = now() + interval '10 years' where id = 'c1000000-0000-0000-0000-0000000000d2'$$,
  '2 vlastník platnost odkazu přímo neprodlouží');
select testy.selze($$update public.tickets set portal_token = 'vlastni-token-aaaaaaaaaaaaaaaaaaaaa' where id = 'c1000000-0000-0000-0000-0000000000d1'$$,
  '2 vlastní token nejde nastavit');
select testy.selze($$insert into public.tickets (service_id, code, title, status, device_label, customer_name, portal_token)
                     values ('c1000000-0000-0000-0000-000000000001', 'PT9', 'X', 'received', 'X', 'X', 'tok-novy-aaaaaaaaaaaaaaaaaaaaaaaa')$$,
  '2 zakázku nejde založit s odkazem');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 3. ensure_portal_token: uzavřená zakázka dostane platnost, vypršelý odkaz nový
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.portal_servis();
update public.tickets set status = 'completed' where id = 'c1000000-0000-0000-0000-0000000000d3';
update public.tickets set portal_token_expires_at = now() - interval '1 day' where id = 'c1000000-0000-0000-0000-0000000000d2';
set local role authenticated;
select testy.portal_jako('00000000-0000-0000-0000-0000000000c2');
select testy.projde($$select public.ensure_portal_token('c1000000-0000-0000-0000-0000000000d3')$$, '3 technik založí odkaz uzavřené zakázky');
select testy.projde($$select public.ensure_portal_token('c1000000-0000-0000-0000-0000000000d2')$$, '3 technik obnoví vypršelý odkaz');
reset role;
select testy.rovno((select portal_token is not null and portal_token_expires_at > now() + interval '89 days'
                      from public.tickets where id = 'c1000000-0000-0000-0000-0000000000d3'),
  true, '3 nový odkaz uzavřené zakázky platí 90 dní');
select testy.rovno((select portal_token <> 'tok-d2-aaaaaaaaaaaaaaaaaaaaaaaaaaaa' and portal_token_expires_at > now()
                      from public.tickets where id = 'c1000000-0000-0000-0000-0000000000d2'),
  true, '3 vypršelý odkaz nahradí nový (starý se už neotevře)');
set local role authenticated;
select testy.portal_jako('00000000-0000-0000-0000-0000000000c2');
select testy.rovno(public.ensure_portal_token('c1000000-0000-0000-0000-0000000000d1'),
  'tok-d1-aaaaaaaaaaaaaaaaaaaaaaaaaaaa', '3 platný odkaz otevřené zakázky zůstává');
reset role;
select testy.rovno((select portal_token_expires_at from public.tickets where id = 'c1000000-0000-0000-0000-0000000000d1'),
  null::timestamptz, '3 otevřená zakázka bez omezení');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 4. Zneplatnit odkaz
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.portal_servis();
set local role authenticated;
select testy.portal_jako('00000000-0000-0000-0000-0000000000c2');
select testy.selze($$select public.portal_zneplatnit_odkaz('c1000000-0000-0000-0000-0000000000d1')$$,
  '4 technik bez „Úpravy zakázek“ odkaz nezneplatní');
select testy.portal_jako('00000000-0000-0000-0000-0000000000c3');
select testy.selze($$select public.portal_zneplatnit_odkaz('c1000000-0000-0000-0000-0000000000d1')$$,
  '4 člen cizího servisu odkaz nezneplatní');
select testy.portal_jako('00000000-0000-0000-0000-0000000000c1');
select testy.projde($$select public.portal_zneplatnit_odkaz('c1000000-0000-0000-0000-0000000000d1')$$, '4 vlastník odkaz zneplatní');
select testy.projde($$select public.portal_zneplatnit_odkaz('c1000000-0000-0000-0000-0000000000d2')$$, '4 vlastník zneplatní odkaz uzavřené zakázky');
reset role;
select testy.rovno((select portal_token is not null and portal_token <> 'tok-d1-aaaaaaaaaaaaaaaaaaaaaaaaaaaa' and portal_token_expires_at is null
                      from public.tickets where id = 'c1000000-0000-0000-0000-0000000000d1'),
  true, '4 otevřená zakázka: nový odkaz bez omezení');
select testy.rovno((select portal_token_expires_at > now() + interval '89 days'
                      from public.tickets where id = 'c1000000-0000-0000-0000-0000000000d2'),
  true, '4 uzavřená zakázka: nový odkaz na 90 dní');
select testy.rovno((select count(*) from public.ticket_portal_events
                     where ticket_id = 'c1000000-0000-0000-0000-0000000000d1' and type = 'link_revoked'
                       and meta ->> 'by' = '00000000-0000-0000-0000-0000000000c1'),
  1::bigint, '4 událost link_revoked s tím, kdo odkaz zneplatnil');
select testy.rovno((select count(*) from public.ticket_portal_events
                     where meta::text like '%tok-%'),
  0::bigint, '4 v událostech nejsou hodnoty tokenů');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 5. Rozhodnutí o nabídce zapisuje jen portál
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.portal_servis();
set local role authenticated;
select testy.portal_jako('00000000-0000-0000-0000-0000000000c1');
select testy.projde($$update public.tickets set quote_amount = 3500, quote_items = '[{"name":"Displej","price":3500}]', quote_status = 'sent',
                       quote_sent_at = now(), quote_decided_at = null, quote_decision_meta = null
                      where id = 'c1000000-0000-0000-0000-0000000000d1'$$, '5 servis pošle nabídku');
select testy.selze($$update public.tickets set quote_status = 'approved' where id = 'c1000000-0000-0000-0000-0000000000d1'$$,
  '5 servis nabídku sám neschválí');
select testy.selze($$update public.tickets set quote_status = 'rejected' where id = 'c1000000-0000-0000-0000-0000000000d1'$$,
  '5 servis nabídku sám nezamítne');
select testy.selze($$update public.tickets set quote_decided_at = now(), quote_decision_meta = '{"ip":"1.2.3.4"}' where id = 'c1000000-0000-0000-0000-0000000000d1'$$,
  '5 servis nepodvrhne čas a otisk rozhodnutí');
select testy.projde($$update public.tickets set quote_status = 'none', quote_sent_at = null where id = 'c1000000-0000-0000-0000-0000000000d1'$$,
  '5 servis zruší nabídku, na kterou zákazník ještě neodpověděl');
reset role;
-- Zákazník schválí (portal-ticket pod service_role, bez uživatele).
select set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'service_role', true);
update public.tickets set quote_amount = 3500, quote_status = 'approved', quote_sent_at = now(), quote_decided_at = now(),
  quote_decision_meta = '{"ip":"198.51.100.7"}' where id = 'c1000000-0000-0000-0000-0000000000d1';
set local role authenticated;
select testy.portal_jako('00000000-0000-0000-0000-0000000000c1');
select testy.selze($$update public.tickets set quote_amount = 9900 where id = 'c1000000-0000-0000-0000-0000000000d1'$$,
  '5 schválenou nabídku nejde přecenit');
select testy.selze($$update public.tickets set quote_items = '[{"name":"Něco jiného","price":3500}]' where id = 'c1000000-0000-0000-0000-0000000000d1'$$,
  '5 schválené nabídce nejde změnit položky');
select testy.selze($$update public.tickets set quote_decision_meta = null where id = 'c1000000-0000-0000-0000-0000000000d1'$$,
  '5 otisk rozhodnutí nejde smazat');
select testy.selze($$update public.tickets set quote_status = 'none', quote_decided_at = null, quote_decision_meta = null where id = 'c1000000-0000-0000-0000-0000000000d1'$$,
  '5 schválenou nabídku nejde zrušit');
select testy.projde($$update public.tickets set notes = 'Poznámka' where id = 'c1000000-0000-0000-0000-0000000000d1'$$,
  '5 ostatní úpravy zakázky po schválení jdou');
select testy.projde($$update public.tickets set quote_amount = 4200, quote_status = 'sent', quote_sent_at = now(),
                       quote_decided_at = null, quote_decision_meta = null
                      where id = 'c1000000-0000-0000-0000-0000000000d1'$$, '5 po schválení jde poslat nová nabídka');
select testy.selze($$insert into public.tickets (service_id, code, title, status, device_label, customer_name, quote_status, quote_decided_at)
                     values ('c1000000-0000-0000-0000-000000000001', 'PT8', 'X', 'received', 'X', 'X', 'approved', now())$$,
  '5 zakázku nejde založit se schválenou nabídkou');
select testy.selze($$insert into public.tickets (service_id, code, title, status, device_label, customer_name, intake_signed_at)
                     values ('c1000000-0000-0000-0000-000000000001', 'PT7', 'X', 'received', 'X', 'X', now())$$,
  '5 zakázku nejde založit s podpisem z portálu');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 6. Události portálu: servis zapíše jen to, co posílá
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.portal_servis();
insert into public.tickets (id, service_id, code, title, status, device_label, customer_name) values
  ('c1000000-0000-0000-0000-0000000000e1', 'c1000000-0000-0000-0000-000000000002', 'Q1', 'Telefon', 'received', 'Telefon', 'Cizí');
set local role authenticated;
select testy.portal_jako('00000000-0000-0000-0000-0000000000c1');
select testy.projde($$insert into public.ticket_portal_events (ticket_id, service_id, type, meta)
                      values ('c1000000-0000-0000-0000-0000000000d1', 'c1000000-0000-0000-0000-000000000001', 'link_sent', '{}')$$,
  '6 servis zapíše odeslání odkazu');
select testy.projde($$insert into public.ticket_portal_events (ticket_id, service_id, type, meta)
                      values ('c1000000-0000-0000-0000-0000000000d1', 'c1000000-0000-0000-0000-000000000001', 'quote_sent', '{}')$$,
  '6 servis zapíše odeslání nabídky');
select testy.selze($$insert into public.ticket_portal_events (ticket_id, service_id, type, meta)
                     values ('c1000000-0000-0000-0000-0000000000d1', 'c1000000-0000-0000-0000-000000000001', 'quote_approved', '{}')$$,
  '6 servis nepodvrhne schválení zákazníkem');
select testy.selze($$insert into public.ticket_portal_events (ticket_id, service_id, type, meta)
                     values ('c1000000-0000-0000-0000-0000000000d1', 'c1000000-0000-0000-0000-000000000001', 'signed', '{}')$$,
  '6 servis nepodvrhne podpis');
select testy.selze($$insert into public.ticket_portal_events (ticket_id, service_id, type, meta)
                     values ('c1000000-0000-0000-0000-0000000000d1', 'c1000000-0000-0000-0000-000000000001', 'link_revoked', '{}')$$,
  '6 zneplatnění jen přes RPC');
select testy.selze($$insert into public.ticket_portal_events (ticket_id, service_id, type, meta)
                     values ('c1000000-0000-0000-0000-0000000000e1', 'c1000000-0000-0000-0000-000000000001', 'link_sent', '{}')$$,
  '6 událost nejde přilepit k zakázce cizího servisu');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 7. Doplnění platnosti starých uzavřených zakázek (jako v migraci)
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.portal_servis();
-- Druhá stará zakázka uzavřená před 10 dny → 80 dní zbývá.
update public.tickets set portal_token = 'tok-d3-aaaaaaaaaaaaaaaaaaaaaaaaaaaa', status = 'completed' where id = 'c1000000-0000-0000-0000-0000000000d3';
update public.tickets set portal_token_expires_at = null, completed_at = now() - interval '10 days' where id = 'c1000000-0000-0000-0000-0000000000d3';
update public.tickets t
   set portal_token_expires_at = greatest(
         coalesce(t.completed_at, t.status_changed_at, t.updated_at, t.created_at) + public.portal_platnost_po_uzavreni(),
         now() + interval '30 days')
  from public.service_statuses s
 where s.service_id = t.service_id and s.key = coalesce(nullif(t.status, ''), 'received') and s.is_final
   and t.portal_token is not null and t.portal_token_expires_at is null
   and t.service_id = 'c1000000-0000-0000-0000-000000000001';
select testy.rovno((select portal_token_expires_at::date from public.tickets where id = 'c1000000-0000-0000-0000-0000000000d2'),
  (now() + interval '30 days')::date, '7 dávno uzavřená zakázka: ještě 30 dní');
select testy.rovno((select portal_token_expires_at::date from public.tickets where id = 'c1000000-0000-0000-0000-0000000000d3'),
  (now() + interval '80 days')::date, '7 nedávno uzavřená: 90 dní od uzavření');
select testy.rovno((select portal_token_expires_at from public.tickets where id = 'c1000000-0000-0000-0000-0000000000d1'),
  null::timestamptz, '7 otevřená zakázka bez omezení');
rollback;
