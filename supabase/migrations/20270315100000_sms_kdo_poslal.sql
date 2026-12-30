-- Kdo poslal SMS a ke které zakázce. Ukazuje se v SMS chatu a v historii zakázky,
-- jen obsluze; zákazníkovi se v SMS nic nemění.
--
-- poslal_jak: clovek      = přihlášený člen servisu (poslal = jeho účet)
--             telefon     = obsluha z aplikace Jobi SMS; telefon se prokazuje klíčem,
--                           ne jménem, proto jen pobočka telefonu (poslal_telefon)
--             automaticky = pravidlo, připomínka, SMS po zmeškaném hovoru
--             null        = zpráva z doby před touhle migrací, nebo příchozí
--
-- zakazka_id je bez cizího klíče schválně: smazaná zakázka zprávu nemá měnit
-- a chat patří zákazníkovi (sms_conversations.ticket_id drží jen poslední zakázku).

alter table public.sms_messages
  add column if not exists poslal uuid references auth.users(id) on delete set null,
  add column if not exists poslal_jak text check (poslal_jak in ('clovek', 'telefon', 'automaticky')),
  add column if not exists poslal_telefon text,
  add column if not exists zakazka_id uuid;

create index if not exists sms_messages_zakazka_idx on public.sms_messages (zakazka_id, sent_at desc) where zakazka_id is not null;
create index if not exists sms_messages_poslal_idx on public.sms_messages (poslal) where poslal is not null;

create or replace function public._sms_kdo_poslal()
returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare
  v_uid uuid := auth.uid();
  v_zakazka uuid;
begin
  if tg_op = 'UPDATE' then
    -- Člen smí zprávu měnit (přečtení), ale ne to, kdo ji poslal. Vyprázdnění po
    -- smazání účtu (on delete set null) přichází z triggeru, proto hloubka 2.
    if v_uid is not null and pg_trigger_depth() < 2 then
      new.poslal := old.poslal;
      new.poslal_jak := old.poslal_jak;
      new.poslal_telefon := old.poslal_telefon;
      new.zakazka_id := old.zakazka_id;
    end if;
    return new;
  end if;

  if new.direction <> 'outbound' then
    new.poslal := null; new.poslal_jak := null; new.poslal_telefon := null; new.zakazka_id := null;
    return new;
  end if;

  if v_uid is not null then
    -- Přihlášený zapisuje vždycky sám za sebe.
    new.poslal := v_uid; new.poslal_jak := 'clovek'; new.poslal_telefon := null;
  elsif new.poslal_jak is null and new.sms_rezervace_id is not null then
    select 'automaticky' into new.poslal_jak from public.sms_rezervace r where r.id = new.sms_rezervace_id and r.zdroj = 'automatizace';
  end if;

  -- Zakázka jen ze stejného servisu; bez ní ta, ke které chat zrovna patří.
  select coalesce(
           (select t.id from public.tickets t where t.id = new.zakazka_id and t.service_id = c.service_id),
           c.ticket_id)
    into v_zakazka
    from public.sms_conversations c where c.id = new.conversation_id;
  new.zakazka_id := v_zakazka;
  return new;
end $$;
revoke all on function public._sms_kdo_poslal() from public, anon, authenticated;

drop trigger if exists trg_sms_kdo_poslal on public.sms_messages;
create trigger trg_sms_kdo_poslal before insert or update of poslal, poslal_jak, poslal_telefon, zakazka_id
  on public.sms_messages for each row execute function public._sms_kdo_poslal();

-- Telefonu přibude název pobočky, ke které je spárovaný.
create or replace function public.sms_app_prijemce(p_klic text, p_konverzace uuid default null, p_zakazka uuid default null)
returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  b public.sms_brany := public._sms_brana_podle_klice(p_klic);
  v jsonb := public.sms_app_vlakno(p_klic, p_konverzace, p_zakazka, null, null, 1);
begin
  if v ->> 'stav' <> 'ok' then return jsonb_build_object('stav', v ->> 'stav'); end if;
  return jsonb_build_object('stav', 'ok', 'service_id', b.service_id, 'telefon', v ->> 'telefon', 'jmeno', v ->> 'jmeno',
    'pobocka', (select s.name from public.branches s where s.id = b.branch_id),
    -- U existující konverzace její zakázka, i smazaná: rozhoduje o pobočce a o čísle.
    'ticket_id', coalesce(p_zakazka, (select c.ticket_id from public.sms_conversations c where c.id = p_konverzace)));
end $$;

notify pgrst, 'reload schema';
