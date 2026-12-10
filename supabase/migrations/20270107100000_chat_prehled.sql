-- Chat týmu: přehled konverzací a rychlejší nepřečtené
-- ============================================================================
--
-- PROČ:
--   * `chat_neprectene` procházela celou historii servisu a pro KAŽDOU zprávu
--     volala `chat_kanal_viditelny` (členství + pobočky). Volá se při každém
--     otevření chatu a pár sekund po každé cizí zprávě u každého člena – s
--     rostoucí historií to zpomaluje celý servis.
--   * Nový kolega (bez značek přečtení) měl jako nepřečtenou celou historii.
--   * Nový přehled konverzací v aplikaci potřebuje u každého kanálu poslední
--     zprávu a počet zmínek „mě“ – jedním dotazem, ne dotazem na kanál.
--
-- JAK: nejdřív se jednou zjistí kanály, které přihlášený vidí (stejná pravidla
-- jako `chat_kanaly`: kanál servisu, povolené pobočky – jen má-li servis víc
-- než jednu –, soukromé zprávy s nescrytými kolegy bez majitele aplikace).
-- Pak se pro každý kanál zvlášť přes existující indexy spočítá:
--   * nepřečtené: nesmazané cizí zprávy novější než značka přečtení, ale
--     nejdřív od vstupu do týmu a nejvýš 90 dní zpátky,
--   * zmínky: z nepřečtených ty, které mají v `mentions` {typ: clen, id: já},
--   * poslední zprávu kanálu (i smazanou – přehled ukáže „Zpráva smazána“).
--
-- Mění se jen funkce (a přidává jedna); tabulky ani data ne.

create or replace function public._chat_prehled_radky(p_service_id uuid)
returns table (
  kanal text,
  neprectene integer,
  zminky integer,
  posledni_id uuid,
  posledni_od uuid,
  posledni_text text,
  posledni_priloh integer,
  posledni_cas timestamptz,
  posledni_smazana boolean
)
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_uid uuid := auth.uid();
  v_od timestamptz;
  v_zminka jsonb;
begin
  if v_uid is null
     or not public.chat_je_clen(p_service_id, v_uid)
     or not public.servis_je_aktivni(p_service_id) then
    return;
  end if;

  select greatest(coalesce(m.created_at, '-infinity'::timestamptz), now() - interval '90 days')
    into v_od
    from public.service_memberships m
   where m.service_id = p_service_id and m.user_id = v_uid;

  v_zminka := jsonb_build_array(jsonb_build_object('typ', 'clen', 'id', v_uid::text));

  return query
  with kanaly as (
    select 'servis'::text as k, null::uuid as pobocka, null::uuid as druhy
    union all
    select 'pobocka:' || b.id::text, b.id, null::uuid
      from public.branches b
     where b.service_id = p_service_id
       and (select count(*) from public.branches x where x.service_id = p_service_id) > 1
       and public.pobocka_povolena(p_service_id, b.id)
    union all
    select 'dm:' || m.user_id::text, null::uuid, m.user_id
      from public.service_memberships m
     where m.service_id = p_service_id
       and m.skryty = false
       and m.user_id <> v_uid
       and not public.je_root_owner_id(m.user_id)
       and not public.je_root_owner_id(v_uid)
  ),
  s_odkud as (
    select k.*, greatest(coalesce(r.last_read_at, '-infinity'::timestamptz), v_od) as od
      from kanaly k
      left join public.chat_reads r
        on r.user_id = v_uid and r.service_id = p_service_id and r.kanal = k.k
  )
  select s.k,
         coalesce(n.pocet, 0)::integer,
         coalesce(n.zminek, 0)::integer,
         p.id, p.sender_id, left(p.text, 160), jsonb_array_length(p.attachments), p.created_at, p.deleted_at is not null
    from s_odkud s
    left join lateral (
      select count(*) as pocet,
             count(*) filter (where z.mentions @> v_zminka) as zminek
        from public.chat_messages z
       where z.service_id = p_service_id
         and z.created_at > s.od
         and z.deleted_at is null
         and z.sender_id <> v_uid
         and case
               when s.druhy is not null then z.recipient_id is not null
                    and ((z.sender_id = s.druhy and z.recipient_id = v_uid) or (z.sender_id = v_uid and z.recipient_id = s.druhy))
               when s.pobocka is not null then z.branch_id = s.pobocka and z.recipient_id is null
               else z.branch_id is null and z.recipient_id is null
             end
    ) n on true
    left join lateral (
      select z.*
        from public.chat_messages z
       where z.service_id = p_service_id
         and case
               when s.druhy is not null then z.recipient_id is not null
                    and ((z.sender_id = s.druhy and z.recipient_id = v_uid) or (z.sender_id = v_uid and z.recipient_id = s.druhy))
               when s.pobocka is not null then z.branch_id = s.pobocka and z.recipient_id is null
               else z.branch_id is null and z.recipient_id is null
             end
       order by z.created_at desc
       limit 1
    ) p on true;
end;
$$;
revoke all on function public._chat_prehled_radky(uuid) from public, anon, authenticated;
grant execute on function public._chat_prehled_radky(uuid) to service_role;

comment on function public._chat_prehled_radky(uuid) is
  'Chat (interní): viditelné kanály přihlášeného s nepřečtenými, zmínkami a poslední zprávou. Volají chat_prehled a chat_neprectene.';

-- Přehled pro seznam konverzací:
-- {"servis": {"neprectene": 2, "zminky": 1, "posledni": {id, sender_id, text, priloh, created_at, smazana}}, ...}
-- Kanál bez zpráv má "posledni": null. Nečlen dostane '{}'.
create or replace function public.chat_prehled(p_service_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select coalesce(jsonb_object_agg(r.kanal, jsonb_build_object(
           'neprectene', r.neprectene,
           'zminky', r.zminky,
           'posledni', case when r.posledni_id is null then null else jsonb_build_object(
             'id', r.posledni_id,
             'sender_id', r.posledni_od,
             'text', case when r.posledni_smazana then '' else r.posledni_text end,
             'priloh', r.posledni_priloh,
             'created_at', r.posledni_cas,
             'smazana', r.posledni_smazana) end)), '{}'::jsonb)
    from public._chat_prehled_radky(p_service_id) r;
$$;
revoke all on function public.chat_prehled(uuid) from public, anon;
grant execute on function public.chat_prehled(uuid) to authenticated;

-- Nepřečtené po kanálech ({"servis": 3, "pobocka:<id>": 1, "dm:<id>": 2}),
-- stejný tvar jako dřív, nově ze stejného výpočtu jako přehled.
create or replace function public.chat_neprectene(p_service_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select coalesce(jsonb_object_agg(r.kanal, r.neprectene) filter (where r.neprectene > 0), '{}'::jsonb)
    from public._chat_prehled_radky(p_service_id) r;
$$;
revoke all on function public.chat_neprectene(uuid) from public, anon;
grant execute on function public.chat_neprectene(uuid) to authenticated;
