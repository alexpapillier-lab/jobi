-- Fakturace, etapa 1: zámek vystaveného dokladu.
--
-- Dosud hlídala vystavenou fakturu jen aplikace (schované tlačítko). Přímým
-- zápisem do tabulky mohl kterýkoli člen servisu přepsat částku, číslo
-- i odběratele vystavené faktury, vrátit zaplacenou do konceptu nebo doklad
-- natrvalo smazat i s historií, a přepsat počitadlo číselné řady.
--
-- Pravidla platí pro PŘÍMÉ zápisy klientů (role authenticated / anon přes
-- REST). Funkce serveru (Pokladna, API, automatická faktura, sloučení
-- zákazníků, úklid testů, smazání servisu) běží pod vlastníkem a zámkem
-- procházejí – ty mění jen to, co mají.
--
--   1) Vystavený doklad (stav jiný než koncept): obsah se nemění, jen stav,
--      úhrada, odeslání, interní poznámka, pobočka, karta zákazníka a údaje
--      o odeslání do účetnictví. Nejde smazat ani dát do koše.
--   2) Stav: jen známé hodnoty, z vystaveného zpět do konceptu ne, stornovaný
--      doklad je konečný, zaplacený nejde stornovat.
--   3) Položky jdou měnit jen u konceptu.
--   4) Číselné řady mění jen funkce next_invoice_number; ta bere jen řady
--      servisu (FV / ZF / DB + kód firmy) a rok kolem dneška.
--
-- Na existujících datech migrace nic nemění. Přidává sloupec vystaveno_at
-- (u starých dokladů zůstane prázdný).

-- ── Kdy doklad opustil koncept ───────────────────────────────────────────────
alter table public.invoices add column if not exists vystaveno_at timestamptz;
comment on column public.invoices.vystaveno_at is
  'Kdy doklad přestal být konceptem (vystavení). Doplňuje trigger; u dokladů vystavených před zavedením je prázdné.';

-- ── Stav jen ze známých hodnot (nové a měněné řádky) ─────────────────────────
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'invoices_status_znamy') then
    alter table public.invoices
      add constraint invoices_status_znamy
      check (status in ('draft', 'issued', 'sent', 'paid', 'overdue', 'cancelled')) not valid;
  end if;
end $$;

-- ── 1) + 2) Zámek dokladu ────────────────────────────────────────────────────
create or replace function public.invoices_zamek()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  -- Co smí klient změnit u vystaveného dokladu.
  c_volne constant text[] := array[
    'status', 'paid_at', 'payment_method', 'sent_at', 'updated_at', 'internal_note', 'vystaveno_at',
    'branch_id', 'customer_id',
    'external_provider', 'external_id', 'external_number', 'external_url', 'exported_at',
    'zdroj', 'api_token_id', 'api_external_id'
  ];
  v_zmenene text;
  v_klient boolean := current_user in ('authenticated', 'anon');
begin
  if tg_op = 'DELETE' then
    if v_klient and old.status <> 'draft' then
      raise exception 'Vystavený doklad % nejde smazat. Stornujte ho, nebo k němu vystavte dobropis.', old.number
        using errcode = '23514';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'draft' and new.vystaveno_at is null then
      new.vystaveno_at := now();
    end if;
    return new;
  end if;

  -- Okamžik vystavení se zapíše pro všechny cesty (aplikace, API, automat).
  if old.status = 'draft' and new.status <> 'draft' and new.vystaveno_at is null then
    new.vystaveno_at := now();
  end if;

  if not v_klient then
    return new;
  end if;

  if new.vystaveno_at is distinct from old.vystaveno_at and not (old.status = 'draft' and new.status <> 'draft') then
    new.vystaveno_at := old.vystaveno_at;
  end if;

  if old.status = 'draft' then
    return new;
  end if;

  -- Vystavený doklad.
  if new.status is distinct from old.status then
    if new.status = 'draft' then
      raise exception 'Vystavený doklad % nejde vrátit do konceptu.', old.number using errcode = '23514';
    end if;
    if old.status = 'cancelled' then
      raise exception 'Stornovaný doklad % už nejde měnit.', old.number using errcode = '23514';
    end if;
    if old.status = 'paid' and new.status = 'cancelled' then
      raise exception 'Zaplacený doklad % nejde stornovat. Vraťte úhradu, nebo vystavte dobropis.', old.number using errcode = '23514';
    end if;
  end if;
  if new.deleted_at is distinct from old.deleted_at then
    raise exception 'Vystavený doklad % nejde smazat. Stornujte ho, nebo k němu vystavte dobropis.', old.number
      using errcode = '23514';
  end if;

  select string_agg(n.key, ', ' order by n.key) into v_zmenene
    from jsonb_each(to_jsonb(new)) n
    join jsonb_each(to_jsonb(old)) o on o.key = n.key
   where n.value is distinct from o.value
     and not (n.key = any (c_volne))
     and n.key <> 'deleted_at';
  if v_zmenene is not null then
    raise exception 'Vystavený doklad % je zamčený, změnit nejde: %. Opravu udělejte dobropisem a novou fakturou.', old.number, v_zmenene
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.invoices_zamek() from public, anon, authenticated;

-- Název začíná „a_“, aby zámek běžel před ostatními triggery faktur (ty by
-- mu jinak stav změnily pod rukama – koncept zaplacený přes pokladnu).
drop trigger if exists a_invoices_zamek on public.invoices;
create trigger a_invoices_zamek
  before insert or update or delete on public.invoices
  for each row execute function public.invoices_zamek();

-- ── 3) Položky jen u konceptu ────────────────────────────────────────────────
-- Starší verze aplikace vystavuje ve dvou zápisech (hlavička jako vystavená,
-- potom položky). Proto jdou položky zapsat ještě 90 s po vystavení; až
-- staré verze doslouží, dá se lhůta zrušit.
create or replace function public.invoice_items_zamek()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_id uuid := case when tg_op = 'DELETE' then old.invoice_id else new.invoice_id end;
  f record;
begin
  -- Jen přímé zápisy klientů; funkce serveru běží pod vlastníkem.
  if current_user not in ('authenticated', 'anon') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  -- Fakturu čte klient pod svými pravidly – položky smí psát jen k té, kterou vidí.
  select i.status, i.number, i.vystaveno_at into f from public.invoices i where i.id = v_id;
  -- Bez faktury jde o mazání spolu s ní (kaskáda) – zápis k cizí faktuře odmítnou pravidla položek.
  if found and f.status <> 'draft' and not (f.vystaveno_at is not null and f.vystaveno_at > now() - interval '90 seconds') then
    raise exception 'Doklad % je vystavený, položky už měnit nejde.', f.number using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and new.invoice_id is distinct from old.invoice_id then
    raise exception 'Položku nejde přesunout na jiný doklad.' using errcode = '23514';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function public.invoice_items_zamek() from public, anon, authenticated;

drop trigger if exists a_invoice_items_zamek on public.invoice_items;
create trigger a_invoice_items_zamek
  before insert or update or delete on public.invoice_items
  for each row execute function public.invoice_items_zamek();

-- ── Historie dokladu se jen připisuje ────────────────────────────────────────
revoke update, delete on public.invoice_events from authenticated, anon;

-- ── 4) Číselné řady ──────────────────────────────────────────────────────────
-- Přímý zápis do počitadla končí; čísla přiděluje jen next_invoice_number.
drop policy if exists invoice_series_insert on public.invoice_series;
drop policy if exists invoice_series_update on public.invoice_series;
revoke insert, update, delete on public.invoice_series from authenticated, anon;

create or replace function public.next_invoice_number(
  p_service_id uuid,
  p_prefix text default 'FV',
  p_year integer default extract(year from now())::integer
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_next integer;
  v_letos integer := extract(year from (now() at time zone 'Europe/Prague'))::int;
  v_kod text;
begin
  if p_service_id is null or p_prefix is null or p_year is null then
    raise exception 'Chybí servis, řada nebo rok.' using errcode = '22023';
  end if;
  -- Backend (service_role, funkce serveru bez přihlášeného uživatele) smí vždy.
  if auth.uid() is not null then
    if not exists (
      select 1 from public.service_memberships m
       where m.service_id = p_service_id and m.user_id = auth.uid()
    ) then
      raise exception 'Nemáte přístup k tomuto servisu.' using errcode = '42501';
    end if;
    -- Jen řady, které servis používá: druh dokladu + kód jedné z jeho firem.
    v_kod := substring(p_prefix from '^(?:FV|ZF|DB)([A-Z]{0,3})$');
    if v_kod is null or (v_kod <> '' and not exists (
      select 1 from public.firmy f where f.service_id = p_service_id and f.kod = v_kod
    )) then
      raise exception 'Neznámá číselná řada „%“.', left(p_prefix, 20) using errcode = '22023';
    end if;
    if p_year not between v_letos - 1 and v_letos + 1 then
      raise exception 'Číslo dokladu jde vzít jen pro loňský, letošní nebo příští rok.' using errcode = '22023';
    end if;
  end if;

  insert into public.invoice_series (service_id, prefix, year, next_value)
  values (p_service_id, p_prefix, p_year, 2)
  on conflict (service_id, prefix, year)
  do update set next_value = invoice_series.next_value + 1
  returning next_value - 1 into v_next;

  return p_prefix || p_year::text || '-' || lpad(v_next::text, 4, '0');
end;
$$;
revoke all on function public.next_invoice_number(uuid, text, integer) from public, anon;
grant execute on function public.next_invoice_number(uuid, text, integer) to authenticated, service_role;
