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
