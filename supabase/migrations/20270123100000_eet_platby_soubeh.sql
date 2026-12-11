-- EET: souběh plateb, faktury s částečnou platbou, čas platby po výpadku.
--
-- 1) Dvojí platba ze dvou zařízení. Okno platby posílá, kolik bylo na
--    zakázce zaplaceno, když se otevřelo (p_zaplaceno_dosud). Server zamkne
--    zakázku (a fakturu) a platbu odmítne, když se součet mezitím změnil.
--    Starý klient bez parametru projde jako dřív, jen zámek seřadí zápisy.
-- 2) Fakturu nejde označit „zaplaceno hotově / kartou“ mimo Pokladnu, dokud
--    platby v Pokladně (zakázka, záloha, faktura, mínus storna; počítá se
--    stejně jako automatická faktura) nepokryjí celou částku faktury (tolerance pod 1 Kč). Dřív stačila
--    jakákoli dřívější platba a zbytek se do EET nedostal.
-- 3) Skutečný čas platby: když obsluha zapisuje platbu později (výpadek
--    internetu), zadá, kdy zákazník platil. Nejvýš 48 h zpátky, ne do
--    budoucnosti. Uloží se do pokladna_pohyby.cas_platby vedle created_at
--    a created_by (kdy a kdo zapsal); EET ho pošle jako dat_trzby.
--    Pořadové číslo účtenky zůstává podle zápisu, ať se roční řada nerozbije.
-- Nasazené migrace se nemění, funkce se tu definují znovu celé.

alter table public.pokladna_pohyby add column if not exists cas_platby timestamptz;
comment on column public.pokladna_pohyby.cas_platby is 'Skutečný čas platby zapsané později (výpadek). Null = v čase zápisu (created_at). Pro EET dat_trzby.';

-- Kontrola času platby z okna: null = teď.
create or replace function public.pokladna_cas_platby(p_cas timestamptz)
returns timestamptz
language plpgsql
stable
set search_path = public
as $$
begin
  if p_cas is null then
    return null;
  end if;
  if p_cas > now() + interval '2 minutes' then
    raise exception 'Čas platby nemůže být v budoucnosti.' using errcode = '22023';
  end if;
  if p_cas < now() - interval '48 hours' then
    raise exception 'Čas platby může být nejvýš 48 hodin zpátky.' using errcode = '22023';
  end if;
  return date_trunc('second', p_cas);
end;
$$;
revoke all on function public.pokladna_cas_platby(timestamptz) from public, anon;
grant execute on function public.pokladna_cas_platby(timestamptz) to authenticated, service_role;

-- Kolik je na zakázce zaplaceno v pokladnách, které volající vidí – stejně
-- jako zaplacenoPodleZakazek v klientovi (zakázka, záloha, faktura; storno
-- a vratka odečítají; zaokrouhlení není platba za zakázku). Pokladny
-- poboček, které člen nevidí, nepočítá ani server, jinak by okno nesedělo.
create or replace function public.pokladna_zaplaceno_zakazky(p_ticket_id uuid)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(round(sum((case when h.smer = 'prijem' then 1 else -1 end) * (h.castka - coalesce(h.zaokrouhleni, 0))), 2), 0)
    from public.pokladna_pohyby h
    join public.pokladny p on p.id = h.pokladna_id
   where h.ticket_id = p_ticket_id
     and (case when h.druh in ('storno', 'vratka') then h.puvodni_druh else h.druh end) in ('zakazka', 'zaloha', 'faktura')
     and public.pokladna_smi(p.service_id) and public.pobocka_povolena(p.service_id, p.branch_id);
$$;
revoke all on function public.pokladna_zaplaceno_zakazky(uuid) from public, anon;
grant execute on function public.pokladna_zaplaceno_zakazky(uuid) to authenticated;

-- Kolik je na faktuře zaplaceno ve všech pokladnách servisu (pro hlídač):
-- platby s fakturou a platby jejích zakázek. Storno odečítá, vratka ne –
-- stejně jako automatická faktura (faktura_auto_propoj_platby, 20270122100000),
-- aby hlídač nezastavil fakturu, kterou ona podle plateb označí za uhrazenou.
create or replace function public.pokladna_zaplaceno_faktury(p_invoice_id uuid, p_ticket_id uuid)
returns numeric
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select coalesce(round(sum((case when h.smer = 'prijem' then 1 else -1 end) * (h.castka - coalesce(h.zaokrouhleni, 0))), 2), 0)
    from public.pokladna_pohyby h
   where coalesce(case when h.druh = 'storno' then h.puvodni_druh end, h.druh) in ('zakazka', 'zaloha', 'faktura')
     and (h.invoice_id = p_invoice_id
          or h.ticket_id = p_ticket_id
          or h.ticket_id in (select it.ticket_id from public.invoice_tickets it where it.invoice_id = p_invoice_id));
$$;
revoke all on function public.pokladna_zaplaceno_faktury(uuid, uuid) from public, anon, authenticated;

-- ── 1) + 3) Platba ───────────────────────────────────────────────────────
drop function if exists public.pokladna_zaplatit(uuid, text, numeric, text, uuid, uuid, numeric, text, uuid, boolean);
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
    select id, service_id, status, ticket_id, deleted_at into inv from public.invoices where id = p_invoice_id for update;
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
          nullif(btrim(coalesce(p_popis, '')), ''), p_ticket_id, p_invoice_id, round(coalesce(p_zaokrouhleni, 0), 2),
          p_klic, p_eet_evidovat, v_cas, auth.uid())
  returning * into h;

  if p_invoice_id is not null and p_druh <> 'zaloha' then
    -- Platba z Pokladny: hlídač faktur ji pustí (tržba vzniká tady).
    perform set_config('jobi.pokladna_faktura', p_invoice_id::text, true);
    update public.invoices
       set status = 'paid', paid_at = coalesce(v_cas, now()), payment_method = coalesce(p_zpusob, 'cash')
     where id = p_invoice_id;
    insert into public.invoice_events (invoice_id, type, payload, created_by)
    values (p_invoice_id, 'status_changed', jsonb_build_object('from', inv.status, 'to', 'paid', 'pokladna', p.nazev), auth.uid());
    perform set_config('jobi.pokladna_faktura', '', true);
  end if;
  return h;
end;
$$;
revoke all on function public.pokladna_zaplatit(uuid, text, numeric, text, uuid, uuid, numeric, text, uuid, boolean, numeric, timestamptz) from public, anon;
grant execute on function public.pokladna_zaplatit(uuid, text, numeric, text, uuid, uuid, numeric, text, uuid, boolean, numeric, timestamptz) to authenticated;

-- ── Dýško k platbě přebírá její skutečný čas ─────────────────────────────
create or replace function public.pokladna_zapis(
  p_pokladna_id uuid,
  p_druh text,
  p_castka numeric,
  p_zpusob text default 'cash',
  p_kategorie text default null,
  p_popis text default null,
  p_klic uuid default null,
  p_eet_evidovat boolean default null,
  p_firma_id uuid default null,
  -- Dýško k platbě: příjem patří stejné firmě jako platba zakázky / faktury.
  p_k_platbe uuid default null
)
returns public.pokladna_pohyby
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.pokladny;
  h public.pokladna_pohyby;
  v_smer text;
  v_firma uuid := p_firma_id;
  v_cas timestamptz;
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
  v_smer := case p_druh
    when 'prijem' then 'prijem'
    when 'vklad' then 'prijem'
    when 'vydej' then 'vydej'
    when 'vyber' then 'vydej'
    when 'odvod' then 'vydej'
  end;
  if v_smer is null then
    raise exception 'Neznámý druh pohybu.' using errcode = '22023';
  end if;
  if p_druh in ('vklad', 'vyber', 'odvod') and coalesce(p_zpusob, 'cash') <> 'cash' then
    raise exception 'Vklad, výběr a odvod jsou jen v hotovosti.' using errcode = '22023';
  end if;
  if p_firma_id is not null and not exists (select 1 from public.firmy f where f.id = p_firma_id and f.service_id = p.service_id) then
    raise exception 'Firma nepatří servisu.' using errcode = '42501';
  end if;
  if p_k_platbe is not null and p_druh = 'prijem' then
    select x.cas_platby into v_cas from public.pokladna_pohyby x
     where x.id = p_k_platbe and x.service_id = p.service_id;
  end if;
  if v_firma is null and p_k_platbe is not null then
    select s.firma_id into v_firma
      from public.pokladna_pohyby x, public.eet_subjekt(x.firma_id, x.ticket_id, x.invoice_id, null) s
     where x.id = p_k_platbe and x.service_id = p.service_id;
  end if;
  insert into public.pokladna_pohyby (service_id, pokladna_id, smer, castka, zpusob, druh, kategorie, popis, klic, eet_evidovat, firma_id, cas_platby, created_by)
  values (p.service_id, p.id, v_smer, round(p_castka, 2), coalesce(p_zpusob, 'cash'), p_druh,
          nullif(btrim(coalesce(p_kategorie, '')), ''), nullif(btrim(coalesce(p_popis, '')), ''),
          p_klic, case when p_druh = 'prijem' then p_eet_evidovat end,
          case when p_druh = 'prijem' then v_firma end, v_cas, auth.uid())
  returning * into h;
  return h;
end;
$$;
revoke all on function public.pokladna_zapis(uuid, text, numeric, text, text, text, uuid, boolean, uuid, uuid) from public, anon;
grant execute on function public.pokladna_zapis(uuid, text, numeric, text, text, text, uuid, boolean, uuid, uuid) to authenticated;

-- ── 2) Hlídač faktur: zaplaceno mimo Pokladnu jen při plném pokrytí ───────
create or replace function public.eet_hlidac_faktury()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
begin
  if new.status = 'paid' and old.status is distinct from 'paid' and new.payment_method in ('cash', 'card')
     and exists (
       select 1 from public.eet_nastaveni n, public.eet_subjekt(new.firma_id, null, null, new.branch_id) s
        where n.service_id = new.service_id and n.firma_id is not distinct from s.firma_id
          and n.branch_id is not distinct from s.branch_id
          and n.rezim = 'jobi' and n.aktivni_od is not null
     )
     and coalesce(current_setting('jobi.pokladna_faktura', true), '') <> new.id::text
     and public.pokladna_zaplaceno_faktury(new.id, new.ticket_id) < round(new.total, 2) - 0.99 then
    raise exception 'Firma eviduje tržby v EET: platbu hotově nebo kartou zapište v Pokladně, faktura se označí jako zaplacená sama. Platby v Pokladně zatím pokrývají % z % Kč.',
      replace(to_char(public.pokladna_zaplaceno_faktury(new.id, new.ticket_id), 'FM999999990.00'), '.', ','),
      replace(to_char(new.total, 'FM999999990.00'), '.', ',')
      using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.eet_hlidac_faktury() from public, anon, authenticated;

-- ── 3) EET: datum tržby = skutečný čas platby ────────────────────────────
create or replace function public.eet_po_pohybu()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  n public.eet_nastaveni;
  puvodni public.eet_trzby;
  v_firma uuid;
  v_subjekt_branch uuid;
  v_branch uuid;
  v_druh text;
  v_castka numeric;
  v_puvodni_id uuid;
  v_prostredi text;
begin
  select branch_id into v_branch from public.pokladny where id = new.pokladna_id;

  if new.druh in ('storno', 'vratka') then
    select * into puvodni from public.eet_trzby
     where pohyb_id = case when new.druh = 'storno' then new.storno_id else new.vraceno_z_id end
       and stav <> 'zruseno';
    if puvodni.id is null then
      return new;
    end if;
    select * into n from public.eet_nastaveni where id = puvodni.nastaveni_id;
    -- Testovací tržba (Playground) po přepnutí do produkce: její storno nesmí
    -- do ostré EET. Ostrá tržba se stornuje vždy v produkci, i když je firma
    -- mezitím přepnutá na Playground.
    if puvodni.prostredi = 'playground' and n.prostredi = 'produkce' then
      return new;
    end if;
    v_prostredi := puvodni.prostredi;
    v_firma := puvodni.firma_id;
    v_druh := new.druh;
    v_puvodni_id := puvodni.id;
    v_castka := case when new.druh = 'storno' then -puvodni.celk_trzba else -new.castka end;
  else
    select s.firma_id, s.branch_id into v_firma, v_subjekt_branch
      from public.eet_subjekt(new.firma_id, new.ticket_id, new.invoice_id, v_branch) s;
    select * into n from public.eet_nastaveni x
     where x.service_id = new.service_id and x.firma_id is not distinct from v_firma
       and x.branch_id is not distinct from v_subjekt_branch;
    if n.id is null or n.rezim <> 'jobi' or n.aktivni_od is null or new.created_at < n.aktivni_od then
      return new;
    end if;
    if not public.eet_ma_evidovat(new.smer, new.druh, new.zpusob, new.kategorie, new.eet_evidovat, n.dysko_evidovat) then
      return new;
    end if;
    v_prostredi := n.prostredi;
    v_druh := 'trzba';
    v_castka := new.castka;
  end if;

  insert into public.eet_trzby (
    service_id, nastaveni_id, firma_id, pohyb_id, pokladna_id, branch_id, ticket_id, invoice_id,
    druh, puvodni_id, prostredi, eic, id_jednotky, id_pokl, porad_cis, dat_trzby, dat_trzby_at, celk_trzba,
    stav, chyba_text
  ) values (
    new.service_id, n.id, v_firma, new.id, new.pokladna_id, v_branch, new.ticket_id, new.invoice_id,
    v_druh, v_puvodni_id, v_prostredi, coalesce(n.eic, 'CZ00000000'), public.eet_jednotka(n.id, v_branch),
    public.eet_id_pokl(new.pokladna_id), public.eet_dalsi_porad(n.id, new.created_at),
    public.eet_cas(coalesce(new.cas_platby, new.created_at)), date_trunc('second', coalesce(new.cas_platby, new.created_at)), round(v_castka, 2),
    case when n.eic is null then 'chyba' else 'ceka' end,
    case when n.eic is null then 'Firma nemá vyplněné EIČ.' end
  )
  on conflict (pohyb_id) do nothing;
  return new;
end;
$$;
revoke all on function public.eet_po_pohybu() from public, anon, authenticated;
