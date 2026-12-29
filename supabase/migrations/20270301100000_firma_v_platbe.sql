-- 1) Okno platby ukáže firmu, pod kterou platba půjde (a jejíž terminál vzít).
-- 2) Automatická faktura může začít platit až od zvoleného dne.

-- ── 1) Firma platby ─────────────────────────────────────────────────────────
-- Poplatníka určuje eet_subjekt, tedy tatáž funkce jako při zápisu tržby:
-- nápis v okně a skutečná evidence se tak nemohou rozejít.
-- Null = servis má jen jednu firmu, není co plést.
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

  select s.firma_id, s.branch_id into v_firma, v_branch
    from public.eet_subjekt(null, p_ticket_id, p_invoice_id, v_pokladna_branch) s;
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

  return jsonb_build_object('nazev', v_nazev, 'kod', v_kod, 'eet', coalesce(v_rezim, 'vypnuto') <> 'vypnuto');
end;
$$;
revoke all on function public.platba_firma(uuid, uuid, uuid) from public, anon;
grant execute on function public.platba_firma(uuid, uuid, uuid) to authenticated;

-- ── 2) Automatická faktura: od kdy platí ────────────────────────────────────
alter table public.faktury_auto_nastaveni add column if not exists platne_od date;
comment on column public.faktury_auto_nastaveni.platne_od is
  'Od kterého dne (Praha) se faktury vytvářejí; prázdné = hned. Dřívější změny stavu se nezařadí ani zpětně.';

-- Proti 20270122100000 přibyla jen podmínka platne_od.
create or replace function public.faktura_auto_po_zmene_stavu()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rezim text;
begin
  if new.status is not distinct from old.status or new.deleted_at is not null or coalesce(new.ukazka, false) then
    return null;
  end if;
  begin
    select n.rezim into v_rezim
      from public.faktury_auto_nastaveni n
     where n.service_id = new.service_id and n.zapnuto and n.stav_key = new.status
       and (n.platne_od is null or n.platne_od <= public.jobi_dnes());
    if not found then
      return null;
    end if;
    insert into public.faktury_auto_zakazky (ticket_id, service_id, stav, stav_zakazky, rezim)
    values (new.id, new.service_id, 'ceka', new.status, v_rezim)
    on conflict (ticket_id) do update
      set stav = 'ceka', stav_zakazky = excluded.stav_zakazky, rezim = excluded.rezim,
          duvod = null, zprava = null, pokusu = 0, zamceno_at = null, updated_at = now()
      where public.faktury_auto_zakazky.stav in ('preskoceno', 'chyba');
  exception when others then
    raise warning 'faktura_auto_po_zmene_stavu (zakázka %): %', new.id, sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function public.faktura_auto_po_zmene_stavu() from public, anon, authenticated;
