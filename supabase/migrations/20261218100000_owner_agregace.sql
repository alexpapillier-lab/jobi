-- ============================================================================
-- Owner 2.0: serverové agregace aktivity a využití funkcí
-- ============================================================================
--
-- PROČ: Owner dnes počítá aktivitu a využití funkcí v prohlížeči z jednotlivých
-- řádků (~50 požadavků na detail servisu, ~1 MB pro Využití funkcí). Tyto
-- funkce vrátí totéž jako čísla – přímo z existujících tabulek, bez druhé
-- evidence, bez backfillu a vždy aktuálně (smazání i pozdní změny se projeví
-- při dalším načtení).
--
-- METODIKA (stejná jako src/admin/analytika/funkce.ts):
--   * zakázky bez ukázkových (ukazka) a smazaných (deleted_at),
--   * dny v pražském čase (Europe/Prague, včetně přechodu času),
--   * úkony a „aktivní členové“ bez majitele Jobi (skrytý člen všech servisů),
--   * interní/testovací servisy se nevylučují tady – funkce vrací čísla po
--     servisech a Owner je v globálních pohledech filtruje podle obchodního
--     stavu (jediné místo pravidla: src/admin/prehled.ts).
--
-- BEZPEČNOST: security definer, pevný search_path, první krok je kontrola
-- je_root_owner(); anon ani public funkci spustit nesmí. Vrací jen
-- identifikátory servisů, počty a časy – žádný obsah ani osobní údaje.
--
-- ROLLBACK:
--   drop function if exists public.owner_aktivita_servisu(integer);
--   drop function if exists public.owner_denni_rada(uuid, timestamptz, timestamptz, timestamptz);
--   drop function if exists public.owner_pouziti_funkci(timestamptz, uuid);
--   drop index if exists public.tickets_owner_dokoncene;
--   drop index if exists public.ticket_history_owner_servis_cas;
--   drop index if exists public.ticket_portal_events_owner_servis_cas;
-- Owner se bez funkcí sám vrátí ke čtení z prohlížeče (zdroj.ts).
-- ============================================================================

-- ── Indexy pro rozsahové dotazy (servis + čas) ──────────────────────────────
-- Na produkci by se zakládaly mimo transakci jako CONCURRENTLY (viz
-- docs/OWNER_2.md, 6.1); tabulky jsou dnes malé (jednotky tisíc řádků).
create index if not exists tickets_owner_dokoncene
  on public.tickets (service_id, completed_at)
  where deleted_at is null and completed_at is not null;
create index if not exists ticket_history_owner_servis_cas
  on public.ticket_history (service_id, created_at);
create index if not exists ticket_portal_events_owner_servis_cas
  on public.ticket_portal_events (service_id, created_at);

-- ── 1. Aktivita všech servisů pro Přehled a seznam ──────────────────────────
-- Na servis: založené za posledních p_dni dní (kalendářních, Praha) a za p_dni dní předtím,
-- dokončené za p_dni dní, aktivní dny (Praha) a poslední založená zakázka.
create or replace function public.owner_aktivita_servisu(p_dni integer default 30)
returns table (
  service_id uuid,
  zalozene integer,
  zalozene_predtim integer,
  dokoncene integer,
  aktivni_dny integer,
  posledni_zalozena timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ted timestamptz := now();
  v_od timestamptz;
  v_pred timestamptz;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_dni is null or p_dni < 1 or p_dni > 366 then
    raise exception 'Období musí být 1 až 366 dní.' using errcode = '22023';
  end if;
  -- „Posledních N dní“ = N pražských kalendářních dnů včetně dneška (stejně jako
  -- klient, src/admin/analytika/rady.ts → zacatekObdobi), ne klouzavých N × 24 h.
  v_od := ((v_ted at time zone 'Europe/Prague')::date - (p_dni - 1))::timestamp at time zone 'Europe/Prague';
  v_pred := ((v_ted at time zone 'Europe/Prague')::date - (2 * p_dni - 1))::timestamp at time zone 'Europe/Prague';

  return query
  with z as (
    select t.service_id,
           count(*) filter (where t.created_at >= v_od)::int as ted,
           count(*) filter (where t.created_at < v_od)::int as pred,
           count(distinct (t.created_at at time zone 'Europe/Prague')::date) filter (where t.created_at >= v_od)::int as dny
      from public.tickets t
     where t.created_at >= v_pred and t.created_at <= v_ted
       and t.deleted_at is null and t.ukazka = false
     group by t.service_id
  ), d as (
    select t.service_id, count(*)::int as dok
      from public.tickets t
     where t.completed_at >= v_od and t.completed_at <= v_ted
       and t.deleted_at is null and t.ukazka = false
     group by t.service_id
  )
  select s.id,
         coalesce(z.ted, 0),
         coalesce(z.pred, 0),
         coalesce(d.dok, 0),
         coalesce(z.dny, 0),
         -- Poslední založená zakázka bez omezení obdobím (index service_id, deleted_at, created_at).
         (select max(t.created_at) from public.tickets t
           where t.service_id = s.id and t.deleted_at is null and t.ukazka = false)
    from public.services s
    left join z on z.service_id = s.id
    left join d on d.service_id = s.id;
end;
$$;
revoke all on function public.owner_aktivita_servisu(integer) from public, anon;
grant execute on function public.owner_aktivita_servisu(integer) to authenticated;
comment on function public.owner_aktivita_servisu(integer) is
  'Owner: aktivita všech servisů (založené / předtím / dokončené / aktivní dny / poslední zakázka). Jen majitel aplikace.';

-- ── 2. Denní řada jednoho servisu pro detail ────────────────────────────────
-- p_lide_od: od kdy počítat aktivní členy (výchozí p_od).
-- Dny v pražském čase. Vrací jen dny s nenulovou hodnotou; chybějící den = 0
-- (data jsou úplná – počítá se přímo z tabulek, ne z omezeného výběru).
create or replace function public.owner_denni_rada(p_service_id uuid, p_od timestamptz, p_do timestamptz default now(), p_lide_od timestamptz default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_root uuid := public.root_owner_id();
  v_vysl jsonb;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_service_id is null or p_od is null or p_do is null or p_od > p_do then
    raise exception 'Neplatný servis nebo období.' using errcode = '22023';
  end if;
  if p_do - p_od > interval '800 days' then
    raise exception 'Období může mít nejvýš 800 dní.' using errcode = '22023';
  end if;

  with zal as (
    select (t.created_at at time zone 'Europe/Prague')::date as den, count(*)::int as n
      from public.tickets t
     where t.service_id = p_service_id and t.created_at >= p_od and t.created_at <= p_do
       and t.deleted_at is null and t.ukazka = false
     group by 1
  ), dok as (
    select (t.completed_at at time zone 'Europe/Prague')::date as den, count(*)::int as n
      from public.tickets t
     where t.service_id = p_service_id and t.completed_at >= p_od and t.completed_at <= p_do
       and t.deleted_at is null and t.ukazka = false
     group by 1
  ), uk as (
    select (h.created_at at time zone 'Europe/Prague')::date as den, count(*)::int as n
      from public.ticket_history h
     where h.service_id = p_service_id and h.created_at >= p_od and h.created_at <= p_do
       and (v_root is null or h.changed_by is distinct from v_root)
     group by 1
  )
  select jsonb_build_object(
    'od', p_od, 'do', p_do,
    'zalozene', coalesce((select jsonb_object_agg(den::text, n) from zal), '{}'::jsonb),
    'dokoncene', coalesce((select jsonb_object_agg(den::text, n) from dok), '{}'::jsonb),
    'ukony', coalesce((select jsonb_object_agg(den::text, n) from uk), '{}'::jsonb),
    -- Aktivní členové za zvolené období (řada sahá dál kvůli srovnání s předchozím obdobím).
    'lide', (select count(distinct h.changed_by)::int from public.ticket_history h
              where h.service_id = p_service_id and h.created_at >= coalesce(p_lide_od, p_od) and h.created_at <= p_do
                and h.changed_by is not null and (v_root is null or h.changed_by <> v_root)),
    'posledniUkon', (select max(h.created_at) from public.ticket_history h
                      where h.service_id = p_service_id and (v_root is null or h.changed_by is distinct from v_root)),
    'posledniZalozena', (select max(t.created_at) from public.tickets t
                          where t.service_id = p_service_id and t.deleted_at is null and t.ukazka = false),
    'posledniDokoncena', (select max(t.completed_at) from public.tickets t
                           where t.service_id = p_service_id and t.deleted_at is null and t.ukazka = false)
  ) into v_vysl;
  return v_vysl;
end;
$$;
revoke all on function public.owner_denni_rada(uuid, timestamptz, timestamptz, timestamptz) from public, anon;
grant execute on function public.owner_denni_rada(uuid, timestamptz, timestamptz, timestamptz) to authenticated;
comment on function public.owner_denni_rada(uuid, timestamptz, timestamptz, timestamptz) is
  'Owner: denní řada servisu (Praha) – založené, dokončené, úkony bez majitele Jobi, počet aktivních členů, poslední časy. Jen majitel aplikace.';

-- ── 3. Využití funkcí ──────────────────────────────────────────────────────
-- Na servis a míru: počet v období a poslední výskyt. Pro jeden servis je
-- „posledni“ za celou historii (index servis + čas), pro všechny servisy
-- jen v období (aby globální dotaz nečetl celé tabulky).
-- Míry a filtry odpovídají FUNKCE v src/admin/analytika/funkce.ts.
create or replace function public.owner_pouziti_funkci(p_od timestamptz, p_service_id uuid default null)
returns table (service_id uuid, mira text, pocet integer, posledni timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_vse boolean := p_service_id is not null;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_od is null or p_od > now() then
    raise exception 'Neplatný začátek období.' using errcode = '22023';
  end if;

  return query
  with u (service_id, mira, cas) as (
    select t.service_id, 'zakazky.zalozene', t.created_at from public.tickets t
     where t.deleted_at is null and t.ukazka = false
       and (p_service_id is null or t.service_id = p_service_id) and (v_vse or t.created_at >= p_od)
    union all
    select t.service_id, 'zakazky.dokoncene', t.completed_at from public.tickets t
     where t.deleted_at is null and t.ukazka = false and t.completed_at is not null
       and (p_service_id is null or t.service_id = p_service_id) and (v_vse or t.completed_at >= p_od)
    union all
    select e.service_id, 'portal.' || case e.type when 'opened' then 'otevreni' when 'quote_approved' then 'schvaleni' else 'podpisy' end, e.created_at
      from public.ticket_portal_events e
     where e.type in ('opened', 'quote_approved', 'signed')
       and (p_service_id is null or e.service_id = p_service_id) and (v_vse or e.created_at >= p_od)
    union all
    select c.service_id, 'sms.odeslane', m.sent_at
      from public.sms_messages m join public.sms_conversations c on c.id = m.conversation_id
     where m.direction = 'outbound'
       and (p_service_id is null or c.service_id = p_service_id) and (v_vse or m.sent_at >= p_od)
    union all
    select z.service_id, 'recenze.zadosti', z.odeslano_at from public.zadosti_o_recenzi z
     where (p_service_id is null or z.service_id = p_service_id) and (v_vse or z.odeslano_at >= p_od)
    union all
    select r.service_id, 'sklad.rezervace', r.created_at from public.inventory_reservations r
     where (p_service_id is null or r.service_id = p_service_id) and (v_vse or r.created_at >= p_od)
    union all
    select o.service_id, 'sklad.objednavky', o.created_at from public.inventory_purchase_orders o
     where (p_service_id is null or o.service_id = p_service_id) and (v_vse or o.created_at >= p_od)
    union all
    select s.service_id, 'pobocky.presuny', s.created_at from public.ticket_shipments s
     where (p_service_id is null or s.service_id = p_service_id) and (v_vse or s.created_at >= p_od)
    union all
    select w.service_id, 'reklamace.prijate', w.created_at from public.warranty_claims w
     where (p_service_id is null or w.service_id = p_service_id) and (v_vse or w.created_at >= p_od)
    union all
    select ws.service_id, 'tym.mereni', ws.started_at from public.ticket_work_sessions ws
     where (p_service_id is null or ws.service_id = p_service_id) and (v_vse or ws.started_at >= p_od)
    union all
    select a.service_id, 'automatizace.behy', a.ran_at from public.automation_runs a
     where (p_service_id is null or a.service_id = p_service_id) and (v_vse or a.ran_at >= p_od)
    union all
    select d.service_id, 'dokumenty.ulozene', d.updated_at from public.ticket_documents d
     where (p_service_id is null or d.service_id = p_service_id) and (v_vse or d.updated_at >= p_od)
    union all
    select x.service_id, 'pdf_reporty.odeslane', x.sent_at from public.statistiky_report_odeslani x
     where x.ok = true
       and (p_service_id is null or x.service_id = p_service_id) and (v_vse or x.sent_at >= p_od)
    union all
    select p.service_id, 'dpd.zasilky', p.created_at from public.ticket_shipment_dpd p
     where p.testovaci = false
       and (p_service_id is null or p.service_id = p_service_id) and (v_vse or p.created_at >= p_od)
    union all
    select b.service_id, 'rezervace.prijate', b.created_at from public.bookings b
     where (p_service_id is null or b.service_id = p_service_id) and (v_vse or b.created_at >= p_od)
    union all
    select wo.service_id, 'web_formular.objednavky', wo.created_at from public.web_objednavky wo
     where (p_service_id is null or wo.service_id = p_service_id) and (v_vse or wo.created_at >= p_od)
    union all
    select h.service_id, 'api.minuty', h.minuta from public.api_read_hits h
     where (p_service_id is null or h.service_id = p_service_id) and (v_vse or h.minuta >= p_od)
    union all
    select i.service_id, 'faktury.vystavene', i.created_at from public.invoices i
     where i.kind = 'invoice' and i.status <> 'draft' and i.deleted_at is null
       and (p_service_id is null or i.service_id = p_service_id) and (v_vse or i.created_at >= p_od)
    union all
    select i.service_id, 'ucetnictvi.exporty', i.exported_at from public.invoices i
     where i.deleted_at is null and i.exported_at is not null
       and (p_service_id is null or i.service_id = p_service_id) and (v_vse or i.exported_at >= p_od)
    union all
    select pp.service_id, 'pokladna.pohyby', pp.created_at from public.pokladna_pohyby pp
     where (p_service_id is null or pp.service_id = p_service_id) and (v_vse or pp.created_at >= p_od)
  )
  select u.service_id, u.mira,
         (count(*) filter (where u.cas >= p_od))::int,
         max(u.cas)
    from u
   where u.service_id is not null and u.cas is not null
   group by u.service_id, u.mira;
end;
$$;
revoke all on function public.owner_pouziti_funkci(timestamptz, uuid) from public, anon;
grant execute on function public.owner_pouziti_funkci(timestamptz, uuid) to authenticated;
comment on function public.owner_pouziti_funkci(timestamptz, uuid) is
  'Owner: využití funkcí po servisech (počet v období, poslední výskyt). Jen majitel aplikace. Míry = src/admin/analytika/funkce.ts.';
