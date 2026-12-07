-- Testovací účty a dva servisy pro lokální Owner (idempotentní, NIKDY ne proti produkci).
-- Volá scripts/owner-lokalne.sh. Velký objem dat (stovky servisů) se dá doplnit
-- skriptem zátěžových dat; tady jen minimum, aby fungovaly všechny obrazovky.
-- Pojistka: lokální stack Supabase CLI má výchozí heslo a JWT secret; jinde skript skončí.
do $$ begin
  if coalesce(current_setting('app.settings.jwt_secret', true), '') not in ('', 'super-secret-jwt-token-with-at-least-32-characters-long')
     or inet_server_addr() is not null and host(inet_server_addr()) not in ('127.0.0.1', '::1', '172.17.0.1') and host(inet_server_addr()) !~ '^172\.' then
    raise exception 'Tohle není lokální databáze – konec.';
  end if;
end $$;

insert into auth.users (id, instance_id, email, aud, role, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
  confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change, phone_change_token, reauthentication_token)
select x.id::uuid, '00000000-0000-0000-0000-000000000000', x.email, 'authenticated', 'authenticated', now(), now(), now(),
  '{"provider":"email","providers":["email"]}', '{}', '', '', '', '', '', '', '', ''
from (values ('00000000-0000-0000-0000-0000000000a1', 'root@test.local'), ('00000000-0000-0000-0000-0000000000b1', 'vlastnik@test.local'),
             ('00000000-0000-0000-0000-0000000000c1', 'clen@test.local')) x(id, email)
on conflict do nothing;

insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-0000000000a1')
on conflict (klic) do nothing;

insert into public.services (id, name) values
  ('11111111-0000-0000-0000-000000000001', 'Test A'), ('11111111-0000-0000-0000-000000000002', 'Test B')
on conflict do nothing;
insert into public.service_memberships (service_id, user_id, role)
select s, u::uuid, r from (values
  ('11111111-0000-0000-0000-000000000001'::uuid, '00000000-0000-0000-0000-0000000000b1', 'owner'),
  ('11111111-0000-0000-0000-000000000001'::uuid, '00000000-0000-0000-0000-0000000000c1', 'member')) v(s, u, r)
on conflict do nothing;
