-- =====================================================================
-- Syntetická data pro měření výkonu Owner 2.0 (bod 34, jobi-interni:docs/OWNER_2_VYKON.md)
-- =====================================================================
-- Pouští se JEN do zahozitelné databáze z scripts/owner-vykon/db.sh
-- (vlastní cluster, port 55447). Nikdy ne do sdíleného Supabase ani produkce.
--
--   psql -v n=300 -f scripts/owner-vykon/data.sql
--
-- :n = počet servisů. Ostatní tabulky rostou úměrně (viz docs, tabulka
-- „Objem dat“). Triggery a FK se při plnění vypínají
-- (session_replication_role = replica) – jinak by 1 000 000 zakázek trvalo
-- desítky minut kvůli historii, bráně zápisu a kontrolám oprávnění. Kontroly
-- CHECK a unikátní indexy platí dál, takže data odpovídají schématu.
-- Deterministické (setseed), aby šla měření opakovat.
-- =====================================================================
\set ON_ERROR_STOP 1
set session_replication_role = replica;
select setseed(0.34);

-- Servis i: id z md5, aby šly navazující tabulky spojovat bez joinů na pořadí.
create temp table _s as
select i,
       (md5('servis' || i))::uuid as id,
       now() - ((40 + (i * 37) % 1000) || ' days')::interval as zalozen,
       100 + (i * 7919) % 1901 as zakazek          -- 100–2000, průměr ~1 050
  from generate_series(1, :n) i;

insert into auth.users (id, email, created_at)
select public.root_owner_id(), 'root@vykon.test', now() - interval '3 years'
 where not exists (select 1 from auth.users where id = public.root_owner_id());

insert into auth.users (id, email, created_at)
select (md5('clen' || s.i || '-' || k))::uuid, 'clen' || s.i || '-' || k || '@vykon.test', s.zalozen
  from _s s, generate_series(1, 3) k;

insert into public.services (id, name, created_at, active)
select id, 'Servis ' || i, zalozen, i % 17 <> 0 from _s;

insert into public.branches (id, service_id, name, is_default, created_at)
select (md5('pobocka' || i))::uuid, id, 'Hlavní', true, zalozen from _s;

insert into public.service_memberships (service_id, user_id, role, created_at)
select s.id, (md5('clen' || s.i || '-' || k))::uuid,
       case k when 1 then 'owner' when 2 then 'admin' else 'member' end, s.zalozen
  from _s s, generate_series(1, 3) k;

insert into public.service_statuses (service_id, key, label, order_index, is_final)
select s.id, st.key, st.label, st.o, st.f
  from _s s, (values ('new','Nová',0,false),('wip','V opravě',1,false),('done','Hotovo',2,true)) st(key,label,o,f);

insert into public.service_settings (service_id, config) select id, '{}'::jsonb from _s;

insert into public.service_entitlements (service_id, module, active, zdroj, created_at)
select s.id, m, (s.i + length(m)) % 5 <> 0, 'rucne', s.zalozen
  from _s s, unnest(array['sms','web','api','ucetni','pobocky']) m
 where (s.i + length(m)) % 3 <> 0;

insert into public.onboarding_kroky (service_id, krok, hotovo_at)
select s.id, k, s.zalozen + (o || ' hours')::interval
  from _s s, unnest(array['firma','zkratka','kontakt','zakazka','tym','jobidocs']) with ordinality u(k, o)
 where (s.i + o) % 4 <> 0;

insert into public.clen_aktivita (service_id, user_id, den, platforma, verze)
select s.id, (md5('clen' || s.i || '-' || k))::uuid, (now() - ((s.i * k) % 60 || ' days')::interval)::date,
       (array['web','macos','windows','ios'])[1 + (s.i + k) % 4], '2.' || (s.i % 9) || '.0'
  from _s s, generate_series(1, 3) k;

-- ── Zakázky (~1 050 na servis) + historie + portál ───────────────────
-- Stáří vychýlené k současnosti (power 1.6 přes ≤ 3 roky), 85 % dokončených.
create temp table _t as
select s.id as service_id, s.i, z,
       (md5('zak' || s.i || '-' || z))::uuid as id,
       now() - (power(random(), 1.6) * least(1095, extract(day from now() - s.zalozen))) * interval '1 day' as created_at,
       random() as r
  from _s s, generate_series(1, s.zakazek) z;

insert into public.tickets (id, service_id, title, status, code, created_at, updated_at, completed_at,
                            deleted_at, ukazka, branch_id, customer_name, device_fields, estimated_price)
select t.id, t.service_id, 'Oprava ' || t.z,
       case when t.r < 0.85 then 'done' when t.r < 0.95 then 'wip' else 'new' end,
       'Z' || t.z, t.created_at, t.created_at,
       case when t.r < 0.85 then least(now(), t.created_at + (t.r * 12) * interval '1 day') end,
       case when t.z % 97 = 0 then t.created_at + interval '1 day' end,
       t.z = 1, (md5('pobocka' || t.i))::uuid,
       case when t.z = 1 then null else 'Zákazník ' || t.z end, '{}'::jsonb, 500 + (t.z % 50) * 100
  from _t t;

insert into public.ticket_history (ticket_id, service_id, action, changed_by, created_at)
select t.id, t.service_id, 'created', (md5('clen' || t.i || '-' || (1 + t.z % 3)))::uuid, t.created_at from _t t
union all
select t.id, t.service_id, 'updated', (md5('clen' || t.i || '-' || (1 + (t.z + 1) % 3)))::uuid,
       least(now(), t.created_at + (t.r * 12) * interval '1 day')
  from _t t where t.r < 0.85;

insert into public.ticket_portal_events (ticket_id, service_id, type, created_at)
select t.id, t.service_id, (array['opened','opened','quote_approved','signed'])[1 + t.z % 4], t.created_at + interval '2 hours'
  from _t t where t.z % 5 = 0;

insert into public.ticket_work_sessions (service_id, ticket_id, user_id, started_at, ended_at)
select t.service_id, t.id, (md5('clen' || t.i || '-1'))::uuid, t.created_at + interval '1 hour', t.created_at + interval '2 hours'
  from _t t where t.z % 7 = 0;

-- ── SMS: 40 konverzací × 8 zpráv u dvou třetin servisů ───────────────
insert into public.sms_conversations (id, service_id, customer_phone, created_at)
select (md5('konv' || s.i || '-' || c))::uuid, s.id, '+420' || lpad((s.i * 1000 + c)::text, 9, '0'), s.zalozen
  from _s s, generate_series(1, 40) c where s.i % 3 <> 1;

insert into public.sms_messages (conversation_id, direction, body, sent_at, status)
select (md5('konv' || s.i || '-' || c))::uuid, case when m % 3 = 0 then 'inbound' else 'outbound' end,
       'Zpráva ' || m, now() - ((s.i + c * 7 + m * 13) % 365) * interval '1 day',
       case when m % 11 = 0 then 'failed' else 'delivered' end
  from _s s, generate_series(1, 40) c, generate_series(1, 8) m where s.i % 3 <> 1;

insert into public.uloziste_spotreba (den, service_id, bucket, souboru, bajtu)
select (now() - d * interval '1 day')::date, s.id, 'ticket-photos', s.zakazek * 2, s.zakazek::bigint * 3400000
  from _s s, generate_series(0, 29) d;

-- ── Technické události: 150 chyb na servis za 90 dní + globální ─────
insert into public.error_logs (service_id, user_id, code, message, source, app_version, platform, created_at, context)
select s.id, (md5('clen' || s.i || '-1'))::uuid, 'E' || (e % 23), 'Chyba ' || (e % 23), 'app',
       '2.' || (e % 9) || '.0', (array['web','macos','windows','ios'])[1 + e % 4],
       now() - ((s.i * 31 + e * 17) % 2160) * interval '1 hour', '{}'::jsonb
  from _s s, generate_series(1, 150) e;
insert into public.error_logs (code, message, source, app_version, platform, created_at, context)
select 'G' || (e % 11), 'Globální chyba', 'edge', '2.1.0', 'web', now() - (e % 2160) * interval '1 hour', '{}'::jsonb
  from generate_series(1, greatest(500, :n * 5)) e;

-- ── Peníze: platby 24 měsíců, ceny, nastavení, faktury, náklady ─────
insert into public.platby_nastaveni (service_id, cena_mesicne, den_platby, aktivni, tarif, rezim, poradi, rocne)
select id, (array[490, 990, 1990])[1 + i % 3], 1 + i % 28, i % 17 <> 0,
       (array['starter','business','enterprise'])[1 + i % 3], case when i % 50 = 0 then 'interni' else 'standard' end, i, i % 9 = 0
  from _s;

insert into public.platby_ceny (service_id, platne_od, zdroj, cena_mesicne, tarif, aktivni, rezim)
select s.id, s.zalozen + (k * 200) * interval '1 day', case k when 0 then 'zavedeni' else 'zmena' end,
       (array[490, 990, 1990])[1 + (s.i + k) % 3], (array['starter','business','enterprise'])[1 + (s.i + k) % 3], true, 'standard'
  from _s s, generate_series(0, 2) k;

insert into public.platby (service_id, obdobi, castka, zaplaceno_at)
select s.id, to_char(date_trunc('month', now()) - m * interval '1 month', 'YYYY-MM'), (array[490, 990, 1990])[1 + s.i % 3],
       date_trunc('month', now()) - m * interval '1 month' + interval '5 days'
  from _s s, generate_series(1, 24) m
 where date_trunc('month', now()) - m * interval '1 month' >= date_trunc('month', s.zalozen);

insert into public.jobi_faktury (id, cislo, rok, poradi, vs, service_id, obdobi, tarif, popis, castka, odberatel, dodavatel, ucet,
                                 vystaveno, splatnost, stav, zaplaceno, druh, obdobi_od, obdobi_do, mesicu, uhrazeno)
select (md5('fa' || s.i || '-' || m))::uuid, 'V' || (s.i * 100 + m), 2000 + s.i, m, (s.i * 100 + m)::text, s.id,
       to_char(date_trunc('month', now()) - m * interval '1 month', 'YYYY-MM'), 'business', 'Předplatné',
       (array[490, 990, 1990])[1 + s.i % 3], '{}'::jsonb, '{}'::jsonb, '123/0100',
       (date_trunc('month', now()) - m * interval '1 month')::date, (date_trunc('month', now()) - m * interval '1 month' + interval '14 days')::date,
       case when m = 0 then 'odeslana' else 'zaplacena' end,
       case when m > 0 then (date_trunc('month', now()) - m * interval '1 month' + interval '5 days')::date end,
       'predplatne', (date_trunc('month', now()) - m * interval '1 month')::date,
       (date_trunc('month', now()) - (m - 1) * interval '1 month' - interval '1 day')::date, 1,
       case when m > 0 then (array[490, 990, 1990])[1 + s.i % 3] else 0 end
  from _s s, generate_series(0, 23) m;

insert into public.jobi_faktury_polozky (faktura_id, poradi, druh, nazev, mnozstvi, cena_jednotkova, castka, dph_rezim)
select (md5('fa' || s.i || '-' || m))::uuid, 1, case when m % 6 = 0 then 'jednorazova' else 'predplatne' end, 'Položka',
       1, (array[490, 990, 1990])[1 + s.i % 3], (array[490, 990, 1990])[1 + s.i % 3], 'neplatce'
  from _s s, generate_series(0, 23) m;

insert into public.naklady (kategorie_id, nazev, druh, stav, castka, mena, castka_czk, uhrazeno, obdobi_od, obdobi_do, service_id, dph_rezim)
select (select id from public.naklady_kategorie order by poradi limit 1 offset (k % 5)), 'Náklad ' || k, 'jednorazovy',
       case when k % 10 = 0 then 'k_uhrade' else 'uhrazeny' end, 100 + k % 5000, 'CZK', 100 + k % 5000,
       case when k % 10 <> 0 then (now() - (k % 1095) * interval '1 day')::date end,
       (now() - (k % 1095) * interval '1 day')::date, (now() - (k % 1095) * interval '1 day')::date,
       case when k % 3 = 0 then (md5('servis' || (1 + k % :n)))::uuid end, 'bez_dph'
  from generate_series(1, 3000 + :n * 3) k;

-- ── Provize: každý 10. servis, 1 položka na dokončenou zakázku ──────
insert into public.provize_nastaveni (service_id, zapnuto, sazba, statusy, od)
select id, true, 0.1, array['done'], (now() - interval '3 years')::date from _s where i % 10 = 0;

insert into public.provize_vyuctovani (id, service_id, oznaceni, pocet, soucet_zaklad, soucet_provize, created_at, vyplaceno_at)
overriding system value
select s.i * 100 + m, s.id, to_char(now() - m * interval '1 month', 'YYYY-MM'), 50, 50000, 5000,
       now() - m * interval '1 month', case when m > 1 then now() - m * interval '1 month' + interval '10 days' end
  from _s s, generate_series(1, 24) m where s.i % 10 = 0;

insert into public.provize_polozky (service_id, ticket_id, zakazka_kod, poradi, zaklad, sazba, provize, status, zapsano_at, vyuctovani_id)
select t.service_id, t.id, 'Z' || t.z, 0, 1000, 0.1, 100, 'done', t.created_at,
       case when t.created_at < now() - interval '1 month'
            then t.i * 100 + least(24, greatest(1, (extract(epoch from now() - t.created_at) / 2629800)::int)) end
  from _t t where t.i % 10 = 0 and t.r < 0.85;

-- ── CRM a audit ──────────────────────────────────────────────────────
insert into public.crm_zakaznici (service_id, vztah, zdroj, prvni_kontakt, zacatek_spoluprace, posledni_kontakt)
select id, (array['novy','onboarding','aktivni','rozvoj','riziko'])[1 + i % 5], 'web', zalozen::date, zalozen::date,
       (now() - (i % 90) * interval '1 day')::date from _s;

insert into public.crm_zajemci (id, nazev, ico, mesto, faze, zdroj, hodnota_mesicne, service_id, created_at, updated_at, archivovano_at)
select (md5('zaj' || k))::uuid, 'Zájemce ' || k, lpad((10000000 + k)::text, 8, '0'), 'Praha',
       (array['novy','kontaktovano','prezentace','rozhodovani','zkusebni','neuspesna'])[1 + k % 6], 'web', 990,
       null, now() - (k % 700) * interval '1 day', now() - (k % 300) * interval '1 day',
       case when k % 7 = 0 then now() - interval '10 days' end
  from generate_series(1, :n * 3) k;

insert into public.crm_kontakty (service_id, zajemce_id, jmeno, email, telefon, hlavni)
select (md5('servis' || (1 + k % :n)))::uuid, null, 'Kontakt ' || k, 'k' || k || '@vykon.test', '+420600000000', k <= :n
  from generate_series(1, :n * 2) k
union all
select null, (md5('zaj' || k))::uuid, 'Kontakt Z' || k, null, null, true from generate_series(1, :n * 3) k;

insert into public.crm_poznamky (service_id, zajemce_id, typ, text, created_at)
select case when k % 3 <> 0 then (md5('servis' || (1 + k % :n)))::uuid end,
       case when k % 3 = 0 then (md5('zaj' || (1 + k % (:n * 3))))::uuid end,
       (array['poznamka','telefonat','schuzka','pozadavek','technicky_problem','nabidka'])[1 + k % 6], 'Poznámka ' || k,
       now() - (k % 400) * interval '1 day'
  from generate_series(1, :n * 10) k;

insert into public.crm_ukoly (nazev, termin, priorita, stav, service_id, dokonceno_at, created_at)
select 'Úkol ' || k, (now() + ((k % 60) - 30) * interval '1 day')::date, (array['nizka','normalni','vysoka'])[1 + k % 3],
       (array['otevreny','rozpracovany','hotovo','zruseno'])[1 + k % 4], (md5('servis' || (1 + k % :n)))::uuid,
       case when k % 4 = 2 then now() - (k % 200) * interval '1 day' end, now() - (k % 300) * interval '1 day'
  from generate_series(1, :n * 3) k;

insert into public.crm_prilezitosti (nazev, typ, stav, mrr_navyseni, service_id, created_at)
select 'Příležitost ' || k, (array['tarif','modul','pobocky','sms'])[1 + k % 4],
       (array['otevrena','nabidnuto','vyhrana','prohrana'])[1 + k % 4],
       500, (md5('servis' || (1 + k % :n)))::uuid, now() - (k % 300) * interval '1 day'
  from generate_series(1, :n) k;

insert into public.owner_audit (at, service_id, entita, akce, puvodni, nove)
select now() - (k % 700) * interval '1 day' - (k % 24) * interval '1 hour', (md5('servis' || (1 + k % :n)))::uuid,
       (array['platby_nastaveni','crm_zakaznik','service_entitlements','platba'])[1 + k % 4],
       (array['zmena','zalozeni','zruseni'])[1 + k % 3], '{"a":1}'::jsonb, '{"a":2}'::jsonb
  from generate_series(1, :n * 30) k;

-- ── Feedback ─────────────────────────────────────────────────────────
insert into public.feedback_pozadavky (id, typ, nazev, priorita, stav, prijato, created_at)
select (md5('fb' || k))::uuid, (array['funkce','chyba','ux','obchod','integrace','cena'])[1 + k % 6], 'Požadavek ' || k,
       (array['nizka','stredni','vysoka','kriticka'])[1 + k % 4],
       (array['novy','posuzuje_se','planovano','ve_vyvoji','hotovo','zamitnuto'])[1 + k % 6],
       (now() - (k % 500) * interval '1 day')::date, now() - (k % 500) * interval '1 day'
  from generate_series(1, greatest(50, :n / 2)) k;

insert into public.feedback_zdroje (pozadavek_id, service_id, kanal, prijato)
select (md5('fb' || (1 + k % greatest(50, :n / 2))))::uuid, (md5('servis' || (1 + k % :n)))::uuid,
       (array['email','telefon','chat','osobne','aplikace'])[1 + k % 5], (now() - (k % 500) * interval '1 day')::date
  from generate_series(1, :n * 2) k;

set session_replication_role = origin;
vacuum analyze;
