-- Více firem v jednom servisu
-- ============================================================================
--
-- iSwap bude od 1. 1. 2027 v pražské pobočce rozdělovat zakázky mezi víc
-- firem (každá pod limitem plátce DPH). Firma = právní subjekt na dokladech:
-- název, IČO, DIČ, sídlo, účet. Pobočka zůstává místem (adresa provozovny,
-- otevírací doba, sklad).
--
-- „Hlavní firma“ servisu jsou dál Údaje firmy v Nastavení: firma_id = null
-- znamená hlavní firmu, takže servisy bez dalších firem se nemění vůbec.
--
-- Firma se ukládá na zakázku, reklamaci a fakturu. Reklamace k zakázce ji
-- zdědí (trigger), ať ji vyřizuje stejná firma, která opravu dělala.
-- Faktura si dodavatele ukládá do sebe už dnes (supplier_*), firma_id jen
-- říká, ze které řady se číslovala.

create table if not exists public.firmy (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete cascade,
  nazev text not null check (btrim(nazev) <> ''),
  -- Zkratka do čísla faktury (FV + kód + rok), každá firma má vlastní řadu.
  kod text not null check (kod ~ '^[A-Z]{1,3}$'),
  ico text,
  dic text,
  adresa_ulice text,
  adresa_mesto text,
  adresa_psc text,
  email text,
  telefon text,
  bank_account text,
  iban text,
  swift text,
  -- Od kdy firma doklady vystavuje (informace pro pravidla a hlídání limitu).
  platna_od date,
  archivovana boolean not null default false,
  poradi integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (service_id, kod)
);
create index if not exists firmy_service_idx on public.firmy (service_id, poradi);

comment on table public.firmy is
  'Další firmy (právní subjekty) servisu pro doklady. Hlavní firma jsou Údaje firmy v nastavení servisu (firma_id = null).';

alter table public.firmy enable row level security;

drop policy if exists firmy_cte_clen on public.firmy;
create policy firmy_cte_clen on public.firmy for select to authenticated
  using (exists (select 1 from public.service_memberships m where m.service_id = firmy.service_id and m.user_id = auth.uid()));

drop policy if exists firmy_vklada_spravce on public.firmy;
create policy firmy_vklada_spravce on public.firmy for insert to authenticated
  with check (public.is_owner_or_admin(service_id));

drop policy if exists firmy_meni_spravce on public.firmy;
create policy firmy_meni_spravce on public.firmy for update to authenticated
  using (public.is_owner_or_admin(service_id))
  with check (public.is_owner_or_admin(service_id));

drop policy if exists firmy_maze_spravce on public.firmy;
create policy firmy_maze_spravce on public.firmy for delete to authenticated
  using (public.is_owner_or_admin(service_id));

-- Hradba jako u ostatních tabulek (20260912130000): vypnutý servis nic nevidí,
-- bez platného přístupu se nezapisuje.
drop policy if exists firmy_jen_zapnuty_servis on public.firmy;
create policy firmy_jen_zapnuty_servis on public.firmy as restrictive for select to authenticated
  using (not (service_id = any (public.vypnute_servisy())));
drop policy if exists firmy_jen_s_pristupem_vlozeni on public.firmy;
create policy firmy_jen_s_pristupem_vlozeni on public.firmy as restrictive for insert to authenticated
  with check (service_id = any (public.servisy_kde_smim_pracovat()));
drop policy if exists firmy_jen_s_pristupem_zmena on public.firmy;
create policy firmy_jen_s_pristupem_zmena on public.firmy as restrictive for update to authenticated
  using (service_id = any (public.servisy_kde_smim_pracovat()))
  with check (service_id = any (public.servisy_kde_smim_pracovat()));
drop policy if exists firmy_jen_s_pristupem_mazani on public.firmy;
create policy firmy_jen_s_pristupem_mazani on public.firmy as restrictive for delete to authenticated
  using (service_id = any (public.servisy_kde_smim_pracovat()));

revoke all on public.firmy from anon;
grant select, insert, update, delete on public.firmy to authenticated;

create or replace function public.firmy_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists firmy_updated_at on public.firmy;
create trigger firmy_updated_at before update on public.firmy
  for each row execute function public.firmy_updated_at();

-- ── Firma na zakázce, reklamaci a faktuře ───────────────────────────────────
-- on delete restrict: firmu s doklady nejde smazat, jen archivovat.
alter table public.tickets add column if not exists firma_id uuid references public.firmy(id) on delete restrict;
alter table public.warranty_claims add column if not exists firma_id uuid references public.firmy(id) on delete restrict;
alter table public.invoices add column if not exists firma_id uuid references public.firmy(id) on delete restrict;
create index if not exists tickets_firma_idx on public.tickets (firma_id) where firma_id is not null;
create index if not exists warranty_claims_firma_idx on public.warranty_claims (firma_id) where firma_id is not null;
create index if not exists invoices_firma_idx on public.invoices (firma_id) where firma_id is not null;

-- Firma musí patřit stejnému servisu (cizí firma na zakázce = cizí IČO na dokladu).
create or replace function public.kontrola_firmy_dokladu()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.firma_id is not null and not exists (
    select 1 from public.firmy f where f.id = new.firma_id and f.service_id = new.service_id
  ) then
    raise exception 'Firma nepatří tomuto servisu.' using errcode = '23503';
  end if;
  return new;
end;
$$;

drop trigger if exists tickets_kontrola_firmy on public.tickets;
create trigger tickets_kontrola_firmy before insert or update of firma_id, service_id on public.tickets
  for each row execute function public.kontrola_firmy_dokladu();
drop trigger if exists invoices_kontrola_firmy on public.invoices;
create trigger invoices_kontrola_firmy before insert or update of firma_id, service_id on public.invoices
  for each row execute function public.kontrola_firmy_dokladu();

-- Reklamace k zakázce: bez výslovně zadané firmy převezme firmu zakázky.
create or replace function public.reklamace_firma()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.firma_id is null and new.source_ticket_id is not null then
    select t.firma_id into new.firma_id
      from public.tickets t
     where t.id = new.source_ticket_id and t.service_id = new.service_id;
  end if;
  if new.firma_id is not null and not exists (
    select 1 from public.firmy f where f.id = new.firma_id and f.service_id = new.service_id
  ) then
    raise exception 'Firma nepatří tomuto servisu.' using errcode = '23503';
  end if;
  return new;
end;
$$;
drop trigger if exists warranty_claims_firma on public.warranty_claims;
create trigger warranty_claims_firma before insert or update of firma_id, service_id, source_ticket_id on public.warranty_claims
  for each row execute function public.reklamace_firma();

-- Realtime pro Nastavení a výběry firem.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'firmy') then
    execute 'alter publication supabase_realtime add table public.firmy';
  end if;
end
$$;
