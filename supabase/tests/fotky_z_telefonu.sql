-- Testy migrace 20270225125000_fotky_z_telefonu_pri_ulozeni.sql.
--
-- Jen LOKÁLNÍ databáze se všemi migracemi, nikdy produkce:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/fotky_z_telefonu.sql
-- Vše v jedné transakci s ROLLBACK.

\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
begin;

do $$
declare
  c_servis constant uuid := 'fafafafa-0000-4000-8000-000000000001';
  c_cizi constant uuid := 'fafafafa-0000-4000-8000-000000000002';
  c_zak constant uuid := 'fafafafa-0000-4000-8000-000000000003';
  c_zak2 constant uuid := 'fafafafa-0000-4000-8000-000000000004';
  c_zak_cizi constant uuid := 'fafafafa-0000-4000-8000-000000000005';
  c_token constant uuid := 'fafafafa-0000-4000-8000-000000000006';
  v_pred jsonb;
  v_po jsonb;
  n integer;
begin
  insert into public.services (id, name) values (c_servis, 'Test fotek'), (c_cizi, 'Cizí servis');
  insert into public.service_statuses (service_id, key, label, is_final, order_index) values
    (c_servis, 'received', 'Přijato', false, 0), (c_cizi, 'received', 'Přijato', false, 0) on conflict do nothing;
  insert into public.tickets (id, service_id, title, status) values
    (c_zak, c_servis, 'Telefon', 'received'), (c_zak2, c_servis, 'Jiný', 'received'), (c_zak_cizi, c_cizi, 'Cizí', 'received');
  insert into public.capture_tokens (id, token, ticket_id, service_id, expires_at)
    values (c_token, 'test-fotky-z-telefonu', null, c_servis, now() + interval '15 minutes');

  -- Koncept: fotka čeká u odkazu.
  perform public.capture_pridej_fotku(c_token, 'u1', true);
  select count(*) into n from public.draft_capture_photos where capture_token_id = c_token;
  if n <> 1 then raise exception 'FAIL fotka konceptu se neuložila k odkazu'; end if;

  -- Cizí zakázka fotky nedostane.
  begin
    perform public.capture_prevezmi_fotky(c_token, c_zak_cizi);
    raise exception 'FAIL fotky šly připojit k zakázce cizího servisu';
  exception when insufficient_privilege then null;
  end;

  if public.capture_prevezmi_fotky(c_token, c_zak) <> 1 then raise exception 'FAIL uložení příjmu nepřipojilo fotku'; end if;
  -- Fotka, která doletěla až po uložení příjmu, a opakované uložení.
  perform public.capture_pridej_fotku(c_token, 'u2', true);
  if public.capture_prevezmi_fotky(c_token, c_zak) <> 0 then raise exception 'FAIL opakované převzetí fotky zdvojilo'; end if;
  select diagnostic_photos_before, diagnostic_photos into v_pred, v_po from public.tickets where id = c_zak;
  if v_pred <> '["u1","u2"]'::jsonb then raise exception 'FAIL fotky v zakázce: %', v_pred; end if;
  if coalesce(v_po, '[]'::jsonb) <> '[]'::jsonb then raise exception 'FAIL fotka z příjmu skončila mezi fotkami po opravě'; end if;

  -- Použitý odkaz nejde přesměrovat na jinou zakázku.
  begin
    perform public.capture_prevezmi_fotky(c_token, c_zak2);
    raise exception 'FAIL použitý odkaz šel převést na jinou zakázku';
  exception when no_data_found then null;
  end;

  if has_function_privilege('authenticated', 'public.capture_pridej_fotku(uuid, text, boolean)', 'execute')
     or has_function_privilege('anon', 'public.capture_prevezmi_fotky(uuid, uuid)', 'execute') then
    raise exception 'FAIL funkce smí volat jen server';
  end if;
  raise notice 'ok  fotky z telefonu při uložení příjmu';
end $$;

rollback;
