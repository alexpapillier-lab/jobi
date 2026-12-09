-- Syntetická data pro měření rychlosti seznamu zakázek a detailu
-- (e2e-vykon/lokalni-seznam.spec.ts). JEN do lokálního Supabase po
-- e2e/seed-lokalni.sql – do „E2E testovaci servis“ přidá 6 500 zakázek ve 3
-- pobočkách, ~4 záznamy historie a ~2 komentáře na zakázku, 3 000 zákazníků
-- a 160 reklamací. Triggery se přeskakují (replica), čas změny stavu se
-- vyplní přímo. Jména, telefony i e-maily jsou vymyšlené (example.test).
--
--   psql "$DB_URL" -f e2e/seed-lokalni.sql …   # nejdřív seed E2E
--   psql "$DB_URL" -f e2e-vykon/data-lokalni.sql
\set ON_ERROR_STOP on
begin;
-- Pojistka: jen lokální databáze se seedem E2E (stejně jako e2e/seed-lokalni.sql).
do $$
begin
  if exists (select 1 from auth.users where email not like '%@jobi.test') then
    raise exception 'V auth.users jsou účty mimo @jobi.test – tohle nevypadá jako lokální testovací databáze.';
  end if;
  if not exists (select 1 from public.services where id = '882beee7-4564-4d10-8ac6-16dc19240b57') then
    raise exception 'Chybí E2E servis – nejdřív e2e/seed-lokalni.sql.';
  end if;
end $$;
set local session_replication_role = replica;
select setseed(0.42);

create temporary table pob as
  select array_agg(id order by name) ids from public.branches where service_id = '882beee7-4564-4d10-8ac6-16dc19240b57';

insert into public.customers (id, service_id, name, phone, email, created_at, updated_at)
select gen_random_uuid(), '882beee7-4564-4d10-8ac6-16dc19240b57',
       (array['Jan','Petr','Eva','Jana','Tomáš','Lucie','Martin','Kateřina','Pavel','Veronika'])[1 + (g % 10)] || ' ' ||
       (array['Novák','Svoboda','Dvořák','Černý','Procházka','Kučera','Veselý','Horák','Němec','Marek','Pokorný','Král'])[1 + ((g / 10) % 12)] || ' ' || g,
       '+420 7' || lpad((g * 7919 % 100000000)::text, 8, '0'),
       'zakaznik' || g || '@example.test',
       now() - (g || ' hours')::interval, now()
  from generate_series(1, 3000) g;

create temporary table zak as
select gen_random_uuid() id, g,
       now() - ((6500 - g) * interval '97 minutes') - (random() * interval '50 minutes') created_at,
       (array['received','diagnosis','repair','testing','ready','completed','completed','completed','completed','cancelled'])[1 + floor(random() * 10)::int] status
  from generate_series(1, 6500) g;

insert into public.tickets (id, service_id, code, title, status, notes, customer_id, customer_name, customer_phone, customer_email,
  device_serial, device_label, device_type, performed_repairs, diagnostic_photos, created_at, updated_at, status_changed_at,
  branch_id, location_branch_id, expected_completion_at, assigned_to, diagnostic_text, version)
select z.id, '882beee7-4564-4d10-8ac6-16dc19240b57', 'VY' || lpad(z.g::text, 6, '0'),
       (array['iPhone 13','iPhone 14 Pro','Samsung Galaxy S23','Xiaomi Redmi Note 12','MacBook Air M1','iPad 9','Pixel 7','Huawei P30'])[1 + z.g % 8] || ' – ' ||
       (array['výměna displeje','výměna baterie','nenabíjí','po pádu do vody','prasklé zadní sklo','nefunguje mikrofon'])[1 + (z.g / 8) % 6],
       z.status,
       'Zákazník uvádí: ' || repeat('zařízení se samo vypíná, displej bliká, ', 1 + z.g % 5) || 'heslo sdělí telefonicky.',
       c.id, c.name, c.phone, c.email,
       'SN' || upper(substr(md5(z.g::text), 1, 12)),
       (array['iPhone 13','iPhone 14 Pro','Samsung Galaxy S23','Xiaomi Redmi Note 12','MacBook Air M1','iPad 9','Pixel 7','Huawei P30'])[1 + z.g % 8],
       'phone',
       case when z.status in ('repair','testing','ready','completed') then
         jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'name', 'Výměna displeje', 'price', 2490, 'costs', 1200, 'time', 45, 'productIds', '[]'::jsonb),
                           jsonb_build_object('id', gen_random_uuid(), 'name', 'Čištění', 'price', 290, 'costs', 0, 'time', 10, 'productIds', '[]'::jsonb))
       else '[]'::jsonb end,
       '[]'::jsonb,
       z.created_at, z.created_at + interval '2 days', z.created_at + interval '1 day',
       pob.ids[1 + z.g % 3],
       case when z.g % 37 = 0 then pob.ids[1 + (z.g + 1) % 3] else null end,
       case when z.status not in ('completed','cancelled') then z.created_at + interval '5 days' end,
       case when z.g % 4 = 0 then '3e2e0000-2222-4222-8333-444455556666'::uuid end,
       'Diagnostika: ' || repeat('oxidace na základní desce, ', 1 + z.g % 3),
       1 + z.g % 5
  from zak z cross join pob
  join lateral (select * from public.customers c where c.service_id = '882beee7-4564-4d10-8ac6-16dc19240b57' and c.email = 'zakaznik' || (1 + z.g % 3000) || '@example.test') c on true;

insert into public.ticket_history (ticket_id, service_id, action, changed_by, details, created_at)
select z.id, '882beee7-4564-4d10-8ac6-16dc19240b57', case when k = 1 then 'created' else 'updated' end,
       '3e2e0000-1111-4222-8333-444455556666',
       case when k = 1 then jsonb_build_object('title', 'Zakázka', 'changes', '{}'::jsonb)
            else jsonb_build_object('changes', jsonb_build_object('status', jsonb_build_object('old', 'received', 'new', 'repair'))) end,
       z.created_at + (k * interval '7 hours')
  from zak z cross join generate_series(1, 1 + z.g % 7) k;

insert into public.ticket_comments (ticket_id, service_id, author, author_id, content, created_at)
select z.id, '882beee7-4564-4d10-8ac6-16dc19240b57', 'E2E majitel test', '3e2e0000-1111-4222-8333-444455556666',
       'Komentář ' || k || ': ' || repeat('volal zákazník, čeká na díl. ', 1 + k), z.created_at + (k * interval '3 hours')
  from zak z cross join generate_series(1, z.g % 5) k;

insert into public.warranty_claims (service_id, code, status, notes, created_at, claimed_repairs, intake_photos, customer_name, customer_phone, branch_id)
select '882beee7-4564-4d10-8ac6-16dc19240b57', 'RK' || lpad(g::text, 5, '0'),
       (array['received','repair','completed'])[1 + g % 3], 'Reklamace ' || repeat('nefunguje po opravě, ', 3),
       now() - (g * interval '1 day'), '[]'::jsonb, '[]'::jsonb, 'Reklamující ' || g, '+420 600 000 ' || lpad(g::text, 3, '0'), pob.ids[1 + g % 3]
  from generate_series(1, 160) g cross join pob;

commit;
analyze public.tickets; analyze public.ticket_history; analyze public.ticket_comments; analyze public.customers; analyze public.warranty_claims;
select (select count(*) from public.tickets) zakazek, (select count(*) from public.ticket_history) historie,
       (select count(*) from public.ticket_comments) komentaru, (select pg_size_pretty(pg_total_relation_size('public.tickets'))) velikost;
