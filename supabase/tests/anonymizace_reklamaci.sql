-- Anonymizace reklamací bez zakázky i karty (20270225130000): vypnutá nezmění
-- nic, zapnutá jen staré uzavřené – i s kopiemi údajů (SMS, objednávka, fotky).
-- Jen LOKÁLNÍ databáze, vše v transakci s rollbackem, vymyšlená data.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;
begin;

create temp table t_id as select 'a8000000-0000-4000-8000-000000000001'::uuid as s;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000a801', 'ar-vlastnik@example.com') on conflict do nothing;
insert into public.services (id, name) select s, 'Anonymizace reklamací' from t_id;
insert into public.service_memberships (service_id, user_id, role)
  select s, '00000000-0000-0000-0000-00000000a801', 'owner' from t_id on conflict do nothing;
insert into public.service_entitlements (service_id, module, zdroj) select s, 'access', 'rucne' from t_id;
insert into public.service_statuses (service_id, key, label, order_index, is_final) select s, 'hotovo-ar', 'Vydáno', 90, true from t_id;
insert into public.service_settings (service_id, config) select s, '{"gdpr":{"anonymizacePoLetech":3}}' from t_id
  on conflict (service_id) do update set config = excluded.config;

-- Karta a zakázky, které zůstávají: sdílejí s reklamacemi telefon nebo fotku.
insert into public.customers (id, service_id, name, phone, phone_norm, created_at)
  select 'a8000000-0000-4000-8000-0000000000c1', s, 'Tajný Živý', '601000803', '+420601000803', now() from t_id;
insert into public.tickets (id, service_id, title, status, code, customer_id, customer_name, customer_phone, created_at, diagnostic_photos)
  select x.id::uuid, s, 'Tel', 'hotovo-ar', x.kod, x.c::uuid, x.jmeno, x.tel, now() - x.stari::interval, x.fotky::jsonb
  from t_id, (values
    ('a8000000-0000-4000-8000-0000000000a1', 'ARZ1', 'a8000000-0000-4000-8000-0000000000c1', 'Tajný Živý', '601000803', '1 month', '["a8000000-0000-4000-8000-000000000001/x/zakazky.jpg"]'),
    -- nedávná zakázka bez karty, vznikla převodem reklamace
    ('a8000000-0000-4000-8000-0000000000a2', 'ARZ2', null, 'Tajný Převedený', '601000805', '1 month', '[]'),
    -- zakázka z převodu, která už je anonymizovaná
    ('a8000000-0000-4000-8000-0000000000a3', 'ARZ3', null, 'Anonymizovaný zákazník', null, '5 years', '[]')
  ) x(id, kod, c, jmeno, tel, stari, fotky);
insert into public.invoices (service_id, number, status, issue_date, due_date, customer_name, ticket_id)
  select s, 'AR-1', 'paid', current_date - 1500, current_date - 1490, 'Tajný Fakturovaný', 'a8000000-0000-4000-8000-0000000000a3' from t_id;

-- cekam = má se po zapnutí anonymizovat?
create temp table t_r (id uuid, kod text, stav text, stari interval, vydano interval, tel text, prevod uuid, cekam boolean);
insert into t_r values
  ('a8000000-0000-4000-8000-000000000d01', 'AR01', 'hotovo-ar', '5 years', '5 years', '601 000 801', null, true),
  ('a8000000-0000-4000-8000-000000000d02', 'AR02', 'received', '5 years', null, '601000802', null, false),
  ('a8000000-0000-4000-8000-000000000d03', 'AR03', 'neznamy-stav', '5 years', null, '601000802', null, false),
  ('a8000000-0000-4000-8000-000000000d04', 'AR04', 'hotovo-ar', '5 years', '1 year', '601000802', null, false),
  ('a8000000-0000-4000-8000-000000000d05', 'AR05', 'hotovo-ar', '1 year', '1 year', '601000802', null, false),
  -- telefon má i živá karta: údaje pryč, její SMS ne
  ('a8000000-0000-4000-8000-000000000d06', 'AR06', 'hotovo-ar', '5 years', '5 years', '601000803', null, true),
  ('a8000000-0000-4000-8000-000000000d07', 'AR07', 'prevedeno_na_zakazku', '5 years', null, '601000805', 'a8000000-0000-4000-8000-0000000000a2', false),
  ('a8000000-0000-4000-8000-000000000d08', 'AR08', 'prevedeno_na_zakazku', '5 years', null, '601000806', 'a8000000-0000-4000-8000-0000000000a3', true);
insert into public.warranty_claims (id, service_id, code, status, customer_name, customer_phone, customer_email, customer_address_street,
    customer_company, customer_ico, customer_info, device_passcode, device_imei, created_at, received_at, released_at, converted_ticket_id, converted_at, intake_photos, intake_consent)
  select r.id, s, r.kod, r.stav, 'Tajný ' || r.kod, r.tel, 'tajny@example.com', 'Tajná 1', 'Firma s.r.o.', '00000000', 'Tajná info', '9876', '350000000000000',
    now() - r.stari, now() - r.stari, now() - r.vydano, r.prevod, case when r.prevod is not null then now() - r.stari end,
    case r.kod
      when 'AR01' then '["a8000000-0000-4000-8000-000000000001/draft/jen-ar01.jpg", "a8000000-0000-4000-8000-000000000001/x/spolecna.jpg", "a8000000-0000-4000-8000-000000000001/x/zakazky.jpg", "b0000000-0000-4000-8000-000000000001/cizi/cizi.jpg"]'::jsonb
      when 'AR02' then '["a8000000-0000-4000-8000-000000000001/x/spolecna.jpg"]'::jsonb
      else '[]'::jsonb end,
    jsonb_build_object('id', 'souhlas-1', 'signed_at', '2021-01-01T00:00:00Z', 'method', 'signature', 'signer_name', 'Tajný Podpis', 'ip', '192.0.2.1', 'user_agent', 'Tajný prohlížeč',
      'signature_url', 'a8000000-0000-4000-8000-000000000001/objednavky/' || r.kod || '.png')
  from t_id, t_r r;
-- Soubor ve složce reklamace, na který už žádný odkaz nevede.
insert into storage.buckets (id, name) values ('diagnostic-photos', 'diagnostic-photos') on conflict do nothing;
insert into storage.objects (bucket_id, name) values
  ('diagnostic-photos', 'a8000000-0000-4000-8000-000000000001/a8000000-0000-4000-8000-000000000d01/osirela.jpg'),
  ('diagnostic-photos', 'a8000000-0000-4000-8000-000000000001/a8000000-0000-4000-8000-000000000d02/otevrena.jpg');
insert into public.web_objednavky (service_id, externi_cislo, zdroj, stav, zakaznik_jmeno, zakaznik_telefon, zakaznik_email, zarizeni, heslo_zarizeni, poznamka, claim_id, souhlas)
  select s, 'ARO-' || r.kod, 'test', 'prevedeno', 'Tajný web', '601000801', 'tajny@example.com', 'iPhone', '9876', 'Tajná poznámka', r.id,
    '{"id":"souhlas-1","signer_name":"Tajný Podpis","ip":"192.0.2.1"}'
  from t_id, t_r r where r.kod in ('AR01', 'AR02');
insert into public.sms_conversations (service_id, customer_phone, customer_name, updated_at)
  select s, x.tel, 'Tajný ' || x.tel, now() - x.stari::interval from t_id, (values
    ('+420601000801', '5 years'), ('+420601000802', '5 years'), ('+420601000803', '5 years'), ('+420601000806', '1 month')) x(tel, stari);

-- Otisk všeho, čeho by se anonymizace mohla dotknout.
create function pg_temp.otisk() returns text language sql as $$
  select md5(string_agg(j, '|' order by j)) from (
    select to_jsonb(x)::text j from public.warranty_claims x, t_id where x.service_id = s
    union all select to_jsonb(x)::text from public.warranty_claim_history x, t_id where x.service_id = s
    union all select to_jsonb(x)::text from public.tickets x, t_id where x.service_id = s
    union all select to_jsonb(x)::text from public.ticket_history x, t_id where x.service_id = s
    union all select to_jsonb(x)::text from public.customers x, t_id where x.service_id = s
    union all select to_jsonb(x)::text from public.invoices x, t_id where x.service_id = s
    union all select to_jsonb(x)::text from public.web_objednavky x, t_id where x.service_id = s
    union all select to_jsonb(x)::text from public.sms_conversations x, t_id where x.service_id = s
  ) q;
$$;
create temp table t_pred as select pg_temp.otisk() as o,
  (select jsonb_agg(to_jsonb(i)) from public.invoices i, t_id where i.service_id = s) as faktury;

-- ── 1. Vypnuto (stav po nasazení) ───────────────────────────────────────────
do $$
declare v jsonb; v_s uuid := (select s from t_id); v_stav text;
begin
  if (select hodnota from public.app_nastaveni where klic = 'anonymizace_reklamaci_bez_karty') is distinct from 'vypnuto' then
    raise exception 'FAIL po migraci není vypnuto';
  end if;
  -- Jen přesné „zapnuto“ zapíná; překlep, prázdno ani chybějící řádek ne.
  foreach v_stav in array array['vypnuto', '', 'ano', 'true', 'ZAPNUTO', null] loop
    if v_stav is null then
      delete from public.app_nastaveni where klic = 'anonymizace_reklamaci_bez_karty';
    else
      update public.app_nastaveni set hodnota = v_stav where klic = 'anonymizace_reklamaci_bez_karty';
    end if;
    v := public.anonymizace_provest(v_s, 'rucne', null);
    if (v ->> 'pocetReklamaci')::int <> 0 or (v ->> 'pocetReklamaciBezKarty')::int <> 0 or v -> 'soubory' <> '[]'::jsonb then
      raise exception 'FAIL vypnuto (%) ruční běh: %', v_stav, v;
    end if;
    v := public.anonymizace_provest(v_s, 'cron', null);
    if v ->> 'logId' is not null then raise exception 'FAIL vypnuto (%) cron něco dělal: %', v_stav, v; end if;
    v := public.anonymizace_nahled(v_s);
    if (v ->> 'pocetReklamaciBezKarty')::int <> 0 or v -> 'reklamaceBezKarty' <> '[]'::jsonb or (v ->> 'pocetSouboru')::int <> 0 then
      raise exception 'FAIL vypnuto (%) náhled: %', v_stav, v;
    end if;
  end loop;
  if pg_temp.otisk() is distinct from (select o from t_pred) then raise exception 'FAIL vypnuto, a data se změnila'; end if;
  insert into public.app_nastaveni (klic, hodnota) values ('anonymizace_reklamaci_bez_karty', 'vypnuto');
end $$;

-- Správce servisu si anonymizaci reklamací sám nepovolí.
do $$
declare v_dotaz text;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000a801","role":"authenticated"}', true);
  set local role authenticated;
  foreach v_dotaz in array array[
    'update public.app_nastaveni set hodnota = ''zapnuto'' where klic = ''anonymizace_reklamaci_bez_karty''',
    'select public.anonymizace_reklamaci_povolena()',
    'select * from public.anonymizace_kandidati_reklamace(''a8000000-0000-4000-8000-000000000001'', now())',
    'select public.anonymizace_soubory_reklamaci(''a8000000-0000-4000-8000-000000000001'', ''{}'', ''{}'', ''{}'')'
  ] loop
    begin
      execute v_dotaz;
      raise exception 'FAIL správce smí: %', v_dotaz using errcode = 'P0001';
    exception when insufficient_privilege then null;
    end;
  end loop;
  reset role;
  perform set_config('request.jwt.claims', '', true);
end $$;

-- ── 2. Zapnuto, ale servis pravidlo nemá nebo ho ručně nepotvrdil ───────────
update public.app_nastaveni set hodnota = 'zapnuto' where klic = 'anonymizace_reklamaci_bez_karty';
do $$
declare v_s uuid := (select s from t_id);
begin
  delete from public.gdpr_anonymizace_log where service_id = v_s;
  begin
    perform public.anonymizace_provest(v_s, 'cron', null);
    raise exception 'FAIL cron bez ručního potvrzení prošel';
  exception when insufficient_privilege then null;
  end;
  update public.service_settings set config = '{"gdpr":{"anonymizacePoLetech":null}}' where service_id = v_s;
  begin
    perform public.anonymizace_provest(v_s, 'rucne', null);
    raise exception 'FAIL vypnuté pravidlo servisu prošlo';
  exception when invalid_parameter_value then null;
  end;
  if pg_temp.otisk() is distinct from (select o from t_pred) then raise exception 'FAIL data se změnila bez pravidla servisu'; end if;
  update public.service_settings set config = '{"gdpr":{"anonymizacePoLetech":3}}' where service_id = v_s;
end $$;

-- ── 3. Zapnuto: přímé RPC přihlášeného správce (přísnější cesta kvůli triggerům) ──
do $$
declare v jsonb; n integer; v_s uuid := (select s from t_id); v_nahled jsonb;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000a801","role":"authenticated"}', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  v_nahled := public.anonymizace_nahled(v_s);
  v := public.anonymizace_spustit(v_s, 'ANONYMIZOVAT');
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);

  if (v ->> 'pocetReklamaciBezKarty')::int <> 3 or (v ->> 'pocetReklamaci')::int <> 3 or (v ->> 'pocetZakazek')::int <> 0 then
    raise exception 'FAIL počty: %', v;
  end if;
  if (v_nahled ->> 'pocetReklamaciBezKarty')::int <> 3 or jsonb_array_length(v_nahled -> 'reklamaceBezKarty') <> 3
     or (v_nahled ->> 'pocetSouboru')::int <> jsonb_array_length(v -> 'soubory') then
    raise exception 'FAIL náhled nesedí s během: %', v_nahled;
  end if;
  -- Sdílená fotka, fotka zakázky, cizí servis ani otevřená reklamace se nemažou.
  if v -> 'soubory' <> '["a8000000-0000-4000-8000-000000000001/a8000000-0000-4000-8000-000000000d01/osirela.jpg", "a8000000-0000-4000-8000-000000000001/draft/jen-ar01.jpg", "a8000000-0000-4000-8000-000000000001/objednavky/AR01.png", "a8000000-0000-4000-8000-000000000001/objednavky/AR06.png", "a8000000-0000-4000-8000-000000000001/objednavky/AR08.png"]'::jsonb then
    raise exception 'FAIL soubory: %', v -> 'soubory';
  end if;
  select count(*) into n from public.warranty_claims w join t_r r on r.id = w.id
   where r.cekam is distinct from (to_jsonb(w)::text !~* 'tajn|60[0-9 ]*80[0-9]|@example|9876|192\.0\.2|\.jpg|\.png');
  if n <> 0 then raise exception 'FAIL u % reklamací nesedí, co se mělo a nemělo anonymizovat', n; end if;
  -- Záznam zůstává: číslo, stav, IMEI, firma, IČO a kdy a jak byl dán souhlas.
  if not exists (select 1 from public.warranty_claims where code = 'AR01' and service_id = v_s and customer_name = 'Anonymizovaný zákazník' and status = 'hotovo-ar'
      and device_imei = '350000000000000' and customer_ico = '00000000' and customer_company = 'Firma s.r.o.'
      and intake_consent = '{"id":"souhlas-1","signed_at":"2021-01-01T00:00:00Z","method":"signature"}') then
    raise exception 'FAIL reklamace přišla o víc, než měla';
  end if;
  select count(*) into n from public.warranty_claim_history h join t_r r on r.id = h.warranty_claim_id where h.action = 'updated';
  if n <> 0 then raise exception 'FAIL historie: % prázdných záznamů', n; end if;
  if (select to_jsonb(o)::text from public.web_objednavky o where externi_cislo = 'ARO-AR01') ~* 'tajn|601000801|@example|9876|192\.0\.2'
     or (select count(*) from public.web_objednavky where externi_cislo = 'ARO-AR02' and zakaznik_jmeno = 'Tajný web' and souhlas ? 'ip') <> 1 then
    raise exception 'FAIL objednávky z webu';
  end if;
  -- SMS: pryč jen stará konverzace na číslo, které nemá nikdo jiný.
  if (select array_agg(customer_phone order by customer_phone) from public.sms_conversations where service_id = v_s)
     <> array['+420601000802', '+420601000803', '+420601000806'] then
    raise exception 'FAIL SMS';
  end if;
  if (select jsonb_agg(to_jsonb(i)) from public.invoices i where i.service_id = v_s) is distinct from (select faktury from t_pred) then
    raise exception 'FAIL faktura se změnila';
  end if;
  if not exists (select 1 from public.gdpr_anonymizace_log where id = (v ->> 'logId')::uuid and pocet_reklamaci_bez_karty = 3 and cardinality(reklamace_bez_karty) = 3)
     or exists (select 1 from public.tickets where service_id = v_s and code in ('ARZ1', 'ARZ2') and customer_name not like 'Tajný%') then
    raise exception 'FAIL protokol nebo zakázky';
  end if;
  -- Podruhé už není co.
  v := public.anonymizace_provest(v_s, 'cron', null);
  if v ->> 'logId' is not null then raise exception 'FAIL druhý běh něco dělal: %', v; end if;
end $$;

-- ── 4. Noční úloha: po ručním potvrzení pokračuje sama ──────────────────────
do $$
declare v jsonb; v_s uuid := (select s from t_id);
begin
  update public.warranty_claims set status = 'hotovo-ar' where id = 'a8000000-0000-4000-8000-000000000d02';
  v := public.anonymizace_provest(v_s, 'cron', null);
  if (v ->> 'pocetReklamaciBezKarty')::int is distinct from 1 then raise exception 'FAIL cron: %', v; end if;
end $$;

-- ── 5. Protokol: běh majitele aplikace je pro servis „Systém“, ne přezdívka ──
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000a802', 'ar-root@example.com');
insert into public.profiles (id, nickname) values ('00000000-0000-0000-0000-00000000a802', 'Tajná přezdívka')
  on conflict (id) do update set nickname = excluded.nickname;
insert into public.app_nastaveni (klic, hodnota) values ('root_owner_id', '00000000-0000-0000-0000-00000000a802')
  on conflict (klic) do update set hodnota = excluded.hodnota;
do $$
declare v jsonb; v_beh jsonb; v_s uuid := (select s from t_id);
begin
  v := public.anonymizace_provest(v_s, 'rucne', '00000000-0000-0000-0000-00000000a802');
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000a801","role":"authenticated"}', true);
  select b into v_beh from jsonb_array_elements(public.anonymizace_protokol(v_s, 50) -> 'behy') b where b ->> 'id' = v ->> 'logId';
  if v_beh ->> 'spustil' is distinct from 'Systém' then raise exception 'FAIL protokol prozradil majitele aplikace: %', v_beh; end if;
  if not exists (select 1 from jsonb_array_elements(public.anonymizace_protokol(v_s, 50) -> 'behy') b where (b ->> 'pocetReklamaciBezKarty')::int = 3) then
    raise exception 'FAIL protokol nemá počet reklamací bez karty';
  end if;
  perform set_config('request.jwt.claims', '', true);
end $$;

rollback;
\echo 'anonymizace reklamací: vše prošlo'
