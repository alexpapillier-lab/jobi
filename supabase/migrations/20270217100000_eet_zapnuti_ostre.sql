-- EET: zapnutí ostré evidence z aplikace – hned, nebo od zadaného času.
--
-- Dosud šlo prostředí přepnout jen voláním eet_nastaveni_uloz s p_prostredi =
-- 'produkce'; aplikace takové tlačítko neměla a funkce nic nekontrolovala.
--
-- Nově:
--   * eet_zapnout_ostrou(servis, [poplatníci], [od]) – majitel nebo správce.
--     Server ověří: eviduje v Jobi, platný certifikát firmy (ne testovací),
--     EIČ shodné s certifikátem, aspoň jedno číslo provozovny. Bez „od“ se
--     zapne hned, s „od“ v budoucnosti se zapnutí naplánuje (ostry_od).
--   * Naplánované zapnutí provede první platba po daném čase (eet_po_pohybu)
--     nebo minutový tik (cron jobi-eet-ostry) – nikdo nemusí o půlnoci klikat.
--   * Platby se skutečným časem před zapnutím ostré evidence se do ní neposílají,
--     ani když se zapíšou později (u ostré evidence dřív rozhodoval jen čas zápisu).
--   * eet_zrusit_plan_ostre – zruší naplánované zapnutí, dokud nenastalo.
--   * eet_nastaveni_uloz už prostředí NEMĚNÍ (parametr p_prostredi zůstává kvůli
--     starším klientům, nový poplatník začíná ve zkušebním režimu). Zastaralý
--     formulář tak nemůže ostrou evidenci omylem vrátit do zkušební.
--
-- Existující řádky migrace nemění: přidává sloupce (prázdné) a funkce.
-- Odesílání do ostré EET dál hlídá tajemství edge funkce – bez něj ostré
-- tržby čekají ve frontě.

alter table public.eet_nastaveni add column if not exists ostry_od timestamptz;
alter table public.eet_nastaveni add column if not exists ostry_zapnul uuid;
comment on column public.eet_nastaveni.ostry_od is 'Od kdy běží (nebo má běžet) ostrá evidence. V budoucnosti a prostredi = playground: naplánované zapnutí.';
comment on column public.eet_nastaveni.ostry_zapnul is 'Kdo ostrou evidenci zapnul nebo naplánoval.';

-- Proč poplatník ještě nemůže do ostré evidence. NULL = připraven.
create or replace function public.eet_ostra_prekazka(n public.eet_nastaveni, p_od timestamptz default null)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when n.id is null then 'Nastavení EET neexistuje.'
    when n.odlozeno_at is not null then 'Nastavení je sloučené pod jinou firmu se stejným IČO.'
    when n.rezim <> 'jobi' then 'Firma tržby v Jobi neeviduje.'
    when n.prostredi = 'produkce' then 'Ostrá evidence už běží.'
    when n.cert_cn is null or not exists (select 1 from public.eet_certifikaty c where c.nastaveni_id = n.id) then 'Chybí certifikát.'
    when public.eet_testovaci_eic(n.cert_cn) then 'Nahraný je testovací certifikát – nahrajte certifikát firmy z DIS+.'
    when n.cert_platny_do is null or n.cert_platny_do <= greatest(now(), coalesce(p_od, now())) then 'Certifikát vypršel nebo vyprší dřív, než má ostrá evidence začít.'
    when n.eic is null or n.eic !~ '^CZ[0-9]{8,10}$' then 'Chybí EIČ.'
    when n.cert_cn <> n.eic then 'Certifikát patří jinému EIČ, než má firma vyplněné.'
    when not exists (select 1 from public.eet_jednotky j where j.nastaveni_id = n.id and btrim(coalesce(j.id_jednotky, '')) <> '') then 'Chybí číslo provozovny.'
  end
$$;
revoke all on function public.eet_ostra_prekazka(public.eet_nastaveni, timestamptz) from public, anon, authenticated;

-- Vlastní přepnutí. Volá ho eet_zapnout_ostrou (hned), platba po naplánovaném
-- čase a minutový tik. Souběh: druhý volající počká na zámek řádku a najde už
-- přepnuto. Neodeslané zkušební tržby se ruší (nesmí do ostré EET).
create or replace function public.eet_prepni_do_ostre(p_nastaveni_id uuid, p_od timestamptz)
returns public.eet_nastaveni
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  n public.eet_nastaveni;
begin
  update public.eet_nastaveni
     set prostredi = 'produkce', aktivni_od = p_od, ostry_od = p_od
   where id = p_nastaveni_id and prostredi = 'playground' and rezim = 'jobi' and odlozeno_at is null
  returning * into n;
  if n.id is null then
    select * into n from public.eet_nastaveni where id = p_nastaveni_id;
    return n;
  end if;
  update public.eet_trzby t
     set stav = 'zruseno', zamek_do = null, zruseno_duvod = 'Přepnuto do produkce – testovací tržba z Playgroundu se už neodešle.'
   where t.nastaveni_id = n.id and t.prvni_odeslano_at is null and t.prostredi = 'playground'
     and t.stav in ('ceka', 'odesila', 'chyba', 'chyba_docasna');
  return n;
end;
$$;
revoke all on function public.eet_prepni_do_ostre(uuid, timestamptz) from public, anon, authenticated;

-- Minutový tik: přepne poplatníky, jejichž naplánovaný čas nastal.
create or replace function public.eet_ostry_tick()
returns integer
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  r record;
  v_pocet integer := 0;
begin
  for r in select id, ostry_od from public.eet_nastaveni
            where prostredi = 'playground' and rezim = 'jobi' and odlozeno_at is null and ostry_od is not null and ostry_od <= now()
            order by id
  loop
    perform public.eet_prepni_do_ostre(r.id, r.ostry_od);
    v_pocet := v_pocet + 1;
  end loop;
  return v_pocet;
end;
$$;
revoke all on function public.eet_ostry_tick() from public, anon, authenticated;

create or replace function public.eet_zapnout_ostrou(p_service_id uuid, p_nastaveni_ids uuid[] default null, p_od timestamptz default null)
returns table (nastaveni_id uuid, zapnuto boolean, od timestamptz, duvod text)
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  n public.eet_nastaveni;
  v_ted timestamptz := now();
  v_hned boolean := p_od is null or p_od <= now();
  v_prekazka text;
begin
  if not public.pokladna_spravce(p_service_id) then
    raise exception 'Ostrou evidenci zapíná majitel nebo správce servisu.' using errcode = '42501';
  end if;
  if not public.servis_smi_pracovat(p_service_id) then
    raise exception 'Servis je vypnutý nebo mu skončil přístup.' using errcode = '42501';
  end if;
  if p_od is not null and p_od > now() + interval '400 days' then
    raise exception 'Zapnutí jde naplánovat nejvýš rok dopředu.' using errcode = '22023';
  end if;
  if p_nastaveni_ids is not null and exists (
       select 1 from unnest(p_nastaveni_ids) x(id)
        where not exists (select 1 from public.eet_nastaveni e where e.id = x.id and e.service_id = p_service_id)) then
    raise exception 'Nastavení EET nepatří tomuto servisu.' using errcode = '42501';
  end if;
  for n in select * from public.eet_nastaveni e
            where e.service_id = p_service_id and e.odlozeno_at is null
              and (p_nastaveni_ids is not null and e.id = any(p_nastaveni_ids)
                   or p_nastaveni_ids is null and e.rezim = 'jobi' and e.prostredi = 'playground')
            order by e.id for update
  loop
    v_prekazka := public.eet_ostra_prekazka(n, p_od);
    nastaveni_id := n.id; duvod := v_prekazka; zapnuto := v_prekazka is null; od := null;
    if v_prekazka is null then
      if v_hned then
        perform public.eet_prepni_do_ostre(n.id, v_ted);
        od := v_ted;
      else
        update public.eet_nastaveni set ostry_od = p_od where id = n.id;
        od := p_od;
      end if;
      update public.eet_nastaveni set ostry_zapnul = auth.uid(), updated_by = auth.uid() where id = n.id;
    end if;
    return next;
  end loop;
end;
$$;
revoke all on function public.eet_zapnout_ostrou(uuid, uuid[], timestamptz) from public, anon;
grant execute on function public.eet_zapnout_ostrou(uuid, uuid[], timestamptz) to authenticated, service_role;

create or replace function public.eet_zrusit_plan_ostre(p_service_id uuid, p_nastaveni_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_id uuid;
begin
  if not public.pokladna_spravce(p_service_id) then
    raise exception 'Ostrou evidenci nastavuje majitel nebo správce servisu.' using errcode = '42501';
  end if;
  update public.eet_nastaveni set ostry_od = null, ostry_zapnul = null, updated_by = auth.uid()
   where id = p_nastaveni_id and service_id = p_service_id and prostredi = 'playground' and ostry_od is not null and ostry_od > now()
  returning id into v_id;
  return v_id is not null;
end;
$$;
revoke all on function public.eet_zrusit_plan_ostre(uuid, uuid) from public, anon;
grant execute on function public.eet_zrusit_plan_ostre(uuid, uuid) to authenticated, service_role;

-- Proti 20270214100010: naplánované zapnutí a skutečný čas platby.
create or replace function public.eet_po_pohybu()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  n public.eet_nastaveni;
  puvodni public.eet_trzby;
  v_firma uuid;
  v_subjekt_branch uuid;
  v_branch uuid;
  v_druh text;
  v_castka numeric;
  v_puvodni_id uuid;
  v_prostredi text;
  v_cas timestamptz := coalesce(new.cas_platby, new.created_at);
begin
  select branch_id into v_branch from public.pokladny where id = new.pokladna_id;

  if new.druh in ('storno', 'vratka') then
    select * into puvodni from public.eet_trzby
     where pohyb_id = case when new.druh = 'storno' then new.storno_id else new.vraceno_z_id end
       and stav <> 'zruseno';
    if puvodni.id is null then
      return new;
    end if;
    select * into n from public.eet_nastaveni where id = puvodni.nastaveni_id;
    -- Testovací tržba (Playground) po přepnutí do produkce: její storno nesmí
    -- do ostré EET. Ostrá tržba se stornuje vždy v produkci, i když je firma
    -- mezitím přepnutá na Playground.
    if puvodni.prostredi = 'playground' and n.prostredi = 'produkce' then
      return new;
    end if;
    -- Storno / vratka zkušební tržby, když už má poplatník ostrý certifikát:
    -- Playground by zprávu odmítl, takže se netvoří (zkušební tržba nic neeviduje).
    if puvodni.prostredi = 'playground' and public.eet_jen_pripraveno(n) then
      return new;
    end if;
    v_prostredi := puvodni.prostredi;
    v_firma := puvodni.firma_id;
    v_druh := new.druh;
    v_puvodni_id := puvodni.id;
    v_castka := case when new.druh = 'storno' then -puvodni.celk_trzba else -new.castka end;
  else
    select s.firma_id, s.branch_id into v_firma, v_subjekt_branch
      from public.eet_subjekt(new.firma_id, new.ticket_id, new.invoice_id, v_branch) s;
    select * into n from public.eet_nastaveni x
     where x.service_id = new.service_id and x.firma_id is not distinct from v_firma
       and x.branch_id is not distinct from v_subjekt_branch;
    -- Naplánovaná ostrá evidence: jakmile čas nastal, poplatník se přepne tady
    -- (nečeká se na minutový tik), takže první platba po půlnoci je už ostrá.
    if n.id is not null and n.rezim = 'jobi' and n.prostredi = 'playground' and n.ostry_od is not null and n.ostry_od <= now() then
      n := public.eet_prepni_do_ostre(n.id, n.ostry_od);
    end if;
    if n.id is null or n.rezim <> 'jobi' or n.aktivni_od is null or new.created_at < n.aktivni_od then
      return new;
    end if;
    -- U ostré evidence rozhoduje skutečný čas platby: platba z doby před
    -- zapnutím, zapsaná až po něm (výpadek), do ostré EET nepatří.
    if n.prostredi = 'produkce' and n.ostry_od is not null and v_cas < n.ostry_od then
      return new;
    end if;
    if not public.eet_ma_evidovat(new.smer, new.druh, new.zpusob, new.kategorie, new.eet_evidovat, n.dysko_evidovat) then
      return new;
    end if;
    -- Zkušební režim s ostrým certifikátem: připraveno na ostrý provoz, do
    -- zapnutí se nic neposílá – tržba, kterou Playground nepřijme, nevzniká.
    if public.eet_jen_pripraveno(n) then
      return new;
    end if;
    v_prostredi := n.prostredi;
    v_druh := 'trzba';
    v_castka := new.castka;
  end if;

  insert into public.eet_trzby (
    service_id, nastaveni_id, firma_id, pohyb_id, pokladna_id, branch_id, ticket_id, invoice_id,
    druh, puvodni_id, prostredi, eic, id_jednotky, id_pokl, porad_cis, dat_trzby, dat_trzby_at, celk_trzba,
    stav, chyba_text
  ) values (
    new.service_id, n.id, v_firma, new.id, new.pokladna_id, v_branch, new.ticket_id, new.invoice_id,
    v_druh, v_puvodni_id, v_prostredi, coalesce(n.eic, 'CZ00000000'), public.eet_jednotka(n.id, v_branch),
    public.eet_id_pokl(new.pokladna_id), public.eet_dalsi_porad(n.id, new.created_at),
    public.eet_cas(coalesce(new.cas_platby, new.created_at)), date_trunc('second', coalesce(new.cas_platby, new.created_at)), round(v_castka, 2),
    case when n.eic is null then 'chyba' else 'ceka' end,
    case when n.eic is null then 'Firma nemá vyplněné EIČ.' end
  )
  on conflict (pohyb_id) do nothing;
  return new;
end;
$$;
revoke all on function public.eet_po_pohybu() from public, anon, authenticated;

-- Proti 20270120110000: prostředí se tu už nemění (viz hlavička).
create or replace function public.eet_nastaveni_uloz(
  p_service_id uuid,
  p_firma_id uuid,
  p_rezim text,
  p_prostredi text,
  p_eic text,
  p_externi_nazev text default null,
  p_dysko_evidovat boolean default true,
  p_branch_id uuid default null
)
returns public.eet_nastaveni
language plpgsql
security definer
set search_path = public
as $$
declare
  n public.eet_nastaveni;
  v_eic text := nullif(upper(regexp_replace(coalesce(p_eic, ''), '\s', '', 'g')), '');
begin
  if not public.pokladna_spravce(p_service_id) then
    raise exception 'EET nastavuje majitel nebo správce servisu.' using errcode = '42501';
  end if;
  if not public.servis_smi_pracovat(p_service_id) then
    raise exception 'Servis je vypnutý nebo mu skončil přístup.' using errcode = '42501';
  end if;
  if p_firma_id is not null and not exists (select 1 from public.firmy f where f.id = p_firma_id and f.service_id = p_service_id) then
    raise exception 'Firma nepatří tomuto servisu.' using errcode = '42501';
  end if;
  if p_branch_id is not null and (p_firma_id is not null or not exists (
       select 1 from public.branches b where b.id = p_branch_id and b.service_id = p_service_id and btrim(coalesce(b.ico, '')) <> '')) then
    raise exception 'Samostatně se EET nastavuje jen pobočce s vlastním IČO.' using errcode = '22023';
  end if;
  if p_rezim not in ('vypnuto', 'jobi', 'externi') or coalesce(p_prostredi, 'playground') not in ('playground', 'produkce') then
    raise exception 'Neplatný režim nebo prostředí EET.' using errcode = '22023';
  end if;
  if v_eic is not null and v_eic !~ '^CZ[0-9]{8,10}$' then
    raise exception 'EIČ musí mít tvar CZ a 8–10 číslic (obvykle DIČ).' using errcode = '22023';
  end if;
  if p_rezim = 'jobi' and v_eic is null then
    raise exception 'Pro evidenci v Jobi vyplňte EIČ firmy.' using errcode = '22023';
  end if;

  select * into n from public.eet_nastaveni
   where service_id = p_service_id and firma_id is not distinct from p_firma_id
     and branch_id is not distinct from p_branch_id for update;
  if n.id is null then
    insert into public.eet_nastaveni (service_id, firma_id, branch_id, rezim, prostredi, eic, aktivni_od, externi_nazev, dysko_evidovat, updated_by)
    values (p_service_id, p_firma_id, p_branch_id, p_rezim, 'playground', v_eic,
            case when p_rezim = 'jobi' then now() end,
            nullif(btrim(coalesce(p_externi_nazev, '')), ''), coalesce(p_dysko_evidovat, true), auth.uid())
    returning * into n;
    return n;
  end if;
  update public.eet_nastaveni
     set rezim = p_rezim,
         eic = v_eic,
         aktivni_od = case when p_rezim = 'jobi' then coalesce(case when rezim = 'jobi' then aktivni_od end, now()) end,
         -- Kdo přestane v Jobi evidovat, tomu se naplánované zapnutí ruší.
         ostry_od = case when p_rezim = 'jobi' then ostry_od end,
         externi_nazev = nullif(btrim(coalesce(p_externi_nazev, '')), ''),
         dysko_evidovat = coalesce(p_dysko_evidovat, true),
         updated_by = auth.uid()
   where id = n.id
  returning * into n;
  update public.eet_trzby t
     set eic = n.eic
   where t.nastaveni_id = n.id and t.prvni_odeslano_at is null and n.eic is not null
     and t.eic is distinct from n.eic and t.stav in ('ceka', 'chyba', 'chyba_docasna');
  return n;
end;
$$;

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron není k dispozici – naplánované zapnutí ostré EET provede první platba.';
    return;
  end if;
  create extension if not exists pg_cron;
  perform cron.unschedule('jobi-eet-ostry')
  where exists (select 1 from cron.job where jobname = 'jobi-eet-ostry');
  perform cron.schedule('jobi-eet-ostry', '* * * * *', 'SELECT public.eet_ostry_tick()');
exception
  when insufficient_privilege or undefined_table or undefined_function or undefined_object then
    raise notice 'pg_cron se nepodařilo nastavit (%). Tik eet_ostry_tick() naplánuj ručně.', sqlerrm;
end $$;
