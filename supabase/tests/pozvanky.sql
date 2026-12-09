-- Pozvánky do týmu (migrace 20261231090000_pozvanky_spolehlive.sql).
--
-- Hlídá: přijetí jen správným e-mailem, jednou a idempotentně pro stejného
-- člověka; propadlá a cizí pozvánka neprojde; existující člen nedostane
-- druhé členství; propadlá pozvánka neobejde limit tarifu; kód pozvánky
-- klient nepřečte a pozvánku přímo nevloží ani nezmění; pomocné funkce
-- volá jen server.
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
grant execute on all functions in schema testy to authenticated, anon;

begin;
set client_min_messages = notice;

insert into auth.users (id, email) values
  ('a7e00000-0000-0000-0000-0000000000f1', 'pozv-vlastnik@example.com'),
  ('a7e00000-0000-0000-0000-0000000000f2', 'pozv-novy@example.com'),
  ('a7e00000-0000-0000-0000-0000000000f3', 'pozv-cizi@example.com'),
  ('a7e00000-0000-0000-0000-0000000000f4', 'pozv-admin@example.com')
on conflict do nothing;

insert into public.services (id, name) values ('f0000000-0000-0000-0000-000000000001', 'Pozvánky test');
insert into public.service_memberships (service_id, user_id, role) values
  ('f0000000-0000-0000-0000-000000000001', 'a7e00000-0000-0000-0000-0000000000f1', 'owner'),
  ('f0000000-0000-0000-0000-000000000001', 'a7e00000-0000-0000-0000-0000000000f4', 'admin');

-- Pozvánky vkládá server (service role = tady postgres).
insert into public.service_invites (id, service_id, email, role, invited_by, token, expires_at) values
  ('f1000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000001', 'pozv-novy@example.com', 'member', 'a7e00000-0000-0000-0000-0000000000f1', 'KOD-PLATNY-xxxxxxxxxxxxxxxxxxxx', now() + interval '14 days'),
  ('f1000000-0000-0000-0000-000000000002', 'f0000000-0000-0000-0000-000000000001', 'propadla@example.com', 'member', 'a7e00000-0000-0000-0000-0000000000f1', 'KOD-PROPADLY-xxxxxxxxxxxxxxxxxx', now() - interval '1 day'),
  ('f1000000-0000-0000-0000-000000000003', 'f0000000-0000-0000-0000-000000000001', 'pozv-admin@example.com', 'member', 'a7e00000-0000-0000-0000-0000000000f1', 'KOD-CLEN-xxxxxxxxxxxxxxxxxxxxxx', now() + interval '14 days');

-- ── Přijetí ────────────────────────────────────────────────────────────
select testy.rovno('invite_not_found', public.prijmi_pozvanku('NEEXISTUJE-xxxxxxxxxxxxxxxxxxx', 'a7e00000-0000-0000-0000-0000000000f2', 'pozv-novy@example.com') ->> 'code', 'neznámý kód');
select testy.rovno('invite_expired', public.prijmi_pozvanku('KOD-PROPADLY-xxxxxxxxxxxxxxxxxx', 'a7e00000-0000-0000-0000-0000000000f2', 'propadla@example.com') ->> 'code', 'propadlá pozvánka');
select testy.rovno('email_mismatch', public.prijmi_pozvanku('KOD-PLATNY-xxxxxxxxxxxxxxxxxxxx', 'a7e00000-0000-0000-0000-0000000000f3', 'pozv-cizi@example.com') ->> 'code', 'jiný účet pozvánku nepřijme');
select testy.rovno(0::bigint, (select count(*) from public.service_memberships where service_id = 'f0000000-0000-0000-0000-000000000001' and user_id = 'a7e00000-0000-0000-0000-0000000000f3'), 'cizí účet členem není');

select testy.rovno('true', public.prijmi_pozvanku('  KOD-PLATNY-xxxxxxxxxxxxxxxxxxxx ', 'a7e00000-0000-0000-0000-0000000000f2', 'POZV-Novy@Example.com ') ->> 'ok', 'správný e-mail (jiná velikost písmen, mezery) přijme');
select testy.rovno('member', (select role from public.service_memberships where service_id = 'f0000000-0000-0000-0000-000000000001' and user_id = 'a7e00000-0000-0000-0000-0000000000f2'), 'členství s rolí z pozvánky');
select testy.rovno(true, (select accepted_at is not null and accepted_by = 'a7e00000-0000-0000-0000-0000000000f2' from public.service_invites where id = 'f1000000-0000-0000-0000-000000000001'), 'pozvánka označená jako přijatá');

-- Dvojklik / druhé okno: stejný člověk dostane „už jste členem“, ne chybu.
select testy.rovno('true', public.prijmi_pozvanku('KOD-PLATNY-xxxxxxxxxxxxxxxxxxxx', 'a7e00000-0000-0000-0000-0000000000f2', 'pozv-novy@example.com') ->> 'uz_clen', 'opakované přijetí stejným účtem projde');
select testy.rovno(1::bigint, (select count(*) from public.service_memberships where service_id = 'f0000000-0000-0000-0000-000000000001' and user_id = 'a7e00000-0000-0000-0000-0000000000f2'), 'členství jen jedno');
-- Použitá pozvánka pro někoho jiného nefunguje.
select testy.rovno('invite_used', public.prijmi_pozvanku('KOD-PLATNY-xxxxxxxxxxxxxxxxxxxx', 'a7e00000-0000-0000-0000-0000000000f3', 'pozv-novy@example.com') ->> 'code', 'použitou pozvánku nepřijme nikdo jiný');

-- Existující člen: přijetí nezmění roli (admin zůstane admin) a nevznikne druhé členství.
select testy.rovno('true', public.prijmi_pozvanku('KOD-CLEN-xxxxxxxxxxxxxxxxxxxxxx', 'a7e00000-0000-0000-0000-0000000000f4', 'pozv-admin@example.com') ->> 'uz_clen', 'existující člen');
select testy.rovno('admin', (select role from public.service_memberships where service_id = 'f0000000-0000-0000-0000-000000000001' and user_id = 'a7e00000-0000-0000-0000-0000000000f4'), 'role existujícího člena se nezměnila');

-- ── Pomocníci ──────────────────────────────────────────────────────────
select testy.rovno(true, public.pozvany_je_clenem('f0000000-0000-0000-0000-000000000001', ' POZV-admin@example.com'), 'člen se pozná podle e-mailu bez ohledu na velikost');
select testy.rovno(false, public.pozvany_je_clenem('f0000000-0000-0000-0000-000000000001', 'pozv-cizi@example.com'), 'nečlen');
select testy.rovno(true, public.email_ma_ucet('Pozv-Cizi@example.com'), 'účet existuje');
select testy.rovno(false, public.email_ma_ucet('nikdo@example.com'), 'účet neexistuje');

-- ── Limit tarifu: propadlá pozvánka ho neobejde ───────────────────────
-- Limit 3: vlastník, admin, nový člen = plno. Propadlá pozvánka místo nezabírá,
-- ale její obnovení (upsert stejného e-mailu) ho zabrat musí.
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj) values
  ('f0000000-0000-0000-0000-000000000001', 'members', now() + interval '30 days', 3, 'faktura');
select testy.ma_selhat($$insert into public.service_invites (service_id, email, role, invited_by, token) values ('f0000000-0000-0000-0000-000000000001', 'propadla@example.com', 'member', 'a7e00000-0000-0000-0000-0000000000f1', 'KOD-OBNOVA-xxxxxxxxxxxxxxxxxxxx') on conflict (service_id, email) do update set token = excluded.token, expires_at = now() + interval '14 days'$$, 'nejvýš 3', 'obnovení propadlé pozvánky v plném tarifu neprojde');
-- Čekající pozvánka poslaná znovu místo nezabírá (limit zvýšíme, ať jedna čeká).
update public.service_entitlements set quota = 4 where service_id = 'f0000000-0000-0000-0000-000000000001' and module = 'members';
insert into public.service_invites (service_id, email, role, invited_by, token) values ('f0000000-0000-0000-0000-000000000001', 'ceka@example.com', 'member', 'a7e00000-0000-0000-0000-0000000000f1', 'KOD-CEKA-xxxxxxxxxxxxxxxxxxxxxx');
select testy.rovno(4, public.service_seat_count('f0000000-0000-0000-0000-000000000001'), 'tarif je plný i s čekající pozvánkou');
insert into public.service_invites (service_id, email, role, invited_by, token) values ('f0000000-0000-0000-0000-000000000001', 'ceka@example.com', 'admin', 'a7e00000-0000-0000-0000-0000000000f1', 'KOD-CEKA-xxxxxxxxxxxxxxxxxxxxxx')
  on conflict (service_id, email) do update set role = excluded.role;
select testy.rovno('admin', (select role from public.service_invites where service_id = 'f0000000-0000-0000-0000-000000000001' and email = 'ceka@example.com'), 'opakované pozvání čekající adresy v plném tarifu projde');

-- ── Klient: kód nečte, pozvánky nevkládá ani nemění ───────────────────
select set_config('request.jwt.claim.sub', 'a7e00000-0000-0000-0000-0000000000f1', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select testy.rovno(4::bigint, (select count(*) from public.service_invites where service_id = 'f0000000-0000-0000-0000-000000000001'), 'vlastník pozvánky vidí');
select testy.rovno(1::bigint, (select count(*) from public.service_invites where service_id = 'f0000000-0000-0000-0000-000000000001' and email = 'ceka@example.com' and email_stav is null and pocet_odeslani = 0), 'vlastník vidí stav e-mailu');
select testy.ma_selhat($$select token from public.service_invites limit 1$$, 'permission denied', 'kód pozvánky klient nepřečte');
select testy.ma_selhat($$select * from public.service_invites limit 1$$, 'permission denied', 'ani přes select *');
select testy.ma_selhat($$insert into public.service_invites (service_id, email, role, invited_by, token) values ('f0000000-0000-0000-0000-000000000001', 'x@example.com', 'owner', 'a7e00000-0000-0000-0000-0000000000f1', 'KOD-X-xxxxxxxxxxxxxxxxxxxxxxxxxx')$$, 'permission denied', 'pozvánku přímo nevloží ani vlastník');
select testy.ma_selhat($$update public.service_invites set role = 'owner' where email = 'ceka@example.com'$$, 'permission denied', 'roli čekající pozvánky přímo nezmění');
select testy.ma_selhat($$select public.prijmi_pozvanku('KOD-CEKA-xxxxxxxxxxxxxxxxxxxxxx', 'a7e00000-0000-0000-0000-0000000000f1', 'ceka@example.com')$$, 'permission denied', 'přijetí jde jen přes edge funkci');
select testy.ma_selhat($$select public.email_ma_ucet('pozv-novy@example.com')$$, 'permission denied', 'výčet účtů podle e-mailu klient nezavolá');
select testy.ma_selhat($$select public.pozvany_je_clenem('f0000000-0000-0000-0000-000000000001', 'pozv-novy@example.com')$$, 'permission denied', 'členství podle e-mailu klient nezjistí');
reset role;

set local role anon;
select testy.ma_selhat($$select id from public.service_invites limit 1$$, 'permission denied', 'anonym pozvánky nečte');
reset role;

rollback;
