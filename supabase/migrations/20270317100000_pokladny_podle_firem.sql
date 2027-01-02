-- Pokladny podle firem
-- ============================================================================
--
-- Servis s více firmami může pokladnu přiřadit firmě. Platba zakázky nebo
-- faktury se pak zapíše do pokladny firmy, které doklad patří, i když obsluha
-- (nebo starší verze aplikace) pošle jinou.
--
--   firma_rezim = 'vsechny'  pokladna pro všechny firmy (výchozí, dosavadní chování),
--                 'hlavni'   jen hlavní firma (Údaje firmy),
--                 'firma'    jen firma firma_id.
-- „Hlavní“ je zvlášť, protože firma_id null jinde znamená hlavní firmu.
--
-- Servis, kde jsou všechny pokladny 'vsechny', se nemění: platba jde do
-- předané pokladny. Platba se nikdy neodmítne proto, že firma pokladnu nemá.
-- Vratka, storno, převod, uzávěrka a dosavadní pohyby zůstávají beze změny.
--
-- Přepsané funkce vycházejí z posledního znění:
--   pokladna_uloz      (20261104120000) – nové parametry p_firma_rezim, p_firma_id
--   pokladna_zaplatit  (20270127100000) – zápis do nasměrované pokladny
--   pokladna_zapis     (20270123100000) – dýško k platbě, příjem do pokladny firmy
--   platba_firma       (20270301100000) – navíc pokladna_id, pokladna_nazev, pokladna_sedi

set local lock_timeout = '3s';

-- ── 1) Sloupce ──────────────────────────────────────────────────────────────
alter table public.pokladny add column if not exists firma_rezim text not null default 'vsechny';
-- NO ACTION, ne RESTRICT ani SET NULL: kontroluje se až po doběhnutí kaskády,
-- takže smazání celého servisu projde bez ohledu na pořadí tabulek. Samotnou
-- firmu s přiřazenou pokladnou smazat nejde (set null by porušil podmínku níž).
alter table public.pokladny add column if not exists firma_id uuid references public.firmy(id) on delete no action;
alter table public.pokladny drop constraint if exists pokladny_firma_rezim_check;
alter table public.pokladny add constraint pokladny_firma_rezim_check
  check (firma_rezim in ('vsechny', 'hlavni', 'firma') and (firma_rezim = 'firma') = (firma_id is not null));
create index if not exists pokladny_firma_idx on public.pokladny (firma_id) where firma_id is not null;
comment on column public.pokladny.firma_rezim is 'Komu pokladna patří: vsechny / hlavni (Údaje firmy) / firma (firma_id).';
comment on column public.pokladny.firma_id is 'Firma pokladny; vyplněná právě když firma_rezim = firma.';

drop trigger if exists pokladny_kontrola_firmy on public.pokladny;
create trigger pokladny_kontrola_firmy before insert or update of firma_id, service_id on public.pokladny
  for each row execute function public.kontrola_firmy_dokladu();

-- ── 2) Kam platba patří ─────────────────────────────────────────────────────
-- Firmu určuje eet_subjekt, tedy tatáž funkce jako při zápisu tržby. Vybírá se
-- jen z pokladen na stejné pobočce, případně bez pobočky (ty vidí každý člen)
-- – a to jen když se tím nezmění poplatník. Bez dokladu se nesměruje.
create or replace function public.pokladna_smeruj(p_pokladna_id uuid, p_ticket_id uuid, p_invoice_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  p public.pokladny;
  v_firma uuid;
  v_branch uuid;
  v_bez_pobocky boolean;
  v_cil uuid;
begin
  select * into p from public.pokladny where id = p_pokladna_id;
  if p.id is null or (p_ticket_id is null and p_invoice_id is null)
     or not exists (select 1 from public.pokladny o where o.service_id = p.service_id and o.firma_rezim <> 'vsechny') then
    return p_pokladna_id;
  end if;
  select s.firma_id, s.branch_id into v_firma, v_branch
    from public.eet_subjekt(null, p_ticket_id, p_invoice_id, p.branch_id) s;
  select s.firma_id is not distinct from v_firma and s.branch_id is not distinct from v_branch into v_bez_pobocky
    from public.eet_subjekt(null, p_ticket_id, p_invoice_id, null) s;

  select k.id into v_cil
    from (
      select o.id, o.poradi, o.created_at,
             case
               when o.pro_firmu and o.id = p.id then 1
               when o.pro_firmu and o.stejna_pobocka then 2
               when o.pro_firmu then 3
               when o.firma_rezim = 'vsechny' and o.id = p.id then 4
               when o.firma_rezim = 'vsechny' and o.stejna_pobocka then 5
               when o.firma_rezim = 'vsechny' then 6
             end as krok
        from (
          select x.id, x.poradi, x.created_at, x.firma_rezim,
                 x.branch_id is not distinct from p.branch_id as stejna_pobocka,
                 case x.firma_rezim when 'hlavni' then v_firma is null when 'firma' then x.firma_id = v_firma else false end as pro_firmu
            from public.pokladny x
           where x.service_id = p.service_id and x.archivovana_at is null
             and (x.branch_id is not distinct from p.branch_id or (x.branch_id is null and v_bez_pobocky))
        ) o
    ) k
   where k.krok is not null
   order by k.krok, k.poradi, k.created_at, k.id
   limit 1;
  return coalesce(v_cil, p.id);
end;
$$;
revoke all on function public.pokladna_smeruj(uuid, uuid, uuid) from public, anon, authenticated;

-- ── 3) Správa pokladen ──────────────────────────────────────────────────────
-- Starý podpis se ruší, jinak by volání se 7 argumenty bylo nejednoznačné.
drop function if exists public.pokladna_uloz(uuid, uuid, text, uuid, numeric, integer, boolean);
create or replace function public.pokladna_uloz(
  p_id uuid,
  p_service_id uuid,
  p_nazev text,
  p_branch_id uuid,
  p_pocatecni_stav numeric,
  p_poradi integer default null,
  p_archivovat boolean default false,
  -- Komu pokladna patří; null = neměnit (starší verze aplikace), u nové pokladny 'vsechny'.
  p_firma_rezim text default null,
  p_firma_id uuid default null
)
returns public.pokladny
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.pokladny;
  v_rezim text;
begin
  if not public.pokladna_spravce(p_service_id) then
    raise exception 'Pokladny spravuje majitel nebo správce servisu.' using errcode = '42501';
  end if;
  if not public.servis_smi_pracovat(p_service_id) then
    raise exception 'Servis je vypnutý nebo mu skončil přístup.' using errcode = '42501';
  end if;
  if p_branch_id is not null and not exists (select 1 from public.branches b where b.id = p_branch_id and b.service_id = p_service_id) then
    raise exception 'Pobočka nepatří servisu.' using errcode = '42501';
  end if;
  if coalesce(p_pocatecni_stav, 0) < 0 or coalesce(p_pocatecni_stav, 0) >= 10000000 then
    raise exception 'Neplatný počáteční stav.' using errcode = '22023';
  end if;
  if p_firma_rezim is not null and p_firma_rezim not in ('vsechny', 'hlavni', 'firma') then
    raise exception 'Neznámé přiřazení pokladny k firmě.' using errcode = '22023';
  end if;
  if p_firma_rezim = 'firma' then
    if p_firma_id is null then
      raise exception 'Vyberte firmu, které pokladna patří.' using errcode = '22023';
    end if;
    if not exists (select 1 from public.firmy f where f.id = p_firma_id and f.service_id = p_service_id) then
      raise exception 'Firma nepatří servisu.' using errcode = '42501';
    end if;
  end if;

  if p_id is not null then
    select * into p from public.pokladny where id = p_id and service_id = p_service_id for update;
    if p.id is null then
      raise exception 'Pokladna nenalezena.' using errcode = 'P0002';
    end if;
  end if;
  -- Pobočka s vlastním IČO eviduje pod ním, ne pod hlavní firmou: pokladna by se
  -- tvářila jako hlavní, ale ruční příjem by v EET šel pod firmu pobočky.
  -- Jen při změně, ať jde pokladnu dál přejmenovat nebo archivovat.
  v_rezim := coalesce(p_firma_rezim, p.firma_rezim, 'vsechny');
  if v_rezim = 'hlavni' and (p.id is null or p.firma_rezim <> v_rezim or p.branch_id is distinct from p_branch_id)
     and exists (select 1 from public.eet_subjekt(null, null, null, p_branch_id) s where s.firma_id is not null or s.branch_id is not null) then
    raise exception 'Pobočka má vlastní IČO, její pokladna proto nemůže patřit hlavní firmě. Vyberte firmu pobočky, nebo „Všechny firmy“.' using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.pokladny (service_id, branch_id, nazev, pocatecni_stav, poradi, firma_rezim, firma_id, created_by)
    values (p_service_id, p_branch_id, btrim(p_nazev), coalesce(p_pocatecni_stav, 0),
            coalesce(p_poradi, (select coalesce(max(poradi), 0) + 1 from public.pokladny where service_id = p_service_id)),
            coalesce(p_firma_rezim, 'vsechny'), case when p_firma_rezim = 'firma' then p_firma_id end,
            auth.uid())
    returning * into p;
    return p;
  end if;

  -- Počáteční stav po prvním pohybu změnit nejde – přepsal by celou historii.
  if coalesce(p_pocatecni_stav, 0) <> p.pocatecni_stav
     and exists (select 1 from public.pokladna_pohyby h where h.pokladna_id = p.id) then
    raise exception 'Počáteční stav nejde změnit, pokladna už má pohyby. Použijte vklad nebo výběr.' using errcode = '22023';
  end if;
  update public.pokladny
     set nazev = btrim(p_nazev),
         branch_id = p_branch_id,
         pocatecni_stav = coalesce(p_pocatecni_stav, 0),
         poradi = coalesce(p_poradi, poradi),
         archivovana_at = case when p_archivovat then coalesce(archivovana_at, now()) else null end,
         firma_rezim = coalesce(p_firma_rezim, firma_rezim),
         firma_id = case when p_firma_rezim is null then firma_id when p_firma_rezim = 'firma' then p_firma_id end
   where id = p.id
  returning * into p;
  return p;
end;
$$;
revoke all on function public.pokladna_uloz(uuid, uuid, text, uuid, numeric, integer, boolean, text, uuid) from public, anon;
grant execute on function public.pokladna_uloz(uuid, uuid, text, uuid, numeric, integer, boolean, text, uuid) to authenticated;

-- ── 4) Platba zakázky a faktury ─────────────────────────────────────────────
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
  v_cil uuid;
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

  -- Peníze patří do pokladny firmy, za kterou doklad je. Řídí to server, aby to
  -- platilo i pro starší verze aplikace. Práva se ověří i k cílové pokladně.
  v_cil := public.pokladna_smeruj(p.id, p_ticket_id, v_invoice_id);
  if v_cil <> p.id then
    p := public.pokladna_pro_zapis(v_cil);
  end if;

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

-- ── 5) Ruční pohyb a dýško ──────────────────────────────────────────────────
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
  v_cil uuid;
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
  if p_druh = 'prijem' and p_k_platbe is not null then
    -- Dýško leží tam, kde platba, ke které patří. Jen v servisu, který pokladny
    -- rozděluje podle firem; jinde zůstává u předané pokladny.
    select x.pokladna_id into v_cil from public.pokladna_pohyby x
     where x.id = p_k_platbe and x.service_id = p.service_id
       and exists (select 1 from public.pokladny o where o.service_id = p.service_id and o.firma_rezim <> 'vsechny');
    if v_cil <> p.id then
      p := public.pokladna_pro_zapis(v_cil);
    end if;
  elsif p_druh = 'prijem' and v_firma is null and p.firma_rezim = 'firma' then
    -- Ruční příjem do pokladny firmy je příjem té firmy (i pro EET).
    v_firma := p.firma_id;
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

-- ── 6) Firma a pokladna platby pro okno platby ──────────────────────────────
create or replace function public.platba_firma(p_pokladna_id uuid, p_ticket_id uuid default null, p_invoice_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_service uuid;
  v_pokladna_branch uuid;
  v_firma uuid;
  v_branch uuid;
  v_nazev text;
  v_kod text;
  v_rezim text;
  v_invoice_id uuid := p_invoice_id;
  c public.pokladny;
begin
  select p.service_id, p.branch_id into v_service, v_pokladna_branch from public.pokladny p where p.id = p_pokladna_id;
  if v_service is null or auth.uid() is null
     or not exists (select 1 from public.service_memberships m where m.service_id = v_service and m.user_id = auth.uid()) then
    raise exception 'Pokladna nepatří vašemu servisu.' using errcode = '42501';
  end if;
  if p_ticket_id is not null and not exists (select 1 from public.tickets t where t.id = p_ticket_id and t.service_id = v_service) then
    raise exception 'Zakázka nepatří tomuto servisu.' using errcode = '42501';
  end if;
  if p_invoice_id is not null and not exists (select 1 from public.invoices i where i.id = p_invoice_id and i.service_id = v_service) then
    raise exception 'Faktura nepatří tomuto servisu.' using errcode = '42501';
  end if;

  -- Stornovaná faktura zakázky se k platbě nepřipojí (pokladna_zaplatit), firmu tedy určí zakázka.
  if p_ticket_id is not null and exists (select 1 from public.invoices i where i.id = p_invoice_id and i.status = 'cancelled') then
    v_invoice_id := null;
  end if;
  select * into c from public.pokladny p where p.id = public.pokladna_smeruj(p_pokladna_id, p_ticket_id, v_invoice_id);
  -- Bez dokladu jde o ruční příjem: pokladna firmy ho připíše své firmě (pokladna_zapis).
  select s.firma_id, s.branch_id into v_firma, v_branch
    from public.eet_subjekt(case when p_ticket_id is null and v_invoice_id is null then c.firma_id end, p_ticket_id, v_invoice_id, v_pokladna_branch) s;
  if v_firma is null and v_branch is null
     and not exists (select 1 from public.firmy f where f.service_id = v_service and not f.archivovana) then
    return null;
  end if;

  if v_firma is not null then
    select f.nazev, nullif(btrim(coalesce(f.kod, '')), '') into v_nazev, v_kod from public.firmy f where f.id = v_firma;
  elsif v_branch is not null then
    select coalesce(nullif(btrim(b.company_name), ''), b.name) into v_nazev from public.branches b where b.id = v_branch;
  else
    select nullif(btrim(ss.config -> 'companyData' ->> 'name'), '') into v_nazev from public.service_settings ss where ss.service_id = v_service;
  end if;

  select n.rezim into v_rezim from public.eet_nastaveni n
   where n.service_id = v_service and n.firma_id is not distinct from v_firma and n.branch_id is not distinct from v_branch;

  return jsonb_build_object('nazev', v_nazev, 'kod', v_kod, 'eet', coalesce(v_rezim, 'vypnuto') <> 'vypnuto',
    'pokladna_id', c.id, 'pokladna_nazev', c.nazev,
    'pokladna_sedi', case c.firma_rezim when 'vsechny' then true when 'hlavni' then v_firma is null else c.firma_id is not distinct from v_firma end);
end;
$$;
revoke all on function public.platba_firma(uuid, uuid, uuid) from public, anon;
grant execute on function public.platba_firma(uuid, uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
