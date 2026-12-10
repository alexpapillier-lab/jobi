-- Zákazníci: štítky, sloučení duplicitních karet a export CSV.
--
-- Jen přidává: dvě nové tabulky, nové funkce a triggery na nových tabulkách.
-- Žádná existující tabulka, funkce ani pravidlo RLS se nemění.
--
-- 1) customer_tags / customer_tag_links – štítky servisu (název + barva)
--    a jejich přiřazení ke kartám. Číst smí člen servisu, zakládat, měnit,
--    mazat a přiřazovat jen člen s oprávněním „Správa zákazníků“
--    (can_manage_customers) – stejně jako úprava karty zákazníka.
--
-- 2) zakaznik_slouceni_nahled / zakaznik_sloucit – sloučení dvou karet
--    jednoho servisu. Vše, co patří zdrojové kartě (zakázky, faktury,
--    reklamace, žádosti o recenzi, historie karty, štítky), se v jedné
--    transakci převede na cílovou kartu, vybraná pole se přenesou a zdrojová
--    karta se smaže. Do historie cílové karty se zapíše, kdo a kdy sloučil
--    a co se přesunulo.
--
--    SMS konverzace a souhlasy jsou vedené podle telefonního čísla, ne podle
--    karty. Číslo, které na sloučené kartě zůstane, si je nese samo. Když mají
--    obě karty různá čísla, druhé číslo se zapíše do poznámky karty a jeho
--    odvolání souhlasů (STOP, odvolání v kartě) se převezme i na ponechané
--    číslo – sloučením se nikdy nezačne posílat nic, co zákazník odmítl.
--    Udělené souhlasy se na jiné číslo nepřenášejí (souhlas platí pro číslo,
--    ke kterému byl dán).
--
-- 3) zakaznici_export – podklad pro CSV. Jen vlastník a správce servisu
--    (is_owner_or_admin), ověřeno tady na serveru. Každý řádek nese celkový
--    počet (celkem), takže klient pozná neúplný export a tiše ho neusekne.

-- ========== 1) Štítky ==========
create table if not exists public.customer_tags (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  color text not null default 'seda'
    check (color in ('seda', 'cervena', 'oranzova', 'zluta', 'zelena', 'tyrkysova', 'modra', 'fialova', 'ruzova')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index if not exists customer_tags_nazev_uq
  on public.customer_tags (service_id, lower(btrim(name)));
comment on table public.customer_tags is
  'Štítky zákazníků servisu (název, barva). Zapisuje člen s can_manage_customers.';

create table if not exists public.customer_tag_links (
  customer_id uuid not null references public.customers (id) on delete cascade,
  tag_id uuid not null references public.customer_tags (id) on delete cascade,
  service_id uuid not null references public.services (id) on delete cascade,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (customer_id, tag_id)
);
create index if not exists customer_tag_links_servis_idx on public.customer_tag_links (service_id);
create index if not exists customer_tag_links_tag_idx on public.customer_tag_links (tag_id);
comment on table public.customer_tag_links is
  'Přiřazení štítku ke kartě zákazníka. Karta i štítek musí patřit stejnému servisu jako řádek.';

-- Karta i štítek musí být ze servisu řádku (jinak by šlo přiřadit cizí štítek
-- nebo štítkovat cizí kartu).
create or replace function public._customer_tag_links_kontrola()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.customers c where c.id = new.customer_id and c.service_id = new.service_id)
     or not exists (select 1 from public.customer_tags t where t.id = new.tag_id and t.service_id = new.service_id) then
    raise exception 'Štítek nebo zákazník nepatří do tohoto servisu.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public._customer_tag_links_kontrola() from public, anon, authenticated;
drop trigger if exists customer_tag_links_kontrola on public.customer_tag_links;
create trigger customer_tag_links_kontrola
  before insert or update on public.customer_tag_links
  for each row execute function public._customer_tag_links_kontrola();

-- RLS: stejná pravidla jako karta zákazníka.
alter table public.customer_tags enable row level security;
alter table public.customer_tag_links enable row level security;
revoke all on table public.customer_tags, public.customer_tag_links from anon;
revoke truncate on table public.customer_tags, public.customer_tag_links from authenticated;
grant select, insert, update, delete on table public.customer_tags, public.customer_tag_links to authenticated;
grant all on table public.customer_tags, public.customer_tag_links to service_role;

drop policy if exists customer_tags_cteni on public.customer_tags;
create policy customer_tags_cteni on public.customer_tags for select to authenticated
  using (exists (select 1 from public.service_memberships m
                  where m.service_id = customer_tags.service_id and m.user_id = (select auth.uid())));
drop policy if exists customer_tags_vlozeni on public.customer_tags;
create policy customer_tags_vlozeni on public.customer_tags for insert to authenticated
  with check (public.has_capability(service_id, (select auth.uid()), 'can_manage_customers'));
drop policy if exists customer_tags_zmena on public.customer_tags;
create policy customer_tags_zmena on public.customer_tags for update to authenticated
  using (public.has_capability(service_id, (select auth.uid()), 'can_manage_customers'))
  with check (public.has_capability(service_id, (select auth.uid()), 'can_manage_customers'));
drop policy if exists customer_tags_mazani on public.customer_tags;
create policy customer_tags_mazani on public.customer_tags for delete to authenticated
  using (public.has_capability(service_id, (select auth.uid()), 'can_manage_customers'));
drop policy if exists customer_tags_jen_zapnuty_servis on public.customer_tags;
create policy customer_tags_jen_zapnuty_servis on public.customer_tags as restrictive for select to authenticated
  using (not (service_id = any ((select public.vypnute_servisy())::uuid[])));

drop policy if exists customer_tag_links_cteni on public.customer_tag_links;
create policy customer_tag_links_cteni on public.customer_tag_links for select to authenticated
  using (exists (select 1 from public.service_memberships m
                  where m.service_id = customer_tag_links.service_id and m.user_id = (select auth.uid())));
drop policy if exists customer_tag_links_vlozeni on public.customer_tag_links;
create policy customer_tag_links_vlozeni on public.customer_tag_links for insert to authenticated
  with check (public.has_capability(service_id, (select auth.uid()), 'can_manage_customers'));
drop policy if exists customer_tag_links_zmena on public.customer_tag_links;
create policy customer_tag_links_zmena on public.customer_tag_links for update to authenticated
  using (public.has_capability(service_id, (select auth.uid()), 'can_manage_customers'))
  with check (public.has_capability(service_id, (select auth.uid()), 'can_manage_customers'));
drop policy if exists customer_tag_links_mazani on public.customer_tag_links;
create policy customer_tag_links_mazani on public.customer_tag_links for delete to authenticated
  using (public.has_capability(service_id, (select auth.uid()), 'can_manage_customers'));
drop policy if exists customer_tag_links_jen_zapnuty_servis on public.customer_tag_links;
create policy customer_tag_links_jen_zapnuty_servis on public.customer_tag_links as restrictive for select to authenticated
  using (not (service_id = any ((select public.vypnute_servisy())::uuid[])));

drop trigger if exists trg_brana_zapisu on public.customer_tags;
create trigger trg_brana_zapisu
  before insert or update or delete on public.customer_tags
  for each row execute function public._brana_zapisu();
drop trigger if exists trg_brana_zapisu on public.customer_tag_links;
create trigger trg_brana_zapisu
  before insert or update or delete on public.customer_tag_links
  for each row execute function public._brana_zapisu();

select public._mfa_politika('public.customer_tags');
select public._mfa_politika('public.customer_tag_links');

-- ========== 2) Sloučení karet ==========
-- Společná kontrola: přihlášený člen s can_manage_customers, servis smí
-- zapisovat, obě karty existují v tomto servisu, nejsou anonymizované a liší
-- se. Cizí i neexistující karta dají stejnou chybu (nic neprozradí).
create or replace function public._zakaznik_slouceni_kontrola(p_service uuid, p_cil uuid, p_zdroj uuid, p_zamknout boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_pocet integer;
begin
  if v_uid is null then
    raise exception 'Nepřihlášený uživatel' using errcode = '42501';
  end if;
  if not exists (select 1 from public.service_memberships m where m.service_id = p_service and m.user_id = v_uid) then
    raise exception 'Zákazník nenalezen' using errcode = 'P0002';
  end if;
  if not public.has_capability(p_service, v_uid, 'can_manage_customers') then
    raise exception 'Nemáte oprávnění „Správa zákazníků“.' using errcode = '42501';
  end if;
  if p_cil is null or p_zdroj is null or p_cil = p_zdroj then
    raise exception 'Vyberte dvě různé karty zákazníka.' using errcode = '22023';
  end if;
  if p_zamknout then
    if not public._smim_pracovat_v(p_service) then
      raise exception 'Servis je jen pro čtení (konec předplatného, servis nad limitem tarifu nebo pozastavený člen). Zápis odmítnut (row-level security).'
        using errcode = '42501';
    end if;
    -- Zámek v pevném pořadí (podle id), ať se dvě souběžná sloučení nezablokují.
    perform 1 from public.customers c
      where c.id in (p_cil, p_zdroj) and c.service_id = p_service
      order by c.id for update;
  end if;
  select count(*) into v_pocet from public.customers c
    where c.id in (p_cil, p_zdroj) and c.service_id = p_service;
  if v_pocet <> 2 then
    raise exception 'Zákazník nenalezen' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.customers c where c.id in (p_cil, p_zdroj) and c.anonymized_at is not null) then
    raise exception 'Anonymizovanou kartu nejde sloučit.' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public._zakaznik_slouceni_kontrola(uuid, uuid, uuid, boolean) from public, anon, authenticated;

-- Co všechno patří kartě (počty pro náhled i pro zápis do historie).
create or replace function public._zakaznik_vazby(p_service uuid, p_zakaznik uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'zakazky', (select count(*) from public.tickets t where t.service_id = p_service and t.customer_id = p_zakaznik),
    'faktury', (select count(*) from public.invoices i where i.service_id = p_service and i.customer_id = p_zakaznik),
    'reklamace', (select count(*) from public.warranty_claims w where w.service_id = p_service and w.customer_id = p_zakaznik),
    'zadosti_o_recenzi', (select count(*) from public.zadosti_o_recenzi z where z.service_id = p_service and z.customer_id = p_zakaznik),
    'historie', (select count(*) from public.customer_history h where h.service_id = p_service and h.customer_id = p_zakaznik),
    'stitky', (select count(*) from public.customer_tag_links l where l.service_id = p_service and l.customer_id = p_zakaznik)
  );
$$;
revoke all on function public._zakaznik_vazby(uuid, uuid) from public, anon, authenticated;

-- Náhled před sloučením: počty toho, co se ze zdrojové karty přesune.
create or replace function public.zakaznik_slouceni_nahled(p_service uuid, p_cil uuid, p_zdroj uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public._zakaznik_slouceni_kontrola(p_service, p_cil, p_zdroj, false);
  return jsonb_build_object('zdroj', public._zakaznik_vazby(p_service, p_zdroj));
end;
$$;
revoke all on function public.zakaznik_slouceni_nahled(uuid, uuid, uuid) from public, anon;
grant execute on function public.zakaznik_slouceni_nahled(uuid, uuid, uuid) to authenticated;

-- Sloučení. p_pole: {"name": "cil"|"zdroj", "phone": …, "email": …,
-- "company": …, "ico": …, "dic": …, "adresa": …, "note": "cil"|"zdroj"|"oba",
-- "info": "cil"|"zdroj"|"oba"}. Chybějící pole = ponechat cílovou hodnotu,
-- a když je cílová prázdná, vzít zdrojovou.
create or replace function public.zakaznik_sloucit(p_service uuid, p_cil uuid, p_zdroj uuid, p_pole jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_pole jsonb := coalesce(p_pole, '{}'::jsonb);
  c public.customers;
  z public.customers;
  v_vysledek public.customers;
  v_presun jsonb;
  v_klic text;
  v_volba text;
  v_ponechany text;
  v_druhy text;
  v_druh text;
  v_posl_druhy boolean;
  v_posl_ponechany boolean;
  v_souhlasy_prevzate text[] := '{}';
  v_poznamka text;
  v_info text;
begin
  perform public._zakaznik_slouceni_kontrola(p_service, p_cil, p_zdroj, true);

  for v_klic, v_volba in select key, value #>> '{}' from jsonb_each(v_pole) loop
    if v_klic not in ('name', 'phone', 'email', 'company', 'ico', 'dic', 'adresa', 'note', 'info') then
      raise exception 'Neznámé pole %', v_klic using errcode = '22023';
    end if;
    if v_volba is null or v_volba not in ('cil', 'zdroj', 'oba') or (v_volba = 'oba' and v_klic not in ('note', 'info')) then
      raise exception 'Neplatná volba pole %', v_klic using errcode = '22023';
    end if;
  end loop;

  select * into c from public.customers where id = p_cil;
  select * into z from public.customers where id = p_zdroj;
  v_presun := public._zakaznik_vazby(p_service, p_zdroj);

  -- Zakázky přesouvá jen ten, kdo smí zakázky upravovat (stejné pravidlo jako
  -- změna zákazníka v zakázce). Bez toho by trigger zakázky zápis odmítl.
  if (v_presun->>'zakazky')::int > 0
     and not public.has_capability(p_service, v_uid, 'can_manage_tickets_basic') then
    raise exception 'Sloučení přesouvá zakázky – potřebujete i oprávnění upravovat zakázky.' using errcode = '42501';
  end if;

  -- Výsledné hodnoty polí.
  v_vysledek := c;
  if coalesce(v_pole->>'name', case when coalesce(btrim(c.name), '') = '' then 'zdroj' else 'cil' end) = 'zdroj' then
    v_vysledek.name := z.name;
  end if;
  if coalesce(v_pole->>'phone', case when c.phone_norm is null then 'zdroj' else 'cil' end) = 'zdroj' then
    v_vysledek.phone := z.phone; v_vysledek.phone_norm := z.phone_norm;
  end if;
  if coalesce(v_pole->>'email', case when coalesce(btrim(c.email), '') = '' then 'zdroj' else 'cil' end) = 'zdroj' then
    v_vysledek.email := z.email;
  end if;
  if coalesce(v_pole->>'company', case when coalesce(btrim(c.company), '') = '' then 'zdroj' else 'cil' end) = 'zdroj' then
    v_vysledek.company := z.company;
  end if;
  if coalesce(v_pole->>'ico', case when coalesce(btrim(c.ico), '') = '' then 'zdroj' else 'cil' end) = 'zdroj' then
    v_vysledek.ico := z.ico;
  end if;
  if coalesce(v_pole->>'dic', case when coalesce(btrim(c.dic), '') = '' then 'zdroj' else 'cil' end) = 'zdroj' then
    v_vysledek.dic := z.dic;
  end if;
  if coalesce(v_pole->>'adresa', case when coalesce(btrim(c.address_street), '') = '' and coalesce(btrim(c.address_city), '') = ''
                                        then 'zdroj' else 'cil' end) = 'zdroj' then
    v_vysledek.address_street := z.address_street; v_vysledek.address_city := z.address_city;
    v_vysledek.address_zip := z.address_zip; v_vysledek.address_country := z.address_country;
  end if;
  v_poznamka := case coalesce(v_pole->>'note', 'oba')
    when 'cil' then c.note
    when 'zdroj' then z.note
    else nullif(concat_ws(E'\n\n', nullif(btrim(c.note), ''), case when btrim(z.note) is distinct from btrim(c.note) then nullif(btrim(z.note), '') end), '')
  end;
  v_info := case coalesce(v_pole->>'info', 'oba')
    when 'cil' then c.info
    when 'zdroj' then z.info
    else nullif(concat_ws(E'\n\n', nullif(btrim(c.info), ''), case when btrim(z.info) is distinct from btrim(c.info) then nullif(btrim(z.info), '') end), '')
  end;

  -- Druhé telefonní číslo (obě karty měly různá čísla): do poznámky
  -- a převzetí odvolaných souhlasů na ponechané číslo.
  v_ponechany := v_vysledek.phone_norm;
  v_druhy := case when v_ponechany is not distinct from c.phone_norm then z.phone_norm else c.phone_norm end;
  if v_druhy is not null and v_ponechany is not null and v_druhy <> v_ponechany then
    v_poznamka := concat_ws(E'\n\n', nullif(btrim(v_poznamka), ''),
      'Další telefon (sloučená karta): ' || coalesce(nullif(btrim(case when v_druhy = c.phone_norm then c.phone else z.phone end), ''), v_druhy));
    if v_ponechany ~ '^\+[0-9]{8,15}$' and v_druhy ~ '^\+[0-9]{8,15}$' then
      foreach v_druh in array array['servisni', 'recenze', 'marketing'] loop
        select s.udelen into v_posl_druhy from public.sms_souhlasy s
          where s.service_id = p_service and s.customer_phone = v_druhy and s.druh = v_druh
          order by s.poradi desc limit 1;
        select s.udelen into v_posl_ponechany from public.sms_souhlasy s
          where s.service_id = p_service and s.customer_phone = v_ponechany and s.druh = v_druh
          order by s.poradi desc limit 1;
        -- Servisní SMS jsou bez události povolené, recenze a marketing ne.
        if v_posl_druhy is false and coalesce(v_posl_ponechany, v_druh = 'servisni') then
          insert into public.sms_souhlasy (service_id, customer_phone, druh, udelen, zpusob, doklad, created_by)
          values (p_service, v_ponechany, v_druh, false, 'karta_zakaznika',
                  jsonb_build_object('poznamka', 'Sloučení zákazníků – odvolání převzato z čísla ' || v_druhy,
                                     'slouceni_zdroj', p_zdroj),
                  v_uid);
          v_souhlasy_prevzate := v_souhlasy_prevzate || v_druh;
        end if;
        v_posl_druhy := null; v_posl_ponechany := null;
      end loop;
    end if;
  end if;

  -- Přesun všeho, co patří zdrojové kartě.
  update public.tickets set customer_id = p_cil where service_id = p_service and customer_id = p_zdroj;
  update public.invoices set customer_id = p_cil where service_id = p_service and customer_id = p_zdroj;
  update public.warranty_claims set customer_id = p_cil where service_id = p_service and customer_id = p_zdroj;
  update public.zadosti_o_recenzi set customer_id = p_cil where service_id = p_service and customer_id = p_zdroj;
  update public.customer_history set customer_id = p_cil where service_id = p_service and customer_id = p_zdroj;
  insert into public.customer_tag_links (customer_id, tag_id, service_id, created_by)
    select p_cil, l.tag_id, p_service, v_uid from public.customer_tag_links l
     where l.service_id = p_service and l.customer_id = p_zdroj
    on conflict (customer_id, tag_id) do nothing;

  -- Zdroj pryč dřív, než cíl převezme jeho telefon (unikátní číslo v servisu).
  delete from public.customers where id = p_zdroj and service_id = p_service;

  update public.customers set
    name = v_vysledek.name,
    phone = v_vysledek.phone,
    phone_norm = v_vysledek.phone_norm,
    email = v_vysledek.email,
    company = v_vysledek.company,
    ico = v_vysledek.ico,
    dic = v_vysledek.dic,
    address_street = v_vysledek.address_street,
    address_city = v_vysledek.address_city,
    address_zip = v_vysledek.address_zip,
    address_country = v_vysledek.address_country,
    note = v_poznamka,
    info = v_info,
    -- Kdo odmítl žádosti o recenzi na kterékoli kartě, odmítá je dál.
    neposilat_zadost_o_recenzi = (coalesce(c.neposilat_zadost_o_recenzi, false) or coalesce(z.neposilat_zadost_o_recenzi, false))
  where id = p_cil and service_id = p_service;

  insert into public.customer_history (customer_id, service_id, changed_by, change_type, diff)
  values (p_cil, p_service, v_uid, 'merge', jsonb_build_object(
    'slouceno_z', jsonb_build_object('id', z.id, 'name', z.name, 'phone', z.phone, 'email', z.email, 'created_at', z.created_at),
    'pole', v_pole,
    'presunuto', v_presun,
    'souhlasy_prevzate', to_jsonb(v_souhlasy_prevzate)
  ));

  return jsonb_build_object('cil', p_cil, 'presunuto', v_presun, 'souhlasy_prevzate', to_jsonb(v_souhlasy_prevzate));
end;
$$;
revoke all on function public.zakaznik_sloucit(uuid, uuid, uuid, jsonb) from public, anon;
grant execute on function public.zakaznik_sloucit(uuid, uuid, uuid, jsonb) to authenticated;

-- ========== 3) Export ==========
-- Řádek na kartu (bez anonymizovaných), pevné řazení pro stránkování
-- přes .range(). celkem = počet všech řádků exportu.
create or replace function public.zakaznici_export(p_service uuid)
returns table (
  id uuid,
  jmeno text,
  telefon text,
  email text,
  firma text,
  ico text,
  dic text,
  ulice text,
  mesto text,
  psc text,
  zeme text,
  poznamka text,
  informace text,
  stitky text,
  pocet_zakazek bigint,
  posledni_zakazka timestamptz,
  zalozeno timestamptz,
  celkem bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not public.is_owner_or_admin(p_service) then
    raise exception 'Export zákazníků smí jen vlastník nebo správce servisu.' using errcode = '42501';
  end if;
  if p_service = any (public.vypnute_servisy()::uuid[]) then
    raise exception 'Servis je vypnutý nebo je vaše členství pozastavené.' using errcode = '42501';
  end if;
  return query
    select c.id, c.name, c.phone, c.email, c.company, c.ico, c.dic,
           c.address_street, c.address_city, c.address_zip, c.address_country,
           c.note, c.info,
           (select string_agg(t.name, ', ' order by lower(t.name))
              from public.customer_tag_links l join public.customer_tags t on t.id = l.tag_id
             where l.customer_id = c.id),
           (select count(*) from public.tickets k where k.customer_id = c.id and k.service_id = p_service and k.deleted_at is null),
           (select max(k.created_at) from public.tickets k where k.customer_id = c.id and k.service_id = p_service and k.deleted_at is null),
           c.created_at,
           count(*) over ()
      from public.customers c
     where c.service_id = p_service and c.anonymized_at is null
     order by c.created_at, c.id;
end;
$$;
revoke all on function public.zakaznici_export(uuid) from public, anon;
grant execute on function public.zakaznici_export(uuid) to authenticated;
