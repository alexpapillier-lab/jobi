-- SMS: úložiště pro zadržené příchozí zprávy a idempotenci webhooku.
--
-- Samostatně PŘED 20261211100000_sms_bezpecne_smerovani.sql, aby šlo bezpečně
-- nasadit nový sms-incoming dřív než hlavní migraci: dokud chybí sms_prijmi(),
-- nový sms-incoming každou zprávu jen zadrží sem (duvod 'chyba') – nikdy ji
-- nedoručí odhadem. Hlavní migrace tabulky jen převezme (create if not exists).

create table if not exists public.sms_neprirazene (
  id uuid primary key default gen_random_uuid(),
  message_sid text unique,
  twilio_number text not null,
  customer_phone text not null,
  body text not null,
  prijato_at timestamptz not null default now(),
  duvod text not null check (duvod in ('bez_vazby', 'kolize', 'nezname_cislo', 'servis_neexistuje', 'chyba')),
  vyreseno_at timestamptz,
  vysledek text check (vysledek in ('prirazeno', 'zahozeno')),
  service_id uuid,
  vyresil uuid,
  poznamka text
);
create index if not exists sms_neprirazene_otevrene_idx on public.sms_neprirazene (prijato_at desc) where vyreseno_at is null;

create table if not exists public.sms_webhooky (
  message_sid text primary key,
  prijato_at timestamptz not null default now(),
  vysledek text
);

alter table public.sms_neprirazene enable row level security;
alter table public.sms_webhooky enable row level security;
revoke all on public.sms_neprirazene, public.sms_webhooky from public, anon, authenticated;
grant all on public.sms_neprirazene, public.sms_webhooky to service_role;

notify pgrst, 'reload schema';
