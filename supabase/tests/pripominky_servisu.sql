-- Testy připomínek pravidelného servisu (migrace 20261217100000_pripominky_servisu.sql).
--
-- Běží proti LOKÁLNÍ databázi se stuby Supabase a všemi migracemi, NIKDY
-- proti produkci (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1).
-- Každý scénář je vlastní transakce s ROLLBACK.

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
  ('00000000-0000-0000-0000-0000000000e5', 'pripominka-vlastnik@example.com'),
  ('00000000-0000-0000-0000-0000000000e6', 'pripominka-cizi@example.com')
on conflict do nothing;

set client_min_messages = notice;

create or replace function testy.pripominka_servis(p_zapnuto boolean) returns void language plpgsql as $$
begin
  insert into public.services (id, name) values ('e5000000-0000-0000-0000-000000000001', 'Servis E5');
  insert into public.service_memberships (service_id, user_id, role) values
    ('e5000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e5', 'owner');
  insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
    ('e5000000-0000-0000-0000-000000000001', 'access', null, null, 'rucne');
  insert into public.service_statuses (service_id, key, label, is_final, order_index) values
    ('e5000000-0000-0000-0000-000000000001', 'received', 'Přijato', false, 0)
  on conflict do nothing;
  insert into public.service_settings (service_id, config) values
    ('e5000000-0000-0000-0000-000000000001', jsonb_build_object('pripominkyServisu', jsonb_build_object('zapnuto', p_zapnuto)))
  on conflict (service_id) do update set config = excluded.config;
  insert into public.tickets (id, service_id, code, title, status, device_label, device_serial, customer_name) values
    ('e5000000-0000-0000-0000-0000000000a1', 'e5000000-0000-0000-0000-000000000001', 'E5A', 'Kolo', 'received', 'Kolo', 'WTU 123', 'Jan'),
    ('e5000000-0000-0000-0000-0000000000a2', 'e5000000-0000-0000-0000-000000000001', 'E5B', 'Kolo', 'received', 'Kolo', 'wtu123', 'Jan'),
    ('e5000000-0000-0000-0000-0000000000a3', 'e5000000-0000-0000-0000-000000000001', 'E5C', 'Pila', 'received', 'Pila', null, 'Eva'),
    ('e5000000-0000-0000-0000-0000000000a5', 'e5000000-0000-0000-0000-000000000001', 'E5E', 'Pila', 'received', 'Pila', null, 'Eva');
  -- Druhý servis (cizí uživatel e6 je v něm vlastník).
  insert into public.services (id, name) values ('e7000000-0000-0000-0000-000000000001', 'Cizí servis');
  insert into public.service_memberships (service_id, user_id, role) values
    ('e7000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e6', 'owner');
  insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
    ('e7000000-0000-0000-0000-000000000001', 'access', null, null, 'rucne');
  insert into public.tickets (id, service_id, code, title, status, device_label, customer_name, ukazka) values
    ('e5000000-0000-0000-0000-0000000000a4', 'e5000000-0000-0000-0000-000000000001', 'E5D', 'Ukázka', 'received', 'Ukázka', 'Ukázka – X', true);
end $$;

create or replace function testy.pripominka_jako(p_uzivatel uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_uzivatel::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
end $$;
grant execute on all functions in schema testy to authenticated, anon;

-- ════════════════════════════════════════════════════════════════════════
-- 1. Výchozí vypnuto, oprávnění, ukázka
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.pripominka_servis(false);
set local role authenticated;
select testy.pripominka_jako('00000000-0000-0000-0000-0000000000e5');
select testy.ma_selhat($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a1', current_date + 365, 'sms', 'Servis')$$,
  'vypnuté', '1 vypnuté připomínky nic nenaplánují');
rollback;

begin;
select testy.pripominka_servis(true);
set local role authenticated;
select testy.pripominka_jako('00000000-0000-0000-0000-0000000000e6');
select testy.ma_selhat($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a1', current_date + 365, 'sms', 'Servis')$$,
  'oprávnění', '1 cizí uživatel nenaplánuje');
select testy.rovno((select count(*) from public.pripominky_servisu), 0::bigint, '1 cizí uživatel nic nevidí');
select testy.ma_selhat($$insert into public.pripominky_servisu (service_id, ticket_id, klic, datum, kanal, text)
  values ('e5000000-0000-0000-0000-000000000001', 'e5000000-0000-0000-0000-0000000000a1', 'x', current_date + 1, 'sms', 'x')$$,
  'permission denied', '1 přímý zápis do tabulky neprojde');
select testy.pripominka_jako('00000000-0000-0000-0000-0000000000e5');
select testy.ma_selhat($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a4', current_date + 365, 'sms', 'Servis')$$,
  'Ukázkové', '1 ukázka připomínku nedostane');
select testy.ma_selhat($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a1', current_date - 1, 'sms', 'Servis')$$,
  'v budoucnu', '1 datum musí být v budoucnu');
select testy.ma_selhat($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a1', current_date + 30, 'posta', 'Servis')$$,
  'Kanál', '1 neznámý kanál neprojde');
select testy.ma_selhat($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a1', current_date + 30, 'sms', '   ')$$,
  '640', '1 prázdný text neprojde');
rollback;

-- Člen omezený na pobočku: zakázku jiné pobočky nenaplánuje ani nezruší.
begin;
select testy.pripominka_servis(true);
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
  ('e5000000-0000-0000-0000-000000000001', 'branches', null, null, 'rucne');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e8', 'pripominka-pobocka@example.com') on conflict do nothing;
insert into public.branches (id, service_id, name) values
  ('e5000000-0000-0000-0000-0000000000b1', 'e5000000-0000-0000-0000-000000000001', 'Pobočka A'),
  ('e5000000-0000-0000-0000-0000000000b2', 'e5000000-0000-0000-0000-000000000001', 'Pobočka B');
insert into public.service_memberships (service_id, user_id, role, capabilities, home_branch_id, branch_ids) values
  ('e5000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e8', 'member',
   '{"branch_only":"true","can_manage_tickets_basic":true}', 'e5000000-0000-0000-0000-0000000000b1',
   array['e5000000-0000-0000-0000-0000000000b1'::uuid]);
update public.tickets set branch_id = 'e5000000-0000-0000-0000-0000000000b2' where id = 'e5000000-0000-0000-0000-0000000000a1';
update public.tickets set branch_id = 'e5000000-0000-0000-0000-0000000000b1' where id = 'e5000000-0000-0000-0000-0000000000a3';
set local role authenticated;
select testy.pripominka_jako('00000000-0000-0000-0000-0000000000e8');
select testy.ma_selhat($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a1', current_date + 365, 'sms', 'Servis')$$,
  'neexistuje', '1 člen pobočky A nenaplánuje zakázku pobočky B');
select testy.projde($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a3', current_date + 365, 'sms', 'Servis')$$,
  '1 člen pobočky A naplánuje zakázku své pobočky');
select testy.pripominka_jako('00000000-0000-0000-0000-0000000000e5');
create temp table _p on commit drop as
  select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a1', current_date + 365, 'sms', 'Servis') as id;
select testy.pripominka_jako('00000000-0000-0000-0000-0000000000e8');
select testy.ma_selhat(format('select public.pripominka_zrusit(%L)', (select id from _p)),
  'neexistuje', '1 člen pobočky A nezruší připomínku pobočky B');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 2. Duplicity: sériové číslo přesouvá, bez něj se nic nepřepisuje samo
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.pripominka_servis(true);
set local role authenticated;
select testy.pripominka_jako('00000000-0000-0000-0000-0000000000e5');
select testy.projde($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a1', current_date + 365, 'sms', 'Servis kola')$$, '2 první připomínka');
select testy.projde($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a2', current_date + 200, 'email', 'Znovu')$$, '2 další oprava téhož kola');
select testy.rovno((select count(*) from public.pripominky_servisu where stav = 'planovano' and klic like 'sn:%'), 1::bigint, '2 stejné SN (jiný zápis) = jedna připomínka');
select testy.rovno((select ticket_id::text from public.pripominky_servisu where stav = 'planovano' and klic like 'sn:%'), 'e5000000-0000-0000-0000-0000000000a2', '2 připomínka se přesunula na novou zakázku');
select testy.rovno((select kanal from public.pripominky_servisu where stav = 'planovano' and klic like 'sn:%'), 'email', '2 změna kanálu');

-- Dvě stejné pily bez SN: dvě nezávislé připomínky, žádné přepsání.
select testy.projde($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a3', current_date + 100, 'sms', 'Pila 1')$$, '2 pila 1 bez SN');
select testy.projde($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a5', current_date + 120, 'sms', 'Pila 2')$$, '2 pila 2 bez SN');
select testy.rovno((select count(*) from public.pripominky_servisu where stav = 'planovano' and klic like 'zakazka:%'), 2::bigint, '2 bez SN se nic samo nepřepíše');
select testy.projde($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a3', current_date + 90, 'sms', 'Pila 1 jinak')$$, '2 změna u téže zakázky');
select testy.rovno((select count(*) from public.pripominky_servisu where ticket_id = 'e5000000-0000-0000-0000-0000000000a3'), 1::bigint, '2 změna u téže zakázky nevytvoří druhou');

-- Výslovné nahrazení (obsluha potvrdila totéž zařízení).
select testy.projde($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a5', current_date + 150, 'sms', 'Pila 2 nahrazuje',
  (select id from public.pripominky_servisu where ticket_id = 'e5000000-0000-0000-0000-0000000000a3'))$$, '2 výslovné nahrazení');
select testy.rovno((select stav from public.pripominky_servisu where ticket_id = 'e5000000-0000-0000-0000-0000000000a3'), 'zruseno', '2 nahrazená je zrušená');
select testy.rovno((select count(*) from public.pripominky_servisu where ticket_id = 'e5000000-0000-0000-0000-0000000000a5' and stav = 'planovano'), 1::bigint, '2 nová zůstala jedna');
select testy.ma_selhat($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a5', current_date + 150, 'sms', 'x',
  (select id from public.pripominky_servisu where ticket_id = 'e5000000-0000-0000-0000-0000000000a3'))$$, 'nejde změnit', '2 zrušenou nejde nahradit znovu');

select testy.projde($$select public.pripominka_zrusit((select id from public.pripominky_servisu where ticket_id = 'e5000000-0000-0000-0000-0000000000a5' and stav = 'planovano'))$$, '2 zrušení');
select testy.ma_selhat($$select public.pripominka_zrusit((select id from public.pripominky_servisu where ticket_id = 'e5000000-0000-0000-0000-0000000000a5'))$$,
  'nejde zrušit', '2 zrušenou nejde zrušit znovu');

-- Během odesílání se připomínka nemění ani nezdvojí.
reset role;
select set_config('request.jwt.claim.role', 'service_role', true);
update public.pripominky_servisu set stav = 'odesila', claimed_at = now() where klic like 'sn:%' and stav = 'planovano';
set local role authenticated;
select testy.pripominka_jako('00000000-0000-0000-0000-0000000000e5');
select testy.ma_selhat($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a1', current_date + 30, 'sms', 'x')$$, 'odesílá', '2 během odesílání nejde změnit');
select testy.ma_selhat($$select public.pripominka_zrusit((select id from public.pripominky_servisu where stav = 'odesila'))$$, 'nejde zrušit', '2 během odesílání nejde zrušit');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 3. Izolace servisů, zámek servisu
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.pripominka_servis(true);
set local role authenticated;
select testy.pripominka_jako('00000000-0000-0000-0000-0000000000e5');
select testy.projde($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a1', current_date + 365, 'sms', 'Servis')$$, '3 vlastní servis');
select testy.pripominka_jako('00000000-0000-0000-0000-0000000000e6');
select testy.rovno((select count(*) from public.pripominky_servisu), 0::bigint, '3 člen jiného servisu nevidí připomínky');
select testy.ma_selhat($$select public.pripominka_zrusit((select id from public.pripominky_servisu limit 1))$$, 'neexistuje', '3 cizí připomínku nezruší (nevidí ji)');
reset role;
-- Pozastavený člen nic neplánuje ani nevidí.
select set_config('request.jwt.claim.role', 'service_role', true);
update public.service_memberships set pozastaveno = true
 where service_id = 'e5000000-0000-0000-0000-000000000001' and user_id = '00000000-0000-0000-0000-0000000000e5';
set local role authenticated;
select testy.pripominka_jako('00000000-0000-0000-0000-0000000000e5');
select testy.rovno((select count(*) from public.pripominky_servisu), 0::bigint, '3 pozastavený člen nevidí');
select testy.ma_selhat($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a3', current_date + 30, 'sms', 'x')$$, 'pozastavené', '3 pozastavený člen nenaplánuje');
rollback;

begin;
select testy.pripominka_servis(true);
-- Servis bez předplatného (jen pro čtení): brána zápisu nic nepustí.
delete from public.service_entitlements where service_id = 'e5000000-0000-0000-0000-000000000001';
set local role authenticated;
select testy.pripominka_jako('00000000-0000-0000-0000-0000000000e5');
select testy.ma_selhat($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a3', current_date + 30, 'sms', 'x')$$, 'Servis', '3 servis jen pro čtení nenaplánuje');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 4. Souhlas zvlášť podle kanálu a kontaktu
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.pripominka_servis(true);
set local role authenticated;
select testy.pripominka_jako('00000000-0000-0000-0000-0000000000e5');
-- Souhlas se SMS marketingem k telefonu…
select testy.projde($$select public.sms_souhlas_zapis('e5000000-0000-0000-0000-000000000001', '+420602000005', 'marketing', true, 'prijem_zakazky',
  'Souhlasím se zasíláním obchodních sdělení (nabídky, akce) formou SMS od Servis E5.', '{"ticket_id": "e5000000-0000-0000-0000-0000000000a1"}')$$, '4 SMS souhlas k telefonu');
select testy.ma_selhat($$select public.email_smi_poslat('e5000000-0000-0000-0000-000000000001', 'jan@domena.cz')$$, 'permission denied', '4 klient nevolá email_smi_poslat');
select testy.ma_selhat($$select public.email_souhlas_zapis('e5000000-0000-0000-0000-000000000001', 'jan@domena.cz', false, 'email_odhlaseni')$$, 'jen server', '4 odhlášení z e-mailu zapisuje jen server');
select testy.ma_selhat($$select public.email_souhlas_zapis('e5000000-0000-0000-0000-000000000001', 'jan@domena.cz', true, 'karta_zakaznika', 'Souhlasím.')$$, 'doložen', '4 souhlas bez dokladu neprojde');
select testy.ma_selhat($$select public.email_souhlas_zapis('e5000000-0000-0000-0000-000000000001', 'neplatny', true, 'prijem_zakazky', 'Souhlasím.', '{"ticket_id": "e5000000-0000-0000-0000-0000000000a1"}')$$, 'Neplatná', '4 neplatná adresa neprojde');
select testy.ma_selhat($$select public.email_souhlas_zapis('e5000000-0000-0000-0000-000000000001', 'jan@domena.cz', true, 'prijem_zakazky', null, '{"ticket_id": "e5000000-0000-0000-0000-0000000000a1"}')$$, 'check', '4 souhlas bez znění neprojde');
select testy.rovno((public.email_souhlas_stav('e5000000-0000-0000-0000-000000000001', 'Jan@Domena.cz') = '{}'::jsonb), true, '4 bez záznamu žádný stav (nic se nedomýšlí)');
select testy.pripominka_jako('00000000-0000-0000-0000-0000000000e6');
select testy.ma_selhat($$select public.email_souhlas_stav('e5000000-0000-0000-0000-000000000001', 'jan@domena.cz')$$, 'členem', '4 cizí servis nečte stav e-mailu');
select testy.ma_selhat($$select public.email_souhlas_zapis('e5000000-0000-0000-0000-000000000001', 'jan@domena.cz', true, 'prijem_zakazky', 'x', '{"ticket_id": "e5000000-0000-0000-0000-0000000000a1"}')$$, 'oprávnění', '4 cizí servis souhlas nezapíše');

reset role;
select set_config('request.jwt.claim.role', 'service_role', true);
select testy.rovno((public.email_smi_poslat('e5000000-0000-0000-0000-000000000001', 'jan@domena.cz') ->> 'duvod'), 'bez_souhlasu', '4 SMS souhlas neopravňuje k e-mailu');
select testy.rovno((public.sms_smi_poslat('e5000000-0000-0000-0000-000000000001', '+420602000005', 'marketing') ->> 'smi')::boolean, true, '4 SMS souhlas platí pro SMS');

select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select testy.pripominka_jako('00000000-0000-0000-0000-0000000000e5');
select testy.projde($$select public.email_souhlas_zapis('e5000000-0000-0000-0000-000000000001', 'Jan@Domena.cz', true, 'prijem_zakazky',
  'Souhlasím se zasíláním připomínek servisu e-mailem.', '{"ticket_id": "e5000000-0000-0000-0000-0000000000a1"}')$$, '4 souhlas s e-maily doložený zakázkou');
reset role;
select set_config('request.jwt.claim.role', 'service_role', true);
select testy.rovno((public.email_smi_poslat('e5000000-0000-0000-0000-000000000001', 'jan@domena.cz') ->> 'smi')::boolean, true, '4 e-mail se souhlasem smí');
select testy.rovno((public.email_smi_poslat('e5000000-0000-0000-0000-000000000001', 'jina@domena.cz') ->> 'duvod'), 'bez_souhlasu', '4 souhlas platí jen pro tu adresu');
select testy.rovno((public.email_smi_poslat('e7000000-0000-0000-0000-000000000001', 'jan@domena.cz') ->> 'duvod'), 'bez_souhlasu', '4 souhlas platí jen pro ten servis');
select testy.rovno((public.sms_smi_poslat('e5000000-0000-0000-0000-000000000001', '+420602000006', 'marketing') ->> 'duvod'), 'bez_souhlasu', '4 e-mailový souhlas neopravňuje k SMS');
-- Odhlášení odkazem v e-mailu.
select testy.projde($$select public.email_souhlas_zapis('e5000000-0000-0000-0000-000000000001', 'jan@domena.cz', false, 'email_odhlaseni', null, '{}')$$, '4 server zapíše odhlášení');
select testy.rovno((public.email_smi_poslat('e5000000-0000-0000-0000-000000000001', 'jan@domena.cz') ->> 'duvod'), 'odvolano', '4 po odhlášení e-mail nesmí');
select testy.rovno((public.sms_smi_poslat('e5000000-0000-0000-0000-000000000001', '+420602000005', 'marketing') ->> 'smi')::boolean, true, '4 odhlášení z e-mailu SMS souhlas nemění');
-- Evidence drží pravidla i pro server.
select testy.ma_selhat($$insert into public.sms_souhlasy (service_id, kanal, customer_email, druh, udelen, zpusob, zneni)
  values ('e5000000-0000-0000-0000-000000000001', 'email', 'jan@domena.cz', 'servisni', true, 'karta_zakaznika', 'x')$$, 'kanal_kontakt', '4 e-mail jen pro marketing');
select testy.ma_selhat($$insert into public.sms_souhlasy (service_id, kanal, customer_phone, customer_email, druh, udelen, zpusob, zneni)
  values ('e5000000-0000-0000-0000-000000000001', 'sms', '+420602000005', 'jan@domena.cz', 'marketing', true, 'karta_zakaznika', 'x')$$, 'kanal_kontakt', '4 jeden záznam = jeden kanál a kontakt');
select testy.ma_selhat($$update public.sms_souhlasy set udelen = true where kanal = 'email'$$, 'nemění', '4 ani server evidenci nepřepíše');
-- Žádné zpětné souhlasy: migrace nic nevytvořila.
select testy.rovno((select count(*) from public.sms_souhlasy where kanal = 'email' and service_id <> 'e5000000-0000-0000-0000-000000000001'), 0::bigint, '4 žádné domyšlené e-mailové souhlasy');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 5. Token odhlášení
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.pripominka_servis(true);
set local role authenticated;
select testy.pripominka_jako('00000000-0000-0000-0000-0000000000e5');
select testy.projde($$select public.pripominka_ulozit('e5000000-0000-0000-0000-0000000000a1', current_date + 365, 'email', 'Servis')$$, '5 připomínka');
select testy.rovno((select count(distinct odhlaseni_token) from public.pripominky_servisu), 1::bigint, '5 má token odhlášení');
select testy.pripominka_jako('00000000-0000-0000-0000-0000000000e6');
select testy.rovno((select count(*) from public.pripominky_servisu where odhlaseni_token is not null), 0::bigint, '5 cizí servis token nevidí');
reset role;
select testy.rovno((select count(*) from pg_policies where tablename = 'pripominky_servisu' and roles::text like '%anon%'), 0::bigint, '5 anonym nemá žádnou politiku');
rollback;
