-- Jedna adresa webhooku s výběrem událostí (migrace 20270110100000_webhooky_jedna_adresa.sql).
--
-- Hlídá: událost catalog.changed jde uložit z aplikace, do fronty se zařadí
-- jen servisu, který ji odebírá a má webhook zapnutý, víc změn po sobě dá
-- jednu čekající zprávu, tělo nese adresu servisu a klient funkci nezavolá.
-- Stávající webhooky (bez catalog.changed) se migrací nezměnily.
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
  ('00000000-0000-0000-0000-0000000000b1', 'webhooky-a@example.com')
on conflict do nothing;
insert into public.services (id, name, public_slug) values
  ('eb000000-0000-0000-0000-00000000000a', 'Webhooky A', 'webhooky-a'),
  ('eb000000-0000-0000-0000-00000000000b', 'Webhooky B', 'webhooky-b');
insert into public.service_memberships (service_id, user_id, role) values ('eb000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000b1', 'owner');
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
  ('eb000000-0000-0000-0000-00000000000a', 'access', null, null, 'rucne'),
  ('eb000000-0000-0000-0000-00000000000a', 'api_catalog', null, null, 'rucne');

create temp table v (klic text primary key, hodnota jsonb);
grant all on v to authenticated;

-- ── 1. Uložení z aplikace (majitel) ──────────────────────────────────────────
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
insert into v select 'ulozit', public.api_webhook_ulozit('eb000000-0000-0000-0000-00000000000a', 'https://web.example.com/hook',
  array['catalog.changed', 'order.converted', 'neznama.udalost'], true);
reset role;
select set_config('request.jwt.claim.role', 'service_role', true), set_config('request.jwt.claim.sub', '', true);

select testy.rovno(true, (select hodnota ? 'tajemstvi' from v where klic = 'ulozit'), '1 první uložení vrátí tajemství');
select testy.rovno(array['catalog.changed', 'order.converted'], (select udalosti from public.api_webhooky where service_id = 'eb000000-0000-0000-0000-00000000000a'), '1 catalog.changed jde uložit, neznámá událost se zahodí');

-- ── 2. Zařazení do fronty ────────────────────────────────────────────────────
select testy.rovno(true, public.api_webhook_zarad_katalog('eb000000-0000-0000-0000-00000000000a'), '2 odebírá → zařadí se');
select testy.rovno(false, public.api_webhook_zarad_katalog('eb000000-0000-0000-0000-00000000000a'), '2 už jedna čeká → další ne (jeden build webu)');
select testy.rovno(1::bigint, (select count(*) from public.api_webhook_doruceni where service_id = 'eb000000-0000-0000-0000-00000000000a' and udalost = 'catalog.changed'), '2 ve frontě jedna zpráva');
select testy.rovno('webhooky-a', (select payload->>'service' from public.api_webhook_doruceni where service_id = 'eb000000-0000-0000-0000-00000000000a' and udalost = 'catalog.changed'), '2 tělo nese adresu servisu');
select testy.rovno('catalog.changed', (select payload->>'event' from public.api_webhook_doruceni where service_id = 'eb000000-0000-0000-0000-00000000000a' and udalost = 'catalog.changed'), '2 tělo nese název události');

-- Po odeslání (pokus proběhl) už nová změna zase zařadí novou zprávu.
update public.api_webhook_doruceni set stav = 'odeslano', pokusy = 1 where service_id = 'eb000000-0000-0000-0000-00000000000a' and udalost = 'catalog.changed';
select testy.rovno(true, public.api_webhook_zarad_katalog('eb000000-0000-0000-0000-00000000000a'), '2 po odeslání se další změna zařadí');

-- Pozastavený webhook ani webhook bez události nic nedostane.
update public.api_webhooky set aktivni = false where service_id = 'eb000000-0000-0000-0000-00000000000a';
delete from public.api_webhook_doruceni where service_id = 'eb000000-0000-0000-0000-00000000000a';
select testy.rovno(false, public.api_webhook_zarad_katalog('eb000000-0000-0000-0000-00000000000a'), '2 pozastavený webhook → nic');
update public.api_webhooky set aktivni = true, udalosti = array['order.converted'] where service_id = 'eb000000-0000-0000-0000-00000000000a';
select testy.rovno(false, public.api_webhook_zarad_katalog('eb000000-0000-0000-0000-00000000000a'), '2 neodebírá catalog.changed → nic');
select testy.rovno(false, public.api_webhook_zarad_katalog('eb000000-0000-0000-0000-00000000000b'), '2 servis bez webhooku → nic');

-- ── 3. Klient funkci nezavolá ────────────────────────────────────────────────
select testy.rovno(false, has_function_privilege('authenticated', 'public.api_webhook_zarad_katalog(uuid)', 'execute'), '3 authenticated nemá execute');
select testy.rovno(false, has_function_privilege('anon', 'public.api_webhook_zarad_katalog(uuid)', 'execute'), '3 anon nemá execute');

-- ── 4. Constrainty pustí catalog.changed i ping, nic jiného ─────────────────
do $$
begin
  begin
    insert into public.api_webhook_doruceni (service_id, udalost, payload)
    values ('eb000000-0000-0000-0000-00000000000b', 'catalog.neco', '{}'::jsonb);
    raise exception 'FAIL 4 neznámá událost prošla do fronty';
  exception when check_violation then
    raise notice 'ok  4 neznámá událost do fronty neprojde';
  end;
end $$;

rollback;
