-- Anonymizace zákazníků (20260927120000, doplněno 20270218090000): proběhne
-- celá a po staré zakázce nezůstane osobní údaj v žádné z tabulek.
-- Jen LOKÁLNÍ databáze, vše v transakci s rollbackem, vymyšlená data.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;
begin;

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000a901', 'an-vlastnik@example.com') on conflict do nothing;
insert into public.services (id, name) values ('a9000000-0000-4000-8000-000000000001', 'Anonymizace');
insert into public.service_memberships (service_id, user_id, role)
  values ('a9000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-00000000a901', 'owner') on conflict do nothing;
insert into public.service_statuses (service_id, key, label, order_index, is_final)
  values ('a9000000-0000-4000-8000-000000000001', 'hotovo-an', 'Vydáno', 90, true);
insert into public.service_settings (service_id, config)
  values ('a9000000-0000-4000-8000-000000000001', '{"gdpr":{"anonymizacePoLetech":3}}')
  on conflict (service_id) do update set config = excluded.config;

-- a = starý zákazník, b = nedávný (nesmí se ho nic dotknout)
insert into public.customers (id, service_id, name, phone, phone_norm, email, created_at) values
  ('a9000000-0000-4000-8000-0000000000ca', 'a9000000-0000-4000-8000-000000000001', 'Tajný Starý', '601000901', '+420601000901', 'stary@example.com', now() - interval '6 years'),
  ('a9000000-0000-4000-8000-0000000000cb', 'a9000000-0000-4000-8000-000000000001', 'Tajný Nový', '601000902', '+420601000902', 'novy@example.com', now() - interval '6 years');
insert into public.tickets (id, service_id, title, status, code, customer_id, customer_name, customer_phone, created_at, completed_at) values
  ('a9000000-0000-4000-8000-0000000000aa', 'a9000000-0000-4000-8000-000000000001', 'Tel', 'hotovo-an', 'AN1', 'a9000000-0000-4000-8000-0000000000ca', 'Tajný Starý', '601000901', now() - interval '5 years', now() - interval '5 years'),
  ('a9000000-0000-4000-8000-0000000000ab', 'a9000000-0000-4000-8000-000000000001', 'Tel', 'hotovo-an', 'AN2', 'a9000000-0000-4000-8000-0000000000cb', 'Tajný Nový', '601000902', now() - interval '1 year', now() - interval '1 year');
insert into public.warranty_claims (id, service_id, source_ticket_id, code, status, customer_id, customer_name, created_at, received_at, intake_photos) values
  ('a9000000-0000-4000-8000-0000000000da', 'a9000000-0000-4000-8000-000000000001', 'a9000000-0000-4000-8000-0000000000aa', 'ANR1', 'hotovo-an', 'a9000000-0000-4000-8000-0000000000ca', 'Tajný Starý', now() - interval '4 years', now() - interval '4 years',
   '["a9000000-0000-4000-8000-000000000001/r1/stara.jpg", "a9000000-0000-4000-8000-000000000001/r1/spolecna.jpg", "b0000000-0000-4000-8000-000000000001/cizi/cizi.jpg"]'),
  ('a9000000-0000-4000-8000-0000000000db', 'a9000000-0000-4000-8000-000000000001', 'a9000000-0000-4000-8000-0000000000ab', 'ANR2', 'hotovo-an', 'a9000000-0000-4000-8000-0000000000cb', 'Tajný Nový', now() - interval '1 year', now() - interval '1 year',
   '["a9000000-0000-4000-8000-000000000001/r1/spolecna.jpg"]');
insert into public.web_objednavky (service_id, externi_cislo, zdroj, stav, zakaznik_jmeno, zakaznik_telefon, zakaznik_email, zakaznik_firma, zakaznik_ulice, zakaznik_mesto, zakaznik_psc, zarizeni, heslo_zarizeni, vydejni_misto, adresa_zpet, poznamka, ticket_id)
  select 'a9000000-0000-4000-8000-000000000001', 'AN-' || x.k, 'test', 'prevedeno', 'Tajný ' || x.k, '601000901', 'web@example.com', 'Firma s.r.o.', 'Tajná 1', 'Plzeň', '30100', 'iPhone', '1234', 'Tajný box', 'Tajná 1', 'Tajná poznámka', x.t::uuid
  from (values ('a', 'a9000000-0000-4000-8000-0000000000aa'), ('b', 'a9000000-0000-4000-8000-0000000000ab')) x(k, t);
insert into public.pripominky_servisu (service_id, ticket_id, klic, datum, kanal, text, stav, odeslano_na)
  select 'a9000000-0000-4000-8000-000000000001', t::uuid, 'an', current_date - 900, 'sms', 'Dobrý den, Tajný', 'odeslano', '+420601000901'
  from (values ('a9000000-0000-4000-8000-0000000000aa'), ('a9000000-0000-4000-8000-0000000000ab')) x(t);
insert into public.zadosti_o_recenzi (service_id, ticket_id, customer_id, telefon, email, kanal)
  select 'a9000000-0000-4000-8000-000000000001', t::uuid, c::uuid, '+420601000901', 'x@example.com', 'sms'
  from (values ('a9000000-0000-4000-8000-0000000000aa', 'a9000000-0000-4000-8000-0000000000ca'), ('a9000000-0000-4000-8000-0000000000ab', 'a9000000-0000-4000-8000-0000000000cb')) x(t, c);

do $$
declare v jsonb; n integer;
begin
  v := public.anonymizace_provest('a9000000-0000-4000-8000-000000000001', 'rucne', null);
  if (v ->> 'pocetZakazniku')::int <> 1 or (v ->> 'pocetZakazek')::int <> 1 or (v ->> 'pocetReklamaci')::int <> 1 then
    raise exception 'FAIL počty: %', v;
  end if;
  -- Smazat se smí jen fotka, kterou nikdo jiný nepoužívá, a nikdy cizí.
  if v -> 'soubory' <> '["a9000000-0000-4000-8000-000000000001/r1/stara.jpg"]'::jsonb then
    raise exception 'FAIL soubory: %', v -> 'soubory';
  end if;
  select count(*) into n from (
    select to_jsonb(x)::text as j from public.web_objednavky x where ticket_id = 'a9000000-0000-4000-8000-0000000000aa'
    union all select to_jsonb(x)::text from public.pripominky_servisu x where ticket_id = 'a9000000-0000-4000-8000-0000000000aa'
    union all select to_jsonb(x)::text from public.zadosti_o_recenzi x where ticket_id = 'a9000000-0000-4000-8000-0000000000aa'
    union all select to_jsonb(x)::text from public.warranty_claims x where id = 'a9000000-0000-4000-8000-0000000000da'
    union all select to_jsonb(x)::text from public.tickets x where id = 'a9000000-0000-4000-8000-0000000000aa'
    union all select to_jsonb(x)::text from public.customers x where id = 'a9000000-0000-4000-8000-0000000000ca'
  ) q where j ~* 'tajn|601000901|@example|30100|"1234"|\.jpg';
  if n <> 0 then raise exception 'FAIL u starého zákazníka zůstaly osobní údaje (% řádků)', n; end if;
  -- Firma na objednávce zůstává jako záznam.
  if not exists (select 1 from public.web_objednavky where externi_cislo = 'AN-a' and zakaznik_firma = 'Firma s.r.o.') then
    raise exception 'FAIL firma zmizela';
  end if;
  -- Nedávný zákazník beze změny.
  if not exists (select 1 from public.web_objednavky where externi_cislo = 'AN-b' and heslo_zarizeni = '1234' and adresa_zpet = 'Tajná 1')
     or not exists (select 1 from public.pripominky_servisu where ticket_id = 'a9000000-0000-4000-8000-0000000000ab' and odeslano_na is not null)
     or not exists (select 1 from public.zadosti_o_recenzi where ticket_id = 'a9000000-0000-4000-8000-0000000000ab' and telefon is not null)
     or not exists (select 1 from public.warranty_claims where id = 'a9000000-0000-4000-8000-0000000000db' and jsonb_array_length(intake_photos) = 1) then
    raise exception 'FAIL anonymizace sáhla na nedávného zákazníka';
  end if;
end $$;

rollback;
\echo 'anonymizace: vše prošlo'
