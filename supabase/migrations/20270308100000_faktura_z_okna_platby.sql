-- Faktura přímo z okna platby: obsluha ji nechá vystavit před platbou kartou,
-- aby měla variabilní symbol do terminálu. Zakázka přitom zůstává ve svém stavu,
-- na Vydáno ji přepne až zaplacení.
--
-- Nevzniká druhá cesta k faktuře: zakázka se jen zařadí do fronty automatické
-- faktury (jeden řádek na zakázku) a fakturu složí a vytvoří stejná funkce
-- faktury-automaticky → faktura_auto_vytvor. Vydání zakázky pak najde řádek
-- hotový a nic dalšího nevytvoří.

set local lock_timeout = '3s';

alter table public.faktury_auto_zakazky add column if not exists pred_platbou boolean not null default false;
comment on column public.faktury_auto_zakazky.pred_platbou is
  'Fakturu vyžádala obsluha v okně platby: vystaví se i bez přepnutí zakázky do zvoleného stavu a nikdy jako koncept.';

-- ── 1. Vyžádání faktury ─────────────────────────────────────────────────────
-- Vrací řádek fronty { stav, duvod, zprava, invoice_id, cislo }; „ceka“ = má se
-- zavolat faktury-automaticky (jinak ji do minuty zpracuje plánovač).
create or replace function public.faktura_auto_pred_platbou(p_ticket_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  t record;
  n public.faktury_auto_nastaveni%rowtype;
  f public.faktury_auto_zakazky%rowtype;
begin
  select id, service_id, status into t from public.tickets
   where id = p_ticket_id and deleted_at is null and not coalesce(ukazka, false);
  -- Cizí zakázka odpoví stejně jako neexistující.
  if t.id is null or not public.pokladna_smi(t.service_id) then
    raise exception 'Zakázka nenalezena, nebo nemáte přístup k pokladně.' using errcode = '42501';
  end if;
  perform public.kontrola_pobocky_zakazky(p_ticket_id);
  if not public.servis_smi_pracovat(t.service_id) then
    raise exception 'Servis je vypnutý nebo mu skončil přístup.' using errcode = '42501';
  end if;
  if not public.ma_modul(t.service_id, 'invoices') then
    raise exception 'Servis nemá zapnutou Fakturaci.' using errcode = '42501';
  end if;

  select * into n from public.faktury_auto_nastaveni where service_id = t.service_id;
  if n.service_id is null or not n.zapnuto or n.rezim <> 'vystavit' or n.platne_od > public.jobi_dnes() then
    return jsonb_build_object('stav', 'preskoceno', 'duvod', 'vypnuto', 'zprava', 'Automatické vystavování faktur je v Nastavení vypnuté.');
  end if;

  -- Zámky ve stejném pořadí jako faktura_auto_vytvor: zakázka, pak fronta.
  perform 1 from public.tickets where id = p_ticket_id for update;
  insert into public.faktury_auto_zakazky (ticket_id, service_id, stav, stav_zakazky, rezim, pred_platbou)
  values (t.id, t.service_id, 'ceka', t.status, n.rezim, true)
  on conflict (ticket_id) do update
    set stav = 'ceka', stav_zakazky = excluded.stav_zakazky, rezim = excluded.rezim, pred_platbou = true,
        duvod = null, zprava = null, pokusu = 0, zamceno_at = null, updated_at = now()
    where public.faktury_auto_zakazky.stav in ('preskoceno', 'chyba');
  select * into f from public.faktury_auto_zakazky where ticket_id = p_ticket_id;
  return jsonb_build_object('stav', f.stav, 'duvod', f.duvod, 'zprava', f.zprava, 'invoice_id', f.invoice_id, 'cislo', f.cislo);
end;
$$;
revoke all on function public.faktura_auto_pred_platbou(uuid) from public, anon;
grant execute on function public.faktura_auto_pred_platbou(uuid) to authenticated;

-- ── 2. Úpravy stávajících funkcí ────────────────────────────────────────────
-- Mění se jen označená místa. Vychází se z definice v databázi a migrace
-- skončí chybou, kdyby v ní místo nebylo právě jednou.
do $$
declare
  r record;
  v text;
  n integer;
begin
  for r in select * from (values
    ('public.faktura_auto_vytvor(uuid, jsonb, jsonb)',
     'when t.status is distinct from n.stav_key then',
     'when not f.pred_platbou and t.status is distinct from n.stav_key then'),
    -- Neúplné údaje: před platbou nemá koncept smysl (nemá použitelný symbol).
    -- Číslo z řady se nespotřebuje a vydání zakázky připraví koncept jako dosud.
    ('public.faktura_auto_vytvor(uuid, jsonb, jsonb)',
     E'  begin\n    v_cislo := public.next_invoice_number(',
     E'  if f.pred_platbou and v_status = ''draft'' then\n'
     || E'    v_zprava := case when nullif(btrim(coalesce(p_faktura->>''customer_name'', '''')), '''') is null\n'
     || E'      then ''Faktura se nevystavila: u zakázky chybí jméno zákazníka.''\n'
     || E'      when n.rezim <> ''vystavit'' then ''Faktura se nevystavila: v Nastavení je zapnutá jen příprava konceptu.''\n'
     || E'      else ''Faktura se nevystavila: v Nastavení chybí údaje firmy.'' end;\n'
     || E'    update public.faktury_auto_zakazky\n'
     || E'       set stav = ''preskoceno'', duvod = ''neuplne'', zprava = v_zprava,\n'
     || E'           zamceno_at = null, zpracovano_at = now(), updated_at = now()\n'
     || E'     where ticket_id = p_ticket_id;\n'
     || E'    return jsonb_build_object(''stav'', ''preskoceno'', ''duvod'', ''neuplne'', ''zprava'', v_zprava);\n'
     || E'  end if;\n\n'
     || E'  begin\n    v_cislo := public.next_invoice_number('),
    -- Vydání zakázky vrací přeskočený řádek do fronty jako běžnou automatiku.
    ('public.faktura_auto_po_zmene_stavu()',
     'set stav = ''ceka'', stav_zakazky = excluded.stav_zakazky,',
     'set stav = ''ceka'', pred_platbou = false, stav_zakazky = excluded.stav_zakazky,')
  ) x(fce, co, cim) loop
    v := pg_get_functiondef(r.fce::regprocedure);
    continue when position(r.cim in v) > 0;
    n := (length(v) - length(replace(v, r.co, ''))) / length(r.co);
    if n <> 1 then
      raise exception 'Funkce % má upravované místo %×, čekal jsem 1×: %', r.fce, n, left(r.co, 80);
    end if;
    execute replace(v, r.co, r.cim);
  end loop;
end $$;

notify pgrst, 'reload schema';
