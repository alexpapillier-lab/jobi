-- Testy vynucování tarifů (migrace 20261208100000_vynucovani_tarifu.sql
-- a 20261208110000_tarify_doplneni.sql).
--
-- Běží proti LOKÁLNÍ databázi se stuby Supabase (auth, storage, cron) a všemi
-- migracemi, NIKDY proti produkci:
--   psql -d <lokalni_db> -f supabase/tests/vynucovani_tarifu.sql
--   PSQL="psql -d <lokalni_db>" supabase/tests/soubeh_kvot.sh     (souběh)
--
-- Každý scénář je vlastní transakce s ROLLBACK, data po sobě nenechává.
-- Selhání assertu ukončí skript s chybou (ON_ERROR_STOP).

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

-- Lidé a jejich přepínání. auth.uid() a auth.role() čtou request.jwt.claim.*.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'vlastnik@example.com'),
  ('00000000-0000-0000-0000-00000000000b', 'technik@example.com'),
  ('00000000-0000-0000-0000-00000000000c', 'prijem@example.com'),
  -- Majitel aplikace: trigger ho přidá do každého nového servisu jako skrytého správce.
  ('f3b27eb3-7059-48e0-839f-de1eb988fe70', 'root@example.com')
on conflict do nothing;

set client_min_messages = notice;

-- ════════════════════════════════════════════════════════════════════════
-- 1. Stávající servis s ručními nároky: nic se nemění
-- ════════════════════════════════════════════════════════════════════════
begin;
insert into public.services (id, name) values ('10000000-0000-0000-0000-000000000001', 'Stávající');
insert into public.service_memberships (service_id, user_id, role) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'owner'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b', 'member'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000c', 'member');
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
  ('10000000-0000-0000-0000-000000000001', 'access', null, null, 'rucne'),
  ('10000000-0000-0000-0000-000000000001', 'branches', null, null, 'rucne'),
  ('10000000-0000-0000-0000-000000000001', 'sms', null, null, 'rucne');
insert into public.branches (service_id, name) values ('10000000-0000-0000-0000-000000000001', 'Druhá');
select testy.rovno(true, public.servis_v_limitu('10000000-0000-0000-0000-000000000001'), '1 ruční nároky bez limitu: servis v limitu');
select testy.rovno(null::text, public.servis_zamceni_duvod('10000000-0000-0000-0000-000000000001'), '1 edge funkce smějí pracovat');
-- Přepočet z faktur nesmí sáhnout na ruční nároky.
select public.jobi_naroky_prepocitej('10000000-0000-0000-0000-000000000001');
select testy.rovno(3::bigint, (select count(*) from public.service_entitlements where service_id = '10000000-0000-0000-0000-000000000001' and zdroj = 'rucne' and valid_until is null), '1 přepočet nechal ruční nároky');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select testy.projde($$insert into public.customers (service_id, name) values ('10000000-0000-0000-0000-000000000001', 'Zákazník')$$, '1 technik zapisuje');
reset role;
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 2. Přechod na Starter: 3 členové, 2 pobočky → jen čtení, dokud se nevybere
-- ════════════════════════════════════════════════════════════════════════
begin;
insert into public.services (id, name) values ('20000000-0000-0000-0000-000000000002', 'Na Starter');
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
  ('20000000-0000-0000-0000-000000000002', 'access', now() + interval '30 days', null, 'zkusebni'),
  ('20000000-0000-0000-0000-000000000002', 'branches', now() + interval '30 days', null, 'zkusebni');
insert into public.service_memberships (service_id, user_id, role) values
  ('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', 'owner'),
  ('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000b', 'member'),
  ('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000c', 'member');
insert into public.branches (id, service_id, name) values ('20000000-0000-0000-0000-0000000000b2', '20000000-0000-0000-0000-000000000002', 'Druhá');
insert into public.service_statuses (service_id, key, label) values ('20000000-0000-0000-0000-000000000002', 'received', 'Přijato') on conflict do nothing;
select testy.rovno(true, public.servis_v_limitu('20000000-0000-0000-0000-000000000002'), '2 zkušební období: bez limitu');

-- Faktura za Starter: members 1, pobočky bez modulu (= 1).
update public.service_entitlements set valid_until = now() - interval '1 second'
 where service_id = '20000000-0000-0000-0000-000000000002' and module = 'branches';
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
  ('20000000-0000-0000-0000-000000000002', 'members', now() + interval '30 days', 1, 'faktura');
select testy.rovno(false, public.servis_v_limitu('20000000-0000-0000-0000-000000000002'), '2 po přechodu nad limitem');
select testy.rovno('Servis překračuje limit tarifu. Vlastník musí vybrat aktivní členy a pobočky.', public.servis_zamceni_duvod('20000000-0000-0000-0000-000000000002'), '2 edge funkce zamčené s důvodem');
-- Data se nemažou.
select testy.rovno(3::bigint, (select count(*) from public.service_memberships where service_id = '20000000-0000-0000-0000-000000000002' and not skryty), '2 členové zůstali');
select testy.rovno(2::bigint, (select count(*) from public.branches where service_id = '20000000-0000-0000-0000-000000000002'), '2 pobočky zůstaly');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select testy.ma_selhat($$insert into public.customers (service_id, name) values ('20000000-0000-0000-0000-000000000002', 'X')$$, 'jen pro čtení', '2 technik nad limitem nezapíše');
select testy.ma_selhat($$select public.servis_vyber_aktivni('20000000-0000-0000-0000-000000000002', array['00000000-0000-0000-0000-00000000000b']::uuid[], null)$$, 'vlastník nebo správce', '2 technik nevybírá');
select testy.rovno(false, (public.servis_limity('20000000-0000-0000-0000-000000000002') ->> 'smimVybirat')::boolean, '2 technik vidí, že vybírat nesmí');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
select testy.ma_selhat($$insert into public.customers (service_id, name) values ('20000000-0000-0000-0000-000000000002', 'X')$$, 'jen pro čtení', '2 ani vlastník nezapíše před výběrem');
select testy.rovno(3, jsonb_array_length(public.servis_limity('20000000-0000-0000-0000-000000000002') -> 'clenove'), '2 vlastník vidí všechny členy');
select testy.ma_selhat($$select public.servis_vyber_aktivni('20000000-0000-0000-0000-000000000002', array['00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000b']::uuid[], null)$$, 'nejvýš 1 aktivních', '2 víc členů než limit nejde');
select testy.ma_selhat($$select public.servis_vyber_aktivni('20000000-0000-0000-0000-000000000002', array['00000000-0000-0000-0000-00000000000b']::uuid[], null)$$, 'vlastník', '2 bez vlastníka nejde');
select testy.ma_selhat($$select public.servis_vyber_aktivni('20000000-0000-0000-0000-000000000002', null, array['20000000-0000-0000-0000-0000000000b2']::uuid[])$$, 'Výchozí pobočka', '2 výchozí pobočka musí zůstat');
select testy.projde($$select public.servis_vyber_aktivni('20000000-0000-0000-0000-000000000002', array['00000000-0000-0000-0000-00000000000a']::uuid[], array(select id from public.branches where service_id = '20000000-0000-0000-0000-000000000002' and is_default))$$, '2 vlastník vybere sebe a výchozí pobočku');
select testy.rovno(true, (public.servis_limity('20000000-0000-0000-0000-000000000002') ->> 'vLimitu')::boolean, '2 po výběru v limitu');
select testy.projde($$insert into public.customers (service_id, name) values ('20000000-0000-0000-0000-000000000002', 'Zákazník')$$, '2 vlastník po výběru zapisuje');
-- Do pozastavené pobočky nic nového.
select testy.ma_selhat($$insert into public.tickets (service_id, branch_id) values ('20000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-0000000000b2')$$, 'Pobočka je pozastavená', '2 zakázka do pozastavené pobočky nejde');
select testy.projde($$insert into public.tickets (service_id) values ('20000000-0000-0000-0000-000000000002')$$, '2 zakázka do výchozí pobočky jde');
-- Zapnout pobočku zpátky přímo přes REST nejde (limit).
select testy.ma_selhat($$update public.branches set pozastavena = false where id = '20000000-0000-0000-0000-0000000000b2'$$, 'Pobočky', '2 pozastavenou pobočku nejde zapnout nad limit');
-- Pozvánka: přímo přes REST ji nevloží nikdo (jen edge funkce, migrace 20261231220000),
-- a ani server ji nevloží, když je místo obsazené.
select testy.ma_selhat($$insert into public.service_invites (service_id, email, role, invited_by, token) values ('20000000-0000-0000-0000-000000000002', 'novy@example.com', 'member', '00000000-0000-0000-0000-00000000000a', 'tok-1-xxxxxxxxxxxxxxxxxxxx')$$, 'permission denied', '2 pozvánka mimo edge funkci nejde');
reset role;
select testy.ma_selhat($$insert into public.service_invites (service_id, email, role, invited_by, token) values ('20000000-0000-0000-0000-000000000002', 'novy@example.com', 'member', '00000000-0000-0000-0000-00000000000a', 'tok-1-xxxxxxxxxxxxxxxxxxxx')$$, 'jednoho člena', '2 Starter nepozve dalšího');
set local role authenticated;

-- Pozastavený technik nečte ani nezapisuje.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);
select testy.rovno(0::bigint, (select count(*) from public.customers where service_id = '20000000-0000-0000-0000-000000000002'), '2 pozastavený technik data nevidí');
select testy.ma_selhat($$insert into public.customers (service_id, name) values ('20000000-0000-0000-0000-000000000002', 'X')$$, 'jen pro čtení', '2 pozastavený technik nezapíše');
select testy.rovno(true, (public.servis_limity('20000000-0000-0000-0000-000000000002') ->> 'jsemPozastaveny')::boolean, '2 technik ví, že je pozastavený');
reset role;
select testy.rovno(true, public.clen_je_pozastaveny('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000b'), '2 edge funkce poznají pozastaveného technika');
select testy.rovno(false, public.clen_je_pozastaveny('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a'), '2 vlastník pozastavený není');

-- Výměna aktivního člena v rámci limitu nejde bez vlastníka; se zvýšeným limitem ano.
update public.service_entitlements set quota = 2 where service_id = '20000000-0000-0000-0000-000000000002' and module = 'members';
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
set local role authenticated;
select testy.projde($$select public.servis_vyber_aktivni('20000000-0000-0000-0000-000000000002', array['00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000b']::uuid[], null)$$, '2 po navýšení limitu vlastník zapne technika');
reset role;
select testy.rovno(false, (select pozastaveno from public.service_memberships where service_id = '20000000-0000-0000-0000-000000000002' and user_id = '00000000-0000-0000-0000-00000000000b'), '2 technik je zase aktivní');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 3. Konec přístupu a vypnutý servis pro edge funkce
-- ════════════════════════════════════════════════════════════════════════
begin;
insert into public.services (id, name) values ('30000000-0000-0000-0000-000000000003', 'Konec');
insert into public.service_entitlements (service_id, module, valid_until, zdroj) values
  ('30000000-0000-0000-0000-000000000003', 'access', now() - interval '1 day', 'zkusebni');
select testy.rovno('Servis nemá platné předplatné.', public.servis_zamceni_duvod('30000000-0000-0000-0000-000000000003'), '3 vypršelý přístup zamyká edge funkce');
update public.service_entitlements set valid_until = null, zdroj = 'rucne' where service_id = '30000000-0000-0000-0000-000000000003';
update public.services set active = false where id = '30000000-0000-0000-0000-000000000003';
select testy.rovno('Servis je vypnutý.', public.servis_zamceni_duvod('30000000-0000-0000-0000-000000000003'), '3 vypnutý servis zamyká edge funkce');
set local role authenticated;
select testy.ma_selhat($$select public.servis_zamceni_duvod('30000000-0000-0000-0000-000000000003')$$, 'permission denied', '3 přihlášený uživatel funkci nevolá');
select testy.ma_selhat($$select public.jobi_naroky_prepocitej('30000000-0000-0000-0000-000000000003')$$, 'permission denied', '3 přepočet nároků jen majitel aplikace');
reset role;
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 4. Souhrnné statistiky jen s nárokem consolidated
-- ════════════════════════════════════════════════════════════════════════
begin;
insert into public.services (id, name) values
  ('40000000-0000-0000-0000-000000000041', 'První'),
  ('40000000-0000-0000-0000-000000000042', 'Druhý');
insert into public.service_memberships (service_id, user_id, role) values
  ('40000000-0000-0000-0000-000000000041', '00000000-0000-0000-0000-00000000000a', 'owner'),
  ('40000000-0000-0000-0000-000000000042', '00000000-0000-0000-0000-00000000000a', 'owner');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select testy.projde($$select public.overit_pristup_ke_statistikam(array['40000000-0000-0000-0000-000000000041']::uuid[])$$, '4 statistiky jednoho servisu bez nároku');
select testy.ma_selhat($$select public.overit_pristup_ke_statistikam(array['40000000-0000-0000-0000-000000000041','40000000-0000-0000-0000-000000000042']::uuid[])$$, 'Enterprise', '4 souhrn bez consolidated nejde');
reset role;
insert into public.service_entitlements (service_id, module, zdroj) values ('40000000-0000-0000-0000-000000000041', 'consolidated', 'rucne');
set local role authenticated;
select testy.projde($$select public.overit_pristup_ke_statistikam(array['40000000-0000-0000-0000-000000000041','40000000-0000-0000-0000-000000000042']::uuid[])$$, '4 souhrn s consolidated u jednoho ze servisů');
reset role;
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 5. Přesuny mezi pobočkami jen s modulem Pobočky
-- ════════════════════════════════════════════════════════════════════════
begin;
insert into public.services (id, name) values ('50000000-0000-0000-0000-000000000005', 'Zásilky');
insert into public.service_entitlements (service_id, module, quota, zdroj) values
  ('50000000-0000-0000-0000-000000000005', 'access', null, 'rucne'),
  ('50000000-0000-0000-0000-000000000005', 'branches', 2, 'rucne');
insert into public.branches (id, service_id, name) values ('50000000-0000-0000-0000-0000000000b5', '50000000-0000-0000-0000-000000000005', 'Druhá');
select testy.projde($$insert into public.ticket_shipments (service_id, from_branch_id, to_branch_id) select '50000000-0000-0000-0000-000000000005', b.id, '50000000-0000-0000-0000-0000000000b5' from public.branches b where b.service_id = '50000000-0000-0000-0000-000000000005' and b.is_default$$, '5 zásilka s modulem jde');
update public.service_entitlements set active = false where service_id = '50000000-0000-0000-0000-000000000005' and module = 'branches';
select testy.ma_selhat($$insert into public.ticket_shipments (service_id, from_branch_id, to_branch_id) select '50000000-0000-0000-0000-000000000005', b.id, '50000000-0000-0000-0000-0000000000b5' from public.branches b where b.service_id = '50000000-0000-0000-0000-000000000005' and b.is_default$$, 'modul Pobočky', '5 zásilka bez modulu nejde');
select testy.projde($$update public.ticket_shipments set note = 'dokončení' where service_id = '50000000-0000-0000-0000-000000000005'$$, '5 rozdělanou zásilku jde dál upravovat');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 6. Faktury: vystavení, zaplacení, storno, přechod na nižší tarif
-- ════════════════════════════════════════════════════════════════════════
begin;
insert into public.platby_prijem (id, ucet) values (true, '123456789/0100') on conflict (id) do update set ucet = excluded.ucet;
insert into public.services (id, name, zkusebni_do) values ('60000000-0000-0000-0000-000000000006', 'Fakturovaný', null);
insert into public.service_entitlements (service_id, module, valid_until, zdroj) values
  ('60000000-0000-0000-0000-000000000006', 'sms', null, 'rucne');  -- individuální výjimka: SMS bez stropu
insert into public.platby_nastaveni (service_id, tarif, cena_mesicne, aktivni) values
  ('60000000-0000-0000-0000-000000000006', 'business', 1490, true);

-- Faktury vystavuje i mění majitel aplikace (root).
select set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claim.sub', 'f3b27eb3-7059-48e0-839f-de1eb988fe70', true);
select public.jobi_faktura_vystav('60000000-0000-0000-0000-000000000006', to_char(now(), 'YYYY-MM'));
select testy.rovno(
  -- Nejvýš do konce pokrytého období (na konci měsíce je dřív než splatnost + 7 dní).
  (select least(pokryti_do, (splatnost + 1 + 7)::timestamp at time zone 'Europe/Prague') from public.jobi_faktury where service_id = '60000000-0000-0000-0000-000000000006'),
  (select valid_until from public.service_entitlements where service_id = '60000000-0000-0000-0000-000000000006' and module = 'access'),
  '6 nezaplacená faktura: přístup do splatnosti + 7 dní');
select testy.rovno(2, (select quota from public.service_entitlements where service_id = '60000000-0000-0000-0000-000000000006' and module = 'branches') + 1, '6 Business: 1 pobočka');
select testy.rovno(null::integer, (select quota from public.service_entitlements where service_id = '60000000-0000-0000-0000-000000000006' and module = 'sms'), '6 ruční SMS bez stropu zůstala');
select testy.rovno('rucne', (select zdroj from public.service_entitlements where service_id = '60000000-0000-0000-0000-000000000006' and module = 'sms'), '6 ruční SMS má dál zdroj rucne');
select testy.rovno(0::bigint, (select count(*) from public.service_entitlements where service_id = '60000000-0000-0000-0000-000000000006' and module = 'members'), '6 Business bez limitu členů = bez řádku');

select public.jobi_faktura_nastav_stav((select id from public.jobi_faktury where service_id = '60000000-0000-0000-0000-000000000006'), 'zaplacena');
select testy.rovno(
  (select plati_do from public.jobi_faktury where service_id = '60000000-0000-0000-0000-000000000006'),
  (select valid_until from public.service_entitlements where service_id = '60000000-0000-0000-0000-000000000006' and module = 'access'),
  '6 zaplaceno: přístup do konce měsíce + splatnost');

select public.jobi_faktura_nastav_stav((select id from public.jobi_faktury where service_id = '60000000-0000-0000-0000-000000000006'), 'nezaplacena');
select public.jobi_faktura_nastav_stav((select id from public.jobi_faktury where service_id = '60000000-0000-0000-0000-000000000006'), 'stornovana');
select testy.rovno(true, (select valid_until <= now() from public.service_entitlements where service_id = '60000000-0000-0000-0000-000000000006' and module = 'access'), '6 storno jediné faktury: přístup končí');
select testy.rovno(null::timestamptz, (select valid_until from public.service_entitlements where service_id = '60000000-0000-0000-0000-000000000006' and module = 'sms'), '6 storno nesáhlo na ruční výjimku');
rollback;

begin;
-- Přechod Business → Starter: nová faktura určuje tarif od začátku svého období.
insert into public.platby_prijem (id, ucet) values (true, '123456789/0100') on conflict (id) do update set ucet = excluded.ucet;
insert into public.services (id, name) values ('61000000-0000-0000-0000-000000000061', 'Snížení');
insert into public.platby_nastaveni (service_id, tarif, cena_mesicne, aktivni) values
  ('61000000-0000-0000-0000-000000000061', 'business', 1490, true);
-- Faktury vystavuje i mění majitel aplikace (root).
select set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claim.sub', 'f3b27eb3-7059-48e0-839f-de1eb988fe70', true);
select public.jobi_faktura_vystav('61000000-0000-0000-0000-000000000061', to_char(now() - interval '1 month', 'YYYY-MM'));
select public.jobi_faktura_nastav_stav((select id from public.jobi_faktury where service_id = '61000000-0000-0000-0000-000000000061'), 'zaplacena');
update public.platby_nastaveni set tarif = 'starter', cena_mesicne = 590 where service_id = '61000000-0000-0000-0000-000000000061';
-- Faktura vystavená dopředu (příští měsíc) zatím nic nemění.
select public.jobi_faktura_vystav('61000000-0000-0000-0000-000000000061', to_char(now() + interval '1 month', 'YYYY-MM'));
select testy.rovno(0::bigint, (select count(*) from public.service_entitlements where service_id = '61000000-0000-0000-0000-000000000061' and module = 'members'), '6b faktura dopředu se neuplatní před začátkem období');
select public.jobi_faktura_nastav_stav((select id from public.jobi_faktury where service_id = '61000000-0000-0000-0000-000000000061' and obdobi = to_char(now() + interval '1 month', 'YYYY-MM')), 'stornovana');
-- Starter za aktuální měsíc: platí hned.
select public.jobi_faktura_vystav('61000000-0000-0000-0000-000000000061', to_char(now(), 'YYYY-MM'));
select testy.rovno(1, (select quota from public.service_entitlements where service_id = '61000000-0000-0000-0000-000000000061' and module = 'members'), '6b Starter: limit 1 člen');
select testy.rovno(
  (to_date(to_char(now(), 'YYYY-MM') || '-01', 'YYYY-MM-DD'))::timestamp at time zone 'Europe/Prague',
  (select valid_until from public.service_entitlements where service_id = '61000000-0000-0000-0000-000000000061' and module = 'accounting'),
  '6b účetní export končí začátkem období Starteru');
-- Storno Starter faktury vrací Business (zaplacená faktura dál platí).
select public.jobi_faktura_nastav_stav((select id from public.jobi_faktury where service_id = '61000000-0000-0000-0000-000000000061' and tarif = 'starter' and stav <> 'stornovana'), 'stornovana');
select testy.rovno(0::bigint, (select count(*) from public.service_entitlements where service_id = '61000000-0000-0000-0000-000000000061' and module = 'members'), '6b po stornu Starteru zase bez limitu členů');
select testy.rovno(
  (select plati_do from public.jobi_faktury where service_id = '61000000-0000-0000-0000-000000000061' and tarif = 'business'),
  (select valid_until from public.service_entitlements where service_id = '61000000-0000-0000-0000-000000000061' and module = 'accounting'),
  '6b po stornu Starteru má účetní export zase do konce zaplacené faktury');
rollback;

begin;
-- Objednávka ve zkušebním období: storno faktury vrací zkušební období.
insert into public.platby_prijem (id, ucet) values (true, '123456789/0100') on conflict (id) do update set ucet = excluded.ucet;
insert into public.services (id, name, zkusebni_do) values ('62000000-0000-0000-0000-000000000062', 'Ve zkušebním', now() + interval '20 days');
insert into public.service_entitlements (service_id, module, valid_until, zdroj)
select '62000000-0000-0000-0000-000000000062', m, now() + interval '20 days', 'zkusebni' from unnest(public.jobi_zkusebni_moduly()) m;
insert into public.platby_nastaveni (service_id, tarif, cena_mesicne, aktivni) values
  ('62000000-0000-0000-0000-000000000062', 'starter', 590, true);
-- Faktury vystavuje i mění majitel aplikace (root).
select set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claim.sub', 'f3b27eb3-7059-48e0-839f-de1eb988fe70', true);
select public.jobi_faktura_vystav('62000000-0000-0000-0000-000000000062', to_char(now(), 'YYYY-MM'));
select testy.rovno(true, (select valid_until >= now() + interval '19 days' from public.service_entitlements where service_id = '62000000-0000-0000-0000-000000000062' and module = 'accounting'), '6c objednaný Starter nezkrátí zkušební účetní export');
select public.jobi_faktura_nastav_stav((select id from public.jobi_faktury where service_id = '62000000-0000-0000-0000-000000000062'), 'stornovana');
select testy.rovno('zkusebni', (select zdroj from public.service_entitlements where service_id = '62000000-0000-0000-0000-000000000062' and module = 'access'), '6c po stornu zase zkušební období');
select testy.rovno(0::bigint, (select count(*) from public.service_entitlements where service_id = '62000000-0000-0000-0000-000000000062' and module = 'members' and valid_until > now()), '6c po stornu bez limitu členů');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 7. Rezervace SMS kvóty: strop, idempotence, uvolnění, nejisté odeslání
-- ════════════════════════════════════════════════════════════════════════
begin;
insert into public.services (id, name) values ('70000000-0000-0000-0000-000000000007', 'SMS');
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
  ('70000000-0000-0000-0000-000000000007', 'access', null, null, 'rucne'),
  ('70000000-0000-0000-0000-000000000007', 'sms', now() + interval '30 days', 3, 'faktura');
create temp table r (klic text primary key, v jsonb) on commit drop;
insert into r values ('k1', public.sms_rezervuj('70000000-0000-0000-0000-000000000007', 2, 'k1'));
select testy.rovno('rezervovano', (select v->>'vysledek' from r where klic = 'k1'), '7 první SMS (2 segmenty) rezervována');
select testy.rovno('probiha', public.sms_rezervuj('70000000-0000-0000-0000-000000000007', 2, 'k1') ->> 'vysledek', '7 stejný klíč během odesílání = probíhá, druhá SMS neodejde');
select testy.rovno('vycerpano', public.sms_rezervuj('70000000-0000-0000-0000-000000000007', 2, 'k2') ->> 'vysledek', '7 další 2 segmenty přes strop 3 neprojdou');
-- Twilio první zprávu odmítl → rezervace se vrátí.
select testy.rovno('uvolneno', public.sms_rezervace_dokonci((select (v->>'id')::uuid from r where klic = 'k1'), 'uvolneno', null, '21211'), '7 odmítnutá zpráva uvolní rezervaci');
insert into r values ('k2', public.sms_rezervuj('70000000-0000-0000-0000-000000000007', 2, 'k2'));
select testy.rovno('rezervovano', (select v->>'vysledek' from r where klic = 'k2'), '7 po uvolnění se místo vrátilo');
select public.sms_rezervace_dokonci((select (v->>'id')::uuid from r where klic = 'k2'), 'odeslano', 'SM123');
select testy.rovno('uz_odeslano', public.sms_rezervuj('70000000-0000-0000-0000-000000000007', 2, 'k2') ->> 'vysledek', '7 opakovaný požadavek po odeslání nic znovu neposílá');
select testy.rovno('odeslano', public.sms_rezervace_dokonci((select (v->>'id')::uuid from r where klic = 'k2'), 'uvolneno'), '7 odeslanou rezervaci nejde uvolnit');
-- Timeout u Twilia: zpráva možná odešla, zůstává započítaná a znovu se neposílá.
insert into r values ('k3', public.sms_rezervuj('70000000-0000-0000-0000-000000000007', 1, 'k3'));
select public.sms_rezervace_dokonci((select (v->>'id')::uuid from r where klic = 'k3'), 'nejiste', null, 'timeout');
select testy.rovno('nejiste', public.sms_rezervuj('70000000-0000-0000-0000-000000000007', 1, 'k3') ->> 'vysledek', '7 opakování nejisté zprávy se neodešle');
select testy.rovno('nejiste', public.sms_rezervace_dokonci((select (v->>'id')::uuid from r where klic = 'k3'), 'uvolneno'), '7 nejistou rezervaci nejde uvolnit');
select testy.rovno('vycerpano', public.sms_rezervuj('70000000-0000-0000-0000-000000000007', 1, 'k4') ->> 'vysledek', '7 nejistá zpráva se počítá do stropu');
-- Pozdější potvrzení nejisté zprávy (např. ze stavu u Twilia).
select testy.rovno('odeslano', public.sms_rezervace_dokonci((select (v->>'id')::uuid from r where klic = 'k3'), 'odeslano', 'SM456'), '7 nejistou jde potvrdit jako odeslanou');
-- Starší zprávy bez rezervace (p_zaklad) se počítají.
update public.service_entitlements set quota = 10 where service_id = '70000000-0000-0000-0000-000000000007' and module = 'sms';
select testy.rovno('vycerpano', public.sms_rezervuj('70000000-0000-0000-0000-000000000007', 1, 'k5', 7) ->> 'vysledek', '7 zprávy odeslané před nasazením se započítají');
-- Rozpracovaná rezervace, kterou nikdo nedokončil (pád funkce): po 10 min nejistá, ne uvolněná.
insert into r values ('k6', public.sms_rezervuj('70000000-0000-0000-0000-000000000007', 1, 'k6'));
update public.sms_rezervace set plati_do = now() - interval '1 second' where id = (select (v->>'id')::uuid from r where klic = 'k6');
select public.sms_rezervuj('70000000-0000-0000-0000-000000000007', 1, 'k7');
select testy.rovno('nejiste', (select stav from public.sms_rezervace where klic = 'k6'), '7 prošlá rozpracovaná rezervace je nejistá a dál se počítá');
-- Bez nároku sms nic.
delete from public.service_entitlements where service_id = '70000000-0000-0000-0000-000000000007' and module = 'sms';
select testy.rovno('bez_naroku', public.sms_rezervuj('70000000-0000-0000-0000-000000000007', 1, 'k8') ->> 'vysledek', '7 bez modulu SMS nic nerezervuje');
select testy.ma_selhat($$select public.sms_rezervuj('70000000-0000-0000-0000-000000000007', 0, 'k9')$$, 'aspoň 1', '7 nulový počet segmentů nejde');
set local role authenticated;
select testy.ma_selhat($$select public.sms_rezervuj('70000000-0000-0000-0000-000000000007', 1, 'k10')$$, 'permission denied', '7 klient rezervaci nevolá');
select testy.ma_selhat($$select count(*) from public.sms_rezervace$$, 'permission denied', '7 klient rezervace nečte');
reset role;
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 8. Zápisová brána: i SECURITY DEFINER RPC respektují konec předplatného
-- ════════════════════════════════════════════════════════════════════════
begin;
-- Jako v Supabase: přístup k úložišti řídí jen RLS.
grant select, insert, update, delete on storage.objects to authenticated;
insert into public.services (id, name) values ('80000000-0000-0000-0000-000000000008', 'Brána');
insert into public.service_memberships (service_id, user_id, role) values
  ('80000000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-00000000000a', 'owner'),
  ('80000000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-00000000000b', 'member');
insert into public.service_entitlements (service_id, module, valid_until, zdroj) values
  ('80000000-0000-0000-0000-000000000008', 'access', now() + interval '1 day', 'faktura');
insert into public.service_statuses (service_id, key, label, order_index) values
  ('80000000-0000-0000-0000-000000000008', 'received', 'Přijato', 0),
  ('80000000-0000-0000-0000-000000000008', 'done', 'Hotovo', 1) on conflict do nothing;
insert into public.tickets (id, service_id) values ('80000000-0000-0000-0000-0000000000f1', '80000000-0000-0000-0000-000000000008');
insert into public.customers (service_id, name) values ('80000000-0000-0000-0000-000000000008', 'Existující zákazník');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select testy.projde($$select public.change_ticket_status('80000000-0000-0000-0000-0000000000f1', 'done')$$, '8 s platným přístupem RPC zapisuje');
reset role;
update public.service_entitlements set valid_until = now() - interval '1 second' where service_id = '80000000-0000-0000-0000-000000000008';
set local role authenticated;
select testy.ma_selhat($$select public.change_ticket_status('80000000-0000-0000-0000-0000000000f1', 'received')$$, 'jen pro čtení', '8 po konci předplatného definer RPC nezapíše');
select testy.ma_selhat($$select public.soft_delete_ticket('80000000-0000-0000-0000-0000000000f1')$$, 'jen pro čtení', '8 po konci předplatného nejde mazat zakázky');
select testy.rovno(1::bigint, (select count(*) from public.customers where service_id = '80000000-0000-0000-0000-000000000008'), '8 po konci předplatného data dál čte');
-- Úložiště: nahrát fotku nejde, číst ano.
select testy.ma_selhat($$insert into storage.objects (bucket_id, name, owner) values ('diagnostic-photos', '80000000-0000-0000-0000-000000000008/x.jpg', auth.uid())$$, 'row-level security', '8 po konci předplatného nejde nahrát fotku');
reset role;
-- Root (majitel aplikace) může dál opravovat data.
select set_config('request.jwt.claim.sub', 'f3b27eb3-7059-48e0-839f-de1eb988fe70', true);
set local role authenticated;
select testy.projde($$update public.customers set name = 'Opraveno rootem' where service_id = '80000000-0000-0000-0000-000000000008'$$, '8 root může zapisovat');
reset role;
-- Edge funkce (service_role) brána neomezuje – mají vlastní kontrolu zamceniServisu.
select set_config('request.jwt.claim.role', 'service_role', true);
select testy.projde($$update public.customers set name = 'Ze serveru' where service_id = '80000000-0000-0000-0000-000000000008'$$, '8 service_role brána neblokuje');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 9. Nad limitem: aktivní člen čte, nezapisuje; pozastavený nečte nic
-- ════════════════════════════════════════════════════════════════════════
begin;
-- Jako v Supabase: přístup k úložišti řídí jen RLS.
grant select, insert, update, delete on storage.objects to authenticated;
insert into public.services (id, name) values ('90000000-0000-0000-0000-000000000009', 'Nad limitem');
insert into public.service_memberships (service_id, user_id, role) values
  ('90000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-00000000000a', 'owner'),
  ('90000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-00000000000b', 'member');
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
  ('90000000-0000-0000-0000-000000000009', 'access', now() + interval '30 days', null, 'faktura'),
  ('90000000-0000-0000-0000-000000000009', 'members', now() + interval '30 days', 1, 'faktura');
insert into public.customers (service_id, name) values ('90000000-0000-0000-0000-000000000009', 'Zákazník');
insert into storage.objects (bucket_id, name) values ('diagnostic-photos', '90000000-0000-0000-0000-000000000009/foto.jpg'), ('diagnostic-photos', 'signatures/podpis.png'), ('diagnostic-photos', 'bez-slozky.png');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select testy.rovno(1::bigint, (select count(*) from public.customers where service_id = '90000000-0000-0000-0000-000000000009'), '9 člen nad limitem data čte');
select testy.rovno(1::bigint, (select count(*) from storage.objects where name like '90000000-0000-0000-0000-000000000009/%'), '9 člen nad limitem vidí fotky');
select testy.projde($$select count(*) from storage.objects$$, '9 cesty, které nejsou uuid (podpisy), politiky nerozbijí');
select testy.ma_selhat($$insert into public.customers (service_id, name) values ('90000000-0000-0000-0000-000000000009', 'X')$$, 'jen pro čtení', '9 člen nad limitem nezapisuje');
delete from storage.objects where name like '90000000-0000-0000-0000-000000000009/%';
reset role;
select testy.rovno(1::bigint, (select count(*) from storage.objects where name like '90000000-0000-0000-0000-000000000009/%'), '9 člen nad limitem fotky nesmaže');
-- Veřejný ceník a sklad: platí bez kontroly limitu členů .
select testy.rovno('Servis překračuje limit tarifu. Vlastník musí vybrat aktivní členy a pobočky.', public.servis_zamceni_duvod('90000000-0000-0000-0000-000000000009'), '9 placené funkce nad limitem zamčené');
select testy.rovno(null::text, public.servis_zamceni_duvod('90000000-0000-0000-0000-000000000009', true), '9 veřejný ceník/sklad nad limitem funguje');
update public.service_entitlements set valid_until = now() - interval '1 second' where service_id = '90000000-0000-0000-0000-000000000009' and module = 'access';
select testy.rovno('Servis nemá platné předplatné.', public.servis_zamceni_duvod('90000000-0000-0000-0000-000000000009', true), '9 veřejný ceník bez předplatného nefunguje');
update public.service_entitlements set valid_until = now() + interval '30 days' where service_id = '90000000-0000-0000-0000-000000000009' and module = 'access';
select set_config('request.jwt.claim.role', 'service_role', true);
update public.service_memberships set pozastaveno = true where service_id = '90000000-0000-0000-0000-000000000009' and user_id = '00000000-0000-0000-0000-00000000000b';
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select testy.rovno(0::bigint, (select count(*) from public.customers where service_id = '90000000-0000-0000-0000-000000000009'), '9 pozastavený člen data nevidí');
select testy.rovno(0::bigint, (select count(*) from storage.objects where name like '90000000-0000-0000-0000-000000000009/%'), '9 pozastavený člen nevidí fotky');
select testy.rovno(0::bigint, (select count(*) from public.ticket_history where service_id = '90000000-0000-0000-0000-000000000009'), '9 pozastavený člen nevidí historii');
reset role;
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 10. Převod trvalého ručního přístupu na fakturaci
-- ════════════════════════════════════════════════════════════════════════
begin;
insert into public.platby_prijem (id, ucet) values (true, '123456789/0100') on conflict (id) do update set ucet = excluded.ucet;
insert into public.services (id, name, zkusebni_do) values ('a0000000-0000-0000-0000-00000000000a', 'Ruční → faktura', null);
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
  ('a0000000-0000-0000-0000-00000000000a', 'access', null, null, 'rucne'),
  ('a0000000-0000-0000-0000-00000000000a', 'sms', null, null, 'rucne');
insert into public.platby_nastaveni (service_id, tarif, cena_mesicne, aktivni) values
  ('a0000000-0000-0000-0000-00000000000a', 'business', 1490, true);
select set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claim.sub', 'f3b27eb3-7059-48e0-839f-de1eb988fe70', true);
select testy.ma_selhat($$select public.jobi_prevest_na_fakturaci('a0000000-0000-0000-0000-00000000000a')$$, 'Nejdřív vystavte fakturu', '10 bez faktury převod nejde');
select public.jobi_faktura_vystav('a0000000-0000-0000-0000-00000000000a', to_char(now(), 'YYYY-MM'));
select testy.rovno(null::timestamptz, (select valid_until from public.service_entitlements where service_id = 'a0000000-0000-0000-0000-00000000000a' and module = 'access'), '10 faktura sama ruční přístup nezmění');
select testy.rovno('["access"]'::jsonb, public.jobi_prevest_na_fakturaci('a0000000-0000-0000-0000-00000000000a') -> 'prevedeno', '10 převod přístupu');
select testy.rovno(
  (select least(pokryti_do, (splatnost + 1 + 7)::timestamp at time zone 'Europe/Prague') from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-00000000000a'),
  (select valid_until from public.service_entitlements where service_id = 'a0000000-0000-0000-0000-00000000000a' and module = 'access'),
  '10 po převodu platí přístup do splatnosti + tolerance');
select testy.rovno('rucne', (select zdroj from public.service_entitlements where service_id = 'a0000000-0000-0000-0000-00000000000a' and module = 'sms'), '10 individuální SMS zůstaly ruční');
select testy.rovno(1, public.jobi_vratit_rucni_naroky('a0000000-0000-0000-0000-00000000000a'), '10 vrácení převodu');
select testy.rovno('rucne', (select zdroj from public.service_entitlements where service_id = 'a0000000-0000-0000-0000-00000000000a' and module = 'access'), '10 po vrácení zase ruční');
select testy.rovno(null::timestamptz, (select valid_until from public.service_entitlements where service_id = 'a0000000-0000-0000-0000-00000000000a' and module = 'access'), '10 po vrácení zase bez konce');
-- Faktura po splatnosti a toleranci: převod by servis zamkl → odmítnut, nic se nezmění.
set local jobi.uprava_dokladu = 'test';
update public.jobi_faktury set splatnost = current_date - 30, vystaveno = current_date - 44 where service_id = 'a0000000-0000-0000-0000-00000000000a';
select testy.ma_selhat($$select public.jobi_prevest_na_fakturaci('a0000000-0000-0000-0000-00000000000a')$$, 'Převod se neprovedl', '10 převod na propadlou fakturu odmítnut');
select testy.rovno('rucne', (select zdroj from public.service_entitlements where service_id = 'a0000000-0000-0000-0000-00000000000a' and module = 'access'), '10 po odmítnutí zůstal ruční');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
set local role authenticated;
select testy.ma_selhat($$select public.jobi_prevest_na_fakturaci('a0000000-0000-0000-0000-00000000000a')$$, 'Jen majitel', '10 převod smí jen majitel aplikace');
reset role;
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 11. Vypršení bez další události, faktura dopředu, tolerance, překryv
-- ════════════════════════════════════════════════════════════════════════
begin;
insert into public.platby_prijem (id, ucet) values (true, '123456789/0100') on conflict (id) do update set ucet = excluded.ucet;
insert into public.services (id, name, zkusebni_do) values ('b0000000-0000-0000-0000-00000000000b', 'Splatnost', null);
insert into public.platby_nastaveni (service_id, tarif, cena_mesicne, aktivni) values
  ('b0000000-0000-0000-0000-00000000000b', 'starter', 590, true);
select set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claim.sub', 'f3b27eb3-7059-48e0-839f-de1eb988fe70', true);
select public.jobi_faktura_vystav('b0000000-0000-0000-0000-00000000000b', to_char(now(), 'YYYY-MM'));
select testy.ma_selhat($$select public.jobi_faktura_vystav('b0000000-0000-0000-0000-00000000000b', to_char(now(), 'YYYY-MM'))$$, 'už je faktura', '11 druhá faktura za stejné období nejde');
-- Konec platnosti je uložený v nároku: has_entitlement porovnává s now(), žádná další událost není potřeba.
select testy.rovno(true, (select valid_until is not null and valid_until < now() + interval '80 days' from public.service_entitlements where service_id = 'b0000000-0000-0000-0000-00000000000b' and module = 'access'), '11 nezaplacená faktura má konečný konec přístupu');
update public.service_entitlements set valid_until = now() - interval '1 second' where service_id = 'b0000000-0000-0000-0000-00000000000b' and module = 'access';
select testy.rovno(false, public.has_entitlement('b0000000-0000-0000-0000-00000000000b', 'access'), '11 po uplynutí času přístup sám končí');
select testy.rovno('Servis nemá platné předplatné.', public.servis_zamceni_duvod('b0000000-0000-0000-0000-00000000000b'), '11 a edge funkce zamčené');
-- Tolerance: změna se projeví hned (trigger → přepočet).
select public.jobi_naroky_prepocitej('b0000000-0000-0000-0000-00000000000b');
update public.jobi_fakturace set tolerance_nezaplaceni_dni = 0 where id;
select testy.rovno(
  ((select splatnost from public.jobi_faktury where service_id = 'b0000000-0000-0000-0000-00000000000b') + 1)::timestamp at time zone 'Europe/Prague',
  (select valid_until from public.service_entitlements where service_id = 'b0000000-0000-0000-0000-00000000000b' and module = 'access'),
  '11 tolerance 0: přístup do konce dne splatnosti');
select testy.ma_selhat($$update public.jobi_fakturace set tolerance_nezaplaceni_dni = 61 where id$$, 'tolerance_check', '11 tolerance nad 60 dní nejde');
update public.jobi_fakturace set tolerance_nezaplaceni_dni = 7 where id;
-- Propadlá faktura (splatnost před 30 dny) → hodinový přepočet přístup ukončí.
set local jobi.uprava_dokladu = 'test';
update public.jobi_faktury set splatnost = current_date - 30, vystaveno = current_date - 44 where service_id = 'b0000000-0000-0000-0000-00000000000b';
select public.jobi_naroky_prepocitej_vse();
select testy.rovno(false, public.has_entitlement('b0000000-0000-0000-0000-00000000000b', 'access'), '11 po splatnosti + toleranci bez přístupu');
-- Zaplacení vrací přístup.
select public.jobi_faktura_nastav_stav((select id from public.jobi_faktury where service_id = 'b0000000-0000-0000-0000-00000000000b'), 'zaplacena');
select testy.rovno(true, public.has_entitlement('b0000000-0000-0000-0000-00000000000b', 'access'), '11 zaplacená faktura vrací přístup');
-- Faktura dopředu: uplatní se až hodinový přepočet po začátku období (simulace posunem období).
update public.platby_nastaveni set tarif = 'business', cena_mesicne = 1490 where service_id = 'b0000000-0000-0000-0000-00000000000b';
select public.jobi_faktura_vystav('b0000000-0000-0000-0000-00000000000b', to_char(now() + interval '1 month', 'YYYY-MM'));
select testy.rovno(1, (select quota from public.service_entitlements where service_id = 'b0000000-0000-0000-0000-00000000000b' and module = 'members'), '11 Business dopředu: zatím platí Starter');
set local jobi.uprava_dokladu = 'test';
update public.jobi_faktury set obdobi = to_char(now() - interval '1 month', 'YYYY-MM'), pokryti_od = public.jobi_obdobi_od(to_char(now() - interval '1 month', 'YYYY-MM')) where service_id = 'b0000000-0000-0000-0000-00000000000b' and tarif = 'starter';
update public.jobi_faktury set obdobi = to_char(now(), 'YYYY-MM'), pokryti_od = public.jobi_obdobi_od(to_char(now(), 'YYYY-MM')) where service_id = 'b0000000-0000-0000-0000-00000000000b' and tarif = 'business';
select public.jobi_naroky_prepocitej_vse();
select testy.rovno(0::bigint, (select count(*) from public.service_entitlements where service_id = 'b0000000-0000-0000-0000-00000000000b' and module = 'members'), '11 po začátku období platí Business (bez limitu členů)');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 12. Měření úložiště a přehled spotřeby (jen root, jen čtení)
-- ════════════════════════════════════════════════════════════════════════
begin;
insert into public.services (id, name) values ('e0000000-0000-0000-0000-00000000000e', 'Úložiště');
insert into storage.objects (bucket_id, name, metadata) values
  ('diagnostic-photos', 'e0000000-0000-0000-0000-00000000000e/a.jpg', '{"size": 1000}'),
  ('diagnostic-photos', 'e0000000-0000-0000-0000-00000000000e/b.jpg', '{"size": 500}'),
  ('service-document-assets', 'e0000000-0000-0000-0000-00000000000e/logo.png', '{"size": 200}'),
  ('diagnostic-photos', 'signatures/x.png', '{"size": 50}');
select testy.rovno(true, public.uloziste_spotreba_zaznamenej() >= 3, '12 měření úložiště proběhlo');
select testy.rovno(1700::numeric, (select sum(bajtu) from public.uloziste_spotreba where service_id = 'e0000000-0000-0000-0000-00000000000e'), '12 velikost podle servisu');
select testy.rovno(true, (select sum(bajtu) >= 50 from public.uloziste_spotreba where service_id is null), '12 podpisy mimo servis');
select testy.projde($$select public.uloziste_spotreba_zaznamenej()$$, '12 opakované měření ve stejný den nepadá');
select set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claim.sub', 'f3b27eb3-7059-48e0-839f-de1eb988fe70', true);
set local role authenticated;
select testy.rovno(1700::numeric, (select (x->>'bajtu')::numeric from jsonb_array_elements(public.jobi_spotreba_prehled()->'servisy') x where x->>'serviceId' = 'e0000000-0000-0000-0000-00000000000e'), '12 root vidí přehled');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
select testy.ma_selhat($$select public.jobi_spotreba_prehled()$$, 'Jen majitel', '12 přehled jen pro majitele aplikace');
select testy.ma_selhat($$select public.uloziste_spotreba_zaznamenej()$$, 'permission denied', '12 měření nespustí klient');
reset role;
rollback;

\echo 'Všechny testy vynucování tarifů prošly.'
