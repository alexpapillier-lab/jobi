-- Testy migrace 20270129100000_fakturace_cislo_pri_vystaveni.sql.
--
-- Běží proti LOKÁLNÍ databázi se všemi migracemi, NIKDY proti produkci
-- (v CI: scripts/test-migrace-na-cisto.sh se SQL_TESTY=1). Vše v transakci
-- s rollbackem.
--
--   C1 koncept se zástupným číslem dostane číslo z řady až při vystavení,
--      čísla jdou po sobě podle pořadí vystavení, smazaný koncept díru
--      nenechá; variabilní symbol se doplní; řada podle druhu a firmy,
--   C2 koncept se skutečným číslem si číslo nechá; ručně obsazené číslo se
--      přeskočí,
--   C3 koncept bez položek vystavit nejde,
--   C4 po splatnosti označí databáze (dobropis a koncept ne) a zapíše to
--      do historie.

\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;
-- Splatnost se počítá v pražském čase; s UTC by test mezi půlnocí a druhou ranní padal.
set timezone = 'Europe/Prague';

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

create or replace function testy.prihlas(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal1')::text, true),
         set_config('request.jwt.claim.sub', p_uid::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true);
$$;

create or replace function testy.chyba(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;
grant execute on all functions in schema testy to authenticated;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000fe201', 'fc-vlastnik@example.com')
on conflict do nothing;

set client_min_messages = notice;

begin;

set local session_replication_role = replica;
insert into public.services (id, name, active) values ('fe200000-0000-4000-8000-00000000000a', 'Firma Zeta', true);
insert into public.service_entitlements (service_id, module, zdroj) values
  ('fe200000-0000-4000-8000-00000000000a', 'access', 'rucne'),
  ('fe200000-0000-4000-8000-00000000000a', 'invoices', 'rucne');
insert into public.service_memberships (service_id, user_id, role, capabilities) values
  ('fe200000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-0000000fe201', 'owner', '{}'::jsonb);
insert into public.firmy (id, service_id, kod, nazev) values
  ('fe200000-0000-4000-8000-0000000000b1', 'fe200000-0000-4000-8000-00000000000a', 'B', 'Druhá firma');
insert into public.invoices (id, service_id, number, status, kind, total, issue_date, due_date, firma_id, variable_symbol) values
  ('fe200000-0000-4000-8000-0000000000e1', 'fe200000-0000-4000-8000-00000000000a', 'KONCEPT-AAAAAAAA', 'draft', 'invoice',     100, current_date, current_date + 14, null, null),
  ('fe200000-0000-4000-8000-0000000000e2', 'fe200000-0000-4000-8000-00000000000a', 'KONCEPT-BBBBBBBB', 'draft', 'invoice',     100, current_date, current_date + 14, null, null),
  ('fe200000-0000-4000-8000-0000000000e3', 'fe200000-0000-4000-8000-00000000000a', 'KONCEPT-CCCCCCCC', 'draft', 'invoice',     100, current_date, current_date + 14, null, null),
  ('fe200000-0000-4000-8000-0000000000e4', 'fe200000-0000-4000-8000-00000000000a', 'KONCEPT-DDDDDDDD', 'draft', 'proforma',    100, current_date, current_date + 14, 'fe200000-0000-4000-8000-0000000000b1', '777'),
  ('fe200000-0000-4000-8000-0000000000e5', 'fe200000-0000-4000-8000-00000000000a', 'MOJE-15',          'draft', 'invoice',     100, current_date, current_date + 14, null, null),
  ('fe200000-0000-4000-8000-0000000000e6', 'fe200000-0000-4000-8000-00000000000a', 'KONCEPT-EEEEEEEE', 'draft', 'invoice',     100, current_date, current_date + 14, null, null),
  ('fe200000-0000-4000-8000-0000000000e7', 'fe200000-0000-4000-8000-00000000000a', 'KONCEPT-FFFFFFFF', 'draft', 'invoice',     100, current_date, current_date + 14, null, null),
  ('fe200000-0000-4000-8000-0000000000e8', 'fe200000-0000-4000-8000-00000000000a', 'FV-S-1', 'issued', 'invoice',     100, current_date - 30, current_date - 16, null, null),
  ('fe200000-0000-4000-8000-0000000000e9', 'fe200000-0000-4000-8000-00000000000a', 'FV-S-2', 'sent',   'invoice',     100, current_date - 30, current_date - 1,  null, null),
  ('fe200000-0000-4000-8000-0000000000ea', 'fe200000-0000-4000-8000-00000000000a', 'FV-S-3', 'issued', 'invoice',     100, current_date, current_date, null, null),
  ('fe200000-0000-4000-8000-0000000000eb', 'fe200000-0000-4000-8000-00000000000a', 'DB-S-4', 'issued', 'credit_note', -10, current_date - 30, current_date - 16, null, null),
  ('fe200000-0000-4000-8000-0000000000ec', 'fe200000-0000-4000-8000-00000000000a', 'FV-S-5', 'draft',  'invoice',     100, current_date - 30, current_date - 16, null, null);
insert into public.invoice_items (invoice_id, sort_order, name, qty, unit, unit_price, vat_rate, line_total)
select i.id, 0, 'Oprava', 1, 'ks', 100, 0, 100 from public.invoices i
 where i.service_id = 'fe200000-0000-4000-8000-00000000000a' and i.id <> 'fe200000-0000-4000-8000-0000000000e7';
set local session_replication_role = origin;

select testy.prihlas('00000000-0000-0000-0000-0000000fe201');
set local role authenticated;

-- ── C1) Číslo až při vystavení ───────────────────────────────────────────
select testy.rovno((select count(*)::int from public.invoice_series where service_id = 'fe200000-0000-4000-8000-00000000000a'), 0, 'C1 koncepty řadu nezaložily');
-- Vystaví se nejdřív druhý koncept, první až po něm; třetí se smaže.
update public.invoices set status = 'issued' where id = 'fe200000-0000-4000-8000-0000000000e2';
update public.invoices set deleted_at = now() where id = 'fe200000-0000-4000-8000-0000000000e3';
update public.invoices set status = 'issued' where id = 'fe200000-0000-4000-8000-0000000000e1';
select testy.rovno((select number from public.invoices where id = 'fe200000-0000-4000-8000-0000000000e2'), 'FV' || extract(year from current_date)::int || '-0001', 'C1 dřív vystavený doklad má nižší číslo');
select testy.rovno((select number from public.invoices where id = 'fe200000-0000-4000-8000-0000000000e1'), 'FV' || extract(year from current_date)::int || '-0002', 'C1 později vystavený navazuje, smazaný koncept díru nenechal');
select testy.rovno((select variable_symbol from public.invoices where id = 'fe200000-0000-4000-8000-0000000000e1'), '1' || extract(year from current_date)::int || '0002', 'C1 variabilní symbol se doplní z čísla');
update public.invoices set status = 'issued' where id = 'fe200000-0000-4000-8000-0000000000e4';
select testy.rovno((select number || '/' || variable_symbol from public.invoices where id = 'fe200000-0000-4000-8000-0000000000e4'), 'ZFB' || extract(year from current_date)::int || '-0001/777', 'C1 záloha druhé firmy má vlastní řadu, zadaný symbol zůstal');

-- Starší verze aplikace (otevřená záložka) odvodila symbol ze zástupného čísla
-- „KONCEPT-AB12CD34“ → 11234. Při vystavení se nahradí symbolem ze skutečného čísla.
reset role;
set local session_replication_role = replica;
insert into public.invoices (id, service_id, number, status, kind, total, variable_symbol) values
  ('fe200000-0000-4000-8000-0000000000f1', 'fe200000-0000-4000-8000-00000000000a', 'KONCEPT-AB12CD34', 'draft', 'invoice', 100, '11234');
insert into public.invoice_items (invoice_id, sort_order, name, qty, unit, unit_price, vat_rate, line_total) values
  ('fe200000-0000-4000-8000-0000000000f1', 0, 'Oprava', 1, 'ks', 100, 0, 100);
set local session_replication_role = origin;
set local role authenticated;
update public.invoices set status = 'issued' where id = 'fe200000-0000-4000-8000-0000000000f1';
select testy.rovno((select variable_symbol from public.invoices where id = 'fe200000-0000-4000-8000-0000000000f1'), '1' || extract(year from current_date)::int || '0003', 'C1 symbol odvozený ze zástupného čísla se nahradí');

-- ── C2) Skutečné a ručně zadané číslo ────────────────────────────────────
update public.invoices set status = 'issued' where id = 'fe200000-0000-4000-8000-0000000000e5';
select testy.rovno((select number from public.invoices where id = 'fe200000-0000-4000-8000-0000000000e5'), 'MOJE-15', 'C2 koncept s vlastním číslem si ho nechá');
-- Někdo si číslo 0004 obsadil ručně: další vystavení ho přeskočí.
update public.invoices set number = 'FV' || extract(year from current_date)::int || '-0004' where id = 'fe200000-0000-4000-8000-0000000000ec';
update public.invoices set status = 'issued' where id = 'fe200000-0000-4000-8000-0000000000e6';
select testy.rovno((select number from public.invoices where id = 'fe200000-0000-4000-8000-0000000000e6'), 'FV' || extract(year from current_date)::int || '-0005', 'C2 ručně obsazené číslo se přeskočí');

-- ── C3) Bez položek ──────────────────────────────────────────────────────
select testy.rovno(testy.chyba($$update public.invoices set status = 'issued' where id = 'fe200000-0000-4000-8000-0000000000e7'$$), 'Doklad nemá žádnou položku, vystavit ho nejde.', 'C3 koncept bez položek vystavit nejde');
select testy.rovno((select number from public.invoices where id = 'fe200000-0000-4000-8000-0000000000e7'), 'KONCEPT-FFFFFFFF', 'C3 a číslo z řady nespotřeboval');

-- Starší verze aplikace: vlastní číslo, nejdřív hlavička, položky až potom.
reset role;
set local session_replication_role = replica;
insert into public.invoices (id, service_id, number, status, kind, total, variable_symbol) values
  ('fe200000-0000-4000-8000-0000000000f2', 'fe200000-0000-4000-8000-00000000000a', 'STARA-2027-8', 'draft', 'invoice', 100, null),
  ('fe200000-0000-4000-8000-0000000000f3', 'fe200000-0000-4000-8000-00000000000a', 'KONCEPT-AB12CD99', 'draft', 'invoice', 100, '11299');
set local session_replication_role = origin;
set local role authenticated;
update public.invoices set status = 'issued' where id = 'fe200000-0000-4000-8000-0000000000f2';
insert into public.invoice_items (invoice_id, sort_order, name, qty, unit, unit_price, vat_rate, line_total) values
  ('fe200000-0000-4000-8000-0000000000f2', 0, 'Oprava', 1, 'ks', 100, 0, 100);
select testy.rovno((select status || '/' || (select count(*) from public.invoice_items where invoice_id = i.id) from public.invoices i where id = 'fe200000-0000-4000-8000-0000000000f2'), 'issued/1', 'C3 starší aplikace s vlastním číslem vystaví koncept a položky zapíše hned potom');
-- Táž verze si ke konceptu se zástupným číslem dosadí číslo vlastní; symbol měla odvozený ze zástupného.
update public.invoices set status = 'issued', number = 'STARA-2027-9' where id = 'fe200000-0000-4000-8000-0000000000f3';
select testy.rovno((select number || '/' || variable_symbol from public.invoices where id = 'fe200000-0000-4000-8000-0000000000f3'), 'STARA-2027-9/120279', 'C3 symbol ze zástupného čísla se přepočítá i při vlastním čísle');

-- ── C5) Obsazené číslo se hledá v celém servisu ──────────────────────────
select testy.rovno(public.faktura_cislo_obsazeno('fe200000-0000-4000-8000-00000000000a', 'MOJE-15', null), true, 'C5 člen servisu se dozví, že číslo je obsazené');
select testy.rovno(public.faktura_cislo_obsazeno('fe200000-0000-4000-8000-00000000000a', 'MOJE-15', 'fe200000-0000-4000-8000-0000000000e5'), false, 'C5 vlastní doklad se nepočítá');
select testy.rovno((select prosecdef and proconfig @> array['row_security=off'] from pg_proc where oid = 'public.faktura_cislo_obsazeno(uuid,text,uuid)'::regprocedure), true, 'C5 kontrola nezávisí na tom, co volající vidí (pobočka)');
reset role;
select testy.prihlas('00000000-0000-0000-0000-0000000fe2ff');
set local role authenticated;
select testy.rovno(public.faktura_cislo_obsazeno('fe200000-0000-4000-8000-00000000000a', 'MOJE-15', null), false, 'C5 cizímu servisu funkce neodpoví');
reset role;
select testy.prihlas('00000000-0000-0000-0000-0000000fe201');

-- ── C6) Obrat firem počítá i odeslané faktury ────────────────────────────
set local role authenticated;
create temp table obrat_pred as select coalesce(sum(obrat), 0) as o from public.firmy_obrat('fe200000-0000-4000-8000-00000000000a', extract(year from current_date)::int);
reset role;
set local session_replication_role = replica;
insert into public.invoices (id, service_id, number, status, kind, total, issue_date, due_date) values
  ('fe200000-0000-4000-8000-0000000000f4', 'fe200000-0000-4000-8000-00000000000a', 'ODESLANA-1', 'sent', 'invoice', 123.45, current_date, current_date + 30);
set local session_replication_role = origin;
set local role authenticated;
select testy.rovno((select coalesce(sum(obrat), 0) from public.firmy_obrat('fe200000-0000-4000-8000-00000000000a', extract(year from current_date)::int)) - (select o from obrat_pred), 123.45, 'C6 odeslaná faktura bez zakázky je v obratu firmy');

-- ── C4) Po splatnosti ────────────────────────────────────────────────────
select testy.rovno(testy.chyba($$select public.faktury_oznac_po_splatnosti()$$) is not null, true, 'C4 klient funkci nezavolá');
reset role;
select testy.rovno(public.faktury_oznac_po_splatnosti() >= 2, true, 'C4 označí doklady po splatnosti');
select testy.rovno((select string_agg(number || '=' || status, ',' order by number) from public.invoices
  where id in ('fe200000-0000-4000-8000-0000000000e8', 'fe200000-0000-4000-8000-0000000000e9', 'fe200000-0000-4000-8000-0000000000ea', 'fe200000-0000-4000-8000-0000000000eb')),
  'DB-S-4=issued,FV-S-1=overdue,FV-S-2=overdue,FV-S-3=issued', 'C4 po splatnosti jen faktury s uplynulou splatností, dobropis ne');
select testy.rovno((select payload->>'from' from public.invoice_events where invoice_id = 'fe200000-0000-4000-8000-0000000000e9' and payload->>'to' = 'overdue'), 'sent', 'C4 změna je v historii s původním stavem');
select testy.rovno((select count(*)::int from public.invoices where service_id = 'fe200000-0000-4000-8000-00000000000a' and status = 'overdue'), 2, 'C4 druhý běh nic nepřidá (koncept se neoznačí)');

rollback;
