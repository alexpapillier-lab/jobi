-- EET: zkušební režim s ostrým certifikátem netvoří tržby
-- ============================================================================
--
-- Zkušební prostředí finanční správy (Playground) přijímá jen veřejné testovací
-- certifikáty. Poplatník, který už má nahraný ostrý certifikát z DIS+, ale
-- ještě nemá zapnutou ostrou evidenci (prostredi = 'playground'), by při každé
-- platbě dostal tržbu, kterou nejde odeslat: skončila by jako chyba v „EET
-- k řešení“ a obsluha by řešila něco, co řešit nejde.
--
-- Nově je takový poplatník „připravený na ostrý provoz“ a do zapnutí se nic
-- neposílá:
--   * platba tržbu EET nezakládá (pohyb v pokladně se zapíše jako vždy),
--   * storno / vratka dřívější zkušební tržby se taky nezakládá,
--   * nahrání ostrého certifikátu čekající zkušební tržby zruší (dřív je
--     znovu zařadilo do fronty).
-- Zkušební provoz s testovacím certifikátem i ostrý provoz jsou beze změny.
-- Poplatník ve zkušebním režimu úplně bez certifikátu taky: tržba čeká, dokud
-- certifikát nenahraje.
--
-- ZMĚNA EXISTUJÍCÍCH ŘÁDKŮ: neodeslané nebo nepotvrzené zkušební tržby
-- (prostredi = 'playground', stav čeká / odesílá se / chyba) poplatníků
-- s ostrým certifikátem ve zkušebním režimu se označí jako „zruseno“
-- s důvodem. Zkušební tržba nic neeviduje, takže se tím nic neztrácí.
-- Potvrzené a ostré tržby se nemění, nic se nemaže.

-- Veřejná testovací EIČ Playgroundu (zrcadlo TESTOVACI_EIC v _shared/eetOdeslani.ts).
create or replace function public.eet_testovaci_eic(p_cn text)
returns boolean
language sql
immutable
as $$ select coalesce(p_cn in ('CZ00000019', 'CZ683555118', 'CZ8551015704'), false) $$;

-- Poplatník ve zkušebním režimu s ostrým certifikátem: připraveno, nic se neposílá.
create or replace function public.eet_jen_pripraveno(n public.eet_nastaveni)
returns boolean
language sql
immutable
as $$ select coalesce(n.prostredi = 'playground' and n.cert_cn is not null and not public.eet_testovaci_eic(n.cert_cn), false) $$;
revoke all on function public.eet_jen_pripraveno(public.eet_nastaveni) from public, anon, authenticated;

-- Zruší nepotvrzené zkušební tržby poplatníků, kteří jsou „jen připravení“.
create or replace function public.eet_zrus_zkusebni_neodeslane(p_nastaveni_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_n integer;
begin
  update public.eet_trzby t
     set stav = 'zruseno', zamek_do = null,
         zruseno_duvod = 'Zkušební tržba – poplatník má ostrý certifikát a zkušební prostředí ho nepřijímá. Nic se neeviduje.'
    from public.eet_nastaveni n
   where n.id = t.nastaveni_id
     and (p_nastaveni_id is null or n.id = p_nastaveni_id)
     and public.eet_jen_pripraveno(n)
     and t.prostredi = 'playground'
     and t.stav in ('ceka', 'odesila', 'chyba', 'chyba_docasna');
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.eet_zrus_zkusebni_neodeslane(uuid) from public, anon, authenticated;

-- Proti 20270123100000 přibyly jen dvě podmínky s eet_jen_pripraveno.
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
    if n.id is null or n.rezim <> 'jobi' or n.aktivni_od is null or new.created_at < n.aktivni_od then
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

-- Proti 20270212100000 přibylo jen zrušení zkušebních tržeb po nahrání ostrého certifikátu.
create or replace function public.eet_uloz_certifikat(
  p_nastaveni_id uuid,
  p_sifra text,
  p_cn text,
  p_platny_od timestamptz,
  p_platny_do timestamptz,
  p_otisk text,
  p_user_id uuid,
  p_eic text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  n public.eet_nastaveni;
begin
  select * into n from public.eet_nastaveni where id = p_nastaveni_id for update;
  if n.id is null then
    raise exception 'Nastavení EET nenalezeno.' using errcode = 'P0002';
  end if;
  if p_sifra is null then
    delete from public.eet_certifikaty where nastaveni_id = n.id;
    update public.eet_nastaveni
       set cert_cn = null, cert_platny_od = null, cert_platny_do = null, cert_otisk = null,
           cert_nahran_at = null, cert_nahral = p_user_id
     where id = n.id;
    return;
  end if;
  if p_eic is not null and p_eic !~ '^CZ[0-9]{8,10}$' then
    raise exception 'EIČ musí mít tvar CZ a 8–10 číslic (obvykle DIČ).' using errcode = '22023';
  end if;
  insert into public.eet_certifikaty (nastaveni_id, service_id, sifra)
  values (n.id, n.service_id, p_sifra)
  on conflict (nastaveni_id) do update set sifra = excluded.sifra, created_at = now();
  update public.eet_nastaveni
     set cert_cn = p_cn, cert_platny_od = p_platny_od, cert_platny_do = p_platny_do, cert_otisk = p_otisk,
         cert_nahran_at = now(), cert_nahral = p_user_id,
         eic = coalesce(p_eic, eic)
   where id = n.id;
  -- Neodeslané tržby převezmou nové EIČ (stejně jako při uložení nastavení).
  if p_eic is not null and p_eic is distinct from n.eic then
    update public.eet_trzby t
       set eic = p_eic
     where t.nastaveni_id = n.id and t.prvni_odeslano_at is null
       and t.eic is distinct from p_eic and t.stav in ('ceka', 'chyba', 'chyba_docasna');
  end if;
  -- Ostrý certifikát ve zkušebním režimu: čekající zkušební tržby by Playground
  -- odmítl – zruší se, místo aby se znovu zařadily.
  select * into n from public.eet_nastaveni where id = p_nastaveni_id;
  if public.eet_jen_pripraveno(n) then
    perform public.eet_zrus_zkusebni_neodeslane(n.id);
    return;
  end if;
  -- Chyby kvůli chybějícímu / špatnému certifikátu se znovu zařadí.
  update public.eet_trzby
     set stav = 'ceka', dalsi_pokus_at = now()
   where nastaveni_id = n.id and stav = 'chyba' and (chyba_kod = 4 or chyba_text ~* 'certifik');
end;
$$;
revoke all on function public.eet_uloz_certifikat(uuid, text, text, timestamptz, timestamptz, text, uuid, text) from public, anon, authenticated;
grant execute on function public.eet_uloz_certifikat(uuid, text, text, timestamptz, timestamptz, text, uuid, text) to service_role;

select public.eet_zrus_zkusebni_neodeslane();
