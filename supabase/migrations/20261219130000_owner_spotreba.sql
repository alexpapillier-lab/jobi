-- Owner 2.0, etapa 4 – spotřeba servisů pro ziskovost (jen čtení, jen majitel aplikace)
-- ============================================================================
--
-- owner_spotreba_servisu(od, do) vrátí po servisech jen POČTY:
--   sms_odchozi_segmenty  – rezervace SMS (sms_rezervace), stav odeslano/nejiste,
--                            založené v období; to je účtovací jednotka Twilia (segment);
--   sms_odchozi_bez_rezervace – odchozí zprávy bez rezervace (starší cesta), segmenty odhadem;
--   sms_prichozi_zprav, sms_prichozi_segmenty – příchozí SMS; Twilio účtuje i příchozí
--                            po segmentech, počet segmentů se odhaduje z délky textu
--                            (GSM-7 160/153 znaků, jinak UCS-2 70/67) PŘÍMO V DATABÁZI;
--                            text zprávy funkci neopouští;
--   telefonnich_cisel     – aktivní čísla servisu (měsíční poplatek za číslo);
--   uloziste_bajtu        – poslední denní snímek úložiště v období;
--   zakazek               – založené zakázky v období (bez ukázkových a smazaných).
-- Přepočet na peníze dělá klient ze sazeb v naklady_sazby a jasně ho označí jako odhad.
--
-- ROLLBACK: drop function if exists public.owner_spotreba_servisu(timestamptz, timestamptz);
--           drop function if exists public._sms_segmentu(text);

create or replace function public._sms_segmentu(p_text text)
returns integer language sql immutable parallel safe set search_path = public as $$
  select case
    when p_text is null or p_text = '' then 1
    -- GSM-7 (základní znaková sada, bez háčků a čárek): 160 znaků, při dělení 153
    when p_text ~ '^[A-Za-z0-9 @£$¥èéùìòÇØøÅåÆæßÉÄÖÑÜäöñüà!"#%&''()*+,./:;<=>?¡¿§\n\r_-]*$'
      then case when length(p_text) <= 160 then 1 else ceil(length(p_text) / 153.0)::int end
    -- UCS-2 (čeština s diakritikou, emoji): 70 znaků, při dělení 67
    else case when length(p_text) <= 70 then 1 else ceil(length(p_text) / 67.0)::int end
  end
$$;
revoke all on function public._sms_segmentu(text) from public, anon, authenticated;

create or replace function public.owner_spotreba_servisu(p_od timestamptz, p_do timestamptz default now())
returns table (
  service_id uuid,
  sms_odchozi_segmenty integer,
  sms_odchozi_bez_rezervace integer,
  sms_prichozi_zprav integer,
  sms_prichozi_segmenty integer,
  telefonnich_cisel integer,
  uloziste_bajtu bigint,
  zakazek integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if p_do < p_od or p_do - p_od > interval '800 days' then raise exception 'Období nejvýš 800 dní.' using errcode = '22023'; end if;
  return query
  with rez as (
    select r.service_id, sum(r.segmenty)::int as seg from public.sms_rezervace r
     where r.stav in ('odeslano', 'nejiste') and r.created_at >= p_od and r.created_at < p_do group by 1
  ), zpr as (
    select c.service_id,
           count(*) filter (where m.direction = 'outbound' and m.sms_rezervace_id is null)::int as bez_rez,
           sum(public._sms_segmentu(m.body)) filter (where m.direction = 'outbound' and m.sms_rezervace_id is null)::int as bez_rez_seg,
           count(*) filter (where m.direction = 'inbound')::int as prich,
           sum(public._sms_segmentu(m.body)) filter (where m.direction = 'inbound')::int as prich_seg
      from public.sms_messages m join public.sms_conversations c on c.id = m.conversation_id
     where m.sent_at >= p_od and m.sent_at < p_do group by 1
  ), cis as (
    select n.service_id, count(*)::int as n from public.service_phone_numbers n where n.active group by 1
  ), ulo as (
    select u.service_id, sum(u.bajtu)::bigint as b from public.uloziste_spotreba u
     where u.den = (select max(den) from public.uloziste_spotreba where den <= p_do::date) and u.service_id is not null group by 1
  ), zak as (
    select t.service_id, count(*)::int as n from public.tickets t
     where t.created_at >= p_od and t.created_at < p_do and t.ukazka = false and t.deleted_at is null group by 1
  )
  select s.id,
         coalesce(rez.seg, 0) + coalesce(zpr.bez_rez_seg, 0),
         coalesce(zpr.bez_rez, 0),
         coalesce(zpr.prich, 0),
         coalesce(zpr.prich_seg, 0),
         coalesce(cis.n, 0),
         ulo.b,
         coalesce(zak.n, 0)
    from public.services s
    left join rez on rez.service_id = s.id
    left join zpr on zpr.service_id = s.id
    left join cis on cis.service_id = s.id
    left join ulo on ulo.service_id = s.id
    left join zak on zak.service_id = s.id;
end $$;
revoke all on function public.owner_spotreba_servisu(timestamptz, timestamptz) from public, anon;
grant execute on function public.owner_spotreba_servisu(timestamptz, timestamptz) to authenticated;
comment on function public.owner_spotreba_servisu(timestamptz, timestamptz) is
  'Spotřeba servisů za období (jen počty, bez obsahu zpráv) pro odhad přímých nákladů. Jen majitel aplikace.';
