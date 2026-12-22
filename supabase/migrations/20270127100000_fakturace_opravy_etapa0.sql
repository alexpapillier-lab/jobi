-- Fakturace, etapa 0: opravy chyb z auditu fakturace (prosinec).
--
-- 1) Rozbité koncepty dobropisů. Dobropis se v aplikaci zakládal se záporným
--    množstvím, které databáze od 20260909180000 odmítá: hlavička se uložila,
--    položky ne. Koncepty dobropisů bez položek jdou do koše (dají se obnovit).
-- 2) Dobropisy nesmí dohromady přesáhnout částku faktury a fakturu, ke které
--    dobropis existuje, nejde stornovat. Hlídá to databáze, takže to platí
--    pro aplikaci i pro API.
-- 3) Pokladna: faktura je zaplacená, až když ji platby pokryjí; stornovaný
--    doklad, dobropis a faktura v cizí měně se v pokladně neplatí; koncept
--    zůstane konceptem; storno zálohy vrátí fakturu mezi vystavené.
-- 4) Zakázky podle IČO bez ohledu na mezery (souhrnná faktura).

-- ── 1) Koncepty dobropisů bez položek ────────────────────────────────────────
with rozbite as (
  update public.invoices i
     set deleted_at = now()
   where coalesce(i.kind, 'invoice') = 'credit_note'
     and i.status = 'draft'
     and i.deleted_at is null
     and not exists (select 1 from public.invoice_items it where it.invoice_id = i.id)
  returning i.id
)
insert into public.invoice_events (invoice_id, type, payload)
select id, 'deleted', jsonb_build_object('duvod', 'koncept dobropisu bez položek (chyba při založení)', 'zdroj', 'migrace')
  from rozbite;

-- ── 2) Strop dobropisů a storno faktury s dobropisem ─────────────────────────
create or replace function public.invoices_hlidac_dobropisu()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_puvodni record;
  v_jine numeric;
  v_cislo text;
begin
  if coalesce(new.kind, 'invoice') = 'credit_note' and new.related_invoice_id is not null
     and new.deleted_at is null and new.status <> 'cancelled'
     and (tg_op = 'INSERT'
          or new.total is distinct from old.total
          or new.status is distinct from old.status
          or new.related_invoice_id is distinct from old.related_invoice_id
          or old.deleted_at is not null) then
    -- Zámek původní faktury seřadí dva souběžné dobropisy za sebe.
    select i.id, i.number, i.total into v_puvodni
      from public.invoices i
     where i.id = new.related_invoice_id and i.service_id = new.service_id
       for update;
    if found then
      select coalesce(sum(abs(d.total)), 0) into v_jine
        from public.invoices d
       where d.related_invoice_id = v_puvodni.id and d.service_id = new.service_id
         and coalesce(d.kind, 'invoice') = 'credit_note'
         and d.deleted_at is null and d.status <> 'cancelled' and d.id <> new.id;
      if v_jine + abs(new.total) > abs(v_puvodni.total) + 0.99 then
        raise exception 'Dobropis přesahuje částku faktury % (faktura % Kč, už dobropisováno % Kč).',
          v_puvodni.number,
          replace(to_char(abs(v_puvodni.total), 'FM999999990.00'), '.', ','),
          replace(to_char(v_jine, 'FM999999990.00'), '.', ',')
          using errcode = '23514';
      end if;
    end if;
  end if;

  if tg_op = 'UPDATE' and new.status = 'cancelled' and old.status is distinct from 'cancelled'
     and coalesce(new.kind, 'invoice') <> 'credit_note' then
    select d.number into v_cislo
      from public.invoices d
     where d.related_invoice_id = new.id and d.service_id = new.service_id
       and coalesce(d.kind, 'invoice') = 'credit_note'
       and d.deleted_at is null and d.status <> 'cancelled'
     order by d.created_at
     limit 1;
    if v_cislo is not null then
      raise exception 'Faktura má dobropis % – stornovat ji nejde. Nejdřív stornujte nebo smažte dobropis.', v_cislo
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.invoices_hlidac_dobropisu() from public, anon, authenticated;

drop trigger if exists trg_invoices_hlidac_dobropisu on public.invoices;
create trigger trg_invoices_hlidac_dobropisu
  before insert or update of total, status, related_invoice_id, deleted_at on public.invoices
  for each row execute function public.invoices_hlidac_dobropisu();

-- ── 3) Pokladna ──────────────────────────────────────────────────────────────
create or replace function public.pokladna_zaplatit(
  p_pokladna_id uuid,
  p_druh text,
  p_castka numeric,
  p_zpusob text,
  p_ticket_id uuid default null,
  p_invoice_id uuid default null,
  p_zaokrouhleni numeric default 0,
  p_popis text default null,
  p_klic uuid default null,
  p_eet_evidovat boolean default null,
  p_zaplaceno_dosud numeric default null,
  p_cas_platby timestamptz default null
)
returns public.pokladna_pohyby
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.pokladny;
  h public.pokladna_pohyby;
  v_ticket_service uuid;
  inv record;
  v_cas timestamptz;
  v_dosud numeric;
  v_invoice_id uuid := p_invoice_id;
  v_uhrazeno numeric;
begin
  p := public.pokladna_pro_zapis(p_pokladna_id);
  if p_klic is not null then
    select * into h from public.pokladna_pohyby where klic = p_klic;
    if h.id is not null then
      if h.service_id <> p.service_id then
        raise exception 'Pohyb nenalezen.' using errcode = 'P0002';
      end if;
      return h;
    end if;
  end if;
  if p_druh not in ('zakazka', 'zaloha', 'faktura') then
    raise exception 'Neznámý druh platby.' using errcode = '22023';
  end if;
  if p_ticket_id is null and p_invoice_id is null then
    raise exception 'Chybí zakázka nebo faktura.' using errcode = '22023';
  end if;
  if p_druh = 'zaloha' and p_ticket_id is null then
    raise exception 'Záloha patří k zakázce.' using errcode = '22023';
  end if;
  if abs(coalesce(p_zaokrouhleni, 0)) >= 1 then
    raise exception 'Zaokrouhlení může být nejvýš ±0,99 Kč.' using errcode = '22023';
  end if;

  if p_ticket_id is not null then
    select service_id into v_ticket_service from public.tickets where id = p_ticket_id and deleted_at is null;
    if v_ticket_service is null or v_ticket_service <> p.service_id then
      raise exception 'Zakázka nenalezena.' using errcode = 'P0002';
    end if;
    perform public.kontrola_pobocky_zakazky(p_ticket_id);
    -- Souběh: dvě zařízení platí tutéž zakázku. Zámek zakázky seřadí platby
    -- za sebou, druhá uvidí první v součtu.
    perform 1 from public.tickets where id = p_ticket_id for update;
  end if;

  if p_invoice_id is not null then
    select id, service_id, status, ticket_id, deleted_at, total, currency, kind into inv from public.invoices where id = p_invoice_id for update;
    if inv.id is null or inv.service_id <> p.service_id or inv.deleted_at is not null then
      raise exception 'Faktura nenalezena.' using errcode = 'P0002';
    end if;
    if p_ticket_id is not null and inv.ticket_id is distinct from p_ticket_id
       and not exists (select 1 from public.invoice_tickets it where it.invoice_id = inv.id and it.ticket_id = p_ticket_id) then
      raise exception 'Faktura nepatří k zakázce.' using errcode = '22023';
    end if;
    if inv.status = 'paid' and p_druh <> 'zaloha' then
      raise exception 'Faktura už je zaplacená.' using errcode = '22023';
    end if;
    if coalesce(inv.kind, 'invoice') = 'credit_note' then
      raise exception 'Dobropis se v Pokladně neplatí. Peníze zákazníkovi vraťte vratkou.' using errcode = '22023';
    end if;
    -- Pokladna je v korunách: faktura v jiné měně by zvedla stav hotovosti o stejné číslo v Kč.
    if upper(coalesce(nullif(btrim(inv.currency), ''), 'CZK')) <> 'CZK' then
      raise exception 'Faktura je v měně %, pokladna v korunách. Úhradu zapište ve Fakturách.', inv.currency using errcode = '22023';
    end if;
    if inv.status = 'cancelled' then
      -- Stornovaný doklad se neplatí. Platba zakázky projde, jen bez odkazu na něj.
      if p_ticket_id is null then
        raise exception 'Faktura je stornovaná.' using errcode = '22023';
      end if;
      v_invoice_id := null;
    end if;
  end if;

  -- Okno platby poslalo, kolik bylo na zakázce zaplaceno, když ho obsluha
  -- otevřela. Když se to mezitím změnilo (platba z jiného zařízení), platba
  -- se odmítne a okno se musí načíst znovu. Kód PT409 = HTTP 409 v PostgRESTu;
  -- 40001 ne: ten PostgREST bere jako konflikt serializace a transakci
  -- opakuje donekonečna (požadavek nikdy neodpoví).
  if p_zaplaceno_dosud is not null and p_ticket_id is not null then
    v_dosud := public.pokladna_zaplaceno_zakazky(p_ticket_id);
    if abs(v_dosud - round(p_zaplaceno_dosud, 2)) >= 0.01 then
      raise exception 'Zakázku mezitím zaplatil někdo jiný (zaplaceno je teď % Kč). Zkontrolujte částku a zaplaťte znovu.',
        replace(to_char(v_dosud, 'FM999999990.00'), '.', ',') using errcode = 'PT409';
    end if;
  end if;
  v_cas := public.pokladna_cas_platby(p_cas_platby);

  insert into public.pokladna_pohyby (service_id, pokladna_id, smer, castka, zpusob, druh, popis, ticket_id, invoice_id, zaokrouhleni, klic, eet_evidovat, cas_platby, created_by)
  values (p.service_id, p.id, 'prijem', round(p_castka, 2), coalesce(p_zpusob, 'cash'), p_druh,
          nullif(btrim(coalesce(p_popis, '')), ''), p_ticket_id, v_invoice_id, round(coalesce(p_zaokrouhleni, 0), 2),
          p_klic, p_eet_evidovat, v_cas, auth.uid())
  returning * into h;

  /* Zaplacená je faktura teprve tehdy, když platby v pokladně (tahle, dřívější
     platby a zálohy zakázky) pokryjí její částku – s tolerancí pod 1 Kč na
     zaokrouhlení hotovosti, stejně jako automatická faktura. Částečná platba
     se zapíše a faktura zůstane k úhradě. Koncept se neplatí: zůstane
     konceptem a zaplaceným se stane při vystavení
     (invoices_auto_zaplaceno_pri_vystaveni). */
  -- Vnořené podmínky: bez faktury není záznam inv přiřazený a číst ho nejde.
  if v_invoice_id is not null and p_druh <> 'zaloha' then
    if inv.status in ('issued', 'sent', 'overdue') then
      v_uhrazeno := public.pokladna_zaplaceno_faktury(v_invoice_id, coalesce(p_ticket_id, inv.ticket_id));
    end if;
    if v_uhrazeno >= inv.total - 0.99 then
      -- Platba z Pokladny: hlídač faktur ji pustí (tržba vzniká tady).
      perform set_config('jobi.pokladna_faktura', v_invoice_id::text, true);
      update public.invoices
         set status = 'paid', paid_at = coalesce(v_cas, now()), payment_method = coalesce(p_zpusob, 'cash')
       where id = v_invoice_id;
      insert into public.invoice_events (invoice_id, type, payload, created_by)
      values (v_invoice_id, 'status_changed', jsonb_build_object('from', inv.status, 'to', 'paid', 'pokladna', p.nazev), auth.uid());
      perform set_config('jobi.pokladna_faktura', '', true);
    end if;
  end if;
  return h;
end;
$$;
revoke all on function public.pokladna_zaplatit(uuid, text, numeric, text, uuid, uuid, numeric, text, uuid, boolean, numeric, timestamptz) from public, anon;
grant execute on function public.pokladna_zaplatit(uuid, text, numeric, text, uuid, uuid, numeric, text, uuid, boolean, numeric, timestamptz) to authenticated;

create or replace function public.pokladna_storno(p_pohyb_id uuid, p_duvod text default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  h public.pokladna_pohyby;
  r public.pokladna_pohyby;
  f record;
  v_pocet integer := 0;
begin
  select * into h from public.pokladna_pohyby where id = p_pohyb_id for update;
  if h.id is null then
    raise exception 'Pohyb nenalezen.' using errcode = 'P0002';
  end if;
  perform public.pokladna_pro_zapis(h.pokladna_id);
  if h.druh = 'storno' then
    raise exception 'Storno se nestornuje.' using errcode = '22023';
  end if;
  if h.druh = 'rozdil' then
    raise exception 'Rozdíl z uzávěrky nejde stornovat. Opravte ho vkladem nebo výběrem.' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.pokladna_pohyby v
     where v.vraceno_z_id = h.id and v.druh = 'vratka'
       and not exists (select 1 from public.pokladna_pohyby s where s.storno_id = v.id)
  ) then
    raise exception 'Z platby už se část vrátila. Nejdřív stornujte vratku, nebo vraťte zbytek.' using errcode = '22023';
  end if;

  for r in
    select * from public.pokladna_pohyby
     where (id = h.id or (h.prevod_id is not null and prevod_id = h.prevod_id))
       and not exists (select 1 from public.pokladna_pohyby s where s.storno_id = pokladna_pohyby.id)
     for update
  loop
    insert into public.pokladna_pohyby (service_id, pokladna_id, smer, castka, zpusob, druh, puvodni_druh, kategorie, popis, ticket_id, invoice_id, zaokrouhleni, prevod_id, storno_id, created_by)
    values (r.service_id, r.pokladna_id, case when r.smer = 'prijem' then 'vydej' else 'prijem' end, r.castka, r.zpusob, 'storno',
            case when r.druh = 'vratka' then r.puvodni_druh else r.druh end,
            r.kategorie, nullif(btrim(coalesce(p_duvod, '')), ''), r.ticket_id, r.invoice_id, r.zaokrouhleni, r.prevod_id, r.id, auth.uid());
    v_pocet := v_pocet + 1;

    /* Storno platby nebo zálohy: faktura zaplacená přes pokladnu, kterou
       zbylé platby už nepokrývají, se vrátí mezi vystavené. Dřív to platilo
       jen pro storno platby s odkazem na fakturu – po stornu zálohy zůstala
       faktura zaplacená. Fakturu zaplacenou jinak (převodem) to nemění. */
    if r.smer = 'prijem' and r.druh in ('zakazka', 'zaloha', 'faktura') then
      for f in
        select i.id, i.total, i.ticket_id
          from public.invoices i
         where i.service_id = r.service_id and i.status = 'paid' and i.deleted_at is null
           and (i.id = r.invoice_id
                or (r.ticket_id is not null and (i.ticket_id = r.ticket_id
                    or exists (select 1 from public.invoice_tickets it where it.invoice_id = i.id and it.ticket_id = r.ticket_id and it.aktivni))))
           and exists (select 1 from public.pokladna_pohyby p
                        where p.invoice_id = i.id and p.smer = 'prijem' and p.druh in ('zakazka', 'faktura'))
           for update of i
      loop
        if public.pokladna_zaplaceno_faktury(f.id, f.ticket_id) < f.total - 0.99 then
          update public.invoices
             set status = 'issued', paid_at = null, payment_method = null
           where id = f.id;
          insert into public.invoice_events (invoice_id, type, payload, created_by)
          values (f.id, 'status_changed', jsonb_build_object('from', 'paid', 'to', 'issued', 'pokladna', 'storno platby'), auth.uid());
        end if;
      end loop;
    end if;
  end loop;

  if v_pocet = 0 then
    raise exception 'Pohyb už je stornovaný.' using errcode = '22023';
  end if;
  return v_pocet;
end;
$$;
revoke all on function public.pokladna_storno(uuid, text) from public, anon;
grant execute on function public.pokladna_storno(uuid, text) to authenticated;

-- Koncept zaplacený přes pokladnu se při vystavení označí jako uhrazený.
create or replace function public.invoices_auto_zaplaceno_pri_vystaveni()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_zaplaceno numeric;
  v_kdy timestamptz;
begin
  -- Platí pro každý koncept se zakázkou, nejen automatický: pokladna koncept
  -- neplatí (pokladna_zaplatit), takže ručně založený by po vystavení zůstal
  -- k úhradě, i když je zakázka zaplacená.
  if old.status <> 'draft' or new.status <> 'issued' or new.ticket_id is null
     or coalesce(new.kind, 'invoice') <> 'invoice' or new.deleted_at is not null then
    return new;
  end if;
  select coalesce(sum(case when p.smer = 'prijem' then 1 else -1 end * (p.castka - p.zaokrouhleni)), 0),
         max(p.created_at) filter (where p.smer = 'prijem')
    into v_zaplaceno, v_kdy
    from public.pokladna_pohyby p
   where p.ticket_id = new.ticket_id and p.service_id = new.service_id
     and coalesce(case when p.druh = 'storno' then p.puvodni_druh end, p.druh) in ('zakazka', 'zaloha', 'faktura');
  if v_zaplaceno > 0 and v_zaplaceno >= new.total - 0.99
     and exists (select 1 from public.pokladna_pohyby p where p.invoice_id = new.id and p.smer = 'prijem') then
    new.status := 'paid';
    new.paid_at := coalesce(v_kdy, now());
    -- Způsob úhrady z poslední platby v pokladně (ruční koncept ho předvyplněný nemá).
    new.payment_method := coalesce(new.payment_method, (
      select p.zpusob from public.pokladna_pohyby p
       where p.invoice_id = new.id and p.smer = 'prijem'
         and not exists (select 1 from public.pokladna_pohyby s where s.storno_id = p.id)
       order by p.created_at desc limit 1), 'cash');
  end if;
  return new;
end;
$$;
revoke all on function public.invoices_auto_zaplaceno_pri_vystaveni() from public, anon, authenticated;

-- ── 4) Zakázky podle IČO bez mezer ───────────────────────────────────────────
-- IČO u zakázky bývá zapsané i s mezerami („123 45 678“); přesné porovnání
-- textu takovou zakázku do souhrnné faktury nedostalo. Běží s právy
-- volajícího, takže člen vidí jen zakázky, které vidí i jinak.
create or replace function public.zakazky_ids_podle_ico(p_service_id uuid, p_ica text[], p_od timestamptz)
returns setof uuid
language sql
stable
security invoker
set search_path = public
as $$
  select t.id
    from public.tickets t
   where t.service_id = p_service_id
     and t.deleted_at is null
     and t.customer_ico is not null
     and regexp_replace(t.customer_ico, '\s', '', 'g') = any (p_ica)
     and (t.completed_at >= p_od or t.updated_at >= p_od);
$$;
revoke all on function public.zakazky_ids_podle_ico(uuid, text[], timestamptz) from public, anon;
grant execute on function public.zakazky_ids_podle_ico(uuid, text[], timestamptz) to authenticated, service_role;
