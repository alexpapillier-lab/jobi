-- EET: EIČ se doplní z certifikátu
-- ============================================================================
--
-- Pokladní certifikát z DIS+ nese EIČ poplatníka (CN). Dosud se EIČ muselo
-- zadat ručně ještě před nahráním certifikátu. Nově ho při nahrání doplní
-- edge funkce `eet` – funkce eet_uloz_certifikat proto dostává nepovinný
-- parametr p_eic (null = EIČ neměnit).
--
-- Existující řádky se nemění. Stará verze edge funkce (volá bez p_eic)
-- funguje dál, proto migrace před nasazením funkce.

drop function if exists public.eet_uloz_certifikat(uuid, text, text, timestamptz, timestamptz, text, uuid);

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
  -- Chyby kvůli chybějícímu / špatnému certifikátu se znovu zařadí.
  update public.eet_trzby
     set stav = 'ceka', dalsi_pokus_at = now()
   where nastaveni_id = n.id and stav = 'chyba' and (chyba_kod = 4 or chyba_text ~* 'certifik');
end;
$$;
revoke all on function public.eet_uloz_certifikat(uuid, text, text, timestamptz, timestamptz, text, uuid, text) from public, anon, authenticated;
grant execute on function public.eet_uloz_certifikat(uuid, text, text, timestamptz, timestamptz, text, uuid, text) to service_role;
