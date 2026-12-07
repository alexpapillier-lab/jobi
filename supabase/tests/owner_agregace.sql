-- Testy serverových agregací Owneru (migrace 20261218100000_owner_agregace.sql).
--
-- Běží proti LOKÁLNÍ databázi se všemi migracemi (npx supabase db start), NIKDY proti produkci:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/owner_agregace.sql
-- Vše v jedné transakci s ROLLBACK – po testu v databázi nic nezůstane.

\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null

begin;

create schema if not exists testy;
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
  raise exception 'FAIL %: mělo selhat, prošlo.', p_popis;
end $$;
create or replace function testy.rovno(p_ma anyelement, p_je anyelement, p_popis text)
returns void language plpgsql as $$
begin
  if p_ma is distinct from p_je then raise exception 'FAIL %: čekal jsem %, je %', p_popis, p_ma, p_je; end if;
  raise notice 'ok  %', p_popis;
end $$;
create or replace function testy.jako(p_uzivatel uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uzivatel, 'role', 'authenticated')::text, true);
end $$;
grant usage on schema testy to authenticated, anon;
grant execute on all functions in schema testy to authenticated, anon;

-- ── Data ───────────────────────────────────────────────────────────────────
insert into auth.users (id, email, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1', 'root@test.local', 'authenticated', 'authenticated'),
 ('00000000-0000-0000-0000-0000000000b1', 'vlastnik@test.local', 'authenticated', 'authenticated'),
 ('00000000-0000-0000-0000-0000000000c1', 'clen@test.local', 'authenticated', 'authenticated')
on conflict do nothing;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1')
on conflict (klic) do update set hodnota = excluded.hodnota;
insert into public.services (id, name) values
 ('aaaaaaaa-0000-0000-0000-000000000001', 'Test A'),
 ('aaaaaaaa-0000-0000-0000-000000000002', 'Test B (prázdný)');
insert into public.service_memberships (service_id, user_id, role) values
 ('aaaaaaaa-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000b1', 'owner'),
 ('aaaaaaaa-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'member');
insert into public.service_statuses (service_id, key, label) values ('aaaaaaaa-0000-0000-0000-000000000001', 'prijato', 'Přijato');

-- Pevný „teď“ pro test není potřeba: časy jsou relativní k now(), dny přechodu času absolutní.
insert into public.tickets (service_id, status, created_at, completed_at, ukazka, deleted_at)
select 'aaaaaaaa-0000-0000-0000-000000000001', 'prijato', c, d, u, x from (values
 (now() - interval '1 day', now() - interval '2 hours', false, null::timestamptz),
 (now() - interval '1 day', null, false, null),
 (now() - interval '3 days', null, true, null),            -- ukázková
 (now() - interval '4 days', null, false, now()),          -- smazaná
 (now() - interval '40 days', now() - interval '35 days', false, null),
 (now() - interval '70 days', null, false, null),
 ('2026-10-24T22:30:00Z'::timestamptz, null, false, null), -- Praha 25. 10. 00:30 (letní čas)
 ('2026-10-25T22:59:00Z'::timestamptz, null, false, null)  -- Praha 25. 10. 23:59 (zimní čas)
) v(c, d, u, x);

insert into public.ticket_history (ticket_id, service_id, created_at, changed_by, action)
select t.id, t.service_id, x.c, x.u::uuid, 'updated'
  from (select id, service_id from public.tickets where service_id = 'aaaaaaaa-0000-0000-0000-000000000001' and ukazka = false and deleted_at is null limit 1) t,
       (values (now() - interval '1 day', '00000000-0000-0000-0000-0000000000a1'),   -- majitel Jobi: nepočítá se
               (now() - interval '1 day', '00000000-0000-0000-0000-0000000000c1'),
               (now() - interval '2 days', '00000000-0000-0000-0000-0000000000b1'),
               (now() - interval '45 days', '00000000-0000-0000-0000-0000000000c1')) x(c, u);

-- ── Oprávnění ──────────────────────────────────────────────────────────────
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000b1');
select testy.ma_selhat($$select * from public.owner_aktivita_servisu(30)$$, 'Jen majitel aplikace', 'vlastník servisu: aktivita všech odmítnuta');
select testy.ma_selhat($$select public.owner_denni_rada('aaaaaaaa-0000-0000-0000-000000000001', now() - interval '30 days')$$, 'Jen majitel aplikace', 'vlastník servisu: ani vlastní řada přes Owner');
select testy.ma_selhat($$select * from public.owner_pouziti_funkci(now() - interval '30 days')$$, 'Jen majitel aplikace', 'vlastník servisu: využití funkcí odmítnuto');
select testy.jako('00000000-0000-0000-0000-0000000000c1');
select testy.ma_selhat($$select * from public.owner_aktivita_servisu(30)$$, 'Jen majitel aplikace', 'zaměstnanec: odmítnuto');
reset role;
set local role anon;
select testy.ma_selhat($$select * from public.owner_aktivita_servisu(30)$$, 'permission denied', 'anon: bez práva spustit');
select testy.ma_selhat($$select * from public.owner_pouziti_funkci(now() - interval '1 day')$$, 'permission denied', 'anon: využití bez práva');
reset role;

select testy.rovno(
  (select bool_and(p.prosecdef and p.proconfig @> array['search_path=public'] and not has_function_privilege('anon', p.oid, 'execute'))
     from pg_proc p where p.proname in ('owner_aktivita_servisu', 'owner_denni_rada', 'owner_pouziti_funkci')),
  true, 'security definer, pevný search_path, anon nemá execute');

-- ── Výsledky (majitel Jobi) ────────────────────────────────────────────────
set local role authenticated;
select testy.jako('00000000-0000-0000-0000-0000000000a1');

select testy.rovno((select zalozene from public.owner_aktivita_servisu(30) where service_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 2, 'založené za 30 dní bez ukázkových a smazaných');
select testy.rovno((select zalozene_predtim from public.owner_aktivita_servisu(30) where service_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  (select count(*)::int from public.tickets where service_id = 'aaaaaaaa-0000-0000-0000-000000000001' and ukazka = false and deleted_at is null
     and created_at >= ((now() at time zone 'Europe/Prague')::date - 59)::timestamp at time zone 'Europe/Prague'
     and created_at < ((now() at time zone 'Europe/Prague')::date - 29)::timestamp at time zone 'Europe/Prague'), 'založené v předchozích 30 kalendářních dnech');
select testy.rovno((select dokoncene from public.owner_aktivita_servisu(30) where service_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 1, 'dokončené za 30 dní');
select testy.rovno((select aktivni_dny from public.owner_aktivita_servisu(30) where service_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 1, 'aktivní dny (dvě zakázky týž den)');
select testy.rovno((select row(zalozene, zalozene_predtim, dokoncene, aktivni_dny)::text from public.owner_aktivita_servisu(30) where service_id = 'aaaaaaaa-0000-0000-0000-000000000002'), '(0,0,0,0)', 'servis bez zakázek: skutečné nuly');
select testy.rovno((select posledni_zalozena from public.owner_aktivita_servisu(30) where service_id = 'aaaaaaaa-0000-0000-0000-000000000002'), null::timestamptz, 'servis bez zakázek: poslední zakázka chybí (null, ne nula)');
select testy.ma_selhat($$select * from public.owner_aktivita_servisu(0)$$, '1 až 366', 'neplatné období');

select testy.rovno((public.owner_denni_rada('aaaaaaaa-0000-0000-0000-000000000001', '2026-10-20T00:00:00Z', '2026-10-31T00:00:00Z') -> 'zalozene' ->> '2026-10-25')::int, 2,
  'pražský den přes přechod na zimní čas: 00:30 i 23:59 patří k 25. 10.');
select testy.rovno((public.owner_denni_rada('aaaaaaaa-0000-0000-0000-000000000001', '2026-10-20T00:00:00Z', '2026-10-31T00:00:00Z') -> 'zalozene' ->> '2026-10-24'), null, 'žádný posun do 24. 10.');
select testy.rovno((public.owner_denni_rada('aaaaaaaa-0000-0000-0000-000000000001', now() - interval '30 days', now()) ->> 'lide')::int, 2, 'aktivní členové bez majitele Jobi');
select testy.rovno((public.owner_denni_rada('aaaaaaaa-0000-0000-0000-000000000001', now() - interval '60 days', now(), now() - interval '30 days') ->> 'lide')::int, 2, 'členové jen za zvolené období (řada delší)');
select testy.rovno((public.owner_denni_rada('aaaaaaaa-0000-0000-0000-000000000001', now() - interval '60 days', now()) ->> 'lide')::int, 2, 'člen z doby před 45 dny se nepočítá dvakrát');
select testy.rovno((select sum(value::int)::int from jsonb_each_text(public.owner_denni_rada('aaaaaaaa-0000-0000-0000-000000000001', now() - interval '30 days', now()) -> 'zalozene')), 2, 'součet denní řady = počet za období');
select testy.rovno(public.owner_denni_rada('aaaaaaaa-0000-0000-0000-000000000002', now() - interval '30 days', now()) -> 'zalozene', '{}'::jsonb, 'prázdný servis: prázdná řada');
select testy.ma_selhat($$select public.owner_denni_rada('aaaaaaaa-0000-0000-0000-000000000001', now() - interval '900 days')$$, 'nejvýš 800', 'příliš dlouhé období');

select testy.rovno((select pocet from public.owner_pouziti_funkci(now() - interval '30 days', 'aaaaaaaa-0000-0000-0000-000000000001') where mira = 'zakazky.zalozene'), 2, 'využití: založené zakázky v období');
select testy.rovno((select posledni is not null from public.owner_pouziti_funkci(now() - interval '30 days', 'aaaaaaaa-0000-0000-0000-000000000001') where mira = 'zakazky.zalozene'), true, 'využití jednoho servisu: poslední výskyt');
select testy.rovno((select count(*)::int from public.owner_pouziti_funkci(now() - interval '30 days') where service_id = 'aaaaaaaa-0000-0000-0000-000000000002'), 0, 'servis bez použití nemá řádek (klient doplní nulu)');
select testy.rovno((select pocet from public.owner_pouziti_funkci(now() - interval '12 hours') where service_id = 'aaaaaaaa-0000-0000-0000-000000000001' and mira = 'zakazky.zalozene'), null::int, 'globálně jen období: starší výskyty nevracejí řádek');

reset role;
rollback;
\o
\echo 'owner_agregace: vše prošlo'
