-- Fakturace, etapa 1: právo na fakturaci v oprávněních člena.
--
-- Faktury mohl zakládat, vystavovat, měnit a stornovat kterýkoli člen
-- servisu s modulem Faktury. Nové právo can_manage_invoices to dovolí
-- omezit: člen bez něj faktury jen čte (seznam, detail, tisk, export).
--
-- Chybějící klíč = POVOLENO, stejně jako u Pokladny a Statistik: dnešní
-- členové o nic nepřijdou, dokud jim majitel právo neodebere. Na
-- existujících datech migrace nic nemění.
--
-- Platí pro přímé zápisy klientů. Funkce serveru (Pokladna označí fakturu
-- zaplacenou, automatická faktura, API s tokenem) se právem člena neřídí.

-- ── 1) Seznam práv členů ────────────────────────────────────────────────────
-- Musí se shodovat s TeamSettings.tsx a team-set-capabilities (hlídá test
-- src/lib/opravneniSeznam.test.ts).
create or replace function public.povolene_capability()
returns text[]
language sql
immutable
set search_path = public
as $$
  select array[
    'can_manage_tickets_basic',
    'can_change_ticket_status',
    'can_delete_tickets',
    'can_manage_ticket_archive',
    'can_manage_customers',
    'can_manage_statuses',
    'can_manage_documents',
    'can_print_export',
    'can_edit_devices',
    'can_edit_inventory',
    'can_adjust_inventory_quantity',
    'can_edit_service_settings',
    'can_view_statistics',
    'can_use_pokladna',
    'can_manage_invoices',
    'branch_only'
  ]::text[];
$$;

revoke all on function public.povolene_capability() from public, anon;
grant execute on function public.povolene_capability() to authenticated, service_role;

-- ── 2) Kde smí přihlášený fakturovat ─────────────────────────────────────────
-- Jedno volání na dotaz (ne na řádek): politiky ho volají přes (select …).
create or replace function public.servisy_kde_smim_fakturovat()
returns uuid[]
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select coalesce(array_agg(m.service_id), '{}')
    from public.service_memberships m
   where m.user_id = auth.uid()
     and (m.role in ('owner', 'admin') or coalesce(m.capabilities ->> 'can_manage_invoices', 'true') <> 'false');
$$;
revoke all on function public.servisy_kde_smim_fakturovat() from public, anon;
grant execute on function public.servisy_kde_smim_fakturovat() to authenticated, service_role;

-- ── 3) Zápis faktur jen s právem ─────────────────────────────────────────────
drop policy if exists invoices_jen_s_pravem_vlozeni on public.invoices;
create policy invoices_jen_s_pravem_vlozeni on public.invoices
  as restrictive for insert to authenticated
  with check (service_id = any ((select public.servisy_kde_smim_fakturovat())::uuid[]));

drop policy if exists invoices_jen_s_pravem_zmena on public.invoices;
create policy invoices_jen_s_pravem_zmena on public.invoices
  as restrictive for update to authenticated
  using (service_id = any ((select public.servisy_kde_smim_fakturovat())::uuid[]))
  with check (service_id = any ((select public.servisy_kde_smim_fakturovat())::uuid[]));

drop policy if exists invoices_jen_s_pravem_mazani on public.invoices;
create policy invoices_jen_s_pravem_mazani on public.invoices
  as restrictive for delete to authenticated
  using (service_id = any ((select public.servisy_kde_smim_fakturovat())::uuid[]));

-- Položky: podle faktury, ke které patří.
drop policy if exists invoice_items_jen_s_pravem_vlozeni on public.invoice_items;
create policy invoice_items_jen_s_pravem_vlozeni on public.invoice_items
  as restrictive for insert to authenticated
  with check (exists (
    select 1 from public.invoices i
     where i.id = invoice_items.invoice_id
       and i.service_id = any ((select public.servisy_kde_smim_fakturovat())::uuid[])));

drop policy if exists invoice_items_jen_s_pravem_zmena on public.invoice_items;
create policy invoice_items_jen_s_pravem_zmena on public.invoice_items
  as restrictive for update to authenticated
  using (exists (
    select 1 from public.invoices i
     where i.id = invoice_items.invoice_id
       and i.service_id = any ((select public.servisy_kde_smim_fakturovat())::uuid[])));

drop policy if exists invoice_items_jen_s_pravem_mazani on public.invoice_items;
create policy invoice_items_jen_s_pravem_mazani on public.invoice_items
  as restrictive for delete to authenticated
  using (exists (
    select 1 from public.invoices i
     where i.id = invoice_items.invoice_id
       and i.service_id = any ((select public.servisy_kde_smim_fakturovat())::uuid[])));

-- Vazby faktury na zakázky (souhrnná faktura).
drop policy if exists invoice_tickets_jen_s_pravem_vlozeni on public.invoice_tickets;
create policy invoice_tickets_jen_s_pravem_vlozeni on public.invoice_tickets
  as restrictive for insert to authenticated
  with check (service_id = any ((select public.servisy_kde_smim_fakturovat())::uuid[]));

drop policy if exists invoice_tickets_jen_s_pravem_mazani on public.invoice_tickets;
create policy invoice_tickets_jen_s_pravem_mazani on public.invoice_tickets
  as restrictive for delete to authenticated
  using (service_id = any ((select public.servisy_kde_smim_fakturovat())::uuid[]));
