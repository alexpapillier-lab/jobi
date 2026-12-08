-- Omezení příjemců (migrace 20261229140000_omezeni_prijemcu.sql).
--
-- Hlídá: faktura jde jen na adresu zákazníka z dokladu / karty / zakázky,
-- jiná adresa jen výslovně a s vlastním limitem, denní limit servisu (nižší
-- ve zkušebním období), cizí faktura neprojde; potvrzení rezervace má limit
-- na adresu i na servis; předvolby SMS (výchozí a výjimka servisu); nastavení
-- mění jen majitel aplikace a klient RPC pro edge funkce nezavolá.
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
  ('00000000-0000-0000-0000-0000000000e0', 'prijemci-root@example.com'),
  ('00000000-0000-0000-0000-0000000000e1', 'prijemci-a@example.com')
on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000e0')
  on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name) values
  ('e1000000-0000-0000-0000-000000000001', 'Příjemci A'),
  ('e2000000-0000-0000-0000-000000000001', 'Příjemci B (zkušební)');
insert into public.service_memberships (service_id, user_id, role) values
  ('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', 'owner');
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
  ('e1000000-0000-0000-0000-000000000001', 'invoices', null, null, 'rucne'),
  ('e2000000-0000-0000-0000-000000000001', 'invoices', now() + interval '10 days', null, 'zkusebni');
insert into public.customers (id, service_id, name, email) values
  ('e1000000-0000-0000-0000-0000000000c1', 'e1000000-0000-0000-0000-000000000001', 'Karta', 'karta@example.com');
insert into public.service_statuses (service_id, key, label, is_final, order_index) values
  ('e1000000-0000-0000-0000-000000000001', 'received', 'Přijato', false, 1);
insert into public.tickets (id, service_id, title, status, customer_email) values
  ('e1000000-0000-0000-0000-0000000000a1', 'e1000000-0000-0000-0000-000000000001', 'Telefon', 'received', 'zakazka@example.com');
insert into public.invoices (id, service_id, number, customer_email, customer_id, ticket_id) values
  ('e1000000-0000-0000-0000-0000000000f1', 'e1000000-0000-0000-0000-000000000001', 'A1', 'Doklad@Example.com',
   'e1000000-0000-0000-0000-0000000000c1', 'e1000000-0000-0000-0000-0000000000a1'),
  ('e2000000-0000-0000-0000-0000000000f1', 'e2000000-0000-0000-0000-000000000001', 'B1', 'b@example.com', null, null);

select set_config('request.jwt.claim.role', 'service_role', true);

-- ── 1. Příjemce faktury
select testy.rovno(true, (public.faktura_email_povol('e1000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-0000000000f1',
  '00000000-0000-0000-0000-0000000000e1', ' doklad@example.COM ', false) ->> 'ok')::boolean, '1 adresa z dokladu (bez ohledu na velikost písmen)');
select testy.rovno(true, (public.faktura_email_povol('e1000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-0000000000f1',
  null, 'karta@example.com', false) ->> 'ok')::boolean, '1 adresa z karty zákazníka');
select testy.rovno(true, (public.faktura_email_povol('e1000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-0000000000f1',
  null, 'zakazka@example.com', false) ->> 'ok')::boolean, '1 adresa ze zakázky');
select testy.rovno('adresa', public.faktura_email_povol('e1000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-0000000000f1',
  null, 'utocnik@example.com', false) ->> 'duvod', '1 cizí adresa bez potvrzení neprojde');
select testy.rovno('adresa', public.faktura_email_povol('e1000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-0000000000f1',
  null, 'a@example.com, b@example.com', true) ->> 'duvod', '1 víc adres v jednom poli neprojde');
select testy.rovno('nenalezeno', public.faktura_email_povol('e1000000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-0000000000f1',
  null, 'b@example.com', false) ->> 'duvod', '1 faktura jiného servisu neprojde');
select testy.rovno(true, (public.faktura_email_povol('e1000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-0000000000f1',
  null, 'ucetni@example.com', true) ->> 'jina_adresa')::boolean, '1 jiná adresa s potvrzením projde a je označená');
select testy.rovno(4::bigint, (select count(*) from public.faktury_odeslani where service_id = 'e1000000-0000-0000-0000-000000000001'), '1 započítána jen povolená odeslání');

-- ── 2. Limity faktur
update public.limity_prijemcu set faktura_jina_adresa_den = 1, faktura_den = 6, faktura_den_zkusebni = 1;
select testy.rovno('limit_jina_adresa', public.faktura_email_povol('e1000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-0000000000f1',
  null, 'ucetni2@example.com', true) ->> 'duvod', '2 limit jiných adres');
select testy.rovno(true, (public.faktura_email_povol('e1000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-0000000000f1',
  null, 'doklad@example.com', false) ->> 'ok')::boolean, '2 na adresu zákazníka dál jde');
select public.faktura_email_povol('e1000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-0000000000f1', null, 'doklad@example.com', false);
select testy.rovno('limit', public.faktura_email_povol('e1000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-0000000000f1',
  null, 'doklad@example.com', false) ->> 'duvod', '2 denní limit servisu');
select testy.rovno(true, (public.faktura_email_povol('e2000000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-0000000000f1',
  null, 'b@example.com', false) ->> 'ok')::boolean, '2 zkušební servis: první projde');
select testy.rovno(true, (public.faktura_email_povol('e2000000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-0000000000f1',
  null, 'b@example.com', false) ->> 'zkusebni')::boolean, '2 zkušební servis má nižší limit');
update public.faktury_odeslani set at = now() - interval '25 hours';
select testy.rovno(true, (public.faktura_email_povol('e2000000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-0000000000f1',
  null, 'b@example.com', false) ->> 'ok')::boolean, '2 klouzavé okno 24 hodin');

-- ── 3. Potvrzení rezervace
update public.limity_prijemcu set rezervace_na_adresu_den = 2, rezervace_potvrzeni_den = 3;
select testy.rovno(true, (public.rezervace_potvrzeni_povol('e1000000-0000-0000-0000-000000000001', repeat('a', 64)) ->> 'ok')::boolean, '3 první potvrzení');
select testy.rovno(true, (public.rezervace_potvrzeni_povol('e2000000-0000-0000-0000-000000000001', repeat('a', 64)) ->> 'ok')::boolean, '3 druhé (jiný servis)');
select testy.rovno('limit_adresa', public.rezervace_potvrzeni_povol('e1000000-0000-0000-0000-000000000001', repeat('a', 64)) ->> 'duvod', '3 limit na adresu napříč servisy');
select testy.rovno(true, (public.rezervace_potvrzeni_povol('e1000000-0000-0000-0000-000000000001', repeat('b', 64)) ->> 'ok')::boolean, '3 jiná adresa');
select testy.rovno(true, (public.rezervace_potvrzeni_povol('e1000000-0000-0000-0000-000000000001', repeat('c', 64)) ->> 'ok')::boolean, '3 třetí v servisu');
select testy.rovno('limit_servis', public.rezervace_potvrzeni_povol('e1000000-0000-0000-0000-000000000001', repeat('d', 64)) ->> 'duvod', '3 denní limit servisu');
select testy.rovno('limit_adresa', public.rezervace_potvrzeni_povol('e1000000-0000-0000-0000-000000000001', 'neni-otisk') ->> 'duvod', '3 neplatný otisk');

-- ── 4. Předvolby SMS
select testy.rovno(array['+420', '+421'], public.sms_predvolby('e1000000-0000-0000-0000-000000000001'), '4 výchozí předvolby');
do $$
begin
  update public.limity_prijemcu set sms_predvolby = array['420'];
  raise exception 'FAIL 4: předvolba bez + prošla';
exception when check_violation then
  raise notice 'ok  4 předvolba bez + neprojde';
end $$;

-- ── 5. Klient: RPC edge funkcí nezavolá, nastavení nevidí ani nemění
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e1', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
do $$
begin
  perform public.faktura_email_povol('e1000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-0000000000f1', null, 'x@example.com', true);
  raise exception 'FAIL 5: klient volá faktura_email_povol';
exception when insufficient_privilege then
  raise notice 'ok  5 klient faktura_email_povol nezavolá';
end $$;
do $$
begin
  perform public.sms_predvolby('e1000000-0000-0000-0000-000000000001');
  raise exception 'FAIL 5: klient volá sms_predvolby';
exception when insufficient_privilege then
  raise notice 'ok  5 klient sms_predvolby nezavolá';
end $$;
select testy.rovno(0::bigint, (select count(*) from public.limity_prijemcu), '5 člen servisu limity nevidí');
do $$
begin
  perform public.owner_limity_prijemcu_nastav('{"faktura_den": 10000}', 'chci vic faktur', 'klic-lim-0000001');
  raise exception 'FAIL 5: člen servisu změnil limity';
exception when insufficient_privilege then
  raise notice 'ok  5 člen servisu limity nezmění';
end $$;
reset role;

-- ── 6. Majitel aplikace
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e0', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select testy.rovno(false, (public.owner_limity_prijemcu_nastav('{"faktura_den": 50, "sms_predvolby": ["+420", "+421", "+49"]}', 'servis v Německu', 'klic-lim-0000002') ->> 'opakovani')::boolean, '6 root nastaví limity');
select testy.rovno(true, (public.owner_limity_prijemcu_nastav('{"faktura_den": 1}', 'servis v Německu', 'klic-lim-0000002') ->> 'opakovani')::boolean, '6 stejný klíč = jedna operace');
select testy.rovno(50, (select faktura_den from public.limity_prijemcu), '6 limit uložen');
select testy.rovno(3, (select cardinality(sms_predvolby) from public.limity_prijemcu), '6 předvolby uloženy');
do $$
begin
  perform public.owner_limity_prijemcu_nastav('{"neznamy": 1}', 'spatny klic', 'klic-lim-0000003');
  raise exception 'FAIL 6: neznámé nastavení prošlo';
exception when sqlstate '22023' then
  raise notice 'ok  6 neznámé nastavení neprojde';
end $$;
select testy.rovno(false, (public.owner_sms_predvolby_servis('e1000000-0000-0000-0000-000000000001', array['+420', '+43'], 'pobocka ve Vidni', 'klic-pre-0000001') ->> 'opakovani')::boolean, '6 root nastaví výjimku předvoleb');
do $$
begin
  perform public.owner_sms_predvolby_servis('e1000000-0000-0000-0000-000000000001', array['+4x'], 'spatna predvolba', 'klic-pre-0000002');
  raise exception 'FAIL 6: neplatná předvolba prošla';
exception when sqlstate '22023' then
  raise notice 'ok  6 neplatná předvolba neprojde';
end $$;
select testy.rovno(1, jsonb_array_length(public.owner_limity_prijemcu_stav() -> 'predvolby_servisu'), '6 stav pro Owner');
select testy.rovno(2::bigint, (select count(*) from public.owner_provoz_audit where objekt = 'limity'), '6 změny jsou v historii');
reset role;

select set_config('request.jwt.claim.role', 'service_role', true);
select testy.rovno(array['+420', '+43'], public.sms_predvolby('e1000000-0000-0000-0000-000000000001'), '6 výjimka servisu platí');
select testy.rovno(array['+420', '+421', '+49'], public.sms_predvolby('e2000000-0000-0000-0000-000000000001'), '6 ostatní mají výchozí');

rollback;
