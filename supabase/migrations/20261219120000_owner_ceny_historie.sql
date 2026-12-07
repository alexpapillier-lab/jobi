-- Owner 2.0, etapa 4 – historie cen předplatného
-- ============================================================================
--
-- PROČ: platby_nastaveni drží jen aktuální cenu. Změna ceny nebo tarifu
-- přepíše minulost, takže MRR minulých měsíců, nové / rozšířené / snížené /
-- ukončené MRR ani ziskovost za minulé období nejde spočítat bez použití
-- dnešní ceny (to zadání zakazuje).
--
-- CO: platby_ceny – snímek ceny a složení předplatného při každé změně
-- (trigger na platby_nastaveni). Při spuštění migrace se uloží výchozí snímek
-- se zdrojem „zavedeni“ a časem spuštění: historie začíná tímto okamžikem,
-- minulé měsíce zůstávají „nedostupné“ (nic se nedopočítává dnešní cenou).
-- Existující data se nemění.
--
-- ROLLBACK:
--   drop trigger if exists platby_ceny_snimek on public.platby_nastaveni;
--   drop function if exists public._platby_ceny_snimek();
--   drop table if exists public.platby_ceny;

create table if not exists public.platby_ceny (
  id bigint generated always as identity primary key,
  service_id uuid not null references public.services(id) on delete cascade,
  platne_od timestamptz not null default now(),
  zdroj text not null check (zdroj in ('zavedeni', 'zmena', 'novy')),
  cena_mesicne numeric not null,
  tarif text,
  rocne boolean,
  pobocky_navic integer,
  sms_balicky integer,
  doplnky text[],
  doplnky_zdarma text[],
  aktivni boolean,
  rezim text,
  objednano_at timestamptz,
  zruseno_k date,
  kdo uuid
);
create index if not exists platby_ceny_servis on public.platby_ceny (service_id, platne_od desc);
comment on table public.platby_ceny is 'Historie ceny a složení předplatného (snímek při každé změně). Před prvním snímkem historie neexistuje.';

create or replace function public._platby_ceny_snimek() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.cena_mesicne is not distinct from old.cena_mesicne and new.tarif is not distinct from old.tarif
     and new.rocne is not distinct from old.rocne and new.pobocky_navic is not distinct from old.pobocky_navic
     and new.sms_balicky is not distinct from old.sms_balicky and new.doplnky is not distinct from old.doplnky
     and new.doplnky_zdarma is not distinct from old.doplnky_zdarma and new.aktivni is not distinct from old.aktivni
     and new.rezim is not distinct from old.rezim and new.zruseno_k is not distinct from old.zruseno_k
     and new.objednano_at is not distinct from old.objednano_at then
    return null;
  end if;
  insert into public.platby_ceny (service_id, zdroj, cena_mesicne, tarif, rocne, pobocky_navic, sms_balicky, doplnky, doplnky_zdarma, aktivni, rezim, objednano_at, zruseno_k, kdo)
  values (new.service_id, case when tg_op = 'INSERT' then 'novy' else 'zmena' end, new.cena_mesicne, new.tarif, new.rocne, new.pobocky_navic, new.sms_balicky,
          new.doplnky, new.doplnky_zdarma, new.aktivni, new.rezim, new.objednano_at, new.zruseno_k, auth.uid());
  return null;
end $$;
drop trigger if exists platby_ceny_snimek on public.platby_nastaveni;
create trigger platby_ceny_snimek after insert or update on public.platby_nastaveni for each row execute function public._platby_ceny_snimek();

-- Výchozí snímek: stav v okamžiku zavedení historie (ne zpětně).
insert into public.platby_ceny (service_id, platne_od, zdroj, cena_mesicne, tarif, rocne, pobocky_navic, sms_balicky, doplnky, doplnky_zdarma, aktivni, rezim, objednano_at, zruseno_k)
select service_id, now(), 'zavedeni', cena_mesicne, tarif, rocne, pobocky_navic, sms_balicky, doplnky, doplnky_zdarma, aktivni, rezim, objednano_at, zruseno_k
  from public.platby_nastaveni
 where not exists (select 1 from public.platby_ceny c where c.service_id = platby_nastaveni.service_id);

alter table public.platby_ceny enable row level security;
drop policy if exists platby_ceny_root on public.platby_ceny;
create policy platby_ceny_root on public.platby_ceny for select to authenticated using (public.je_root_owner());
revoke all on public.platby_ceny from anon, authenticated;
grant select on public.platby_ceny to authenticated;
