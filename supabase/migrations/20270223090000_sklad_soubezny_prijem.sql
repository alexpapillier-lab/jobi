-- Souběžný příjem dílu, který ve skladu ještě neměl řádek stavu.
--
-- `select … for update` zamkne jen existující řádek. Když díl ve skladu stav
-- ještě neměl a naskladnili ho dva lidé naráz, oba četli nulu a druhý zápis
-- přepsal první: z 5 + 3 kusů zbyly 3. Stejně mohlo uzavření inventury přepsat
-- příjem, který proběhl během něj.
--
-- Nově se při kolizi změna přičte. Práva, kontroly ani výsledek běžného
-- příjmu, výdeje a inventury se nemění. Data se nemění.

create or replace function public.sklad_pohyb(
  p_warehouse_id uuid,
  p_polozky jsonb,
  p_duvod text,
  p_poznamka text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_service uuid;
  v_vysledek jsonb := '[]'::jsonb;
  r record;
  v_ma integer;
  v_nove integer;
begin
  if p_duvod not in ('prijem', 'vydej') then
    raise exception 'Neznámý druh pohybu' using errcode = '22023';
  end if;
  if jsonb_typeof(p_polozky) is distinct from 'array' or jsonb_array_length(p_polozky) = 0 then
    raise exception 'Žádné položky' using errcode = '22023';
  end if;
  if jsonb_array_length(p_polozky) > 500 then
    raise exception 'Najednou nejvýš 500 položek' using errcode = '22023';
  end if;
  if p_poznamka is not null and char_length(p_poznamka) > 500 then
    raise exception 'Poznámka je příliš dlouhá' using errcode = '22023';
  end if;

  v_service := public._sklad_kontrola_zapisu(p_warehouse_id);

  perform set_config('jobi.pohyb_duvod', p_duvod, true);
  perform set_config('jobi.pohyb_ref', '', true);
  perform set_config('jobi.pohyb_popis', '', true);
  perform set_config('jobi.pohyb_poznamka', coalesce(nullif(trim(p_poznamka), ''), ''), true);

  for r in
    select (x ->> 'product_id')::uuid as product_id, sum((x ->> 'qty')::integer) as qty
      from jsonb_array_elements(p_polozky) x
     group by 1
     order by 1
  loop
    if r.qty is null or r.qty <= 0 or r.qty > 100000 then
      raise exception 'Neplatný počet kusů' using errcode = '22023';
    end if;
    if not exists (select 1 from public.inventory_products p where p.id = r.product_id and p.service_id = v_service) then
      raise exception 'Díl nenalezen' using errcode = 'P0002';
    end if;

    select s.quantity into v_ma
      from public.inventory_stock s
     where s.product_id = r.product_id and s.warehouse_id = p_warehouse_id
       for update;
    v_ma := coalesce(v_ma, 0);

    if p_duvod = 'vydej' then
      if v_ma < r.qty then
        raise exception 'Na skladě je jen % ks', v_ma using errcode = '22023';
      end if;
      v_nove := v_ma - r.qty;
    else
      v_nove := v_ma + r.qty;
    end if;

    insert into public.inventory_stock as s (product_id, warehouse_id, service_id, quantity)
    values (r.product_id, p_warehouse_id, v_service, v_nove)
    -- Řádek mohl vzniknout až po čtení výš (souběžný první příjem dílu). Změna se
    -- proto přičte ke skutečnému stavu, nepřepíše ho.
    on conflict (product_id, warehouse_id)
    do update set quantity = s.quantity + (v_nove - v_ma), updated_at = now()
    returning s.quantity into v_nove;

    v_vysledek := v_vysledek || jsonb_build_object('product_id', r.product_id, 'warehouse_id', p_warehouse_id, 'quantity', v_nove);
  end loop;

  perform set_config('jobi.pohyb_duvod', '', true);
  perform set_config('jobi.pohyb_poznamka', '', true);
  return v_vysledek;
end;
$$;

create or replace function public.inventura_uzavrit(
  p_id uuid,
  p_nespocitane_beze_zmeny boolean default false,
  p_poznamka text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_st record;
  v_nespocitano integer;
  r record;
  v_cur integer;
  v_zaklad integer;
  v_novy integer;
  v_souhrn jsonb;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select * into v_st
    from public.inventory_stocktakes s
   where s.id = p_id
   for update;
  if not found then
    raise exception 'Inventura nenalezena' using errcode = 'P0002';
  end if;

  perform public.inventura_kontrola(v_st.service_id, v_st.branch_id, 'uzavrit');

  if v_st.status = 'closed' then
    return coalesce(v_st.souhrn, '{}'::jsonb);
  end if;
  if v_st.status = 'cancelled' then
    raise exception 'Zrušenou inventuru nejde uzavřít' using errcode = 'P0001';
  end if;
  if v_st.warehouse_id is null
     or not exists (select 1 from public.inventory_warehouses w
                     where w.id = v_st.warehouse_id and w.service_id = v_st.service_id) then
    raise exception 'Sklad inventury už neexistuje – inventuru jde jen zrušit.' using errcode = 'P0001';
  end if;

  select count(*) into v_nespocitano
    from public.inventory_stocktake_items i
   where i.stocktake_id = p_id and i.product_id is not null and i.napocitano is null;
  if v_nespocitano > 0 and not coalesce(p_nespocitane_beze_zmeny, false) then
    raise exception 'Nespočítané položky: %. Spočítejte je, nebo potvrďte, že zůstanou beze změny.', v_nespocitano
      using errcode = 'P0001';
  end if;

  perform set_config('jobi.inventura_uzaviram', p_id::text, true);

  for r in
    select i.id, i.product_id, i.napocitano, i.stav_pri_pocitani, i.ocekavano, p.purchase_price
      from public.inventory_stocktake_items i
      join public.inventory_products p on p.id = i.product_id and p.service_id = v_st.service_id
     where i.stocktake_id = p_id
     order by i.product_id
     for update of i
  loop
    v_cur := null;
    select st.quantity into v_cur
      from public.inventory_stock st
     where st.product_id = r.product_id and st.warehouse_id = v_st.warehouse_id
     for update;
    v_cur := coalesce(v_cur, 0);

    if r.napocitano is null then
      update public.inventory_stocktake_items
         set stav_pred_uzavrenim = v_cur, zapsany_rozdil = 0, nakupni_cena = r.purchase_price
       where id = r.id;
      continue;
    end if;

    v_zaklad := coalesce(r.stav_pri_pocitani, r.ocekavano);
    v_novy := greatest(0, v_cur + (r.napocitano - v_zaklad));

    if v_novy <> v_cur then
      insert into public.inventory_stock as s (product_id, warehouse_id, service_id, quantity)
      values (r.product_id, v_st.warehouse_id, v_st.service_id, v_novy)
      on conflict (product_id, warehouse_id)
      -- Souběžný první příjem dílu během uzavírání se nesmí přepsat.
      do update set quantity = greatest(0, s.quantity + (v_novy - v_cur)), updated_at = now();
    end if;

    update public.inventory_stocktake_items
       set stav_pred_uzavrenim = v_cur, zapsany_rozdil = v_novy - v_cur, nakupni_cena = r.purchase_price
     where id = r.id;
  end loop;

  -- Souhrn protokolu. Rozdíl = napočítáno − stav při počítání (to je, o kolik
  -- se evidence mýlila); ocenění nákupní cenou, produkty bez ceny zvlášť.
  select jsonb_build_object(
           'polozek', count(*),
           'spocitano', count(*) filter (where x.napocitano is not null),
           'nespocitano', count(*) filter (where x.napocitano is null),
           's_rozdilem', count(*) filter (where x.rozdil <> 0),
           'manko_ks', coalesce(sum(-x.rozdil) filter (where x.rozdil < 0), 0),
           'prebytek_ks', coalesce(sum(x.rozdil) filter (where x.rozdil > 0), 0),
           'manko_kc', coalesce(sum(-x.rozdil * x.nakupni_cena) filter (where x.rozdil < 0 and x.nakupni_cena is not null), 0),
           'prebytek_kc', coalesce(sum(x.rozdil * x.nakupni_cena) filter (where x.rozdil > 0 and x.nakupni_cena is not null), 0),
           'bez_ceny', count(*) filter (where x.rozdil <> 0 and x.nakupni_cena is null),
           'zapsano_ks', coalesce(sum(x.zapsany_rozdil), 0)
         )
    into v_souhrn
    from (
      select i.napocitano, i.nakupni_cena, coalesce(i.zapsany_rozdil, 0) as zapsany_rozdil,
             case when i.napocitano is null then 0
                  else i.napocitano - coalesce(i.stav_pri_pocitani, i.ocekavano) end as rozdil
        from public.inventory_stocktake_items i
       where i.stocktake_id = p_id and i.product_id is not null
    ) x;

  update public.inventory_stocktakes
     set status = 'closed',
         uzavrel = v_uid,
         uzavreno_at = now(),
         nespocitane_beze_zmeny = coalesce(p_nespocitane_beze_zmeny, false),
         poznamka = coalesce(nullif(btrim(coalesce(p_poznamka, '')), ''), poznamka),
         souhrn = v_souhrn
   where id = p_id;

  perform set_config('jobi.inventura_uzaviram', '', true);

  return v_souhrn;
end;
$$;

notify pgrst, 'reload schema';
