-- Fakturace, etapa 1: doklad si pamatuje, kým byl dodavatel v den vystavení.
--
-- Do faktury se ukládal dodavatel (název, IČO, DIČ, adresa, účet), ale ne to,
-- jestli byl v den vystavení plátce DPH, ani jeho zápis v rejstříku. Tisk si
-- obojí bral z dnešního nastavení: až se firma stane plátcem, vytiskly by se
-- staré faktury s nadpisem „Faktura – daňový doklad“ a s rekapitulací DPH.
--
-- Nově se obojí zapíše do dokladu ve chvíli, kdy přestane být konceptem,
-- a tisk, PDF z API i e-mail berou uloženou hodnotu.
--
-- Na existujících datech migrace nic nemění: u dokladů vystavených dřív
-- zůstanou sloupce prázdné a tisk se u nich chová jako dosud (dnešní
-- nastavení). Jejich doplnění je rozhodnutí majitele – viz PR.

alter table public.invoices
  add column if not exists supplier_vat_payer boolean,
  add column if not exists supplier_registration text;

comment on column public.invoices.supplier_vat_payer is
  'Byl dodavatel dokladu při vystavení plátce DPH? Prázdné = doklad vystavený před zavedením, tisk bere dnešní nastavení.';
comment on column public.invoices.supplier_registration is
  'Zápis dodavatele v rejstříku při vystavení. Prázdné (null) = doklad vystavený před zavedením.';

create or replace function public.invoices_zmrazeni_dodavatele()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_servis boolean;
  v_firma_platce boolean;
  v_firma_rejstrik text;
  v_firma_je boolean := false;
  v_puvodni boolean;
begin
  if new.status = 'draft' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status <> 'draft' then
    return new;
  end if;

  if new.firma_id is not null then
    select f.platce_dph, f.zapis_rejstrik into v_firma_platce, v_firma_rejstrik
      from public.firmy f where f.id = new.firma_id and f.service_id = new.service_id;
    v_firma_je := found;
  end if;

  if new.supplier_vat_payer is null then
    -- Dobropis se řídí fakturou, kterou opravuje.
    if new.kind = 'credit_note' and new.related_invoice_id is not null then
      select i.supplier_vat_payer into v_puvodni
        from public.invoices i where i.id = new.related_invoice_id and i.service_id = new.service_id;
    end if;
    if v_puvodni is not null then
      new.supplier_vat_payer := v_puvodni;
    else
      select coalesce(s.vat_payer, true) into v_servis from public.services s where s.id = new.service_id;
      -- Stejné pravidlo jako platceDokladu v aplikaci: servis plátce a firma dokladu není neplátce.
      new.supplier_vat_payer := coalesce(v_servis, true) and (not v_firma_je or coalesce(v_firma_platce, false));
    end if;
  end if;

  if new.supplier_registration is null then
    if new.firma_id is not null then
      new.supplier_registration := coalesce(btrim(v_firma_rejstrik), '');
    else
      select coalesce(btrim(ss.config -> 'companyData' ->> 'registration'), '') into new.supplier_registration
        from public.service_settings ss where ss.service_id = new.service_id;
      new.supplier_registration := coalesce(new.supplier_registration, '');
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.invoices_zmrazeni_dodavatele() from public, anon, authenticated;

-- „c_“: po zámku (a_) a přidělení čísla (b_).
drop trigger if exists c_invoices_zmrazeni_dodavatele on public.invoices;
create trigger c_invoices_zmrazeni_dodavatele
  before insert or update on public.invoices
  for each row execute function public.invoices_zmrazeni_dodavatele();
