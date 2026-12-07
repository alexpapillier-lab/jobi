-- Testy vynucování tarifů (migrace 20261208100000_vynucovani_tarifu.sql).
--
-- Běží proti lokální databázi se všemi migracemi, NE proti produkci:
--   scripts/testy-db.sh            (založí dočasný Postgres, migrace, testy)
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
select testy.ma_selhat($$insert into public.customers (service_id, name) values ('20000000-0000-0000-0000-000000000002', 'X')$$, 'row-level security', '2 technik nad limitem nezapíše');
select testy.ma_selhat($$select public.servis_vyber_aktivni('20000000-0000-0000-0000-000000000002', array['00000000-0000-0000-0000-00000000000b']::uuid[], null)$$, 'vlastník nebo správce', '2 technik nevybírá');
select testy.rovno(false, (public.servis_limity('20000000-0000-0000-0000-000000000002') ->> 'smimVybirat')::boolean, '2 technik vidí, že vybírat nesmí');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
select testy.ma_selhat($$insert into public.customers (service_id, name) values ('20000000-0000-0000-0000-000000000002', 'X')$$, 'row-level security', '2 ani vlastník nezapíše před výběrem');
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
-- Pozvánka: místo je obsazené.
select testy.ma_selhat($$insert into public.service_invites (service_id, email, role, invited_by, token) values ('20000000-0000-0000-0000-000000000002', 'novy@example.com', 'member', '00000000-0000-0000-0000-00000000000a', 'tok-1')$$, 'jednoho člena', '2 Starter nepozve dalšího');

-- Pozastavený technik nečte ani nezapisuje.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);
select testy.rovno(0::bigint, (select count(*) from public.customers where service_id = '20000000-0000-0000-0000-000000000002'), '2 pozastavený technik data nevidí');
select testy.ma_selhat($$insert into public.customers (service_id, name) values ('20000000-0000-0000-0000-000000000002', 'X')$$, 'row-level security', '2 pozastavený technik nezapíše');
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
  ((select splatnost from public.jobi_faktury where service_id = '60000000-0000-0000-0000-000000000006') + 1 + 7)::timestamp at time zone 'Europe/Prague',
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
select public.jobi_faktura_vystav('61000000-0000-0000-0000-000000000061', to_char(now(), 'YYYY-MM'));
select public.jobi_faktura_nastav_stav((select id from public.jobi_faktury where service_id = '61000000-0000-0000-0000-000000000061'), 'zaplacena');
update public.platby_nastaveni set tarif = 'starter', cena_mesicne = 590 where service_id = '61000000-0000-0000-0000-000000000061';
select public.jobi_faktura_vystav('61000000-0000-0000-0000-000000000061', to_char(now() + interval '1 month', 'YYYY-MM'));
select testy.rovno(1, (select quota from public.service_entitlements where service_id = '61000000-0000-0000-0000-000000000061' and module = 'members'), '6b Starter: limit 1 člen');
select testy.rovno(
  (to_date(to_char(now() + interval '1 month', 'YYYY-MM') || '-01', 'YYYY-MM-DD'))::timestamp at time zone 'Europe/Prague',
  (select valid_until from public.service_entitlements where service_id = '61000000-0000-0000-0000-000000000061' and module = 'accounting'),
  '6b účetní export končí začátkem období Starteru');
-- Storno Starter faktury vrací Business (zaplacená faktura dál platí).
select public.jobi_faktura_nastav_stav((select id from public.jobi_faktury where service_id = '61000000-0000-0000-0000-000000000061' and tarif = 'starter'), 'stornovana');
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

\echo 'Všechny testy vynucování tarifů prošly.'
