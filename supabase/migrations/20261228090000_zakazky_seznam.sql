-- ════════════════════════════════════════════════════════════════════════
-- Seznam zakázek po stránkách na serveru (docs/NAVRH_SERVEROVE_STRANKOVANI.md)
-- ════════════════════════════════════════════════════════════════════════
--
-- Dnes prohlížeč stahuje CELÝ seznam (10 000 zakázek ≈ 8,7 MB, 50 000 ≈
-- 43 MB) a hledá, filtruje, počítá i stránkuje v paměti. Tyto dvě funkce
-- dělají totéž na serveru a vrací jen jednu stránku a počty:
--
--   zakazky_seznam(…)  → stránka řádků (zakázky, případně promíchané
--                        reklamace) + celkový počet odpovídajících
--   zakazky_pocty(…)   → počty v záložkách a v nabídce stavů
--
-- PRAVIDLA JSOU KOPIÍ src/pages/Orders/pravidlaSeznamu.ts (+ mapování řádku
-- v src/pages/Orders/mapovani.ts) – shodu hlídá test parity
-- (supabase/tests/zakazky_seznam_parita.sql, generovaný z vitest). Klient
-- posílá to, co zná jen on: známé a finální stavy, náhradní stav, stavy
-- „k převzetí“ a hranici záložky Termíny (půlnoc v jeho časovém pásmu).
--
-- BEZPEČNOST: SECURITY INVOKER – čte se pod RLS přihlášeného (servis,
-- pobočka, vypnutý servis), stejně jako dnešní `select` z klienta.
--
-- ZÁMKY: migrace vytváří funkce a jednu novou tabulku (přepínač níže, bez
-- cizího klíče). Na existující tabulky ani indexy nesahá (řazení pokrývá
-- idx_tickets_service_deleted_at), žádný zámek existující tabulky, žádné
-- riziko jako u nasazení 20261213090000.
--
-- PŘEPÍNAČ: public.serverove_strankovani – režim pro jednotlivý servis
-- (vypnuto / stin / zapnuto), výchozí = žádný řádek = vypnuto. Mění ho JEN
-- majitel aplikace v Owner panelu přes nastav_serverove_strankovani();
-- servis ani jeho admin do tabulky zapsat nemůže (žádná zápisová politika,
-- RPC kontroluje je_root_owner). Členové servisu režim jen čtou – aplikace
-- podle něj volí cestu. Vypnutí platí hned (realtime) a nic se neztratí:
-- seznam jen čte.

-- Společná část obou funkcí: zakázky servisu (a pobočky) s vyhodnocenými
-- pravidly. Inline SQL funkce – planner ji rozbalí do volajícího dotazu.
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
    select lower(regexp_replace(coalesce(p_hledani, ''), '^\s+|\s+$', '', 'g')) as q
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
              strpos(lower(coalesce(z.code, '')), q2.q) > 0
           or strpos(lower(coalesce(nullif(z.customer_name, ''), 'Cloud Customer')), q2.q) > 0
           or strpos(lower(coalesce(z.customer_phone, '')), q2.q) > 0
           or (length(q2.qd) >= 3 and strpos(regexp_replace(coalesce(z.customer_phone, ''), '\D', '', 'g'), q2.qd) > 0)
           or strpos(lower(coalesce(nullif(z.title, ''), 'Nová zakázka')), q2.q) > 0
           -- jen device_serial: seznam device_imei nenačítá (SLOUPCE_SEZNAMU)
           or strpos(lower(coalesce(z.device_serial, '')), q2.q) > 0
           or strpos(lower(coalesce(nullif(z.notes, ''), '—')), q2.q) > 0
           or strpos(lower(coalesce(z.external_id, '')), q2.q) > 0
           -- vlastní pole zařízení (necitlivé hodnoty, plní trigger tickets_pole_zarizeni)
           or strpos(lower(coalesce(z.device_fields_hledani, '')), q2.q) > 0) end as hledani
    from z cross join q2
$$;

comment on function public.zakazky_seznam_pravidla(uuid, uuid, text, text[], text, text[], text[], uuid, boolean, timestamptz) is
  'Pravidla seznamu zakázek (kopie src/pages/Orders/pravidlaSeznamu.ts). Pomocná pro zakazky_seznam a zakazky_pocty; RLS přihlášeného.';

-- Reklamace servisu (a pobočky) s vyhodnocenými pravidly.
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
    select lower(regexp_replace(coalesce(p_hledani, ''), '^\s+|\s+$', '', 'g')) as q
  )
  select c.id,
         c.created_at,
         s.st,
         s.st = any (p_finalni),
         -- odpovidaHledaniReklamace: telefon bez mezer (bez převodu na malá)
         case when q.q = '' then true else (
              strpos(lower(coalesce(c.code, '')), q.q) > 0
           or strpos(lower(coalesce(c.customer_name, '')), q.q) > 0
           or strpos(regexp_replace(coalesce(c.customer_phone, ''), '\s', '', 'g'), regexp_replace(q.q, '\s', '', 'g')) > 0
           or strpos(lower(coalesce(c.device_serial, '')), q.q) > 0
           or strpos(lower(coalesce(c.device_label, '')), q.q) > 0
           or strpos(lower(coalesce(c.notes, '')), q.q) > 0) end
    from public.warranty_claims c
    cross join q
    cross join lateral (select case when c.status = any (p_znama) then c.status else p_nahradni end as st) s
   where c.service_id = p_service
     and (p_pobocka is null or c.branch_id is null or c.branch_id = p_pobocka)
$$;

comment on function public.zakazky_seznam_reklamace(uuid, uuid, text, text[], text, text[]) is
  'Reklamace pro seznam zakázek (kopie pravidel z pravidlaSeznamu.ts). Pomocná; RLS přihlášeného.';

/*
  Stránka seznamu.
    p_skupina   all | active | final | moje | presun | termin | reklamace
    p_stav      filtr podle stavu (null = všechny)
    p_s_reklamacemi        míchat reklamace do Vše a Dokončené (nastavení)
    p_reklamace_podskupina all | active | final (záložka Reklamace)
  Řazení jako dnes: od nejnovější (při shodě zakázka před reklamací, pak id);
  Termíny od nejdřívějšího termínu, při shodě starší přijetí, pak id.
  Stránkování offsetem – zachová čísla stránek; `celkem` = počet odpovídajících.
*/
create or replace function public.zakazky_seznam(
  p_service uuid,
  p_pobocka uuid,
  p_skupina text,
  p_stav text,
  p_hledani text,
  p_znama text[],
  p_nahradni text,
  p_finalni text[],
  p_k_prevzeti text[],
  p_moje uuid,
  p_filtr_presunu boolean,
  p_hranice_terminu timestamptz,
  p_s_reklamacemi boolean,
  p_reklamace_podskupina text,
  p_offset int,
  p_limit int
)
returns table (typ text, id uuid, radek jsonb, celkem bigint)
language sql
stable
security invoker
set search_path = public
as $$
  with hledam as (
    select regexp_replace(coalesce(p_hledani, ''), '^\s+|\s+$', '', 'g') <> '' as h
  ), zak as (
    select 'ticket'::text as typ, r.id, r.created_at, r.expected_completion_at
      from public.zakazky_seznam_pravidla(p_service, p_pobocka, p_hledani, p_znama, p_nahradni, p_finalni,
                                          p_k_prevzeti, p_moje, p_filtr_presunu, p_hranice_terminu) r
      cross join hledam
     where p_skupina <> 'reklamace'
       and r.hledani
       and (p_stav is null or r.st = p_stav)
       -- patriDoSkupiny
       and (p_skupina in ('presun', 'all') or hledam.h or not r.skryta)
       and case p_skupina
             when 'all' then true
             when 'final' then r.finalni
             when 'moje' then r.moje and not r.finalni
             when 'presun' then r.presun
             when 'termin' then r.termin
             else not r.finalni
           end
  ), rek as (
    select 'claim'::text as typ, c.id, c.created_at, null::timestamptz as expected_completion_at
      from public.zakazky_seznam_reklamace(p_service, p_pobocka, p_hledani, p_znama, p_nahradni, p_finalni) c
     where c.hledani
       and (
         -- záložka Reklamace (bez filtru stavu, jako dnes)
         (p_skupina = 'reklamace'
           and (coalesce(p_reklamace_podskupina, 'all') = 'all'
             or (p_reklamace_podskupina = 'final' and c.finalni)
             or (p_reklamace_podskupina = 'active' and not c.finalni)))
         -- míchání do Vše a Dokončené
         or (coalesce(p_s_reklamacemi, false) and p_skupina in ('all', 'final')
           and (p_stav is null or c.st = p_stav)
           and (p_skupina = 'all' or c.finalni))
       )
  ), vse as (
    select * from zak union all select * from rek
  ), stranka as (
    select v.typ, v.id, count(*) over () as celkem,
           row_number() over (order by
             case when p_skupina = 'termin' then v.expected_completion_at end asc,
             case when p_skupina = 'termin' then v.created_at end asc,
             -- při shodě termínu i přijetí zůstává pořadí od nejnovějších (stabilní řazení v prohlížeči)
             v.created_at desc,
             (v.typ = 'ticket') desc,
             v.id desc) as poradi
      from vse v
     order by poradi
    offset greatest(coalesce(p_offset, 0), 0)
     limit least(greatest(coalesce(p_limit, 50), 1), 500)
  )
  -- Řádek (sloupce SLOUPCE_SEZNAMU – hlídá serverovySeznam.test.ts) se sestaví jen pro stránku, ne pro
  -- všechny odpovídající – to byla polovina času u 100 000 zakázek.
  select s.typ, s.id,
         case when s.typ = 'ticket' then (
           select jsonb_build_object(
             'id', t.id, 'service_id', t.service_id, 'code', t.code, 'title', t.title, 'status', t.status,
             'notes', t.notes, 'customer_name', t.customer_name, 'customer_phone', t.customer_phone,
             'device_serial', t.device_serial, 'external_id', t.external_id,
             'performed_repairs', t.performed_repairs, 'discount_type', t.discount_type,
             'discount_value', t.discount_value, 'created_at', t.created_at, 'version', t.version,
             'branch_id', t.branch_id, 'firma_id', t.firma_id, 'assigned_to', t.assigned_to,
             'location_branch_id', t.location_branch_id, 'transit_shipment_id', t.transit_shipment_id,
             'updated_at', t.updated_at, 'expected_completion_at', t.expected_completion_at,
             'ukazka', t.ukazka, 'device_type', t.device_type, 'device_fields_hledani', t.device_fields_hledani)
             from public.tickets t where t.id = s.id)
         else (select to_jsonb(c) from public.warranty_claims c where c.id = s.id) end as radek,
         s.celkem
    from stranka s
   order by s.poradi
$$;

comment on function public.zakazky_seznam(uuid, uuid, text, text, text, text[], text, text[], text[], uuid, boolean, timestamptz, boolean, text, int, int) is
  'Stránka seznamu zakázek (server). Stejná pravidla jako src/pages/Orders/pravidlaSeznamu.ts; RLS přihlášeného.';

/*
  Počty: záložky (spoctiSkupiny – bez textového hledání) a nabídka stavů
  ve zvolené záložce (statusFilterOptions – bez hledání, ale hledání
  vypíná skrývání mimo pobočku).
*/
create or replace function public.zakazky_pocty(
  p_service uuid,
  p_pobocka uuid,
  p_skupina text,
  p_stav text,
  p_hledani text,
  p_znama text[],
  p_nahradni text,
  p_finalni text[],
  p_k_prevzeti text[],
  p_moje uuid,
  p_filtr_presunu boolean,
  p_hranice_terminu timestamptz,
  p_s_reklamacemi boolean
)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with r as (
    select *
      from public.zakazky_seznam_pravidla(p_service, p_pobocka, null, p_znama, p_nahradni, p_finalni,
                                          p_k_prevzeti, p_moje, p_filtr_presunu, p_hranice_terminu)
  ), hledam as (
    select regexp_replace(coalesce(p_hledani, ''), '^\s+|\s+$', '', 'g') <> '' as h
  ), zs as (
    select r.* from r where p_stav is null or r.st = p_stav
  ), c as (
    select * from public.zakazky_seznam_reklamace(p_service, p_pobocka, null, p_znama, p_nahradni, p_finalni)
  ), cs as (
    select * from c where p_stav is null or c.st = p_stav
  ), stavy as (
    select r.st, count(*) as n
      from r cross join hledam
     where (p_skupina in ('presun', 'all') or hledam.h or not r.skryta)
       and case p_skupina
             when 'all' then true
             when 'final' then r.finalni
             when 'moje' then r.moje and not r.finalni
             when 'presun' then r.presun
             when 'termin' then r.termin
             else not r.finalni
           end
     group by r.st
  )
  select jsonb_build_object(
    'all', (select count(*) filter (where not skryta) from zs)
           + case when coalesce(p_s_reklamacemi, false) then (select count(*) from cs) else 0 end,
    'active', (select count(*) filter (where not skryta and not finalni) from zs) + (select count(*) filter (where not finalni) from cs),
    'final', (select count(*) filter (where not skryta and finalni) from zs)
             + case when coalesce(p_s_reklamacemi, false) then (select count(*) filter (where finalni) from cs) else 0 end,
    'moje', (select count(*) filter (where not skryta and not finalni and moje) from zs),
    'presun', (select count(*) filter (where presun) from zs),
    'termin', (select count(*) filter (where not skryta and termin) from zs),
    'reklamace', (select count(*) from c),
    'stavy', coalesce((select jsonb_object_agg(st, n) from stavy), '{}'::jsonb)
  )
$$;

comment on function public.zakazky_pocty(uuid, uuid, text, text, text, text[], text, text[], text[], uuid, boolean, timestamptz, boolean) is
  'Počty v záložkách seznamu zakázek a v nabídce stavů (server). Pravidla jako spoctiSkupiny; RLS přihlášeného.';

revoke all on function public.zakazky_seznam_pravidla(uuid, uuid, text, text[], text, text[], text[], uuid, boolean, timestamptz) from public, anon;
revoke all on function public.zakazky_seznam_reklamace(uuid, uuid, text, text[], text, text[]) from public, anon;
revoke all on function public.zakazky_seznam(uuid, uuid, text, text, text, text[], text, text[], text[], uuid, boolean, timestamptz, boolean, text, int, int) from public, anon;
revoke all on function public.zakazky_pocty(uuid, uuid, text, text, text, text[], text, text[], text[], uuid, boolean, timestamptz, boolean) from public, anon;
grant execute on function public.zakazky_seznam_pravidla(uuid, uuid, text, text[], text, text[], text[], uuid, boolean, timestamptz) to authenticated, service_role;
grant execute on function public.zakazky_seznam_reklamace(uuid, uuid, text, text[], text, text[]) to authenticated, service_role;
grant execute on function public.zakazky_seznam(uuid, uuid, text, text, text, text[], text, text[], text[], uuid, boolean, timestamptz, boolean, text, int, int) to authenticated, service_role;
grant execute on function public.zakazky_pocty(uuid, uuid, text, text, text, text[], text, text[], text[], uuid, boolean, timestamptz, boolean) to authenticated, service_role;

-- ── Přepínač serverového stránkování (jen majitel aplikace) ─────────────
-- Bez cizího klíče na services: jeho založení by krátce zamklo tabulku
-- services. Řádek smazaného servisu nikomu nevadí (čte ho jen člen servisu).
create table if not exists public.serverove_strankovani (
  service_id uuid primary key,
  rezim text not null default 'vypnuto' check (rezim in ('vypnuto', 'stin', 'zapnuto')),
  zmeneno_at timestamptz not null default now(),
  zmenil uuid
);

comment on table public.serverove_strankovani is
  'Režim seznamu zakázek pro servis (docs/SERVEROVE_STRANKOVANI.md). Mění jen majitel aplikace (nastav_serverove_strankovani); členové servisu čtou.';

alter table public.serverove_strankovani enable row level security;

drop policy if exists serverove_strankovani_cteni on public.serverove_strankovani;
create policy serverove_strankovani_cteni on public.serverove_strankovani for select to authenticated
  using (
    exists (select 1 from public.service_memberships m
             where m.service_id = serverove_strankovani.service_id and m.user_id = (select auth.uid()))
    or (select public.je_root_owner())
  );

-- Žádná politika pro insert/update/delete: zapisuje jen funkce níže.
revoke all on table public.serverove_strankovani from public, anon, authenticated;
grant select on table public.serverove_strankovani to authenticated;
grant all on table public.serverove_strankovani to service_role;

create or replace function public.nastav_serverove_strankovani(p_service uuid, p_rezim text)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.je_root_owner() then
    raise exception 'Serverové stránkování může přepnout jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_rezim is null or p_rezim not in ('vypnuto', 'stin', 'zapnuto') then
    raise exception 'Neznámý režim: %', p_rezim using errcode = '22023';
  end if;
  if not exists (select 1 from public.services where id = p_service) then
    raise exception 'Servis neexistuje.' using errcode = 'P0002';
  end if;
  insert into public.serverove_strankovani (service_id, rezim, zmeneno_at, zmenil)
  values (p_service, p_rezim, now(), auth.uid())
  on conflict (service_id) do update set rezim = excluded.rezim, zmeneno_at = excluded.zmeneno_at, zmenil = excluded.zmenil;
  return p_rezim;
end
$$;

revoke all on function public.nastav_serverove_strankovani(uuid, text) from public, anon;
grant execute on function public.nastav_serverove_strankovani(uuid, text) to authenticated, service_role;

comment on function public.nastav_serverove_strankovani(uuid, text) is
  'Owner panel: režim seznamu zakázek servisu (vypnuto / stin / zapnuto). Jen majitel aplikace (je_root_owner).';

-- Realtime: vypnutí se projeví v otevřených aplikacích hned.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'serverove_strankovani') then
    execute 'alter publication supabase_realtime add table public.serverove_strankovani';
  end if;
end
$$;
