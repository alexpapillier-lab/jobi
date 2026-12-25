-- Test migrace 20270225115000: vyplacený měsíc odměn je uzavřený. Změna
-- pravidla, ceny, technika ani data vydání nezmění vyplacené částky,
-- nevyplacené měsíce se počítají dál, zrušení výplaty měsíc odemkne.
-- Běží proti LOKÁLNÍ databázi, nikdy proti produkci. Údaje jsou smyšlené.

\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;
begin;
create schema if not exists testy_odmeny;
grant usage on schema testy_odmeny to authenticated;
create or replace function testy_odmeny.rovno(p_ma anyelement, p_je anyelement, p_popis text)
returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then
    raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je;
  end if;
  raise notice 'ok  %', p_popis;
end $$;
create or replace function testy_odmeny.ma_selhat(p_sql text, p_text text, p_popis text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm not ilike '%' || p_text || '%' then
      raise exception 'FAIL %: jiná chyba: %', p_popis, sqlerrm;
    end if;
    return;
  end;
  raise exception 'FAIL %: mělo selhat', p_popis;
end $$;
grant execute on all functions in schema testy_odmeny to authenticated;

insert into auth.users (id, email) values
  ('0d000000-0000-4000-8000-0000000000a1', 'odmeny-sef@example.com'),
  ('0d000000-0000-4000-8000-0000000000a2', 'odmeny-prvni@example.com'),
  ('0d000000-0000-4000-8000-0000000000a3', 'odmeny-druhy@example.com')
on conflict (id) do nothing;
insert into public.services (id, name) values ('0d000000-0000-4000-8000-000000000001', 'Odměny – test');
insert into public.service_memberships (service_id, user_id, role) values
  ('0d000000-0000-4000-8000-000000000001', '0d000000-0000-4000-8000-0000000000a1', 'owner'),
  ('0d000000-0000-4000-8000-000000000001', '0d000000-0000-4000-8000-0000000000a2', 'member'),
  ('0d000000-0000-4000-8000-000000000001', '0d000000-0000-4000-8000-0000000000a3', 'member');
insert into public.service_entitlements (service_id, module, zdroj)
select '0d000000-0000-4000-8000-000000000001', m, 'rucne' from unnest(array['access', 'tym']) m
on conflict do nothing;
insert into public.service_statuses (service_id, key, label, is_final, order_index) values
  ('0d000000-0000-4000-8000-000000000001', 'received', 'Přijato', false, 1),
  ('0d000000-0000-4000-8000-000000000001', 'vydano', 'Vydáno', true, 2)
on conflict do nothing;

-- Měsíce: m2 = předminulý (vyplatí se), m1 = minulý.
create function testy_odmeny.mesic(p_zpet integer) returns text language sql stable as
$$ select to_char(date_trunc('month', now() at time zone 'Europe/Prague') - make_interval(months => p_zpet), 'YYYY-MM') $$;
create function testy_odmeny.den(p_zpet integer, p_den integer) returns timestamptz language sql stable as
$$ select (date_trunc('month', now() at time zone 'Europe/Prague') - make_interval(months => p_zpet) + make_interval(days => p_den - 1, hours => 12)) at time zone 'Europe/Prague' $$;

create function testy_odmeny.pravidla(p_sklo numeric, p_cisteni_procent numeric, p_dalsi jsonb default '{}') returns void language sql as $$
  insert into public.service_settings (service_id, config)
  values ('0d000000-0000-4000-8000-000000000001', jsonb_build_object('odmeny', jsonb_build_object('pravidla', jsonb_build_array(
    jsonb_build_object('id', 'sklo', 'nazev', 'Sklo', 'hledat', 'sklo', 'typ', 'castka', 'hodnota', p_sklo, 'komu', 'pridal', 'aktivni', true),
    jsonb_build_object('id', 'cisteni', 'nazev', 'Čištění', 'hledat', 'čištění', 'typ', 'procento', 'hodnota', p_cisteni_procent, 'komu', 'technik', 'aktivni', true)
  )) || p_dalsi))
  on conflict (service_id) do update set config = public.service_settings.config || excluded.config;
$$;
create function testy_odmeny.zakazka(p_id uuid, p_kod text, p_vydano timestamptz, p_opravy jsonb) returns void language plpgsql as $$
begin
  insert into public.tickets (id, service_id, code, title, status, assigned_to, performed_repairs)
  values (p_id, '0d000000-0000-4000-8000-000000000001', p_kod, 'Telefon', 'vydano', '0d000000-0000-4000-8000-0000000000a2', p_opravy);
  update public.tickets set completed_at = p_vydano where id = p_id;
end $$;
create function testy_odmeny.oprava(p_id text, p_nazev text, p_cena numeric) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('id', p_id, 'name', p_nazev, 'price', p_cena, 'nabidnuto', true, 'pridalUserId', '0d000000-0000-4000-8000-0000000000a2'))
$$;

create function testy_odmeny.prehled(p_zpet integer) returns jsonb language sql as $$
  select public.odmeny_prehled('0d000000-0000-4000-8000-000000000001', testy_odmeny.den(p_zpet, 1) - interval '12 hours',
    testy_odmeny.den(p_zpet - 1, 1) - interval '12 hours 1 millisecond')
$$;
-- Součet měsíce bez toho, co přibylo po výplatě; p_klic = 'castka' | 'doplatek'.
create function testy_odmeny.soucet(p_zpet integer, p_kdo text default 'a2') returns numeric language sql as $$
  select coalesce(sum((m ->> 'castka')::numeric - coalesce((m ->> 'doplatek')::numeric, 0)), 0)
    from jsonb_array_elements(testy_odmeny.prehled(0) -> 'mesice') m
   where m ->> 'mesic' = testy_odmeny.mesic(p_zpet) and right(m ->> 'userId', 2) = p_kdo
$$;
create function testy_odmeny.doplatek(p_zpet integer) returns numeric language sql as $$
  select coalesce(sum((m ->> 'doplatek')::numeric), 0) from jsonb_array_elements(testy_odmeny.prehled(0) -> 'mesice') m
   where m ->> 'mesic' = testy_odmeny.mesic(p_zpet) and right(m ->> 'userId', 2) = 'a2'
$$;
create function testy_odmeny.radek(p_zpet integer, p_polozka text, p_klic text) returns text language sql as $$
  select r ->> p_klic from jsonb_array_elements(testy_odmeny.prehled(p_zpet) -> 'radky') r where r ->> 'polozkaId' = p_polozka
$$;
-- Převod do další výplaty stejně jako src/lib/odmenyVyplaty.ts.
create function testy_odmeny.prevod() returns numeric language sql as $$
  select coalesce(sum(coalesce((select sum((m ->> 'castka')::numeric) from jsonb_array_elements(testy_odmeny.prehled(0) -> 'mesice') m
                    where m ->> 'mesic' = v.obdobi and m ->> 'userId' = v.user_id::text), 0) - v.castka - v.odepsano), 0)
    from public.odmeny_vyplaty v where v.service_id = '0d000000-0000-4000-8000-000000000001' and v.user_id = '0d000000-0000-4000-8000-0000000000a2'
$$;
create function testy_odmeny.vyplat(p_zpet integer, p_castka numeric) returns integer language sql as $$
  select public.odmeny_vyplatit('0d000000-0000-4000-8000-000000000001', testy_odmeny.mesic(p_zpet),
    jsonb_build_array(jsonb_build_object('userId', '0d000000-0000-4000-8000-0000000000a2', 'castka', p_castka)))
$$;
create function testy_odmeny.zrus(p_zpet integer) returns boolean language sql as $$
  select public.odmeny_vyplatu_zrusit('0d000000-0000-4000-8000-000000000001', '0d000000-0000-4000-8000-0000000000a2', testy_odmeny.mesic(p_zpet))
$$;
grant execute on all functions in schema testy_odmeny to authenticated;

select testy_odmeny.pravidla(50, 10);
select testy_odmeny.zakazka('0d000000-0000-4000-8000-0000000000b1', 'OD-1', testy_odmeny.den(2, 5), testy_odmeny.oprava('p1', 'Ochranné sklo', 300));
select testy_odmeny.zakazka('0d000000-0000-4000-8000-0000000000b2', 'OD-2', testy_odmeny.den(2, 6), testy_odmeny.oprava('p2', 'Servisní čištění', 1000));
select testy_odmeny.zakazka('0d000000-0000-4000-8000-0000000000b3', 'OD-3', testy_odmeny.den(1, 5), testy_odmeny.oprava('p3', 'Ochranné sklo', 300));

select set_config('request.jwt.claim.sub', '0d000000-0000-4000-8000-0000000000a1', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
-- Ruční odměna 50 Kč do předminulého měsíce (správce = rovnou schválená).
select public.odmeny_rucni_pridat('0d000000-0000-4000-8000-000000000001', 'sklo', null, testy_odmeny.mesic(2), null, null, '0d000000-0000-4000-8000-0000000000a2');

-- ════ 1. Vyplacený měsíc se změnou pravidla nemění, nevyplacený ano
select testy_odmeny.rovno(200::numeric, testy_odmeny.soucet(2), '1 součet před vyplacením');
select testy_odmeny.rovno(1, testy_odmeny.vyplat(2, 200), '1 vyplaceno');
select testy_odmeny.rovno(200::numeric, testy_odmeny.soucet(2), '1 součet po vyplacení');
reset role;
select testy_odmeny.pravidla(80, 20);
set local role authenticated;
select testy_odmeny.rovno(200::numeric, testy_odmeny.soucet(2), '1 změna pravidla vyplacený součet nezmění');
select testy_odmeny.rovno('50', testy_odmeny.radek(2, 'p1', 'castka')::numeric::integer::text, '1 ani částku u opravy');
select testy_odmeny.rovno(0::numeric, testy_odmeny.prevod(), '1 a nic se nepřevádí');
select testy_odmeny.rovno(80::numeric, testy_odmeny.soucet(1), '1 nevyplacený měsíc se přepočítá');
select testy_odmeny.rovno('true', testy_odmeny.radek(2, 'p1', 'uzavreno'), '1 řádek je uzavřený');
select testy_odmeny.rovno('false', testy_odmeny.radek(1, 'p3', 'uzavreno'), '1 nevyplacený řádek není');

-- ════ 2. Ostatní cesty: smazané pravidlo, cena, technik, oprava pryč, storno,
--         nové vydání v jiném měsíci, změna režimu
reset role;
update public.service_settings set config = jsonb_set(config, '{odmeny,pravidla}', '[]') where service_id = '0d000000-0000-4000-8000-000000000001';
set local role authenticated;
select testy_odmeny.rovno(200::numeric, testy_odmeny.soucet(2), '2 smazaná pravidla');
select testy_odmeny.rovno(0::numeric, testy_odmeny.soucet(1), '2 smazaná pravidla: nevyplacený měsíc je prázdný');
reset role;
select testy_odmeny.pravidla(80, 20);
update public.tickets set assigned_to = '0d000000-0000-4000-8000-0000000000a3', performed_repairs = testy_odmeny.oprava('p2', 'Servisní čištění', 5000)
 where id = '0d000000-0000-4000-8000-0000000000b2';
update public.tickets set performed_repairs = '[]' where id = '0d000000-0000-4000-8000-0000000000b1';
set local role authenticated;
select testy_odmeny.rovno(200::numeric, testy_odmeny.soucet(2), '2 jiná cena, technik a smazaná oprava');
select testy_odmeny.rovno(0::numeric, testy_odmeny.soucet(2, 'a3'), '2 nový technik vyplacenou odměnu nedostane podruhé');
reset role;
update public.tickets set completed_at = testy_odmeny.den(1, 9) where id = '0d000000-0000-4000-8000-0000000000b2';
set local role authenticated;
select testy_odmeny.rovno(200::numeric, testy_odmeny.soucet(2), '2 znovu vydaná zakázka zůstane ve vyplaceném měsíci');
select testy_odmeny.rovno(0::numeric, testy_odmeny.soucet(1, 'a3'), '2 a v novém se neplatí podruhé');
reset role;
select testy_odmeny.pravidla(80, 20, '{"kdy": {"rezim": "pridani"}}');
set local role authenticated;
select testy_odmeny.rovno(200::numeric, testy_odmeny.soucet(2), '2 změna režimu započtení');
reset role;
select testy_odmeny.pravidla(80, 20, '{"kdy": {"rezim": "vydani"}}');
update public.tickets set deleted_at = now() where id = '0d000000-0000-4000-8000-0000000000b2';
set local role authenticated;
select testy_odmeny.rovno(200::numeric, testy_odmeny.soucet(2), '2 zakázka v koši');
select testy_odmeny.rovno(0::numeric, testy_odmeny.prevod(), '2 pořád se nic nepřevádí');

-- ════ 3. Zámek v databázi: ruční zásahy neprojdou
select testy_odmeny.ma_selhat($$insert into public.odmeny_upravy (service_id, ticket_id, polozka_id, vyrazeno) values ('0d000000-0000-4000-8000-000000000001', '0d000000-0000-4000-8000-0000000000b1', 'p1', true)$$,
  'zrušte vyplacení', '3 vyřadit vyplacenou odměnu');
select testy_odmeny.ma_selhat($$update public.odmeny_rucni set stav = 'zamitnuto' where service_id = '0d000000-0000-4000-8000-000000000001'$$, 'zrušte vyplacení', '3 zamítnout vyplacenou ruční odměnu');
select testy_odmeny.ma_selhat($$delete from public.odmeny_rucni where service_id = '0d000000-0000-4000-8000-000000000001'$$, 'zrušte vyplacení', '3 smazat ji');
select testy_odmeny.ma_selhat($$update public.odmeny_vyplaty set castka = 999 where service_id = '0d000000-0000-4000-8000-000000000001'$$, 'nejde změnit', '3 přepsat vyplacenou částku');
select testy_odmeny.ma_selhat($$delete from public.odmeny_zamek$$, 'permission denied', '3 smazat snímek');
select testy_odmeny.ma_selhat($$select * from public.odmeny_zamek$$, 'permission denied', '3 číst snímek napřímo');
select testy_odmeny.ma_selhat($$select * from public.odmeny_polozky_zive('0d000000-0000-4000-8000-000000000001', now(), now())$$, 'permission denied', '3 výpočet bez kontroly přístupu');
select testy_odmeny.ma_selhat($$select public.odmeny_zamkni(gen_random_uuid(), true)$$, 'permission denied', '3 zamknout napřímo');
update public.odmeny_rucni set poznamka = 'Jen poznámka' where service_id = '0d000000-0000-4000-8000-000000000001';

-- ════ 4. Co přibude po výplatě, se neztratí: převod do další výplaty
reset role;
select testy_odmeny.zakazka('0d000000-0000-4000-8000-0000000000b4', 'OD-4', testy_odmeny.den(2, 20), testy_odmeny.oprava('p4', 'Ochranné sklo', 300));
set local role authenticated;
select testy_odmeny.rovno(200::numeric, testy_odmeny.soucet(2), '4 součet vyplaceného měsíce drží');
select testy_odmeny.rovno(80::numeric, testy_odmeny.doplatek(2), '4 novinka je doplatek');
select testy_odmeny.rovno('true', testy_odmeny.radek(2, 'p4', 'doplatek'), '4 a je tak označená');
select testy_odmeny.rovno(80::numeric, testy_odmeny.prevod(), '4 převede se');
select testy_odmeny.vyplat(1, 160);
select testy_odmeny.rovno(0::numeric, testy_odmeny.prevod(), '4 další výplatou je vyrovnaná');
reset role;
select testy_odmeny.pravidla(500, 20);
set local role authenticated;
select testy_odmeny.rovno(0::numeric, testy_odmeny.prevod(), '4 i doplatek je po zaplacení uzavřený');
select testy_odmeny.rovno(200::numeric, testy_odmeny.soucet(2), '4 předminulý měsíc drží');
select testy_odmeny.rovno(80::numeric, testy_odmeny.soucet(1), '4 minulý měsíc drží bez převodu');

-- ════ 5. Smazaný převod je vypořádaný natrvalo
reset role;
select testy_odmeny.zakazka('0d000000-0000-4000-8000-0000000000b5', 'OD-5', testy_odmeny.den(1, 20), testy_odmeny.oprava('p5', 'Ochranné sklo', 300));
set local role authenticated;
select testy_odmeny.rovno(500::numeric, testy_odmeny.prevod(), '5 převod');
update public.odmeny_vyplaty set odepsano = 500 where service_id = '0d000000-0000-4000-8000-000000000001' and obdobi = testy_odmeny.mesic(1);
reset role;
select testy_odmeny.pravidla(700, 20);
set local role authenticated;
select testy_odmeny.rovno(0::numeric, testy_odmeny.prevod(), '5 smazaný převod se změnou pravidla nevrátí');
select testy_odmeny.rovno(80::numeric, testy_odmeny.soucet(1), '5 a součet měsíce drží');

-- ════ 6. Zrušení výplaty měsíc odemkne
select testy_odmeny.zrus(1);
select testy_odmeny.zrus(2);
select testy_odmeny.rovno(0::bigint, (select count(*) from public.odmeny_vyplaty where service_id = '0d000000-0000-4000-8000-000000000001'), '6 výplaty jsou pryč');
-- p4 = 700 podle dnešního pravidla, ruční odměna má svůj snímek 50; p1 a p2 zmizely ze zakázek.
select testy_odmeny.rovno(750::numeric, testy_odmeny.soucet(2), '6 měsíc se počítá podle dnešních pravidel');
select testy_odmeny.rovno(1400::numeric, testy_odmeny.soucet(1), '6 i ten další');
delete from public.odmeny_rucni where service_id = '0d000000-0000-4000-8000-000000000001';
reset role;
select testy_odmeny.rovno(0::bigint, (select count(*) from public.odmeny_zamek where service_id = '0d000000-0000-4000-8000-000000000001'), '6 snímek je smazaný');

-- ════ 7. Stávající výplaty (z doby před zámkem): migrace nezmění částku ani převod
alter table public.odmeny_vyplaty disable trigger trg_odmeny_uzavri;
insert into public.odmeny_vyplaty (service_id, user_id, obdobi, castka) values
  ('0d000000-0000-4000-8000-000000000001', '0d000000-0000-4000-8000-0000000000a2', testy_odmeny.mesic(2), 650);
alter table public.odmeny_vyplaty enable trigger trg_odmeny_uzavri;
create temporary table pred on commit drop as select to_jsonb(v) as radek, testy_odmeny.prevod() as prevod from public.odmeny_vyplaty v
 where v.service_id = '0d000000-0000-4000-8000-000000000001';
select testy_odmeny.rovno(50::numeric, (select prevod from pred), '7 rozdíl před migrací');
select public.odmeny_zamkni(v.id, false) from public.odmeny_vyplaty v where v.service_id = '0d000000-0000-4000-8000-000000000001';
select testy_odmeny.rovno((select radek from pred), (select to_jsonb(v) from public.odmeny_vyplaty v where v.service_id = '0d000000-0000-4000-8000-000000000001'), '7 výplata beze změny');
select testy_odmeny.rovno(50::numeric, testy_odmeny.prevod(), '7 převod beze změny');
select testy_odmeny.rovno(700::numeric, testy_odmeny.soucet(2), '7 dnešní součet je zafixovaný');
select testy_odmeny.pravidla(1, 1);
select testy_odmeny.rovno(700::numeric, testy_odmeny.soucet(2), '7 a změna pravidla ho nezmění');
select testy_odmeny.rovno(50::numeric, testy_odmeny.prevod(), '7 ani převod');

-- ════ 8. Kolega nevidí, že má druhý vyplaceno; účet i servis jdou smazat
select set_config('request.jwt.claim.sub', '0d000000-0000-4000-8000-0000000000a3', true);
set local role authenticated;
select testy_odmeny.rovno('false', testy_odmeny.radek(2, 'p4', 'uzavreno'), '8 cizí uzavření člen nevidí');
select testy_odmeny.rovno(700::numeric, testy_odmeny.soucet(2), '8 součet vidí stejný');
reset role;
select set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'service_role', true);
delete from public.tickets where id = '0d000000-0000-4000-8000-0000000000b4';
select testy_odmeny.rovno(1::bigint, (select count(*) from public.odmeny_zamek where service_id = '0d000000-0000-4000-8000-000000000001'), '8 smazaná zakázka snímek nezruší');
insert into public.odmeny_rucni (service_id, user_id, pravidlo_id, obdobi, stav) values
  ('0d000000-0000-4000-8000-000000000001', '0d000000-0000-4000-8000-0000000000a3', 'sklo', testy_odmeny.mesic(1), 'schvaleno');
insert into public.odmeny_vyplaty (service_id, user_id, obdobi, castka) values
  ('0d000000-0000-4000-8000-000000000001', '0d000000-0000-4000-8000-0000000000a3', testy_odmeny.mesic(1), 1);
delete from auth.users where id = '0d000000-0000-4000-8000-0000000000a3';
select set_config('app.deleting_service_id', '0d000000-0000-4000-8000-000000000001', true);
delete from public.services where id = '0d000000-0000-4000-8000-000000000001';
select testy_odmeny.rovno(0::bigint, (select count(*) from public.odmeny_zamek where service_id = '0d000000-0000-4000-8000-000000000001'), '8 smazaný servis nic nenechá');
rollback;
