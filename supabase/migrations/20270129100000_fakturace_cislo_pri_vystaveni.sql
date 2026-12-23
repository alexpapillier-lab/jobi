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
-- Je číslo v servisu obsazené? Kontrola musí vidět celý servis: člen omezený
-- na svou pobočku doklady jiných poboček nevidí, takže by ručně zadané číslo
-- z jiné pobočky nepřeskočil a vystavení by pokaždé skončilo na jedinečnosti
-- (počítadlo řady se s chybou vrátí). Cizímu servisu funkce neodpoví.
create or replace function public.faktura_cislo_obsazeno(p_service_id uuid, p_cislo text, p_krome uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select (auth.uid() is null or exists (
            select 1 from public.service_memberships m
             where m.service_id = p_service_id and m.user_id = auth.uid()))
     and exists (
            select 1 from public.invoices i
             where i.service_id = p_service_id and i.number = p_cislo
               and i.deleted_at is null and i.id is distinct from p_krome);
$$;
revoke all on function public.faktura_cislo_obsazeno(uuid, text, uuid) from public, anon;
grant execute on function public.faktura_cislo_obsazeno(uuid, text, uuid) to authenticated, service_role;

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
  v_zastupna text[] := '{}';
  v_prideleno boolean := false;
  v_vs text;
begin
  if new.status = 'draft' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status <> 'draft' then
    return new;
  end if;

  -- Zástupná čísla, která doklad nesl: z nich mohla starší verze aplikace
  -- (otevřená záložka) odvodit variabilní symbol.
  if tg_op = 'UPDATE' and old.number ~ '^KONCEPT-' then
    v_zastupna := array_append(v_zastupna, old.number);
  end if;

  if new.number ~ '^KONCEPT-' then
    v_zastupna := array_append(v_zastupna, new.number);

    -- Přímý zápis klienta: vystavit jde jen koncept, který má položky.
    -- Hlídá se jen u dokladu se zástupným číslem. Starší verze aplikace posílá
    -- vlastní číslo, nejdřív přepne hlavičku a položky zapíše až potom – tu
    -- kontrola nesmí zastavit (položky jí dovolí zámek dokladu, 90 s).
    if tg_op = 'UPDATE' and current_user in ('authenticated', 'anon')
       and not exists (select 1 from public.invoice_items it where it.invoice_id = new.id) then
      raise exception 'Doklad nemá žádnou položku, vystavit ho nejde.' using errcode = '23514';
    end if;

    if new.firma_id is not null then
      select f.kod into v_kod from public.firmy f where f.id = new.firma_id and f.service_id = new.service_id;
    end if;
    v_prefix := case new.kind when 'proforma' then 'ZF' when 'credit_note' then 'DB' else 'FV' end || coalesce(v_kod, '');

    -- Číslo mohl někdo zadat ručně dopředu – takové se přeskočí. Řada se řídí
    -- rokem data vystavení (prosincový doklad vystavený v lednu pokračuje
    -- v loňské řadě).
    loop
      v_pokus := v_pokus + 1;
      v_cislo := public.next_invoice_number(new.service_id, v_prefix, extract(year from new.issue_date)::int);
      exit when not public.faktura_cislo_obsazeno(new.service_id, v_cislo, new.id);
      if v_pokus >= 50 then
        raise exception 'Nepodařilo se přidělit číslo dokladu z řady %.', v_prefix using errcode = '23505';
      end if;
    end loop;
    new.number := v_cislo;
    v_prideleno := true;
  end if;

  -- Variabilní symbol: stejné pravidlo jako invoiceNumberToVS v aplikaci (číslice
  -- druhu + číslice čísla, nejvýš 10). Doplní se, když po přidělení čísla chybí,
  -- a přepočítá se vždy, když byl odvozen ze zástupného čísla – i tehdy, když
  -- si starší verze aplikace při vystavení dosadila číslo vlastní.
  v_druh := case new.kind when 'proforma' then '2' when 'credit_note' then '3' else '1' end;
  v_vs := coalesce(btrim(new.variable_symbol), '');
  if (v_prideleno and v_vs = '')
     or exists (select 1 from unnest(v_zastupna) z where v_vs = left(v_druh || regexp_replace(z, '[^0-9]', '', 'g'), 10)) then
    new.variable_symbol := left(v_druh || regexp_replace(new.number, '[^0-9]', '', 'g'), 10);
  end if;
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

-- ── 4) Obrat firem počítá i odeslané faktury ─────────────────────────────────
-- firmy_obrat() brala faktury bez zakázky ve stavu vystaveno / zaplaceno / po
-- splatnosti, ale ne „odesláno“. Odeslaná faktura tak z obratu vypadla a vrátila
-- se do něj až po splatnosti – s úlohou výše by se to dělo samo každou hodinu.
-- Odeslaná faktura je vystavený doklad, do obratu patří od začátku. Jinak je
-- funkce beze změny (20261203200000_firmy_obrat.sql).
create or replace function public.firmy_obrat(p_service_id uuid, p_rok integer)
returns table (firma_id uuid, obrat numeric, zakazek bigint, faktur bigint)
language sql
stable
security definer
set search_path = public
as $$
  with povoleno as (
    select public.is_owner_or_admin(p_service_id) as ok
  ),
  hranice as (
    select make_timestamptz(p_rok, 1, 1, 0, 0, 0, 'Europe/Prague') as od,
           make_timestamptz(p_rok + 1, 1, 1, 0, 0, 0, 'Europe/Prague') as do_
  ),
  zakazky as (
    select t.firma_id,
           public.provize_cena(t.performed_repairs, t.discount_type, t.discount_value, '{}'::text[]) as cena
      from public.tickets t
      join public.service_statuses st on st.service_id = t.service_id and st.key = t.status
      cross join hranice h
     where t.service_id = p_service_id
       and t.deleted_at is null
       and st.is_final
       and not public.stav_je_storno(st.key, st.label)
       and t.completed_at >= h.od and t.completed_at < h.do_
  ),
  faktury as (
    select i.firma_id,
           case when i.kind = 'credit_note' then -abs(coalesce(i.total, 0)) else coalesce(i.total, 0) end as cena
      from public.invoices i
      cross join hranice h
     where i.service_id = p_service_id
       and i.deleted_at is null
       and i.kind in ('invoice', 'credit_note')
       and i.status in ('issued', 'sent', 'paid', 'overdue')
       and i.issue_date >= (p_rok::text || '-01-01')::date
       and i.issue_date < ((p_rok + 1)::text || '-01-01')::date
       -- Faktura za zakázku je už v obratu zakázky.
       and i.ticket_id is null
       and not exists (select 1 from public.invoice_tickets it where it.invoice_id = i.id)
  ),
  vse as (
    select firma_id, cena, 1 as z, 0 as f from zakazky
    union all
    select firma_id, cena, 0, 1 from faktury
  )
  select v.firma_id, round(sum(v.cena), 2), sum(v.z)::bigint, sum(v.f)::bigint
    from vse v, povoleno p
   where p.ok
   group by v.firma_id;
$$;

revoke all on function public.firmy_obrat(uuid, integer) from public, anon;
grant execute on function public.firmy_obrat(uuid, integer) to authenticated;
