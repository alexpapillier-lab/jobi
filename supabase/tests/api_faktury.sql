-- API na faktury (migrace 20270106100000_api_faktury.sql).
--
-- Hlídá: vystavení v jedné transakci (číslo z řady, VS, položky, audit,
-- zdroj api), řady podle druhu a firmy, odmítnutí vazeb na cizí servis,
-- duplicitní external_id, zakázku vyfakturovanou jinde bez díry v řadě,
-- přechody stavů (zaplaceno, storno, vystavení) včetně idempotence,
-- že klient funkce nezavolá a sloupce API si nepřepíše, webhooky faktur
-- jen při odběru a soukromý bucket na PDF.
--
-- Běží proti LOKÁLNÍ databázi (scripts/test-migrace-na-cisto.sh, SQL_TESTY=1).
-- Vše v jedné transakci s ROLLBACK.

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
grant execute on all functions in schema testy to authenticated, anon;

begin;
set client_min_messages = warning;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'apifaktury-a@example.com')
on conflict do nothing;
insert into public.services (id, name) values
  ('af000000-0000-0000-0000-00000000000a', 'API faktury A'),
  ('af000000-0000-0000-0000-00000000000b', 'API faktury B');
insert into public.service_memberships (service_id, user_id, role) values
  ('af000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000a1', 'owner');
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
  ('af000000-0000-0000-0000-00000000000a', 'access', null, null, 'rucne'),
  ('af000000-0000-0000-0000-00000000000a', 'invoices', null, null, 'rucne');
insert into public.api_tokens (id, service_id, name, token_hash, scopes) values
  ('af000000-0000-0000-0000-0000000000e1', 'af000000-0000-0000-0000-00000000000a', 'E-shop', 'af-otisk-1', array['invoices:write']);
insert into public.firmy (id, service_id, nazev, kod) values
  ('af000000-0000-0000-0000-0000000000f1', 'af000000-0000-0000-0000-00000000000a', 'Druhá firma A', 'B'),
  ('af000000-0000-0000-0000-0000000000f2', 'af000000-0000-0000-0000-00000000000b', 'Firma servisu B', 'C');
insert into public.customers (id, service_id, name, email, ico) values
  ('af000000-0000-0000-0000-0000000000c1', 'af000000-0000-0000-0000-00000000000a', 'Zákazník A', 'za@example.com', '12345678'),
  ('af000000-0000-0000-0000-0000000000c2', 'af000000-0000-0000-0000-00000000000b', 'Zákazník B', 'zb@example.com', null);
insert into public.service_statuses (service_id, key, label, is_final, order_index) values
  ('af000000-0000-0000-0000-00000000000a', 'received', 'Přijato', false, 1),
  ('af000000-0000-0000-0000-00000000000b', 'received', 'Přijato', false, 1);
insert into public.tickets (id, service_id, title, status, code) values
  ('af000000-0000-0000-0000-0000000000d1', 'af000000-0000-0000-0000-00000000000a', 'Telefon A', 'received', 'ZA-1'),
  ('af000000-0000-0000-0000-0000000000d2', 'af000000-0000-0000-0000-00000000000b', 'Telefon B', 'received', 'ZB-1');

select set_config('request.jwt.claim.role', 'service_role', true);

create temp table v (klic text primary key, hodnota jsonb);

-- Společné tělo: faktura 2× položka, plátce (sazby spočítala edge funkce).
create temp table telo as select jsonb_build_object(
  'kind', 'invoice', 'status', 'issued', 'issue_date', '2027-01-06', 'due_date', '2027-01-20', 'taxable_date', '2027-01-06',
  'currency', 'CZK', 'customer_name', 'Jan Novák', 'subtotal', 1000, 'vat_amount', 210, 'total', 1210, 'rounding', 0,
  'supplier_name', 'Servis A', 'token_name', 'E-shop'
) as f, '[{"sort_order":0,"name":"Výměna displeje","qty":1,"unit":"ks","unit_price":1000,"vat_rate":21,"line_total":1000}]'::jsonb as p;

-- ── 1. Vystavení ─────────────────────────────────────────────────────────────
insert into v select 'f1', public.api_vystav_fakturu('af000000-0000-0000-0000-00000000000a', 'af000000-0000-0000-0000-0000000000e1',
  (select f || '{"external_id":"ESHOP-1"}' from telo), (select p from telo));
select testy.rovno('FV2027-0001', (select hodnota->>'number' from v where klic = 'f1'), '1 číslo z řady FV podle roku vystavení');
select testy.rovno('120270001', (select variable_symbol from public.invoices where id = (select (hodnota->>'id')::uuid from v where klic = 'f1')), '1 VS = číslice druhu + číslice čísla');
select testy.rovno('api', (select zdroj from public.invoices where api_external_id = 'ESHOP-1'), '1 zdroj api');
select testy.rovno('af000000-0000-0000-0000-0000000000e1'::uuid, (select api_token_id from public.invoices where api_external_id = 'ESHOP-1'), '1 token u faktury');
select testy.rovno(1::bigint, (select count(*) from public.invoice_items it join public.invoices i on i.id = it.invoice_id where i.api_external_id = 'ESHOP-1'), '1 položka uložená');
select testy.rovno(2::bigint, (select count(*) from public.invoice_events e join public.invoices i on i.id = e.invoice_id where i.api_external_id = 'ESHOP-1' and e.payload->>'zdroj' = 'api'), '1 audit created + status_changed');
select testy.rovno('issued', (select status from public.invoices where api_external_id = 'ESHOP-1'), '1 vystavená');

select testy.rovno('external_id', public.api_vystav_fakturu('af000000-0000-0000-0000-00000000000a', null,
  (select f || '{"external_id":"ESHOP-1"}' from telo), (select p from telo)) ->> 'chyba', '1 stejné external_id znovu nevystaví');
select testy.rovno(1::bigint, (select count(*) from public.invoices where api_external_id = 'ESHOP-1'), '1 pořád jedna faktura ESHOP-1');

-- Druhá firma (vlastní řada FVB), zálohová faktura (ZF, bez DUZP).
select testy.rovno('FVB2027-0001', public.api_vystav_fakturu('af000000-0000-0000-0000-00000000000a', null,
  (select f || '{"firma_id":"af000000-0000-0000-0000-0000000000f1"}' from telo), (select p from telo)) ->> 'number', '1 řada druhé firmy FVB');
insert into v select 'z1', public.api_vystav_fakturu('af000000-0000-0000-0000-00000000000a', null,
  (select f || '{"kind":"proforma","taxable_date":"2027-01-06"}' from telo), (select p from telo));
select testy.rovno('ZF2027-0001', (select hodnota->>'number' from v where klic = 'z1'), '1 řada zálohových faktur ZF');
select testy.rovno(null::date, (select taxable_date from public.invoices where number = 'ZF2027-0001' and service_id = 'af000000-0000-0000-0000-00000000000a'), '1 záloha bez DUZP');

-- Zákazník z jobi doplní odběratele.
insert into v select 'c1', public.api_vystav_fakturu('af000000-0000-0000-0000-00000000000a', null,
  (select (f - 'customer_name') || '{"customer_id":"af000000-0000-0000-0000-0000000000c1"}' from telo), (select p from telo));
select testy.rovno('Zákazník A', (select customer_name from public.invoices where id = (select (hodnota->>'id')::uuid from v where klic = 'c1')), '1 odběratel ze zákazníka jobi');

-- ── 2. Vazby na cizí servis ──────────────────────────────────────────────────
select testy.rovno('vazba', public.api_vystav_fakturu('af000000-0000-0000-0000-00000000000a', null,
  (select f || '{"firma_id":"af000000-0000-0000-0000-0000000000f2"}' from telo), (select p from telo)) ->> 'chyba', '2 firma servisu B');
select testy.rovno('vazba', public.api_vystav_fakturu('af000000-0000-0000-0000-00000000000a', null,
  (select f || '{"customer_id":"af000000-0000-0000-0000-0000000000c2"}' from telo), (select p from telo)) ->> 'chyba', '2 zákazník servisu B');
select testy.rovno('vazba', public.api_vystav_fakturu('af000000-0000-0000-0000-00000000000a', null,
  (select f || '{"order_code":"ZB-1"}' from telo), (select p from telo)) ->> 'chyba', '2 zakázka servisu B');
select testy.rovno(0::bigint, (select count(*) from public.invoices where service_id = 'af000000-0000-0000-0000-00000000000b'), '2 servis B bez faktur');
select testy.rovno(0::bigint, (select count(*) from public.invoice_series where service_id = 'af000000-0000-0000-0000-00000000000b'), '2 řady servisu B nedotčené');

-- ── 3. Zakázka už vyfakturovaná – bez díry v řadě ────────────────────────────
select testy.rovno('FV2027-0003', public.api_vystav_fakturu('af000000-0000-0000-0000-00000000000a', null,
  (select f || '{"order_code":"ZA-1"}' from telo), (select p from telo)) ->> 'number', '3 faktura k zakázce');
select testy.rovno('zakazka', public.api_vystav_fakturu('af000000-0000-0000-0000-00000000000a', null,
  (select f || '{"order_code":"ZA-1"}' from telo), (select p from telo)) ->> 'chyba', '3 zakázku podruhé nevyfakturuje');
select testy.rovno('FV2027-0004', public.api_vystav_fakturu('af000000-0000-0000-0000-00000000000a', null,
  (select f from telo), (select p from telo)) ->> 'number', '3 další číslo bez díry');

-- ── 4. Dobropis ──────────────────────────────────────────────────────────────
select testy.rovno('DB2027-0001', public.api_vystav_fakturu('af000000-0000-0000-0000-00000000000a', null,
  (select f || '{"kind":"credit_note","related_invoice":"FV2027-0001","subtotal":-1000,"vat_amount":-210,"total":-1210}' from telo),
  '[{"sort_order":0,"name":"Vrácení","qty":1,"unit":"ks","unit_price":-1000,"vat_rate":21,"line_total":-1000}]') ->> 'number', '4 dobropis k faktuře');
select testy.rovno('vazba', public.api_vystav_fakturu('af000000-0000-0000-0000-00000000000a', null,
  (select f || '{"kind":"credit_note","related_invoice":"ZF2027-0001"}' from telo), (select p from telo)) ->> 'chyba', '4 dobropis jen k faktuře');

-- ── 5. Změna stavu ───────────────────────────────────────────────────────────
-- Webhook odebírá jen zaplacení.
insert into public.api_webhooky (service_id, url, tajemstvi, udalosti, aktivni) values
  ('af000000-0000-0000-0000-00000000000a', 'https://eshop.example.com/hook', 'tajne', array['invoice.paid'], true);

select testy.rovno('updated', public.api_zmen_stav_faktury('af000000-0000-0000-0000-00000000000a', null, '{"external_id":"ESHOP-1"}', 'paid', '2027-01-07T10:00:00Z', 'transfer') ->> 'vysledek', '5 zaplaceno');
select testy.rovno('transfer', (select payment_method from public.invoices where api_external_id = 'ESHOP-1'), '5 způsob platby');
select testy.rovno('unchanged', public.api_zmen_stav_faktury('af000000-0000-0000-0000-00000000000a', null, '{"number":"FV2027-0001"}', 'paid') ->> 'vysledek', '5 zaplaceno podruhé = beze změny');
select testy.rovno('stav', public.api_zmen_stav_faktury('af000000-0000-0000-0000-00000000000a', null, '{"number":"FV2027-0001"}', 'cancel') ->> 'chyba', '5 zaplacenou nestornuje');
select testy.rovno(1::bigint, (select count(*) from public.api_webhook_doruceni where service_id = 'af000000-0000-0000-0000-00000000000a' and udalost = 'invoice.paid'), '5 webhook invoice.paid ve frontě');
select testy.rovno('ESHOP-1', (select payload->'invoice'->>'external_id' from public.api_webhook_doruceni where udalost = 'invoice.paid' and service_id = 'af000000-0000-0000-0000-00000000000a'), '5 webhook nese external_id');
select testy.rovno(0::bigint, (select count(*) from public.api_webhook_doruceni where service_id = 'af000000-0000-0000-0000-00000000000a' and udalost <> 'invoice.paid'), '5 neodebírané události se nezařadí');

select testy.rovno('cancelled', public.api_zmen_stav_faktury('af000000-0000-0000-0000-00000000000a', null, '{"number":"FV2027-0004"}', 'cancel') ->> 'status', '5 storno vystavené');
select testy.rovno('stav', public.api_zmen_stav_faktury('af000000-0000-0000-0000-00000000000a', null, '{"number":"FV2027-0004"}', 'paid') ->> 'chyba', '5 stornovanou nezaplatí');
select testy.rovno('nenalezeno', public.api_zmen_stav_faktury('af000000-0000-0000-0000-00000000000b', null, '{"number":"FV2027-0003"}', 'cancel') ->> 'chyba', '5 cizí servis fakturu nenajde');
select testy.rovno('issued', (select status from public.invoices where number = 'FV2027-0003' and service_id = 'af000000-0000-0000-0000-00000000000a'), '5 faktura A zůstala');

-- Koncept: zaplatit nejde, vystavit ano.
insert into v select 'k1', public.api_vystav_fakturu('af000000-0000-0000-0000-00000000000a', null,
  (select f || '{"status":"draft"}' from telo), (select p from telo));
select testy.rovno('stav', public.api_zmen_stav_faktury('af000000-0000-0000-0000-00000000000a', null, jsonb_build_object('id', (select hodnota->>'id' from v where klic = 'k1')), 'paid') ->> 'chyba', '5 koncept nezaplatí');
select testy.rovno('issued', public.api_zmen_stav_faktury('af000000-0000-0000-0000-00000000000a', null, jsonb_build_object('id', (select hodnota->>'id' from v where klic = 'k1')), 'issue') ->> 'status', '5 koncept vystaví');

-- ── 6. Klient ────────────────────────────────────────────────────────────────
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

do $$
begin
  perform public.api_vystav_fakturu('af000000-0000-0000-0000-00000000000a', null, '{}', '[]');
  raise exception 'FAIL 6 klient zavolal api_vystav_fakturu';
exception when insufficient_privilege then
  raise notice 'ok  6 klient api_vystav_fakturu nezavolá';
end $$;
do $$
begin
  perform public.api_zmen_stav_faktury('af000000-0000-0000-0000-00000000000a', null, '{"number":"FV2027-0001"}', 'cancel');
  raise exception 'FAIL 6 klient zavolal api_zmen_stav_faktury';
exception when insufficient_privilege then
  raise notice 'ok  6 klient api_zmen_stav_faktury nezavolá';
end $$;

insert into public.invoices (id, service_id, number, zdroj, api_external_id, api_token_id)
values ('af000000-0000-0000-0000-000000000099', 'af000000-0000-0000-0000-00000000000a', 'RUCNE-1', 'api', 'PODVRH', 'af000000-0000-0000-0000-0000000000e1');
select testy.rovno('app', (select zdroj from public.invoices where id = 'af000000-0000-0000-0000-000000000099'), '6 klient nevloží zdroj api');
select testy.rovno(null::text, (select api_external_id from public.invoices where id = 'af000000-0000-0000-0000-000000000099'), '6 klient nevloží api_external_id');
update public.invoices set zdroj = 'app', api_external_id = 'X', external_id = 'idoklad-1' where api_external_id = 'ESHOP-1';
select testy.rovno(1::bigint, (select count(*) from public.invoices where api_external_id = 'ESHOP-1' and zdroj = 'api'), '6 klient nepřepíše zdroj ani api_external_id');
select testy.rovno('idoklad-1', (select external_id from public.invoices where api_external_id = 'ESHOP-1'), '6 id exportu (iDoklad) klient zapsat smí');

reset role;
select set_config('request.jwt.claim.role', 'service_role', true), set_config('request.jwt.claim.sub', '', true);

-- ── 7. Bucket na PDF ─────────────────────────────────────────────────────────
select testy.rovno(false, (select public from storage.buckets where id = 'faktury-pdf'), '7 bucket faktury-pdf je soukromý');
select testy.rovno(0::bigint, (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and qual ilike '%faktury-pdf%'), '7 žádná politika pro klienty');

rollback;
