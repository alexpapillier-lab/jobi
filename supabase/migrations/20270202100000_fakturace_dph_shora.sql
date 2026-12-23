-- Fakturace: výpočet DPH u cen zadaných s daní („shora“).
--
-- Řádek, jehož cena byla zadána včetně DPH (servis s cenami oprav s DPH, API
-- s prices_include_vat), si nově nese i jednotkovou cenu s daní. Aplikace
-- z ní počítá daň řádku jako cena s daní − základ (§ 37 písm. b zákona
-- o DPH), takže oprava za 100 Kč dá fakturu na 100 Kč, ne na 99,99 Kč
-- a haléřové zaokrouhlení.
--
-- Existujících dokladů se to netýká: sloupec je u nich prázdný a počítají se
-- jako dosud. Migrace žádný řádek nemění.

alter table public.invoice_items add column if not exists unit_price_gross numeric;
comment on column public.invoice_items.unit_price_gross is
  'Jednotková cena včetně DPH, když byla cena zadána s daní; daň řádku = cena s daní − základ. Null = počítá se ze základu.';

-- Funkce serveru, které zakládají fakturu i s položkami (API, automatická
-- a souhrnná faktura), vkládají položky z JSONu s pevným výčtem sloupců.
-- Nový sloupec se do nich doplní úpravou jejich stávajícího těla – funkce se
-- tu nepřepisují celé, aby tahle migrace nevrátila změny, které v nich mezitím
-- udělaly jiné migrace. Když se hledaný zápis nenajde, migrace spadne.
do $$
declare
  f record;
  v_def text;
  v_pocet integer := 0;
  c_sloupce constant text := '(invoice_id, sort_order, name, qty, unit, unit_price, vat_rate, line_total)';
  c_vyber constant text := 'x.unit_price, x.vat_rate, x.line_total';
  c_typy constant text := 'unit_price numeric, vat_rate numeric, line_total numeric)';
begin
  for f in
    select p.oid, p.proname
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.prosrc like '%insert into public.invoice_items ' || c_sloupce || '%'
       and p.prosrc like '%jsonb_to_recordset(p_polozky)%'
  loop
    v_def := pg_get_functiondef(f.oid);
    if position(c_vyber in v_def) = 0 or position(c_typy in v_def) = 0 then
      raise exception 'Funkce % vkládá položky jinak, než migrace čeká.', f.proname;
    end if;
    v_def := replace(v_def, c_sloupce, '(invoice_id, sort_order, name, qty, unit, unit_price, vat_rate, line_total, unit_price_gross)');
    v_def := replace(v_def, c_vyber, c_vyber || ', x.unit_price_gross');
    v_def := replace(v_def, c_typy, 'unit_price numeric, vat_rate numeric, line_total numeric, unit_price_gross numeric)');
    execute v_def;
    v_pocet := v_pocet + 1;
    raise notice 'unit_price_gross doplněn do funkce %', f.proname;
  end loop;
  -- Opakované spuštění: už upravené funkce se počítají také.
  select v_pocet + count(*) into v_pocet
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosrc like '%x.unit_price_gross%' and p.prosrc like '%jsonb_to_recordset(p_polozky)%'
     and p.prosrc not like '%insert into public.invoice_items ' || c_sloupce || '%';
  if v_pocet < 3 then
    raise exception 'Čekal jsem aspoň 3 funkce zakládající fakturu s položkami, našel jsem %.', v_pocet;
  end if;
end $$;
