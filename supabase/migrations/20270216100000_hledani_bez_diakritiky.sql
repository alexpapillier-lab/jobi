-- Hledání v zakázkách a reklamacích bez ohledu na háčky a čárky
-- („dvorak“ najde „Dvořák“) a po slovech („novak iphone“). Protějšek src/lib/bezDiakritiky.ts, shodu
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

-- Slova, která stačí najít každé zvlášť („novak iphone“). Null = jen celý text:
-- jedno slovo, nebo dotaz bez písmen (telefon „777 123 456“). slovaHledani().
create or replace function public.hledani_slova(q text)
returns text[]
language sql
immutable
parallel safe
as $$
  select case when q ~ '[a-z]' and q ~ '\S\s+\S' then regexp_split_to_array(btrim(q), '\s+') end
$$;

-- Zakázka: celý text, nebo každé slovo v kterémkoli poli; telefon i po číslicích.
create or replace function public.hledani_odpovida(q text, pole text, tel text, qd text)
returns boolean
language sql
immutable
parallel safe
as $$
  select q = ''
      or strpos(pole, q) > 0
      or (length(qd) >= 3 and strpos(tel, qd) > 0)
      or coalesce((
           select bool_and(strpos(pole, w) > 0
                    or (length(regexp_replace(w, '\D', '', 'g')) >= 3 and strpos(tel, regexp_replace(w, '\D', '', 'g')) > 0))
             from unnest(public.hledani_slova(q)) w), false)
$$;

-- Reklamace: telefon se porovnává bez mezer.
create or replace function public.hledani_odpovida_reklamace(q text, pole text, tel text)
returns boolean
language sql
immutable
parallel safe
as $$
  select q = ''
      or strpos(pole, q) > 0
      or strpos(tel, regexp_replace(q, '\s', '', 'g')) > 0
      or coalesce((
           select bool_and(strpos(pole, w) > 0 or strpos(tel, w) > 0)
             from unnest(public.hledani_slova(q)) w), false)
$$;

revoke all on function public.hledani_slova(text) from public, anon;
revoke all on function public.hledani_odpovida(text, text, text, text) from public, anon;
revoke all on function public.hledani_odpovida_reklamace(text, text, text) from public, anon;
grant execute on function public.hledani_slova(text) to authenticated, service_role;
grant execute on function public.hledani_odpovida(text, text, text, text) to authenticated, service_role;
grant execute on function public.hledani_odpovida_reklamace(text, text, text) to authenticated, service_role;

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
         public.hledani_odpovida(q2.q, h.pole, h.tel, q2.qd) as hledani
    from z cross join q2
    -- Prohledávaný text složený jednou na řádek; pole dělí konec řádku, který v dotazu být nemůže.
    cross join lateral (
      select case when q2.q = '' then '' else public.bez_diakritiky(concat_ws(E'\n',
               z.code,
               coalesce(nullif(z.customer_name, ''), 'Cloud Customer'),
               z.customer_phone,
               coalesce(nullif(z.title, ''), 'Nová zakázka'),
               -- jen device_serial: seznam device_imei nenačítá (SLOUPCE_SEZNAMU)
               z.device_serial,
               coalesce(nullif(z.notes, ''), '—'),
               z.external_id,
               -- vlastní pole zařízení (necitlivé hodnoty, plní trigger tickets_pole_zarizeni)
               z.device_fields_hledani)) end as pole,
             case when q2.q = '' then '' else regexp_replace(coalesce(z.customer_phone, ''), '\D', '', 'g') end as tel
    ) h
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
         public.hledani_odpovida_reklamace(q.q, h.pole, h.tel)
    from public.warranty_claims c
    cross join q
    cross join lateral (select case when c.status = any (p_znama) then c.status else p_nahradni end as st) s
    cross join lateral (
      select case when q.q = '' then '' else public.bez_diakritiky(concat_ws(E'\n', c.code, c.customer_name, c.device_serial, c.device_label, c.notes)) end as pole,
             case when q.q = '' then '' else regexp_replace(coalesce(c.customer_phone, ''), '\s', '', 'g') end as tel
    ) h
   where c.service_id = p_service
     and (p_pobocka is null or c.branch_id is null or c.branch_id = p_pobocka)
$$;
