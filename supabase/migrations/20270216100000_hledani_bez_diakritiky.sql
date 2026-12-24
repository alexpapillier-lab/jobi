-- Hledání v zakázkách a reklamacích bez ohledu na háčky a čárky
-- („dvorak“ najde „Dvořák“). Protějšek src/lib/bezDiakritiky.ts, shodu
-- s prohlížečem hlídá supabase/tests/zakazky_seznam_parita.sql.
--
-- ZÁMKY: jen funkce, žádná tabulka ani index. Práva zůstávají
-- (create or replace), mění se jen porovnání textu.

create or replace function public.bez_diakritiky(p text)
returns text
language sql
immutable
parallel safe
-- Bez `set search_path`, aby se funkce rozbalila do dotazu: používá jen
-- vestavěné funkce z pg_catalog.
as $$
  select lower(regexp_replace(normalize(p, NFD), '[\u0300-\u036f]', '', 'g'))
$$;

comment on function public.bez_diakritiky(text) is
  'Malá písmena bez háčků a čárek pro hledání (kopie src/lib/bezDiakritiky.ts).';
revoke all on function public.bez_diakritiky(text) from public, anon;
grant execute on function public.bez_diakritiky(text) to authenticated, service_role;

create or replace function public.zakazky_seznam_pravidla(
  p_service uuid,
  p_pobocka uuid,
  p_hledani text,
  p_znama text[],
  p_nahradni text,
  p_finalni text[],
  p_k_prevzeti text[],
  p_moje uuid,
  p_filtr_presunu boolean,
  p_hranice_terminu timestamptz
)
returns table (
  id uuid,
  created_at timestamptz,
  expected_completion_at timestamptz,
  st text,
  finalni boolean,
  presun boolean,
  skryta boolean,
  termin boolean,
  moje boolean,
  hledani boolean
)
language sql
stable
security invoker
-- Záměrně BEZ `set search_path`: funkce se SET se nedá rozbalit do
-- volajícího dotazu a planner by pro 100 000 zakázek nejdřív sestavil celý
-- mezivýsledek (měřeno: 0,7 s). Je SECURITY INVOKER a vše je kvalifikované
-- `public.` / vestavěné funkce z pg_catalog, takže search_path nic nemění.
as $$
  with q as (
    select public.bez_diakritiky(regexp_replace(coalesce(p_hledani, ''), '^\s+|\s+$', '', 'g')) as q
  ), q2 as (
    select q, regexp_replace(q, '\D', '', 'g') as qd from q
  ), z as (
    select t.*,
           case when t.status = any (p_znama) then t.status else p_nahradni end as st
      from public.tickets t
     where t.service_id = p_service
       and t.deleted_at is null
       -- Zakázky aktivní pobočky (filterByBranch): bez pobočky, přijaté na ní,
       -- nebo na ní fyzicky ležící.
       and (p_pobocka is null or t.branch_id is null or t.branch_id = p_pobocka or t.location_branch_id = p_pobocka)
  )
  select z.id,
         z.created_at,
         z.expected_completion_at,
         z.st,
         z.st = any (p_finalni) as finalni,
         -- umisteniZakazky(t).druh <> 'doma'
         ((z.transit_shipment_id is not null and (z.location_branch_id is not null or z.branch_id is not null))
           or (z.location_branch_id is not null and z.location_branch_id is distinct from z.branch_id)) as presun,
         -- skrytaMimoPobocku: filtr přesunů + vybraná pobočka + jeMimoPobocku
         (coalesce(p_filtr_presunu, false) and p_pobocka is not null
           and (z.branch_id is not null or z.location_branch_id is not null)
           and (z.transit_shipment_id is not null or coalesce(z.location_branch_id, z.branch_id) <> p_pobocka)) as skryta,
         -- hlasiTermin(stavTerminu(...)): termín před hranicí, ne koncový ani k převzetí
         (z.expected_completion_at is not null
           and not (z.st = any (p_finalni))
           and not (z.st = any (coalesce(p_k_prevzeti, '{}')))
           and z.expected_completion_at < p_hranice_terminu) as termin,
         (p_moje is not null and z.assigned_to = p_moje) as moje,
         -- odpovidaHledaniZakazky nad mapovaným řádkem (mapovani.ts):
         -- prázdné jméno = „Cloud Customer“, název = „Nová zakázka“, popis = „—“.
         -- case: bez hledání se pole vůbec nepřevádějí na malá písmena
         case when q2.q = '' then true else (
              strpos(public.bez_diakritiky(coalesce(z.code, '')), q2.q) > 0
           or strpos(public.bez_diakritiky(coalesce(nullif(z.customer_name, ''), 'Cloud Customer')), q2.q) > 0
           or strpos(public.bez_diakritiky(coalesce(z.customer_phone, '')), q2.q) > 0
           or (length(q2.qd) >= 3 and strpos(regexp_replace(coalesce(z.customer_phone, ''), '\D', '', 'g'), q2.qd) > 0)
           or strpos(public.bez_diakritiky(coalesce(nullif(z.title, ''), 'Nová zakázka')), q2.q) > 0
           -- jen device_serial: seznam device_imei nenačítá (SLOUPCE_SEZNAMU)
           or strpos(public.bez_diakritiky(coalesce(z.device_serial, '')), q2.q) > 0
           or strpos(public.bez_diakritiky(coalesce(nullif(z.notes, ''), '—')), q2.q) > 0
           or strpos(public.bez_diakritiky(coalesce(z.external_id, '')), q2.q) > 0
           -- vlastní pole zařízení (necitlivé hodnoty, plní trigger tickets_pole_zarizeni)
           or strpos(public.bez_diakritiky(coalesce(z.device_fields_hledani, '')), q2.q) > 0) end as hledani
    from z cross join q2
$$;

create or replace function public.zakazky_seznam_reklamace(
  p_service uuid,
  p_pobocka uuid,
  p_hledani text,
  p_znama text[],
  p_nahradni text,
  p_finalni text[]
)
returns table (id uuid, created_at timestamptz, st text, finalni boolean, hledani boolean)
language sql
stable
security invoker
-- Bez `set search_path` ze stejného důvodu jako zakazky_seznam_pravidla.
as $$
  with q as (
    select public.bez_diakritiky(regexp_replace(coalesce(p_hledani, ''), '^\s+|\s+$', '', 'g')) as q
  )
  select c.id,
         c.created_at,
         s.st,
         s.st = any (p_finalni),
         -- odpovidaHledaniReklamace: telefon bez mezer (bez převodu na malá)
         case when q.q = '' then true else (
              strpos(public.bez_diakritiky(coalesce(c.code, '')), q.q) > 0
           or strpos(public.bez_diakritiky(coalesce(c.customer_name, '')), q.q) > 0
           or strpos(regexp_replace(coalesce(c.customer_phone, ''), '\s', '', 'g'), regexp_replace(q.q, '\s', '', 'g')) > 0
           or strpos(public.bez_diakritiky(coalesce(c.device_serial, '')), q.q) > 0
           or strpos(public.bez_diakritiky(coalesce(c.device_label, '')), q.q) > 0
           or strpos(public.bez_diakritiky(coalesce(c.notes, '')), q.q) > 0) end
    from public.warranty_claims c
    cross join q
    cross join lateral (select case when c.status = any (p_znama) then c.status else p_nahradni end as st) s
   where c.service_id = p_service
     and (p_pobocka is null or c.branch_id is null or c.branch_id = p_pobocka)
$$;
