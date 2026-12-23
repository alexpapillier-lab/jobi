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
-- ZMĚNA EXISTUJÍCÍCH ŘÁDKŮ (funkce eet_sloucit_poplatniky, volá se na konci):
-- týká se jen řádků eet_nastaveni, které patří pobočce se shodným IČO.
--   a) Poplatník (firma / hlavní firma) vlastní řádek nemá → řádek pobočky se
--      na něj jen přepíše (firma_id / branch_id). Id řádku zůstává, takže
--      s ním zůstává certifikát (šifra je vázaná na id), čísla provozoven,
--      řada pořadových čísel i tržby.
--   b) Oba řádky existují → vybere se jeden: ten s certifikátem; mají-li ho
--      oba, ten v ostrém prostředí, pak ten s novějším certifikátem, pak ten
--      s tržbami, pak zapnutý; při shodě řádek firmy. Vítěz dostane klíč
--      poplatníka. Druhý řádek se NEMAŽE: zůstane „odložený“ pod klíčem
--      pobočky (který už nikdo nepoužívá), i se svým certifikátem a tržbami –
--      jejich storna a doposílání fungují dál. Čísla provozoven, která vítěz
--      nemá, se do něj zkopírují.
--   c) Každý takový krok se zapíše do eet_nastaveni_slouceni (kdo vyhrál, kdo
--      je odložený, proč, a kopie odloženého řádku bez tajných dat).
-- Nic se nemaže, žádná tržba se nemění. Jednotka pobočky uložená „pro celého
-- poplatníka“ (branch_id null) se u řádku pobočky převede na tu pobočku, aby
-- po sloučení neplatila pro všechny provozovny firmy.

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

-- Pobočce se shodným IČO nejde založit vlastní nastavení (aplikace její kartu
-- neukazuje; pojistka pro přímé volání eet_nastaveni_uloz).
create or replace function public.eet_nastaveni_jen_poplatnik()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.branch_id is not null
     and not exists (select 1 from public.eet_poplatnik_pobocky(new.branch_id) p where p.branch_id = new.branch_id) then
    raise exception 'Pobočka má stejné IČO jako firma servisu – EET se nastavuje u té firmy, ne zvlášť u pobočky.' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.eet_nastaveni_jen_poplatnik() from public, anon, authenticated;
drop trigger if exists eet_nastaveni_jen_poplatnik on public.eet_nastaveni;
create trigger eet_nastaveni_jen_poplatnik before insert on public.eet_nastaveni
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
comment on table public.eet_nastaveni_slouceni is 'EET: záznam o sloučení nastavení pobočky se shodným IČO do nastavení poplatníka (migrace 20270211100000). odlozeny_radek = kopie řádku, který přestal platit (bez šifry certifikátu). Jen pro správu, klienti nečtou.';
alter table public.eet_nastaveni_slouceni enable row level security;
revoke all on public.eet_nastaveni_slouceni from anon, authenticated;
-- Stejná brána jako ostatní tabulky EET (klienti sem stejně nemají práva).
drop trigger if exists trg_brana_zapisu on public.eet_nastaveni_slouceni;
create trigger trg_brana_zapisu before insert or update or delete on public.eet_nastaveni_slouceni
  for each row execute function public._brana_zapisu();

create or replace function public.eet_sloucit_poplatniky()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  x public.eet_nastaveni;
  v_r_cert boolean; v_x_cert boolean;
  v_r_trzby boolean; v_x_trzby boolean;
  v_vyhraje_pobocka boolean;
  v_duvod text;
  v_n integer := 0;
begin
  -- Při výměně klíčů dvou řádků by unikátní index selhal uprostřed kroku.
  drop index if exists public.eet_nastaveni_subjekt_uniq;
  for r in
    select n.*, p.firma_id as cil_firma
      from public.eet_nastaveni n
      cross join lateral public.eet_poplatnik_pobocky(n.branch_id) p
     where n.branch_id is not null and p.branch_id is null
       and not exists (select 1 from public.eet_nastaveni_slouceni s where s.odlozeny_id = n.id)
     order by n.created_at, n.id
  loop
    -- Jednotka „pro celého poplatníka“ u řádku pobočky patří té pobočce.
    update public.eet_jednotky j set branch_id = r.branch_id
     where j.nastaveni_id = r.id and j.branch_id is null
       and not exists (select 1 from public.eet_jednotky j2 where j2.nastaveni_id = r.id and j2.branch_id = r.branch_id);

    select * into x from public.eet_nastaveni n
     where n.service_id = r.service_id and n.firma_id is not distinct from r.cil_firma and n.branch_id is null and n.id <> r.id
     limit 1;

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
      -- Výměna klíčů: řádek pobočky se stane nastavením poplatníka, původní
      -- nastavení poplatníka se odloží pod klíč pobočky (nikdo ho už nepoužije).
      update public.eet_nastaveni set firma_id = null, branch_id = r.branch_id where id = x.id;
      update public.eet_nastaveni set firma_id = r.cil_firma, branch_id = null where id = r.id;
      insert into public.eet_jednotky (service_id, nastaveni_id, branch_id, id_jednotky)
      select j.service_id, r.id, j.branch_id, j.id_jednotky from public.eet_jednotky j
       where j.nastaveni_id = x.id
         and not exists (select 1 from public.eet_jednotky j2 where j2.nastaveni_id = r.id and j2.branch_id is not distinct from j.branch_id);
      insert into public.eet_nastaveni_slouceni (service_id, pobocka_id, vitez_id, odlozeny_id, duvod, odlozeny_radek)
      values (r.service_id, r.branch_id, r.id, x.id, 'Platí nastavení uložené u pobočky: ' || v_duvod || '.', to_jsonb(x));
    else
      insert into public.eet_jednotky (service_id, nastaveni_id, branch_id, id_jednotky)
      select j.service_id, x.id, j.branch_id, j.id_jednotky from public.eet_jednotky j
       where j.nastaveni_id = r.id
         and not exists (select 1 from public.eet_jednotky j2 where j2.nastaveni_id = x.id and j2.branch_id is not distinct from j.branch_id);
      insert into public.eet_nastaveni_slouceni (service_id, pobocka_id, vitez_id, odlozeny_id, duvod, odlozeny_radek)
      values (r.service_id, r.branch_id, x.id, r.id, 'Platí nastavení uložené u firmy: ' || v_duvod || '.', to_jsonb(r) - 'cil_firma');
    end if;
    v_n := v_n + 1;
  end loop;
  create unique index if not exists eet_nastaveni_subjekt_uniq
    on public.eet_nastaveni (service_id, coalesce(firma_id, '00000000-0000-0000-0000-000000000000'::uuid),
                             coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid));
  return v_n;
end;
$$;
revoke all on function public.eet_sloucit_poplatniky() from public, anon, authenticated;
comment on function public.eet_sloucit_poplatniky() is 'EET: sloučí nastavení poboček se shodným IČO do nastavení poplatníka (viz migrace 20270211100000). Bezpečné pustit opakovaně; nic nemaže.';

select public.eet_sloucit_poplatniky();
