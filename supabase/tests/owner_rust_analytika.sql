-- Testy agregací růstu a produktové analytiky (migrace 20261224100000_owner_rust_analytika.sql).
-- Jen LOKÁLNÍ databáze, vše v transakci s ROLLBACK:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/owner_rust_analytika.sql
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null
begin;
create schema if not exists testy;
create or replace function testy.ma_selhat(p_sql text, p_vzor text, p_popis text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then
    if sqlerrm not ilike '%' || p_vzor || '%' then raise exception 'FAIL %: čekal jsem „%“, přišla „%“', p_popis, p_vzor, sqlerrm; end if;
    raise notice 'ok  %', p_popis; return; end;
  raise exception 'FAIL %: mělo selhat, prošlo.', p_popis;
end $$;
create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text) returns void language plpgsql as $$
begin if p_ma is distinct from p_je then raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je; end if; raise notice 'ok  %', p_popis; end $$;
create or replace function testy.jako(p uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true); end $$;
grant usage on schema testy to authenticated, anon; grant execute on all functions in schema testy to authenticated, anon;

-- ── Data ───────────────────────────────────────────────────────────────────
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1', 'root@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'vlastnik@test.local'), ('00000000-0000-0000-0000-0000000000c1', 'clen@test.local') on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1') on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name, created_at) values
 ('dddddddd-0000-0000-0000-000000000001', 'Růst A', now() - interval '200 days'),
 ('dddddddd-0000-0000-0000-000000000002', 'Růst B (prázdný)', now() - interval '10 days');
insert into public.service_memberships (service_id, user_id, role) values
 ('dddddddd-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000b1', 'owner'),
 ('dddddddd-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'member');
insert into public.service_statuses (service_id, key, label) values ('dddddddd-0000-0000-0000-000000000001', 'prijato', 'Přijato');

-- 10 dnů se zakázkou za sebou před 100 dny (pravidelné používání), dvě zakázky dnes, ukázková a smazaná.
insert into public.tickets (service_id, status, created_at, completed_at, ukazka, deleted_at)
select 'dddddddd-0000-0000-0000-000000000001', 'prijato', now() - make_interval(days => 100 + g), now() - make_interval(days => 99 + g), false, null
  from generate_series(0, 9) g;
insert into public.tickets (service_id, status, created_at, completed_at, ukazka, deleted_at) values
 ('dddddddd-0000-0000-0000-000000000001', 'prijato', now() - interval '1 hour', null, false, null),
 ('dddddddd-0000-0000-0000-000000000001', 'prijato', now() - interval '2 hours', now() - interval '1 hour', false, null),
 ('dddddddd-0000-0000-0000-000000000001', 'prijato', now() - interval '3 hours', null, true, null),
 ('dddddddd-0000-0000-0000-000000000001', 'prijato', now() - interval '4 hours', null, false, now());
insert into public.ticket_history (ticket_id, service_id, created_at, changed_by, action)
select t.id, t.service_id, x.c, x.u::uuid, 'updated'
  from (select id, service_id from public.tickets where service_id = 'dddddddd-0000-0000-0000-000000000001' and ukazka = false and deleted_at is null limit 1) t,
       (values (now() - interval '1 hour', '00000000-0000-0000-0000-0000000000a1'),
               (now() - interval '1 hour', '00000000-0000-0000-0000-0000000000c1'),
               (now() - interval '2 hours', '00000000-0000-0000-0000-0000000000b1')) x(c, u);
insert into public.platby (service_id, obdobi, castka) values ('dddddddd-0000-0000-0000-000000000001', '2026-06', 490);
insert into public.error_logs (service_id, code, message, created_at) values
 ('dddddddd-0000-0000-0000-000000000001', 'test.rust', 'x', now() - interval '1 hour'),
 ('dddddddd-0000-0000-0000-000000000001', 'test.rust', 'x', now() - interval '2 hours');

-- ── Oprávnění ──────────────────────────────────────────────────────────────
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000b1');
select testy.ma_selhat($$select * from public.rust_tydenni_rady(8)$$, 'Jen majitel', 'vlastník servisu: týdenní řady odmítnuty');
select testy.ma_selhat($$select * from public.rust_milniky_servisu()$$, 'Jen majitel', 'vlastník servisu: milníky odmítnuty');
select testy.ma_selhat($$select * from public.rust_chyby_obdobi(now() - interval '1 day', now())$$, 'Jen majitel', 'vlastník servisu: chyby odmítnuty');
select testy.ma_selhat($$select * from public._rust_udalosti_funkci(null, now(), null)$$, 'permission denied', 'interní funkce nejde volat');
reset role; set local role anon;
select testy.ma_selhat($$select * from public.rust_aktivita_obdobi(now() - interval '1 day', now())$$, 'permission denied', 'anon bez práva');
select testy.ma_selhat($$select * from public.rust_pouziti_obdobi(null, null)$$, 'permission denied', 'anon bez práva (využití)');
reset role;
select testy.rovno(
  (select bool_and(p.prosecdef and p.proconfig @> array['search_path=public'] and not has_function_privilege('anon', p.oid, 'execute'))
     from pg_proc p where p.proname in ('rust_tydenni_rady', 'rust_aktivita_obdobi', 'rust_pouziti_obdobi', 'rust_adopce_mesicne', 'rust_milniky_servisu', 'rust_chyby_obdobi')),
  true, 'security definer, pevný search_path, anon nemá execute');

-- ── Výsledky (majitel Jobi) ────────────────────────────────────────────────
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');
select testy.rovno((select zalozene[cardinality(zalozene)] from public.rust_tydenni_rady(20, array['dddddddd-0000-0000-0000-000000000001'::uuid])), 2, 'týdenní řada: poslední týden = dnešní 2 zakázky (bez ukázkové a smazané)');
select testy.rovno((select cardinality(zalozene) from public.rust_tydenni_rady(20, array['dddddddd-0000-0000-0000-000000000001'::uuid])), 20, 'týdenní řada má požadovaný počet týdnů');
select testy.rovno((select (select sum(x) from unnest(zalozene) x)::int from public.rust_tydenni_rady(20, array['dddddddd-0000-0000-0000-000000000001'::uuid])), 12, 'týdenní řada: součet všech zakázek');
select testy.rovno((select aktivni_dny[cardinality(aktivni_dny)] from public.rust_tydenni_rady(20, array['dddddddd-0000-0000-0000-000000000001'::uuid])),
  -- Stejně jako funkce: jen poslední týden a „is distinct from“ (záznamy triggeru bez autora se počítají) –
  -- s „<>“ a bez omezení na týden test kolem půlnoci padal (historie z triggeru je už z dalšího dne).
  (select count(distinct (created_at at time zone 'Europe/Prague')::date)::int from public.ticket_history where service_id = 'dddddddd-0000-0000-0000-000000000001' and changed_by is distinct from '00000000-0000-0000-0000-0000000000a1'
      and (created_at at time zone 'Europe/Prague')::date > (now() at time zone 'Europe/Prague')::date - 7),
  'aktivní dny bez úkonů majitele Jobi');
select testy.rovno((select count(*)::int from public.rust_tydenni_rady(20, array['dddddddd-0000-0000-0000-000000000002'::uuid])), 0, 'prázdný servis nemá řádek (klient doplní nuly)');
select testy.ma_selhat($$select * from public.rust_tydenni_rady(0)$$, '1 až 110', 'neplatný počet týdnů');

select testy.rovno((select row(zalozene, dokoncene, aktivni_clenove)::text from public.rust_aktivita_obdobi(now() - interval '1 day', now(), array['dddddddd-0000-0000-0000-000000000001'::uuid])), '(2,1,2)', 'aktivita za den: založené, dokončené, členové bez majitele');
select testy.rovno(
  (select zalozene from public.rust_aktivita_obdobi(now() - interval '30 days', now(), array['dddddddd-0000-0000-0000-000000000001'::uuid])),
  (select sum(value::int)::int from jsonb_each_text(public.owner_denni_rada('dddddddd-0000-0000-0000-000000000001', now() - interval '30 days', now()) -> 'zalozene')),
  'aktivita za období = součet owner_denni_rada (stejná metodika)');
select testy.rovno(
  (select aktivni_clenove from public.rust_aktivita_obdobi(now() - interval '30 days', now(), array['dddddddd-0000-0000-0000-000000000001'::uuid])),
  (public.owner_denni_rada('dddddddd-0000-0000-0000-000000000001', now() - interval '30 days', now()) ->> 'lide')::int,
  'aktivní členové = owner_denni_rada');
select testy.ma_selhat($$select * from public.rust_aktivita_obdobi(now(), now() - interval '1 day')$$, 'Neplatné období', 'obrácené období');

-- Stejné míry jako owner_pouziti_funkci (jen tento servis, aby test nezávisel na zátěžových datech).
select testy.rovno(
  (select count(*)::int from (
     (select mira, pocet from public.owner_pouziti_funkci(now() - interval '30 days', 'dddddddd-0000-0000-0000-000000000001') where pocet > 0
      except select mira, pocet from public.rust_pouziti_obdobi(now() - interval '30 days', now(), array['dddddddd-0000-0000-0000-000000000001'::uuid]))
     union all
     (select mira, pocet from public.rust_pouziti_obdobi(now() - interval '30 days', now(), array['dddddddd-0000-0000-0000-000000000001'::uuid])
      except select mira, pocet from public.owner_pouziti_funkci(now() - interval '30 days', 'dddddddd-0000-0000-0000-000000000001') where pocet > 0)) r),
  0, 'využití za období = owner_pouziti_funkci (stejné míry)');
select testy.rovno((select pocet from public.rust_pouziti_obdobi(null, null, array['dddddddd-0000-0000-0000-000000000001'::uuid]) where mira = 'zakazky.zalozene'), 12, 'celá historie: všechny skutečné zakázky');
select testy.rovno((select prvni::date from public.rust_pouziti_obdobi(null, null, array['dddddddd-0000-0000-0000-000000000001'::uuid]) where mira = 'zakazky.zalozene'), (now() - interval '109 days')::date, 'první doložené použití');
select testy.rovno((select pocet from public.rust_pouziti_obdobi(now() - interval '200 days', now() - interval '50 days', array['dddddddd-0000-0000-0000-000000000001'::uuid]) where mira = 'zakazky.zalozene'), 10, 'období s koncem: dnešní zakázky se nepočítají');
select testy.rovno((select sum(servisu)::int from public.rust_adopce_mesicne(now() - interval '1 day', array['dddddddd-0000-0000-0000-000000000001'::uuid]) where mira = 'zakazky.zalozene'), 1, 'adopce po měsících: jeden servis');
select testy.ma_selhat($$select * from public.rust_adopce_mesicne(now() - interval '900 days')$$, 'nejvýš 800', 'adopce: příliš dlouhá historie');

select testy.rovno((select pravidelne_od from public.rust_milniky_servisu(array['dddddddd-0000-0000-0000-000000000001'::uuid])), ((now() - interval '102 days') at time zone 'Europe/Prague')::date, 'pravidelné používání: 8. den se zakázkou v okně 30 dní');
select testy.rovno((select registrace is not null from public.rust_milniky_servisu(array['dddddddd-0000-0000-0000-000000000001'::uuid])), true, 'registrace = účet vlastníka');
select testy.rovno((select prvni_platba from public.rust_milniky_servisu(array['dddddddd-0000-0000-0000-000000000001'::uuid])), '2026-06-01'::date, 'první zapsaná platba');
select testy.rovno((select row(prvni_zakazka, pravidelne_od, prvni_platba, registrace)::text from public.rust_milniky_servisu(array['dddddddd-0000-0000-0000-000000000002'::uuid])), '(,,,)', 'prázdný servis: žádné vymyšlené milníky');
select testy.rovno((select pocet from public.rust_chyby_obdobi(now() - interval '1 day', now(), array['dddddddd-0000-0000-0000-000000000001'::uuid]) where kod = 'test.rust'), 2, 'chyby po kódech');

reset role;
rollback;
\o
\echo 'owner_rust_analytika: vše prošlo'
