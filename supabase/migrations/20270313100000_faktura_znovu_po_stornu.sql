-- Faktura z okna platby znovu po stornu. Když se cena po vystavení změní, obsluha
-- fakturu stornuje a v okně platby si řekne o novou. Dosud dostala jen hlášku,
-- že zakázka fakturu měla. Automatika při změně stavu zůstává, jak byla: po
-- stornu sama nic nevystaví.

set local lock_timeout = '3s';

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
        duvod = null, zprava = null, invoice_id = null, cislo = null, pokusu = 0, zamceno_at = null, updated_at = now()
    where public.faktury_auto_zakazky.stav in ('preskoceno', 'chyba')
       -- Hotová, ale stornovaná nebo smazaná: obsluha si výslovně říká o novou.
       or (public.faktury_auto_zakazky.stav = 'hotovo'
           and not exists (select 1 from public.invoice_tickets it where it.ticket_id = p_ticket_id and it.aktivni));
  select * into f from public.faktury_auto_zakazky where ticket_id = p_ticket_id;
  return jsonb_build_object('stav', f.stav, 'duvod', f.duvod, 'zprava', f.zprava, 'invoice_id', f.invoice_id, 'cislo', f.cislo);
end;
$$;
revoke all on function public.faktura_auto_pred_platbou(uuid) from public, anon;
grant execute on function public.faktura_auto_pred_platbou(uuid) to authenticated;

-- Vytvoření: na výslovné vyžádání stornovaná faktura nevadí. Mění se jedno
-- místo; migrace skončí chybou, kdyby v definici nebylo právě jednou.
do $$
declare
  c_fce constant regprocedure := 'public.faktura_auto_vytvor(uuid, jsonb, jsonb)'::regprocedure;
  c_co constant text := E'     where i.deleted_at is null\n       and (i.ticket_id = t.id or';
  c_cim constant text := E'     where i.deleted_at is null and (not f.pred_platbou or i.status <> ''cancelled'')\n       and (i.ticket_id = t.id or';
  v text := pg_get_functiondef(c_fce);
  n integer;
begin
  if position(c_cim in v) > 0 then return; end if;
  n := (length(v) - length(replace(v, c_co, ''))) / length(c_co);
  if n <> 1 then raise exception 'faktura_auto_vytvor má upravované místo %×, čekal jsem 1×', n; end if;
  execute replace(v, c_co, c_cim);
end $$;

notify pgrst, 'reload schema';
