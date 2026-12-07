-- Rollback migrace 20261215100000_pole_zarizeni.sql.
-- POZOR: smaže typ zařízení a hodnoty vlastních polí všech zakázek.
-- Před spuštěním zálohujte: select id, device_type, device_fields from public.tickets where device_type is not null or device_fields <> '{}';
begin;
drop trigger if exists tickets_pole_zarizeni on public.tickets;
drop function if exists public.tickets_pole_zarizeni();
alter table public.tickets drop constraint if exists tickets_device_fields_tvar;
alter table public.tickets drop constraint if exists tickets_device_type_tvar;
alter table public.tickets
  drop column if exists device_fields_hledani,
  drop column if exists device_fields,
  drop column if exists device_type;
commit;
