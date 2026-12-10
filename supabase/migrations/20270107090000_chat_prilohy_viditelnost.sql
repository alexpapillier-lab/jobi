-- Chat týmu: přílohu vidí jen ten, kdo vidí zprávu
-- ============================================================================
--
-- PROČ: Politika `chat_prilohy_select` (20260913180000_chat.sql) pouštěla
-- k souboru každého nescrytého člena servisu podle první složky cesty
-- (`<service_id>/…`). Zprávy samotné jsou přitom chráněné přesně – soukromou
-- zprávu vidí jen její dva účastníci, kanál pobočky jen lidé s povolenou
-- pobočkou. Kolega, který zprávu nevidí, si ale její přílohu mohl vypsat
-- (výpis bucketu) a nechat podepsat. A soubor ze smazané zprávy zůstal
-- čitelný všem členům.
--
-- NOVĚ smí soubor v bucketu `chat-prilohy` číst:
--   * kdo vidí nesmazanou zprávu, která ho má v `attachments`
--     (stejná funkce `chat_kanal_viditelny` jako u zpráv), nebo
--   * kdo ho nahrál (`owner`) a je pořád členem servisu – potřebuje ho
--     vidět mezi nahráním a odesláním zprávy (fronta neodeslaných).
--
-- NIC SE NEMAŽE. Stávající soubory i zprávy zůstávají; přílohy existujících
-- zpráv jsou dál dostupné všem, kdo zprávu vidí (cesta v `attachments` je
-- ta samá, pod kterou klient soubor nahrál). Soubory smazaných zpráv a
-- nikdy neodeslané soubory zůstávají v úložišti – vidí je jen ten, kdo je
-- nahrál, a zálohy (service_role).
--
-- Navíc: zpráva smí nést jen přílohy ze složky svého servisu. Dřív šlo do
-- zprávy servisu A zapsat cestu z jiného servisu; číst by ji nikdo nemohl,
-- ale kontrola na jednom místě je jistější.

-- ── 1) Index pro dohledání zprávy podle cesty přílohy ───────────────────────
create index if not exists chat_messages_prilohy_idx
  on public.chat_messages using gin (attachments jsonb_path_ops)
  where attachments <> '[]'::jsonb;

-- ── 2) Smí přihlášený číst tenhle soubor? ───────────────────────────────────
-- security definer + row_security off: dotaz do chat_messages se rozhoduje
-- stejnou funkcí jako politika čtení zpráv, výsledkem je jen ano/ne.
create or replace function public.chat_priloha_viditelna(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_slozka text := coalesce((storage.foldername(p_name))[1], '');
begin
  -- Regulární výraz před přetypováním: cizí cesta nesmí shodit dotaz.
  if auth.uid() is null
     or v_slozka !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
     or not public.chat_je_clen(v_slozka::uuid, auth.uid()) then
    return false;
  end if;
  return exists (
    select 1
      from public.chat_messages m
     where m.service_id = v_slozka::uuid
       and m.deleted_at is null
       and m.attachments <> '[]'::jsonb
       and m.attachments @> jsonb_build_array(jsonb_build_object('path', p_name))
       and public.chat_kanal_viditelny(m.service_id, m.branch_id, m.sender_id, m.recipient_id)
  );
end;
$$;
revoke all on function public.chat_priloha_viditelna(text) from public, anon;
grant execute on function public.chat_priloha_viditelna(text) to authenticated, service_role;

comment on function public.chat_priloha_viditelna(text) is
  'Chat: vidí přihlášený nesmazanou zprávu, která má tento soubor v attachments? (politika chat_prilohy_select)';

drop policy if exists "chat_prilohy_select" on storage.objects;
create policy "chat_prilohy_select"
on storage.objects for select
to authenticated
using (
  bucket_id = 'chat-prilohy'
  and (
    (owner = auth.uid() and public.chat_priloha_clena(name))
    or public.chat_priloha_viditelna(name)
  )
);

-- ── 3) Přílohy zprávy jen ze složky vlastního servisu ───────────────────────
create or replace function public.chat_prilohy_ze_servisu(p_service_id uuid, p_attachments jsonb)
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(bool_and(
           jsonb_typeof(a) = 'object'
           and coalesce(a->>'path', '') like p_service_id::text || '/%'
           and position('..' in coalesce(a->>'path', '')) = 0
         ), true)
    from jsonb_array_elements(coalesce(p_attachments, '[]'::jsonb)) a;
$$;
revoke all on function public.chat_prilohy_ze_servisu(uuid, jsonb) from public, anon;
grant execute on function public.chat_prilohy_ze_servisu(uuid, jsonb) to authenticated, service_role;

-- Restriktivní politika: platí jen pro nové řádky a změny, stávající zprávy
-- se nečtou ani nepřepisují.
drop policy if exists chat_messages_prilohy_ze_servisu on public.chat_messages;
create policy chat_messages_prilohy_ze_servisu on public.chat_messages
  as restrictive for insert to authenticated
  with check (public.chat_prilohy_ze_servisu(service_id, attachments));

-- U úpravy se hlídá jen změna příloh (trigger, ne politika): stávající
-- zprávu jde dál smazat nebo připnout, i kdyby měla historicky jinou cestu.
create or replace function public.chat_messages_hlidej_prilohy()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is not null
     and new.attachments is distinct from old.attachments
     and not public.chat_prilohy_ze_servisu(new.service_id, new.attachments) then
    raise exception 'Příloha zprávy musí být ze složky tohoto servisu.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_chat_messages_hlidej_prilohy on public.chat_messages;
create trigger trg_chat_messages_hlidej_prilohy
  before update on public.chat_messages
  for each row execute function public.chat_messages_hlidej_prilohy();
