-- Owner 2.0, etapa 4 – doložený příjem provize
-- ============================================================================
--
-- PROČ: provize_vyuctovani.vyplaceno_at je ruční přepínač (nastaví se dnešní
-- datum, jde i hromadně „vše jako vyplacené“). Není vázaný na žádnou přijatou
-- platbu, takže není důkazem, že peníze přišly, ani neříká kdy. Ekonomika
-- počítá provizi do skutečně přijatých příjmů jen s dokladem o přijetí.
--
-- CO: provize_prijmy – přijetí peněz k vyúčtování (datum přijetí, částka,
-- způsob, případně faktura Jobi, přes kterou provize přišla). Víc řádků
-- k jednomu vyúčtování = částečné přijetí. Zrušení = zruseno_at + důvod,
-- žádné mazání. Existující tabulky provizí, historická data ani sazby se
-- NEMĚNÍ (vyplaceno_at zůstává, jak je).
--
-- Dvojí započtení: příjem se zdrojem „faktura“ je už v tržbách z faktury –
-- Ekonomika ho z řádku faktur odečte a ukáže jen jednou jako provizi.
--
-- ROLLBACK: drop table if exists public.provize_prijmy;

create table if not exists public.provize_prijmy (
  id uuid primary key default gen_random_uuid(),
  vyuctovani_id bigint not null references public.provize_vyuctovani(id) on delete restrict,
  prijato date not null,
  castka numeric(12,2) not null check (castka > 0),
  zdroj text not null check (zdroj in ('ucet', 'hotove', 'faktura')),
  faktura_id uuid references public.jobi_faktury(id) on delete restrict,
  klic text unique check (klic is null or length(klic) between 8 and 100),
  poznamka text check (poznamka is null or length(poznamka) <= 1000),
  zruseno_at timestamptz,
  zruseno_duvod text check (zruseno_duvod is null or length(zruseno_duvod) <= 500),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  check (zdroj <> 'faktura' or faktura_id is not null),
  check (zruseno_at is null or zruseno_duvod is not null)
);
create index if not exists provize_prijmy_vyuctovani on public.provize_prijmy (vyuctovani_id) where zruseno_at is null;
comment on table public.provize_prijmy is 'Doložené přijetí provize k vyúčtování (jen majitel aplikace). vyplaceno_at ve vyúčtování příjmem není.';

alter table public.provize_prijmy enable row level security;
drop policy if exists provize_prijmy_root on public.provize_prijmy;
create policy provize_prijmy_root on public.provize_prijmy for all to authenticated
  using (public.je_root_owner()) with check (public.je_root_owner());
revoke all on public.provize_prijmy from anon;
revoke delete, truncate on public.provize_prijmy from authenticated;
grant select, insert, update on public.provize_prijmy to authenticated;

-- Změnit jde jen zrušení (zruseno_at + důvod); částka, datum a vazba se po zápisu nemění.
create or replace function public._provize_prijmy_zmena() returns trigger language plpgsql set search_path = public as $$
begin
  if new.vyuctovani_id is distinct from old.vyuctovani_id or new.prijato is distinct from old.prijato or new.castka is distinct from old.castka
     or new.zdroj is distinct from old.zdroj or new.faktura_id is distinct from old.faktura_id or new.klic is distinct from old.klic then
    raise exception 'Přijatou provizi nejde přepsat – zrušte záznam s důvodem a zapište nový.' using errcode = '22023';
  end if;
  if old.zruseno_at is not null and new.zruseno_at is distinct from old.zruseno_at then
    raise exception 'Zrušený záznam už nejde obnovit.' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists provize_prijmy_zmena on public.provize_prijmy;
create trigger provize_prijmy_zmena before update on public.provize_prijmy for each row execute function public._provize_prijmy_zmena();
