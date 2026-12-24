-- Číslo objednávky dílů: nejvyšší letošní + 1, ne počet + 1.
--
-- Návrh objednávky jde smazat. Po smazání jiného než posledního návrhu vyšlo
-- z počtu objednávek číslo, které už existuje, UNIQUE (service_id, number) ho
-- odmítl a opakovaný dotaz vrátil totéž – servis pak nezaložil žádnou další
-- objednávku. Od tisící objednávky v roce navíc lpad číslo zkracoval.
-- Rok se bere podle pražského času jako u ostatních číselných řad.
--
-- Návrat zpět: znovu spustit definici z 20260904160000_suppliers_purchase_orders.sql.

create or replace function public.inventory_next_po_number(p_service_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_predpona text := 'OBJ-' || to_char(now() at time zone 'Europe/Prague', 'YYYY') || '-';
  v_cislo text;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.service_memberships m
    where m.service_id = p_service_id and m.user_id = v_uid
  ) then
    raise exception 'Nemáte oprávnění k tomuto servisu' using errcode = '42501';
  end if;

  select (coalesce(max(substr(o.number, length(v_predpona) + 1)::bigint), 0) + 1)::text
    into v_cislo
  from public.inventory_purchase_orders o
  where o.service_id = p_service_id
    and o.number ~ ('^' || v_predpona || '[0-9]{1,9}$');

  return v_predpona || lpad(v_cislo, greatest(length(v_cislo), 3), '0');
end;
$$;

revoke all on function public.inventory_next_po_number(uuid) from public, anon;
grant execute on function public.inventory_next_po_number(uuid) to authenticated;
