-- API na faktury (POST/GET /v1/invoices, edge funkce api-invoices)
--
-- Servis může z e-shopu, vlastního webu nebo účetního programu vystavit
-- fakturu v jobi, číst faktury, stáhnout PDF a měnit stav (vystaveno,
-- zaplaceno, storno). Nic se nevystavuje ani neposílá samo – faktura
-- vznikne jen na výslovné volání API s tokenem servisu.
--
--   1) invoices.api_external_id (párování s objednávkou e-shopu, unikátní
--      v servisu), invoices.zdroj (app | api), invoices.api_token_id.
--      Klient (aplikace) tyhle sloupce nastavit nesmí – hlídá trigger.
--   2) api_vystav_fakturu – celé vystavení v JEDNÉ transakci: kontrola
--      vazeb na servis, číslo z řady, faktura, položky, vazba na zakázku,
--      audit. Chyba nespálí číslo ani nenechá fakturu bez položek.
--   3) api_zmen_stav_faktury – vystavit / zaplaceno / storno se zámkem řádku.
--   4) Webhooky invoice.created / invoice.paid / invoice.cancelled –
--      jen když je servis odebírá (výchozí odběr se nemění).
--   5) Soukromý bucket faktury-pdf na uložená PDF (jen service_role).
--
-- Obě funkce volá jen edge funkce pod service_role; anon ani přihlášený
-- uživatel je nespustí (testy supabase/tests/api_faktury.sql).

-- ── 1) Sloupce ───────────────────────────────────────────────────────────────

alter table public.invoices
  add column if not exists api_external_id text
    constraint invoices_api_external_id_delka check (api_external_id is null or length(api_external_id) between 1 and 100),
  add column if not exists zdroj text not null default 'app'
    constraint invoices_zdroj_check check (zdroj in ('app', 'api')),
  add column if not exists api_token_id uuid references public.api_tokens(id) on delete set null;

comment on column public.invoices.api_external_id is
  'Číslo dokladu v systému, který fakturu vystavil přes API (objednávka e-shopu). Unikátní v servisu mezi nesmazanými fakturami.';
comment on column public.invoices.zdroj is
  'Kde faktura vznikla: app = v aplikaci, api = přes veřejné API (POST /v1/invoices).';
comment on column public.invoices.api_token_id is
  'Token, kterým byla faktura vystavena přes API. Po smazání tokenu NULL (zdroj zůstává api).';

create unique index if not exists invoices_api_external_id_unikatni
  on public.invoices (service_id, api_external_id)
  where api_external_id is not null and deleted_at is null;

create index if not exists invoices_service_updated_idx
  on public.invoices (service_id, updated_at desc, id);

-- Aplikace sloupce API nastavovat nesmí: duplikát faktury by jinak zkopíroval
-- api_external_id (a narazil na unikátní index) a kdokoli z týmu by mohl tvrdit,
-- že fakturu vystavilo API. Edge funkce běží jako service_role (auth.uid() null).
create or replace function public.invoices_sloupce_api()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.zdroj := 'app';
    new.api_token_id := null;
    new.api_external_id := null;
  else
    new.zdroj := old.zdroj;
    new.api_token_id := old.api_token_id;
    new.api_external_id := old.api_external_id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_invoices_sloupce_api on public.invoices;
create trigger trg_invoices_sloupce_api
  before insert or update on public.invoices
  for each row execute function public.invoices_sloupce_api();

-- ── 2) Vystavení faktury přes API ────────────────────────────────────────────
--
-- p_faktura: hlavička už ověřená a spočítaná v edge funkci (_shared/fakturyApi.ts):
--   kind, status (draft|issued), external_id, customer_* , customer_id,
--   order_code, related_invoice (id nebo číslo), firma_id, branch_id,
--   issue_date, due_date, taxable_date, currency, notes, payment_method,
--   supplier_*, subtotal, vat_amount, total, rounding, token_name
-- p_polozky: [{ sort_order, name, qty, unit, unit_price, vat_rate, line_total }]
--
-- Vrací { id, number } nebo { chyba: kód, zprava, id?, number? }:
--   external_id  – faktura se stejným external_id už existuje (id, number)
--   vazba        – firma, pobočka, zákazník, zakázka nebo související doklad
--                  do servisu nepatří / neexistuje
--   zakazka      – zakázka je už vyfakturovaná jinde
--   cislo        – číslo z řady už existuje (ručně zadané v aplikaci)
create or replace function public.api_vystav_fakturu(
  p_service_id uuid,
  p_token_id uuid,
  p_faktura jsonb,
  p_polozky jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_kind text := coalesce(p_faktura->>'kind', 'invoice');
  v_status text := coalesce(p_faktura->>'status', 'draft');
  v_ext text := nullif(btrim(coalesce(p_faktura->>'external_id', '')), '');
  v_issue date := (p_faktura->>'issue_date')::date;
  v_firma_id uuid := nullif(p_faktura->>'firma_id', '')::uuid;
  v_branch_id uuid := nullif(p_faktura->>'branch_id', '')::uuid;
  v_customer_id uuid := nullif(p_faktura->>'customer_id', '')::uuid;
  v_order_code text := nullif(btrim(coalesce(p_faktura->>'order_code', '')), '');
  v_related text := nullif(btrim(coalesce(p_faktura->>'related_invoice', '')), '');
  v_kod text := '';
  v_ticket_id uuid;
  v_related_id uuid;
  v_related_number text;
  v_prefix text;
  v_cislo text;
  v_vs text;
  v_id uuid;
  v_existujici record;
  v_zakaznik public.customers%rowtype;
begin
  if p_service_id is null or v_kind not in ('invoice', 'proforma', 'credit_note') or v_status not in ('draft', 'issued') then
    raise exception 'Neplatný požadavek' using errcode = '22023';
  end if;
  if jsonb_typeof(p_polozky) <> 'array' or jsonb_array_length(p_polozky) = 0 then
    raise exception 'Faktura musí mít položky' using errcode = '22023';
  end if;

  if v_ext is not null then
    select i.id, i.number into v_existujici
      from public.invoices i
     where i.service_id = p_service_id and i.api_external_id = v_ext and i.deleted_at is null;
    if found then
      return jsonb_build_object('chyba', 'external_id', 'zprava', 'Faktura s tímto external_id už existuje',
        'id', v_existujici.id, 'number', v_existujici.number);
    end if;
  end if;

  if v_firma_id is not null then
    select f.kod into v_kod from public.firmy f
     where f.id = v_firma_id and f.service_id = p_service_id and not f.archivovana;
    if not found then
      return jsonb_build_object('chyba', 'vazba', 'zprava', 'firma_id v tomto servisu není (nebo je archivovaná)');
    end if;
  end if;

  if v_branch_id is not null and not exists (
    select 1 from public.branches b where b.id = v_branch_id and b.service_id = p_service_id
  ) then
    return jsonb_build_object('chyba', 'vazba', 'zprava', 'branch_id v tomto servisu není');
  end if;

  if v_customer_id is not null then
    select c.* into v_zakaznik
      from public.customers c where c.id = v_customer_id and c.service_id = p_service_id;
    if not found then
      return jsonb_build_object('chyba', 'vazba', 'zprava', 'customer_id v tomto servisu není');
    end if;
  end if;

  if v_order_code is not null then
    select t.id into v_ticket_id from public.tickets t
     where t.service_id = p_service_id and t.code = v_order_code and t.deleted_at is null
     limit 1;
    if v_ticket_id is null then
      return jsonb_build_object('chyba', 'vazba', 'zprava', format('Zakázka %s v tomto servisu není', v_order_code));
    end if;
  end if;

  if v_related is not null then
    select i.id, i.number, i.kind, i.status into v_existujici
      from public.invoices i
     where i.service_id = p_service_id and i.deleted_at is null
       and (i.number = v_related or (v_related ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and i.id = v_related::uuid))
     limit 1;
    if not found then
      return jsonb_build_object('chyba', 'vazba', 'zprava', 'related_invoice v tomto servisu není');
    end if;
    if v_kind = 'credit_note' and (coalesce(v_existujici.kind, 'invoice') <> 'invoice' or v_existujici.status in ('draft', 'cancelled')) then
      return jsonb_build_object('chyba', 'vazba', 'zprava', 'Dobropis jde jen k vystavené, nestornované faktuře');
    end if;
    if v_kind = 'invoice' and (coalesce(v_existujici.kind, 'invoice') <> 'proforma' or v_existujici.status <> 'paid') then
      return jsonb_build_object('chyba', 'vazba', 'zprava', 'U faktury je related_invoice zaplacená zálohová faktura (vyúčtování zálohy)');
    end if;
    v_related_id := v_existujici.id;
    v_related_number := v_existujici.number;
  end if;

  -- Každý druh má vlastní řadu, každá další firma (IČO) taky: FV, FVB, ZF, ZFB…
  v_prefix := case v_kind when 'proforma' then 'ZF' when 'credit_note' then 'DB' else 'FV' end || coalesce(v_kod, '');
  -- Číslo se bere uvnitř bloku s výjimkou: když vložení selže, vrátí se
  -- i posun řady a v číslování nezůstane díra.
  begin
    v_cislo := public.next_invoice_number(p_service_id, v_prefix, extract(year from v_issue)::int);
    v_vs := left(case v_kind when 'proforma' then '2' when 'credit_note' then '3' else '1' end || regexp_replace(v_cislo, '[^0-9]', '', 'g'), 10);
    insert into public.invoices (
      service_id, kind, status, number, variable_symbol, api_external_id, zdroj, api_token_id,
      customer_id, ticket_id, related_invoice_id, firma_id, branch_id,
      issue_date, due_date, taxable_date, currency, notes, payment_method,
      subtotal, vat_amount, total, rounding,
      supplier_name, supplier_ico, supplier_dic, supplier_address, supplier_email, supplier_phone,
      supplier_bank_account, supplier_iban, supplier_swift,
      customer_name, customer_ico, customer_dic, customer_address, customer_email, customer_phone
    ) values (
      p_service_id, v_kind, v_status, v_cislo, v_vs, v_ext, 'api', p_token_id,
      v_customer_id, v_ticket_id, v_related_id, v_firma_id, v_branch_id,
      v_issue, (p_faktura->>'due_date')::date,
      case when v_kind = 'proforma' then null else nullif(p_faktura->>'taxable_date', '')::date end,
      coalesce(p_faktura->>'currency', 'CZK'), nullif(p_faktura->>'notes', ''), nullif(p_faktura->>'payment_method', ''),
      (p_faktura->>'subtotal')::numeric, (p_faktura->>'vat_amount')::numeric, (p_faktura->>'total')::numeric, coalesce((p_faktura->>'rounding')::numeric, 0),
      nullif(p_faktura->>'supplier_name', ''), nullif(p_faktura->>'supplier_ico', ''), nullif(p_faktura->>'supplier_dic', ''),
      nullif(p_faktura->>'supplier_address', ''), nullif(p_faktura->>'supplier_email', ''), nullif(p_faktura->>'supplier_phone', ''),
      nullif(p_faktura->>'supplier_bank_account', ''), nullif(p_faktura->>'supplier_iban', ''), nullif(p_faktura->>'supplier_swift', ''),
      -- Odběratel z požadavku má přednost; chybějící pole doplní zákazník z jobi.
      coalesce(nullif(p_faktura->>'customer_name', ''), v_zakaznik.name),
      coalesce(nullif(p_faktura->>'customer_ico', ''), v_zakaznik.ico),
      coalesce(nullif(p_faktura->>'customer_dic', ''), v_zakaznik.dic),
      coalesce(nullif(p_faktura->>'customer_address', ''),
        nullif(concat_ws(', ', nullif(v_zakaznik.address_street, ''), nullif(btrim(concat_ws(' ', v_zakaznik.address_zip, v_zakaznik.address_city)), '')), '')),
      coalesce(nullif(p_faktura->>'customer_email', ''), v_zakaznik.email),
      coalesce(nullif(p_faktura->>'customer_phone', ''), v_zakaznik.phone)
    )
    returning id into v_id;
  exception when unique_violation then
    -- Souběžné volání se stejným external_id, nebo zakázka už vyfakturovaná
    -- (trigger vazeb zakázek), nebo ručně zadané číslo v aplikaci.
    get stacked diagnostics v_cislo = message_text;
    if v_ext is not null then
      select i.id, i.number into v_existujici from public.invoices i
       where i.service_id = p_service_id and i.api_external_id = v_ext and i.deleted_at is null;
      if found then
        return jsonb_build_object('chyba', 'external_id', 'zprava', 'Faktura s tímto external_id už existuje',
          'id', v_existujici.id, 'number', v_existujici.number);
      end if;
    end if;
    if v_cislo like 'Zakázka%' then
      return jsonb_build_object('chyba', 'zakazka', 'zprava', v_cislo);
    end if;
    return jsonb_build_object('chyba', 'cislo', 'zprava', 'Číslo z řady už existuje – zkuste to znovu');
  end;

  -- Kontrola zákazníka u vystavení: odběratel musí být vyplněný i po doplnění ze zákazníka.
  if v_status = 'issued' and not exists (select 1 from public.invoices i where i.id = v_id and nullif(btrim(i.customer_name), '') is not null) then
    raise exception 'Pro vystavení je povinný odběratel' using errcode = '22023';
  end if;

  insert into public.invoice_items (invoice_id, sort_order, name, qty, unit, unit_price, vat_rate, line_total)
  select v_id, x.sort_order, x.name, x.qty, x.unit, x.unit_price, x.vat_rate, x.line_total
    from jsonb_to_recordset(p_polozky) as x(sort_order int, name text, qty numeric, unit text, unit_price numeric, vat_rate numeric, line_total numeric);

  insert into public.invoice_events (invoice_id, type, payload)
  values (v_id, 'created', jsonb_build_object(
    'number', (select number from public.invoices where id = v_id),
    'total', (p_faktura->>'total')::numeric,
    'items_count', jsonb_array_length(p_polozky),
    'zdroj', 'api', 'token_id', p_token_id, 'token', left(coalesce(p_faktura->>'token_name', ''), 80)
  ));
  if v_status = 'issued' then
    insert into public.invoice_events (invoice_id, type, payload)
    values (v_id, 'status_changed', jsonb_build_object('from', 'draft', 'to', 'issued', 'zdroj', 'api', 'token_id', p_token_id));
  end if;

  return jsonb_build_object('id', v_id, 'number', (select number from public.invoices where id = v_id), 'related_number', v_related_number);
end;
$$;

revoke all on function public.api_vystav_fakturu(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.api_vystav_fakturu(uuid, uuid, jsonb, jsonb) to service_role;

-- ── 3) Změna stavu přes API ──────────────────────────────────────────────────
--
-- p_ref: { id } | { number } | { external_id }
-- p_akce: issue (koncept → vystaveno), paid (→ zaplaceno), cancel (→ storno)
-- Vrací { id, number, status, vysledek: updated | unchanged } nebo { chyba, zprava }.
-- Stejná pravidla jako v aplikaci: zaplacenou fakturu nejde stornovat (dobropis),
-- koncept nejde označit jako zaplacený, stornovaná faktura se už nemění.
create or replace function public.api_zmen_stav_faktury(
  p_service_id uuid,
  p_token_id uuid,
  p_ref jsonb,
  p_akce text,
  p_paid_at timestamptz default null,
  p_payment_method text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  f record;
  v_novy text;
  v_id text := p_ref->>'id';
begin
  if p_akce not in ('issue', 'paid', 'cancel') then
    raise exception 'Neplatná akce' using errcode = '22023';
  end if;
  if p_payment_method is not null and p_payment_method not in ('cash', 'card', 'transfer', 'other') then
    raise exception 'Neplatný způsob platby' using errcode = '22023';
  end if;
  if v_id is not null and v_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return jsonb_build_object('chyba', 'nenalezeno', 'zprava', 'Faktura neexistuje');
  end if;

  select i.id, i.number, i.status, i.kind, i.customer_name, i.supplier_name into f
    from public.invoices i
   where i.service_id = p_service_id and i.deleted_at is null
     and ((v_id is not null and i.id = v_id::uuid)
       or (p_ref ? 'number' and i.number = p_ref->>'number')
       or (p_ref ? 'external_id' and i.api_external_id = p_ref->>'external_id'))
   limit 1
   for update;
  if not found then
    return jsonb_build_object('chyba', 'nenalezeno', 'zprava', 'Faktura neexistuje');
  end if;

  if f.status = 'cancelled' then
    if p_akce = 'cancel' then
      return jsonb_build_object('id', f.id, 'number', f.number, 'status', f.status, 'vysledek', 'unchanged');
    end if;
    return jsonb_build_object('chyba', 'stav', 'zprava', 'Stornovaná faktura se už nemění');
  end if;

  if p_akce = 'issue' then
    if f.status <> 'draft' then
      return jsonb_build_object('id', f.id, 'number', f.number, 'status', f.status, 'vysledek', 'unchanged');
    end if;
    if nullif(btrim(f.customer_name), '') is null then
      return jsonb_build_object('chyba', 'validace', 'zprava', 'Pro vystavení je povinný odběratel – doplňte ho v jobi');
    end if;
    if nullif(btrim(f.supplier_name), '') is null then
      return jsonb_build_object('chyba', 'validace', 'zprava', 'Chybí dodavatel – doplňte Údaje firmy v Nastavení jobi');
    end if;
    if not exists (select 1 from public.invoice_items it where it.invoice_id = f.id and btrim(it.name) <> '') then
      return jsonb_build_object('chyba', 'validace', 'zprava', 'Faktura nemá žádnou položku s názvem');
    end if;
    v_novy := 'issued';
    update public.invoices set status = v_novy where id = f.id;
  elsif p_akce = 'paid' then
    if f.status = 'paid' then
      return jsonb_build_object('id', f.id, 'number', f.number, 'status', f.status, 'vysledek', 'unchanged');
    end if;
    if f.status = 'draft' then
      return jsonb_build_object('chyba', 'stav', 'zprava', 'Koncept nejde označit jako zaplacený – nejdřív ho vystavte (action: issue)');
    end if;
    v_novy := 'paid';
    update public.invoices
       set status = v_novy, paid_at = coalesce(p_paid_at, now()), payment_method = coalesce(p_payment_method, payment_method)
     where id = f.id;
  else
    if f.status = 'paid' then
      return jsonb_build_object('chyba', 'stav', 'zprava', 'Zaplacenou fakturu nejde stornovat – vystavte dobropis (kind: credit_note)');
    end if;
    v_novy := 'cancelled';
    update public.invoices set status = v_novy where id = f.id;
  end if;

  insert into public.invoice_events (invoice_id, type, payload)
  values (f.id, 'status_changed', jsonb_build_object('from', f.status, 'to', v_novy, 'zdroj', 'api', 'token_id', p_token_id));

  return jsonb_build_object('id', f.id, 'number', f.number, 'status', v_novy, 'vysledek', 'updated');
end;
$$;

revoke all on function public.api_zmen_stav_faktury(uuid, uuid, jsonb, text, timestamptz, text) from public, anon, authenticated;
grant execute on function public.api_zmen_stav_faktury(uuid, uuid, jsonb, text, timestamptz, text) to service_role;

-- ── 4) Webhooky faktur ───────────────────────────────────────────────────────

do $$
declare
  c record;
begin
  for c in
    select con.conname, rel.relname
      from pg_constraint con join pg_class rel on rel.oid = con.conrelid
     where rel.relnamespace = 'public'::regnamespace
       and rel.relname in ('api_webhooky', 'api_webhook_doruceni')
       and con.contype = 'c'
       and pg_get_constraintdef(con.oid) like '%order.converted%'
  loop
    execute format('alter table public.%I drop constraint %I', c.relname, c.conname);
  end loop;
end
$$;

alter table public.api_webhooky
  add constraint api_webhooky_udalosti_check check (udalosti <@ array[
    'order.converted', 'ticket.status_changed', 'ticket.completed', 'order.cancelled',
    'invoice.created', 'invoice.paid', 'invoice.cancelled'
  ]);
alter table public.api_webhook_doruceni
  add constraint api_webhook_doruceni_udalost_check check (udalost in (
    'order.converted', 'ticket.status_changed', 'ticket.completed', 'order.cancelled',
    'invoice.created', 'invoice.paid', 'invoice.cancelled', 'ping'
  ));

alter table public.api_webhook_doruceni
  add column if not exists invoice_id uuid references public.invoices(id) on delete set null;
create index if not exists api_webhook_doruceni_invoice_idx on public.api_webhook_doruceni (invoice_id) where invoice_id is not null;

-- Uložení webhooku z aplikace: nově i události faktur (výchozí odběr beze změny).
create or replace function public.api_webhook_ulozit(p_service_id uuid, p_url text, p_udalosti text[], p_aktivni boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text := btrim(coalesce(p_url, ''));
  v_udalosti text[];
  v_id uuid;
  v_tajemstvi text;
begin
  perform public.api_webhook_over_spravce(p_service_id);
  if v_url !~* '^https://[^/?#\s]+' or length(v_url) > 500 then
    raise exception 'Adresa musí začínat https://' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct u order by u), '{}') into v_udalosti
    from unnest(coalesce(p_udalosti, '{}')) u
   where u in ('order.converted', 'ticket.status_changed', 'ticket.completed', 'order.cancelled',
               'invoice.created', 'invoice.paid', 'invoice.cancelled');
  if cardinality(v_udalosti) = 0 then
    raise exception 'Vyberte aspoň jednu událost' using errcode = '22023';
  end if;

  update public.api_webhooky
     set url = v_url, udalosti = v_udalosti, aktivni = coalesce(p_aktivni, true),
         posledni_chyba = null, posledni_chyba_at = null
   where service_id = p_service_id
  returning id into v_id;
  if v_id is not null then
    return jsonb_build_object('id', v_id);
  end if;

  v_tajemstvi := public.api_webhook_nove_tajemstvi_text();
  insert into public.api_webhooky (service_id, url, tajemstvi, udalosti, aktivni, created_by)
  values (p_service_id, v_url, v_tajemstvi, v_udalosti, coalesce(p_aktivni, true), auth.uid())
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'tajemstvi', v_tajemstvi);
end;
$$;
revoke all on function public.api_webhook_ulozit(uuid, text, text[], boolean) from public, anon;
grant execute on function public.api_webhook_ulozit(uuid, text, text[], boolean) to authenticated;

-- Tělo webhooku faktury. Bez položek a bez údajů dodavatele – detail si
-- příjemce přečte přes GET /v1/invoices?id=… (podpis ověří, že zpráva je od jobi).
create or replace function public.api_faktura_webhook_payload(p_invoice_id uuid, p_udalost text)
returns jsonb
language sql
security definer
stable
set search_path = public
as $$
  select jsonb_build_object(
    'event', p_udalost,
    'invoice', jsonb_build_object(
      'id', i.id,
      'number', i.number,
      'kind', coalesce(i.kind, 'invoice'),
      'status', i.status,
      'external_id', i.api_external_id,
      'source', i.zdroj,
      'variable_symbol', i.variable_symbol,
      'currency', i.currency,
      'total', i.total,
      'issue_date', i.issue_date,
      'due_date', i.due_date,
      'paid_at', i.paid_at,
      'payment_method', i.payment_method,
      'customer_name', i.customer_name
    ),
    'updated_at', coalesce(i.updated_at, now())
  )
  from public.invoices i where i.id = p_invoice_id;
$$;
revoke all on function public.api_faktura_webhook_payload(uuid, text) from public, anon, authenticated;
grant execute on function public.api_faktura_webhook_payload(uuid, text) to service_role;

-- Události z faktury (z aplikace i z API): vystavena, zaplacena, stornována.
-- Do fronty jen při aktivním webhooku, který událost odebírá.
create or replace function public.invoices_webhook()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_udalosti text[] := '{}';
  u text;
begin
  if new.deleted_at is not null then
    return null;
  end if;
  if tg_op = 'INSERT' then
    if new.status not in ('draft', 'cancelled') then v_udalosti := array['invoice.created']; end if;
    if new.status = 'paid' then v_udalosti := array_append(v_udalosti, 'invoice.paid'); end if;
  elsif new.status is distinct from old.status then
    if old.status = 'draft' and new.status not in ('draft', 'cancelled') then v_udalosti := array_append(v_udalosti, 'invoice.created'); end if;
    if new.status = 'paid' then v_udalosti := array_append(v_udalosti, 'invoice.paid'); end if;
    if new.status = 'cancelled' then v_udalosti := array_append(v_udalosti, 'invoice.cancelled'); end if;
  end if;
  if cardinality(v_udalosti) = 0 then
    return null;
  end if;
  if not exists (
    select 1 from public.api_webhooky w
     where w.service_id = new.service_id and w.aktivni and w.udalosti && v_udalosti
  ) then
    return null;
  end if;
  foreach u in array v_udalosti loop
    if exists (select 1 from public.api_webhooky w where w.service_id = new.service_id and w.aktivni and u = any (w.udalosti)) then
      insert into public.api_webhook_doruceni (service_id, udalost, payload, invoice_id)
      values (new.service_id, u, public.api_faktura_webhook_payload(new.id, u), new.id);
    end if;
  end loop;
  return null;
end;
$$;
revoke all on function public.invoices_webhook() from public, anon, authenticated;

drop trigger if exists trg_invoices_webhook on public.invoices;
create trigger trg_invoices_webhook
  after insert or update of status on public.invoices
  for each row execute function public.invoices_webhook();

-- ── 5) Uložená PDF faktur z API ──────────────────────────────────────────────
-- Soukromý bucket bez politik pro anon/authenticated: číst a zapisovat smí
-- jen edge funkce (service_role). Cesta <service_id>/<invoice_id>-<otisk>.pdf.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('faktury-pdf', 'faktury-pdf', false, 10485760, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
