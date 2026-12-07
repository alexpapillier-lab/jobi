-- =====================================================================
-- Izolace ukázkových dat (E0, docs/ONBOARDING_A_OBOROVE_SABLONY.md)
-- =====================================================================
--
-- Proč: ukázkové zakázky z Prvních kroků (src/lib/demoData.ts) byly obyčejné
-- řádky v `tickets` s reálně vypadajícími telefony (+420 777 …). Počítaly se
-- do statistik a odměn a při změně stavu je braly automatizace, takže mohly
-- poslat SMS cizímu člověku.
--
-- Co dělá:
--   1. `tickets.ukazka` (výchozí false). Příznak je NEMĚNNÝ: z ukázky nejde
--      udělat skutečnou zakázku ani naopak (trigger, platí pro všechny role).
--   2. Ukázka nesmí mít telefon, e-mail, zákazníka ani firmu (check), takže
--      SMS ani e-mail se fyzicky nemají kam poslat. Nejvýš 20 ukázek na servis.
--   3. Na ukázku se nedají navázat faktury, pokladna, skladové rezervace,
--      objednávky dílů, zásilky, reklamace, odměny, stopky ani SMS konverzace
--      (chyba s vysvětlením). Automatické věci – plán automatizací, záznam
--      běhu, webhooky, žádosti o recenzi, provize – se tiše přeskočí, aby
--      změna stavu ukázky dál fungovala.
--   4. Statistiky (statistiky_prehled, statistiky_technici) a odměny
--      (odmeny_prehled) ukázky nepočítají. Funkce se neopisují: v jejich
--      živé definici se doplní jedna podmínka a ověří se, že se trefila
--      přesně jednou (jinak migrace spadne a nic se nezmění).
--   5. Stávající ukázkové zakázky se označí, jen když jsou jednoznačné:
--      id je ve stopě config.demo_data.ticketIds TOHO servisu, jméno začíná
--      „Ukázka – “, poznámka obsahuje „(ukázková zakázka)“, nemají zákazníka
--      ani firmu a nic na ně není navázané. U nich se smaže smyšlený telefon
--      a e-mail. Nic se nemaže; nejednoznačné zakázky zůstávají, jak jsou.
--
-- Rollback (supabase/rollback): drop triggerů a check constraintu, obnovení
-- funkcí z předchozí migrace; sloupec může zůstat (nikdo jiný ho nečte).
-- =====================================================================

alter table public.tickets add column if not exists ukazka boolean not null default false;

comment on column public.tickets.ukazka is
  'Ukázková zakázka z Prvních kroků. Neměnné. Nepočítá se do statistik ani odměn, nespouští automatizace, SMS, e-maily, webhooky, fakturaci ani sklad.';

create index if not exists tickets_ukazka_idx on public.tickets (service_id) where ukazka;

-- ── 2. Ukázka bez kontaktů ────────────────────────────────────────────────

alter table public.tickets drop constraint if exists tickets_ukazka_bez_kontaktu;
alter table public.tickets add constraint tickets_ukazka_bez_kontaktu check (
  not ukazka or (
    coalesce(btrim(customer_phone), '') = ''
    and coalesce(btrim(customer_email), '') = ''
    and customer_id is null
    and firma_id is null
  )
);

-- ── 1. Neměnnost příznaku a strop počtu ──────────────────────────────────

create or replace function public.tickets_ukazka_ochrana()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.ukazka is distinct from old.ukazka then
    -- Jediná výjimka: jednorázové označení stávajících ukázek (false → true)
    -- funkcí ukazka_oznac_stavajici, kterou přihlášený uživatel volat nesmí.
    if new.ukazka and current_setting('jobi.ukazka_oznaceni', true) = '1'
       and coalesce(auth.role(), '') not in ('authenticated', 'anon') then
      return new;
    end if;
    raise exception 'Ukázkovou zakázku nejde převést na skutečnou (ani naopak). Založte novou zakázku.'
      using errcode = '42501';
  end if;
  -- Srozumitelná hláška dřív, než zařve check tickets_ukazka_bez_kontaktu.
  if new.ukazka and (
       coalesce(btrim(new.customer_phone), '') <> '' or coalesce(btrim(new.customer_email), '') <> ''
       or new.customer_id is not null or new.firma_id is not null) then
    raise exception 'Ukázková zakázka nemůže mít telefon, e-mail, zákazníka ani firmu – nic se z ní neodesílá. Pro skutečného zákazníka založte novou zakázku.'
      using errcode = 'check_violation';
  end if;
  if tg_op = 'INSERT' and new.ukazka then
    perform pg_advisory_xact_lock(hashtext('ukazka:' || new.service_id::text));
    if (select count(*) from public.tickets t
         where t.service_id = new.service_id and t.ukazka and t.deleted_at is null) >= 20 then
      raise exception 'Ukázkových zakázek je už dost. Smažte staré ukázky v Prvních krocích.'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists tickets_ukazka_ochrana on public.tickets;
create trigger tickets_ukazka_ochrana
  before insert or update on public.tickets
  for each row execute function public.tickets_ukazka_ochrana();

-- ── 3. Navázané záznamy ──────────────────────────────────────────────────
-- tg_argv: [0] sloupec s id zakázky, [1] 'chyba' | 'preskoc', [2] text chyby.
-- Název triggeru začíná podtržítkem, aby běžel před ostatními BEFORE triggery
-- tabulky (pořadí je abecední) a ukázka se odmítla dřív, než cokoli jiného.

create or replace function public.ukazka_vazba_kontrola()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text;
  v_ukazka boolean;
begin
  v_id := nullif(to_jsonb(new) ->> tg_argv[0], '');
  if v_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and (to_jsonb(old) ->> tg_argv[0]) is not distinct from v_id then
    return new;
  end if;
  select t.ukazka into v_ukazka from public.tickets t where t.id = v_id::uuid;
  if coalesce(v_ukazka, false) then
    if tg_argv[1] = 'preskoc' then
      return null;
    end if;
    raise exception 'Ukázková zakázka: %', tg_argv[2]
      using errcode = 'check_violation', hint = 'ukazka';
  end if;
  return new;
end;
$$;

do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('invoice_tickets',               'ticket_id',        'chyba',   'k ukázce se nevystavuje faktura.'),
      ('invoices',                      'ticket_id',        'chyba',   'k ukázce se nevystavuje faktura.'),
      ('pokladna_pohyby',               'ticket_id',        'chyba',   'ukázka se neplatí přes pokladnu.'),
      ('inventory_reservations',        'ticket_id',        'chyba',   'na ukázku se nerezervují díly ze skladu.'),
      ('inventory_purchase_order_items','ticket_id',        'chyba',   'k ukázce se neobjednávají díly.'),
      ('ticket_shipment_items',         'ticket_id',        'chyba',   'ukázka se neposílá zásilkou.'),
      ('warranty_claims',               'source_ticket_id', 'chyba',   'z ukázky nejde založit reklamaci.'),
      ('odmeny_rucni',                  'ticket_id',        'chyba',   'za ukázku se nepřipisují odměny.'),
      ('odmeny_upravy',                 'ticket_id',        'chyba',   'za ukázku se nepřipisují odměny.'),
      ('ticket_work_sessions',          'ticket_id',        'chyba',   'u ukázky se neměří čas práce.'),
      ('sms_conversations',             'ticket_id',        'chyba',   'k ukázce se neposílají SMS.'),
      ('automation_schedule',           'ticket_id',        'preskoc', ''),
      ('automation_runs',               'ticket_id',        'preskoc', ''),
      ('api_webhook_doruceni',          'ticket_id',        'preskoc', ''),
      ('zadosti_o_recenzi',             'ticket_id',        'preskoc', ''),
      ('provize_polozky',               'ticket_id',        'preskoc', '')
    ) as v(tabulka, sloupec, rezim, text)
  loop
    execute format('drop trigger if exists _ukazka_vazba on public.%I', r.tabulka);
    execute format(
      'create trigger _ukazka_vazba before insert or update of %I on public.%I for each row execute function public.ukazka_vazba_kontrola(%L, %L, %L)',
      r.sloupec, r.tabulka, r.sloupec, r.rezim, r.text);
  end loop;
end
$$;

-- ── 4. Statistiky a odměny bez ukázek ─────────────────────────────────────
-- Doplní do živé definice funkce podmínku `and not t.ukazka` za vzor, který
-- se v ní musí vyskytovat právě jednou. Opakované spuštění nic nezmění.

create or replace function pg_temp.ukazka_doplnit(p_funkce regprocedure, p_vzor text)
returns void
language plpgsql
as $$
declare
  v_def text := pg_get_functiondef(p_funkce);
  v_pocet integer;
begin
  if v_def ~ 'not t\.ukazka' then
    return;
  end if;
  select count(*) into v_pocet from regexp_matches(v_def, p_vzor, 'g');
  if v_pocet <> 1 then
    raise exception 'ukazka: ve funkci % je vzor % %krát, čekal jsem 1', p_funkce, p_vzor, v_pocet;
  end if;
  execute regexp_replace(v_def, '(' || p_vzor || ')', E'\\1\n      and not t.ukazka');
end;
$$;

do $$
declare
  r record;
  v_pocet integer := 0;
begin
  for r in
    select p.oid::regprocedure as funkce, v.vzor
    from (values
      ('statistiky_prehled',  'where t\.service_id = any\(p_service_ids\)\s+and t\.deleted_at is null'),
      ('statistiky_technici', 'where t\.service_id = any\(p_service_ids\)\s+and t\.deleted_at is null'),
      ('odmeny_prehled',      'where t\.service_id = p_service_id\s+and t\.deleted_at is null')
    ) as v(funkce, vzor)
    join pg_proc p on p.proname = v.funkce and p.pronamespace = 'public'::regnamespace
  loop
    perform pg_temp.ukazka_doplnit(r.funkce, r.vzor);
    v_pocet := v_pocet + 1;
  end loop;
  if v_pocet <> 3 then
    raise exception 'ukazka: čekal jsem 3 funkce statistik a odměn, našel jsem %', v_pocet;
  end if;
end
$$;

-- ── 5. Označení stávajících ukázek ────────────────────────────────────────
-- Samostatná funkce, ať jde po nasazení bezpečně spustit znovu (jen
-- service_role / migrace; přihlášený uživatel ji volat nesmí).

create or replace function public.ukazka_oznac_stavajici()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_oznaceno integer;
begin
  perform set_config('jobi.ukazka_oznaceni', '1', true);
  with stopa as (
    select ss.service_id, x.id::uuid as ticket_id
    from public.service_settings ss
    cross join lateral jsonb_array_elements_text(
      case when jsonb_typeof(ss.config -> 'demo_data' -> 'ticketIds') = 'array'
           then ss.config -> 'demo_data' -> 'ticketIds' else '[]'::jsonb end
    ) as x(id)
    where x.id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  )
  update public.tickets t
     set ukazka = true,
         customer_phone = null,
         customer_email = null
    from stopa s
   where t.id = s.ticket_id
     and t.service_id = s.service_id
     and not t.ukazka
     and coalesce(t.customer_name, '') like 'Ukázka – %'
     and coalesce(t.notes, '') like '%(ukázková zakázka)%'
     and t.customer_id is null
     and t.firma_id is null
     and not exists (select 1 from public.invoice_tickets x where x.ticket_id = t.id)
     and not exists (select 1 from public.invoices x where x.ticket_id = t.id)
     and not exists (select 1 from public.pokladna_pohyby x where x.ticket_id = t.id)
     and not exists (select 1 from public.inventory_reservations x where x.ticket_id = t.id)
     and not exists (select 1 from public.inventory_purchase_order_items x where x.ticket_id = t.id)
     and not exists (select 1 from public.ticket_shipment_items x where x.ticket_id = t.id)
     and not exists (select 1 from public.warranty_claims x where x.source_ticket_id = t.id)
     and not exists (select 1 from public.odmeny_rucni x where x.ticket_id = t.id)
     and not exists (select 1 from public.ticket_work_sessions x where x.ticket_id = t.id)
     and not exists (select 1 from public.sms_conversations x where x.ticket_id = t.id);
  get diagnostics v_oznaceno = row_count;
  perform set_config('jobi.ukazka_oznaceni', '', true);
  return v_oznaceno;
end;
$$;

revoke all on function public.ukazka_oznac_stavajici() from public, anon, authenticated;

do $$
begin
  raise notice 'ukazka: jako ukázka označeno % stávajících zakázek', public.ukazka_oznac_stavajici();
end
$$;

