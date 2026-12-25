-- Pořadí značek v ceníku.
--
-- Kategorie, modely i opravy pořadí mají, značky ne: „Posunout nahoru“ se na
-- obrazovce provedlo, ale po načtení se vrátilo pořadí podle data založení.
-- Stávající značky dostanou pořadí, v jakém se dosud ukazovaly. Výchozí
-- hodnota je vysoká, aby se značka založená starší verzí aplikace zařadila
-- na konec, ne na začátek.
alter table public.device_brands add column if not exists order_index integer not null default 100000;

update public.device_brands b
   set order_index = p.poradi
  from (select id, (row_number() over (partition by service_id order by created_at, id) - 1)::integer as poradi
          from public.device_brands) p
 where p.id = b.id and b.order_index = 100000;
