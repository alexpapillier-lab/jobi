-- Testy automatické fakturace (migrace 20261214090000_fakturace_automat.sql).
--
-- Běží proti LOKÁLNÍ databázi se stuby Supabase a všemi migracemi, NIKDY proti produkci:
--   psql -d <lokalni_db> -f supabase/tests/fakturace_automat.sql
-- Žádné skutečné doklady ani e-maily: vše v transakcích s ROLLBACK, e-maily jen ve frontě.
-- Čas se simuluje parametrem p_dnes (tik) a datem platby, ne změnou systémového času.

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

create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text)
returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then
    raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je;
  end if;
  raise notice 'ok  %', p_popis;
end $$;

-- Přihlášení: root (majitel aplikace) nebo vlastník servisu.
create or replace function testy.root() returns void language sql as $$
  select set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claim.sub', 'f3b27eb3-7059-48e0-839f-de1eb988fe70', true);
$$;
create or replace function testy.majitel() returns void language sql as $$
  select set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', true);
$$;
create or replace function testy.server() returns void language sql as $$
  select set_config('request.jwt.claim.role', 'service_role', true), set_config('request.jwt.claim.sub', '', true);
$$;
-- Nový servis s vlastníkem d1 a zkušební dobou do p_zkusebni.
create or replace function testy.servis(p_id uuid, p_nazev text, p_zkusebni timestamptz) returns void language plpgsql as $$
begin
  insert into public.services (id, name, zkusebni_do) values (p_id, p_nazev, p_zkusebni);
  insert into public.service_memberships (service_id, user_id, role) values (p_id, '00000000-0000-0000-0000-0000000000d1', 'owner');
  insert into public.service_settings (service_id, config) values (p_id, jsonb_build_object('companyData', jsonb_build_object('name', p_nazev, 'email', 'faktury@example.com')))
  on conflict (service_id) do update set config = excluded.config;
  if p_zkusebni is not null then
    insert into public.service_entitlements (service_id, module, active, valid_until, note, zdroj)
    select p_id, m, true, p_zkusebni, 'Zkušební období', 'zkusebni' from unnest(public.jobi_zkusebni_moduly()) m;
  end if;
end $$;
create or replace function testy.pristup_do(p_id uuid) returns timestamptz language sql as $$
  select valid_until from public.service_entitlements where service_id = p_id and module = 'access' and active
$$;
grant execute on all functions in schema testy to authenticated, anon;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d1', 'majitel-servisu@example.com'),
  ('f3b27eb3-7059-48e0-839f-de1eb988fe70', 'root@example.com')
on conflict do nothing;
insert into public.platby_prijem (id, ucet) values (true, '123456789/0100') on conflict (id) do update set ucet = excluded.ucet;

set client_min_messages = notice;

-- ════════════════════════════════════════════════════════════════════════
-- 1. Vypínač: ostrý režim jen s ověřenými údaji; změna údajů ověření ruší
-- ════════════════════════════════════════════════════════════════════════
begin;
select testy.root();
select testy.rovno('vypnuto', (select automat from public.jobi_fakturace where id), '1 po nasazení je automat vypnutý');
select testy.ma_selhat($$select public.jobi_fakturace_automat_nastav('ostry')$$, 'údaje dodavatele', '1 ostrý bez ověření údajů nejde');
select public.jobi_fakturace_udaje_overit(true);
select testy.rovno('ostry', public.jobi_fakturace_automat_nastav('ostry'), '1 po ověření ostrý jde');
update public.jobi_fakturace set dodavatel_ulice = 'Jinde 1' where id;
select testy.rovno('vypnuto', (select automat from public.jobi_fakturace where id), '1 změna údajů dodavatele automat vypne');
select testy.rovno(null::timestamptz, (select udaje_overeny_at from public.jobi_fakturace where id), '1 a zruší ověření');
select testy.majitel();
select testy.ma_selhat($$select public.jobi_fakturace_automat_nastav('ostry')$$, 'Jen majitel aplikace', '1 servis vypínač nesmí');
select testy.ma_selhat($$select public.jobi_fakturace_tik(null)$$, 'Jen majitel aplikace', '1 servis tik nesmí');
select testy.root();
select testy.rovno(1::bigint, (select count(*) from public.jobi_fakturace_audit where akce = 'automat_rezim' and data ->> 'na' = 'ostry'), '1 zapnutí ostrého režimu v auditu');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 2. Trial → objednávka → první faktura 14 dní před koncem, včasná úhrada
-- ════════════════════════════════════════════════════════════════════════
begin;
update public.jobi_fakturace set udaje_overeny_at = now(), automat = 'ostry' where id;
select testy.servis('a0000000-0000-0000-0000-0000000000a1', 'Trial A', now() + interval '20 days');
select testy.majitel();
select testy.rovno('ihned', public.jobi_predplatne_objednat('a0000000-0000-0000-0000-0000000000a1', 'starter', p_nanecisto => true) ->> 'plan', '2 náhled objednávky');
select testy.rovno('ihned', public.jobi_predplatne_objednat('a0000000-0000-0000-0000-0000000000a1', 'starter') ->> 'plan', '2 závazná objednávka');
select testy.rovno(0::bigint, (select count(*) from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-0000000000a1'), '2 víc než 14 dní před koncem trialu ještě žádná faktura');
select testy.root();
select testy.rovno(0, jsonb_array_length(public.jobi_fakturace_tik(public.jobi_dnes() + 5) -> 'vystaveno'), '2 tik 15 dní před koncem nic');
select testy.rovno(1, jsonb_array_length(public.jobi_fakturace_tik(public.jobi_ts_den(now() + interval '20 days') - 14) -> 'vystaveno'), '2 tik 14 dní před koncem vystaví');
select testy.rovno(0, jsonb_array_length(public.jobi_fakturace_tik(public.jobi_ts_den(now() + interval '20 days') - 14) -> 'vystaveno'), '2 opakovaný tik nic nezdvojí');
select testy.rovno(0, jsonb_array_length(public.jobi_fakturace_tik(public.jobi_ts_den(now() + interval '20 days') - 10) -> 'vystaveno'), '2 další den nic (čeká na úhradu)');
select testy.rovno(1::bigint, (select count(*) from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-0000000000a1'), '2 jediná faktura');
select testy.rovno(true, (select start_po_uhrade and pokryti_od is null and castka = 590 and splatnost = vystaveno + 14 from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-0000000000a1'), '2 první faktura: start po úhradě, 590 Kč, splatnost 14 dní');
select testy.rovno('zkusebni', (select zdroj from public.service_entitlements where service_id = 'a0000000-0000-0000-0000-0000000000a1' and module = 'access'), '2 vystavení samo nic neaktivuje');
select testy.rovno(1::bigint, (select count(*) from public.jobi_faktury_emaily e join public.jobi_faktury f on f.id = e.faktura_id where f.service_id = 'a0000000-0000-0000-0000-0000000000a1' and e.druh = 'faktura' and e.stav = 'ceka'), '2 faktura čeká ve frontě e-mailů');
select testy.rovno(1::bigint, (select count(*) from public.jobi_faktury_polozky p join public.jobi_faktury f on f.id = p.faktura_id where f.service_id = 'a0000000-0000-0000-0000-0000000000a1'), '2 faktura má položku');
-- Včasná úhrada (dnes, před koncem trialu): předplatné začne koncem trialu.
select public.jobi_faktura_nastav_stav((select id from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-0000000000a1'), 'zaplacena');
select testy.rovno(public.jobi_den_ts(public.jobi_ts_den(now() + interval '20 days')), (select pokryti_od from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-0000000000a1'), '2 včas zaplaceno: začátek = konec trialu');
select testy.rovno(public.jobi_den_ts((public.jobi_ts_den(now() + interval '20 days') + interval '1 month')::date), testy.pristup_do('a0000000-0000-0000-0000-0000000000a1'), '2 přístup do konce prvního měsíce');
select testy.rovno(0::bigint, (select count(*) from public.service_entitlements where service_id = 'a0000000-0000-0000-0000-0000000000a1' and module = 'members'), '2 do konce trialu bez limitu členů');
-- Dvojí kliknutí „zaplaceno“ nezapíše druhou platbu.
select public.jobi_faktura_nastav_stav((select id from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-0000000000a1'), 'zaplacena');
select testy.rovno(1::bigint, (select count(*) from public.jobi_platby_prijate where service_id = 'a0000000-0000-0000-0000-0000000000a1'), '2 druhé „zaplaceno“ nic nezapíše');
select testy.rovno(1::bigint, (select count(*) from public.jobi_fakturace_audit where service_id = 'a0000000-0000-0000-0000-0000000000a1' and akce = 'platba_prijata'), '2 potvrzení platby v auditu');
-- Pravidelná faktura: 14 dní před koncem období, navazuje, splatnost 14 dní.
select testy.rovno(1, jsonb_array_length(public.jobi_fakturace_tik((public.jobi_ts_den(now() + interval '20 days') + interval '1 month')::date - 14) -> 'vystaveno'), '2 obnovení 14 dní předem');
select testy.rovno(true, (select not start_po_uhrade and obdobi_od = (public.jobi_ts_den(now() + interval '20 days') + interval '1 month')::date and splatnost = obdobi_od
                            from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-0000000000a1' order by obdobi_od desc limit 1), '2 obnovení navazuje, splatné k začátku období');
select testy.rovno(0, jsonb_array_length(public.jobi_fakturace_tik((public.jobi_ts_den(now() + interval '20 days') + interval '1 month')::date - 14) -> 'vystaveno'), '2 obnovení se nezdvojí');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 3. Pozdní úhrada první faktury: začátek až úhradou; částečná úhrada nic
--    neaktivuje; přeplatek = kredit; nespárovaná platba; zrušení platby
-- ════════════════════════════════════════════════════════════════════════
begin;
update public.jobi_fakturace set udaje_overeny_at = now(), automat = 'ostry' where id;
select testy.servis('b0000000-0000-0000-0000-0000000000b1', 'Pozdě B', now() - interval '3 days');
select testy.majitel();
select public.jobi_predplatne_objednat('b0000000-0000-0000-0000-0000000000b1', 'business');
select testy.rovno(1::bigint, (select count(*) from public.jobi_faktury where service_id = 'b0000000-0000-0000-0000-0000000000b1'), '3 trial skončil: faktura hned při objednávce');
select testy.rovno(false, public.has_entitlement('b0000000-0000-0000-0000-0000000000b1', 'access'), '3 nezaplaceno: bez přístupu');
select testy.root();
select testy.rovno('nesparovana', public.jobi_platba_prijmi(500, public.jobi_dnes(), '999999') ->> 'stav', '3 platba s cizím VS do fronty nespárovaných');
select testy.rovno('sparovana', public.jobi_platba_prijmi(1000, public.jobi_dnes(), (select vs from public.jobi_faktury where service_id = 'b0000000-0000-0000-0000-0000000000b1'), p_klic => 'k1') ->> 'stav', '3 částečná úhrada podle VS');
select testy.rovno(true, public.jobi_platba_prijmi(1000, public.jobi_dnes(), null, p_klic => 'k1') ->> 'opakovani' = 'true', '3 stejný klíč = žádná druhá platba');
select testy.rovno(false, public.has_entitlement('b0000000-0000-0000-0000-0000000000b1', 'access'), '3 nedoplatek nic neaktivuje');
select testy.rovno('vystavena', (select stav from public.jobi_faktury where service_id = 'b0000000-0000-0000-0000-0000000000b1'), '3 nedoplatek: faktura zůstává neuhrazená');
-- Doplatek s přeplatkem 10 Kč → zaplaceno, kredit 10 Kč.
select public.jobi_platba_prijmi(500, public.jobi_dnes(), (select vs from public.jobi_faktury where service_id = 'b0000000-0000-0000-0000-0000000000b1'));
select testy.rovno('zaplacena', (select stav from public.jobi_faktury where service_id = 'b0000000-0000-0000-0000-0000000000b1'), '3 doplaceno');
select testy.rovno(10::numeric, public.jobi_kredit_zustatek('b0000000-0000-0000-0000-0000000000b1'), '3 přeplatek 10 Kč jako kredit');
select testy.rovno(public.jobi_den_ts(public.jobi_dnes()), (select pokryti_od from public.jobi_faktury where service_id = 'b0000000-0000-0000-0000-0000000000b1'), '3 pozdě zaplaceno: začátek dnem úhrady');
select testy.rovno(true, public.has_entitlement('b0000000-0000-0000-0000-0000000000b1', 'tym'), '3 po úhradě Business funkce');
-- Nespárovanou platbu přiřadit jako kredit; vrácení kreditu.
select public.jobi_platba_prirad((select id from public.jobi_platby_prijate where stav = 'nesparovana' and vs = '999999'), null, 'b0000000-0000-0000-0000-0000000000b1');
select testy.rovno(510::numeric, public.jobi_kredit_zustatek('b0000000-0000-0000-0000-0000000000b1'), '3 nespárovaná platba převedena na kredit');
select testy.rovno(10::numeric, public.jobi_kredit_vrat('b0000000-0000-0000-0000-0000000000b1', 500, 'vráceno na účet'), '3 ruční vrácení kreditu');
select testy.ma_selhat($$select public.jobi_kredit_vrat('b0000000-0000-0000-0000-0000000000b1', 50, 'x')$$, 'nejvýš zůstatek', '3 víc než zůstatek vrátit nejde');
-- Zrušení omylem zapsané platby: faktura zpět neuhrazená, přístup pryč.
select public.jobi_platba_zrus((select id from public.jobi_platby_prijate where klic = 'k1'), 'omyl');
select testy.rovno('vystavena', (select stav from public.jobi_faktury where service_id = 'b0000000-0000-0000-0000-0000000000b1'), '3 zrušená platba: znovu neuhrazeno');
select testy.rovno(false, public.has_entitlement('b0000000-0000-0000-0000-0000000000b1', 'access'), '3 zrušená platba: bez přístupu');
select testy.rovno(true, exists (select 1 from public.jobi_platby_prijate where klic = 'k1' and stav = 'zrusena'), '3 platba zůstává v evidenci jako zrušená');
select testy.ma_selhat($$update public.jobi_faktury set castka = 1 where service_id = 'b0000000-0000-0000-0000-0000000000b1'$$, 'zpětně nemění', '3 částka vystavené faktury se nemění');
select testy.ma_selhat($$delete from public.jobi_faktury where service_id = 'b0000000-0000-0000-0000-0000000000b1'$$, 'nelze smazat', '3 fakturu nejde smazat');
select testy.ma_selhat($$update public.jobi_faktury_polozky set castka = 1$$, 'nemění', '3 položky se nemění');
select testy.ma_selhat($$delete from public.jobi_fakturace_audit$$, 'nemění ani nemaže', '3 audit nejde smazat');
select testy.ma_selhat($$select public.jobi_faktura_nastav_stav((select id from public.jobi_faktury where service_id = 'b0000000-0000-0000-0000-0000000000b1'), 'stornovana')$$, 'opravný doklad', '3 částečně uhrazenou fakturu nejde stornovat');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 4. Ochranná lhůta: nezaplacené obnovení dává přístup do splatnosti + 7 dní;
--    nezaplacená první faktura nedává nic
-- ════════════════════════════════════════════════════════════════════════
begin;
update public.jobi_fakturace set udaje_overeny_at = now(), automat = 'ostry' where id;
select testy.servis('c0000000-0000-0000-0000-0000000000c1', 'Lhůta C', null);
insert into public.platby_nastaveni (service_id, tarif, cena_mesicne, aktivni, objednano_at, automat) values ('c0000000-0000-0000-0000-0000000000c1', 'starter', 590, true, now(), true);
select testy.root();
-- První faktura před 35 dny, zaplacená týž den → pokrytí končí za ~4–6 dní.
select public.jobi_fakturace_tik(public.jobi_dnes() - 35);
select public.jobi_platba_prijmi(590, public.jobi_dnes() - 35, (select vs from public.jobi_faktury where service_id = 'c0000000-0000-0000-0000-0000000000c1'));
select testy.rovno(1, jsonb_array_length(public.jobi_fakturace_tik((public.jobi_dnes() - 35 + interval '1 month')::date - 14) -> 'vystaveno'), '4 obnovení vystaveno');
select testy.rovno(
  public.jobi_den_ts((public.jobi_dnes() - 35 + interval '1 month')::date + 8),
  testy.pristup_do('c0000000-0000-0000-0000-0000000000c1'),
  '4 nezaplacené obnovení: přístup do splatnosti + 7 dní');
select public.jobi_faktura_nastav_stav((select id from public.jobi_faktury where service_id = 'c0000000-0000-0000-0000-0000000000c1' order by obdobi_od desc limit 1), 'zaplacena');
select testy.rovno(
  public.jobi_den_ts((public.jobi_dnes() - 35 + interval '2 months')::date),
  testy.pristup_do('c0000000-0000-0000-0000-0000000000c1'),
  '4 zaplacené obnovení: přístup do konce období');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 5. Zrušení předplatného: bez dalších faktur, nezačaté storno, data zůstávají
-- ════════════════════════════════════════════════════════════════════════
begin;
update public.jobi_fakturace set udaje_overeny_at = now(), automat = 'ostry' where id;
select testy.servis('d0000000-0000-0000-0000-0000000000d1', 'Ruší D', null);
insert into public.platby_nastaveni (service_id, tarif, cena_mesicne, aktivni, objednano_at, automat) values ('d0000000-0000-0000-0000-0000000000d1', 'starter', 590, true, now(), true);
select testy.root();
select public.jobi_fakturace_tik(public.jobi_dnes());
select public.jobi_faktura_nastav_stav((select id from public.jobi_faktury where service_id = 'd0000000-0000-0000-0000-0000000000d1'), 'zaplacena');
select public.jobi_fakturace_tik((public.jobi_dnes() + interval '1 month')::date - 14);
select testy.rovno(2::bigint, (select count(*) from public.jobi_faktury where service_id = 'd0000000-0000-0000-0000-0000000000d1' and stav <> 'stornovana'), '5 obnovení vystaveno');
select testy.majitel();
select testy.rovno((public.jobi_dnes() + interval '1 month')::date::text, public.jobi_predplatne_zrusit('d0000000-0000-0000-0000-0000000000d1') ->> 'k', '5 zrušení ke konci zaplaceného období');
select testy.rovno(1::bigint, (select count(*) from public.jobi_faktury where service_id = 'd0000000-0000-0000-0000-0000000000d1' and stav = 'stornovana'), '5 nezaplacené obnovení stornováno');
select testy.root();
select testy.rovno(0, jsonb_array_length(public.jobi_fakturace_tik((public.jobi_dnes() + interval '1 month')::date - 10) -> 'vystaveno'), '5 po zrušení žádná další faktura');
select testy.rovno(true, public.has_entitlement('d0000000-0000-0000-0000-0000000000d1', 'access'), '5 zaplacené období dál platí');
select testy.majitel();
select public.jobi_predplatne_zrusit('d0000000-0000-0000-0000-0000000000d1', false);
select testy.rovno(null::date, (select zruseno_k from public.platby_nastaveni where service_id = 'd0000000-0000-0000-0000-0000000000d1'), '5 zrušení jde odvolat');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 6. Upgrade po zaplacení poměrného doplatku, downgrade od dalšího období
-- ════════════════════════════════════════════════════════════════════════
begin;
update public.jobi_fakturace set udaje_overeny_at = now(), automat = 'ostry' where id;
select testy.servis('e0000000-0000-0000-0000-0000000000e1', 'Mění E', null);
insert into public.platby_nastaveni (service_id, tarif, cena_mesicne, aktivni, objednano_at, automat) values ('e0000000-0000-0000-0000-0000000000e1', 'starter', 590, true, now(), true);
select testy.root();
select public.jobi_fakturace_tik(public.jobi_dnes());
select public.jobi_faktura_nastav_stav((select id from public.jobi_faktury where service_id = 'e0000000-0000-0000-0000-0000000000e1'), 'zaplacena');
select testy.majitel();
select testy.rovno('doplatek', public.jobi_predplatne_objednat('e0000000-0000-0000-0000-0000000000e1', 'business', p_nanecisto => true) ->> 'plan', '6 náhled: upgrade = doplatek');
select testy.rovno(true, (public.jobi_predplatne_objednat('e0000000-0000-0000-0000-0000000000e1', 'business', p_nanecisto => true) ->> 'doplatek')::numeric between 850 and 900, '6 doplatek ≈ (1490 − 590) za zbytek měsíce (podle zbývajícího času, ≤ 1 den rozdíl)');
select public.jobi_predplatne_objednat('e0000000-0000-0000-0000-0000000000e1', 'business');
select testy.rovno('starter', (select tarif from public.platby_nastaveni where service_id = 'e0000000-0000-0000-0000-0000000000e1'), '6 před úhradou doplatku tarif beze změny');
select testy.rovno(false, public.has_entitlement('e0000000-0000-0000-0000-0000000000e1', 'tym'), '6 před úhradou bez Business funkcí');
select testy.ma_selhat($$select public.jobi_predplatne_objednat('e0000000-0000-0000-0000-0000000000e1', 'enterprise')$$, 'doplatek', '6 další změna až po úhradě doplatku');
select testy.root();
select public.jobi_faktura_nastav_stav((select id from public.jobi_faktury where service_id = 'e0000000-0000-0000-0000-0000000000e1' and druh = 'doplatek'), 'zaplacena');
select testy.rovno('business', (select tarif from public.platby_nastaveni where service_id = 'e0000000-0000-0000-0000-0000000000e1'), '6 po úhradě doplatku Business');
select testy.rovno(1490::numeric, (select cena_mesicne from public.platby_nastaveni where service_id = 'e0000000-0000-0000-0000-0000000000e1'), '6 nová cena podle ceníku');
select testy.rovno(true, public.has_entitlement('e0000000-0000-0000-0000-0000000000e1', 'tym'), '6 Business funkce hned po úhradě');
select testy.rovno(0::bigint, (select count(*) from public.service_entitlements where service_id = 'e0000000-0000-0000-0000-0000000000e1' and module = 'members'), '6 bez limitu členů');
-- Downgrade: od dalšího období, bez vratky.
select testy.majitel();
select testy.rovno('od_dalsiho', public.jobi_predplatne_objednat('e0000000-0000-0000-0000-0000000000e1', 'starter') ->> 'plan', '6 downgrade od dalšího období');
select testy.rovno('business', (select tarif from public.platby_nastaveni where service_id = 'e0000000-0000-0000-0000-0000000000e1'), '6 do konce období zůstává Business');
select testy.root();
select public.jobi_fakturace_tik((public.jobi_dnes() + interval '1 month')::date - 14);
select testy.rovno(590::numeric, (select castka from public.jobi_faktury where service_id = 'e0000000-0000-0000-0000-0000000000e1' and druh = 'predplatne' order by obdobi_od desc limit 1), '6 další faktura už za Starter');
select testy.rovno(null::jsonb, (select zmena_dalsi from public.platby_nastaveni where service_id = 'e0000000-0000-0000-0000-0000000000e1'), '6 změna uplatněna');
select testy.rovno(0::numeric, public.jobi_kredit_zustatek('e0000000-0000-0000-0000-0000000000e1'), '6 žádná automatická vratka');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 7. Jednorázové služby: samostatná faktura i bez předplatného, k příští
--    faktuře, interní poznámka skrytá, kombinovaná faktura neblokuje předplatné
-- ════════════════════════════════════════════════════════════════════════
begin;
update public.jobi_fakturace set udaje_overeny_at = now(), automat = 'ostry' where id;
select testy.servis('f0000000-0000-0000-0000-0000000000f1', 'Bez předplatného F', null);
select testy.servis('f0000000-0000-0000-0000-0000000000f2', 'Kombinace G', null);
insert into public.platby_nastaveni (service_id, tarif, cena_mesicne, aktivni, objednano_at, automat) values ('f0000000-0000-0000-0000-0000000000f2', 'starter', 590, true, now(), true);
select testy.root();
select testy.rovno(true, (public.jobi_jednorazove_vystav('f0000000-0000-0000-0000-0000000000f1',
  '[{"nazev":"Migrace dat","mnozstvi":2,"cena":1500},{"nazev":"Školení","popis":"2 hodiny","cena":800}]', p_nanecisto => true) ->> 'castka')::numeric = 3800, '7 náhled: 2 × 1500 + 800');
select testy.rovno(0::bigint, (select count(*) from public.jobi_faktury where service_id = 'f0000000-0000-0000-0000-0000000000f1'), '7 náhled nic nevystaví');
select public.jobi_jednorazove_vystav('f0000000-0000-0000-0000-0000000000f1',
  '[{"nazev":"Migrace dat","mnozstvi":2,"cena":1500},{"nazev":"Školení","popis":"2 hodiny","cena":800}]', 'samostatne', public.jobi_dnes() + 7, 'tajná poznámka');
select testy.rovno(true, (select druh = 'jednorazova' and castka = 3800 and splatnost = public.jobi_dnes() + 7 and naroky is null from public.jobi_faktury where service_id = 'f0000000-0000-0000-0000-0000000000f1'), '7 samostatná faktura bez předplatného, vlastní splatnost, bez nároků');
select testy.rovno(2::bigint, (select count(*) from public.jobi_faktury_polozky p join public.jobi_faktury f on f.id = p.faktura_id where f.service_id = 'f0000000-0000-0000-0000-0000000000f1'), '7 dvě položky');
select testy.ma_selhat($$select public.jobi_jednorazove_vystav('f0000000-0000-0000-0000-0000000000f1', '[{"nazev":"X","cena":100,"dph_rezim":"zakladni"}]')$$, 'neplátce', '7 jiný daňový režim než neplátce nejde');
select testy.ma_selhat($$select public.jobi_jednorazove_vystav('f0000000-0000-0000-0000-0000000000f1', '[{"nazev":"X","cena":100}]', 'k_predplatnemu')$$, 'samostatnou fakturu', '7 bez předplatného nejde k příští faktuře');
select testy.majitel();
set local role authenticated;
select testy.rovno(1::bigint, (select count(*) from public.jobi_faktury where service_id = 'f0000000-0000-0000-0000-0000000000f1'), '7 servis svou fakturu vidí');
select testy.rovno(2::bigint, (select count(*) from public.jobi_faktury_polozky p join public.jobi_faktury f on f.id = p.faktura_id where f.service_id = 'f0000000-0000-0000-0000-0000000000f1'), '7 servis vidí položky');
select testy.rovno(0::bigint, (select count(*) from public.jobi_faktury_interni), '7 servis nevidí interní poznámku');
select testy.rovno(0::bigint, (select count(*) from public.jobi_jednorazove), '7 servis nevidí frontu jednorázových');
select testy.rovno(0::bigint, (select count(*) from public.jobi_platby_prijate), '7 servis nevidí evidenci plateb');
select testy.rovno(0::bigint, (select count(*) from public.jobi_fakturace_audit), '7 servis nevidí audit');
select testy.ma_selhat($$select public.jobi_platba_prijmi(1, public.jobi_dnes(), null)$$, 'Jen majitel', '7 servis platbu nezapíše');
select testy.ma_selhat($$select public.jobi_fakturace_prehled()$$, 'Jen majitel', '7 servis přehled nevidí');
reset role;
select testy.root();
select testy.rovno(1::bigint, (select count(*) from public.jobi_faktury_interni), '7 majitel interní poznámku vidí');
-- K příští faktuře: kombinovaná faktura 590 + 300.
select public.jobi_jednorazove_vystav('f0000000-0000-0000-0000-0000000000f2', '[{"nazev":"Nastavení tiskárny","cena":300}]', 'k_predplatnemu');
select public.jobi_fakturace_tik(public.jobi_dnes());
select testy.rovno(890::numeric, (select castka from public.jobi_faktury where service_id = 'f0000000-0000-0000-0000-0000000000f2'), '7 kombinovaná faktura 590 + 300');
select testy.rovno(590::numeric, (select castka_predplatne from public.jobi_faktury where service_id = 'f0000000-0000-0000-0000-0000000000f2'), '7 část předplatného 590 (bez roční slevy na službu)');
select testy.rovno('vyfakturovano', (select stav from public.jobi_jednorazove where service_id = 'f0000000-0000-0000-0000-0000000000f2'), '7 položka už se nezopakuje');
-- Zaplaceno jen 590: předplatné běží, jednorázová část zůstává dlužná.
select public.jobi_platba_prijmi(590, public.jobi_dnes(), (select vs from public.jobi_faktury where service_id = 'f0000000-0000-0000-0000-0000000000f2'));
select testy.rovno(true, public.has_entitlement('f0000000-0000-0000-0000-0000000000f2', 'access'), '7 zaplacené předplatné platí i bez jednorázové části');
select testy.rovno(300::numeric, (select castka - uhrazeno from public.jobi_faktury where service_id = 'f0000000-0000-0000-0000-0000000000f2'), '7 jednorázová část dál dlužná');
-- MRR jen z předplatného.
select testy.rovno(590::numeric, (public.jobi_fakturace_prehled() ->> 'mrr')::numeric, '7 MRR bez jednorázových služeb');
select testy.rovno(7080::numeric, (public.jobi_fakturace_prehled() ->> 'arr')::numeric, '7 ARR = 12 × MRR');
-- Nezaplacená samostatná jednorázová faktura po splatnosti neblokuje předplatné.
select public.jobi_jednorazove_vystav('f0000000-0000-0000-0000-0000000000f2', '[{"nazev":"Výjezd","cena":500}]', 'samostatne', public.jobi_dnes());
select public.jobi_naroky_prepocitej_vse();
select testy.rovno(true, public.has_entitlement('f0000000-0000-0000-0000-0000000000f2', 'access'), '7 dlužná jednorázová faktura přístup neblokuje');
-- Číselná řada společná a souvislá.
select testy.rovno(true, (select array_agg(poradi order by poradi) = array[1, 2, 3] from public.jobi_faktury), '7 jedna souvislá číselná řada');
-- Dobropis k uhrazené části.
select public.jobi_faktura_dobropis((select id from public.jobi_faktury where service_id = 'f0000000-0000-0000-0000-0000000000f2' and druh = 'predplatne'), 100, 'sleva za výpadek');
select testy.rovno(-100::numeric, (select castka from public.jobi_faktury where druh = 'opravna'), '7 opravný doklad se zápornou částkou');
select testy.rovno(100::numeric, public.jobi_kredit_zustatek('f0000000-0000-0000-0000-0000000000f2'), '7 dobropis jako kredit');
select public.jobi_kredit_pouzij((select id from public.jobi_faktury where service_id = 'f0000000-0000-0000-0000-0000000000f2' and druh = 'predplatne'));
select testy.rovno(200::numeric, (select castka - uhrazeno from public.jobi_faktury where service_id = 'f0000000-0000-0000-0000-0000000000f2' and druh = 'predplatne'), '7 kredit použit na fakturu');
select testy.rovno(0::numeric, public.jobi_kredit_zustatek('f0000000-0000-0000-0000-0000000000f2'), '7 kredit vyčerpán');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 8. Upomínky: −3, +1, +5 dní; bez duplicit; po výpadku jen poslední;
--    po zaplacení se neodešlou
-- ════════════════════════════════════════════════════════════════════════
begin;
update public.jobi_fakturace set udaje_overeny_at = now(), automat = 'ostry' where id;
select testy.servis('a0000000-0000-0000-0000-0000000000a8', 'Upomínky H', null);
insert into public.platby_nastaveni (service_id, tarif, cena_mesicne, aktivni, objednano_at, automat) values ('a0000000-0000-0000-0000-0000000000a8', 'starter', 590, true, now(), true);
select testy.root();
select public.jobi_fakturace_tik(public.jobi_dnes());
select testy.server();
select public.jobi_email_vysledek((select e.id from public.jobi_faktury_emaily e join public.jobi_faktury f on f.id = e.faktura_id where f.service_id = 'a0000000-0000-0000-0000-0000000000a8'), true, 'faktury@example.com');
select testy.root();
select testy.rovno('odeslana', (select stav from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-0000000000a8'), '8 po odeslání stav odeslaná');
select testy.rovno(0, (public.jobi_fakturace_tik(public.jobi_dnes() + 5) ->> 'upominky')::int, '8 dřív než 3 dny před splatností nic');
select testy.rovno(1, (public.jobi_fakturace_tik(public.jobi_dnes() + 11) ->> 'upominky')::int, '8 3 dny před splatností');
select testy.rovno(0, (public.jobi_fakturace_tik(public.jobi_dnes() + 12) ->> 'upominky')::int, '8 bez duplicit');
-- Výpadek: další tik až 6 dní po splatnosti → jen upomínka po 5 dnech, po 1 dni se přeskočí.
select testy.rovno(1, (public.jobi_fakturace_tik(public.jobi_dnes() + 20) ->> 'upominky')::int, '8 po výpadku jedna upomínka');
select testy.rovno('preskoceno', (select e.stav from public.jobi_faktury_emaily e join public.jobi_faktury f on f.id = e.faktura_id where f.service_id = 'a0000000-0000-0000-0000-0000000000a8' and e.druh = 'upominka_1'), '8 zmeškaná upomínka se přeskočí');
-- Odesílání: převzetí, chyba, opakování.
select testy.server();
select testy.rovno(2, jsonb_array_length(public.jobi_emaily_prevezmi(10)), '8 server převezme 2 upomínky');
select testy.rovno(0, jsonb_array_length(public.jobi_emaily_prevezmi(10)), '8 souběžné převzetí nic nezdvojí');
select public.jobi_email_vysledek(e.id, false, null, 'Resend 500') from public.jobi_faktury_emaily e where e.druh = 'upominka_5';
select testy.rovno('chyba', (select stav from public.jobi_faktury_emaily where druh = 'upominka_5'), '8 neúspěšné odeslání = chyba');
select testy.rovno(1, jsonb_array_length(public.jobi_emaily_prevezmi(10)), '8 chyba se zkusí znovu');
select testy.root();
select public.jobi_faktura_nastav_stav((select id from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-0000000000a8'), 'zaplacena');
select public.jobi_fakturace_tik(public.jobi_dnes() + 21);
select testy.rovno(0::bigint, (select count(*) from public.jobi_faktury_emaily where druh like 'upominka%' and stav in ('ceka', 'chyba')), '8 po zaplacení se upomínky neodešlou');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 9. Režimy: interní a testovací bez faktur; vypnutý automat jen žádost;
--    automat vypnutý u servisu = nic
-- ════════════════════════════════════════════════════════════════════════
begin;
update public.jobi_fakturace set udaje_overeny_at = now(), automat = 'ostry' where id;
select testy.servis('a0000000-0000-0000-0000-0000000000a9', 'Interní I', null);
insert into public.platby_nastaveni (service_id, tarif, cena_mesicne, aktivni, objednano_at, automat, rezim) values ('a0000000-0000-0000-0000-0000000000a9', 'business', 1490, true, now(), true, 'interni');
select testy.servis('a0000000-0000-0000-0000-0000000000b9', 'Individuální J', null);
insert into public.platby_nastaveni (service_id, cena_mesicne, aktivni, rezim) values ('a0000000-0000-0000-0000-0000000000b9', 400, true, 'individualni');
select testy.root();
select testy.rovno(0, jsonb_array_length(public.jobi_fakturace_tik(public.jobi_dnes()) -> 'vystaveno'), '9 interní a individuální bez automatu: nic');
select testy.ma_selhat($$select public.jobi_predplatne_vystav('a0000000-0000-0000-0000-0000000000a9')$$, 'bez faktur', '9 interní ani ručně automatickou fakturu nedostane');
select testy.rovno(false, exists (select 1 from jsonb_array_elements(public.jobi_fakturace_nahled() -> 'navrhy') x where x ->> 'serviceId' = 'a0000000-0000-0000-0000-0000000000a9'), '9 interní v náhledu není');
select testy.rovno(true, exists (select 1 from jsonb_array_elements(public.jobi_fakturace_nahled() -> 'navrhy') x where x ->> 'serviceId' = 'a0000000-0000-0000-0000-0000000000b9' and not (x ->> 'automatServisu')::boolean), '9 individuální v náhledu s vypnutým automatem');
select testy.majitel();
select testy.rovno('zadost', public.jobi_predplatne_objednat('a0000000-0000-0000-0000-0000000000b9', 'business') ->> 'plan', '9 individuální servis: jen žádost');
select testy.rovno(400::numeric, (select cena_mesicne from public.platby_nastaveni where service_id = 'a0000000-0000-0000-0000-0000000000b9'), '9 individuální cena zůstává');
-- Automat vypnutý: objednávka se zapíše jako žádost, nic se nevystaví.
update public.jobi_fakturace set automat = 'vypnuto' where id;
select testy.server();
select testy.servis('a0000000-0000-0000-0000-0000000000c9', 'Nový K', now() + interval '3 days');
select testy.majitel();
select testy.rovno('zadost', public.jobi_predplatne_objednat('a0000000-0000-0000-0000-0000000000c9', 'starter') ->> 'plan', '9 vypnutý automat: žádost');
select testy.rovno(true, (select objednano_at is not null and automat from public.platby_nastaveni where service_id = 'a0000000-0000-0000-0000-0000000000c9'), '9 objednávka zapsaná pro pozdější automat');
select testy.root();
select testy.rovno('vypnuto', public.jobi_fakturace_tik(public.jobi_dnes()) ->> 'rezim', '9 vypnutý tik nic nedělá');
select testy.rovno(0::bigint, (select count(*) from public.jobi_faktury), '9 žádná faktura');
-- Náhled první várky ukáže, co by vzniklo.
select testy.rovno(true, exists (select 1 from jsonb_array_elements(public.jobi_fakturace_nahled() -> 'navrhy') x
  where x ->> 'serviceId' = 'a0000000-0000-0000-0000-0000000000c9' and (x ->> 'ok')::boolean and (x ->> 'castka')::numeric = 590), '9 náhled várky obsahuje nový servis');
select testy.rovno(0::bigint, (select count(*) from public.jobi_faktury), '9 náhled nic nevystaví');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 10. Roční předplatné: sleva 15 %, 12 měsíců
-- ════════════════════════════════════════════════════════════════════════
begin;
update public.jobi_fakturace set udaje_overeny_at = now(), automat = 'ostry' where id;
select testy.servis('a0000000-0000-0000-0000-00000000a10a', 'Ročně L', null);
select testy.majitel();
select public.jobi_predplatne_objednat('a0000000-0000-0000-0000-00000000a10a', 'business', 0, 0, array['api'], true);
select testy.rovno(20196::numeric, (select castka from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-00000000a10a'), '10 roční Business + API 20 196 Kč');
select testy.rovno(12, (select mesicu from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-00000000a10a'), '10 na 12 měsíců');
select testy.root();
select public.jobi_faktura_nastav_stav((select id from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-00000000a10a'), 'zaplacena');
select testy.rovno(public.jobi_den_ts((public.jobi_dnes() + interval '12 months')::date), testy.pristup_do('a0000000-0000-0000-0000-00000000a10a'), '10 přístup na rok');
select testy.rovno(1683::numeric, (public.jobi_fakturace_prehled() ->> 'mrr')::numeric, '10 MRR = roční / 12');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 11. Izolace tabulek mimo zápisovou bránu (platby, kredity, jednorázové
--     služby, audit) a dalších tabulek fakturace: servis ani anonym nic
--     nevidí a přímo nic nezapíše; mění je jen funkce fakturace.
-- ════════════════════════════════════════════════════════════════════════
begin;
update public.jobi_fakturace set udaje_overeny_at = now(), automat = 'ostry' where id;
select testy.servis('a0000000-0000-0000-0000-0000000000b1', 'Izolace M', null);
insert into public.platby_nastaveni (service_id, tarif, cena_mesicne, aktivni, objednano_at, automat) values ('a0000000-0000-0000-0000-0000000000b1', 'starter', 590, true, now(), true);
select testy.root();
select public.jobi_jednorazove_vystav('a0000000-0000-0000-0000-0000000000b1', '[{"nazev":"Školení","cena":800}]', 'k_predplatnemu', null, 'interní poznámka');
select public.jobi_predplatne_vystav('a0000000-0000-0000-0000-0000000000b1');
select public.jobi_platba_prijmi(2000, public.jobi_dnes(), (select vs from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-0000000000b1'), null, 'rucne', 'izolace-1');
select public.jobi_jednorazove_vystav('a0000000-0000-0000-0000-0000000000b1', '[{"nazev":"Čeká","cena":100}]', 'k_predplatnemu');
select public.jobi_faktura_interni_poznamka((select id from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-0000000000b1' limit 1), 'jen pro majitele');
select testy.rovno(true, (select count(*) > 0 from public.jobi_kredity where service_id = 'a0000000-0000-0000-0000-0000000000b1')
                     and (select count(*) > 0 from public.jobi_fakturace_audit where service_id = 'a0000000-0000-0000-0000-0000000000b1'), '11 data k servisu existují');


do $$
declare
  v_role text; v_t text; v_n bigint; v_radek jsonb; v_pred bigint;
begin
  foreach v_role in array array['authenticated', 'anon'] loop
    foreach v_t in array array['jobi_jednorazove', 'jobi_platby_prijate', 'jobi_kredity', 'jobi_fakturace_audit',
                               'jobi_platby_alokace', 'jobi_faktury_emaily', 'jobi_faktury_interni', 'jobi_faktury_polozky'] loop
      execute format('select to_jsonb(x) from (select * from public.%I limit 1) x', v_t) into v_radek;
      execute format('select count(*) from public.%I', v_t) into v_pred;
      if v_radek is null then raise exception 'FAIL 11 % nemá testovací řádek', v_t; end if;
      -- Vlastník servisu (nebo anonym) s rolí klienta, jako přes PostgREST.
      perform set_config('request.jwt.claim.sub', case when v_role = 'anon' then '' else '00000000-0000-0000-0000-0000000000d1' end, true);
      perform set_config('request.jwt.claim.role', v_role, true);
      perform set_config('request.jwt.claims', case when v_role = 'anon' then '{"role":"anon"}' else '{"role":"authenticated","sub":"00000000-0000-0000-0000-0000000000d1"}' end, true);
      execute format('set local role %I', v_role);
      begin
        execute format('select count(*) from public.%I', v_t) into v_n;
      exception when insufficient_privilege then v_n := 0;
      end;
      -- Položky vlastních faktur vlastník vidět má (RLS přes fakturu); cizí servis ne – níž.
      if v_n <> 0 and not (v_t = 'jobi_faktury_polozky' and v_role = 'authenticated') then
        raise exception 'FAIL 11 % vidí % řádků v %', v_role, v_n, v_t;
      end if;
      -- Zápis: insert kopie řádku, update, delete, truncate – vše musí selhat oprávněním.
      begin
        execute format('insert into public.%I select * from jsonb_populate_record(null::public.%I, $1)', v_t, v_t)
          using case when v_radek ? 'id' and jsonb_typeof(v_radek -> 'id') = 'string' then jsonb_set(v_radek, '{id}', to_jsonb(gen_random_uuid())) else v_radek - 'id' end;
        raise exception 'FAIL 11 % zapsal do %', v_role, v_t;
      exception when insufficient_privilege then null;
      end;
      begin
        execute format('update public.%I set created_at = created_at', v_t);
        raise exception 'FAIL 11 % smí update v %', v_role, v_t;
      exception when insufficient_privilege or undefined_column then null;
      end;
      begin
        execute format('delete from public.%I', v_t);
        raise exception 'FAIL 11 % smí delete v %', v_role, v_t;
      exception when insufficient_privilege then null;
      end;
      begin
        execute format('truncate public.%I', v_t);
        raise exception 'FAIL 11 % smí truncate v %', v_role, v_t;
      exception when insufficient_privilege then null;
      end;
      reset role;
      execute format('select count(*) from public.%I', v_t) into v_n;
      if v_n <> v_pred then raise exception 'FAIL 11 % změnil počet řádků v %', v_role, v_t; end if;
    end loop;
  end loop;
  raise notice 'ok  11 servis ani anonym nezapisuje do 8 tabulek fakturace (insert/update/delete/truncate) a 7 z nich ani nečte';
end $$;

-- Servis vidí jen své faktury a vlastní souhrn; vlastník jiného servisu nic.
select testy.servis('a0000000-0000-0000-0000-0000000000b2', 'Cizí N', null);
select testy.majitel();
set local role authenticated;
select testy.rovno(true, (select count(*) > 0 from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-0000000000b1'), '11 vlastník vidí své faktury');
select testy.rovno(true, (public.jobi_predplatne_moje('a0000000-0000-0000-0000-0000000000b1') ->> 'kredit')::numeric > 0, '11 vlastník vidí svůj kredit přes funkci');
reset role;
select testy.server();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000d2', 'cizi@example.com') on conflict do nothing;
insert into public.service_memberships (service_id, user_id, role) values ('a0000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000d2', 'owner');
-- Přihlášen vlastník jiného servisu (d2).
select set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d2', true),
       set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-0000-0000-0000000000d2"}', true);
set local role authenticated;
select testy.rovno(0::bigint, (select count(*) from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-0000000000b1'), '11 cizí servis faktury nevidí');
select testy.rovno(0::bigint, (select count(*) from public.jobi_faktury_polozky), '11 cizí servis položky nevidí');
select testy.rovno(null::jsonb, public.jobi_predplatne_moje('a0000000-0000-0000-0000-0000000000b1'), '11 cizí servis souhrn nedostane');
select testy.ma_selhat($$select public.jobi_platba_prijmi(1, current_date, null, null, 'rucne', 'x')$$, 'majitel', '11 servis nezapíše platbu');
select testy.ma_selhat($$select public.jobi_kredit_pouzij((select id from public.jobi_faktury limit 1))$$, 'majitel', '11 servis nepoužije kredit');
reset role;
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 12. Nový komerční servis v ostrém režimu: objedná sám, bez schválení
--     majitelem; faktura → platba podle VS (jako z banky) → nároky tarifu
-- ════════════════════════════════════════════════════════════════════════
begin;
update public.jobi_fakturace set udaje_overeny_at = now(), automat = 'ostry' where id;
select testy.servis('a0000000-0000-0000-0000-0000000000c1', 'Komerční O', now() + interval '5 days');
select testy.majitel();
select testy.rovno('ihned', public.jobi_predplatne_objednat('a0000000-0000-0000-0000-0000000000c1', 'business', 1, 0, array[]::text[], false, 'ucetni@example.com') ->> 'plan', '12 samoobsluha: plán ihned');
select testy.rovno(true, (select rezim = 'standard' and automat and objednano_at is not null and zadost_at is null from public.platby_nastaveni where service_id = 'a0000000-0000-0000-0000-0000000000c1'), '12 žádná žádost čekající na majitele, automat zapnutý');
select testy.root();
select testy.rovno(1::bigint, (select count(*) from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-0000000000c1'), '12 méně než 14 dní do konce trialu → faktura hned');
select testy.rovno(true, (select f.castka = public.jobi_predplatne_cena('business', 1, 0, '{}', '{}') and f.email = 'ucetni@example.com' and f.automat
                            from public.jobi_faktury f where service_id = 'a0000000-0000-0000-0000-0000000000c1'), '12 částka podle ceníku vč. pobočky, fakturační e-mail');
select testy.rovno(1::bigint, (select count(*) from public.jobi_faktury_emaily e join public.jobi_faktury f on f.id = e.faktura_id where f.service_id = 'a0000000-0000-0000-0000-0000000000c1' and e.druh = 'faktura'), '12 faktura ve frontě k odeslání');
select testy.rovno(false, exists (select 1 from public.service_entitlements where service_id = 'a0000000-0000-0000-0000-0000000000c1' and zdroj = 'faktura'), '12 před úhradou žádné placené nároky');
-- Částečná platba podle VS (zdroj banka, bankovní id) → nic neaktivuje.
select testy.server();
select testy.rovno('sparovana', public.jobi_platba_prijmi(500, public.jobi_dnes(), (select vs from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-0000000000c1'), null, 'banka', null, '19-123/0800', 'Jobi', 'TX-1') ->> 'stav', '12 bankovní platba podle VS spárována');
select testy.rovno('sparovana', public.jobi_platba_prijmi(500, public.jobi_dnes(), (select vs from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-0000000000c1'), null, 'banka', null, '19-123/0800', 'Jobi', 'TX-1') ->> 'stav', '12 opakovaný import téže transakce');
select testy.rovno(1::bigint, (select count(*) from public.jobi_platby_prijate where bankovni_id = 'TX-1'), '12 bankovní transakce jen jednou');
select testy.rovno(false, exists (select 1 from public.service_entitlements where service_id = 'a0000000-0000-0000-0000-0000000000c1' and zdroj = 'faktura'), '12 částečná úhrada nic neaktivuje');
-- Doplacení zbytku → včas → navazuje na trial, nároky Business (pobočky).
select public.jobi_platba_prijmi((select castka - uhrazeno from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-0000000000c1'), public.jobi_dnes(),
  (select vs from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-0000000000c1'), null, 'banka', null, null, null, 'TX-2');
select testy.root();
select testy.rovno('zaplacena', (select stav from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-0000000000c1'), '12 doplacením zaplaceno');
select testy.rovno(public.jobi_den_ts((public.jobi_ts_den(now() + interval '5 days') + interval '1 month')::date), testy.pristup_do('a0000000-0000-0000-0000-0000000000c1'), '12 přístup do konce měsíce po trialu');
select testy.rovno(true, exists (select 1 from public.service_entitlements where service_id = 'a0000000-0000-0000-0000-0000000000c1' and module = 'branches' and zdroj = 'faktura' and active), '12 nárok Business (pobočky) z faktury');
select testy.rovno(true, (select count(*) = 2 from public.jobi_fakturace_audit where service_id = 'a0000000-0000-0000-0000-0000000000c1' and akce = 'platba_prijata'), '12 obě platby v auditu');
rollback;

-- ════════════════════════════════════════════════════════════════════════
-- 13. Kredit se automaticky odečte z příští faktury předplatného
-- ════════════════════════════════════════════════════════════════════════
begin;
update public.jobi_fakturace set udaje_overeny_at = now(), automat = 'ostry' where id;
select testy.servis('a0000000-0000-0000-0000-0000000000d3', 'Kredit P', null);
insert into public.platby_nastaveni (service_id, tarif, cena_mesicne, aktivni, objednano_at, automat) values ('a0000000-0000-0000-0000-0000000000d3', 'starter', 590, true, now(), true);
select testy.root();
select public.jobi_fakturace_tik(public.jobi_dnes());
-- Přeplatek 100 Kč na první faktuře.
select public.jobi_platba_prijmi(690, public.jobi_dnes(), f.vs, f.id, 'rucne', 'kredit-1') from public.jobi_faktury f where f.service_id = 'a0000000-0000-0000-0000-0000000000d3';
select testy.rovno(100::numeric, public.jobi_kredit_zustatek('a0000000-0000-0000-0000-0000000000d3'), '13 přeplatek 100 Kč v kreditu');
select public.jobi_fakturace_tik((public.jobi_dnes() + interval '1 month')::date - 14);
select testy.rovno(true, (select uhrazeno = 100 and castka = 590 and stav <> 'zaplacena' from public.jobi_faktury
                            where service_id = 'a0000000-0000-0000-0000-0000000000d3' order by obdobi_od desc limit 1), '13 obnovení: kredit 100 Kč odečten, zbývá 490');
select testy.rovno(0::numeric, public.jobi_kredit_zustatek('a0000000-0000-0000-0000-0000000000d3'), '13 kredit vyčerpán');
select testy.rovno(1::bigint, (select count(*) from public.jobi_fakturace_audit where service_id = 'a0000000-0000-0000-0000-0000000000d3' and akce = 'kredit_pouzit'), '13 započtení v auditu');
-- Kredit pokryje celé další období → faktura rovnou zaplacená, bez upomínek.
select public.jobi_platba_prijmi(490 + 600, public.jobi_dnes(), f.vs, f.id, 'rucne', 'kredit-2')
  from public.jobi_faktury f where f.service_id = 'a0000000-0000-0000-0000-0000000000d3' and f.stav <> 'zaplacena';
select public.jobi_fakturace_tik((public.jobi_dnes() + interval '2 months')::date - 14);
select testy.rovno('zaplacena', (select stav from public.jobi_faktury where service_id = 'a0000000-0000-0000-0000-0000000000d3' order by obdobi_od desc limit 1), '13 kredit pokryl celé období');
select testy.rovno(10::numeric, public.jobi_kredit_zustatek('a0000000-0000-0000-0000-0000000000d3'), '13 zbytek kreditu zůstává');
select public.jobi_fakturace_tik((public.jobi_dnes() + interval '2 months')::date + 2);
select testy.rovno(0::bigint, (select count(*) from public.jobi_faktury_emaily e join public.jobi_faktury f on f.id = e.faktura_id
  where f.service_id = 'a0000000-0000-0000-0000-0000000000d3' and e.druh like 'upominka%' and e.stav = 'ceka'), '13 zaplacená kreditem: žádná upomínka');
rollback;

\echo 'fakturace_automat: vše prošlo'
