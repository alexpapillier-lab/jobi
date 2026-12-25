-- Testy izolace ukázkových dat (migrace 20261214100000_ukazka_izolace.sql).
--
-- Běží proti LOKÁLNÍ databázi se stuby Supabase a všemi migracemi, NIKDY
-- proti produkci (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1):
--   psql -d <lokalni_db> -f supabase/tests/ukazka_izolace.sql
--
-- Každý scénář je vlastní transakce s ROLLBACK, data po sobě nenechává.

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

create or replace function testy.projde(p_sql text, p_popis text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise notice 'ok  %', p_popis;
exception when others then
  raise exception 'FAIL %: %', p_popis, sqlerrm;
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

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e1', 'ukazka-vlastnik@example.com'),
  ('f3b27eb3-7059-48e0-839f-de1eb988fe70', 'root@example.com')
on conflict do nothing;

set client_min_messages = notice;

-- Společný servis pro všechny scénáře (každý scénář si ho založí v transakci).
create or replace function testy.ukazka_servis() returns void language plpgsql as $$
begin
  insert into public.services (id, name) values ('e0000000-0000-0000-0000-000000000001', 'Ukázkový servis');
  insert into public.service_memberships (service_id, user_id, role) values
    ('e0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', 'owner');
  insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
    ('e0000000-0000-0000-0000-000000000001', 'access', null, null, 'rucne');
  insert into public.service_statuses (service_id, key, label, is_final, order_index) values
    ('e0000000-0000-0000-0000-000000000001', 'received', 'Přijato', false, 0),
    ('e0000000-0000-0000-0000-000000000001', 'completed', 'Vydáno', true, 1)
  on conflict do nothing;
  -- Skutečná a ukázková zakázka, obě vydané se stejnou opravou.
  insert into public.tickets (id, service_id, code, title, status, customer_name, customer_phone, performed_repairs) values
    ('e0000000-0000-0000-0000-0000000000a1', 'e0000000-0000-0000-0000-000000000001', 'UK26000001', 'Skutečná', 'received',
     'Jan Skutečný', '+420 600 000 001', '[{"id":"o1","name":"Oprava","price":1000,"costs":100}]');
  insert into public.tickets (id, service_id, code, title, status, customer_name, ukazka, performed_repairs) values
    ('e0000000-0000-0000-0000-0000000000b1', 'e0000000-0000-0000-0000-000000000001', 'UK26000002', 'Ukázka', 'received',
     'Ukázka – Jana', true, '[{"id":"o2","name":"Oprava","price":5000,"costs":100}]');
end $$;

-- Přihlásí vlastníka testovacího servisu (auth.uid() čte request.jwt.claim.*).
create or replace function testy.ukazka_prihlasit() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e1', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
end $$;

-- ════════════════════════════════════════════════════════════════════════
-- 1. Příznak je neměnný, ukázka nemá kontakty
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.ukazka_servis();
insert into public.customers (service_id, name, phone) values ('e0000000-0000-0000-0000-000000000001', 'Jan Skutečný', '+420600000001');
select testy.ukazka_prihlasit();
set local role authenticated;

select testy.projde($$insert into public.tickets (service_id, title, status, customer_name, ukazka)
  values ('e0000000-0000-0000-0000-000000000001', 'Ukázka 2', 'received', 'Ukázka – Petr', true)$$,
  '1 uživatel založí ukázku bez kontaktů');
select testy.ma_selhat($$insert into public.tickets (service_id, title, status, customer_name, customer_phone, ukazka)
  values ('e0000000-0000-0000-0000-000000000001', 'X', 'received', 'Ukázka', '+420 777 123 456', true)$$,
  'nemůže mít telefon', '1 ukázka s telefonem neprojde');
select testy.ma_selhat($$insert into public.tickets (service_id, title, status, customer_name, customer_email, ukazka)
  values ('e0000000-0000-0000-0000-000000000001', 'X', 'received', 'Ukázka', 'a@b.cz', true)$$,
  'nemůže mít telefon', '1 ukázka s e-mailem neprojde');
select testy.ma_selhat($$update public.tickets set customer_phone = '+420 600 111 222' where id = 'e0000000-0000-0000-0000-0000000000b1'$$,
  'nemůže mít telefon', '1 ukázce nejde dopsat telefon');
select testy.ma_selhat($$update public.tickets set ukazka = false where id = 'e0000000-0000-0000-0000-0000000000b1'$$,
  'nejde převést', '1 ukázku nejde převést na skutečnou');
select testy.ma_selhat($$update public.tickets set customer_id = (select id from public.customers limit 1) where id = 'e0000000-0000-0000-0000-0000000000b1'$$,
  'nemůže mít', '1 ukázku nejde přiřadit zákazníkovi');
select testy.ma_selhat($$update public.tickets set ukazka = true where id = 'e0000000-0000-0000-0000-0000000000a1'$$,
  'nejde převést', '1 skutečnou zakázku nejde schovat jako ukázku');
-- I s nastaveným příznakem označování to přihlášený uživatel neobejde.
select testy.ma_selhat($$select set_config('jobi.ukazka_oznaceni', '1', true);
  update public.tickets set ukazka = false where id = 'e0000000-0000-0000-0000-0000000000b1'$$,
  'nejde převést', '1 ani s příznakem označování');
select testy.ma_selhat($$select public.ukazka_oznac_stavajici()$$,
  'permission denied', '1 označování stávajících ukázek nesmí volat uživatel');
select testy.projde($$update public.tickets set status = 'completed' where id = 'e0000000-0000-0000-0000-0000000000b1'$$,
  '1 stav ukázky jde měnit');
reset role;
-- Pojistka v datech: i kdyby trigger chyběl, check kontakt u ukázky nepustí.
alter table public.tickets disable trigger tickets_ukazka_ochrana;
select testy.ma_selhat($$update public.tickets set customer_phone = '+420600111222' where id = 'e0000000-0000-0000-0000-0000000000b1'$$,
  'tickets_ukazka_bez_kontaktu', '1 check bez triggeru drží');
alter table public.tickets enable trigger tickets_ukazka_ochrana;
-- Ani service_role / superuser příznak nepřepne zpět.
select testy.ma_selhat($$update public.tickets set ukazka = false where id = 'e0000000-0000-0000-0000-0000000000b1'$$,
  'nejde převést', '1 ani bez přihlášení se ukázka nepřevede na skutečnou');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 2. Strop počtu ukázek
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.ukazka_servis();
insert into public.tickets (service_id, title, status, customer_name, ukazka)
select 'e0000000-0000-0000-0000-000000000001', 'Ukázka ' || i, 'received', 'Ukázka', true from generate_series(1, 19) i;
select testy.ma_selhat($$insert into public.tickets (service_id, title, status, customer_name, ukazka)
  values ('e0000000-0000-0000-0000-000000000001', 'Navíc', 'received', 'Ukázka', true)$$,
  'Ukázkových zakázek je už dost', '2 dvacátá první ukázka neprojde');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 3. Na ukázku se nic skutečného nenaváže (chyba)
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.ukazka_servis();
select testy.ma_selhat($$insert into public.invoice_tickets (invoice_id, ticket_id, service_id)
  values (gen_random_uuid(), 'e0000000-0000-0000-0000-0000000000b1', 'e0000000-0000-0000-0000-000000000001')$$,
  'nevystavuje faktura', '3 faktura k ukázce');
select testy.ma_selhat($$insert into public.invoices (service_id, number, ticket_id)
  values ('e0000000-0000-0000-0000-000000000001', 'F1', 'e0000000-0000-0000-0000-0000000000b1')$$,
  'nevystavuje faktura', '3 faktura s ukázkou');
select testy.ma_selhat($$insert into public.pokladna_pohyby (service_id, pokladna_id, smer, castka, druh, ticket_id)
  values ('e0000000-0000-0000-0000-000000000001', gen_random_uuid(), 'prijem', 100, 'zakazka', 'e0000000-0000-0000-0000-0000000000b1')$$,
  'pokladnu', '3 pokladna za ukázku');
select testy.ma_selhat($$insert into public.inventory_reservations (service_id, product_id, ticket_id)
  values ('e0000000-0000-0000-0000-000000000001', gen_random_uuid(), 'e0000000-0000-0000-0000-0000000000b1')$$,
  'nerezervují', '3 rezervace dílu na ukázku');
select testy.ma_selhat($$insert into public.inventory_purchase_order_items (order_id, product_id, qty, ticket_id)
  values (gen_random_uuid(), gen_random_uuid(), 1, 'e0000000-0000-0000-0000-0000000000b1')$$,
  'neobjednávají', '3 objednávka dílu k ukázce');
select testy.ma_selhat($$insert into public.ticket_shipment_items (shipment_id, ticket_id)
  values (gen_random_uuid(), 'e0000000-0000-0000-0000-0000000000b1')$$,
  'zásilkou', '3 zásilka s ukázkou');
select testy.ma_selhat($$insert into public.warranty_claims (service_id, code, source_ticket_id)
  values ('e0000000-0000-0000-0000-000000000001', 'R1', 'e0000000-0000-0000-0000-0000000000b1')$$,
  'reklamaci', '3 reklamace z ukázky');
select testy.ma_selhat($$insert into public.odmeny_rucni (service_id, user_id, pravidlo_id, obdobi, ticket_id)
  values ('e0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', 'x', '2026-12', 'e0000000-0000-0000-0000-0000000000b1')$$,
  'odměny', '3 ruční odměna za ukázku');
select testy.ma_selhat($$insert into public.odmeny_upravy (service_id, ticket_id, polozka_id)
  values ('e0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-0000000000b1', 'o2')$$,
  'odměny', '3 úprava odměny za ukázku');
select testy.ma_selhat($$insert into public.ticket_work_sessions (service_id, ticket_id, user_id)
  values ('e0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000e1')$$,
  'neměří čas', '3 stopky na ukázce');
select testy.ma_selhat($$insert into public.sms_conversations (service_id, customer_phone, ticket_id)
  values ('e0000000-0000-0000-0000-000000000001', '+420600000009', 'e0000000-0000-0000-0000-0000000000b1')$$,
  'neposílají SMS', '3 SMS konverzace k ukázce');
-- Přesměrování existujícího záznamu na ukázku (update) je také zablokované.
insert into public.sms_conversations (id, service_id, customer_phone, ticket_id)
  values ('e0000000-0000-0000-0000-0000000000c1', 'e0000000-0000-0000-0000-000000000001', '+420600000001', 'e0000000-0000-0000-0000-0000000000a1');
select testy.ma_selhat($$update public.sms_conversations set ticket_id = 'e0000000-0000-0000-0000-0000000000b1' where id = 'e0000000-0000-0000-0000-0000000000c1'$$,
  'neposílají SMS', '3 přepojení konverzace na ukázku');
-- Skutečná zakázka dál funguje.
select testy.projde($$insert into public.ticket_work_sessions (service_id, ticket_id, user_id)
  values ('e0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e1')$$,
  '3 stopky na skutečné zakázce');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 4. Automatické věci se u ukázky tiše přeskočí
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.ukazka_servis();
insert into public.automation_rules (id, service_id, name, active, trigger, action)
values ('e0000000-0000-0000-0000-0000000000d1', 'e0000000-0000-0000-0000-000000000001', 'Recenze', true,
        '{"type":"ticket_issued","status_keys":["completed"],"after_hours":1}', '{"type":"notify","message":"Díky"}');
update public.tickets set status = 'completed' where id in ('e0000000-0000-0000-0000-0000000000a1', 'e0000000-0000-0000-0000-0000000000b1');
select testy.rovno(0::bigint, (select count(*) from public.automation_schedule where ticket_id = 'e0000000-0000-0000-0000-0000000000b1'),
  '4 vydání ukázky nenaplánuje automatizaci');
select testy.rovno(1::bigint, (select count(*) from public.automation_schedule where ticket_id = 'e0000000-0000-0000-0000-0000000000a1'),
  '4 vydání skutečné zakázky automatizaci naplánuje');
insert into public.automation_runs (service_id, result, ticket_id) values ('e0000000-0000-0000-0000-000000000001', 'ok', 'e0000000-0000-0000-0000-0000000000b1');
select testy.rovno(0::bigint, (select count(*) from public.automation_runs where ticket_id = 'e0000000-0000-0000-0000-0000000000b1'), '4 běh automatizace u ukázky se nezapíše');
insert into public.api_webhook_doruceni (service_id, udalost, payload, ticket_id) values ('e0000000-0000-0000-0000-000000000001', 'x', '{}', 'e0000000-0000-0000-0000-0000000000b1');
select testy.rovno(0::bigint, (select count(*) from public.api_webhook_doruceni where ticket_id = 'e0000000-0000-0000-0000-0000000000b1'), '4 webhook pro ukázku nevznikne');
insert into public.zadosti_o_recenzi (service_id, kanal, ticket_id) values ('e0000000-0000-0000-0000-000000000001', 'sms', 'e0000000-0000-0000-0000-0000000000b1');
select testy.rovno(0::bigint, (select count(*) from public.zadosti_o_recenzi where ticket_id = 'e0000000-0000-0000-0000-0000000000b1'), '4 žádost o recenzi pro ukázku nevznikne');
insert into public.provize_polozky (service_id, zakazka_kod, zaklad, provize, ticket_id) values ('e0000000-0000-0000-0000-000000000001', 'UK26000002', 1, 1, 'e0000000-0000-0000-0000-0000000000b1');
select testy.rovno(0::bigint, (select count(*) from public.provize_polozky where ticket_id = 'e0000000-0000-0000-0000-0000000000b1'), '4 provize za ukázku nevznikne');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 5. Statistiky a odměny ukázku nepočítají
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.ukazka_servis();
update public.tickets set status = 'completed' where id in ('e0000000-0000-0000-0000-0000000000a1', 'e0000000-0000-0000-0000-0000000000b1');
select testy.ukazka_prihlasit();
set local role authenticated;
-- V celém výsledku statistik není ani jedna stopa po ukázce: její oprava
-- má cenu 5000, skutečná 1000. Hledá se jen hodnota v JSON (za dvojtečkou):
-- samotné „5000“ se občas trefilo do náhodného ID pobočky.
select testy.rovno(false, public.statistiky_prehled(array['e0000000-0000-0000-0000-000000000001'::uuid])::text like '%: 5000%',
  '5 statistiky_prehled bez ukázky');
select testy.rovno(true, public.statistiky_prehled(array['e0000000-0000-0000-0000-000000000001'::uuid])::text like '%: 1000%',
  '5 statistiky_prehled se skutečnou zakázkou');
select testy.rovno(false, public.statistiky_technici(array['e0000000-0000-0000-0000-000000000001'::uuid])::text like '%: 5000%',
  '5 statistiky_technici bez ukázky');
reset role;
select testy.rovno(3::bigint, (select count(*) from pg_proc where proname in ('statistiky_prehled', 'statistiky_technici', 'odmeny_polozky_zive') and prosrc ~ 'not t\.ukazka'),
  '5 statistiky i odměny (odmeny_polozky_zive) mají podmínku not t.ukazka');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 6. Označení stávajících ukázek: jen jednoznačné, nic se nemaže
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.ukazka_servis();
-- Stará ukázka (s telefonem), ukázka použitá naostro (má stopky), cizí
-- zakázka ve stopě a zakázka, která se jen tváří jako ukázka (není ve stopě).
insert into public.tickets (id, service_id, title, status, customer_name, customer_phone, notes) values
  ('e0000000-0000-0000-0000-0000000000f1', 'e0000000-0000-0000-0000-000000000001', 'iPhone 13', 'received', 'Ukázka – Jana Nováková', '+420 777 123 456', 'Rozbitý displej (ukázková zakázka)'),
  ('e0000000-0000-0000-0000-0000000000f2', 'e0000000-0000-0000-0000-000000000001', 'iPhone 13', 'received', 'Ukázka – Petr Dvořák', '+420 777 234 567', 'Zadní sklo (ukázková zakázka)'),
  ('e0000000-0000-0000-0000-0000000000f3', 'e0000000-0000-0000-0000-000000000001', 'Pračka', 'received', 'Karel Opravdový', '+420 600 000 003', 'Skutečná zakázka'),
  ('e0000000-0000-0000-0000-0000000000f4', 'e0000000-0000-0000-0000-000000000001', 'iPhone', 'received', 'Ukázka – Lucie', '+420 777 345 678', 'Test (ukázková zakázka)');
insert into public.ticket_work_sessions (service_id, ticket_id, user_id)
  values ('e0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000e1');
insert into public.service_settings (service_id, config) values ('e0000000-0000-0000-0000-000000000001',
  jsonb_build_object('demo_data', jsonb_build_object('ticketIds', jsonb_build_array(
    'e0000000-0000-0000-0000-0000000000f1', 'e0000000-0000-0000-0000-0000000000f2', 'e0000000-0000-0000-0000-0000000000f3', 'neplatne-id'))))
on conflict (service_id) do update set config = excluded.config;
select testy.rovno(1, public.ukazka_oznac_stavajici(), '6 označena jen jednoznačná ukázka');
select testy.rovno(true, (select ukazka and customer_phone is null from public.tickets where id = 'e0000000-0000-0000-0000-0000000000f1'), '6 stará ukázka označena, telefon smazán');
select testy.rovno(false, (select ukazka from public.tickets where id = 'e0000000-0000-0000-0000-0000000000f2'), '6 ukázka se stopkami zůstala skutečná');
select testy.rovno('+420 777 234 567', (select customer_phone from public.tickets where id = 'e0000000-0000-0000-0000-0000000000f2'), '6 její telefon zůstal');
select testy.rovno(false, (select ukazka from public.tickets where id = 'e0000000-0000-0000-0000-0000000000f3'), '6 skutečná zakázka ve stopě nedotčena');
select testy.rovno(false, (select ukazka from public.tickets where id = 'e0000000-0000-0000-0000-0000000000f4'), '6 zakázka mimo stopu nedotčena');
select testy.rovno(0, public.ukazka_oznac_stavajici(), '6 opakované označení nic nezmění');
select testy.rovno(5::bigint, (select count(*) from public.tickets where service_id = 'e0000000-0000-0000-0000-000000000001' and id::text like 'e0000000-0000-0000-0000-0000000000f%' or id = 'e0000000-0000-0000-0000-0000000000a1'), '6 nic se nesmazalo');
rollback;

drop function testy.ukazka_servis();
drop function testy.ukazka_prihlasit();
