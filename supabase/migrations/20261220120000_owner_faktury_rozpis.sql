-- Owner 2.0, etapa 4 – rozpis předplatného na faktuře (tarif / pobočky / SMS / doplňky)
-- ============================================================================
--
-- PROČ: faktura za předplatné má jeden řádek „Předplatné Jobi …“ s celkovou
-- cenou. Ekonomika z něj nerozliší tarif a placené doplňkové moduly, takže
-- ziskovost podle složení je jen odhad z dnešního nastavení.
--
-- CO: jobi_faktury_rozpis – strojový rozpis řádku předplatného na složky
-- (tarif, pobočky navíc, SMS balíčky, každý placený doplněk, sleva/úprava).
-- Vzniká triggerem při vložení řádku faktury, ze složení platného pro tu
-- fakturu (čekající změna z faktury, jinak nastavení předplatného). Součet
-- složek se vždy rovná částce řádku – rozdíl (roční sleva, individuální cena)
-- je složka „uprava“.
--
-- ZÁMĚRNĚ NEMĚNÍ: vzhled ani obsah faktury pro zákazníka (pořád jeden řádek,
-- stejná částka, stejné PDF), vystavování, ceník, nároky. Rozdělit doplňky
-- do samostatných řádků na dokladu je změna fakturace – samostatné schválení
-- (návrh v docs/OWNER_2.md 6.5). Staré faktury se zpětně nerozepisují: jejich
-- složení v době vystavení neznáme (rozpis by byl odhad dneškem).
--
-- Bezpečnost vystavení: chyba rozpisu nikdy nezastaví vystavení faktury
-- (výjimka se zachytí, rozpis chybí = Ekonomika použije odhad jako dnes).
--
-- ROLLBACK:
--   drop trigger if exists jobi_faktury_rozpis on public.jobi_faktury_polozky;
--   drop function if exists public._jobi_faktury_rozpis();
--   drop table if exists public.jobi_faktury_rozpis;

create table if not exists public.jobi_faktury_rozpis (
  id bigint generated always as identity primary key,
  faktura_id uuid not null references public.jobi_faktury(id) on delete restrict,
  polozka_id uuid not null references public.jobi_faktury_polozky(id) on delete restrict,
  slozka text not null check (slozka in ('tarif', 'pobocky', 'sms', 'doplnek', 'uprava')),
  kod text,
  mnozstvi integer not null default 1,
  castka numeric(12,2) not null,
  unique (polozka_id, slozka, kod)
);
create index if not exists jobi_faktury_rozpis_faktura on public.jobi_faktury_rozpis (faktura_id);
comment on table public.jobi_faktury_rozpis is
  'Rozpis řádku předplatného faktury na tarif, pobočky, SMS, placené doplňky a úpravu (součet = částka řádku). Interní pro Ekonomiku, na dokladu se netiskne.';

alter table public.jobi_faktury_rozpis enable row level security;
drop policy if exists jobi_faktury_rozpis_root on public.jobi_faktury_rozpis;
create policy jobi_faktury_rozpis_root on public.jobi_faktury_rozpis for select to authenticated using (public.je_root_owner());
revoke all on public.jobi_faktury_rozpis from anon, authenticated;
grant select on public.jobi_faktury_rozpis to authenticated;

create or replace function public._jobi_faktury_rozpis() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  f public.jobi_faktury;
  n public.platby_nastaveni;
  v_tarif text; v_pob int; v_sms int; v_dop text[]; v_zdarma text[];
  v_mesicu int; v_soucet numeric := 0; v_c numeric; d text;
begin
  if new.druh <> 'predplatne' or new.castka <= 0 then return null; end if;
  begin
    select * into f from public.jobi_faktury where id = new.faktura_id;
    if f.service_id is null then return null; end if;
    select * into n from public.platby_nastaveni where service_id = f.service_id;
    if f.zmena is not null and f.zmena ? 'tarif' then
      v_tarif := f.zmena ->> 'tarif';
      v_pob := coalesce((f.zmena ->> 'pobocky')::int, 0);
      v_sms := coalesce((f.zmena ->> 'sms')::int, 0);
      v_dop := public.jobi_doplnky_normalizuj(v_tarif, coalesce(array(select jsonb_array_elements_text(f.zmena -> 'doplnky')), '{}'));
    else
      v_tarif := coalesce(f.tarif, n.tarif);
      v_pob := coalesce(n.pobocky_navic, 0); v_sms := coalesce(n.sms_balicky, 0);
      v_dop := public.jobi_doplnky_normalizuj(v_tarif, n.doplnky);
    end if;
    if v_tarif is null then return null; end if;   -- individuální cena bez tarifu: nic k rozpisu
    v_zdarma := coalesce(n.doplnky_zdarma, '{}');
    -- Množství řádku = počet měsíců (1 nebo 12); u ročního řádku je mesicu na faktuře.
    v_mesicu := greatest(coalesce(f.mesicu, 1), 1) * greatest(new.mnozstvi, 1)::int;

    v_c := public.jobi_tarif_cena(v_tarif, 0, 0) * v_mesicu;
    insert into public.jobi_faktury_rozpis (faktura_id, polozka_id, slozka, kod, castka) values (f.id, new.id, 'tarif', v_tarif, v_c);
    v_soucet := v_soucet + v_c;
    if v_pob > 0 then
      v_c := (public.jobi_tarif_cena(v_tarif, v_pob, 0) - public.jobi_tarif_cena(v_tarif, 0, 0)) * v_mesicu;
      insert into public.jobi_faktury_rozpis (faktura_id, polozka_id, slozka, kod, mnozstvi, castka) values (f.id, new.id, 'pobocky', null, v_pob, v_c);
      v_soucet := v_soucet + v_c;
    end if;
    if v_sms > 0 then
      v_c := (public.jobi_tarif_cena(v_tarif, 0, v_sms) - public.jobi_tarif_cena(v_tarif, 0, 0)) * v_mesicu;
      insert into public.jobi_faktury_rozpis (faktura_id, polozka_id, slozka, kod, mnozstvi, castka) values (f.id, new.id, 'sms', null, v_sms, v_c);
      v_soucet := v_soucet + v_c;
    end if;
    foreach d in array coalesce(v_dop, '{}') loop
      continue when d = any (v_zdarma);
      v_c := public.jobi_doplnek_cena(d) * v_mesicu;
      insert into public.jobi_faktury_rozpis (faktura_id, polozka_id, slozka, kod, castka) values (f.id, new.id, 'doplnek', d, v_c);
      v_soucet := v_soucet + v_c;
    end loop;
    if new.castka <> v_soucet then
      insert into public.jobi_faktury_rozpis (faktura_id, polozka_id, slozka, kod, castka) values (f.id, new.id, 'uprava', null, new.castka - v_soucet);
    end if;
  exception when others then
    raise warning 'Rozpis faktury % se nevytvořil: %', new.faktura_id, sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists jobi_faktury_rozpis on public.jobi_faktury_polozky;
create trigger jobi_faktury_rozpis after insert on public.jobi_faktury_polozky
  for each row execute function public._jobi_faktury_rozpis();
