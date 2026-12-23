-- Fakturace, etapa 1: číslo dokladu až při vystavení, „po splatnosti“ na serveru.
--
-- 1) Číslo z řady se dosud bralo při prvním uložení konceptu. Koncept
--    vystavený za tři týdny měl nižší číslo než faktury vystavené mezitím
--    a smazaný koncept nechal v řadě díru. Nově koncept nese zástupné číslo
--    „KONCEPT-…“ a číslo z řady dostane v databázi ve chvíli, kdy přestane
--    být konceptem – ve stejné transakci, pro všechny cesty (aplikace, API,
--    automat). Rok řady je rok data vystavení. Variabilní symbol se doplní
--    z čísla, pokud ho koncept nemá.
--    Koncepty se skutečným číslem (starší verze aplikace, API, automat,
--    ručně zadané číslo) si číslo nechávají – nic se nepřečíslovává.
-- 2) Vystavit přímým zápisem jde jen koncept s položkami.
-- 3) „Po splatnosti“ dosud zapisoval prohlížeč při otevření stránky Faktury.
--    Nově to dělá databáze každou hodinu.
--
-- Na existujících datech migrace sama nic nemění. Plánovaná úloha z bodu 3
-- při prvním běhu označí vystavené faktury, kterým už splatnost uběhla
-- a které ještě „po splatnosti“ nejsou – přesně to, co by udělalo první
-- otevření stránky Faktury v servisu.

-- ── 1) + 2) Číslo při vystavení ──────────────────────────────────────────────
create or replace function public.invoices_cislo_pri_vystaveni()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_kod text := '';
  v_prefix text;
  v_cislo text;
  v_pokus integer := 0;
  v_druh text;
begin
  if new.status = 'draft' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status <> 'draft' then
    return new;
  end if;

  -- Přímý zápis klienta: vystavit jde jen koncept, který má položky.
  if tg_op = 'UPDATE' and current_user in ('authenticated', 'anon')
     and not exists (select 1 from public.invoice_items it where it.invoice_id = new.id) then
    raise exception 'Doklad nemá žádnou položku, vystavit ho nejde.' using errcode = '23514';
  end if;

  if new.number !~ '^KONCEPT-' then
    return new;
  end if;

  if new.firma_id is not null then
    select f.kod into v_kod from public.firmy f where f.id = new.firma_id and f.service_id = new.service_id;
  end if;
  v_prefix := case new.kind when 'proforma' then 'ZF' when 'credit_note' then 'DB' else 'FV' end || coalesce(v_kod, '');

  -- Číslo mohl někdo zadat ručně dopředu – takové se přeskočí.
  loop
    v_pokus := v_pokus + 1;
    v_cislo := public.next_invoice_number(new.service_id, v_prefix, extract(year from new.issue_date)::int);
    exit when not exists (
      select 1 from public.invoices i
       where i.service_id = new.service_id and i.number = v_cislo and i.deleted_at is null and i.id <> new.id
    );
    if v_pokus >= 50 then
      raise exception 'Nepodařilo se přidělit číslo dokladu z řady %.', v_prefix using errcode = '23505';
    end if;
  end loop;

  -- Variabilní symbol: stejné pravidlo jako invoiceNumberToVS v aplikaci (číslice
  -- druhu + číslice čísla, nejvýš 10). Doplní se, když chybí – a také když ho
  -- starší verze aplikace (otevřená záložka) odvodila ze zástupného čísla.
  v_druh := case new.kind when 'proforma' then '2' when 'credit_note' then '3' else '1' end;
  if coalesce(btrim(new.variable_symbol), '') = ''
     or btrim(new.variable_symbol) = left(v_druh || regexp_replace(new.number, '[^0-9]', '', 'g'), 10) then
    new.variable_symbol := left(v_druh || regexp_replace(v_cislo, '[^0-9]', '', 'g'), 10);
  end if;
  new.number := v_cislo;
  return new;
end;
$$;
revoke all on function public.invoices_cislo_pri_vystaveni() from public, anon, authenticated;

-- „b_“: po zámku dokladu (a_invoices_zamek), před ostatními triggery faktur.
drop trigger if exists b_invoices_cislo_pri_vystaveni on public.invoices;
create trigger b_invoices_cislo_pri_vystaveni
  before insert or update on public.invoices
  for each row execute function public.invoices_cislo_pri_vystaveni();

-- ── 3) Po splatnosti na serveru ──────────────────────────────────────────────
create or replace function public.faktury_oznac_po_splatnosti()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dnes date := (now() at time zone 'Europe/Prague')::date;
  v_pocet integer;
begin
  with kandidati as (
    select i.id, i.status
      from public.invoices i
     where i.status in ('issued', 'sent')
       and i.kind <> 'credit_note'
       and i.due_date < v_dnes
       and i.deleted_at is null
       for update skip locked
  ), zmenene as (
    update public.invoices i
       set status = 'overdue'
      from kandidati k
     where i.id = k.id
    returning i.id, k.status as puvodni
  ), zapsane as (
    insert into public.invoice_events (invoice_id, type, payload)
    select z.id, 'status_changed', jsonb_build_object('from', z.puvodni, 'to', 'overdue', 'automaticky', true)
      from zmenene z
    returning 1
  )
  select count(*) into v_pocet from zapsane;
  return v_pocet;
end;
$$;
revoke all on function public.faktury_oznac_po_splatnosti() from public, anon, authenticated;
grant execute on function public.faktury_oznac_po_splatnosti() to service_role;

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron není k dispozici – po splatnosti dál označí aplikace při otevření Faktur.';
    return;
  end if;
  create extension if not exists pg_cron;
  perform cron.unschedule('jobi-faktury-po-splatnosti') where exists (select 1 from cron.job where jobname = 'jobi-faktury-po-splatnosti');
  -- Každou hodinu v :07; den se bere v pražském čase.
  perform cron.schedule('jobi-faktury-po-splatnosti', '7 * * * *', 'SELECT public.faktury_oznac_po_splatnosti()');
exception
  when insufficient_privilege or undefined_table or undefined_function or undefined_object then
    raise notice 'pg_cron se nepodařilo nastavit (%). faktury_oznac_po_splatnosti() naplánuj ručně.', sqlerrm;
end $$;
