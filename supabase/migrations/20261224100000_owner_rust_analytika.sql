-- ============================================================================
-- Owner 2.0, etapa 7 (proud D): agregace pro zdraví, porovnání, adopci,
-- konverze a měsíční report
-- ============================================================================
--
-- PROČ: obrazovky růstu a produktové analytiky potřebují čísla za libovolné
-- období a po týdnech/měsících pro všechny servisy. Čtení řádků z prohlížeče
-- (350 000 zakázek v zátěžových datech) to nezvládne a čísla by byla neúplná.
--
-- CO (jen čtecí funkce, žádné tabulky, žádná druhá evidence, bez backfillu):
--   rust_tydenni_rady       – týdenní řady (7 pražských dnů končících dneškem):
--                             založené, dokončené, aktivní dny – vlastní historie servisu
--   rust_aktivita_obdobi    – za [od, do): založené, dokončené, aktivní dny,
--                             aktivní členové, úkony (stejně jako owner_denni_rada)
--   rust_pouziti_obdobi     – využití funkcí za [od, do): počet, první a poslední výskyt
--   rust_adopce_mesicne     – po pražských měsících: kolik servisů funkci použilo
--   rust_milniky_servisu    – skutečné časy milníků (registrace, první zakázka …)
--   rust_chyby_obdobi       – hlášení chyb po servisech a kódech (jen počty)
--
-- METODIKA: míry funkcí jsou PŘESNĚ míry owner_pouziti_funkci
-- (20261218100000_owner_agregace.sql) a src/admin/analytika/funkce.ts. Aby se
-- definice nerozešly, test supabase/tests/owner_rust_analytika.sql porovnává
-- rust_pouziti_obdobi s owner_pouziti_funkci a rust_aktivita_obdobi
-- s owner_denni_rada. Zakázky bez ukázkových a smazaných, dny a měsíce
-- v pražském čase, úkony bez majitele Jobi.
--
-- BEZPEČNOST: security definer, pevný search_path, první krok je_root_owner();
-- public ani anon nespustí nic. Pomocná _rust_udalosti_funkci nejde volat
-- vůbec (jen z těchto funkcí). Vrací jen identifikátory servisů, počty,
-- časy a kódy chyb – žádný obsah zakázek, zpráv ani hlášek.
--
-- ZÁVISLOSTI: 20261218100000 (indexy), 20261219120000 (platby_ceny).
-- Telemetrie onboarding_kroky (20261218110000) se čte, jen pokud tabulka
-- existuje – migrace na ní nezávisí.
--
-- ROLLBACK:
--   drop function if exists public.rust_tydenni_rady(integer, uuid[]);
--   drop function if exists public.rust_aktivita_obdobi(timestamptz, timestamptz, uuid[]);
--   drop function if exists public.rust_pouziti_obdobi(timestamptz, timestamptz, uuid[]);
--   drop function if exists public.rust_adopce_mesicne(timestamptz, uuid[]);
--   drop function if exists public.rust_milniky_servisu(uuid[]);
--   drop function if exists public.rust_chyby_obdobi(timestamptz, timestamptz, uuid[]);
--   drop function if exists public._rust_udalosti_funkci(timestamptz, timestamptz, uuid[]);
-- Obrazovky růstu pak ukážou „na serveru chybí agregace“, nic jiného se nemění.
-- ============================================================================

-- ── Události funkcí (interní) ───────────────────────────────────────────────
-- Jeden řádek = jedno doložené použití míry. Míry a filtry = owner_pouziti_funkci.
create or replace function public._rust_udalosti_funkci(p_od timestamptz, p_do timestamptz, p_ids uuid[])
returns table (service_id uuid, mira text, cas timestamptz)
language sql
stable
set search_path = public
as $$
  select t.service_id, 'zakazky.zalozene'::text, t.created_at from public.tickets t
   where t.deleted_at is null and t.ukazka = false
     and (p_ids is null or t.service_id = any(p_ids)) and (p_od is null or t.created_at >= p_od) and t.created_at < p_do
  union all
  select t.service_id, 'zakazky.dokoncene', t.completed_at from public.tickets t
   where t.deleted_at is null and t.ukazka = false and t.completed_at is not null
     and (p_ids is null or t.service_id = any(p_ids)) and (p_od is null or t.completed_at >= p_od) and t.completed_at < p_do
  union all
  select e.service_id, 'portal.' || case e.type when 'opened' then 'otevreni' when 'quote_approved' then 'schvaleni' else 'podpisy' end, e.created_at
    from public.ticket_portal_events e
   where e.type in ('opened', 'quote_approved', 'signed')
     and (p_ids is null or e.service_id = any(p_ids)) and (p_od is null or e.created_at >= p_od) and e.created_at < p_do
  union all
  select c.service_id, 'sms.odeslane', m.sent_at
    from public.sms_messages m join public.sms_conversations c on c.id = m.conversation_id
   where m.direction = 'outbound'
     and (p_ids is null or c.service_id = any(p_ids)) and (p_od is null or m.sent_at >= p_od) and m.sent_at < p_do
  union all
  select z.service_id, 'recenze.zadosti', z.odeslano_at from public.zadosti_o_recenzi z
   where (p_ids is null or z.service_id = any(p_ids)) and (p_od is null or z.odeslano_at >= p_od) and z.odeslano_at < p_do
  union all
  select r.service_id, 'sklad.rezervace', r.created_at from public.inventory_reservations r
   where (p_ids is null or r.service_id = any(p_ids)) and (p_od is null or r.created_at >= p_od) and r.created_at < p_do
  union all
  select o.service_id, 'sklad.objednavky', o.created_at from public.inventory_purchase_orders o
   where (p_ids is null or o.service_id = any(p_ids)) and (p_od is null or o.created_at >= p_od) and o.created_at < p_do
  union all
  select s.service_id, 'pobocky.presuny', s.created_at from public.ticket_shipments s
   where (p_ids is null or s.service_id = any(p_ids)) and (p_od is null or s.created_at >= p_od) and s.created_at < p_do
  union all
  select w.service_id, 'reklamace.prijate', w.created_at from public.warranty_claims w
   where (p_ids is null or w.service_id = any(p_ids)) and (p_od is null or w.created_at >= p_od) and w.created_at < p_do
  union all
  select ws.service_id, 'tym.mereni', ws.started_at from public.ticket_work_sessions ws
   where (p_ids is null or ws.service_id = any(p_ids)) and (p_od is null or ws.started_at >= p_od) and ws.started_at < p_do
  union all
  select a.service_id, 'automatizace.behy', a.ran_at from public.automation_runs a
   where (p_ids is null or a.service_id = any(p_ids)) and (p_od is null or a.ran_at >= p_od) and a.ran_at < p_do
  union all
  select d.service_id, 'dokumenty.ulozene', d.updated_at from public.ticket_documents d
   where (p_ids is null or d.service_id = any(p_ids)) and (p_od is null or d.updated_at >= p_od) and d.updated_at < p_do
  union all
  select x.service_id, 'pdf_reporty.odeslane', x.sent_at from public.statistiky_report_odeslani x
   where x.ok = true
     and (p_ids is null or x.service_id = any(p_ids)) and (p_od is null or x.sent_at >= p_od) and x.sent_at < p_do
  union all
  select p.service_id, 'dpd.zasilky', p.created_at from public.ticket_shipment_dpd p
   where p.testovaci = false
     and (p_ids is null or p.service_id = any(p_ids)) and (p_od is null or p.created_at >= p_od) and p.created_at < p_do
  union all
  select b.service_id, 'rezervace.prijate', b.created_at from public.bookings b
   where (p_ids is null or b.service_id = any(p_ids)) and (p_od is null or b.created_at >= p_od) and b.created_at < p_do
  union all
  select wo.service_id, 'web_formular.objednavky', wo.created_at from public.web_objednavky wo
   where (p_ids is null or wo.service_id = any(p_ids)) and (p_od is null or wo.created_at >= p_od) and wo.created_at < p_do
  union all
  select h.service_id, 'api.minuty', h.minuta from public.api_read_hits h
   where (p_ids is null or h.service_id = any(p_ids)) and (p_od is null or h.minuta >= p_od) and h.minuta < p_do
  union all
  select i.service_id, 'faktury.vystavene', i.created_at from public.invoices i
   where i.kind = 'invoice' and i.status <> 'draft' and i.deleted_at is null
     and (p_ids is null or i.service_id = any(p_ids)) and (p_od is null or i.created_at >= p_od) and i.created_at < p_do
  union all
  select i.service_id, 'ucetnictvi.exporty', i.exported_at from public.invoices i
   where i.deleted_at is null and i.exported_at is not null
     and (p_ids is null or i.service_id = any(p_ids)) and (p_od is null or i.exported_at >= p_od) and i.exported_at < p_do
  union all
  select pp.service_id, 'pokladna.pohyby', pp.created_at from public.pokladna_pohyby pp
   where (p_ids is null or pp.service_id = any(p_ids)) and (p_od is null or pp.created_at >= p_od) and pp.created_at < p_do
$$;
revoke all on function public._rust_udalosti_funkci(timestamptz, timestamptz, uuid[]) from public, anon, authenticated;
comment on function public._rust_udalosti_funkci(timestamptz, timestamptz, uuid[]) is
  'Owner (interní): doložená použití funkcí jako (servis, míra, čas). Míry = owner_pouziti_funkci. Volají jen funkce rust_*.';

-- ── 1. Týdenní řady pro zdraví (aktivita proti vlastní historii) ───────────
-- Týden = 7 pražských dnů; poslední prvek pole končí dneškem (src/admin/analytika/rady.ts → poTydnech).
create or replace function public.rust_tydenni_rady(p_tydnu integer, p_ids uuid[] default null)
returns table (service_id uuid, od date, zalozene integer[], dokoncene integer[], aktivni_dny integer[])
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_root uuid := public.root_owner_id();
  v_dnes date := (now() at time zone 'Europe/Prague')::date;
  v_od date;
  v_od_ts timestamptz;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_tydnu is null or p_tydnu < 1 or p_tydnu > 110 then
    raise exception 'Počet týdnů musí být 1 až 110.' using errcode = '22023';
  end if;
  v_od := v_dnes - (7 * p_tydnu - 1);
  v_od_ts := v_od::timestamp at time zone 'Europe/Prague';

  return query
  with z as (
    select t.service_id, ((t.created_at at time zone 'Europe/Prague')::date - v_od) / 7 as i, count(*)::int as n
      from public.tickets t
     where t.deleted_at is null and t.ukazka = false and t.created_at >= v_od_ts
       and (p_ids is null or t.service_id = any(p_ids))
     group by 1, 2
  ), d as (
    select t.service_id, ((t.completed_at at time zone 'Europe/Prague')::date - v_od) / 7 as i, count(*)::int as n
      from public.tickets t
     where t.deleted_at is null and t.ukazka = false and t.completed_at >= v_od_ts
       and (p_ids is null or t.service_id = any(p_ids))
     group by 1, 2
  ), h as (
    select x.service_id, (x.den - v_od) / 7 as i, count(*)::int as n
      from (select distinct hh.service_id, (hh.created_at at time zone 'Europe/Prague')::date as den
              from public.ticket_history hh
             where hh.created_at >= v_od_ts and (v_root is null or hh.changed_by is distinct from v_root)
               and (p_ids is null or hh.service_id = any(p_ids))) x
     group by 1, 2
  ), servisy as (
    select z.service_id from z union select d.service_id from d union select h.service_id from h
  ), mrizka as (
    select s.service_id, g.g from servisy s cross join generate_series(0, p_tydnu - 1) as g(g) where s.service_id is not null
  )
  select m.service_id, v_od,
         array_agg(coalesce(z.n, 0) order by m.g),
         array_agg(coalesce(d.n, 0) order by m.g),
         array_agg(coalesce(h.n, 0) order by m.g)
    from mrizka m
    left join z on z.service_id = m.service_id and z.i = m.g
    left join d on d.service_id = m.service_id and d.i = m.g
    left join h on h.service_id = m.service_id and h.i = m.g
   group by m.service_id;
end;
$$;
revoke all on function public.rust_tydenni_rady(integer, uuid[]) from public, anon;
grant execute on function public.rust_tydenni_rady(integer, uuid[]) to authenticated;
comment on function public.rust_tydenni_rady(integer, uuid[]) is
  'Owner: týdenní řady servisů (Praha, poslední týden končí dneškem) – založené, dokončené, aktivní dny bez majitele Jobi. Jen majitel aplikace.';

-- ── 2. Aktivita za období ───────────────────────────────────────────────────
create or replace function public.rust_aktivita_obdobi(p_od timestamptz, p_do timestamptz, p_ids uuid[] default null)
returns table (service_id uuid, zalozene integer, dokoncene integer, aktivni_dny integer, aktivni_clenove integer, ukony integer)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_root uuid := public.root_owner_id();
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_od is null or p_do is null or p_od >= p_do or p_do - p_od > interval '800 days' then
    raise exception 'Neplatné období (nejvýš 800 dní).' using errcode = '22023';
  end if;

  return query
  with z as (
    select t.service_id, count(*)::int as n from public.tickets t
     where t.deleted_at is null and t.ukazka = false and t.created_at >= p_od and t.created_at < p_do
       and (p_ids is null or t.service_id = any(p_ids))
     group by 1
  ), d as (
    select t.service_id, count(*)::int as n from public.tickets t
     where t.deleted_at is null and t.ukazka = false and t.completed_at >= p_od and t.completed_at < p_do
       and (p_ids is null or t.service_id = any(p_ids))
     group by 1
  ), h as (
    select hh.service_id,
           count(distinct (hh.created_at at time zone 'Europe/Prague')::date)::int as dny,
           count(distinct hh.changed_by)::int as lide,
           count(*)::int as ukony
      from public.ticket_history hh
     where hh.created_at >= p_od and hh.created_at < p_do
       and (v_root is null or hh.changed_by is distinct from v_root)
       and (p_ids is null or hh.service_id = any(p_ids))
     group by 1
  ), servisy as (
    select z.service_id from z union select d.service_id from d union select h.service_id from h
  )
  select s.service_id, coalesce(z.n, 0), coalesce(d.n, 0), coalesce(h.dny, 0), coalesce(h.lide, 0), coalesce(h.ukony, 0)
    from servisy s
    left join z on z.service_id = s.service_id
    left join d on d.service_id = s.service_id
    left join h on h.service_id = s.service_id
   where s.service_id is not null;
end;
$$;
revoke all on function public.rust_aktivita_obdobi(timestamptz, timestamptz, uuid[]) from public, anon;
grant execute on function public.rust_aktivita_obdobi(timestamptz, timestamptz, uuid[]) to authenticated;
comment on function public.rust_aktivita_obdobi(timestamptz, timestamptz, uuid[]) is
  'Owner: aktivita servisů za [od, do) – založené, dokončené, aktivní dny (Praha), aktivní členové a úkony bez majitele Jobi. Jen majitel aplikace.';

-- ── 3. Využití funkcí za období (počet, první a poslední výskyt) ────────────
-- p_od null = celá historie (první doložené použití).
create or replace function public.rust_pouziti_obdobi(p_od timestamptz, p_do timestamptz default null, p_ids uuid[] default null)
returns table (service_id uuid, mira text, pocet integer, prvni timestamptz, posledni timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_do timestamptz := coalesce(p_do, now());
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_od is not null and p_od >= v_do then
    raise exception 'Neplatné období.' using errcode = '22023';
  end if;
  return query
  select u.service_id, u.mira, count(*)::int, min(u.cas), max(u.cas)
    from public._rust_udalosti_funkci(p_od, v_do, p_ids) u
   where u.service_id is not null and u.cas is not null
   group by u.service_id, u.mira;
end;
$$;
revoke all on function public.rust_pouziti_obdobi(timestamptz, timestamptz, uuid[]) from public, anon;
grant execute on function public.rust_pouziti_obdobi(timestamptz, timestamptz, uuid[]) to authenticated;
comment on function public.rust_pouziti_obdobi(timestamptz, timestamptz, uuid[]) is
  'Owner: využití funkcí po servisech za [od, do) – počet, první a poslední výskyt (od null = celá historie). Míry = owner_pouziti_funkci. Jen majitel aplikace.';

-- ── 4. Vývoj adopce po měsících ─────────────────────────────────────────────
-- Na míru a pražský měsíc: kolik různých servisů z p_ids ji použilo a kolikrát.
create or replace function public.rust_adopce_mesicne(p_od timestamptz, p_ids uuid[] default null)
returns table (mira text, mesic date, servisu integer, pocet bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_od is null or p_od > now() or now() - p_od > interval '800 days' then
    raise exception 'Neplatný začátek (nejvýš 800 dní zpět).' using errcode = '22023';
  end if;
  return query
  select u.mira, date_trunc('month', u.cas at time zone 'Europe/Prague')::date, count(distinct u.service_id)::int, count(*)
    from public._rust_udalosti_funkci(p_od, now(), p_ids) u
   where u.service_id is not null and u.cas is not null
   group by 1, 2;
end;
$$;
revoke all on function public.rust_adopce_mesicne(timestamptz, uuid[]) from public, anon;
grant execute on function public.rust_adopce_mesicne(timestamptz, uuid[]) to authenticated;
comment on function public.rust_adopce_mesicne(timestamptz, uuid[]) is
  'Owner: po pražských měsících a mírách – počet servisů s doloženým použitím a počet použití. Jen majitel aplikace.';

-- ── 5. Milníky životního cyklu (jen skutečně doložené časy) ─────────────────
-- registrace       = vytvoření účtu majitele servisu (role owner), bez majitele Jobi
-- zalozen          = services.created_at
-- prvni_zakazka / prvni_dokoncena = první skutečná zakázka / dokončení
-- pravidelne_od    = první den, kdy servis měl za 30 dní (včetně) aspoň 8 dní se založenou zakázkou
-- prvni_platba     = nejstarší zapsaná měsíční platba (období, 1. den měsíce)
-- placeny_od       = první snímek ceny s placeným předplatným (historie cen začíná až 12/2026)
-- ukonceno_k       = platby_nastaveni.zruseno_k
-- nastaveni_hotovo = poslední z povinných kroků První kroky (telemetrie, jen když tabulka existuje)
create or replace function public.rust_milniky_servisu(p_ids uuid[] default null)
returns table (
  service_id uuid, aktivni boolean, zalozen timestamptz, registrace timestamptz,
  prvni_zakazka timestamptz, prvni_dokoncena timestamptz, pravidelne_od date,
  prvni_platba date, placeny_od timestamptz, ukonceno_k date,
  nastaveni_hotovo timestamptz, telemetrie boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_root uuid := public.root_owner_id();
  v_telemetrie boolean := to_regclass('public.onboarding_kroky') is not null;
  v_nastaveni jsonb := '{}'::jsonb;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if v_telemetrie then
    execute $q$
      select coalesce(jsonb_object_agg(k.service_id::text, k.hotovo), '{}'::jsonb)
        from (select service_id, max(hotovo_at) as hotovo
                from public.onboarding_kroky
               where krok in ('firma', 'zkratka', 'kontakt')
               group by service_id
              having count(distinct krok) = 3) k
    $q$ into v_nastaveni;
  end if;

  return query
  with s as (
    select sv.id, sv.active, sv.created_at from public.services sv where p_ids is null or sv.id = any(p_ids)
  ), reg as (
    select m.service_id, min(u.created_at) as kdy
      from public.service_memberships m join auth.users u on u.id = m.user_id
     where m.role = 'owner' and (v_root is null or m.user_id <> v_root) and m.service_id in (select id from s)
     group by 1
  ), zak as (
    select t.service_id, min(t.created_at) as prvni, min(t.completed_at) as dokoncena
      from public.tickets t
     where t.deleted_at is null and t.ukazka = false and t.service_id in (select id from s)
     group by 1
  ), dny as (
    select distinct t.service_id, (t.created_at at time zone 'Europe/Prague')::date as den
      from public.tickets t
     where t.deleted_at is null and t.ukazka = false and t.service_id in (select id from s)
  ), okna as (
    select dny.service_id, dny.den,
           count(*) over (partition by dny.service_id order by dny.den range between interval '29 days' preceding and current row) as n
      from dny
  ), prav as (
    select okna.service_id, min(okna.den) as od from okna where okna.n >= 8 group by 1
  ), plat as (
    select p.service_id, min(p.obdobi) as obdobi from public.platby p where p.service_id in (select id from s) group by 1
  ), cen as (
    select c.service_id, min(c.platne_od) as od from public.platby_ceny c
     where c.cena_mesicne > 0 and c.aktivni is distinct from false and coalesce(c.rezim, '') not in ('interni', 'testovaci')
       and c.service_id in (select id from s)
     group by 1
  )
  select s.id, s.active, s.created_at, reg.kdy, zak.prvni, zak.dokoncena, prav.od,
         case when plat.obdobi ~ '^\d{4}-\d{2}$' then (plat.obdobi || '-01')::date end,
         cen.od, pn.zruseno_k,
         (v_nastaveni ->> s.id::text)::timestamptz, v_telemetrie
    from s
    left join reg on reg.service_id = s.id
    left join zak on zak.service_id = s.id
    left join prav on prav.service_id = s.id
    left join plat on plat.service_id = s.id
    left join cen on cen.service_id = s.id
    left join public.platby_nastaveni pn on pn.service_id = s.id;
end;
$$;
revoke all on function public.rust_milniky_servisu(uuid[]) from public, anon;
grant execute on function public.rust_milniky_servisu(uuid[]) to authenticated;
comment on function public.rust_milniky_servisu(uuid[]) is
  'Owner: doložené časy milníků životního cyklu servisů (registrace, první zakázka, pravidelné používání, placení, ukončení). Jen majitel aplikace.';

-- ── 6. Technické problémy za období ─────────────────────────────────────────
create or replace function public.rust_chyby_obdobi(p_od timestamptz, p_do timestamptz, p_ids uuid[] default null)
returns table (service_id uuid, kod text, pocet integer, posledni timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_od is null or p_do is null or p_od >= p_do or p_do - p_od > interval '800 days' then
    raise exception 'Neplatné období (nejvýš 800 dní).' using errcode = '22023';
  end if;
  return query
  select e.service_id, e.code, count(*)::int, max(e.created_at)
    from public.error_logs e
   where e.service_id is not null and e.created_at >= p_od and e.created_at < p_do
     and (p_ids is null or e.service_id = any(p_ids))
   group by 1, 2;
end;
$$;
revoke all on function public.rust_chyby_obdobi(timestamptz, timestamptz, uuid[]) from public, anon;
grant execute on function public.rust_chyby_obdobi(timestamptz, timestamptz, uuid[]) to authenticated;
comment on function public.rust_chyby_obdobi(timestamptz, timestamptz, uuid[]) is
  'Owner: počty hlášení chyb po servisech a kódech za [od, do) – bez textu hlášek. Jen majitel aplikace.';
