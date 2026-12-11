-- EET 2.0 – opravy z nezávislé kontroly (navazuje na 20270120100000_eet.sql)
-- ============================================================================
--
-- 1) Storno / vratka testovací tržby (Playground) po přepnutí firmy do
--    produkce se už neposílá do ostré EET. Storno / vratka ostré tržby jde
--    vždy do produkce, i když je firma mezitím přepnutá na Playground.
-- 2) Přepnutí prostředí ruší jen neodeslané tržby z Playgroundu. Neodeslané
--    ostré tržby (např. čekající na povolení produkce) se nikdy nezahodí –
--    povinnost je evidovat trvá.
-- 3) „Zpráva mohla odejít“ se zapíše PŘED odesláním (eet_odesilam), ne až
--    po odpovědi. Když edge funkce spadne mezi odesláním a zápisem výsledku,
--    Data už nejde změnit (jednotka, EIČ) ani tržbu vyřadit – jinak by
--    opakované zaslání s jinými Daty systém EET vzal jako druhou tržbu.
--    Odeslat smí jen držitel zámku (zamek_id), takže zpráva neodejde ani po
--    vypršení zámku ani po vyřazení / zrušení během odesílání.
-- 4) Výsledek „odlozeno“ (produkce ještě není povolená, výpadek databáze při
--    načtení certifikátu, neočekávaná chyba) = nic neodešlo, zkusí se znovu
--    samo. Dřív skončila tržba v „chyba“ a čekala na ruční „Odeslat znovu“.
--    Kód 8 (technická chyba nebo chyba dat na straně EET) se také opakuje.
-- 5) Platba faktury: poplatník je firma FAKTURY (null = hlavní firma), ne
--    firma zakázky – stejně jako dodavatel na faktuře.
-- 6) Dýško zaměstnanců se neeviduje ani při platbě převodem „na provozovně“.

-- ── 1) Zámek s identitou a nový výsledek ───────────────────────────────────
alter table public.eet_trzby add column if not exists zamek_id uuid;
comment on column public.eet_trzby.zamek_id is 'Identita zámku z eet_vezmi_k_odeslani: odeslat a zapsat výsledek smí jen ten, kdo zámek drží.';

alter table public.eet_pokusy drop constraint if exists eet_pokusy_vysledek_check;
alter table public.eet_pokusy add constraint eet_pokusy_vysledek_check
  check (vysledek in ('potvrzeno', 'chyba', 'timeout', 'sit', 'neznama_odpoved', 'odmitnuto', 'odlozeno'));

create or replace function public.eet_vezmi_k_odeslani(p_limit integer default 20, p_trzba_id uuid default null, p_service_id uuid default null)
returns setof public.eet_trzby
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  update public.eet_trzby t
     set stav = 'odesila', zamek_do = now() + interval '60 seconds', zamek_id = gen_random_uuid(), pokusu = t.pokusu + 1
   where t.id in (
     select x.id from public.eet_trzby x
      where (p_trzba_id is null or x.id = p_trzba_id)
        and (p_service_id is null or x.service_id = p_service_id)
        and ((x.stav in ('ceka', 'chyba_docasna') and x.dalsi_pokus_at <= now())
             or (x.stav = 'odesila' and x.zamek_do < now()))
      order by x.dat_trzby_at, x.created_at
      limit greatest(1, least(coalesce(p_limit, 20), 200))
      for update skip locked
   )
  returning t.*;
end;
$$;
revoke all on function public.eet_vezmi_k_odeslani(integer, uuid, uuid) from public, anon, authenticated;
grant execute on function public.eet_vezmi_k_odeslani(integer, uuid, uuid) to service_role;

-- Těsně před odesláním: ověří, že zámek pořád patří volajícímu a Data jsou
-- ta, ze kterých je zpráva sestavená, a zapíše, že zpráva mohla odejít.
-- false = neodesílat (zámek vypršel a vzal ho někdo jiný, tržba je zrušená,
-- Data se mezitím změnila).
create or replace function public.eet_odesilam(
  p_trzba_id uuid,
  p_zamek_id uuid,
  p_prostredi text,
  p_eic text,
  p_id_jednotky text,
  p_id_pokl text,
  p_porad_cis text,
  p_dat_trzby text,
  p_celk_trzba numeric
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.eet_trzby
     set prvni_odeslano_at = coalesce(prvni_odeslano_at, now()),
         zamek_do = greatest(zamek_do, now() + interval '30 seconds')
   where id = p_trzba_id
     and stav = 'odesila' and zamek_id = p_zamek_id and zamek_do > now()
     and prostredi = p_prostredi and eic = p_eic and id_jednotky = p_id_jednotky
     and id_pokl = p_id_pokl and porad_cis = p_porad_cis and dat_trzby = p_dat_trzby
     and celk_trzba = p_celk_trzba;
  return found;
end;
$$;
revoke all on function public.eet_odesilam(uuid, uuid, text, text, text, text, text, text, numeric) from public, anon, authenticated;
grant execute on function public.eet_odesilam(uuid, uuid, text, text, text, text, text, text, numeric) to service_role;

-- Výsledek pokusu. Nově p_zamek_id: zápis od toho, kdo zámek už nedrží
-- (vypršel a tržbu vzal jiný běh), se jen zaloguje a stav nepřepíše.
drop function if exists public.eet_zapis_vysledek(uuid, uuid, boolean, text, integer, text, text, boolean, jsonb, integer, text, integer, text);
create or replace function public.eet_zapis_vysledek(
  p_trzba_id uuid,
  p_uuid_zpravy uuid,
  p_prvni_zaslani boolean,
  p_vysledek text,
  p_kod integer default null,
  p_text text default null,
  p_pok text default null,
  p_test boolean default null,
  p_varovani jsonb default null,
  p_http integer default null,
  p_transakce text default null,
  p_ms integer default null,
  p_id_jednotky text default null,
  p_zamek_id uuid default null
)
returns public.eet_trzby
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.eet_trzby;
  -- „odmitnuto“ a „odlozeno“ = Jobi zprávu vůbec neposlalo.
  v_odeslano boolean := p_vysledek not in ('odmitnuto', 'odlozeno');
  v_pauza interval;
begin
  select * into t from public.eet_trzby where id = p_trzba_id for update;
  if t.id is null then
    raise exception 'Tržba nenalezena.' using errcode = 'P0002';
  end if;
  if t.stav = 'potvrzeno' then
    return t;
  end if;
  insert into public.eet_pokusy (service_id, trzba_id, uuid_zpravy, prvni_zaslani, prostredi, ms, http, transakce, vysledek, kod, text)
  values (t.service_id, t.id, p_uuid_zpravy, p_prvni_zaslani, t.prostredi, p_ms, p_http, left(p_transakce, 64), p_vysledek, p_kod, left(p_text, 300));

  -- Cizí (prošlý) zámek: potvrzení platí vždy (POK je POK), jinak se stav nemění.
  if p_zamek_id is not null and t.zamek_id is distinct from p_zamek_id and p_vysledek <> 'potvrzeno' then
    if v_odeslano and t.prvni_odeslano_at is null then
      update public.eet_trzby set prvni_odeslano_at = now() where id = t.id returning * into t;
    end if;
    return t;
  end if;

  -- Zrušená během odesílání: zůstane zrušená, ledaže ji server právě potvrdil.
  if t.stav = 'zruseno' and p_vysledek <> 'potvrzeno' then
    update public.eet_trzby set zamek_do = null, zamek_id = null,
           prvni_odeslano_at = case when v_odeslano then coalesce(prvni_odeslano_at, now()) else prvni_odeslano_at end
     where id = t.id returning * into t;
    return t;
  end if;

  -- Opakování: 1, 2, 5, 10, 15, 30 min, pak každou hodinu (48h lhůta).
  v_pauza := case
    when t.pokusu <= 1 then interval '1 minute'
    when t.pokusu = 2 then interval '2 minutes'
    when t.pokusu = 3 then interval '5 minutes'
    when t.pokusu = 4 then interval '10 minutes'
    when t.pokusu = 5 then interval '15 minutes'
    when t.pokusu = 6 then interval '30 minutes'
    else interval '60 minutes'
  end;

  update public.eet_trzby
     set id_jednotky = case when prvni_odeslano_at is null and p_id_jednotky is not null then p_id_jednotky else id_jednotky end,
         prvni_odeslano_at = case when v_odeslano then coalesce(prvni_odeslano_at, now()) else prvni_odeslano_at end,
         zamek_do = null,
         zamek_id = null,
         stav = case
           when p_vysledek = 'potvrzeno' then 'potvrzeno'
           when p_vysledek in ('timeout', 'sit', 'neznama_odpoved', 'odlozeno') then 'chyba_docasna'
           -- −1 a záporné: dočasná chyba EET; 8: technická chyba nebo chyba dat –
           -- opakování se stejnými Daty nic nepokazí a technická chyba přejde.
           when p_vysledek = 'chyba' and (coalesce(p_kod, 0) < 0 or p_kod = 8) then 'chyba_docasna'
           else 'chyba'
         end,
         dalsi_pokus_at = now() + v_pauza,
         pok = case when p_vysledek = 'potvrzeno' then p_pok else pok end,
         potvrzeno_at = case when p_vysledek = 'potvrzeno' then now() else potvrzeno_at end,
         test = coalesce(p_test, test),
         chyba_kod = case when p_vysledek = 'potvrzeno' then null else p_kod end,
         chyba_text = case when p_vysledek = 'potvrzeno' then null else left(p_text, 300) end,
         varovani = coalesce(p_varovani, varovani)
   where id = t.id
  returning * into t;
  return t;
end;
$$;
revoke all on function public.eet_zapis_vysledek(uuid, uuid, boolean, text, integer, text, text, boolean, jsonb, integer, text, integer, text, uuid) from public, anon, authenticated;
grant execute on function public.eet_zapis_vysledek(uuid, uuid, boolean, text, integer, text, text, boolean, jsonb, integer, text, integer, text, uuid) to service_role;

-- ── 2) Obsluha: „Odeslat znovu“ nesahá na tržbu, která se právě odesílá ──
create or replace function public.eet_znovu(p_trzba_id uuid)
returns public.eet_trzby
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.eet_trzby;
begin
  select * into t from public.eet_trzby where id = p_trzba_id for update;
  if t.id is null then
    raise exception 'Tržba nenalezena.' using errcode = 'P0002';
  end if;
  perform public.pokladna_pro_zapis(t.pokladna_id);
  if t.stav in ('potvrzeno', 'zruseno') or (t.stav = 'odesila' and t.zamek_do > now()) then
    return t;
  end if;
  update public.eet_trzby
     set stav = 'ceka',
         dalsi_pokus_at = now(),
         id_jednotky = case when prvni_odeslano_at is null then coalesce(public.eet_jednotka(nastaveni_id, branch_id), id_jednotky) else id_jednotky end
   where id = t.id
  returning * into t;
  return t;
end;
$$;
revoke all on function public.eet_znovu(uuid) from public, anon;
grant execute on function public.eet_znovu(uuid) to authenticated;

-- Vyřadit nejde tržbu, která se právě odesílá (mohla by v EET skončit evidovaná).
create or replace function public.eet_vyradit(p_trzba_id uuid, p_duvod text)
returns public.eet_trzby
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.eet_trzby;
begin
  select * into t from public.eet_trzby where id = p_trzba_id for update;
  if t.id is null or not public.pokladna_spravce(t.service_id) then
    raise exception 'Vyřadit tržbu z EET může majitel nebo správce servisu.' using errcode = '42501';
  end if;
  if not public.servis_smi_pracovat(t.service_id) then
    raise exception 'Servis je vypnutý nebo mu skončil přístup.' using errcode = '42501';
  end if;
  if t.prvni_odeslano_at is not null then
    raise exception 'Tržba už se odesílala do EET – opravte ji stornem platby.' using errcode = '22023';
  end if;
  if t.stav = 'odesila' and t.zamek_do > now() then
    raise exception 'Tržba se právě odesílá do EET – zkuste to za minutu.' using errcode = '22023';
  end if;
  if nullif(btrim(coalesce(p_duvod, '')), '') is null then
    raise exception 'Uveďte důvod.' using errcode = '22023';
  end if;
  update public.eet_trzby set stav = 'zruseno', zruseno_duvod = btrim(p_duvod), zamek_do = null, zamek_id = null
   where id = t.id returning * into t;
  return t;
end;
$$;
revoke all on function public.eet_vyradit(uuid, text) from public, anon;
grant execute on function public.eet_vyradit(uuid, text) to authenticated;

-- ── 3) Poplatník platby faktury = firma faktury ──────────────────────────
create or replace function public.eet_subjekt(p_firma_id uuid, p_ticket_id uuid, p_invoice_id uuid, p_pokladna_branch_id uuid)
returns table (firma_id uuid, branch_id uuid)
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_firma uuid := p_firma_id;
  v_branch uuid;
  v_faktura boolean := false;
begin
  if p_invoice_id is not null then
    -- Faktura je doklad o tržbě: její dodavatel (firma, null = hlavní firma) je
    -- poplatník, i kdyby zakázka mezitím patřila jiné firmě.
    select coalesce(v_firma, i.firma_id), i.branch_id, true into v_firma, v_branch, v_faktura
      from public.invoices i where i.id = p_invoice_id;
  end if;
  if p_ticket_id is not null then
    select case when v_faktura then v_firma else coalesce(v_firma, t.firma_id) end, coalesce(v_branch, t.branch_id)
      into v_firma, v_branch from public.tickets t where t.id = p_ticket_id;
  end if;
  if v_firma is not null then
    return query select v_firma, null::uuid;
    return;
  end if;
  select b.id into v_branch from public.branches b
   where b.id in (v_branch, p_pokladna_branch_id) and btrim(coalesce(b.ico, '')) <> ''
   order by (b.id = v_branch) desc nulls last
   limit 1;
  if v_branch is not null then
    return query select null::uuid, v_branch;
    return;
  end if;
  return query select null::uuid, null::uuid;
end;
$$;
revoke all on function public.eet_subjekt(uuid, uuid, uuid, uuid) from public, anon, authenticated;

-- Faktura zaplacená mimo pokladnu: poplatník podle faktury samotné.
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
     and not exists (
       select 1 from public.pokladna_pohyby h
        where h.druh in ('zakazka', 'faktura') and h.smer = 'prijem'
          and (h.invoice_id = new.id
               or h.ticket_id = new.ticket_id
               or h.ticket_id in (select it.ticket_id from public.invoice_tickets it where it.invoice_id = new.id))
          and not exists (select 1 from public.pokladna_pohyby s where s.storno_id = h.id)
     ) then
    raise exception 'Firma eviduje tržby v EET: platbu hotově nebo kartou zapište v Pokladně, faktura se označí jako zaplacená sama.'
      using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.eet_hlidac_faktury() from public, anon, authenticated;

-- ── 4) Dýško zaměstnanců se neeviduje nikdy ───────────────────────────────
-- (Volba „převod na provozovně“ z okna platby se přenáší i na dýško; dřív
-- tím dýško zaměstnanců prošlo do evidence firmy.)
create or replace function public.eet_ma_evidovat(
  p_smer text, p_druh text, p_zpusob text, p_kategorie text, p_eet_evidovat boolean, p_dysko_evidovat boolean
)
returns boolean
language sql
immutable
set search_path = public
as $$
  select case
    when p_smer <> 'prijem' then false
    when p_druh not in ('zakazka', 'zaloha', 'faktura', 'prijem') then false
    when p_eet_evidovat is false then false
    when p_druh = 'prijem' and lower(btrim(coalesce(p_kategorie, ''))) = 'dýško'
         and not coalesce(p_dysko_evidovat, false) then false
    when p_zpusob = 'transfer' then coalesce(p_eet_evidovat, false)
    else true
  end;
$$;
revoke all on function public.eet_ma_evidovat(text, text, text, text, boolean, boolean) from public, anon;
grant execute on function public.eet_ma_evidovat(text, text, text, text, boolean, boolean) to authenticated, service_role;

-- ── 5) Storno a vratka jdou do prostředí původní tržby ───────────────────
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
    public.eet_cas(new.created_at), date_trunc('second', new.created_at), round(v_castka, 2),
    case when n.eic is null then 'chyba' else 'ceka' end,
    case when n.eic is null then 'Firma nemá vyplněné EIČ.' end
  )
  on conflict (pohyb_id) do nothing;
  return new;
end;
$$;
revoke all on function public.eet_po_pohybu() from public, anon, authenticated;

-- ── 6) Přepnutí prostředí ruší jen testovací tržby ───────────────────────
create or replace function public.eet_nastaveni_uloz(
  p_service_id uuid,
  p_firma_id uuid,
  p_rezim text,
  p_prostredi text,
  p_eic text,
  p_externi_nazev text default null,
  p_dysko_evidovat boolean default true,
  p_branch_id uuid default null
)
returns public.eet_nastaveni
language plpgsql
security definer
set search_path = public
as $$
declare
  n public.eet_nastaveni;
  v_eic text := nullif(upper(regexp_replace(coalesce(p_eic, ''), '\s', '', 'g')), '');
begin
  if not public.pokladna_spravce(p_service_id) then
    raise exception 'EET nastavuje majitel nebo správce servisu.' using errcode = '42501';
  end if;
  if not public.servis_smi_pracovat(p_service_id) then
    raise exception 'Servis je vypnutý nebo mu skončil přístup.' using errcode = '42501';
  end if;
  if p_firma_id is not null and not exists (select 1 from public.firmy f where f.id = p_firma_id and f.service_id = p_service_id) then
    raise exception 'Firma nepatří tomuto servisu.' using errcode = '42501';
  end if;
  if p_branch_id is not null and (p_firma_id is not null or not exists (
       select 1 from public.branches b where b.id = p_branch_id and b.service_id = p_service_id and btrim(coalesce(b.ico, '')) <> '')) then
    raise exception 'Samostatně se EET nastavuje jen pobočce s vlastním IČO.' using errcode = '22023';
  end if;
  if p_rezim not in ('vypnuto', 'jobi', 'externi') or p_prostredi not in ('playground', 'produkce') then
    raise exception 'Neplatný režim nebo prostředí EET.' using errcode = '22023';
  end if;
  if v_eic is not null and v_eic !~ '^CZ[0-9]{8,10}$' then
    raise exception 'EIČ musí mít tvar CZ a 8–10 číslic (obvykle DIČ).' using errcode = '22023';
  end if;
  if p_rezim = 'jobi' and v_eic is null then
    raise exception 'Pro evidenci v Jobi vyplňte EIČ firmy.' using errcode = '22023';
  end if;

  select * into n from public.eet_nastaveni
   where service_id = p_service_id and firma_id is not distinct from p_firma_id
     and branch_id is not distinct from p_branch_id for update;
  if n.id is null then
    insert into public.eet_nastaveni (service_id, firma_id, branch_id, rezim, prostredi, eic, aktivni_od, externi_nazev, dysko_evidovat, updated_by)
    values (p_service_id, p_firma_id, p_branch_id, p_rezim, p_prostredi, v_eic,
            case when p_rezim = 'jobi' then now() end,
            nullif(btrim(coalesce(p_externi_nazev, '')), ''), coalesce(p_dysko_evidovat, true), auth.uid())
    returning * into n;
    return n;
  end if;
  update public.eet_nastaveni
     set rezim = p_rezim,
         prostredi = p_prostredi,
         eic = v_eic,
         aktivni_od = case when p_rezim = 'jobi' then coalesce(case when rezim = 'jobi' and prostredi = p_prostredi then aktivni_od end, now()) end,
         externi_nazev = nullif(btrim(coalesce(p_externi_nazev, '')), ''),
         dysko_evidovat = coalesce(p_dysko_evidovat, true),
         updated_by = auth.uid()
   where id = n.id
  returning * into n;
  -- Do produkce: neodeslané testovací tržby se zruší (nesmí do ostré EET).
  -- Zpět na Playground: neodeslané OSTRÉ tržby zůstávají ve frontě a odejdou
  -- do produkce – evidenční povinnost za ně trvá a zahodit je nejde.
  update public.eet_trzby t
     set stav = 'zruseno', zruseno_duvod = 'Přepnuto do produkce – testovací tržba z Playgroundu se už neodešle.'
   where t.nastaveni_id = n.id and t.prvni_odeslano_at is null
     and t.prostredi = 'playground' and n.prostredi = 'produkce'
     and t.stav in ('ceka', 'odesila', 'chyba', 'chyba_docasna');
  update public.eet_trzby t
     set eic = n.eic
   where t.nastaveni_id = n.id and t.prvni_odeslano_at is null and n.eic is not null
     and t.eic is distinct from n.eic and t.stav in ('ceka', 'chyba', 'chyba_docasna');
  return n;
end;
$$;
revoke all on function public.eet_nastaveni_uloz(uuid, uuid, text, text, text, text, boolean, uuid) from public, anon;
grant execute on function public.eet_nastaveni_uloz(uuid, uuid, text, text, text, text, boolean, uuid) to authenticated;
