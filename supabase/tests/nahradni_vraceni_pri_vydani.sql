-- Testy automatického vrácení náhradního zařízení při vydání
-- (migrace 20261228093000_nahradni_vraceni_pri_vydani.sql).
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
  ('00000000-0000-0000-0000-0000000000b1', 'vraceni-vlastnik@example.com'),
  ('00000000-0000-0000-0000-0000000000b2', 'vraceni-technik@example.com')
on conflict do nothing;

set client_min_messages = notice;

-- Servis se stavy přijato / vydáno / storno a zakázkami:
--   a1 s půjčeným zařízením, a2 s už vráceným, a3 bez zařízení.
create or replace function testy.vraceni_servis(p_zapnuto boolean) returns void language plpgsql as $$
begin
  insert into public.services (id, name) values ('b1000000-0000-0000-0000-000000000001', 'Servis vrácení');
  insert into public.service_memberships (service_id, user_id, role) values
    ('b1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000b1', 'owner'),
    ('b1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000b2', 'member');
  -- Technik smí jen přepínat stav, ne upravovat zakázku (loaner).
  update public.service_memberships set capabilities = '{"can_change_ticket_status": true}'::jsonb
   where service_id = 'b1000000-0000-0000-0000-000000000001' and user_id = '00000000-0000-0000-0000-0000000000b2';
  insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
    ('b1000000-0000-0000-0000-000000000001', 'access', null, null, 'rucne');
  insert into public.service_statuses (service_id, key, label, is_final, order_index) values
    ('b1000000-0000-0000-0000-000000000001', 'received', 'Přijato', false, 0),
    ('b1000000-0000-0000-0000-000000000001', 'in_progress', 'V opravě', false, 1),
    ('b1000000-0000-0000-0000-000000000001', 'completed', 'Dokončeno', true, 2),
    ('b1000000-0000-0000-0000-000000000001', 'cancelled', 'Zrušeno', true, 3)
  on conflict do nothing;
  insert into public.service_settings (service_id, config) values
    ('b1000000-0000-0000-0000-000000000001', jsonb_build_object('nahradni_vratit_pri_vydani', p_zapnuto))
  on conflict (service_id) do update set config = excluded.config;
  insert into public.tickets (id, service_id, code, title, status, device_label, customer_name, loaner) values
    ('b1000000-0000-0000-0000-0000000000a1', 'b1000000-0000-0000-0000-000000000001', 'VR1', 'Telefon', 'received', 'Telefon', 'Jan',
      '{"nazev": "iPhone SE (test)", "pujceno": "2026-12-01"}'),
    ('b1000000-0000-0000-0000-0000000000a2', 'b1000000-0000-0000-0000-000000000001', 'VR2', 'Telefon', 'received', 'Telefon', 'Eva',
      '{"nazev": "iPhone SE (test)", "pujceno": "2026-12-01", "vraceno": "2026-12-03"}'),
    ('b1000000-0000-0000-0000-0000000000a3', 'b1000000-0000-0000-0000-000000000001', 'VR3', 'Telefon', 'received', 'Telefon', 'Petr', null);
end $$;

create or replace function testy.vraceni_jako(p_uzivatel uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_uzivatel::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
end $$;
grant execute on all functions in schema testy to authenticated, anon;

-- ════════════════════════════════════════════════════════════════════════
-- 1. Zapnuto: vydání přes RPC (technik, který smí jen měnit stav)
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.vraceni_servis(true);
create temp table verze_pred on commit drop as
  select id, version from public.tickets where service_id = 'b1000000-0000-0000-0000-000000000001';
grant select on verze_pred to authenticated;
set local role authenticated;
select testy.vraceni_jako('00000000-0000-0000-0000-0000000000b2');
select testy.projde($$select public.change_ticket_status('b1000000-0000-0000-0000-0000000000a1', 'completed')$$, '1 technik zakázku vydá');
select testy.projde($$select public.change_ticket_status('b1000000-0000-0000-0000-0000000000a2', 'completed')$$, '1 vydání zakázky s vráceným zařízením');
select testy.projde($$select public.change_ticket_status('b1000000-0000-0000-0000-0000000000a3', 'completed')$$, '1 vydání zakázky bez zařízení');
reset role;
select testy.rovno((select loaner ->> 'vraceno' from public.tickets where id = 'b1000000-0000-0000-0000-0000000000a1'),
  to_char((now() at time zone 'Europe/Prague')::date, 'YYYY-MM-DD'), '1 vraceno = dnešní datum vydání');
select testy.rovno((select loaner ->> 'nazev' from public.tickets where id = 'b1000000-0000-0000-0000-0000000000a1'),
  'iPhone SE (test)', '1 ostatní údaje zápůjčky zůstanou');
select testy.rovno((select t.version - v.version from public.tickets t join verze_pred v using (id) where t.id = 'b1000000-0000-0000-0000-0000000000a1'),
  1, '1 version se zvedne jen jednou (jeden zápis)');
select testy.rovno((select count(*) from public.ticket_history
                     where ticket_id = 'b1000000-0000-0000-0000-0000000000a1' and action = 'updated'
                       and details -> 'changes' ? 'status' and details -> 'changes' ? 'loaner'),
  1::bigint, '1 historie: stav i vrácení v jednom záznamu');
select testy.rovno((select loaner ->> 'vraceno' from public.tickets where id = 'b1000000-0000-0000-0000-0000000000a2'),
  '2026-12-03', '1 ruční datum vrácení se nepřepíše');
select testy.rovno((select loaner from public.tickets where id = 'b1000000-0000-0000-0000-0000000000a3'),
  null::jsonb, '1 zakázka bez zařízení zůstane bez něj');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 2. Vypnuto (výchozí): nic se nemění
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.vraceni_servis(false);
set local role authenticated;
select testy.vraceni_jako('00000000-0000-0000-0000-0000000000b1');
select testy.projde($$select public.change_ticket_status('b1000000-0000-0000-0000-0000000000a1', 'completed')$$, '2 vydání');
reset role;
select testy.rovno((select loaner ->> 'vraceno' from public.tickets where id = 'b1000000-0000-0000-0000-0000000000a1'),
  null::text, '2 vypnuté nastavení: zařízení zůstane u zákazníka');
-- Klíč v configu chybí úplně = vypnuto.
update public.service_settings set config = '{}'::jsonb where service_id = 'b1000000-0000-0000-0000-000000000001';
update public.tickets set status = 'received' where id = 'b1000000-0000-0000-0000-0000000000a1';
update public.tickets set status = 'completed' where id = 'b1000000-0000-0000-0000-0000000000a1';
select testy.rovno((select loaner ->> 'vraceno' from public.tickets where id = 'b1000000-0000-0000-0000-0000000000a1'),
  null::text, '2 bez klíče v configu: zařízení zůstane u zákazníka');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 3. Zapnuto, ale ne vydání: storno, rozpracovaný stav
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.vraceni_servis(true);
update public.tickets set status = 'in_progress' where id = 'b1000000-0000-0000-0000-0000000000a1';
select testy.rovno((select loaner ->> 'vraceno' from public.tickets where id = 'b1000000-0000-0000-0000-0000000000a1'),
  null::text, '3 rozpracovaný stav nevrací');
update public.tickets set status = 'cancelled' where id = 'b1000000-0000-0000-0000-0000000000a1';
select testy.rovno((select loaner ->> 'vraceno' from public.tickets where id = 'b1000000-0000-0000-0000-0000000000a1'),
  null::text, '3 storno nevrací');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 4. Server (automatizace pod service_role) a hromadná změna
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.vraceni_servis(true);
-- Automatizace automations-run mění stav přímým UPDATE pod service_role.
update public.tickets set status = 'completed'
 where service_id = 'b1000000-0000-0000-0000-000000000001' and deleted_at is null;
select testy.rovno((select loaner ->> 'vraceno' from public.tickets where id = 'b1000000-0000-0000-0000-0000000000a1'),
  to_char((now() at time zone 'Europe/Prague')::date, 'YYYY-MM-DD'), '4 hromadný UPDATE stavu vrátí zařízení');
select testy.rovno((select loaner ->> 'vraceno' from public.tickets where id = 'b1000000-0000-0000-0000-0000000000a2'),
  '2026-12-03', '4 hromadný UPDATE ruční datum nepřepíše');
-- Návrat z vydaného stavu vrácení neruší.
update public.tickets set status = 'in_progress' where id = 'b1000000-0000-0000-0000-0000000000a1';
select testy.rovno((select loaner ->> 'vraceno' is not null from public.tickets where id = 'b1000000-0000-0000-0000-0000000000a1'),
  true, '4 návrat do opravy vrácení nezruší');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 5. Loaner změněný ve stejném zápisu má přednost
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.vraceni_servis(true);
update public.tickets
   set status = 'completed', loaner = '{"nazev": "Jiné zařízení", "pujceno": "2026-12-05"}'
 where id = 'b1000000-0000-0000-0000-0000000000a1';
select testy.rovno((select loaner ->> 'vraceno' from public.tickets where id = 'b1000000-0000-0000-0000-0000000000a1'),
  null::text, '5 ruční změna zápůjčky ve stejném zápisu se nepřepíše');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 6. Kdo převzal zpět (migrace 20261229130000): auth.uid() + přezdívka
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.vraceni_servis(true);
insert into public.profiles (id, nickname) values ('00000000-0000-0000-0000-0000000000b2', ' Technik Tonda ')
on conflict (id) do update set nickname = excluded.nickname;
-- Zápůjčka už nese, kdo ji půjčil – to se nesmí ztratit.
update public.tickets set loaner = loaner || '{"pujcil": "00000000-0000-0000-0000-0000000000b1", "pujcilJmeno": "Majitel"}'::jsonb
 where id = 'b1000000-0000-0000-0000-0000000000a1';
set local role authenticated;
select testy.vraceni_jako('00000000-0000-0000-0000-0000000000b2');
select testy.projde($$select public.change_ticket_status('b1000000-0000-0000-0000-0000000000a1', 'completed')$$, '6 technik zakázku vydá');
select testy.projde($$select public.change_ticket_status('b1000000-0000-0000-0000-0000000000a2', 'completed')$$, '6 vydání zakázky s vráceným zařízením');
reset role;
select testy.rovno((select loaner ->> 'prevzal' from public.tickets where id = 'b1000000-0000-0000-0000-0000000000a1'),
  '00000000-0000-0000-0000-0000000000b2', '6 prevzal = kdo vydal');
select testy.rovno((select loaner ->> 'prevzalJmeno' from public.tickets where id = 'b1000000-0000-0000-0000-0000000000a1'),
  'Technik Tonda', '6 prevzalJmeno = přezdívka z profilu (oříznutá)');
select testy.rovno((select loaner ->> 'pujcil' from public.tickets where id = 'b1000000-0000-0000-0000-0000000000a1'),
  '00000000-0000-0000-0000-0000000000b1', '6 kdo půjčil zůstane');
select testy.rovno((select loaner ? 'prevzal' from public.tickets where id = 'b1000000-0000-0000-0000-0000000000a2'),
  false, '6 ručně vrácené zařízení se nepřepíše ani o převzetí');
rollback;

-- Uživatel bez přezdívky: prevzal ano, prevzalJmeno ne.
begin;
select testy.vraceni_servis(true);
update public.profiles set nickname = null where id = '00000000-0000-0000-0000-0000000000b1';
set local role authenticated;
select testy.vraceni_jako('00000000-0000-0000-0000-0000000000b1');
select testy.projde($$select public.change_ticket_status('b1000000-0000-0000-0000-0000000000a1', 'completed')$$, '6b majitel zakázku vydá');
reset role;
select testy.rovno((select loaner ->> 'prevzal' from public.tickets where id = 'b1000000-0000-0000-0000-0000000000a1'),
  '00000000-0000-0000-0000-0000000000b1', '6b prevzal bez přezdívky');
select testy.rovno((select loaner ? 'prevzalJmeno' from public.tickets where id = 'b1000000-0000-0000-0000-0000000000a1'),
  false, '6b bez přezdívky se jméno nezapíše');
rollback;

-- Automatizace pod service_role (bez auth.uid()): jen datum, bez převzetí.
begin;
select testy.vraceni_servis(true);
update public.tickets set status = 'completed' where id = 'b1000000-0000-0000-0000-0000000000a1';
select testy.rovno((select loaner ->> 'vraceno' is not null and not (loaner ? 'prevzal') from public.tickets where id = 'b1000000-0000-0000-0000-0000000000a1'),
  true, '6c bez přihlášeného uživatele jen datum vrácení');
rollback;
