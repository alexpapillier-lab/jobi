-- EET: jeden poplatník (IČO) = jedno nastavení
-- ============================================================================
--
-- Nastavení EET je řádek na poplatníka: hlavní firma (firma_id i branch_id
-- null), firma z Nastavení → Firmy (firma_id), nebo pobočka s vlastním IČO
-- (branch_id). Funkce eet_subjekt (20270120110000) ale pobočku s vlastním IČO
-- brala jako samostatného poplatníka vždy – i když je její IČO stejné jako
-- IČO hlavní firmy nebo některé firmy servisu. Platba zakázky s firmou šla
-- pod nastavení firmy, prodej bez zakázky nebo starší zakázka bez firmy pod
-- nastavení pobočky. Jeden poplatník tak měl dvě karty v Nastavení → EET,
-- každou s vlastním certifikátem, čísly provozoven a vlastní řadou pořadových
-- čísel tržeb.
--
-- Nově rozhoduje IČO:
--   * pobočka, jejíž IČO se shoduje s hlavní firmou, eviduje pod nastavením
--     hlavní firmy; pobočka se stejným IČO jako firma servisu pod nastavením
--     té firmy. Samostatným poplatníkem zůstává jen pobočka s IČO, které
--     v servisu nikdo jiný nemá. (IČO se porovnává jen podle číslic.)
--   * číslo provozovny se dál bere podle pobočky pokladny (eet_jednotky).
--   * pobočce se shodným IČO nejde založit vlastní nastavení.
--
-- ZMĚNA EXISTUJÍCÍCH ŘÁDKŮ (funkce eet_sloucit_poplatniky): týká se jen
-- řádků eet_nastaveni, které patří pobočce se shodným IČO. Spustí se na konci
-- migrace a pak pokaždé, když shoda IČO vznikne později (změna IČO firmy,
-- pobočky nebo hlavní firmy, založení firmy se stejným IČO).
--   a) Poplatník (firma / hlavní firma) vlastní řádek nemá → řádek pobočky se
--      na něj jen přepíše (firma_id / branch_id). Id řádku zůstává, takže
--      s ním zůstává certifikát (šifra je vázaná na id), čísla provozoven,
--      řada pořadových čísel i tržby.
--   b) Oba řádky existují → vybere se jeden: ten s certifikátem; mají-li ho
--      oba, ten v ostrém prostředí, pak ten s novějším certifikátem, pak ten
--      s tržbami, pak zapnutý; při shodě řádek firmy. Vítěz dostane klíč
--      poplatníka a jeho řada pořadových čísel pokračuje nejméně od čísla,
--      kam došla řada druhého řádku (stejné EIČ nesmí dostat číslo dvakrát).
--   c) Druhý řádek se NEMAŽE, jen se odloží: dostane klíč pobočky (který už
--      nikdo nepoužívá), odlozeno_at, režim „vypnuto“ a aktivni_od null.
--      Jeho tržby zůstávají (storna a doposílání fungují dál). Šifrovaná
--      kopie jeho certifikátu se smaže, když vítěz certifikát má a odložený
--      řádek nemá žádnou tržbu, ke které by ho potřeboval; jinak zůstává.
--      Čísla provozoven jednotlivých poboček, která vítěz nemá, se do něj
--      zkopírují. Výchozí číslo („pro všechny pobočky“) odloženého řádku se
--      v servisu s více pobočkami NEKOPÍRUJE – platilo by i pro pobočky,
--      kde být nemá; tržba bez čísla provozovny počká k řešení.
--   d) Každý krok se zapíše do eet_nastaveni_slouceni (kdo vyhrál, kdo je
--      odložený, proč, co se stalo s certifikátem, a kopie odloženého řádku
--      a jeho čísel provozoven – bez šifry certifikátu).
-- Žádný řádek nastavení ani tržba se nemaže. Jednotka pobočky uložená „pro
-- celého poplatníka“ (branch_id null) se v servisu s více pobočkami převede
-- na tu pobočku, aby po sloučení neplatila pro všechny provozovny firmy.
--
-- Odložený řádek nejde znovu zapnout ani mu nahrát certifikát (starší verze
-- aplikace dostane srozumitelnou chybu). Unikátní klíč poplatníka je nově
-- omezení kontrolované až na konci příkazu, aby šly dva řádky prohodit.

create or replace function public.eet_ico(p text)
returns text
language sql
immutable
as $$ select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') $$;

-- Poplatník, pod kterým eviduje pobočka s vlastním IČO:
--   (null, null)   IČO pobočky = IČO hlavní firmy (Údaje firmy),
--   (firma, null)  IČO pobočky = IČO firmy servisu (nearchivovaná má přednost),
--   (null, pobočka) jinak – pobočka je samostatný poplatník.
-- Pobočka bez IČO nebo neexistující: (null, null).
create or replace function public.eet_poplatnik_pobocky(p_branch_id uuid)
returns table (firma_id uuid, branch_id uuid)
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_service uuid;
  v_ico text;
  v_firma uuid;
begin
  select b.service_id, public.eet_ico(b.ico) into v_service, v_ico from public.branches b where b.id = p_branch_id;
  if v_service is null or v_ico = '' then
    return query select null::uuid, null::uuid;
    return;
  end if;
  if exists (select 1 from public.service_settings ss
              where ss.service_id = v_service and public.eet_ico(ss.config -> 'companyData' ->> 'ico') = v_ico) then
    return query select null::uuid, null::uuid;
    return;
  end if;
  select f.id into v_firma from public.firmy f
   where f.service_id = v_service and public.eet_ico(f.ico) = v_ico
   order by f.archivovana, f.poradi, f.created_at, f.id
   limit 1;
  if v_firma is not null then
    return query select v_firma, null::uuid;
    return;
  end if;
  return query select null::uuid, p_branch_id;
end;
$$;
revoke all on function public.eet_poplatnik_pobocky(uuid) from public, anon, authenticated;

-- Poplatník pokladního pohybu. Proti 20270120110000 se liší jen posledním
-- krokem: pobočka s vlastním IČO se převede na poplatníka podle IČO.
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
    return query select p.firma_id, p.branch_id from public.eet_poplatnik_pobocky(v_branch) p;
    return;
  end if;
  return query select null::uuid, null::uuid;
end;
$$;
revoke all on function public.eet_subjekt(uuid, uuid, uuid, uuid) from public, anon, authenticated;

-- ── Unikátní klíč poplatníka: omezení místo indexu ─────────────────────────
-- Stejný význam (null = hlavní firma / žádná pobočka), ale kontroluje se až na
-- konci příkazu – jedním UPDATE tak jde dvěma řádkům prohodit klíče.
alter table public.eet_nastaveni add column if not exists odlozeno_at timestamptz;
comment on column public.eet_nastaveni.odlozeno_at is 'EET: nastavení pobočky, které po sloučení poplatníků podle IČO přestalo platit (viz eet_nastaveni_slouceni). Nikdo ho už nepoužije; drží jen svoje dřívější tržby.';
drop index if exists public.eet_nastaveni_subjekt_uniq;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'eet_nastaveni_subjekt_uniq' and conrelid = 'public.eet_nastaveni'::regclass) then
    alter table public.eet_nastaveni
      add constraint eet_nastaveni_subjekt_uniq unique nulls not distinct (service_id, firma_id, branch_id)
      deferrable initially immediate;
  end if;
end $$;

-- Pobočce se shodným IČO nejde založit vlastní nastavení a odložené nastavení
-- nejde znovu zapnout (aplikace jejich kartu neukazuje; pojistka pro starší
-- verze aplikace a přímé volání). Pořadová čísla a vypnutí projdou – storna
-- dřívějších tržeb odloženého řádku fungují dál.
create or replace function public.eet_nastaveni_jen_poplatnik()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.branch_id is null or current_setting('jobi.eet_slouceni', true) = '1' then
    return new;
  end if;
  if exists (select 1 from public.eet_poplatnik_pobocky(new.branch_id) p where p.branch_id = new.branch_id) then
    -- Pobočka je (znovu) samostatný poplatník: řádek je její platné nastavení.
    new.odlozeno_at := null;
    return new;
  end if;
  if tg_op = 'INSERT'
     or (new.rezim is distinct from old.rezim and new.rezim <> 'vypnuto')
     or new.prostredi is distinct from old.prostredi
     or new.eic is distinct from old.eic
     or (new.cert_otisk is distinct from old.cert_otisk and new.cert_otisk is not null) then
    raise exception 'Pobočka má stejné IČO jako firma servisu – EET se nastavuje u té firmy, ne zvlášť u pobočky.' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.eet_nastaveni_jen_poplatnik() from public, anon, authenticated;
drop trigger if exists eet_nastaveni_jen_poplatnik on public.eet_nastaveni;
create trigger eet_nastaveni_jen_poplatnik before insert or update on public.eet_nastaveni
  for each row execute function public.eet_nastaveni_jen_poplatnik();

-- Záznam o sloučení nastavení (nic se nemaže; tady je vidět, co se stalo).
create table if not exists public.eet_nastaveni_slouceni (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete cascade,
  pobocka_id uuid,
  vitez_id uuid,
  odlozeny_id uuid,
  duvod text not null,
  odlozeny_radek jsonb,
  created_at timestamptz not null default now()
);
comment on table public.eet_nastaveni_slouceni is 'EET: záznam o sloučení nastavení pobočky se shodným IČO do nastavení poplatníka (migrace 20270211100000). odlozeny_radek = kopie řádku, který přestal platit, a jeho čísel provozoven (bez šifry certifikátu). Jen pro správu, klienti nečtou.';
alter table public.eet_nastaveni_slouceni enable row level security;
revoke all on public.eet_nastaveni_slouceni from anon, authenticated;
-- Stejná brána jako ostatní tabulky EET (klienti sem stejně nemají práva).
drop trigger if exists trg_brana_zapisu on public.eet_nastaveni_slouceni;
create trigger trg_brana_zapisu before insert or update or delete on public.eet_nastaveni_slouceni
  for each row execute function public._brana_zapisu();

drop function if exists public.eet_sloucit_poplatniky();
create or replace function public.eet_sloucit_poplatniky(p_service_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  r record;
  x public.eet_nastaveni;
  v_r_cert boolean; v_x_cert boolean;
  v_r_trzby boolean; v_x_trzby boolean;
  v_vyhraje_pobocka boolean;
  v_duvod text;
  v_vitez uuid; v_odlozeny uuid;
  v_snimek jsonb;
  v_vic_pobocek boolean;
  v_cert text;
  v_n integer := 0;
begin
  -- Pojistka eet_nastaveni_jen_poplatnik tyhle zápisy pustí.
  perform set_config('jobi.eet_slouceni', '1', true);
  for r in
    select n.*, p.firma_id as cil_firma
      from public.eet_nastaveni n
      cross join lateral public.eet_poplatnik_pobocky(n.branch_id) p
     where n.branch_id is not null and p.branch_id is null and n.odlozeno_at is null
       and (p_service_id is null or n.service_id = p_service_id)
     order by n.created_at, n.id
     for update of n
  loop
    v_vic_pobocek := (select count(*) from public.branches b where b.service_id = r.service_id) > 1;
    -- Jednotka „pro celého poplatníka“ u řádku pobočky patří té pobočce.
    if v_vic_pobocek then
      update public.eet_jednotky j set branch_id = r.branch_id
       where j.nastaveni_id = r.id and j.branch_id is null
         and not exists (select 1 from public.eet_jednotky j2 where j2.nastaveni_id = r.id and j2.branch_id = r.branch_id);
    end if;

    select * into x from public.eet_nastaveni n
     where n.service_id = r.service_id and n.firma_id is not distinct from r.cil_firma and n.branch_id is null and n.id <> r.id
     for update;

    if x.id is null then
      update public.eet_nastaveni set firma_id = r.cil_firma, branch_id = null where id = r.id;
      insert into public.eet_nastaveni_slouceni (service_id, pobocka_id, vitez_id, odlozeny_id, duvod, odlozeny_radek)
      values (r.service_id, r.branch_id, r.id, null, 'Nastavení pobočky převedeno na poplatníka se stejným IČO (ten vlastní nastavení neměl).', null);
      v_n := v_n + 1;
      continue;
    end if;

    v_r_cert := r.cert_otisk is not null;
    v_x_cert := x.cert_otisk is not null;
    v_r_trzby := exists (select 1 from public.eet_trzby t where t.nastaveni_id = r.id);
    v_x_trzby := exists (select 1 from public.eet_trzby t where t.nastaveni_id = x.id);
    if v_r_cert <> v_x_cert then
      v_vyhraje_pobocka := v_r_cert; v_duvod := 'certifikát má jen jedno z nastavení';
    elsif v_r_cert and (r.prostredi = 'produkce') <> (x.prostredi = 'produkce') then
      v_vyhraje_pobocka := r.prostredi = 'produkce'; v_duvod := 'obě mají certifikát, jen jedno je v ostrém prostředí';
    elsif v_r_cert and r.cert_nahran_at is distinct from x.cert_nahran_at then
      v_vyhraje_pobocka := coalesce(r.cert_nahran_at > x.cert_nahran_at, r.cert_nahran_at is not null); v_duvod := 'obě mají certifikát, platí novější';
    elsif v_r_trzby <> v_x_trzby then
      v_vyhraje_pobocka := v_r_trzby; v_duvod := 'tržby má jen jedno z nastavení';
    elsif (r.rezim <> 'vypnuto') <> (x.rezim <> 'vypnuto') then
      v_vyhraje_pobocka := r.rezim <> 'vypnuto'; v_duvod := 'zapnuté je jen jedno z nastavení';
    else
      v_vyhraje_pobocka := false; v_duvod := 'nastavení jsou rovnocenná, platí nastavení firmy';
    end if;

    if v_vyhraje_pobocka then
      v_vitez := r.id; v_odlozeny := x.id;
      v_duvod := 'Platí nastavení uložené u pobočky: ' || v_duvod || '.';
    else
      v_vitez := x.id; v_odlozeny := r.id;
      v_duvod := 'Platí nastavení uložené u firmy: ' || v_duvod || '.';
    end if;

    -- Kopie odloženého řádku a jeho čísel provozoven (před změnou).
    select to_jsonb(n) || jsonb_build_object('jednotky', coalesce((
             select jsonb_agg(jsonb_build_object('branch_id', j.branch_id, 'id_jednotky', j.id_jednotky) order by j.id_jednotky)
               from public.eet_jednotky j where j.nastaveni_id = n.id), '[]'::jsonb))
      into v_snimek from public.eet_nastaveni n where n.id = v_odlozeny;

    -- Vítěz dostane klíč poplatníka, druhý řádek klíč pobočky (nikdo ho už
    -- nepoužije) – jedním příkazem, unikátní klíč se kontroluje až na konci.
    -- Řada čísel vítěze nesmí zopakovat číslo, které už pod týmž EIČ vydal druhý řádek.
    update public.eet_nastaveni n
       set firma_id = case when n.id = v_vitez then r.cil_firma end,
           branch_id = case when n.id = v_vitez then null else r.branch_id end,
           odlozeno_at = case when n.id = v_odlozeny then now() end,
           rezim = case when n.id = v_odlozeny then 'vypnuto' else n.rezim end,
           aktivni_od = case when n.id = v_odlozeny then null else n.aktivni_od end,
           porad_rok = case when n.id = v_vitez and d.porad_rok > coalesce(n.porad_rok, 0) then d.porad_rok else n.porad_rok end,
           porad_posledni = case when n.id <> v_vitez or d.porad_rok is null or d.porad_rok < coalesce(n.porad_rok, 0) then n.porad_posledni
                                 when d.porad_rok > coalesce(n.porad_rok, 0) then d.porad_posledni
                                 else greatest(n.porad_posledni, d.porad_posledni) end
      from public.eet_nastaveni d
     where n.id in (v_vitez, v_odlozeny) and d.id = (case when n.id = v_vitez then v_odlozeny else v_vitez end);

    -- Čísla provozoven poboček, která vítěz nemá. Výchozí číslo (bez pobočky)
    -- se při více pobočkách nepřenáší – platilo by i tam, kde být nemá.
    insert into public.eet_jednotky (service_id, nastaveni_id, branch_id, id_jednotky)
    select j.service_id, v_vitez, j.branch_id, j.id_jednotky from public.eet_jednotky j
     where j.nastaveni_id = v_odlozeny
       and (j.branch_id is not null or not v_vic_pobocek)
       and not exists (select 1 from public.eet_jednotky j2 where j2.nastaveni_id = v_vitez and j2.branch_id is not distinct from j.branch_id);

    -- Certifikát odloženého řádku: smazat jen tehdy, když už ho nic nepotřebuje.
    if (v_snimek ->> 'cert_otisk') is null then
      v_cert := '';
    elsif (case when v_vyhraje_pobocka then v_r_cert else v_x_cert end)
          and not (case when v_vyhraje_pobocka then v_x_trzby else v_r_trzby end) then
      delete from public.eet_certifikaty where nastaveni_id = v_odlozeny;
      update public.eet_nastaveni
         set cert_cn = null, cert_platny_od = null, cert_platny_do = null, cert_otisk = null, cert_nahran_at = null
       where id = v_odlozeny;
      v_cert := ' Certifikát odloženého nastavení byl smazán (platné nastavení má vlastní).';
    else
      v_cert := ' Certifikát odloženého nastavení zůstává uložený (kvůli jeho dřívějším tržbám, nebo protože platné nastavení certifikát nemá).';
    end if;

    insert into public.eet_nastaveni_slouceni (service_id, pobocka_id, vitez_id, odlozeny_id, duvod, odlozeny_radek)
    values (r.service_id, r.branch_id, v_vitez, v_odlozeny, v_duvod || v_cert, v_snimek);
    v_n := v_n + 1;
  end loop;
  perform set_config('jobi.eet_slouceni', '', true);
  return v_n;
end;
$$;
revoke all on function public.eet_sloucit_poplatniky(uuid) from public, anon, authenticated;
comment on function public.eet_sloucit_poplatniky(uuid) is 'EET: sloučí nastavení poboček se shodným IČO do nastavení poplatníka (viz migrace 20270211100000). Volá se v migraci a při každé změně IČO firmy, pobočky nebo hlavní firmy. Bezpečné pustit opakovaně; žádný řádek nastavení nemaže.';

-- ── Shoda IČO, která vznikne později ───────────────────────────────────────
-- Změna IČO firmy / pobočky / hlavní firmy nebo nová firma se stejným IČO jako
-- samostatně evidující pobočka: bez sloučení by pobočka zůstala bez platného
-- nastavení (platby by se neevidovaly) a pod stejným EIČ by začala nová řada.
create or replace function public.eet_sloucit_po_zmene_ico()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_service uuid := (to_jsonb(new) ->> 'service_id')::uuid;
begin
  if exists (select 1 from public.eet_nastaveni n where n.service_id = v_service and n.branch_id is not null and n.odlozeno_at is null) then
    perform public.eet_sloucit_poplatniky(v_service);
  end if;
  return null;
end;
$$;
revoke all on function public.eet_sloucit_po_zmene_ico() from public, anon, authenticated;

drop trigger if exists eet_sloucit_po_zmene_ico on public.firmy;
create trigger eet_sloucit_po_zmene_ico after insert or update of ico, archivovana, poradi on public.firmy
  for each row execute function public.eet_sloucit_po_zmene_ico();
drop trigger if exists eet_sloucit_po_zmene_ico on public.branches;
create trigger eet_sloucit_po_zmene_ico after insert or update of ico on public.branches
  for each row execute function public.eet_sloucit_po_zmene_ico();
drop trigger if exists eet_sloucit_po_zmene_ico_ins on public.service_settings;
create trigger eet_sloucit_po_zmene_ico_ins after insert on public.service_settings
  for each row execute function public.eet_sloucit_po_zmene_ico();
drop trigger if exists eet_sloucit_po_zmene_ico_upd on public.service_settings;
create trigger eet_sloucit_po_zmene_ico_upd after update of config on public.service_settings
  for each row when (public.eet_ico(old.config -> 'companyData' ->> 'ico') is distinct from public.eet_ico(new.config -> 'companyData' ->> 'ico'))
  execute function public.eet_sloucit_po_zmene_ico();

select public.eet_sloucit_poplatniky();
