-- Testy migrace 20270225120000_rezervace_kdykoliv.sql: přesun ze starší verze
-- aplikace (zapíše jen preferred_at) nesmí nechat „kdykoliv“ u konkrétního času.
--
-- Jen LOKÁLNÍ databáze se všemi migracemi, nikdy produkce:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/rezervace_kdykoliv.sql
-- Vše v jedné transakci s ROLLBACK.

\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
begin;

do $$
declare
  c_servis constant uuid := 'cdcdcdcd-0000-4000-8000-000000000001';
  c_rez constant uuid := 'cdcdcdcd-0000-4000-8000-000000000002';
  v boolean;
begin
  insert into public.services (id, name) values (c_servis, 'Test kdykoliv');
  insert into public.bookings (id, service_id, customer_name, customer_phone, device_label, preferred_at)
    values (c_rez, c_servis, 'Zákazník Testový', '777000000', 'Telefon', '2027-03-01T08:00:00Z');
  select preferred_kdykoliv into v from public.bookings where id = c_rez;
  if v then raise exception 'FAIL starší zápis bez sloupce má být konkrétní čas'; end if;

  update public.bookings set preferred_kdykoliv = true where id = c_rez;
  update public.bookings set status = 'confirmed', preferred_at = preferred_at where id = c_rez;
  select preferred_kdykoliv into v from public.bookings where id = c_rez;
  if not v then raise exception 'FAIL potvrzení volbu „kdykoliv“ zrušilo'; end if;

  update public.bookings set preferred_at = '2027-03-01T13:00:00Z', pripominka_at = null where id = c_rez;
  select preferred_kdykoliv into v from public.bookings where id = c_rez;
  if v then raise exception 'FAIL po přesunu na konkrétní čas zůstalo „kdykoliv“'; end if;
  raise notice 'ok  rezervace „kdykoliv“';
end $$;

rollback;
