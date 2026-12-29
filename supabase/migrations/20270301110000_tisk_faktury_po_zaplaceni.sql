-- Automatická faktura: po zaplacení u pultu se faktura rovnou vytiskne.
-- Tiskne aplikace na zařízení, kde se platba potvrdila; databáze jen drží volbu.
-- Výchozí stav je vypnuto, žádnému servisu se nic nemění.
alter table public.faktury_auto_nastaveni
  add column if not exists tisk_po_zaplaceni boolean not null default false;
comment on column public.faktury_auto_nastaveni.tisk_po_zaplaceni is
  'Po zaplacení zakázky v Pokladně aplikace vystavenou automatickou fakturu rovnou vytiskne. Koncept se netiskne.';
