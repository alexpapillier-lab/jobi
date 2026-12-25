-- 1. Reklamace jde vrátit na hlavní firmu (dřív se tiše vrátila firma zakázky).
-- 2. Záruka zadaná ručně před vydáním se při vydání nepřepíše výpočtem.
-- 3. Obnovená zakázka dostane zpátky díly, které při smazání držela. Dřív
--    zůstaly uvolněné a při vydání se ze skladu nic neodečetlo.

create or replace function public.reklamace_firma()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Při úpravě znamená prázdná firma „hlavní firma“, ne „nezadáno“: převzít
  -- firmu zakázky jen při založení a při změně původní zakázky.
  if new.firma_id is null and new.source_ticket_id is not null
     and (tg_op = 'INSERT' or new.source_ticket_id is distinct from old.source_ticket_id) then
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

create or replace function public.tickets_zaruka_opravy_pri_vydani()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text := coalesce(nullif(new.status, ''), 'received');
  v_label text;
  v_cfg jsonb;
  v_firma boolean;
  v_klic text;
  v_vychozi integer;
  v_mesice integer;
  v_vydano date;
begin
  if tg_op = 'UPDATE' then
    -- Stav se nemění: nesahat (úprava ceny, poznámky, ruční přepis záruky…).
    if new.status is not distinct from old.status then
      return new;
    end if;
    -- Volající si záruku nastavil sám – má přednost.
    if new.warranty_until is distinct from old.warranty_until then
      return new;
    end if;
  elsif new.warranty_until is not null then
    return new;
  end if;

  select coalesce(s.label, '') into v_label
    from public.service_statuses s
   where s.service_id = new.service_id and s.key = v_status
   limit 1;

  -- Storno: zakázka se nevydala opravená, záruka neplatí.
  if public.stav_je_storno(v_status, v_label) then
    new.warranty_until := null;
    return new;
  end if;

  if not public.stav_je_vydany(new.service_id, v_status, null) then
    return new;
  end if;

  v_vydano := (coalesce(new.completed_at, now()) at time zone 'Europe/Prague')::date;
  -- Datum domluvené se zákazníkem ještě před prvním vydáním (zakázka dosud
  -- nemá datum vydání) má přednost před výpočtem. Dřív ho vydání přepsalo.
  if tg_op = 'UPDATE' and old.completed_at is null and new.warranty_until > v_vydano then
    return new;
  end if;

  select ss.config into v_cfg
    from public.service_settings ss
   where ss.service_id = new.service_id;

  -- Firma = na zakázce je IČO (bez mezer neprázdné).
  v_firma := nullif(regexp_replace(coalesce(new.customer_ico, ''), '\s', '', 'g'), '') is not null;
  v_klic := case when v_firma then 'zaruka_opravy_mesice_firma' else 'zaruka_opravy_mesice' end;
  v_vychozi := case
    when jsonb_typeof(v_cfg -> v_klic) = 'number'
      then least(120, greatest(0, round((v_cfg ->> v_klic)::numeric)::integer))
    when v_firma then 12
    else 24
  end;

  -- Nejdelší záruka z provedených oprav; oprava mimo ceník (nebo bez vlastní
  -- délky) má výchozí. Porovnává se text, ne uuid: ruční oprava má v repairId
  -- cokoli a přetypování by shodilo celé přepnutí stavu.
  select max(coalesce(r.warranty_months, v_vychozi))
    into v_mesice
    from jsonb_array_elements(
           case when jsonb_typeof(new.performed_repairs) = 'array' then new.performed_repairs else '[]'::jsonb end
         ) o
    left join public.repairs r
      on r.service_id = new.service_id
     and r.id::text = (o ->> 'repairId')
   where nullif(trim(coalesce(o ->> 'name', '')), '') is not null;

  v_mesice := coalesce(v_mesice, v_vychozi);
  if v_mesice <= 0 then
    new.warranty_until := null;
    return new;
  end if;

  -- Přičtení měsíců v Postgresu nepřetéká: 31. 1. + 1 měsíc = 28./29. 2.
  new.warranty_until := (v_vydano + make_interval(months => v_mesice))::date;
  return new;
end;
$$;

alter table public.inventory_reservations
  add column if not exists uvolneno_smazanim boolean not null default false;
comment on column public.inventory_reservations.uvolneno_smazanim is
  'Díl uvolnilo smazání zakázky; obnovení zakázky ho zase zarezervuje.';

create or replace function public.rezervace_pri_smazani_zakazky()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    update public.inventory_reservations
       set status = 'released', uvolneno_smazanim = true
     where ticket_id = new.id and status = 'reserved';
  elsif new.deleted_at is null and old.deleted_at is not null then
    update public.inventory_reservations
       set status = 'reserved', uvolneno_smazanim = false
     where ticket_id = new.id and status = 'released' and uvolneno_smazanim;
  end if;
  return null;
end;
$$;
revoke all on function public.rezervace_pri_smazani_zakazky() from public, anon, authenticated;

drop trigger if exists trg_tickets_rezervace_smazani on public.tickets;
create trigger trg_tickets_rezervace_smazani
  after update of deleted_at on public.tickets
  for each row execute function public.rezervace_pri_smazani_zakazky();
