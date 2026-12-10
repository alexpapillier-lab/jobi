-- Webhooky: jedna adresa s výběrem událostí (Nastavení → Jobi Web a API → Upozornění).
--
-- Dosud měl servis dvě nezávislé adresy:
--   * services.public_webhook_url – „upozornění na změnu ceníku“, nepodepsaný POST
--     přímo z edge funkce public-webhook-ping, bez opakování a bez logu;
--   * api_webhooky – podepsaný (HMAC) webhook objednávek, zakázek a faktur přes
--     frontu api_webhook_doruceni (opakování, log doručení).
-- Rozhodnutí majitele 9. 12. 2026: sloučit do jedné adresy. Změna ceníku je
-- nově událost `catalog.changed` téže fronty – je podepsaná, opakuje se a je
-- v logu doručení jako ostatní.
--
-- Stávající api_webhooky (adresa, tajemství, odebírané události) zůstávají beze
-- změny – nikomu se nic nepřidá ani neubere. Hodnota z public_webhook_url se
-- převede:
--   * servis bez api_webhooky → nový webhook jen s catalog.changed (nové
--     tajemství; servis si ho zobrazí tlačítkem Vyměnit tajný klíč),
--   * servis, který má v api_webhooky stejnou adresu → přidá se mu catalog.changed,
--   * servis s jinou adresou v api_webhooky → nic se nemění (sloučit dvě různé
--     adresy nejde); hodnota zůstane ve sloupci a vypíše se počet.
-- V produkci 10. 12. 2026 (read-only SELECT) public_webhook_url nepoužívá žádný
-- servis, převod je pojistka pro staging a lokální data.
--
-- Sloupec public_webhook_url zůstává (čte ho interní admin), aplikace do něj
-- už nezapisuje ani ho nečte (public-webhook-ping posílá jen přes frontu).
--
-- Idempotentní (constrainty se hledají podle obsahu, create or replace).

-- ---------------------------------------------------------------------------
-- 1) Povolené události: + catalog.changed
-- ---------------------------------------------------------------------------
do $$
declare
  c record;
begin
  for c in
    select con.conname, rel.relname
      from pg_constraint con join pg_class rel on rel.oid = con.conrelid
     where rel.relnamespace = 'public'::regnamespace
       and rel.relname in ('api_webhooky', 'api_webhook_doruceni')
       and con.contype = 'c'
       and pg_get_constraintdef(con.oid) like '%order.converted%'
  loop
    execute format('alter table public.%I drop constraint %I', c.relname, c.conname);
  end loop;
end
$$;

alter table public.api_webhooky
  add constraint api_webhooky_udalosti_check check (udalosti <@ array[
    'order.converted', 'ticket.status_changed', 'ticket.completed', 'order.cancelled',
    'invoice.created', 'invoice.paid', 'invoice.cancelled',
    'catalog.changed'
  ]);
alter table public.api_webhook_doruceni
  add constraint api_webhook_doruceni_udalost_check check (udalost in (
    'order.converted', 'ticket.status_changed', 'ticket.completed', 'order.cancelled',
    'invoice.created', 'invoice.paid', 'invoice.cancelled',
    'catalog.changed', 'ping'
  ));

comment on table public.api_webhooky is
  'Webhook servisu – jedna adresa s výběrem událostí (objednávky, zakázky, faktury, změna ceníku). Tajemství čte jen service_role.';

-- ---------------------------------------------------------------------------
-- 2) Uložení webhooku z aplikace: + catalog.changed
-- ---------------------------------------------------------------------------
create or replace function public.api_webhook_ulozit(p_service_id uuid, p_url text, p_udalosti text[], p_aktivni boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text := btrim(coalesce(p_url, ''));
  v_udalosti text[];
  v_id uuid;
  v_tajemstvi text;
begin
  perform public.api_webhook_over_spravce(p_service_id);
  if v_url !~* '^https://[^/?#\s]+' or length(v_url) > 500 then
    raise exception 'Adresa musí začínat https://' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct u order by u), '{}') into v_udalosti
    from unnest(coalesce(p_udalosti, '{}')) u
   where u in ('order.converted', 'ticket.status_changed', 'ticket.completed', 'order.cancelled',
               'invoice.created', 'invoice.paid', 'invoice.cancelled',
               'catalog.changed');
  if cardinality(v_udalosti) = 0 then
    raise exception 'Vyberte aspoň jednu událost' using errcode = '22023';
  end if;

  update public.api_webhooky
     set url = v_url, udalosti = v_udalosti, aktivni = coalesce(p_aktivni, true),
         posledni_chyba = null, posledni_chyba_at = null
   where service_id = p_service_id
  returning id into v_id;
  if v_id is not null then
    return jsonb_build_object('id', v_id);
  end if;

  v_tajemstvi := public.api_webhook_nove_tajemstvi_text();
  insert into public.api_webhooky (service_id, url, tajemstvi, udalosti, aktivni, created_by)
  values (p_service_id, v_url, v_tajemstvi, v_udalosti, coalesce(p_aktivni, true), auth.uid())
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'tajemstvi', v_tajemstvi);
end;
$$;
revoke all on function public.api_webhook_ulozit(uuid, text, text[], boolean) from public, anon;
grant execute on function public.api_webhook_ulozit(uuid, text, text[], boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 3) Zařazení catalog.changed do fronty (volá public-webhook-ping)
-- ---------------------------------------------------------------------------
-- Vrací true, když se událost zařadila. Když už ve frontě jedna čeká (ještě
-- neodešla), další se nepřidává – deset uložených cen po sobě má spustit
-- jeden build webu, ne deset.
create or replace function public.api_webhook_zarad_katalog(p_service_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_slug text;
begin
  if not exists (
    select 1 from public.api_webhooky w
     where w.service_id = p_service_id and w.aktivni and 'catalog.changed' = any (w.udalosti)
  ) then
    return false;
  end if;
  if exists (
    select 1 from public.api_webhook_doruceni d
     where d.service_id = p_service_id and d.udalost = 'catalog.changed'
       and d.stav = 'ceka' and d.pokusy = 0
  ) then
    return false;
  end if;
  select s.public_slug into v_slug from public.services s where s.id = p_service_id;
  -- Stejné tělo jako dřívější ping na public_webhook_url, ať webům nic nespadne.
  insert into public.api_webhook_doruceni (service_id, udalost, payload)
  values (p_service_id, 'catalog.changed',
          jsonb_build_object('event', 'catalog.changed', 'service', v_slug, 'at', now()));
  return true;
end;
$$;
revoke all on function public.api_webhook_zarad_katalog(uuid) from public, anon, authenticated;
grant execute on function public.api_webhook_zarad_katalog(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 4) Převod services.public_webhook_url
-- ---------------------------------------------------------------------------
do $$
declare
  v_novych int;
  v_doplnenych int;
  v_zbylo int;
begin
  -- a) servis bez webhooku → nový jen s catalog.changed
  with nove as (
    insert into public.api_webhooky (service_id, url, tajemstvi, udalosti, aktivni)
    select s.id, btrim(s.public_webhook_url), public.api_webhook_nove_tajemstvi_text(), array['catalog.changed'], true
      from public.services s
     where s.public_webhook_url is not null
       and btrim(s.public_webhook_url) ~* '^https://[^/?#\s]+'
       and length(btrim(s.public_webhook_url)) <= 500
       and not exists (select 1 from public.api_webhooky w where w.service_id = s.id)
    returning service_id
  )
  update public.services s set public_webhook_url = null
    from nove where s.id = nove.service_id;
  get diagnostics v_novych = row_count;

  -- b) stejná adresa už v api_webhooky → jen přidat událost
  with doplnene as (
    update public.api_webhooky w
       set udalosti = case when 'catalog.changed' = any (w.udalosti) then w.udalosti
                           else array_append(w.udalosti, 'catalog.changed') end
      from public.services s
     where s.id = w.service_id
       and s.public_webhook_url is not null
       and btrim(s.public_webhook_url) = w.url
    returning w.service_id
  )
  update public.services s set public_webhook_url = null
    from doplnene where s.id = doplnene.service_id;
  get diagnostics v_doplnenych = row_count;

  select count(*) into v_zbylo from public.services where public_webhook_url is not null;
  raise notice 'public_webhook_url: % nových webhooků, % doplněno o catalog.changed, % ponecháno (jiná adresa nebo neplatná)',
    v_novych, v_doplnenych, v_zbylo;
end
$$;

-- Aplikace do sloupce už nezapisuje; nová adresa jde jen přes api_webhook_ulozit.
comment on column public.services.public_webhook_url is
  'Zastaralé (migrace 20270110100000): upozornění na změnu ceníku je událost catalog.changed v api_webhooky. Sloupec zůstává kvůli historii a internímu adminu.';
