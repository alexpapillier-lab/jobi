-- Rezervace „Kdykoliv během otevírací doby“
-- ============================================================================
--
-- Zákazník ve formuláři vybere den a u času nechá „Kdykoliv během otevírací
-- doby“. Do preferred_at se ukládal čas otevření a servis ho četl jako
-- skutečný („přijde v 9:00“). Volba má teď vlastní sloupec; preferred_at
-- zůstává beze změny (den návštěvy, čas otevření), takže starší aplikace,
-- hledání podle dne i připomínky fungují jako dosud.
--
-- Staré rezervace se nemění: čas otevření si zákazník mohl vybrat i schválně
-- a z uložených dat se to nepozná.
--
-- Trigger: starší verze aplikace o sloupci neví a při přesunu zapíše jen nový
-- preferred_at. Bez triggeru by u konkrétního času dál svítilo „kdykoliv“.
--
-- Bezpečné za běhu: konstantní výchozí hodnota (jen změna katalogu).
--
-- ROLLBACK (migrace vpřed s tímto obsahem, až po vrácení funkcí a webu, které
-- sloupec čtou):
--   drop trigger if exists bookings_kdykoliv on public.bookings;
--   drop function if exists public.bookings_kdykoliv();
--   alter table public.bookings drop column if exists preferred_kdykoliv;

set local lock_timeout = '3s';

alter table public.bookings
  add column if not exists preferred_kdykoliv boolean not null default false;

comment on column public.bookings.preferred_kdykoliv is
  'Zákazník zvolil „Kdykoliv během otevírací doby“: platí jen den z preferred_at, čas v něm (začátek otevírací doby) není skutečný termín.';

create or replace function public.bookings_kdykoliv()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.preferred_kdykoliv := false;
  return new;
end;
$$;
revoke all on function public.bookings_kdykoliv() from public, anon, authenticated;

drop trigger if exists bookings_kdykoliv on public.bookings;
create trigger bookings_kdykoliv
  before update on public.bookings
  for each row
  when (old.preferred_kdykoliv and new.preferred_at is distinct from old.preferred_at)
  execute function public.bookings_kdykoliv();
