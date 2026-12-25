-- Odměny: vyplacený měsíc se uzavře i s jednotlivými částkami
-- ============================================================================
--
-- Proč: vyplacení (odmeny_vyplaty) drželo jen celkovou částku člověka za
-- měsíc. Jednotlivé odměny počítala funkce odmeny_prehled pokaždé znovu
-- z pravidel v nastavení, takže změna pravidla (i ceny opravy, technika,
-- data vydání, režimu „kdy“…) přepsala i částky v dávno vyplacených měsících
-- a rozdíl se převedl do další výplaty.
--
-- Co platí teď:
--   * Vyplacením se uloží snímek odměn, za které se platí (odmeny_zamek).
--     odmeny_prehled je bere ze snímku a znovu je nepočítá.
--   * Co do vyplaceného měsíce přibude až potom (zakázka vydaná po výplatě,
--     později schválená ruční odměna), je doplatek: vrací se zvlášť, přičte se
--     k další výplatě a tou se uzavře taky.
--   * Uzavřenou odměnu nejde změnit ani smazat (odmeny_upravy, odmeny_rucni)
--     a vyplacenou částku přepsat. Zrušení výplaty snímek smaže a měsíc se
--     zase počítá z platných pravidel.
--   * Jedna odměna se vyplatí jen jednou, i když se zakázka znovu otevře
--     a vydá v jiném měsíci.
--
-- Stávající výplaty: částky odměn v okamžiku vyplacení databáze nezná (jen
-- celkovou vyplacenou částku). Uzavřou se proto s dnešními částkami; řádky
-- odmeny_vyplaty se nemění a dnešní převod do další výplaty zůstává stejný.
--
-- Výpočet se přesunul z odmeny_prehled do odmeny_polozky_zive, ať přehled
-- i snímek počítají totéž. Tělo výpočtu je beze změny (podle databáze po
-- 20261214100000, tedy i s podmínkou „not t.ukazka“).

set local lock_timeout = '3s';

-- ---------------------------------------------------------------------------
-- 1) Snímek vyplacených odměn
-- ---------------------------------------------------------------------------
create table if not exists public.odmeny_zamek (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete cascade,
  -- výplata, kterou byla odměna zaplacená; jejím zrušením se odemkne
  vyplata_id uuid not null references public.odmeny_vyplaty(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  -- měsíc, do kterého odměna patří (u doplatku dřívější než měsíc výplaty)
  obdobi text not null,
  -- přibylo až po vyplacení svého měsíce
  doplatek boolean not null default false,
  castka numeric not null,
  -- odměna za opravu: zakázka + id opravy
  ticket_id uuid references public.tickets(id) on delete set null,
  polozka_id text,
  -- ruční odměna
  rucni_id uuid references public.odmeny_rucni(id) on delete cascade,
  kod text,
  oprava text,
  cena numeric,
  pravidlo_id text,
  pravidlo text,
  komu text,
  branch_id uuid references public.branches(id) on delete set null,
  vydano_at timestamptz,
  zapocteno_at timestamptz,
  created_at timestamptz not null default now(),
  constraint odmeny_zamek_druh check ((polozka_id is null) <> (rucni_id is null)),
  constraint odmeny_zamek_oprava unique (ticket_id, polozka_id),
  constraint odmeny_zamek_rucni unique (rucni_id)
);
create index if not exists odmeny_zamek_service_idx on public.odmeny_zamek (service_id, obdobi);
create index if not exists odmeny_zamek_vyplata_idx on public.odmeny_zamek (vyplata_id);
comment on table public.odmeny_zamek is
  'Odměny týmu: snímek odměn v okamžiku vyplacení. Zapisují jen triggery nad odmeny_vyplaty, čte odmeny_prehled.';
alter table public.odmeny_zamek enable row level security;
revoke all on table public.odmeny_zamek from public, anon, authenticated;
grant all on table public.odmeny_zamek to service_role;

-- ---------------------------------------------------------------------------
-- 2) Živý výpočet (dřív uvnitř odmeny_prehled)
-- ---------------------------------------------------------------------------
create or replace function public.odmeny_pravidla_servisu(p_service_id uuid)
returns table (id text, nazev text, hledat text, typ text, hodnota numeric, komu text, ord bigint)
language sql
stable
security definer
set search_path = public
as $$
  select
    coalesce(nullif(r ->> 'id', ''), ord::text) as id,
    coalesce(nullif(btrim(r ->> 'nazev'), ''), r ->> 'hledat') as nazev,
    lower(btrim(r ->> 'hledat')) as hledat,
    case when r ->> 'typ' = 'procento' then 'procento' else 'castka' end as typ,
    coalesce(replace(r ->> 'hodnota', ',', '.')::numeric, 0) as hodnota,
    case when r ->> 'komu' = 'technik' then 'technik' else 'pridal' end as komu,
    ord
  from jsonb_array_elements(coalesce((
    select case when jsonb_typeof(s.config #> '{odmeny,pravidla}') = 'array' then s.config #> '{odmeny,pravidla}' end
      from public.service_settings s where s.service_id = p_service_id
  ), '[]'::jsonb)) with ordinality x(r, ord)
  where coalesce((r ->> 'aktivni')::boolean, true)
    and nullif(btrim(r ->> 'hledat'), '') is not null
    and (r ->> 'hodnota') ~ '^-?[0-9]+([.,][0-9]+)?$';
$$;
revoke all on function public.odmeny_pravidla_servisu(uuid) from public, anon, authenticated;
grant execute on function public.odmeny_pravidla_servisu(uuid) to service_role;

create or replace function public.odmeny_rezim_servisu(p_service_id uuid, out v_rezim text, out v_stav text, out v_stav_nazev text, out v_stav_poradi integer)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_cfg jsonb;
begin
  select s.config -> 'odmeny' into v_cfg from public.service_settings s where s.service_id = p_service_id;
  -- kdy: režim z configu; neznámý / chybějící = vydání. Stav musí v servisu
  -- existovat a nesmí to být storno, jinak se počítá po vydání.
  v_rezim := case when jsonb_typeof(v_cfg -> 'kdy') = 'object' then v_cfg #>> '{kdy,rezim}' end;
  if v_rezim is null or v_rezim not in ('vydani', 'pridani', 'stav') then
    v_rezim := 'vydani';
  end if;
  if v_rezim = 'stav' then
    v_stav := nullif(btrim(v_cfg #>> '{kdy,stav}'), '');
    select st.label, st.order_index into v_stav_nazev, v_stav_poradi
    from public.service_statuses st
    where st.service_id = p_service_id and st.key = v_stav
      and not public.stav_je_storno(st.key, st.label);
    if v_stav_poradi is null then
      v_rezim := 'vydani';
      v_stav := null;
      v_stav_nazev := null;
    end if;
  end if;
end;
$$;
revoke all on function public.odmeny_rezim_servisu(uuid) from public, anon, authenticated;
grant execute on function public.odmeny_rezim_servisu(uuid) to service_role;

create or replace function public.odmeny_polozky_zive(p_service_id uuid, p_od timestamptz, p_do timestamptz, p_branch_id uuid default null)
returns table (
  ticket_id uuid, code text, customer_name text, zarizeni text, branch_id uuid, location_branch_id uuid,
  vydano_at timestamptz, stav text, stav_nazev text, zapocteno_at timestamptz,
  polozka_id text, oprava text, cena numeric, pravidlo_id text, pravidlo text, komu text, castka numeric,
  vyrazeno boolean, prepsano boolean, nabidnuto boolean, nabidnuto_prepsano boolean, poznamka text, komu_uid uuid
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_rezim text;
  v_stav_poradi integer;
  c_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  select r.v_rezim, r.v_stav_poradi into v_rezim, v_stav_poradi from public.odmeny_rezim_servisu(p_service_id) r;

  return query
  with
  -- kdy: stavy servisu s pořadím a příznakem storna (pro režim 'stav').
  stavy as (
    select st.key, st.label, st.is_final, st.order_index,
           public.stav_je_storno(st.key, st.label) as storno
    from public.service_statuses st
    where st.service_id = p_service_id
  ),
  -- kdy: kandidátní zakázky. Vydání: koncový stav, ne storno, datum vydání
  -- v okně (jako dosud). Ostatní režimy: cokoli, co teď není storno; přidání
  -- opravy i změna stavu posune updated_at (trigger), takže zakázky
  -- neupravené od začátku okna se přeskočí rovnou.
  zakazky_vse as (
    select
      t.id,
      t.code,
      t.customer_name,
      coalesce(nullif(btrim(t.title), ''), t.device_label) as zarizeni,
      t.assigned_to,
      t.branch_id,          -- audit 4
      t.location_branch_id, -- audit 4
      t.created_at,
      t.completed_at,
      coalesce(nullif(t.status, ''), 'received') as stav,
      st.label as stav_nazev, -- čeká: stav nevydané zakázky
      -- kdy: skutečné datum vydání (jen u zakázky v koncovém stavu).
      case when st.is_final then coalesce(t.completed_at, t.updated_at) end as vydano_at,
      case when jsonb_typeof(t.performed_repairs) = 'array' then t.performed_repairs else '[]'::jsonb end as opravy
    from public.tickets t
    left join stavy st on st.key = coalesce(nullif(t.status, ''), 'received')
    where t.service_id = p_service_id
      and t.deleted_at is null
      and not t.ukazka
      and not public.stav_je_storno(coalesce(nullif(t.status, ''), 'received'), st.label)
      -- pobočka: zakázka patří pobočce, kde byla přijata (branch_id), jako ve
      -- Statistikách; bez pobočky patří každé. Odtud se filtr propíše do
      -- řádků, součtů, měsíční řady i do cekajiciNaZapocteni.
      and (p_branch_id is null or t.branch_id is null or t.branch_id = p_branch_id)
      and (case
        when v_rezim = 'vydani' then
          coalesce(st.is_final, false)
          and coalesce(t.completed_at, t.updated_at) >= p_od
          and coalesce(t.completed_at, t.updated_at) <= p_do
        else t.updated_at >= p_od
      end
      -- čeká: navíc nevydané zakázky s označenou opravou (příznak, nebo
      -- správce přepsal na nabídnuto). Jejich položky bez data započtení
      -- jdou jen do cekajiciNaZapocteni; ty s datem mimo okno vyřadí
      -- `polozky` stejně jako dřív. Režim přidání nemá co čekat.
      or (
        v_rezim <> 'pridani'
        and not coalesce(st.is_final, false)
        and (
          t.performed_repairs @> '[{"nabidnuto": true}]'::jsonb
          or exists (
            select 1 from public.odmeny_upravy u0
            where u0.service_id = p_service_id and u0.ticket_id = t.id and u0.nabidnuto
          )
        )
      )
    )
  ),
  -- kdy: datum, od kterého se zakázka počítá (pro 'pridani' se určuje až
  -- u položky). Režim 'stav': nejdřívější z (a) prvního přechodu do stavu
  -- s pořadím ≥ cílového, který není storno, (b) založení, byla-li zakázka
  -- v takovém stavu od začátku – u koncového stavu datum vydání.
  zakazky as (
    select z.*,
      case
        when v_rezim = 'vydani' then z.vydano_at
        when v_rezim = 'stav' then (
          select min(k.at) from (
            select h.created_at as at
            from public.ticket_history h
            join stavy s2 on s2.key = h.details #>> '{changes,status,new}'
            where h.ticket_id = z.id
              and h.action = 'updated'
              and s2.order_index >= v_stav_poradi
              and not s2.storno
            union all
            select case when s0.is_final then coalesce(z.completed_at, z.created_at) else z.created_at end
            from stavy s0
            where s0.key = coalesce(
                (select coalesce(nullif(h0.details #>> '{changes,status,old}', ''), 'received')
                 from public.ticket_history h0
                 where h0.ticket_id = z.id and h0.action = 'updated'
                   and h0.details #> '{changes,status}' is not null
                 order by h0.created_at
                 limit 1),
                z.stav)
              and s0.order_index >= v_stav_poradi
              and not s0.storno
          ) k
        )
      end as zakazka_zapocteno_at
    from zakazky_vse z
  ),
  polozky_vse as (
    select
      z.id as ticket_id,
      z.code,
      z.customer_name,
      z.zarizeni,
      z.assigned_to,
      z.branch_id,          -- audit 4
      z.location_branch_id, -- audit 4
      z.vydano_at,
      z.stav,       -- čeká
      z.stav_nazev, -- čeká
      -- kdy: datum, podle kterého se odměna počítá.
      case
        when v_rezim = 'pridani' then public.odmeny_cas_pridani(e.polozka, z.created_at)
        else z.zakazka_zapocteno_at
      end as zapocteno_at,
      coalesce(e.polozka ->> 'id', e.ord::text) as polozka_id,
      coalesce(e.polozka ->> 'name', '') as oprava,
      case when jsonb_typeof(e.polozka -> 'price') = 'number' then (e.polozka ->> 'price')::numeric else 0 end as cena,
      case when (e.polozka ->> 'pridalUserId') ~* c_uuid then (e.polozka ->> 'pridalUserId')::uuid end as pridal_uid,
      -- Nabídnuto zákazníkovi navíc (příznak z aplikace); bez příznaku = ne.
      case when jsonb_typeof(e.polozka -> 'nabidnuto') = 'boolean' then (e.polozka ->> 'nabidnuto')::boolean else false end as nabidnuto_priznak
    from zakazky z
    cross join lateral jsonb_array_elements(z.opravy) with ordinality e(polozka, ord)
  ),
  -- kdy: jen položky s datem v okně (stejné okno jako dřív u data vydání).
  -- čeká: a označené položky bez data (ještě nezapočtené) – ty z
  -- `viditelne` a součtů vypadnou na podmínce zapocteno_at is not null.
  polozky as (
    select * from polozky_vse p
    where (p.zapocteno_at is not null
        and p.zapocteno_at >= p_od
        and p.zapocteno_at <= p_do)
      or (p.zapocteno_at is null
        and (p.nabidnuto_priznak or exists (
          select 1 from public.odmeny_upravy u1
          where u1.service_id = p_service_id and u1.ticket_id = p.ticket_id
            and u1.polozka_id = p.polozka_id and u1.nabidnuto
        )))
  ),
  -- Na položku nejvýš jedno pravidlo: první v pořadí, které sedí.
  shody as (
    select distinct on (p.ticket_id, p.polozka_id)
      p.*,
      r.id as pravidlo_id,
      r.nazev as pravidlo,
      r.komu,
      case when r.typ = 'procento' then round(p.cena * r.hodnota / 100, 2) else round(r.hodnota, 2) end as castka
    from polozky p
    join public.odmeny_pravidla_servisu(p_service_id) r on lower(p.oprava) like '%' || r.hledat || '%'
    order by p.ticket_id, p.polozka_id, r.ord
  ),
  prirazene as (
    select
      s.*,
      coalesce(u.vyrazeno, false) as vyrazeno,
      u.user_id is not null as prepsano,
      -- Majitel může příznak „nabídnuto navíc“ přepsat (odmeny_upravy.nabidnuto).
      coalesce(u.nabidnuto, s.nabidnuto_priznak) as nabidnuto,
      u.nabidnuto is not null as nabidnuto_prepsano,
      u.poznamka,
      case
        when u.user_id is not null then u.user_id
        when s.komu = 'technik' then s.assigned_to
        else coalesce(
          s.pridal_uid,
          -- Historie: první změna, kde se položka objevila (v „new“ je, v „old“ není).
          (select h.changed_by from public.ticket_history h
            where h.ticket_id = s.ticket_id and h.action = 'updated'
              and (h.details #> '{changes,performed_repairs,new}') @> jsonb_build_array(jsonb_build_object('id', s.polozka_id))
              and not coalesce((h.details #> '{changes,performed_repairs,old}') @> jsonb_build_array(jsonb_build_object('id', s.polozka_id)), false)
            order by h.created_at
            limit 1),
          -- Položka je na zakázce od příjmu: kdo zakázku založil.
          (select h.changed_by from public.ticket_history h
            where h.ticket_id = s.ticket_id and h.action = 'created'
            order by h.created_at
            limit 1)
        )
      end as komu_uid
    from shody s
    -- audit 4: páruje se i podle servisu (úprava s cizím servisem se nepočítá).
    left join public.odmeny_upravy u on u.service_id = p_service_id and u.ticket_id = s.ticket_id and u.polozka_id = s.polozka_id
  )
  select p.ticket_id, p.code, p.customer_name, p.zarizeni, p.branch_id, p.location_branch_id,
         p.vydano_at, p.stav, p.stav_nazev, p.zapocteno_at,
         p.polozka_id, p.oprava, p.cena, p.pravidlo_id, p.pravidlo, p.komu, p.castka,
         p.vyrazeno, p.prepsano, p.nabidnuto, p.nabidnuto_prepsano, p.poznamka, p.komu_uid
    from prirazene p;
end;
$$;
comment on function public.odmeny_polozky_zive(uuid, timestamptz, timestamptz, uuid) is
  'Odměny týmu: opravy podle dnešních pravidel, započtené mezi p_od a p_do, a označené, které na započtení čekají (zapocteno_at null). Bez kontroly přístupu – volá jen odmeny_prehled a odmeny_zamkni.';
revoke all on function public.odmeny_polozky_zive(uuid, timestamptz, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.odmeny_polozky_zive(uuid, timestamptz, timestamptz, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 3) Uzavření: snímek při vyplacení a při smazání převodu
-- ---------------------------------------------------------------------------
-- p_i_doplatky: uzavřít i to, co přibylo do dřív vyplacených měsíců téhož
-- člověka – výplata to v sobě má jako převod. Dívá se 12 měsíců zpět, stejně
-- jako měsíční řada, ze které se převod počítá.
-- Měsíc se určuje v českém čase (Slovensko má stejný).
create or replace function public.odmeny_zamkni(p_vyplata_id uuid, p_i_doplatky boolean, p_vlastni_je_doplatek boolean default false)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c_tz constant text := 'Europe/Prague';
  v public.odmeny_vyplaty;
  v_mesice text[];
begin
  select * into v from public.odmeny_vyplaty where id = p_vyplata_id;
  if v.id is null then return; end if;

  select array_agg(distinct m) into v_mesice from (
    select v.obdobi as m
    union all
    select x.obdobi from public.odmeny_vyplaty x
     where p_i_doplatky and x.service_id = v.service_id and x.user_id = v.user_id
       and x.obdobi >= to_char((now() at time zone c_tz) - interval '11 months', 'YYYY-MM')
  ) s;

  insert into public.odmeny_zamek (service_id, vyplata_id, user_id, obdobi, doplatek, castka, ticket_id, polozka_id, kod, oprava, cena,
                                   pravidlo_id, pravidlo, komu, branch_id, vydano_at, zapocteno_at)
  select v.service_id, v.id, v.user_id, p.mesic, p.mesic <> v.obdobi or p_vlastni_je_doplatek, p.castka, p.ticket_id, p.polozka_id, p.code, p.oprava, p.cena,
         p.pravidlo_id, p.pravidlo, p.komu, p.branch_id, p.vydano_at, p.zapocteno_at
    from (
      select z.*, to_char(z.zapocteno_at at time zone c_tz, 'YYYY-MM') as mesic
        from public.odmeny_polozky_zive(
          v.service_id,
          (select min(m) || '-01' from unnest(v_mesice) m)::timestamp at time zone c_tz,
          ((select max(m) || '-01' from unnest(v_mesice) m)::timestamp + interval '1 month') at time zone c_tz
        ) z
       where z.zapocteno_at is not null and z.nabidnuto and not z.vyrazeno and z.komu_uid = v.user_id
    ) p
   where p.mesic = any (v_mesice)
  on conflict do nothing;

  insert into public.odmeny_zamek (service_id, vyplata_id, user_id, obdobi, doplatek, castka, rucni_id, pravidlo_id, pravidlo, cena, branch_id, zapocteno_at)
  select r.service_id, v.id, r.user_id, r.obdobi, r.obdobi <> v.obdobi or p_vlastni_je_doplatek, r.castka, r.id, r.pravidlo_id, r.pravidlo_nazev, r.zaklad, r.branch_id, r.created_at
    from public.odmeny_rucni r
   where r.service_id = v.service_id and r.user_id = v.user_id and r.stav = 'schvaleno' and r.obdobi = any (v_mesice)
  on conflict do nothing;
end;
$$;
revoke all on function public.odmeny_zamkni(uuid, boolean, boolean) from public, anon, authenticated;
grant execute on function public.odmeny_zamkni(uuid, boolean, boolean) to service_role;

create or replace function public.odmeny_vyplaty_uzavri()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    perform public.odmeny_zamkni(new.id, true);
  else
    -- Smazaný převod: doplatky, které ho tvořily, jsou vypořádané.
    perform public.odmeny_zamkni(new.id, true, true);
  end if;
  return null;
end;
$$;
revoke all on function public.odmeny_vyplaty_uzavri() from public, anon, authenticated;
drop trigger if exists trg_odmeny_uzavri on public.odmeny_vyplaty;
create trigger trg_odmeny_uzavri
  after insert on public.odmeny_vyplaty
  for each row execute function public.odmeny_vyplaty_uzavri();
drop trigger if exists trg_odmeny_uzavri_prevod on public.odmeny_vyplaty;
create trigger trg_odmeny_uzavri_prevod
  after update of odepsano on public.odmeny_vyplaty
  for each row when (new.odepsano is distinct from old.odepsano)
  execute function public.odmeny_vyplaty_uzavri();

-- ---------------------------------------------------------------------------
-- 4) Zámek: vyplacené se nemění, dokud se výplata nezruší
-- ---------------------------------------------------------------------------
-- Platí pro každého, i pro service_role. Pustí jen mazání celého servisu,
-- zakázky nebo účtu (kaskáda – nadřazený řádek už v tu chvíli neexistuje).
create or replace function public.odmeny_zamek_vyplaty()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (new.service_id, new.user_id, new.obdobi, new.castka, new.vyplaceno_at)
     is distinct from (old.service_id, old.user_id, old.obdobi, old.castka, old.vyplaceno_at) then
    raise exception 'Vyplacenou částku nejde změnit. Zrušte vyplacení a vyplaťte znovu.' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.odmeny_zamek_vyplaty() from public, anon, authenticated;
drop trigger if exists trg_odmeny_zamek on public.odmeny_vyplaty;
create trigger trg_odmeny_zamek
  before update on public.odmeny_vyplaty
  for each row execute function public.odmeny_zamek_vyplaty();

create or replace function public.odmeny_zamek_upravy()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    if (new.ticket_id, new.polozka_id, new.vyrazeno, new.nabidnuto) is not distinct from (old.ticket_id, old.polozka_id, old.vyrazeno, old.nabidnuto)
       and (new.user_id is not distinct from old.user_id
            or (new.user_id is null and not exists (select 1 from auth.users a where a.id = old.user_id))) then
      return new;
    end if;
  elsif tg_op = 'DELETE' then
    if not exists (select 1 from public.tickets t where t.id = old.ticket_id)
       or not exists (select 1 from public.services s where s.id = old.service_id) then
      return old;
    end if;
  end if;
  if (tg_op <> 'INSERT' and exists (select 1 from public.odmeny_zamek z where z.ticket_id = old.ticket_id and z.polozka_id = old.polozka_id))
     or (tg_op <> 'DELETE' and exists (select 1 from public.odmeny_zamek z where z.ticket_id = new.ticket_id and z.polozka_id = new.polozka_id)) then
    raise exception 'Odměna je vyplacená a uzavřená. Nejdřív zrušte vyplacení.' using errcode = '23514';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function public.odmeny_zamek_upravy() from public, anon, authenticated;
drop trigger if exists trg_odmeny_zamek on public.odmeny_upravy;
create trigger trg_odmeny_zamek
  before insert or update or delete on public.odmeny_upravy
  for each row execute function public.odmeny_zamek_upravy();

create or replace function public.odmeny_zamek_rucni()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    if (new.stav, new.castka, new.zaklad, new.pravidlo_id, new.user_id, new.obdobi)
       is not distinct from (old.stav, old.castka, old.zaklad, old.pravidlo_id, old.user_id, old.obdobi) then
      return new;
    end if;
  elsif not exists (select 1 from public.services s where s.id = old.service_id)
     or not exists (select 1 from auth.users a where a.id = old.user_id) then
    return old;
  end if;
  if exists (select 1 from public.odmeny_zamek z where z.rucni_id = old.id) then
    raise exception 'Odměna je vyplacená a uzavřená. Nejdřív zrušte vyplacení.' using errcode = '23514';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function public.odmeny_zamek_rucni() from public, anon, authenticated;
drop trigger if exists trg_odmeny_zamek on public.odmeny_rucni;
create trigger trg_odmeny_zamek
  before update or delete on public.odmeny_rucni
  for each row execute function public.odmeny_zamek_rucni();

-- ---------------------------------------------------------------------------
-- 5) odmeny_prehled: uzavřené odměny ze snímku, ostatní živě
-- ---------------------------------------------------------------------------
create or replace function public.odmeny_prehled(p_service_id uuid, p_od timestamp with time zone DEFAULT NULL::timestamp with time zone, p_do timestamp with time zone DEFAULT NULL::timestamp with time zone, p_tz text DEFAULT 'Europe/Prague'::text, p_branch_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_admin boolean;
  v_cfg jsonb;
  v_verejny boolean;
  v_tz text;
  v_od timestamptz;
  v_do timestamptz;
  v_od12 timestamptz;
  v_vysledek jsonb;
  -- kdy: režim a cílový stav
  v_rezim text;
  v_stav text;
  v_stav_nazev text;
  -- root: majitel aplikace, kterého volající nesmí vidět (null = nikdo).
  v_skryty uuid := public.root_owner_skryty_id();
begin
  if v_uid is null or not exists (
    select 1 from public.service_memberships m where m.service_id = p_service_id and m.user_id = v_uid
  ) then
    raise exception 'Nemáte přístup k tomuto servisu.' using errcode = '42501';
  end if;
  v_admin := public.odmeny_je_spravce(p_service_id);
  -- pobočka: jen pobočka tohoto servisu, na kterou volající vidí (člen
  -- omezený na pobočku si cizí nevyžádá – stejná kontrola jako u zakázek).
  if p_branch_id is not null then
    if not exists (select 1 from public.branches b where b.id = p_branch_id and b.service_id = p_service_id) then
      raise exception 'Pobočka nepatří tomuto servisu.' using errcode = '22023';
    end if;
    if not public.pobocka_povolena(p_service_id, p_branch_id) then
      raise exception 'Na tuto pobočku nemáte přístup.' using errcode = '42501';
    end if;
  end if;

  select coalesce(s.config -> 'odmeny', '{}'::jsonb) into v_cfg
  from public.service_settings s where s.service_id = p_service_id;
  v_cfg := coalesce(v_cfg, '{}'::jsonb);
  v_verejny := coalesce((v_cfg ->> 'verejny_zebricek')::boolean, true);

  -- kdy: platný režim (společný s odmeny_polozky_zive).
  select r.v_rezim, r.v_stav, r.v_stav_nazev into v_rezim, v_stav, v_stav_nazev from public.odmeny_rezim_servisu(p_service_id) r;

  v_tz := case
    when p_tz is not null and exists (select 1 from pg_timezone_names n where n.name = p_tz) then p_tz
    else 'Europe/Prague'
  end;
  -- Bez období = tento měsíc.
  v_od := coalesce(p_od, date_trunc('month', now() at time zone v_tz) at time zone v_tz);
  v_do := coalesce(p_do, now());
  -- Měsíční řada: posledních 12 měsíců do konce vybraného období (nebo do teď).
  v_od12 := date_trunc('month', (greatest(v_do, now()) at time zone v_tz) - interval '11 months') at time zone v_tz;

  -- zámek: vyplacené odměny servisu ze snímku.
  with zamky as (
    select z.* from public.odmeny_zamek z where z.service_id = p_service_id and z.polozka_id is not null
  ),
  polozky as (
    -- Živě, bez toho, co už je vyplacené (i kdyby se zakázka vydala znovu).
    select z.*, to_char(z.zapocteno_at at time zone v_tz, 'YYYY-MM') as mesic, null::uuid as vyplata_id, false as zamek_doplatek
    from public.odmeny_polozky_zive(p_service_id, least(v_od, v_od12), greatest(v_do, now()), p_branch_id) z
    where not exists (select 1 from zamky k where k.ticket_id = z.ticket_id and k.polozka_id = z.polozka_id)
    union all
    select
      k.ticket_id, coalesce(t.code, k.kod), t.customer_name, coalesce(nullif(btrim(t.title), ''), t.device_label),
      -- Kdo zakázku vidí, se řídí jejím dnešním místem; do pobočky se odměna počítá podle snímku (where níž).
      case when t.id is not null then t.branch_id else k.branch_id end, t.location_branch_id, k.vydano_at, null, null, k.zapocteno_at,
      k.polozka_id, k.oprava, k.cena, k.pravidlo_id, k.pravidlo, k.komu, k.castka,
      false, coalesce(u.user_id is not null, false), true, coalesce(u.nabidnuto is not null, false), u.poznamka, k.user_id,
      k.obdobi, k.vyplata_id, k.doplatek
    from zamky k
    left join public.tickets t on t.id = k.ticket_id and t.service_id = p_service_id
    left join public.odmeny_upravy u on u.service_id = p_service_id and u.ticket_id = k.ticket_id and u.polozka_id = k.polozka_id
    where p_branch_id is null or k.branch_id is null or k.branch_id = p_branch_id
  ),
  prirazene as (
    select
      p.ticket_id, p.code, p.customer_name, p.zarizeni, p.branch_id, p.location_branch_id, p.vydano_at, p.stav, p.stav_nazev,
      p.zapocteno_at, p.polozka_id, p.oprava, p.cena, p.pravidlo_id, p.pravidlo, p.komu, p.castka,
      p.vyrazeno, p.prepsano, p.nabidnuto, p.nabidnuto_prepsano, p.poznamka, p.mesic,
      -- root: odměna přiřazená majiteli aplikace je pro ostatní „Nepřiřazeno“.
      nullif(p.komu_uid, v_skryty) as komu_uid,
      p.vyplata_id is not null as uzavreno,
      -- Měsíc je vyplacený, ale tahle odměna v té výplatě nebyla.
      v.id is not null and (p.vyplata_id is distinct from v.id or p.zamek_doplatek) as doplatek
    from polozky p
    left join public.odmeny_vyplaty v on v.service_id = p_service_id and v.user_id = p.komu_uid and v.obdobi = p.mesic
  ),
  -- Co smí volající vidět: správce vše, člen svoje, cizí jen s veřejným žebříčkem.
  viditelne as (
    select * from prirazene p
    where p.zapocteno_at is not null -- čeká: nezapočtené jen v cekajici_zapocteni
      and (v_admin or p.komu_uid = v_uid or v_verejny)
  ),
  -- čeká: označené opravy, které se ještě nezapočetly (nevydaná zakázka,
  -- nebo zakázka zatím nedosáhla stavu). Správce vše, člen jen svoje – bez
  -- ohledu na veřejný žebříček – a jen u zakázek, které vidí (pobočka).
  cekajici_zapocteni as (
    select * from prirazene p
    where p.zapocteno_at is null
      and p.nabidnuto
      -- zamítnutí: vyřazenou (zamítnutou) čekající položku vidí jen správce,
      -- označenou, aby ji mohl vrátit; člen ji nevidí.
      and (not p.vyrazeno or v_admin)
      and (v_admin or (
        p.komu_uid = v_uid
        and public.zakazka_viditelna_podle_mista(p_service_id, p.branch_id, p.location_branch_id)
      ))
    order by p.code desc nulls last, p.polozka_id
    limit 200
  ),
  v_obdobi as (
    select * from viditelne
    where case when uzavreno
      then mesic between to_char(v_od at time zone v_tz, 'YYYY-MM') and to_char(v_do at time zone v_tz, 'YYYY-MM')
      else zapocteno_at >= v_od and zapocteno_at <= v_do -- kdy
    end
  ),
  -- ruční: všechny ruční odměny servisu, které volající smí vidět (stejně
  -- jako RLS odmeny_rucni_cteni: správce vše, člen svoje – příjemce nebo
  -- autor – a při veřejném žebříčku schválené ostatních).
  rucni_servis as (
    select
      r.*,
      (r.user_id = v_uid or r.vytvoril = v_uid) as moje,
      t.code as kod,
      t.customer_name,
      coalesce(nullif(btrim(t.title), ''), t.device_label) as zarizeni,
      -- Zakázku (číslo, id) jen když ji volající vidí (audit 4).
      (t.id is not null and (v_admin or public.zakazka_viditelna_podle_mista(t.service_id, t.branch_id, t.location_branch_id))) as zakazka_videt,
      -- pobočka: s zakázkou podle pobočky zakázky (bez pobočky = každá),
      -- bez zakázky podle pobočky, ve které byla přidána (odmeny_rucni.branch_id);
      -- bez obojího jen při „Všechny pobočky“.
      (p_branch_id is null or case
        when t.id is not null then t.branch_id is null or t.branch_id = p_branch_id
        else r.branch_id = p_branch_id
      end) as v_pobocce,
      zr.id is not null as uzavreno, -- zámek
      vr.id is not null and (zr.vyplata_id is distinct from vr.id or zr.doplatek) as doplatek -- zámek
    from public.odmeny_rucni r
    left join public.odmeny_zamek zr on zr.rucni_id = r.id
    left join public.odmeny_vyplaty vr on vr.service_id = r.service_id and vr.user_id = r.user_id and vr.obdobi = r.obdobi
    left join public.tickets t on t.id = r.ticket_id and t.service_id = r.service_id
    where r.service_id = p_service_id
      and (v_admin or r.user_id = v_uid or r.vytvoril = v_uid or (v_verejny and r.stav = 'schvaleno'))
  ),
  rucni_vse as (
    select * from rucni_servis where v_pobocce -- pobočka
  ),
  -- ruční: schválené v měsíční řadě a ve vybraném období (podle obdobi).
  rucni_schvalene as (
    select * from rucni_vse
    where stav = 'schvaleno' and obdobi >= to_char(v_od12 at time zone v_tz, 'YYYY-MM')
  ),
  rucni_obdobi as (
    select * from rucni_vse
    where obdobi >= to_char(v_od at time zone v_tz, 'YYYY-MM')
      and obdobi <= to_char(v_do at time zone v_tz, 'YYYY-MM')
  ),
  -- ruční: součty = opravy + schválené ruční odměny.
  soucty_obdobi as (
    select komu_uid, castka, 0 as rucni, doplatek from v_obdobi where not vyrazeno and nabidnuto
    union all
    select nullif(user_id, v_skryty), castka, 1, doplatek from rucni_obdobi where stav = 'schvaleno' -- root
  ),
  soucty_mesice as (
    select mesic, komu_uid, castka, doplatek
    from viditelne
    where not vyrazeno and nabidnuto
      and case when uzavreno then mesic >= to_char(v_od12 at time zone v_tz, 'YYYY-MM') else zapocteno_at >= v_od12 end
    union all
    select obdobi, nullif(user_id, v_skryty), castka, doplatek from rucni_schvalene -- root
  ),
  jmena as (
    select m.user_id, coalesce(nullif(btrim(pr.nickname), ''), 'Kolega') as jmeno, pr.avatar_url
    from public.service_memberships m
    left join public.profiles pr on pr.id = m.user_id
    where m.service_id = p_service_id
      and m.user_id is distinct from v_skryty -- root
  )
  select jsonb_build_object(
    'zapnuto', exists (select 1 from public.odmeny_pravidla_servisu(p_service_id)),
    'verejny', v_verejny,
    'admin', v_admin,
    'ja', v_uid,
    'od', v_od,
    'do', v_do,
    -- kdy: platný režim (po kontrole stavu), pro větu pod nadpisem a sloupec.
    'kdy', jsonb_build_object('rezim', v_rezim, 'stav', v_stav, 'stavNazev', v_stav_nazev),
    -- pobočka: za kterou pobočku čísla jsou (null = všechny). Klient podle
    -- klíče pozná, že server filtr umí.
    'pobocka', p_branch_id,
    -- pobočka: čekající ruční odměny, které ve vybrané pobočce nejsou vidět
    -- (jiná pobočka, nebo bez zakázky a bez pobočky) – ať je správce
    -- při schvalování nepřehlédne.
    'cekajiciJinde', (
      select count(*) from rucni_servis r where r.stav = 'ceka' and (v_admin or r.moje) and not r.v_pobocce
    ),
    'radky', coalesce((
      select jsonb_agg(jsonb_build_object(
        'ticketId', o.ticket_id, 'kod', o.code, 'zakaznik', o.customer_name, 'zarizeni', o.zarizeni,
        'polozkaId', o.polozka_id, 'oprava', o.oprava, 'cena', o.cena,
        'pravidloId', o.pravidlo_id, 'pravidlo', o.pravidlo, 'komu', o.komu,
        'userId', o.komu_uid, 'jmeno', j.jmeno,
        'castka', o.castka, 'vydanoAt', o.vydano_at, 'zapocteno', o.zapocteno_at, 'rezim', v_rezim, -- kdy
        'vyrazeno', o.vyrazeno, 'prepsano', o.prepsano, 'poznamka', o.poznamka,
        'nabidnuto', o.nabidnuto, 'nabidnutoPrepsano', o.nabidnuto_prepsano,
        -- zámek: že má kolega vyplaceno, vidí jen on a správce.
        'uzavreno', o.uzavreno and (v_admin or o.komu_uid = v_uid), 'doplatek', o.doplatek and (v_admin or o.komu_uid = v_uid)
      ) order by o.zapocteno_at desc, o.code desc, o.polozka_id)
      from v_obdobi o
      left join jmena j on j.user_id = o.komu_uid
      -- Vyřazené a nenabídnuté řádky vidí jen správce (aby je mohl vrátit / označit).
      where (v_admin or not o.vyrazeno) and (v_admin or o.nabidnuto)
        -- audit 4: zákazníka a číslo zakázky jen u zakázek, které volající vidí
        -- (člen omezený na pobočku). Součty v „lide“ a „mesice“ zůstávají celé.
        and (v_admin or public.zakazka_viditelna_podle_mista(p_service_id, o.branch_id, o.location_branch_id))
    ), '[]'::jsonb),
    'lide', coalesce((
      select jsonb_agg(jsonb_build_object(
        'userId', x.komu_uid, 'jmeno', coalesce(j.jmeno, 'Nepřiřazeno'), 'avatarUrl', j.avatar_url,
        'pocet', x.pocet, 'castka', x.castka, 'pocetRucnich', x.pocet_rucnich,
        'doplatek', x.doplatek, 'doplatekPocet', x.doplatek_pocet, 'doplatekRucnich', x.doplatek_rucnich
      ) order by x.castka desc, x.pocet desc, j.jmeno)
      from (
        select komu_uid, count(*) as pocet, sum(castka) as castka, sum(rucni) as pocet_rucnich,
               coalesce(sum(castka) filter (where doplatek), 0) as doplatek, count(*) filter (where doplatek) as doplatek_pocet,
               coalesce(sum(rucni) filter (where doplatek), 0) as doplatek_rucnich
        from soucty_obdobi
        group by komu_uid
      ) x
      left join jmena j on j.user_id = x.komu_uid
    ), '[]'::jsonb),
    'mesice', coalesce((
      select jsonb_agg(jsonb_build_object(
        'mesic', x.mesic, 'userId', x.komu_uid, 'jmeno', coalesce(j.jmeno, 'Nepřiřazeno'), 'pocet', x.pocet, 'castka', x.castka,
        -- zámek: kolik z částky přibylo až po vyplacení měsíce (převádí se do další výplaty).
        'doplatek', x.doplatek, 'doplatekPocet', x.doplatek_pocet
      ) order by x.mesic, x.castka desc)
      from (
        select mesic, komu_uid, count(*) as pocet, sum(castka) as castka,
               coalesce(sum(castka) filter (where doplatek), 0) as doplatek, count(*) filter (where doplatek) as doplatek_pocet
        from soucty_mesice
        group by 1, 2
      ) x
      left join jmena j on j.user_id = x.komu_uid
    ), '[]'::jsonb),
    'vyplaty', coalesce((
      select jsonb_agg(jsonb_build_object('userId', v.user_id, 'obdobi', v.obdobi, 'castka', v.castka, 'vyplacenoAt', v.vyplaceno_at))
      from public.odmeny_vyplaty v
      where v.service_id = p_service_id
        and (v_admin or v.user_id = v_uid)
        and v.user_id is distinct from v_skryty -- root
        and v.obdobi >= to_char(v_od12 at time zone v_tz, 'YYYY-MM')
    ), '[]'::jsonb),
    -- ruční: odměny vybraného období. Čekající a zamítnuté jen správce
    -- a „moje“ (příjemce / autor). Zákazník a zařízení jen správci a u
    -- vlastních, číslo zakázky jen u viditelné zakázky.
    'rucni', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'userId', nullif(r.user_id, v_skryty), 'jmeno', case when r.user_id = v_skryty then 'Systém' else coalesce(j.jmeno, 'Bývalý člen') end, -- root
        'pravidloId', r.pravidlo_id, 'pravidlo', r.pravidlo_nazev, 'castka', r.castka, 'zaklad', r.zaklad,
        'poznamka', r.poznamka, 'obdobi', r.obdobi, 'stav', r.stav, 'duvodZamitnuti', r.duvod_zamitnuti,
        'automaticky', r.automaticky,
        'vytvoril', nullif(r.vytvoril, v_skryty), 'vytvorilJmeno', case when r.vytvoril = v_skryty then 'Systém' else jv.jmeno end, -- root
        'schvalil', nullif(r.schvalil, v_skryty), 'schvalilJmeno', case when r.schvalil = v_skryty then 'Systém' else js.jmeno end, 'schvalenoAt', r.schvaleno_at, -- root
        'createdAt', r.created_at,
        'uzavreno', r.uzavreno and (v_admin or r.moje), 'doplatek', r.doplatek and (v_admin or r.moje), -- zámek
        'ticketId', case when r.zakazka_videt then r.ticket_id end,
        'kod', case when r.zakazka_videt then r.kod end,
        'zakaznik', case when r.zakazka_videt and (v_admin or r.moje) then r.customer_name end,
        'zarizeni', case when r.zakazka_videt and (v_admin or r.moje) then r.zarizeni end
      ) order by r.created_at desc)
      from rucni_obdobi r
      left join jmena j on j.user_id = r.user_id
      left join jmena jv on jv.user_id = r.vytvoril
      left join jmena js on js.user_id = r.schvalil
      where r.stav = 'schvaleno' or v_admin or r.moje
    ), '[]'::jsonb),
    -- ruční: vše, co čeká na schválení (bez ohledu na období) – správce celý
    -- servis, ostatní jen svoje.
    'cekajici', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'userId', nullif(r.user_id, v_skryty), 'jmeno', case when r.user_id = v_skryty then 'Systém' else coalesce(j.jmeno, 'Bývalý člen') end, -- root
        'pravidloId', r.pravidlo_id, 'pravidlo', r.pravidlo_nazev, 'castka', r.castka, 'zaklad', r.zaklad,
        'poznamka', r.poznamka, 'obdobi', r.obdobi, 'stav', r.stav, 'duvodZamitnuti', r.duvod_zamitnuti,
        'automaticky', r.automaticky,
        'vytvoril', nullif(r.vytvoril, v_skryty), 'vytvorilJmeno', case when r.vytvoril = v_skryty then 'Systém' else jv.jmeno end, -- root
        'schvalil', nullif(r.schvalil, v_skryty), 'schvalilJmeno', null, 'schvalenoAt', r.schvaleno_at, -- root
        'createdAt', r.created_at,
        'uzavreno', r.uzavreno and (v_admin or r.moje), 'doplatek', r.doplatek and (v_admin or r.moje), -- zámek
        'ticketId', case when r.zakazka_videt then r.ticket_id end,
        'kod', case when r.zakazka_videt then r.kod end,
        'zakaznik', case when r.zakazka_videt then r.customer_name end,
        'zarizeni', case when r.zakazka_videt then r.zarizeni end
      ) order by r.created_at)
      from (select * from rucni_vse where stav = 'ceka' and (v_admin or moje) order by created_at limit 200) r
      left join jmena j on j.user_id = r.user_id
      left join jmena jv on jv.user_id = r.vytvoril
    ), '[]'::jsonb),
    -- čeká: označené opravy, které se připíšou po vydání / dosažení stavu.
    'cekajiciNaZapocteni', coalesce((
      select jsonb_agg(jsonb_build_object(
        'ticketId', c.ticket_id, 'kod', c.code, 'zakaznik', c.customer_name, 'zarizeni', c.zarizeni,
        'polozkaId', c.polozka_id, 'oprava', c.oprava, 'cena', c.cena,
        'pravidloId', c.pravidlo_id, 'pravidlo', c.pravidlo,
        'userId', c.komu_uid, 'jmeno', j.jmeno, 'castka', c.castka,
        'stav', c.stav, 'stavNazev', c.stav_nazev,
        -- zamítnutí: stav úpravy správce, ať ji stránka zobrazí a umí vrátit
        -- bez ztráty přepsaného příjemce / příznaku nabídnuto.
        'vyrazeno', c.vyrazeno, 'poznamka', c.poznamka,
        'prepsano', c.prepsano, 'nabidnutoPrepsano', c.nabidnuto_prepsano
      ) order by c.code desc nulls last, c.polozka_id)
      from cekajici_zapocteni c
      left join jmena j on j.user_id = c.komu_uid
    ), '[]'::jsonb),
    -- ruční: aktivní pravidla pro dialog Přidat odměnu (stejný výběr jako výpočet).
    -- čeká: s hledaným textem, aby dialog poznal označenou opravu na zakázce.
    'pravidla', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'nazev', p.nazev, 'typ', p.typ, 'hodnota', p.hodnota, 'hledat', p.hledat) order by p.ord)
      from public.odmeny_pravidla_servisu(p_service_id) p
    ), '[]'::jsonb),
    -- ruční: komu se schvaluje automaticky – správce všechny, člen jen sebe.
    'autoSchvaleni', coalesce((
      select jsonb_agg(a.user_id)
      from public.odmeny_auto_schvaleni a
      where a.service_id = p_service_id and (v_admin or a.user_id = v_uid)
        and a.user_id is distinct from v_skryty -- root
    ), '[]'::jsonb)
  )
  into v_vysledek;

  return v_vysledek;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 6) Stávající výplaty: uzavřít s dnešními částkami
-- ---------------------------------------------------------------------------
-- Jen vlastní měsíc výplaty; odmeny_vyplaty se nemění. Dnešní rozdíl mezi
-- odměnami a vyplacenou částkou tak zůstane převodem jako dosud.
select public.odmeny_zamkni(v.id, false) from public.odmeny_vyplaty v;
