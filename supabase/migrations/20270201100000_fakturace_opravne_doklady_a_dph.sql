-- Fakturace, dávka B: dvě nezávislé části v jedné migraci.
--   ČÁST 1: odeslaná faktura se neopravuje stornem, volitelné uzamčení období,
--   ČÁST 2: cena s daní na řádku dokladu (výpočet DPH shora).
-- Žádná z částí nemění existující řádky.

-- ════════════════════════════ ČÁST 1 ════════════════════════════
-- Fakturace: odeslaná faktura se neopravuje stornem, volitelné uzamčení období.
--
-- 1) Fakturu, která už odešla zákazníkovi (sent_at nebo stav „odesláno“),
--    klient nestornuje – opraví ji dobropisem (opravným dokladem). Neodeslanou
--    fakturu stornovat jde dál. Týká se jen běžné faktury: zálohová faktura
--    není daňový doklad a dobropis k ní aplikace nevystavuje.
-- 2) Servis si může uzamknout období (Nastavení → Fakturace a DPH): doklad
--    s datem vystavení do zvoleného dne včetně pak nejde vystavit ani
--    stornovat. Výchozí stav je vypnuto. Úhrady se uzamčení netýká.
--
-- Na existujících datech migrace nic nemění; už stornované doklady zůstávají.

create or replace function public.faktura_uzamceno_do(p_service_id uuid)
returns date
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_text text;
begin
  select s.config ->> 'fakturaUzamcenoDo' into v_text from public.service_settings s where s.service_id = p_service_id;
  if v_text is null or v_text !~ '^\d{4}-\d{2}-\d{2}$' then
    return null;
  end if;
  return v_text::date;
exception
  when others then
    return null;
end;
$$;
revoke all on function public.faktura_uzamceno_do(uuid) from public, anon;
grant execute on function public.faktura_uzamceno_do(uuid) to authenticated, service_role;

create or replace function public.invoices_zamek_opravy()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_klient boolean := current_user in ('authenticated', 'anon');
  v_vystaveni boolean;
  v_storno boolean;
  v_do date;
begin
  v_vystaveni := new.status <> 'draft' and (tg_op = 'INSERT' or old.status = 'draft');
  v_storno := tg_op = 'UPDATE' and new.status = 'cancelled' and old.status is distinct from 'cancelled';
  if not (v_vystaveni or v_storno) then
    return new;
  end if;

  if v_storno and v_klient and coalesce(old.kind, 'invoice') = 'invoice'
     and (old.sent_at is not null or old.status = 'sent') then
    raise exception 'Fakturu % už jste odeslali zákazníkovi, stornovat ji nejde. Vystavte k ní dobropis.', old.number
      using errcode = '23514';
  end if;

  v_do := public.faktura_uzamceno_do(new.service_id);
  if v_do is not null and new.issue_date is not null and new.issue_date <= v_do then
    if v_storno then
      raise exception 'Období do % je uzamčené, doklad % stornovat nejde. Opravte ho dobropisem, nebo období odemkněte v Nastavení.',
        to_char(v_do, 'FMDD. FMMM. YYYY'), old.number using errcode = '23514';
    end if;
    raise exception 'Období do % je uzamčené, doklad s datem vystavení % vystavit nejde. Změňte datum vystavení, nebo období odemkněte v Nastavení.',
      to_char(v_do, 'FMDD. FMMM. YYYY'), to_char(new.issue_date, 'FMDD. FMMM. YYYY') using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.invoices_zamek_opravy() from public, anon, authenticated;

-- Jméno řadí trigger hned za a_invoices_zamek (zámek dokladu) a před
-- přidělení čísla – zamítnutý doklad tak číslo z řady nespotřebuje.
drop trigger if exists a_invoices_zamek_opravy on public.invoices;
create trigger a_invoices_zamek_opravy
  before insert or update on public.invoices
  for each row execute function public.invoices_zamek_opravy();

-- ════════════════════════════ ČÁST 2 ════════════════════════════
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
