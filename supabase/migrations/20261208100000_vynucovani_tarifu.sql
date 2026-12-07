-- ============================================================================
-- Vynucování tarifů: aktivní členové a pobočky, přístup u edge funkcí,
-- souhrnné statistiky, přesuny mezi pobočkami, nároky z faktur
-- ============================================================================
--
-- PROČ: Audit tarifů (12/2026) našel místa, kde tarif hlídalo jen rozhraní
-- nebo jen okamžik vložení:
--   * Limit členů a poboček se kontroloval jen při přidání. Kdo měl ve
--     zkušebním období (bez limitu) pět lidí a tři pobočky a pak si vybral
--     Starter, pracoval dál v pěti na třech pobočkách.
--   * Souhrnné statistiky (Enterprise) a přesuny mezi pobočkami hlídalo jen
--     rozhraní.
--   * Edge funkce běží pod service_role, takže je databázová hradba nároku
--     „access“ nezastavila: po konci předplatného dál odcházely SMS, e-maily,
--     běžely automatizace a API.
--   * Faktura dávala nároky už vystavením a storno ani nezaplacení je
--     nevzalo zpět.
--
-- NIC SE NEMĚNÍ STÁVAJÍCÍM SERVISŮM:
--   * Ruční nároky (Owner → nároky) mají vždy přednost a nic tady na ně
--     nesahá. Platící servisy je mají bez konce platnosti a bez limitů.
--   * Nikdo není pozastavený (nové sloupce mají výchozí false).
--   * Na konci migrace je pojistka: kdyby po ní byl kterýkoli servis nad
--     limitem členů nebo poboček, migrace spadne a nic se neuloží.
--   * Přepočet nároků z faktur běží jen při vystavení, zaplacení, vrácení
--     nebo stornu faktury, ne při nasazení.
--
-- Data se nikdy nemažou. Pozastavený člen nebo pobočka zůstávají v
-- databázi i se vším, co k nim patří, a jde je kdykoli znovu zapnout.
-- ============================================================================

-- ── 1. Nové sloupce ─────────────────────────────────────────────────────────

alter table public.service_memberships
  add column if not exists pozastaveno boolean not null default false;
comment on column public.service_memberships.pozastaveno is
  'Člen je nad limitem tarifu a vlastník ho nevybral mezi aktivní. Nemůže číst ani zapisovat data servisu; účet i historie zůstávají.';

alter table public.branches
  add column if not exists pozastavena boolean not null default false;
comment on column public.branches.pozastavena is
  'Pobočka je nad limitem tarifu a vlastník ji nevybral mezi aktivní. Nejdou do ní přijímat nové zakázky, reklamace, faktury ani zásilky; data zůstávají.';

alter table public.service_entitlements
  add column if not exists zdroj text not null default 'rucne';
alter table public.service_entitlements
  drop constraint if exists service_entitlements_zdroj_check;
alter table public.service_entitlements
  add constraint service_entitlements_zdroj_check check (zdroj in ('rucne', 'zkusebni', 'faktura', 'stripe'));
comment on column public.service_entitlements.zdroj is
  'Odkud nárok je: rucne (Owner – individuální výjimka, má přednost), zkusebni (založení servisu), faktura (Faktury za Jobi), stripe (předplatné kartou).';

-- Zařazení stávajících řádků. Jen popisný údaj – nic podle něj zatím
-- nerozhoduje, dokud se nevystaví faktura nebo nepřijde událost ze Stripe.
update public.service_entitlements
   set zdroj = case
     when note ilike 'Zkušební období%' then 'zkusebni'
     when note ~ '\(faktura [0-9]{4}-[0-9]+\)$' then 'faktura'
     when note ~ '\((active|trialing|past_due|incomplete|canceled|unpaid)\)$' then 'stripe'
     else 'rucne'
   end;

alter table public.services
  add column if not exists zkusebni_do timestamptz;
comment on column public.services.zkusebni_do is
  'Konec zkušebního období (zakládá service-create). Při přepočtu nároků z faktur se do něj zkušební moduly nezkrátí.';

update public.services s
   set zkusebni_do = e.valid_until
  from public.service_entitlements e
 where e.service_id = s.id and e.module = 'access' and e.zdroj = 'zkusebni'
   and s.zkusebni_do is null;

alter table public.jobi_faktury
  add column if not exists naroky jsonb,
  add column if not exists plati_do timestamptz;
comment on column public.jobi_faktury.naroky is
  'Snímek nároků, které faktura dává: {modul: kvóta|null}. U members null = bez omezení. Null u faktury bez tarifu.';
comment on column public.jobi_faktury.plati_do is
  'Konec pokrytí faktury: konec posledního fakturovaného měsíce + splatnost. Nezaplacená faktura platí jen do splatnosti + tolerance.';

alter table public.jobi_fakturace
  add column if not exists tolerance_nezaplaceni_dni integer not null default 7;
alter table public.jobi_fakturace
  drop constraint if exists jobi_fakturace_tolerance_check;
alter table public.jobi_fakturace
  add constraint jobi_fakturace_tolerance_check check (tolerance_nezaplaceni_dni between 0 and 60);
comment on column public.jobi_fakturace.tolerance_nezaplaceni_dni is
  'Kolik dní po splatnosti dává nezaplacená faktura ještě přístup (platby se zapisují ručně a se zpožděním).';

-- ── 2. Limity a aktivní stav servisu ────────────────────────────────────────

-- Kolik členů / poboček servis smí mít. Bez kontroly volajícího: jen pro
-- jiné SECURITY DEFINER funkce a triggery (EXECUTE nemá nikdo zvenku).
create or replace function public._limit_clenu(p_service_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select case when e.quota is null then 2147483647 else e.quota end
       from public.service_entitlements e
      where e.service_id = p_service_id and e.module = 'members' and e.active
        and (e.valid_until is null or e.valid_until > now())
      limit 1),
    2147483647);
$$;

create or replace function public._aktivnich_clenu(p_service_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer from public.service_memberships m
   where m.service_id = p_service_id and not m.skryty and not m.pozastaveno
     and not public.je_root_owner_id(m.user_id);
$$;

create or replace function public._aktivnich_pobocek(p_service_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer from public.branches b
   where b.service_id = p_service_id and not b.pozastavena;
$$;

-- Je servis v limitu tarifu? Pozastavení se do počtu nepočítají.
create or replace function public.servis_v_limitu(p_service_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public._aktivnich_clenu(p_service_id) <= public._limit_clenu(p_service_id)
     and public._aktivnich_pobocek(p_service_id) <= public.branches_allowed(p_service_id);
$$;

revoke all on function public._limit_clenu(uuid) from public, anon, authenticated;
revoke all on function public._aktivnich_clenu(uuid) from public, anon, authenticated;
revoke all on function public._aktivnich_pobocek(uuid) from public, anon, authenticated;
revoke all on function public.servis_v_limitu(uuid) from public, anon, authenticated;
grant execute on function public.servis_v_limitu(uuid) to service_role;

comment on function public.servis_v_limitu(uuid) is
  'Aktivní členové ≤ limit členů a aktivní pobočky ≤ limit poboček. Nad limitem je servis jen ke čtení, dokud vlastník nevybere, kdo a co zůstane aktivní.';

-- ── 3. Hradba přístupu: + pozastavený člen, + servis nad limitem ───────────
-- Stejné funkce, které už používají restriktivní politiky nad 43 tabulkami
-- (20260912130000 a další). Přepisem funkcí se pravidlo dostane do všech
-- politik najednou, bez jejich přepisování.
--
-- Majitel aplikace (root) je vyjmutý: musí jít do servisu kvůli podpoře
-- a nárokům i ve chvíli, kdy je servis nad limitem.

create or replace function public.vypnute_servisy()
returns uuid[]
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select coalesce(array_agg(x.id), '{}') from (
    select s.id from public.services s where s.active is not true
    union
    -- Pozastavený člen nevidí data servisu (jen seznam servisů a své členství).
    select m.service_id from public.service_memberships m
     where m.user_id = auth.uid() and m.pozastaveno
  ) x;
$$;
comment on function public.vypnute_servisy() is
  'Servisy, jejichž data volající nesmí číst: vypnuté majitelem aplikace a ty, kde je volající pozastavený člen. Bez argumentu – v politice se vyhodnotí jednou za dotaz.';

create or replace function public.servisy_kde_smim_pracovat()
returns uuid[]
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select coalesce(array_agg(m.service_id), '{}')
    from public.service_memberships m
    join public.services s on s.id = m.service_id
   where m.user_id = auth.uid()
     and s.active
     and not m.pozastaveno
     and exists (
       select 1 from public.service_entitlements e
        where e.service_id = m.service_id
          and e.module = 'access'
          and e.active
          and (e.valid_until is null or e.valid_until > now())
     )
     and (public.je_root_owner_id(m.user_id) or public.servis_v_limitu(m.service_id));
$$;
comment on function public.servisy_kde_smim_pracovat() is
  'Servisy, kde volající smí zapisovat: zapnutý servis, platný nárok „access“, nepozastavené členství a servis v limitu tarifu (root výjimka).';

create or replace function public.servis_smi_pracovat(p_service_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select p_service_id = any (public.servisy_kde_smim_pracovat());
$$;

create or replace function public.servis_je_aktivni(p_service_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select exists (
    select 1
      from public.services s
      join public.service_memberships m
        on m.service_id = s.id and m.user_id = auth.uid()
     where s.id = p_service_id
       and s.active
       and not m.pozastaveno
  );
$$;

-- Pro edge funkce (service_role): smí servis dělat placené operace?
-- Null = ano, jinak důvod pro uživatele. Stejná pravidla jako hradba výš,
-- jen bez členství (edge funkce jednají za servis, ne za člověka).
-- p_bez_limitu: limit členů a poboček se nehodnotí (veřejný ceník a sklad
-- servisu nad limitem fungují dál; nové objednávky ne).
create or replace function public.servis_zamceni_duvod(p_service_id uuid, p_bez_limitu boolean default false)
returns text
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select case
    when not exists (select 1 from public.services s where s.id = p_service_id) then 'Servis neexistuje.'
    when not exists (select 1 from public.services s where s.id = p_service_id and s.active) then 'Servis je vypnutý.'
    when not exists (
      select 1 from public.service_entitlements e
       where e.service_id = p_service_id and e.module = 'access' and e.active
         and (e.valid_until is null or e.valid_until > now())
    ) then 'Servis nemá platné předplatné.'
    when not coalesce(p_bez_limitu, false) and not public.servis_v_limitu(p_service_id) then 'Servis překračuje limit tarifu. Vlastník musí vybrat aktivní členy a pobočky.'
  end;
$$;
revoke all on function public.servis_zamceni_duvod(uuid, boolean) from public, anon, authenticated;
grant execute on function public.servis_zamceni_duvod(uuid, boolean) to service_role;
comment on function public.servis_zamceni_duvod(uuid, boolean) is
  'Null = servis smí dělat placené operace (SMS, e-maily, API, automatizace, export). Jinak důvod. Volají edge funkce přes _shared/pristup.ts.';

-- Pro edge funkce: je člen v servisu pozastavený? (Výběr aktivních členů.)
create or replace function public.clen_je_pozastaveny(p_service_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select coalesce((
    select m.pozastaveno from public.service_memberships m
     where m.service_id = p_service_id and m.user_id = p_user_id
  ), false);
$$;
revoke all on function public.clen_je_pozastaveny(uuid, uuid) from public, anon, authenticated;
grant execute on function public.clen_je_pozastaveny(uuid, uuid) to service_role;

-- ── 4. Kvóty: pozastavení se nepočítají, opětovné zapnutí se hlídá ─────────

create or replace function public.service_seat_count(p_service_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select case
    when pg_trigger_depth() > 0
      or auth.role() = 'service_role'
      or exists (select 1 from public.service_memberships x where x.service_id = p_service_id and x.user_id = auth.uid())
    then
      public._aktivnich_clenu(p_service_id)
      +
      (select count(*)::integer from public.service_invites i
        where i.service_id = p_service_id
          and i.accepted_at is null
          and i.expires_at > now())
  end;
$$;

create or replace function public.members_enforce_quota()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
  v_limit integer;
begin
  -- Skrytý člen, majitel aplikace a pozastavený člen místo nezabírají.
  if new.skryty or new.pozastaveno or public.je_root_owner_id(new.user_id) then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    -- Zabírá místo jen zapnutí pozastaveného člena.
    if not old.pozastaveno then
      return new;
    end if;
  elsif exists (select 1 from public.service_memberships m
                 where m.service_id = new.service_id and m.user_id = new.user_id) then
    -- Upsert existujícího členství (invite_create tak zakládá ownera) není nové místo.
    return new;
  end if;
  -- Souběžné přidání členů: bez zámku obě transakce napočítají stejný stav
  -- a obě projdou nad limit. Stejný klíč jako pozvánky a výběr aktivních.
  perform pg_advisory_xact_lock(hashtext('kvota_clenu:' || new.service_id::text));
  v_count := public._aktivnich_clenu(new.service_id);
  -- První člen je zakladatel servisu – toho nikdy neblokovat.
  if v_count = 0 then
    return new;
  end if;
  v_limit := public._limit_clenu(new.service_id);
  if v_count >= v_limit then
    if v_limit <= 1 then
      raise exception 'Tarif je pro jednoho člena. Další členy umí Business a vyšší.'
        using errcode = 'check_violation';
    else
      raise exception 'Tarif umožňuje nejvýš % členů. Další členy umí vyšší tarif.', v_limit
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_members_enforce_quota on public.service_memberships;
create trigger trg_members_enforce_quota
  before insert or update of pozastaveno on public.service_memberships
  for each row execute function public.members_enforce_quota();

create or replace function public.branches_enforce_quota()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
  v_limit integer;
begin
  if new.pozastavena then
    return new;
  end if;
  if tg_op = 'UPDATE' and not old.pozastavena then
    return new;
  end if;
  -- Souběžné přidání poboček nesmí projít nad limit.
  perform pg_advisory_xact_lock(hashtext('kvota_pobocek:' || new.service_id::text));
  v_count := public._aktivnich_pobocek(new.service_id);
  -- První (výchozí) pobočku zakládá databáze sama při vzniku servisu – tu nikdy neblokovat.
  if v_count = 0 then
    return new;
  end if;
  v_limit := public.branches_allowed(new.service_id);
  if v_count >= v_limit then
    if v_limit <= 1 then
      raise exception 'Servis nemá zaplacený modul Pobočky, další pobočku nelze přidat.'
        using errcode = 'check_violation';
    else
      raise exception 'Servis má zaplacené pobočky v počtu %. Další pobočku nelze přidat.', v_limit
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_branches_enforce_quota on public.branches;
create trigger trg_branches_enforce_quota
  before insert or update of pozastavena on public.branches
  for each row execute function public.branches_enforce_quota();

-- Výchozí pobočku pozastavit nejde (aplikace do ní zakládá zakázky).
create or replace function public.branches_vychozi_nepozastavit()
returns trigger
language plpgsql
as $$
begin
  if new.pozastavena and new.is_default then
    raise exception 'Výchozí pobočku nejde pozastavit. Nejdřív nastavte jako výchozí jinou pobočku.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_branches_vychozi_nepozastavit on public.branches;
create trigger trg_branches_vychozi_nepozastavit
  before insert or update of pozastavena, is_default on public.branches
  for each row execute function public.branches_vychozi_nepozastavit();

-- Do pozastavené pobočky nejde nic nového přijmout. Rozdělaná práce
-- (úpravy existujících zakázek) jde dokončit; přesun jinam taky.
create or replace function public.pobocka_neni_pozastavena()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.branch_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.branch_id is not distinct from old.branch_id then
    return new;
  end if;
  if exists (select 1 from public.branches b where b.id = new.branch_id and b.pozastavena) then
    raise exception 'Pobočka je pozastavená (nad limitem tarifu). Vyberte jinou pobočku, nebo ji v Nastavení znovu zapněte.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['tickets', 'warranty_claims', 'invoices'] loop
    execute format('drop trigger if exists trg_pobocka_neni_pozastavena on public.%I', t);
    execute format(
      'create trigger trg_pobocka_neni_pozastavena before insert or update of branch_id on public.%I for each row execute function public.pobocka_neni_pozastavena()',
      t);
  end loop;
end
$$;

-- ── 5. Výběr aktivních členů a poboček ──────────────────────────────────────

-- Přehled pro obrazovku výběru. Člen servisu dostane limity a své
-- pozastavení; vlastník a správce i seznam členů a poboček.
create or replace function public.servis_limity(p_service_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ja public.service_memberships%rowtype;
  v_spravce boolean;
  v_vysledek jsonb;
begin
  select * into v_ja from public.service_memberships m
   where m.service_id = p_service_id and m.user_id = auth.uid();
  if v_ja.user_id is null and not public.je_root_owner() then
    raise exception 'Nejste členem servisu.' using errcode = '42501';
  end if;
  v_spravce := public.je_root_owner() or (v_ja.role in ('owner', 'admin') and not v_ja.pozastaveno);

  v_vysledek := jsonb_build_object(
    'limitClenu', nullif(public._limit_clenu(p_service_id), 2147483647),
    'limitPobocek', nullif(public.branches_allowed(p_service_id), 2147483647),
    'aktivnichClenu', public._aktivnich_clenu(p_service_id),
    'aktivnichPobocek', public._aktivnich_pobocek(p_service_id),
    'vLimitu', public.servis_v_limitu(p_service_id),
    'jsemPozastaveny', coalesce(v_ja.pozastaveno, false),
    'smimVybirat', v_spravce
  );
  if v_spravce then
    v_vysledek := v_vysledek
      || jsonb_build_object('clenove', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'userId', m.user_id,
                 'role', m.role,
                 'pozastaveno', m.pozastaveno,
                 'jmeno', nullif(trim(p.nickname), ''),
                 'email', u.email
               ) order by (m.role = 'owner') desc, m.created_at)
          from public.service_memberships m
          left join public.profiles p on p.id = m.user_id
          left join auth.users u on u.id = m.user_id
         where m.service_id = p_service_id and not m.skryty
           and not public.je_root_owner_id(m.user_id)), '[]'::jsonb))
      || jsonb_build_object('pobocky', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', b.id,
                 'nazev', b.name,
                 'vychozi', b.is_default,
                 'pozastavena', b.pozastavena
               ) order by b.is_default desc, b.order_index, b.created_at)
          from public.branches b where b.service_id = p_service_id), '[]'::jsonb));
  end if;
  return v_vysledek;
end;
$$;
revoke all on function public.servis_limity(uuid) from public, anon;
grant execute on function public.servis_limity(uuid) to authenticated;

-- Vlastník nebo správce vybere, kdo a co zůstane aktivní. Ostatní se
-- pozastaví, nic se nemaže. Null = tuhle část neměnit.
create or replace function public.servis_vyber_aktivni(p_service_id uuid, p_clenove uuid[] default null, p_pobocky uuid[] default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ja public.service_memberships%rowtype;
  v_root boolean := public.je_root_owner();
  v_pocet integer;
  v_limit integer;
begin
  select * into v_ja from public.service_memberships m
   where m.service_id = p_service_id and m.user_id = auth.uid();
  if not v_root and (v_ja.user_id is null or v_ja.role not in ('owner', 'admin') or v_ja.pozastaveno) then
    raise exception 'Aktivní členy a pobočky vybírá vlastník nebo správce servisu.' using errcode = '42501';
  end if;
  -- Souběžný výběr ze dvou oken nesmí projít oběma.
  -- Stejné zámky jako triggery kvót: výběr a souběžné přidání se nepotkají.
  perform pg_advisory_xact_lock(hashtext('kvota_clenu:' || p_service_id::text));
  perform pg_advisory_xact_lock(hashtext('kvota_pobocek:' || p_service_id::text));
  -- Brána zápisu (trigger _brana_zapisu) pustí jen tyhle změny: servis nad
  -- limitem je jinak jen pro čtení i pro vlastníka.
  perform set_config('jobi.vyber_aktivni', '1', true);

  if p_clenove is not null then
    p_clenove := array(select distinct x from unnest(p_clenove) x);
    if exists (
      select 1 from unnest(p_clenove) x
       where not exists (select 1 from public.service_memberships m
                          where m.service_id = p_service_id and m.user_id = x and not m.skryty)
    ) then
      raise exception 'Vybraný člen do servisu nepatří.';
    end if;
    select count(*) into v_pocet from unnest(p_clenove) x where not public.je_root_owner_id(x);
    v_limit := public._limit_clenu(p_service_id);
    if v_pocet > v_limit then
      raise exception 'Tarif umožňuje nejvýš % aktivních členů, vybráno je %.', v_limit, v_pocet using errcode = 'check_violation';
    end if;
    if not exists (
      select 1 from public.service_memberships m
       where m.service_id = p_service_id and m.role = 'owner' and m.user_id = any (p_clenove)
    ) then
      raise exception 'Mezi aktivními musí zůstat aspoň jeden vlastník servisu.';
    end if;
    if not v_root and not (auth.uid() = any (p_clenove)) then
      raise exception 'Sami sebe pozastavit nemůžete – vyberte se mezi aktivní.';
    end if;
    -- Nejdřív pozastavit, pak zapnout: trigger kvóty počítá průběžně.
    update public.service_memberships m set pozastaveno = true
     where m.service_id = p_service_id and not m.skryty and not m.pozastaveno
       and not public.je_root_owner_id(m.user_id)
       and not (m.user_id = any (p_clenove));
    update public.service_memberships m set pozastaveno = false
     where m.service_id = p_service_id and m.pozastaveno and m.user_id = any (p_clenove);
  end if;

  if p_pobocky is not null then
    p_pobocky := array(select distinct x from unnest(p_pobocky) x);
    if exists (
      select 1 from unnest(p_pobocky) x
       where not exists (select 1 from public.branches b where b.service_id = p_service_id and b.id = x)
    ) then
      raise exception 'Vybraná pobočka do servisu nepatří.';
    end if;
    v_limit := public.branches_allowed(p_service_id);
    if cardinality(p_pobocky) > v_limit then
      raise exception 'Tarif umožňuje nejvýš % aktivních poboček, vybráno je %.', v_limit, cardinality(p_pobocky) using errcode = 'check_violation';
    end if;
    if not exists (select 1 from public.branches b where b.service_id = p_service_id and b.is_default and b.id = any (p_pobocky)) then
      raise exception 'Výchozí pobočka musí zůstat aktivní.';
    end if;
    update public.branches b set pozastavena = true
     where b.service_id = p_service_id and not b.pozastavena and not (b.id = any (p_pobocky));
    update public.branches b set pozastavena = false
     where b.service_id = p_service_id and b.pozastavena and b.id = any (p_pobocky);
  end if;

  perform set_config('jobi.vyber_aktivni', '', true);
  return public.servis_limity(p_service_id);
end;
$$;
revoke all on function public.servis_vyber_aktivni(uuid, uuid[], uuid[]) from public, anon;
grant execute on function public.servis_vyber_aktivni(uuid, uuid[], uuid[]) to authenticated;

-- ── 6. Souhrnné statistiky jen s nárokem consolidated ──────────────────────
-- Rozhraní nabízí souhrn jen servisu s modulem consolidated. Server to dosud
-- nehlídal: člen víc servisů si souhrn spočítal přímým voláním. Teď musí mít
-- nárok aspoň jeden z vybraných servisů – stejně jako rozhraní, které se
-- ptá na aktivní servis a ten je ve výběru vždy.
create or replace function public.overit_pristup_ke_statistikam(p_service_ids uuid[])
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Nemáte přístup k některému z vybraných servisů.' using errcode = '42501';
  end if;
  if (
    select count(distinct s.id)
    from unnest(p_service_ids) s(id)
    where exists (
      select 1 from public.service_memberships m
      where m.service_id = s.id
        and m.user_id = auth.uid()
        and not m.pozastaveno
        and (
          m.role in ('owner', 'admin')
          or coalesce(m.capabilities ->> 'can_view_statistics', 'true') <> 'false'
        )
    )
  ) <> (select count(distinct x) from unnest(p_service_ids) x) then
    raise exception 'Nemáte přístup ke statistikám některého z vybraných servisů.' using errcode = '42501';
  end if;
  if (select count(distinct x) from unnest(p_service_ids) x) > 1
     and not exists (
       select 1 from unnest(p_service_ids) x
        where public.has_entitlement(x, 'consolidated')
     ) then
    raise exception 'Souhrnné statistiky za více servisů jsou v tarifu Enterprise.' using errcode = '42501';
  end if;
end;
$$;

-- ── 7. Přesuny mezi pobočkami jen s modulem Pobočky ────────────────────────
-- Rozhraní schovává Přesuny bez modulu branches; zásilka šla přesto založit
-- přes REST. Rozdělané zásilky (odeslání, převzetí, storno) jdou dokončit.
create or replace function public.zasilka_jen_s_pobockami()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' and not public.has_entitlement(new.service_id, 'branches') then
    raise exception 'Přesuny mezi pobočkami potřebují modul Pobočky (tarif Business a vyšší).'
      using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from public.branches b
     where b.id in (new.from_branch_id, new.to_branch_id) and b.pozastavena
  ) and (tg_op = 'INSERT'
         or new.from_branch_id is distinct from old.from_branch_id
         or new.to_branch_id is distinct from old.to_branch_id) then
    raise exception 'Pobočka zásilky je pozastavená (nad limitem tarifu).' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_zasilka_jen_s_pobockami on public.ticket_shipments;
create trigger trg_zasilka_jen_s_pobockami
  before insert or update of from_branch_id, to_branch_id on public.ticket_shipments
  for each row execute function public.zasilka_jen_s_pobockami();

-- ── 8. Nároky z faktur: odvozené, ne jen přidávané ──────────────────────────

-- Co tarif dává: {modul: kvóta}. members: 1 u Starteru, null = bez omezení.
-- Stejné hodnoty jako PLANS v supabase/functions/_shared/stripe.ts.
create or replace function public.jobi_tarif_naroky(p_tarif text, p_pobocky integer default 0, p_sms integer default 0)
returns jsonb
language sql
immutable
as $$
  select case p_tarif
    when 'starter' then
      jsonb_build_object('access', null, 'invoices', null, 'members', 1)
      || case when coalesce(p_sms, 0) > 0 then jsonb_build_object('sms', 100 * p_sms) else '{}'::jsonb end
    when 'business' then
      jsonb_build_object('access', null, 'invoices', null, 'accounting', null, 'members', null,
        'sms', 300 + 100 * coalesce(p_sms, 0),
        'branches', 1 + coalesce(p_pobocky, 0))
    when 'enterprise' then
      jsonb_build_object('access', null, 'invoices', null, 'accounting', null, 'members', null,
        'sms', 600 + 100 * coalesce(p_sms, 0),
        'branches', 2 + coalesce(p_pobocky, 0),
        'api_catalog', null, 'api_inventory', null, 'consolidated', null)
  end;
$$;

-- Do kdy faktura skutečně dává přístup. Zaplacená: celé pokrytí.
-- Nezaplacená: nejvýš do splatnosti + tolerance. Stornovaná: nic.
create or replace function public.jobi_faktura_plati_do(f public.jobi_faktury, p_tolerance integer)
returns timestamptz
language sql
stable
as $$
  select case
    when f.stav = 'stornovana' or f.plati_do is null then null
    when f.stav = 'zaplacena' then f.plati_do
    else least(f.plati_do, ((f.splatnost + 1 + coalesce(p_tolerance, 0))::timestamp at time zone 'Europe/Prague'))
  end;
$$;

-- Moduly zkušebního období – stejné jako TRIAL_MODULES v service-create.
create or replace function public.jobi_zkusebni_moduly()
returns text[]
language sql
immutable
as $$ select array['access', 'invoices', 'accounting', 'branches', 'api_catalog', 'api_inventory'] $$;

-- Začátek fakturovaného období (půlnoc 1. dne měsíce v Praze).
create or replace function public.jobi_obdobi_od(p_obdobi text)
returns timestamptz
language sql
immutable
as $$ select (to_date(p_obdobi || '-01', 'YYYY-MM-DD'))::timestamp at time zone 'Europe/Prague' $$;

-- Přepočet nároků servisu z faktur (a zkušebního období).
--
-- Pravidla:
--   * Počítají se jen nestornované faktury, jejichž období už začalo.
--     Faktura vystavená dopředu se projeví až začátkem svého období
--     (přepočet běží i plánovačem každou hodinu, viz jobi_naroky_prepocitej_vse).
--   * Tarif a kvóty určuje nejnovější taková faktura s tarifem.
--   * Platnost modulu = nejzazší „plati_do“ těchto faktur, které modul dávají;
--     nezaplacená faktura jen do splatnosti + tolerance. Vyprší časem
--     samo (has_entitlement porovnává s now()), bez další události.
--   * Modul, který nejnovější faktura nedává (přechod na nižší tarif),
--     končí začátkem jejího období.
--   * Zkušební moduly se nezkrátí pod konec zkušebního období a do jeho
--     konce se neuplatní ani limit členů z objednaného tarifu.
--   * Ruční nárok (zdroj rucne) a nárok ze Stripe, pokud platí, se nemění.
--     Ruční výjimka má vždy přednost (převod na fakturaci: jobi_prevest_na_fakturaci).
--   * Nic se nemaže kromě řádku members u tarifu bez omezení členů (bez
--     řádku = bez omezení) – a to jen řádku z faktury nebo zkušební doby.
create or replace function public._jobi_naroky_prepocitej(p_service_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tol integer;
  v_zkus_do timestamptz;
  v_posl public.jobi_faktury%rowtype;
  v_posl_od timestamptz;
  v_modul text;
  v_do timestamptz;
  v_quota integer;
  v_ma_quota boolean;
  v_radek public.service_entitlements%rowtype;
  v_zdroj text;
begin
  perform pg_advisory_xact_lock(hashtext('jobi_naroky:' || p_service_id::text));

  select coalesce(tolerance_nezaplaceni_dni, 7) into v_tol from public.jobi_fakturace where id;
  v_tol := coalesce(v_tol, 7);
  select zkusebni_do into v_zkus_do from public.services where id = p_service_id;

  select * into v_posl from public.jobi_faktury f
   where f.service_id = p_service_id and f.stav <> 'stornovana' and f.naroky is not null
     and public.jobi_obdobi_od(f.obdobi) <= now()
   order by f.obdobi desc, f.created_at desc
   limit 1;
  v_posl_od := case when v_posl.id is not null then public.jobi_obdobi_od(v_posl.obdobi) end;

  for v_modul in
    select distinct k from (
      select jsonb_object_keys(f.naroky) k from public.jobi_faktury f
       where f.service_id = p_service_id and f.naroky is not null
      union
      select e.module from public.service_entitlements e
       where e.service_id = p_service_id and e.zdroj in ('faktura', 'zkusebni')
    ) x
  loop
    select * into v_radek from public.service_entitlements e
     where e.service_id = p_service_id and e.module = v_modul;
    -- Individuální výjimka a platné Stripe předplatné mají přednost.
    if v_radek.id is not null and v_radek.zdroj in ('rucne', 'stripe') and v_radek.active
       and (v_radek.valid_until is null or v_radek.valid_until > now()) then
      continue;
    end if;

    -- Limit členů se během zkušebního období neuplatní.
    if v_modul = 'members' and v_zkus_do is not null and v_zkus_do > now() then
      delete from public.service_entitlements
       where service_id = p_service_id and module = 'members' and zdroj in ('faktura', 'zkusebni');
      continue;
    end if;

    -- Platnost z faktur, jejichž období začalo.
    select max(public.jobi_faktura_plati_do(f, v_tol)) into v_do
      from public.jobi_faktury f
     where f.service_id = p_service_id and f.naroky ? v_modul
       and public.jobi_obdobi_od(f.obdobi) <= now();
    if v_posl.id is not null and not (v_posl.naroky ? v_modul) and v_do is not null then
      v_do := least(v_do, v_posl_od);
    end if;
    v_zdroj := 'faktura';
    -- Zkušební období se nezkracuje.
    if v_zkus_do is not null and v_modul = any (public.jobi_zkusebni_moduly())
       and (v_do is null or v_zkus_do > v_do) then
      v_do := v_zkus_do;
      v_zdroj := 'zkusebni';
    end if;

    -- Kvóta: z nejnovější započítané faktury, která modul dává.
    v_ma_quota := false;
    v_quota := null;
    if v_zdroj = 'faktura' then
      select true, (f.naroky ->> v_modul)::integer into v_ma_quota, v_quota
        from public.jobi_faktury f
       where f.service_id = p_service_id and f.stav <> 'stornovana' and f.naroky ? v_modul
         and public.jobi_obdobi_od(f.obdobi) <= now()
       order by f.obdobi desc, f.created_at desc
       limit 1;
    end if;
    v_ma_quota := coalesce(v_ma_quota, false);

    if v_do is null then
      -- Žádný zdroj (storno jediné faktury, faktura jen dopředu): nárok z faktury končí teď.
      if v_radek.id is not null and v_radek.zdroj = 'faktura' then
        update public.service_entitlements
           set valid_until = least(coalesce(valid_until, now()), now()), updated_at = now()
         where id = v_radek.id and (valid_until is null or valid_until > now());
      end if;
      continue;
    end if;

    -- members bez omezení = bez řádku.
    if v_modul = 'members' and (not v_ma_quota or v_quota is null) then
      delete from public.service_entitlements
       where service_id = p_service_id and module = 'members' and zdroj in ('faktura', 'zkusebni');
      continue;
    end if;

    insert into public.service_entitlements (service_id, module, active, valid_until, quota, note, zdroj, updated_at)
    values (
      p_service_id, v_modul, true, v_do,
      case when v_ma_quota then v_quota end,
      case when v_zdroj = 'faktura'
        then coalesce(public.jobi_tarif_nazev(v_posl.tarif), 'Předplatné') || ' (faktura ' || coalesce(v_posl.cislo, '?') || ')'
        else 'Zkušební období' end,
      v_zdroj, now())
    on conflict (service_id, module) do update
      set active = true,
          valid_until = excluded.valid_until,
          quota = excluded.quota,
          -- Stávající poznámku zkušebního období nepřepisovat (beze změny dat).
          note = case when service_entitlements.zdroj = 'zkusebni' and excluded.zdroj = 'zkusebni'
                      then service_entitlements.note else excluded.note end,
          zdroj = excluded.zdroj,
          updated_at = now()
    -- Hodinový přepočet nepřepisuje beze změny (žádný šum v realtime ani updated_at).
    where (service_entitlements.active, service_entitlements.valid_until, service_entitlements.quota, service_entitlements.zdroj)
          is distinct from (true, excluded.valid_until, excluded.quota, excluded.zdroj);
  end loop;
end;
$$;
revoke all on function public._jobi_naroky_prepocitej(uuid) from public, anon, authenticated;

create or replace function public.jobi_naroky_prepocitej(p_service_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Volá ho jobi_faktura_vystav / jobi_faktura_nastav_stav (majitel aplikace).
  if auth.role() is distinct from 'service_role' and not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  perform public._jobi_naroky_prepocitej(p_service_id);
end;
$$;
revoke all on function public.jobi_naroky_prepocitej(uuid) from public, anon, authenticated;
grant execute on function public.jobi_naroky_prepocitej(uuid) to service_role;
comment on function public.jobi_naroky_prepocitej(uuid) is
  'Odvodí nároky servisu z nestornovaných faktur (nezaplacená jen do splatnosti + tolerance) a zkušebního období. Ruční výjimky nemění. Volá se při vystavení a změně stavu faktury.';

-- Vystavení faktury: snímek nároků a přepočet místo přidávání.
create or replace function public.jobi_faktura_vystav(p_service_id uuid, p_obdobi text)
 RETURNS jobi_faktury
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_dnes date := (now() at time zone 'Europe/Prague')::date;
  n public.platby_nastaveni%rowtype;
  f public.jobi_fakturace%rowtype;
  v_servis record;
  v_cd jsonb;
  v_ucet text;
  v_rok integer;
  v_poradi integer;
  v_popis text;
  v_doplnky text[] := array[]::text[];
  v_email text;
  v_mesicu integer;
  v_castka numeric;
  v_konec timestamptz;
  v_kolize public.jobi_faktury;
  r public.jobi_faktury;
begin
  if auth.role() is distinct from 'service_role' and not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_obdobi is null or p_obdobi !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Neplatné období (čekám RRRR-MM).';
  end if;

  perform pg_advisory_xact_lock(hashtext('jobi_faktury'));

  select * into n from public.platby_nastaveni where service_id = p_service_id;
  if n.service_id is null or not n.aktivni then
    raise exception 'Servis nemá zapnuté předplatné.';
  end if;
  if coalesce(n.cena_mesicne, 0) <= 0 then
    raise exception 'Servis má nulovou měsíční cenu.';
  end if;
  select id, name into v_servis from public.services where id = p_service_id;
  if v_servis.id is null then
    raise exception 'Servis neexistuje.';
  end if;

  v_mesicu := case when n.rocne then 12 else 1 end;
  -- Žádná nestornovaná faktura se s novou nesmí překrývat.
  select * into v_kolize from public.jobi_faktury x
   where x.service_id = p_service_id and x.stav <> 'stornovana'
     and x.obdobi < public.jobi_obdobi_plus(p_obdobi, v_mesicu)
     and p_obdobi < public.jobi_obdobi_plus(x.obdobi, x.mesicu)
   order by x.obdobi
   limit 1;
  if v_kolize.id is not null then
    raise exception 'Za % už je faktura % (%).', public.jobi_mesic_nazev(greatest(v_kolize.obdobi, p_obdobi)), v_kolize.cislo,
      case when v_kolize.mesicu = 12 then 'roční, ' || public.jobi_mesic_nazev(v_kolize.obdobi) || ' až ' || public.jobi_mesic_nazev(public.jobi_obdobi_plus(v_kolize.obdobi, 11)) else public.jobi_mesic_nazev(v_kolize.obdobi) end;
  end if;

  select * into f from public.jobi_fakturace where id;
  if f.id is null then
    raise exception 'Chybí údaje dodavatele (Owner → Faktury za Jobi).';
  end if;
  select ucet into v_ucet from public.platby_prijem where id;
  if coalesce(trim(v_ucet), '') = '' then
    raise exception 'Chybí číslo účtu pro faktury (Owner → Faktury za Jobi).';
  end if;

  select coalesce(config -> 'companyData', '{}'::jsonb) into v_cd from public.service_settings where service_id = p_service_id;
  v_cd := coalesce(v_cd, '{}'::jsonb);
  v_email := coalesce(nullif(trim(n.fakturacni_email), ''), nullif(trim(v_cd ->> 'email'), ''));

  v_rok := extract(year from v_dnes)::int;
  select coalesce(max(poradi), 0) + 1 into v_poradi from public.jobi_faktury where rok = v_rok;

  if v_mesicu = 12 then
    v_castka := round(n.cena_mesicne * 12 * (100 - f.sleva_rocni_pct) / 100.0, 0);
    v_doplnky := v_doplnky || (case when f.sleva_rocni_pct > 0 then 'roční platba, sleva ' || f.sleva_rocni_pct || ' %' else 'roční platba' end);
  else
    v_castka := n.cena_mesicne;
  end if;
  if n.pobocky_navic > 0 then
    v_doplnky := v_doplnky || (case when n.pobocky_navic = 1 then '1 pobočka navíc' when n.pobocky_navic < 5 then n.pobocky_navic || ' pobočky navíc' else n.pobocky_navic || ' poboček navíc' end);
  end if;
  if n.sms_balicky > 0 then
    v_doplnky := v_doplnky || ((n.sms_balicky * 100) || ' SMS navíc');
  end if;
  v_popis := 'Předplatné Jobi – '
    || coalesce(public.jobi_tarif_nazev(n.tarif) || ' – ', '')
    || public.jobi_mesic_nazev(p_obdobi)
    || case when v_mesicu = 12 then ' až ' || public.jobi_mesic_nazev(public.jobi_obdobi_plus(p_obdobi, 11)) else '' end
    || case when array_length(v_doplnky, 1) > 0 then ' (' || array_to_string(v_doplnky, ', ') || ')' else '' end;

  insert into public.jobi_faktury (
    cislo, rok, poradi, vs, service_id, obdobi, mesicu, tarif, popis, castka,
    odberatel, dodavatel, ucet, email, vystaveno, splatnost, created_by
  ) values (
    v_rok || '-' || lpad(v_poradi::text, 4, '0'),
    v_rok, v_poradi,
    v_rok || lpad(v_poradi::text, 4, '0'),
    p_service_id, p_obdobi, v_mesicu, n.tarif, v_popis, v_castka,
    jsonb_build_object(
      'nazev', coalesce(nullif(trim(v_cd ->> 'name'), ''), v_servis.name),
      'ulice', coalesce(v_cd ->> 'addressStreet', ''),
      'mesto', coalesce(v_cd ->> 'addressCity', ''),
      'psc', coalesce(v_cd ->> 'addressZip', ''),
      'ico', coalesce(v_cd ->> 'ico', ''),
      'dic', coalesce(v_cd ->> 'dic', '')
    ),
    jsonb_build_object(
      'nazev', f.dodavatel_nazev, 'ulice', f.dodavatel_ulice, 'mesto', f.dodavatel_mesto,
      'psc', f.dodavatel_psc, 'ico', f.dodavatel_ico, 'rejstrik', f.rejstrik
    ),
    v_ucet, v_email, v_dnes, v_dnes + f.splatnost_dni, auth.uid()
  ) returning * into r;

  -- Nároky z tarifu: snímek na faktuře, odvození v jobi_naroky_prepocitej.
  -- Konec pokrytí = konec posledního fakturovaného měsíce + splatnost.
  if n.tarif is not null then
    v_konec := ((to_date(p_obdobi || '-01', 'YYYY-MM-DD') + make_interval(months => v_mesicu))::date + f.splatnost_dni)::timestamp at time zone 'Europe/Prague';
    update public.jobi_faktury
       set naroky = public.jobi_tarif_naroky(n.tarif, n.pobocky_navic, n.sms_balicky),
           plati_do = v_konec
     where id = r.id
     returning * into r;
    perform public.jobi_naroky_prepocitej(p_service_id);
  end if;

  update public.platby_nastaveni set zadost_at = null where service_id = p_service_id and zadost_at is not null;
  return r;
end;
$function$;

-- Změna stavu faktury přepočítá nároky.
create or replace function public.jobi_faktura_nastav_stav(p_id uuid, p_stav text, p_datum date DEFAULT NULL::date)
 RETURNS jobi_faktury
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r public.jobi_faktury;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  select * into r from public.jobi_faktury where id = p_id for update;
  if r.id is null then
    raise exception 'Faktura neexistuje.';
  end if;
  if r.stav = 'stornovana' then
    raise exception 'Stornovaná faktura se nemění.';
  end if;

  if p_stav = 'zaplacena' then
    update public.jobi_faktury
       set stav = 'zaplacena', zaplaceno = coalesce(p_datum, (now() at time zone 'Europe/Prague')::date)
     where id = p_id returning * into r;
    if r.service_id is not null then
      insert into public.platby (service_id, obdobi, castka, zaplaceno_at, poznamka, created_by)
      values (r.service_id, r.obdobi, r.castka, r.zaplaceno::timestamp at time zone 'Europe/Prague', 'Faktura ' || r.cislo, auth.uid())
      on conflict (service_id, obdobi) do update
        set castka = excluded.castka, zaplaceno_at = excluded.zaplaceno_at, poznamka = excluded.poznamka;
    end if;
  elsif p_stav = 'nezaplacena' then
    if r.stav <> 'zaplacena' then
      return r;
    end if;
    update public.jobi_faktury
       set stav = case when odeslano_at is not null then 'odeslana' else 'vystavena' end, zaplaceno = null
     where id = p_id returning * into r;
    if r.service_id is not null then
      delete from public.platby where service_id = r.service_id and obdobi = r.obdobi and poznamka = 'Faktura ' || r.cislo;
    end if;
  elsif p_stav = 'stornovana' then
    if r.stav = 'zaplacena' then
      raise exception 'Zaplacenou fakturu nejde stornovat – nejdřív zrušte „zaplaceno“.';
    end if;
    update public.jobi_faktury set stav = 'stornovana' where id = p_id returning * into r;
  else
    raise exception 'Neznámý stav %.', p_stav;
  end if;
  -- Zaplaceno, vráceno i storno mění, do kdy faktura dává přístup.
  if r.service_id is not null then
    perform public.jobi_naroky_prepocitej(r.service_id);
  end if;
  return r;
end;
$function$;

-- ── 9. Pojistka: po nasazení nesmí být žádný servis nad limitem ────────────
-- Kdyby byl, servis by se nasazením přepnul jen ke čtení. Radši migrace
-- spadne a limit se vyřeší individuálně (ruční nárok v Owner panelu).
do $$
declare
  v_nad text;
begin
  select string_agg(s.name || ' (členů ' || public._aktivnich_clenu(s.id) || '/' || public._limit_clenu(s.id)
                    || ', poboček ' || public._aktivnich_pobocek(s.id) || '/' || public.branches_allowed(s.id) || ')', '; ')
    into v_nad
    from public.services s
   where not public.servis_v_limitu(s.id);
  if v_nad is not null then
    raise exception 'Servisy nad limitem tarifu – nasazení by je zamklo: %', v_nad;
  end if;
end
$$;
