-- ============================================================================
-- Automatická faktura při změně stavu zakázky + souhrnná faktura za měsíc
-- ============================================================================
--
-- PROČ: Servis vystavuje fakturu ručně z detailu zakázky. Když zakázka přejde
-- do zvoleného stavu (typicky Vydáno), má faktura vzniknout sama – na firmu
-- zakázky (více IČO, vlastní číselná řada), se stejnými položkami, cenami
-- a slevou jako ruční „Vystavit fakturu“. Firemní zákazník se souhrnnou
-- fakturou za měsíc jednotlivé faktury nedostává; na začátku měsíce se mu
-- připraví koncept souhrnné faktury za předchozí měsíc.
--
-- KDE SE ROZHODUJE: na serveru, ať to platí z aplikace, servisního webu, API
-- i ze dvou zařízení najednou.
--   1) Trigger na tickets (změna stavu) jen založí řádek ve frontě
--      faktury_auto_zakazky. Primární klíč = ticket_id: jedna automatika na
--      zakázku. Hotový řádek se už nikdy nevrátí do fronty – ani když se stav
--      vrátí zpět a znovu.
--   2) Frontu zpracuje edge funkce faktury-automaticky (pg_cron každou minutu,
--      jen když ve frontě něco je; aplikace ji po změně stavu šťouchne hned).
--      Položky skládá SDÍLENÝ TS kód (_shared/fakturaZeZakazky.ts), tentýž,
--      který používá tlačítko „Vystavit fakturu“ – výpočet se neopisuje do SQL.
--   3) Zápis dělá jediná funkce faktura_auto_vytvor v jedné transakci se
--      zámkem řádku zakázky. Pravidla (přeskočit storno, reklamaci, 0 Kč,
--      souhrnného zákazníka, zakázku s jakoukoli fakturou) hlídá ona, ne
--      klient. Poslední pojistka je stávající unikátní index
--      invoice_tickets_zakazka_jednou.
--
-- POKLADNA: faktura sama nic neeviduje ani neodesílá (EET eviduje platbu –
-- pokladní pohyb). Automatická faktura jen PROPOJÍ existující platby zakázky
-- (pokladna_pohyby.invoice_id) a podle nich se označí jako uhrazená. Platba
-- přijatá až po vzniku faktury se propojí triggerem. Žádný pohyb nevzniká.
--
-- Výchozí stav: VYPNUTO u všech servisů (žádný řádek nastavení = vypnuto).
-- Migrace je aditivní a idempotentní.
-- ============================================================================

-- ── 1) Nastavení servisu ─────────────────────────────────────────────────────
create table if not exists public.faktury_auto_nastaveni (
  service_id uuid primary key references public.services(id) on delete cascade,
  zapnuto boolean not null default false,
  -- Klíč stavu zakázky (service_statuses.key), ve kterém faktura vznikne.
  stav_key text check (stav_key is null or char_length(stav_key) between 1 and 100),
  -- koncept = připraví koncept ke kontrole; vystavit = rovnou vystaví (číslo, splatnost).
  rezim text not null default 'koncept' check (rezim in ('koncept', 'vystavit')),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  constraint faktury_auto_nastaveni_stav_pri_zapnuti check (not zapnuto or stav_key is not null)
);

comment on table public.faktury_auto_nastaveni is
  'Automatická faktura při změně stavu zakázky (Nastavení → Fakturace a DPH). Bez řádku = vypnuto. Mění jen majitel/správce.';

-- Kdo a kdy naposledy měnil – plní server, klient to poslat nemusí.
create or replace function public.faktury_auto_nastaveni_kdo()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end;
$$;
drop trigger if exists trg_faktury_auto_nastaveni_kdo on public.faktury_auto_nastaveni;
create trigger trg_faktury_auto_nastaveni_kdo
  before insert or update on public.faktury_auto_nastaveni
  for each row execute function public.faktury_auto_nastaveni_kdo();

alter table public.faktury_auto_nastaveni enable row level security;
revoke all on public.faktury_auto_nastaveni from anon;
grant select, insert, update on public.faktury_auto_nastaveni to authenticated;
revoke delete, truncate, references, trigger on public.faktury_auto_nastaveni from authenticated;
grant all on public.faktury_auto_nastaveni to service_role;

drop policy if exists faktury_auto_nastaveni_select on public.faktury_auto_nastaveni;
create policy faktury_auto_nastaveni_select on public.faktury_auto_nastaveni
  for select to authenticated
  using (exists (select 1 from public.service_memberships m where m.service_id = faktury_auto_nastaveni.service_id and m.user_id = (select auth.uid())));

drop policy if exists faktury_auto_nastaveni_insert on public.faktury_auto_nastaveni;
create policy faktury_auto_nastaveni_insert on public.faktury_auto_nastaveni
  for insert to authenticated
  with check (public.is_owner_or_admin(service_id) and public.ma_modul(service_id, 'invoices'));

drop policy if exists faktury_auto_nastaveni_update on public.faktury_auto_nastaveni;
create policy faktury_auto_nastaveni_update on public.faktury_auto_nastaveni
  for update to authenticated
  using (public.is_owner_or_admin(service_id))
  with check (public.is_owner_or_admin(service_id) and public.ma_modul(service_id, 'invoices'));

-- Hradba přístupu (20260912130000): vypnutý servis nečte, bez „access“ nezapisuje.
drop policy if exists faktury_auto_nastaveni_jen_zapnuty_servis on public.faktury_auto_nastaveni;
create policy faktury_auto_nastaveni_jen_zapnuty_servis on public.faktury_auto_nastaveni
  as restrictive for select to authenticated
  using (not (service_id = any ((select public.vypnute_servisy())::uuid[])));
drop policy if exists faktury_auto_nastaveni_jen_s_pristupem_vlozeni on public.faktury_auto_nastaveni;
create policy faktury_auto_nastaveni_jen_s_pristupem_vlozeni on public.faktury_auto_nastaveni
  as restrictive for insert to authenticated
  with check (service_id = any (public.servisy_kde_smim_pracovat()));
drop policy if exists faktury_auto_nastaveni_jen_s_pristupem_zmena on public.faktury_auto_nastaveni;
create policy faktury_auto_nastaveni_jen_s_pristupem_zmena on public.faktury_auto_nastaveni
  as restrictive for update to authenticated
  using (service_id = any (public.servisy_kde_smim_pracovat()))
  with check (service_id = any (public.servisy_kde_smim_pracovat()));

drop trigger if exists trg_brana_zapisu on public.faktury_auto_nastaveni;
create trigger trg_brana_zapisu
  before insert or update or delete on public.faktury_auto_nastaveni
  for each row execute function public._brana_zapisu();

-- ── 2) Zákazník: souhrnná faktura za měsíc ───────────────────────────────────
alter table public.customers
  add column if not exists souhrnna_faktura_mesicne boolean not null default false;
comment on column public.customers.souhrnna_faktura_mesicne is
  'Zákazník dostává jednu souhrnnou fakturu za měsíc: jeho zakázky se automaticky jednotlivě nefakturují, na začátku měsíce se připraví koncept souhrnné faktury.';

-- Pro hledání souhrnných zákazníků (měsíční běh, kontrola u zakázky).
create index if not exists customers_souhrnna_faktura_idx
  on public.customers (service_id) where souhrnna_faktura_mesicne;

-- ── 3) Zdroj faktury „auto“ ──────────────────────────────────────────────────
-- Klient zdroj nastavit nesmí (trigger invoices_sloupce_api ho u přihlášeného
-- uživatele přepíše na app) – „auto“ zapíše jen server.
alter table public.invoices drop constraint if exists invoices_zdroj_check;
alter table public.invoices
  add constraint invoices_zdroj_check check (zdroj in ('app', 'api', 'auto'));
comment on column public.invoices.zdroj is
  'Kde faktura vznikla: app = v aplikaci, api = přes veřejné API (POST /v1/invoices), auto = automaticky při změně stavu zakázky nebo měsíční souhrnná faktura.';

create index if not exists invoices_auto_koncepty_idx
  on public.invoices (service_id) where zdroj = 'auto' and status = 'draft' and deleted_at is null;

-- ── 4) Fronta a výsledek automatické faktury zakázky ─────────────────────────
create table if not exists public.faktury_auto_zakazky (
  -- Jedna automatika na zakázku: hotový řádek se už nikdy nezpracuje znovu.
  ticket_id uuid primary key references public.tickets(id) on delete cascade,
  service_id uuid not null references public.services(id) on delete cascade,
  stav text not null default 'ceka' check (stav in ('ceka', 'zpracovava', 'hotovo', 'preskoceno', 'chyba')),
  -- Stav zakázky, který automatiku spustil.
  stav_zakazky text,
  rezim text check (rezim is null or rezim in ('koncept', 'vystavit')),
  invoice_id uuid references public.invoices(id) on delete set null,
  cislo text,
  -- Kód důvodu (preskoceno/chyba) a text pro člověka.
  duvod text,
  zprava text check (zprava is null or char_length(zprava) <= 500),
  pokusu integer not null default 0,
  zamceno_at timestamptz,
  zpracovano_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists faktury_auto_zakazky_ceka_idx
  on public.faktury_auto_zakazky (updated_at) where stav in ('ceka', 'zpracovava');
create index if not exists faktury_auto_zakazky_service_idx
  on public.faktury_auto_zakazky (service_id, stav);

comment on table public.faktury_auto_zakazky is
  'Automatická faktura zakázky: fronta (ceka/zpracovava) i výsledek (hotovo/preskoceno/chyba). Zapisuje jen server; člen servisu výsledek vidí v historii zakázky.';

alter table public.faktury_auto_zakazky enable row level security;
revoke all on public.faktury_auto_zakazky from anon, authenticated;
grant select on public.faktury_auto_zakazky to authenticated;
grant all on public.faktury_auto_zakazky to service_role;

drop policy if exists faktury_auto_zakazky_select on public.faktury_auto_zakazky;
create policy faktury_auto_zakazky_select on public.faktury_auto_zakazky
  for select to authenticated
  using (exists (select 1 from public.service_memberships m where m.service_id = faktury_auto_zakazky.service_id and m.user_id = (select auth.uid())));
-- §5: řádek vidí jen ten, kdo vidí zakázku (pobočky).
drop policy if exists faktury_auto_zakazky_jen_viditelne_zakazky on public.faktury_auto_zakazky;
create policy faktury_auto_zakazky_jen_viditelne_zakazky on public.faktury_auto_zakazky
  as restrictive for select to authenticated
  using (exists (select 1 from public.tickets t where t.id = faktury_auto_zakazky.ticket_id));
drop policy if exists faktury_auto_zakazky_jen_zapnuty_servis on public.faktury_auto_zakazky;
create policy faktury_auto_zakazky_jen_zapnuty_servis on public.faktury_auto_zakazky
  as restrictive for select to authenticated
  using (not (service_id = any ((select public.vypnute_servisy())::uuid[])));

drop trigger if exists trg_brana_zapisu on public.faktury_auto_zakazky;
create trigger trg_brana_zapisu
  before insert or update or delete on public.faktury_auto_zakazky
  for each row execute function public._brana_zapisu();

-- ── 5) Měsíční souhrnné koncepty ─────────────────────────────────────────────
create table if not exists public.faktury_auto_souhrny (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  -- Jedna faktura = jedna firma (IČO); null = hlavní firma.
  firma_id uuid references public.firmy(id) on delete cascade,
  -- RRRR-MM
  mesic text not null check (mesic ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  stav text not null check (stav in ('hotovo', 'chyba')),
  invoice_id uuid references public.invoices(id) on delete set null,
  cislo text,
  pocet_zakazek integer,
  zprava text check (zprava is null or char_length(zprava) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Pojistka proti dvojímu běhu: za měsíc, zákazníka a firmu nejvýš jeden koncept.
create unique index if not exists faktury_auto_souhrny_jednou
  on public.faktury_auto_souhrny (service_id, customer_id, coalesce(firma_id, '00000000-0000-0000-0000-000000000000'::uuid), mesic);

comment on table public.faktury_auto_souhrny is
  'Měsíční koncepty souhrnných faktur zákazníků se souhrnnou fakturou za měsíc. Zapisuje jen server (faktury-automaticky).';

alter table public.faktury_auto_souhrny enable row level security;
revoke all on public.faktury_auto_souhrny from anon, authenticated;
grant select on public.faktury_auto_souhrny to authenticated;
grant all on public.faktury_auto_souhrny to service_role;

drop policy if exists faktury_auto_souhrny_select on public.faktury_auto_souhrny;
create policy faktury_auto_souhrny_select on public.faktury_auto_souhrny
  for select to authenticated
  using (exists (select 1 from public.service_memberships m where m.service_id = faktury_auto_souhrny.service_id and m.user_id = (select auth.uid())));
drop policy if exists faktury_auto_souhrny_jen_zapnuty_servis on public.faktury_auto_souhrny;
create policy faktury_auto_souhrny_jen_zapnuty_servis on public.faktury_auto_souhrny
  as restrictive for select to authenticated
  using (not (service_id = any ((select public.vypnute_servisy())::uuid[])));

drop trigger if exists trg_brana_zapisu on public.faktury_auto_souhrny;
create trigger trg_brana_zapisu
  before insert or update or delete on public.faktury_auto_souhrny
  for each row execute function public._brana_zapisu();

-- ── 6) Trigger: zakázka přešla do zvoleného stavu → do fronty ────────────────
-- Nic nepočítá a nic nevystavuje – jen zařadí. Chyba tady nikdy nezastaví
-- změnu stavu. Přeskočený nebo chybný řádek se při dalším vstupu do stavu
-- vrátí do fronty (zakázka mohla mezitím dostat cenu); hotový nikdy.
create or replace function public.faktura_auto_po_zmene_stavu()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rezim text;
begin
  if new.status is not distinct from old.status or new.deleted_at is not null or coalesce(new.ukazka, false) then
    return null;
  end if;
  begin
    select n.rezim into v_rezim
      from public.faktury_auto_nastaveni n
     where n.service_id = new.service_id and n.zapnuto and n.stav_key = new.status;
    if not found then
      return null;
    end if;
    insert into public.faktury_auto_zakazky (ticket_id, service_id, stav, stav_zakazky, rezim)
    values (new.id, new.service_id, 'ceka', new.status, v_rezim)
    on conflict (ticket_id) do update
      set stav = 'ceka', stav_zakazky = excluded.stav_zakazky, rezim = excluded.rezim,
          duvod = null, zprava = null, pokusu = 0, zamceno_at = null, updated_at = now()
      where public.faktury_auto_zakazky.stav in ('preskoceno', 'chyba');
  exception when others then
    raise warning 'faktura_auto_po_zmene_stavu (zakázka %): %', new.id, sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function public.faktura_auto_po_zmene_stavu() from public, anon, authenticated;

drop trigger if exists trg_faktura_auto_po_zmene_stavu on public.tickets;
create trigger trg_faktura_auto_po_zmene_stavu
  after update of status on public.tickets
  for each row execute function public.faktura_auto_po_zmene_stavu();

-- ── 7) Převzetí řádků fronty (edge funkce) ───────────────────────────────────
-- skip locked: dvě souběžná volání (cron + šťouchnutí z aplikace) si řádek
-- nerozeberou dvakrát. Řádek visící ve „zpracovava“ déle než 10 minut (pád
-- funkce uprostřed) se vezme znovu – faktura_auto_vytvor pak sama pozná,
-- jestli faktura mezitím vznikla.
create or replace function public.faktura_auto_vezmi(p_limit integer default 20, p_ticket_id uuid default null)
returns setof public.faktury_auto_zakazky
language sql
security definer
set search_path = public
as $$
  update public.faktury_auto_zakazky f
     set stav = 'zpracovava', zamceno_at = now(), pokusu = f.pokusu + 1, updated_at = now()
   where f.ticket_id in (
     select x.ticket_id from public.faktury_auto_zakazky x
      where (x.stav = 'ceka' or (x.stav = 'zpracovava' and x.zamceno_at < now() - interval '10 minutes'))
        and (p_ticket_id is null or x.ticket_id = p_ticket_id)
        and x.pokusu < 5
      order by x.updated_at
      limit greatest(1, least(coalesce(p_limit, 20), 100))
      for update skip locked
   )
  returning f.*;
$$;
revoke all on function public.faktura_auto_vezmi(integer, uuid) from public, anon, authenticated;
grant execute on function public.faktura_auto_vezmi(integer, uuid) to service_role;

-- Výsledek, který edge funkce zjistí sama (chyba při skládání, nedostupný modul).
create or replace function public.faktura_auto_vysledek(p_ticket_id uuid, p_stav text, p_duvod text, p_zprava text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.faktury_auto_zakazky
     set stav = case when p_stav in ('preskoceno', 'chyba', 'ceka') then p_stav else 'chyba' end,
         duvod = left(p_duvod, 60), zprava = left(p_zprava, 500),
         zamceno_at = null, zpracovano_at = now(), updated_at = now()
   where ticket_id = p_ticket_id and stav in ('ceka', 'zpracovava');
$$;
revoke all on function public.faktura_auto_vysledek(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.faktura_auto_vysledek(uuid, text, text, text) to service_role;

-- ── 8) Platby z pokladny → faktura ───────────────────────────────────────────
-- Zaplaceno na zakázku = příjmy (zakázka, záloha, faktura) mínus jejich storna,
-- bez zaokrouhlení – stejně jako zaplacenoPodleZakazek v src/lib/pokladna.ts.
-- Funkce jen přiřadí invoice_id existujícím platbám a podle nich označí
-- fakturu jako uhrazenou. Žádný pohyb nezakládá ani nemění částku.
create or replace function public.faktura_auto_propoj_platby(p_invoice_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  inv record;
  v_zaplaceno numeric := 0;
  v_zpusob text;
  v_kdy timestamptz;
  v_propojeno integer := 0;
begin
  select i.id, i.service_id, i.ticket_id, i.status, i.total, i.kind, i.zdroj, i.deleted_at
    into inv
    from public.invoices i where i.id = p_invoice_id
   for update;
  if inv.id is null or inv.deleted_at is not null or inv.zdroj <> 'auto' or coalesce(inv.kind, 'invoice') <> 'invoice'
     or inv.ticket_id is null or inv.status = 'cancelled' then
    return jsonb_build_object('propojeno', 0, 'zaplaceno', false);
  end if;

  -- Platby zakázky bez faktury (a nestornované) dostanou odkaz na fakturu.
  update public.pokladna_pohyby p
     set invoice_id = inv.id
   where p.ticket_id = inv.ticket_id
     and p.service_id = inv.service_id
     and p.invoice_id is null
     and p.smer = 'prijem'
     and p.druh in ('zakazka', 'zaloha', 'faktura')
     and not exists (select 1 from public.pokladna_pohyby s where s.storno_id = p.id);
  get diagnostics v_propojeno = row_count;

  select coalesce(sum(case when p.smer = 'prijem' then 1 else -1 end * (p.castka - p.zaokrouhleni)), 0),
         max(p.created_at) filter (where p.smer = 'prijem')
    into v_zaplaceno, v_kdy
    from public.pokladna_pohyby p
   where p.ticket_id = inv.ticket_id
     and p.service_id = inv.service_id
     and coalesce(case when p.druh = 'storno' then p.puvodni_druh end, p.druh) in ('zakazka', 'zaloha', 'faktura');

  -- Způsob: poslední nestornovaná platba za zakázku, jinak největší příjem.
  select p.zpusob into v_zpusob
    from public.pokladna_pohyby p
   where p.ticket_id = inv.ticket_id and p.service_id = inv.service_id
     and p.smer = 'prijem' and p.druh in ('zakazka', 'zaloha', 'faktura')
     and not exists (select 1 from public.pokladna_pohyby s where s.storno_id = p.id)
   order by (p.druh in ('zakazka', 'faktura')) desc, p.created_at desc, p.castka desc
   limit 1;

  -- Faktura je v korunách zaokrouhlená, hotovost taky: tolerance pod 1 Kč.
  if v_zaplaceno <= 0 or v_zaplaceno < inv.total - 0.99 or v_zpusob is null then
    return jsonb_build_object('propojeno', v_propojeno, 'zaplaceno', false, 'castka', v_zaplaceno);
  end if;

  if inv.status in ('issued', 'sent', 'overdue') then
    update public.invoices
       set status = 'paid', paid_at = coalesce(v_kdy, now()), payment_method = v_zpusob
     where id = inv.id;
    insert into public.invoice_events (invoice_id, type, payload)
    values (inv.id, 'status_changed', jsonb_build_object('from', inv.status, 'to', 'paid', 'pokladna', 'platba zakázky', 'zdroj', 'auto'));
  elsif inv.status = 'draft' then
    -- Koncept se zaplatit nedá; způsob platby se předvyplní a při vystavení
    -- se faktura označí jako uhrazená (trigger invoices_auto_zaplaceno_pri_vystaveni).
    update public.invoices set payment_method = v_zpusob where id = inv.id and payment_method is distinct from v_zpusob;
  end if;
  return jsonb_build_object('propojeno', v_propojeno, 'zaplaceno', inv.status <> 'draft', 'castka', v_zaplaceno, 'zpusob', v_zpusob);
end;
$$;
revoke all on function public.faktura_auto_propoj_platby(uuid) from public, anon, authenticated;
grant execute on function public.faktura_auto_propoj_platby(uuid) to service_role;

-- Platba přijatá až po vzniku automatické faktury: propojí se hned.
-- Platba, která fakturu nese sama (pokladna_zaplatit s p_invoice_id), se nemění.
create or replace function public.pokladna_pohyby_k_auto_fakture()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invoice uuid;
begin
  if new.ticket_id is null or new.invoice_id is not null or new.smer <> 'prijem'
     or new.druh not in ('zakazka', 'zaloha', 'faktura') then
    return null;
  end if;
  select i.id into v_invoice
    from public.invoices i
   where i.ticket_id = new.ticket_id and i.service_id = new.service_id
     and i.zdroj = 'auto' and coalesce(i.kind, 'invoice') = 'invoice'
     and i.deleted_at is null and i.status <> 'cancelled'
   order by i.created_at desc
   limit 1;
  if v_invoice is not null then
    begin
      perform public.faktura_auto_propoj_platby(v_invoice);
    exception when others then
      -- Platba musí projít vždy; propojení se dá dohnat.
      raise warning 'pokladna_pohyby_k_auto_fakture (pohyb %, faktura %): %', new.id, v_invoice, sqlerrm;
    end;
  end if;
  return null;
end;
$$;
revoke all on function public.pokladna_pohyby_k_auto_fakture() from public, anon, authenticated;

drop trigger if exists trg_pokladna_pohyby_k_auto_fakture on public.pokladna_pohyby;
create trigger trg_pokladna_pohyby_k_auto_fakture
  after insert on public.pokladna_pohyby
  for each row execute function public.pokladna_pohyby_k_auto_fakture();

-- Koncept automatické faktury, jehož zakázka je zaplacená přes pokladnu,
-- se při vystavení rovnou označí jako uhrazený.
create or replace function public.invoices_auto_zaplaceno_pri_vystaveni()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_zaplaceno numeric;
  v_kdy timestamptz;
begin
  -- old.zdroj: klient při úpravě posílá celý řádek, zdroj mu přepíše až trg_invoices_sloupce_api.
  if old.zdroj <> 'auto' or old.status <> 'draft' or new.status <> 'issued' or new.ticket_id is null
     or coalesce(new.kind, 'invoice') <> 'invoice' or new.deleted_at is not null then
    return new;
  end if;
  select coalesce(sum(case when p.smer = 'prijem' then 1 else -1 end * (p.castka - p.zaokrouhleni)), 0),
         max(p.created_at) filter (where p.smer = 'prijem')
    into v_zaplaceno, v_kdy
    from public.pokladna_pohyby p
   where p.ticket_id = new.ticket_id and p.service_id = new.service_id
     and coalesce(case when p.druh = 'storno' then p.puvodni_druh end, p.druh) in ('zakazka', 'zaloha', 'faktura');
  if v_zaplaceno > 0 and v_zaplaceno >= new.total - 0.99
     and exists (select 1 from public.pokladna_pohyby p where p.invoice_id = new.id and p.smer = 'prijem') then
    new.status := 'paid';
    new.paid_at := coalesce(v_kdy, now());
    new.payment_method := coalesce(new.payment_method, 'cash');
  end if;
  return new;
end;
$$;
revoke all on function public.invoices_auto_zaplaceno_pri_vystaveni() from public, anon, authenticated;

drop trigger if exists trg_invoices_auto_zaplaceno_pri_vystaveni on public.invoices;
create trigger trg_invoices_auto_zaplaceno_pri_vystaveni
  before update of status on public.invoices
  for each row execute function public.invoices_auto_zaplaceno_pri_vystaveni();

-- ── 9) Vytvoření automatické faktury zakázky ─────────────────────────────────
--
-- p_faktura (složil _shared/fakturaZeZakazky.ts + fakturyApi.ts v edge funkci):
--   customer_name, customer_ico, customer_dic, customer_address, customer_email,
--   customer_phone, supplier_* , issue_date, due_date, taxable_date,
--   subtotal, vat_amount, total, rounding
-- p_polozky: [{ sort_order, name, qty, unit, unit_price, vat_rate, line_total }]
--
-- Vrací { stav: hotovo|preskoceno|chyba, duvod?, zprava?, invoice_id?, cislo? }.
-- Pravidla se kontrolují TADY, pod zámkem řádku zakázky – dvě souběžná volání
-- se seřadí a druhé uvidí hotový řádek fronty nebo fakturu prvního.
create or replace function public.faktura_auto_vytvor(p_ticket_id uuid, p_faktura jsonb, p_polozky jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.tickets%rowtype;
  f public.faktury_auto_zakazky%rowtype;
  n public.faktury_auto_nastaveni%rowtype;
  v_label text;
  v_cislo_jine text;
  v_kod text := '';
  v_firma_archiv boolean;
  v_issue date := coalesce(nullif(p_faktura->>'issue_date', '')::date, (now() at time zone 'Europe/Prague')::date);
  v_total numeric := coalesce((p_faktura->>'total')::numeric, 0);
  v_status text;
  v_zprava text;
  v_cislo text;
  v_vs text;
  v_id uuid;
  v_platby jsonb;
  -- Důvod přeskočení { duvod, zprava }; null = fakturovat.
  v_vysledek jsonb;
begin
  select * into t from public.tickets where id = p_ticket_id for update;
  select * into f from public.faktury_auto_zakazky where ticket_id = p_ticket_id for update;
  if f.ticket_id is null then
    return jsonb_build_object('stav', 'chyba', 'duvod', 'fronta', 'zprava', 'Zakázka není ve frontě automatické faktury.');
  end if;
  if f.stav not in ('ceka', 'zpracovava') then
    -- Už zpracované (souběžné volání) – vrátí se výsledek, nic se nevytváří.
    return jsonb_build_object('stav', f.stav, 'duvod', f.duvod, 'zprava', f.zprava, 'invoice_id', f.invoice_id, 'cislo', f.cislo);
  end if;

  select * into n from public.faktury_auto_nastaveni where service_id = f.service_id;
  select s.label into v_label from public.service_statuses s where s.service_id = t.service_id and s.key = t.status;

  v_vysledek := case
    when t.id is null or t.deleted_at is not null then
      jsonb_build_object('duvod', 'smazana', 'zprava', 'Zakázka je smazaná.')
    when coalesce(t.ukazka, false) then
      jsonb_build_object('duvod', 'ukazka', 'zprava', 'Ukázková zakázka se nefakturuje.')
    when n.service_id is null or not n.zapnuto then
      jsonb_build_object('duvod', 'vypnuto', 'zprava', 'Automatická faktura je v Nastavení vypnutá.')
    when t.status is distinct from n.stav_key then
      jsonb_build_object('duvod', 'stav_zmenen', 'zprava', 'Zakázka mezitím změnila stav – faktura se nevytvořila.')
    when not public.ma_modul(t.service_id, 'invoices') then
      jsonb_build_object('duvod', 'modul', 'zprava', 'Servis nemá zapnutou Fakturaci.')
    when public.stav_je_storno(t.status, v_label) then
      jsonb_build_object('duvod', 'storno', 'zprava', 'Stornovaná zakázka se nefakturuje.')
    when coalesce(t.warranty_claim, false)
      or coalesce(t.status, '') ~* 'reklam' or coalesce(v_label, '') ~* 'reklam'
      or exists (select 1 from public.ticket_history h where h.ticket_id = t.id and h.action = 'created_from_warranty_claim') then
      jsonb_build_object('duvod', 'reklamace', 'zprava', 'Reklamace a záruční oprava se automaticky nefakturují.')
    else null
  end;

  -- Zakázka, která už má JAKOUKOLI fakturu (i stornovanou, zálohovou nebo souhrnnou), se nefakturuje.
  if v_vysledek is null then
    select coalesce(nullif(i.number, ''), 'koncept') into v_cislo_jine
      from public.invoices i
     where i.deleted_at is null
       and (i.ticket_id = t.id or exists (select 1 from public.invoice_tickets it where it.invoice_id = i.id and it.ticket_id = t.id))
     order by i.created_at
     limit 1;
    if v_cislo_jine is not null then
      v_vysledek := jsonb_build_object('duvod', 'vyfakturovano', 'zprava', format('Zakázka už má fakturu %s.', v_cislo_jine));
    end if;
  end if;

  -- Souhrnná faktura za měsíc: karta zákazníka, nebo jiná karta se stejným IČO.
  if v_vysledek is null and exists (
    select 1 from public.customers c
     where c.service_id = t.service_id and c.souhrnna_faktura_mesicne
       and (c.id = t.customer_id
         or (nullif(regexp_replace(coalesce(c.ico, ''), '\s', '', 'g'), '') is not null
             and regexp_replace(coalesce(c.ico, ''), '\s', '', 'g') = regexp_replace(coalesce(t.customer_ico, ''), '\s', '', 'g')))
  ) then
    v_vysledek := jsonb_build_object('duvod', 'souhrnna', 'zprava', 'Zákazník má souhrnnou fakturu za měsíc – zakázka půjde do ní.');
  end if;

  if v_vysledek is null and (v_total <= 0 or jsonb_typeof(p_polozky) <> 'array' or jsonb_array_length(p_polozky) = 0) then
    v_vysledek := jsonb_build_object('duvod', 'nula', 'zprava', 'Zakázka je za 0 Kč nebo nemá ceny – faktura se nevytvořila.');
  end if;

  if v_vysledek is not null then
    update public.faktury_auto_zakazky
       set stav = 'preskoceno', duvod = v_vysledek->>'duvod', zprava = v_vysledek->>'zprava',
           zamceno_at = null, zpracovano_at = now(), updated_at = now()
     where ticket_id = p_ticket_id;
    return v_vysledek || jsonb_build_object('stav', 'preskoceno');
  end if;

  -- Firma zakázky → vlastní číselná řada (FV, FVB, FVC…).
  if t.firma_id is not null then
    select fi.kod, fi.archivovana into v_kod, v_firma_archiv from public.firmy fi where fi.id = t.firma_id and fi.service_id = t.service_id;
    if v_kod is null or coalesce(v_firma_archiv, false) then
      update public.faktury_auto_zakazky
         set stav = 'chyba', duvod = 'firma', zprava = 'Firma zakázky je archivovaná nebo neexistuje – vystavte fakturu ručně.',
             zamceno_at = null, zpracovano_at = now(), updated_at = now()
       where ticket_id = p_ticket_id;
      return jsonb_build_object('stav', 'chyba', 'duvod', 'firma', 'zprava', 'Firma zakázky je archivovaná nebo neexistuje – vystavte fakturu ručně.');
    end if;
  end if;

  -- Vystavit jen s úplnými údaji; jinak koncept a vysvětlení.
  v_status := 'draft';
  if n.rezim = 'vystavit' then
    if nullif(btrim(coalesce(p_faktura->>'customer_name', '')), '') is null then
      v_zprava := 'Chybí odběratel – připraven koncept ke kontrole.';
    elsif nullif(btrim(coalesce(p_faktura->>'supplier_name', '')), '') is null then
      v_zprava := 'Chybí údaje firmy (dodavatel) – připraven koncept ke kontrole.';
    else
      v_status := 'issued';
    end if;
  end if;

  begin
    v_cislo := public.next_invoice_number(t.service_id, 'FV' || coalesce(v_kod, ''), extract(year from v_issue)::int);
    v_vs := left('1' || regexp_replace(v_cislo, '[^0-9]', '', 'g'), 10);
    insert into public.invoices (
      service_id, kind, status, number, variable_symbol, zdroj,
      customer_id, ticket_id, firma_id, branch_id,
      issue_date, due_date, taxable_date, currency,
      subtotal, vat_amount, total, rounding,
      supplier_name, supplier_ico, supplier_dic, supplier_address, supplier_email, supplier_phone,
      supplier_bank_account, supplier_iban, supplier_swift,
      customer_name, customer_ico, customer_dic, customer_address, customer_email, customer_phone
    ) values (
      t.service_id, 'invoice', v_status, v_cislo, v_vs, 'auto',
      t.customer_id, t.id, t.firma_id, t.branch_id,
      v_issue, coalesce(nullif(p_faktura->>'due_date', '')::date, v_issue + 14),
      coalesce(nullif(p_faktura->>'taxable_date', '')::date, v_issue), 'CZK',
      coalesce((p_faktura->>'subtotal')::numeric, 0), coalesce((p_faktura->>'vat_amount')::numeric, 0), v_total,
      coalesce((p_faktura->>'rounding')::numeric, 0),
      nullif(p_faktura->>'supplier_name', ''), nullif(p_faktura->>'supplier_ico', ''), nullif(p_faktura->>'supplier_dic', ''),
      nullif(p_faktura->>'supplier_address', ''), nullif(p_faktura->>'supplier_email', ''), nullif(p_faktura->>'supplier_phone', ''),
      nullif(p_faktura->>'supplier_bank_account', ''), nullif(p_faktura->>'supplier_iban', ''), nullif(p_faktura->>'supplier_swift', ''),
      nullif(p_faktura->>'customer_name', ''), nullif(p_faktura->>'customer_ico', ''), nullif(p_faktura->>'customer_dic', ''),
      nullif(p_faktura->>'customer_address', ''), nullif(p_faktura->>'customer_email', ''), nullif(p_faktura->>'customer_phone', '')
    )
    returning id into v_id;
  exception when unique_violation then
    -- Zakázka mezitím dostala fakturu jinou cestou (ruční, souhrnná, API):
    -- unikátní index invoice_tickets_zakazka_jednou. Číslo z řady se vrátí.
    update public.faktury_auto_zakazky
       set stav = 'preskoceno', duvod = 'vyfakturovano', zprava = 'Zakázka mezitím dostala fakturu jinou cestou.',
           zamceno_at = null, zpracovano_at = now(), updated_at = now()
     where ticket_id = p_ticket_id;
    return jsonb_build_object('stav', 'preskoceno', 'duvod', 'vyfakturovano', 'zprava', 'Zakázka mezitím dostala fakturu jinou cestou.');
  end;

  insert into public.invoice_items (invoice_id, sort_order, name, qty, unit, unit_price, vat_rate, line_total)
  select v_id, x.sort_order, x.name, x.qty, x.unit, x.unit_price, x.vat_rate, x.line_total
    from jsonb_to_recordset(p_polozky) as x(sort_order int, name text, qty numeric, unit text, unit_price numeric, vat_rate numeric, line_total numeric);

  insert into public.invoice_events (invoice_id, type, payload)
  values (v_id, 'created', jsonb_build_object(
    'number', v_cislo, 'total', v_total, 'items_count', jsonb_array_length(p_polozky),
    'zdroj', 'auto', 'zakazka', t.code, 'stav_zakazky', t.status));
  if v_status = 'issued' then
    insert into public.invoice_events (invoice_id, type, payload)
    values (v_id, 'status_changed', jsonb_build_object('from', 'draft', 'to', 'issued', 'zdroj', 'auto'));
  end if;

  v_platby := public.faktura_auto_propoj_platby(v_id);

  update public.faktury_auto_zakazky
     set stav = 'hotovo', invoice_id = v_id, cislo = v_cislo, rezim = n.rezim,
         duvod = case when v_status = 'draft' then 'koncept' else 'vystaveno' end,
         zprava = coalesce(v_zprava, case when coalesce((v_platby->>'zaplaceno')::boolean, false) then 'Zaplaceno v pokladně.' end),
         zamceno_at = null, zpracovano_at = now(), updated_at = now()
   where ticket_id = p_ticket_id;

  return jsonb_build_object('stav', 'hotovo', 'invoice_id', v_id, 'cislo', v_cislo,
    'status', (select status from public.invoices where id = v_id), 'zprava', v_zprava, 'platby', v_platby);
end;
$$;
revoke all on function public.faktura_auto_vytvor(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.faktura_auto_vytvor(uuid, jsonb, jsonb) to service_role;

-- ── 10) Koncept souhrnné faktury za měsíc ────────────────────────────────────
-- p_vazby: [{ ticket_id, castka }] – zakázky, které faktura kryje.
-- Vrací { stav: hotovo|existuje|chyba, invoice_id?, cislo?, zprava? }.
create or replace function public.faktura_auto_souhrn_vytvor(
  p_service_id uuid,
  p_customer_id uuid,
  p_firma_id uuid,
  p_mesic text,
  p_faktura jsonb,
  p_polozky jsonb,
  p_vazby jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existuje record;
  v_kod text := '';
  v_issue date := coalesce(nullif(p_faktura->>'issue_date', '')::date, (now() at time zone 'Europe/Prague')::date);
  v_cislo text;
  v_vs text;
  v_id uuid;
  v_chyba text;
begin
  if p_service_id is null or p_customer_id is null or p_mesic !~ '^\d{4}-(0[1-9]|1[0-2])$'
     or jsonb_typeof(p_polozky) <> 'array' or jsonb_array_length(p_polozky) = 0
     or jsonb_typeof(p_vazby) <> 'array' or jsonb_array_length(p_vazby) = 0 then
    raise exception 'Neplatný požadavek' using errcode = '22023';
  end if;
  if not exists (select 1 from public.customers c where c.id = p_customer_id and c.service_id = p_service_id) then
    raise exception 'Zákazník do servisu nepatří' using errcode = '22023';
  end if;
  if p_firma_id is not null then
    select fi.kod into v_kod from public.firmy fi where fi.id = p_firma_id and fi.service_id = p_service_id and not fi.archivovana;
    if v_kod is null then
      raise exception 'Firma do servisu nepatří nebo je archivovaná' using errcode = '22023';
    end if;
  end if;

  -- Zámek na zákazníka a měsíc: souběžný běh (cron + tlačítko) čeká a pak uvidí hotový řádek.
  perform pg_advisory_xact_lock(hashtextextended('faktura_auto_souhrn:' || p_service_id || ':' || p_customer_id || ':' || coalesce(p_firma_id::text, '-') || ':' || p_mesic, 0));

  select s.id, s.stav, s.invoice_id, s.cislo into v_existuje
    from public.faktury_auto_souhrny s
   where s.service_id = p_service_id and s.customer_id = p_customer_id
     and coalesce(s.firma_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(p_firma_id, '00000000-0000-0000-0000-000000000000'::uuid)
     and s.mesic = p_mesic;
  if v_existuje.id is not null and v_existuje.stav = 'hotovo' then
    return jsonb_build_object('stav', 'existuje', 'invoice_id', v_existuje.invoice_id, 'cislo', v_existuje.cislo);
  end if;

  begin
    v_cislo := public.next_invoice_number(p_service_id, 'FV' || coalesce(v_kod, ''), extract(year from v_issue)::int);
    v_vs := left('1' || regexp_replace(v_cislo, '[^0-9]', '', 'g'), 10);
    insert into public.invoices (
      service_id, kind, status, number, variable_symbol, zdroj,
      customer_id, ticket_id, firma_id, branch_id,
      issue_date, due_date, taxable_date, currency, notes,
      subtotal, vat_amount, total, rounding,
      supplier_name, supplier_ico, supplier_dic, supplier_address, supplier_email, supplier_phone,
      supplier_bank_account, supplier_iban, supplier_swift,
      customer_name, customer_ico, customer_dic, customer_address, customer_email, customer_phone
    ) values (
      p_service_id, 'invoice', 'draft', v_cislo, v_vs, 'auto',
      p_customer_id, null, p_firma_id, nullif(p_faktura->>'branch_id', '')::uuid,
      v_issue, coalesce(nullif(p_faktura->>'due_date', '')::date, v_issue + 14),
      coalesce(nullif(p_faktura->>'taxable_date', '')::date, v_issue), 'CZK', nullif(p_faktura->>'notes', ''),
      coalesce((p_faktura->>'subtotal')::numeric, 0), coalesce((p_faktura->>'vat_amount')::numeric, 0),
      coalesce((p_faktura->>'total')::numeric, 0), coalesce((p_faktura->>'rounding')::numeric, 0),
      nullif(p_faktura->>'supplier_name', ''), nullif(p_faktura->>'supplier_ico', ''), nullif(p_faktura->>'supplier_dic', ''),
      nullif(p_faktura->>'supplier_address', ''), nullif(p_faktura->>'supplier_email', ''), nullif(p_faktura->>'supplier_phone', ''),
      nullif(p_faktura->>'supplier_bank_account', ''), nullif(p_faktura->>'supplier_iban', ''), nullif(p_faktura->>'supplier_swift', ''),
      nullif(p_faktura->>'customer_name', ''), nullif(p_faktura->>'customer_ico', ''), nullif(p_faktura->>'customer_dic', ''),
      nullif(p_faktura->>'customer_address', ''), nullif(p_faktura->>'customer_email', ''), nullif(p_faktura->>'customer_phone', '')
    )
    returning id into v_id;

    insert into public.invoice_items (invoice_id, sort_order, name, qty, unit, unit_price, vat_rate, line_total)
    select v_id, x.sort_order, x.name, x.qty, x.unit, x.unit_price, x.vat_rate, x.line_total
      from jsonb_to_recordset(p_polozky) as x(sort_order int, name text, qty numeric, unit text, unit_price numeric, vat_rate numeric, line_total numeric);

    -- Zakázky jen tohoto servisu; trigger invoice_tickets_pred_vlozenim odmítne
    -- zakázku, která už je na jiné nestornované faktuře.
    insert into public.invoice_tickets (invoice_id, ticket_id, service_id, castka)
    select v_id, x.ticket_id, p_service_id, x.castka
      from jsonb_to_recordset(p_vazby) as x(ticket_id uuid, castka numeric)
      join public.tickets tk on tk.id = x.ticket_id and tk.service_id = p_service_id and tk.deleted_at is null;
    if (select count(*) from public.invoice_tickets where invoice_id = v_id) <> jsonb_array_length(p_vazby) then
      raise exception 'Zakázka do servisu nepatří nebo je smazaná' using errcode = '22023';
    end if;

    insert into public.invoice_events (invoice_id, type, payload)
    values (v_id, 'created', jsonb_build_object(
      'number', v_cislo, 'total', (p_faktura->>'total')::numeric, 'items_count', jsonb_array_length(p_polozky),
      'zdroj', 'auto', 'souhrn', p_mesic, 'zakazek', jsonb_array_length(p_vazby)));

    insert into public.faktury_auto_souhrny (service_id, customer_id, firma_id, mesic, stav, invoice_id, cislo, pocet_zakazek)
    values (p_service_id, p_customer_id, p_firma_id, p_mesic, 'hotovo', v_id, v_cislo, jsonb_array_length(p_vazby))
    on conflict (service_id, customer_id, coalesce(firma_id, '00000000-0000-0000-0000-000000000000'::uuid), mesic)
    do update set stav = 'hotovo', invoice_id = excluded.invoice_id, cislo = excluded.cislo,
                  pocet_zakazek = excluded.pocet_zakazek, zprava = null, updated_at = now();
  exception when unique_violation or sqlstate '22023' then
    get stacked diagnostics v_chyba = message_text;
    v_chyba := case when v_chyba like 'Zakázka je už vyfakturovaná%' then v_chyba
                    when v_chyba like 'Zakázka do servisu%' then v_chyba
                    else 'Souhrnnou fakturu se nepodařilo připravit: ' || v_chyba end;
    insert into public.faktury_auto_souhrny (service_id, customer_id, firma_id, mesic, stav, zprava)
    values (p_service_id, p_customer_id, p_firma_id, p_mesic, 'chyba', left(v_chyba, 500))
    on conflict (service_id, customer_id, coalesce(firma_id, '00000000-0000-0000-0000-000000000000'::uuid), mesic)
    do update set stav = 'chyba', zprava = excluded.zprava, updated_at = now()
    where public.faktury_auto_souhrny.stav <> 'hotovo';
    return jsonb_build_object('stav', 'chyba', 'zprava', v_chyba);
  end;

  return jsonb_build_object('stav', 'hotovo', 'invoice_id', v_id, 'cislo', v_cislo);
end;
$$;
revoke all on function public.faktura_auto_souhrn_vytvor(uuid, uuid, uuid, text, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.faktura_auto_souhrn_vytvor(uuid, uuid, uuid, text, jsonb, jsonb, jsonb) to service_role;

-- ── 11) Plánované spouštění (pg_cron → pg_net → edge funkce) ─────────────────
-- Tajemství sdílí s automatizacemi (Vault automations_cron_secret) – žádné nové
-- nastavení při nasazení. Bez pg_net / tajemství tik nic nepošle, ale nespadne.
create or replace function public.faktury_auto_tick(p_rezim text default 'fronta')
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_secret text;
  v_request_id bigint;
begin
  -- Fronta: edge funkce se volá, jen když v ní něco čeká.
  if p_rezim = 'fronta' and not exists (
    select 1 from public.faktury_auto_zakazky
     where (stav = 'ceka' or (stav = 'zpracovava' and zamceno_at < now() - interval '10 minutes')) and pokusu < 5
  ) then
    return;
  end if;
  -- Souhrny: jen když nějaký servis má zákazníka se souhrnnou fakturou.
  if p_rezim = 'souhrny' and not exists (select 1 from public.customers where souhrnna_faktura_mesicne) then
    return;
  end if;
  if not exists (select 1 from pg_extension where extname = 'pg_net') then
    raise notice 'pg_net není zapnutý – faktury_auto_tick nemá jak zavolat edge funkci.';
    return;
  end if;
  v_secret := public.automations_cron_secret();
  if v_secret is null or v_secret = '' then
    raise notice 'Chybí tajemství automations_cron_secret ve Vaultu – tik se přeskočil.';
    return;
  end if;
  select net.http_post(
    url := 'https://ijtvcgolsdsrquqbvjrz.supabase.co/functions/v1/faktury-automaticky',
    body := jsonb_build_object('mode', case when p_rezim = 'souhrny' then 'souhrny-vse' else 'fronta' end, 'secret', v_secret),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 60000
  ) into v_request_id;
end;
$$;
revoke all on function public.faktury_auto_tick(text) from public, anon, authenticated;
grant execute on function public.faktury_auto_tick(text) to service_role;

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron není k dispozici – automatická faktura se zpracuje jen po šťouchnutí z aplikace.';
    return;
  end if;
  create extension if not exists pg_cron;
  perform cron.unschedule('jobi-faktury-auto') where exists (select 1 from cron.job where jobname = 'jobi-faktury-auto');
  perform cron.schedule('jobi-faktury-auto', '* * * * *', 'SELECT public.faktury_auto_tick(''fronta'')');
  perform cron.unschedule('jobi-faktury-souhrny') where exists (select 1 from cron.job where jobname = 'jobi-faktury-souhrny');
  -- 1. den v měsíci ve 3:10 UTC (4:10 / 5:10 pražského času).
  perform cron.schedule('jobi-faktury-souhrny', '10 3 1 * *', 'SELECT public.faktury_auto_tick(''souhrny'')');
exception
  when insufficient_privilege or undefined_table or undefined_function or undefined_object then
    raise notice 'pg_cron se nepodařilo nastavit (%). faktury_auto_tick() naplánuj ručně.', sqlerrm;
end $$;
