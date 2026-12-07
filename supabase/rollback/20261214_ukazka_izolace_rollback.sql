-- ROLLBACK migrace 20261214100000_ukazka_izolace. NESPOUŠTĚT bez schválení.
-- Edge funkce (automations-run, sms-send, statistics-report-send) a web vraťte
-- na předchozí verzi PŘED spuštěním – nové filtrují sloupec tickets.ukazka.
-- Sloupec tickets.ukazka a jeho hodnoty ZŮSTÁVAJÍ (starý kód je ignoruje);
-- ukázky se tím ale vrátí do statistik a automatizací jako dřív.
begin;
set local lock_timeout = '10s';

-- 1. Navázané záznamy
do $$
declare
  t text;
begin
  foreach t in array array[
    'invoice_tickets', 'invoices', 'pokladna_pohyby', 'inventory_reservations',
    'inventory_purchase_order_items', 'ticket_shipment_items', 'warranty_claims',
    'odmeny_rucni', 'odmeny_upravy', 'ticket_work_sessions', 'sms_conversations',
    'automation_schedule', 'automation_runs', 'api_webhook_doruceni',
    'zadosti_o_recenzi', 'provize_polozky'
  ] loop
    execute format('drop trigger if exists _ukazka_vazba on public.%I', t);
  end loop;
end
$$;
drop function if exists public.ukazka_vazba_kontrola();

-- 2. Ochrana příznaku a kontaktů
drop trigger if exists tickets_ukazka_ochrana on public.tickets;
drop function if exists public.tickets_ukazka_ochrana();
alter table public.tickets drop constraint if exists tickets_ukazka_bez_kontaktu;
drop function if exists public.ukazka_oznac_stavajici();

-- 3. Statistiky a odměny: odebrat doplněnou podmínku z živé definice
do $$
declare
  r record;
  v_def text;
begin
  for r in
    select p.oid::regprocedure as f from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('statistiky_prehled', 'statistiky_technici', 'odmeny_prehled')
  loop
    v_def := pg_get_functiondef(r.f);
    if v_def ~ E'\n      and not t\\.ukazka' then
      execute replace(v_def, E'\n      and not t.ukazka', '');
    end if;
  end loop;
end
$$;

commit;
