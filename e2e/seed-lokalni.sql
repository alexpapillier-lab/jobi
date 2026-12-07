-- Testovací data pro E2E testy proti LOKÁLNÍMU Supabase (`supabase start`).
--
-- Pouští se po migracích na čerstvou databázi – v CI při každém běhu
-- (.github/workflows/e2e.yml), místně podle e2e/README.md:
--
--   psql "$DB_URL" -v ON_ERROR_STOP=1 \
--     -v heslo_majitel="$E2E_PASSWORD" -v heslo_technik="$E2E_PASSWORD_TECHNIK" \
--     -f e2e/seed-lokalni.sql
--
-- Hesla do souboru nepatří: chodí jako proměnné psql a CI je pro každý běh
-- generuje (`openssl rand`). Do ostré databáze tenhle soubor NIKDY nepouštějte –
-- zakládá účty se známým heslem. Pojistka dole to odmítne, když databáze
-- vypadá jako produkce (má víc než pár servisů nebo cizí účty).
--
-- Obsah odpovídá tomu, co měl testovací servis „E2E testovaci servis“
-- v produkci 7. 12. 2026 (zjištěno čtecími dotazy): stejná id servisu
-- a účtů, pobočky, nastavení, statusy, nároky, sklad, ceník a fixtura
-- „FIXTURE zakazka bez cisla“. Testovací zbytky (zakázky, zákazníci,
-- „Oprava E2E …“, „E2E-API …“) sem nepatří – testy si je zakládají samy.

\set ON_ERROR_STOP on

begin;

-- ── Pojistka: jen čistá lokální databáze ─────────────────────────────────
do $$
begin
  if (select count(*) from public.services) > 0 then
    raise exception 'Seed E2E patří jen do čerstvé lokální databáze (services už má % řádků).',
      (select count(*) from public.services);
  end if;
  if exists (select 1 from auth.users where email not like '%@jobi.test') then
    raise exception 'V auth.users jsou účty mimo @jobi.test – tohle nevypadá jako lokální testovací databáze.';
  end if;
end $$;

-- ── Účty ────────────────────────────────────────────────────────────────
-- Id jsou stejná jako v produkci, ať testy i úklidové funkce (e2e_uklid)
-- poznají stejné účty. Majitel aplikace (root owner) je id z
-- app_nastaveni.root_owner_id, které zakládají migrace; tady je to jen
-- lokální účet bez známého hesla – potřebuje ho skryté členství, které
-- trigger `pridej_root_ownera` přidá ke každému novému servisu.
create temporary table e2e_ucty (id uuid, email text, heslo text, prezdivka text) on commit drop;
insert into e2e_ucty values
  ('3e2e0000-1111-4222-8333-444455556666', 'e2e@jobi.test',         :'heslo_majitel',                    'E2E majitel test'),
  ('3e2e0000-2222-4222-8333-444455556666', 'e2e-technik@jobi.test', :'heslo_technik',                    'E2E technik'),
  (public.root_owner_id(),                 'root-owner@jobi.test',  encode(extensions.gen_random_bytes(24), 'hex'), null);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change, email_change_token_new,
  email_change_token_current, phone_change, phone_change_token, reauthentication_token
)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email,
       extensions.crypt(heslo, extensions.gen_salt('bf')), now(),
       '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(),
       '', '', '', '', '', '', '', ''
  from e2e_ucty;

insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), id, id::text, 'email',
       jsonb_build_object('sub', id::text, 'email', email, 'email_verified', true, 'phone_verified', false),
       now(), now(), now()
  from e2e_ucty;

insert into public.profiles (id, nickname)
select id, prezdivka from e2e_ucty where prezdivka is not null;

-- ── Servisy ─────────────────────────────────────────────────────────────
-- Triggery k servisu samy založí „Hlavní pobočka“, „Hlavní sklad“ a skryté
-- členství majitele aplikace.
insert into public.services (id, name, active, vat_payer, default_vat_rate, prices_include_vat, public_slug, inventory_availability_mode, zkusebni_do)
values
  -- Testovací servis – v něm běží skoro všechny testy.
  ('882beee7-4564-4d10-8ac6-16dc19240b57', 'E2E testovaci servis', true, true, 21, true, 'e2e-servis', 'boolean', null),
  -- Druhý servis účtu e2e@jobi.test (v produkci ukázkový servis pro snímky
  -- webu). Potřebuje ho test přepnutí servisu ve vypadky.spec.ts.
  ('72de5c11-6c2d-486a-9a44-dd0a9060cf97', 'Servis Novák', true, true, 21, true, null, 'boolean', null),
  -- Servis, do kterého e2e účet NEpatří (naroky.spec.ts: odebraný člověk
  -- s id cizího servisu v prohlížeči).
  ('bbc926bd-25ba-4da1-b528-92b6f1dee24d', 'TEST2', true, true, 21, true, null, 'boolean', null);

-- Nároky trvalé (valid_until null), ať testy nespadnou po zkušebním období.
-- Musí být před dalšími pobočkami – trigger hlídá kvótu poboček.
insert into public.service_entitlements (service_id, module, active, valid_until, note, zdroj)
select '882beee7-4564-4d10-8ac6-16dc19240b57', m, true, null, 'E2E lokálně: trvalé', 'rucne'
  from unnest(array['accounting','branches','api_catalog','api_inventory','invoices','access',
                    'web_formulare','web_cenik','rezervace_ceny','tym','vice_ico','pdf_reporty']) as m;
insert into public.service_entitlements (service_id, module, active, valid_until, note, zdroj)
select '72de5c11-6c2d-486a-9a44-dd0a9060cf97', m, true, null, 'E2E lokálně: trvalé', 'rucne'
  from unnest(array['access','tym']) as m;

insert into public.branches (id, service_id, name, code, is_default, order_index)
values
  ('fc74fdc9-9bab-42c0-8952-be170d788140', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Brno – E2E',    'BE', false, 0),
  ('b0cd8fbf-9d99-4893-9ea4-d2e7bed1e96a', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Ostrava – E2E', 'OE', false, 0);

-- ── Členové ─────────────────────────────────────────────────────────────
insert into public.service_memberships (service_id, user_id, role, capabilities, home_branch_id)
values
  ('882beee7-4564-4d10-8ac6-16dc19240b57', '3e2e0000-1111-4222-8333-444455556666', 'owner', '{}'::jsonb, null),
  ('72de5c11-6c2d-486a-9a44-dd0a9060cf97', '3e2e0000-1111-4222-8333-444455556666', 'owner', '{}'::jsonb, null),
  -- Technik: člen s právy na zakázky, stavy, zákazníky a tisk; domovská
  -- pobočka hlavní (stejně jako v produkci).
  ('882beee7-4564-4d10-8ac6-16dc19240b57', '3e2e0000-2222-4222-8333-444455556666', 'member',
   '{"branch_only": true, "can_adjust_inventory_quantity": false, "can_change_ticket_status": true,
     "can_delete_tickets": false, "can_edit_devices": false, "can_edit_inventory": false,
     "can_edit_service_settings": false, "can_manage_customers": true, "can_manage_documents": false,
     "can_manage_statuses": false, "can_manage_ticket_archive": false, "can_manage_tickets_basic": true,
     "can_print_export": true, "can_use_pokladna": true, "can_view_statistics": true}'::jsonb,
   (select id from public.branches where service_id = '882beee7-4564-4d10-8ac6-16dc19240b57' and is_default));

-- ── Nastavení servisu ───────────────────────────────────────────────────
-- Zkratka je na dvou místech: generátor čísel čte `abbreviation`, aplikace
-- píše obě. Náhradní zařízení, stopky (cas_na_oprave) a rezervace potřebují
-- zakazka.spec.ts a rezervace.spec.ts.
insert into public.service_settings (service_id, config)
values ('882beee7-4564-4d10-8ac6-16dc19240b57', $json${
  "abbreviation": "E2E",
  "cas_na_oprave": true,
  "companyData": {
    "abbreviation": "E2E", "addressCity": "Praha", "addressStreet": "Testovací 1", "addressZip": "110 00",
    "bankAccount": "123456789/0100", "defaultPhonePrefix": "+420", "dic": "CZ12345678",
    "email": "neplatny-email", "iban": "NEPLATNY", "ico": "12345678", "language": "cs",
    "name": "E2E testovaci servis", "phone": "abc", "swift": "GIBACZPX", "website": "www.e2e.test"
  },
  "deviceOptions": {"deviceAccessories": [], "deviceConditions": []},
  "firmyPravidla": [],
  "hodinova_sazba": null,
  "kontrolniSeznamy": [
    {"id": "telefon", "nazev": "Telefon a tablet",
     "klicovaSlova": ["iphone","ipad","samsung","xiaomi","huawei","pixel","telefon","mobil","tablet","galaxy","redmi","honor","oneplus","motorola","nokia"],
     "polozky": ["Displej a dotyk po celé ploše","Přední i zadní kamera, blesk","Mikrofon, reproduktor a sluchátko","Nabíjení a přenos dat konektorem","Tlačítka a vibrace","Wi-Fi, Bluetooth a mobilní síť","Face ID / Touch ID","Šrouby, těsnění a lícování krytu"]},
    {"id": "pocitac", "nazev": "Notebook a počítač",
     "klicovaSlova": ["notebook","laptop","macbook","lenovo","thinkpad","dell","hp","asus","acer","pc","počítač","imac","mac mini"],
     "polozky": ["Start systému a přihlášení","Klávesnice a touchpad","Displej bez vad, jas a barvy","Porty USB, HDMI, čtečka","Wi-Fi a Bluetooth","Baterie a nabíjení","Zvuk a mikrofon, kamera","Teploty a ventilátor pod zátěží"]},
    {"id": "obecne", "nazev": "Obecná kontrola", "klicovaSlova": [],
     "polozky": ["Závada z příjmu odstraněna","Základní funkce zařízení","Vizuální kontrola, čištění","Příslušenství vráceno se zařízením"]}
  ],
  "nahradniZarizeni": [
    {"id": "n_e2e_iphone_se", "kauce": 2000, "nazev": "iPhone SE náhradní (E2E)", "prislusenstvi": "nabíječka", "seriove": "E2E-SN-001"}
  ],
  "odmeny": {"kdy": {"rezim": "vydani"}, "pravidla": [], "verejny_zebricek": true, "zobrazit_v_navigaci": false},
  "onboarding_hidden": true,
  "orders_show_claims_in_list": false,
  "rezervace": {"dny": [1,2,3,4,5], "do": "17:00", "krokMin": 30, "od": "09:00", "uvod": "Testovací servis", "zapnuto": true}
}$json$::jsonb),
  ('72de5c11-6c2d-486a-9a44-dd0a9060cf97', '{"abbreviation": "SN", "companyData": {"abbreviation": "SN", "name": "Servis Novák"}, "onboarding_hidden": true}'::jsonb);

insert into public.service_document_settings (service_id, config)
values ('882beee7-4564-4d10-8ac6-16dc19240b57', '{"autoPrint": {"prijetiReklamaceOnCreate": false, "prijetiReklamaceOnStatusKey": null, "ticketListOnCreate": false, "ticketListOnStatusKey": null, "vydaniReklamaceOnStatusKey": null, "warrantyOnCreate": false, "warrantyOnStatusKey": null}}'::jsonb);

insert into public.service_statuses (service_id, key, label, bg, fg, is_final, order_index)
select s, k, l, bg, '#ffffff', f, o
  from (values
    ('received',  'Přijato',      '#3b82f6', false, 0),
    ('diagnosis', 'Diagnostika',  '#8b5cf6', false, 1),
    ('repair',    'Oprava',       '#f59e0b', false, 2),
    ('testing',   'Testování',    '#10b981', false, 3),
    ('ready',     'Připraveno',   '#06b6d4', false, 4),
    ('completed', 'Dokončeno',    '#059669', true,  5),
    ('cancelled', 'Zrušeno',      '#6b7280', true,  6)
  ) as st(k, l, bg, f, o)
  cross join (values ('882beee7-4564-4d10-8ac6-16dc19240b57'::uuid), ('72de5c11-6c2d-486a-9a44-dd0a9060cf97'::uuid)) as sv(s);

insert into public.invoice_series (service_id, prefix, year, next_value)
values ('882beee7-4564-4d10-8ac6-16dc19240b57', 'FV', extract(year from now())::int, 2);

insert into public.platby_nastaveni (service_id, aktivni, rezim, cena_mesicne, den_platby, poradi)
values ('882beee7-4564-4d10-8ac6-16dc19240b57', false, 'testovaci', 0, 1, 3);

-- ── Ceník: značky, kategorie, modely, opravy ────────────────────────────
-- rezervace.spec.ts bere první veřejnou opravu, která má model.
insert into public.device_brands (id, service_id, name) values
  ('3e482ff6-aea9-479b-ab09-7dc2fcf7959f', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Testovací značka QA'),
  ('4e0b7153-33ab-4984-a606-df09984b0380', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Apple QA'),
  ('706075d2-9972-40cd-b3f0-55ea893dc4b8', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Značka AUDIT');

insert into public.device_categories (id, service_id, brand_id, name, order_index) values
  ('25e708c1-b596-4097-86de-468ef2eaa51d', '882beee7-4564-4d10-8ac6-16dc19240b57', '3e482ff6-aea9-479b-ab09-7dc2fcf7959f', 'Telefony QA', 0),
  ('a482bb2e-cb6a-476f-9789-123b49511e47', '882beee7-4564-4d10-8ac6-16dc19240b57', '4e0b7153-33ab-4984-a606-df09984b0380', 'Telefony', 1),
  ('f3e21b58-71f8-4ada-9e89-348b1e473b23', '882beee7-4564-4d10-8ac6-16dc19240b57', '4e0b7153-33ab-4984-a606-df09984b0380', 'Tablety', 2),
  ('51865e39-1fc4-440c-a151-cffe006ff33b', '882beee7-4564-4d10-8ac6-16dc19240b57', '3e482ff6-aea9-479b-ab09-7dc2fcf7959f', 'Kategorie AUDIT', 3);

insert into public.device_models (id, service_id, category_id, name, order_index) values
  ('91d2b0c1-fb2b-4c2d-b937-07e9fe2f7dd1', '882beee7-4564-4d10-8ac6-16dc19240b57', '25e708c1-b596-4097-86de-468ef2eaa51d', 'Model X QA', 0),
  ('44a4ec02-f2a8-4efc-93c6-38f7adac569a', '882beee7-4564-4d10-8ac6-16dc19240b57', 'a482bb2e-cb6a-476f-9789-123b49511e47', 'iPhone 15', 1),
  ('e1ba0e98-2e84-4323-b099-596106914147', '882beee7-4564-4d10-8ac6-16dc19240b57', 'a482bb2e-cb6a-476f-9789-123b49511e47', 'iPhone 15 Pro', 2),
  ('da144b7f-aa8b-42c1-9e07-69b669acb31f', '882beee7-4564-4d10-8ac6-16dc19240b57', 'f3e21b58-71f8-4ada-9e89-348b1e473b23', 'iPad Pro', 3),
  ('04f9c18c-6ae5-489f-8975-d389532fb478', '882beee7-4564-4d10-8ac6-16dc19240b57', '25e708c1-b596-4097-86de-468ef2eaa51d', 'Model AUDIT', 4),
  ('45346ed1-d265-4d25-a5c6-79ba74258f76', '882beee7-4564-4d10-8ac6-16dc19240b57', '25e708c1-b596-4097-86de-468ef2eaa51d', 'Import model', 5);

insert into public.repairs (id, service_id, name, price, model_ids, order_index) values
  ('3a39e06c-3432-4938-a2b7-7102abb97553', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Výměna displeje QA',       2500, '["91d2b0c1-fb2b-4c2d-b937-07e9fe2f7dd1"]'::jsonb, 0),
  ('b7d63309-8d39-406f-989f-7f05a1898224', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Výměna displeje',          2500, '["44a4ec02-f2a8-4efc-93c6-38f7adac569a"]'::jsonb, 1),
  ('204316f2-391d-4ed6-b4da-09d8d30d658a', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Výměna baterie',           1200, '["44a4ec02-f2a8-4efc-93c6-38f7adac569a"]'::jsonb, 2),
  ('9d753998-2dbe-423a-a7ae-5655f9004638', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Oprava tlačítka napájení',  500, '["44a4ec02-f2a8-4efc-93c6-38f7adac569a"]'::jsonb, 3),
  ('f1c702ec-993a-4f2f-903b-eb6cc2aa50ba', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Výměna zadního skla',      1800, '["e1ba0e98-2e84-4323-b099-596106914147"]'::jsonb, 4),
  ('95a8aacd-4fb3-4bdf-b7c0-7ad228fce0ec', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Výměna baterie',           1300, '["e1ba0e98-2e84-4323-b099-596106914147"]'::jsonb, 5),
  ('7a121e85-ff0d-4101-8e7b-0e683c520132', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Oprava konektoru',          800, '["da144b7f-aa8b-42c1-9e07-69b669acb31f"]'::jsonb, 6),
  ('a9fbe3b6-ca77-4d8a-aeb9-fdd0bb73eeee', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Výměna displeje',          3500, '["da144b7f-aa8b-42c1-9e07-69b669acb31f"]'::jsonb, 7),
  ('eb2d6f33-ede3-4b90-a121-bd7ebaeb8e1d', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Oprava AUDIT',             1990, '["04f9c18c-6ae5-489f-8975-d389532fb478"]'::jsonb, 8),
  ('46d6844b-4843-4b76-b0d5-2f0234ac52d5', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Import oprava 1',           300, '["04f9c18c-6ae5-489f-8975-d389532fb478"]'::jsonb, 9),
  ('00565f50-26d8-422f-9ccb-1aff5d9562b0', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Import oprava 3',           500, '["45346ed1-d265-4d25-a5c6-79ba74258f76"]'::jsonb, 10);

-- ── Sklad ───────────────────────────────────────────────────────────────
-- Testy hledají produkty se slovem AUDIT; „Displej AUDIT“ má dodavatele,
-- jinak by nešlo objednávat díly (objednavky-dilu.spec.ts).
insert into public.inventory_suppliers (id, service_id, name, email, lead_days, order_index)
values ('30e7bc3e-f6cd-4c79-b938-bf9fcd0e0fce', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Dodavatel AUDIT', 'audit@example.test', 3, 0);

insert into public.inventory_product_categories (id, service_id, name, order_index, public_visible)
values ('4b4f1763-b24d-40e2-9ff4-15013dfe6cb3', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Displeje AUDIT', 0, true);

insert into public.inventory_products (id, service_id, name, sku, price, purchase_price, stock, public_stock, min_stock, category_id, supplier_id, supplier_sku, order_index, public_visible)
values
  ('daf8d70f-e248-4625-9ea0-c5f3048ffbd0', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Displej AUDIT', 'DSP-AUDIT', 2500, 1500, 37, 37, 3,
   '4b4f1763-b24d-40e2-9ff4-15013dfe6cb3', '30e7bc3e-f6cd-4c79-b938-bf9fcd0e0fce', 'SUP-123', 0, false),
  ('8ebe3019-df19-4b1e-877e-76cbd3ef680e', '882beee7-4564-4d10-8ac6-16dc19240b57', 'Baterie AUDIT', 'BAT-AUDIT', 800, 550, 9, 9, 5,
   null, '30e7bc3e-f6cd-4c79-b938-bf9fcd0e0fce', null, 1, false);

insert into public.inventory_stock (product_id, warehouse_id, service_id, quantity)
select p.id, w.id, p.service_id, p.stock
  from public.inventory_products p
  join public.inventory_warehouses w on w.service_id = p.service_id and w.is_default
 where p.service_id = '882beee7-4564-4d10-8ac6-16dc19240b57'
on conflict (product_id, warehouse_id) do update set quantity = excluded.quantity;

-- ── Fixtury ─────────────────────────────────────────────────────────────
-- Zakázka bez čísla (vzniká importem nebo veřejným API); drží ji test
-- „zakázka bez čísla nesundá hledání“ v hledani.spec.ts.
insert into public.tickets (service_id, title, customer_name, status, code, branch_id)
values ('882beee7-4564-4d10-8ac6-16dc19240b57', 'FIXTURE zakazka bez cisla', 'FIXTURE zakazka bez cisla', 'received', null,
        (select id from public.branches where service_id = '882beee7-4564-4d10-8ac6-16dc19240b57' and is_default));

-- Starší vystavená (nezaplacená) faktura. faktura-a-nabidka.spec.ts fakturu
-- vystavenou v předchozím testu označí zaplacenou a další test pak bere
-- první fakturu ve filtru „Vystavené“ – v produkci tam vždycky nějaká byla.
with f as (
  insert into public.invoices (service_id, number, variable_symbol, status, issue_date, due_date, taxable_date,
                               currency, subtotal, vat_amount, total, rounding,
                               supplier_name, supplier_ico, customer_name, notes, branch_id)
  values ('882beee7-4564-4d10-8ac6-16dc19240b57',
          'FV' || extract(year from now())::int || '-0001', extract(year from now())::int || '0001', 'issued',
          current_date - 7, current_date + 7, current_date - 7,
          'CZK', 826.45, 173.55, 1000, 0,
          'E2E testovaci servis', '12345678', 'FIXTURE odběratel', 'FIXTURE faktura (seed)',
          (select id from public.branches where service_id = '882beee7-4564-4d10-8ac6-16dc19240b57' and is_default))
  returning id
)
insert into public.invoice_items (invoice_id, sort_order, name, qty, unit, unit_price, vat_rate, line_total)
select id, 0, 'Oprava (FIXTURE)', 1, 'ks', 1000, 21, 1000 from f;

commit;

-- Krátký souhrn do logu CI.
select 'servisy' as co, count(*) as pocet from public.services
union all select 'pobočky E2E', count(*) from public.branches where service_id = '882beee7-4564-4d10-8ac6-16dc19240b57'
union all select 'členové E2E', count(*) from public.service_memberships where service_id = '882beee7-4564-4d10-8ac6-16dc19240b57'
union all select 'nároky E2E', count(*) from public.service_entitlements where service_id = '882beee7-4564-4d10-8ac6-16dc19240b57'
union all select 'účty', count(*) from auth.users;
