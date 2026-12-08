-- ════════════════════════════════════════════════════════════════════════
-- Kdy zakázka přešla do svého aktuálního stavu (tickets.status_changed_at)
-- ════════════════════════════════════════════════════════════════════════
--
-- K čemu: Nastavení → Zakázky → Dlouho ve stavu. Servis si vybere stavy
-- a počet dní; zakázka, která v některém z nich leží tolik dní nebo déle,
-- dostane v seznamu štítek „V tomto stavu N dní“ (src/lib/dniVeStavu.ts).
--
-- Dřív se to dalo zjistit jen z ticket_history (dotaz na historii každé
-- zakázky v seznamu). Sloupec drží čas poslední změny stavu přímo v řádku,
-- seznam ho čte spolu s ostatními sloupci (SLOUPCE_SEZNAMU).
--
-- PLNÍ HO JEN DATABÁZE (trigger níže): při založení = created_at, při změně
-- stavu = now(); jinak zůstává. Hodnota od klienta se ignoruje, takže ji
-- uložení celé zakázky z paměti (starší řádek) nepřepíše.
--
-- DOPLNĚNÍ EXISTUJÍCÍCH ZAKÁZEK: čas poslední změny stavu z ticket_history;
-- zakázka bez změny stavu v historii, ale se záznamem o založení = created_at
-- (je ve stavu od založení); starší zakázky bez historie = updated_at.
-- Doplnění běží s vypnutými uživatelskými triggery tabulky tickets, aby
-- nezvedlo updated_at a version, nezapsalo řádek do historie a nespustilo
-- webhooky ani automatizace. DISABLE TRIGGER je transakční a drží zámek
-- SHARE ROW EXCLUSIVE do konce migrace: souběžný zápis zakázky počká,
-- vypnuté triggery nikdy nevidí. Doplnění je jeden UPDATE přes všechny
-- zakázky (realtime pošle otevřeným aplikacím změnu řádků).

alter table public.tickets add column if not exists status_changed_at timestamptz;

comment on column public.tickets.status_changed_at is
  'Kdy zakázka přešla do aktuálního stavu. Plní trigger trg_tickets_stav_od (klient nepřepíše).';

create or replace function public.tickets_stav_od()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    new.status_changed_at := coalesce(new.created_at, now());
  elsif new.status is distinct from old.status then
    new.status_changed_at := now();
  else
    new.status_changed_at := old.status_changed_at;
  end if;
  return new;
end;
$$;

comment on function public.tickets_stav_od() is
  'Trigger: tickets.status_changed_at = čas poslední změny stavu (při založení created_at).';

revoke all on function public.tickets_stav_od() from public, anon, authenticated;

-- Název začíná trg_t…: BEFORE triggery běží podle abecedy, takže tenhle
-- poběží až po trg_enforce_ticket_basic_update_permissions. Ta by jinak
-- v nastaveném čase viděla změnu sloupce a technikovi, který smí jen
-- přepínat stav, by změnu stavu odmítla (stejně jako trg_tickets_completed_at).
drop trigger if exists trg_tickets_stav_od on public.tickets;
create trigger trg_tickets_stav_od
  before insert or update on public.tickets
  for each row execute function public.tickets_stav_od();

-- Doplnění existujících zakázek (jen prázdné – opakované spuštění nic nemění).
alter table public.tickets disable trigger user;

update public.tickets t
   set status_changed_at = coalesce(
         -- poslední změna stavu v historii (nový i starý tvar záznamu)
         (select max(h.created_at)
            from public.ticket_history h
           where h.ticket_id = t.id
             and h.action = 'updated'
             and (
               (h.details -> 'changes' ? 'status'
                 and (h.details -> 'changes' -> 'status' -> 'old') is distinct from (h.details -> 'changes' -> 'status' -> 'new'))
               or (h.details ? 'status_new'
                 and (h.details -> 'status_old') is distinct from (h.details -> 'status_new'))
             )),
         -- historie od založení a žádná změna stavu = ve stavu od založení
         case when exists (select 1 from public.ticket_history h where h.ticket_id = t.id and h.action = 'created')
              then t.created_at end,
         t.updated_at,
         t.created_at,
         now())
 where t.status_changed_at is null;

alter table public.tickets enable trigger user;

-- ────────────────────────────────────────────────────────────────────────
-- Seznam zakázek na serveru vrací nový sloupec v řádku stránky
-- (SLOUPCE_SEZNAMU – hlídá src/pages/Orders/serverovySeznam.test.ts).
-- Tělo je kopie 20261228090000_zakazky_seznam.sql, přibyl jen
-- 'status_changed_at'. Oprávnění funkce zůstávají (create or replace).
-- ────────────────────────────────────────────────────────────────────────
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
             'ukazka', t.ukazka, 'device_type', t.device_type, 'device_fields_hledani', t.device_fields_hledani,
             'status_changed_at', t.status_changed_at)
             from public.tickets t where t.id = s.id)
         else (select to_jsonb(c) from public.warranty_claims c where c.id = s.id) end as radek,
         s.celkem
    from stranka s
   order by s.poradi
$$;

comment on function public.zakazky_seznam(uuid, uuid, text, text, text, text[], text, text[], text[], uuid, boolean, timestamptz, boolean, text, int, int) is
  'Stránka seznamu zakázek (server). Stejná pravidla jako src/pages/Orders/pravidlaSeznamu.ts; RLS přihlášeného.';
