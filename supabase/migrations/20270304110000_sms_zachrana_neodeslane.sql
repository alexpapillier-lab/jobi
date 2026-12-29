-- Záchrana neodeslané SMS z vlastního čísla (iPhone): „Poslat znovu“ a
-- „Poslat z čísla jobi“ v chatu. Nic se neposílá samo, vždy klikne obsluha.
--
--   * Náhrada je nová zpráva v chatu a ukazuje na původní (nahrazuje_id).
--   * Dvojí odeslání hlídá rezervace: sms-send pro náhradu používá klíč
--     „nahrada:<id původní zprávy>“ (sms_rezervace je unikátní na servis a klíč),
--     takže dvě okna ani dvojklik nepošlou dvě SMS, ani každou jinou cestou.
--   * Zpráva, která ještě čeká na telefon, se musí nejdřív stáhnout z fronty.
--
-- Žádná existující funkce se nepřepisuje. Nasadit PŘED webem (chat čte
-- sloupec nahrazuje_id) a před funkcí sms-send.

set local lock_timeout = '3s';

alter table public.sms_messages add column if not exists nahrazuje_id uuid references public.sms_messages(id) on delete set null;
comment on column public.sms_messages.nahrazuje_id is 'Neodeslaná zpráva, místo které obsluha poslala tuhle. Zapisuje jen sms-send.';
create unique index if not exists sms_messages_nahrazuje_uq on public.sms_messages (nahrazuje_id) where nahrazuje_id is not null;

-- Číslo Jobi, ze kterého smí servis poslat náhradu: jeho hlavní číslo, nebo to,
-- které měl před přepnutím na iPhone. null = žádné nemá (nikdy se nepřiděluje nové).
-- Po přepnutí je bezpečné: odpověď zákazníka směruje vazba (číslo, telefon) →
-- servis, ne service_phone_numbers; když má zákazník na tom čísle vazbu na jiný
-- servis nebo poslal STOP, odeslání zastaví sms_vazba_pro_odeslani.
create or replace function public.sms_cislo_jobi(p_service_id uuid)
returns text
language plpgsql stable security definer set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and (
       not exists (select 1 from public.service_memberships m where m.service_id = p_service_id and m.user_id = auth.uid())
       or p_service_id = any (public.vypnute_servisy()::uuid[])) then
    raise exception 'K tomuto servisu nemáte přístup.' using errcode = '42501';
  end if;
  return (
    select c.twilio_number
      from public.service_phone_numbers n
      left join public.sms_brany b on b.service_id = n.service_id and b.cislo = n.twilio_number and b.token_otisk is not null
      join public.sms_cisla c on c.twilio_number = case n.druh when 'twilio' then n.twilio_number else b.puvodni_cislo end
     where n.service_id = p_service_id and n.active and c.aktivni and c.brana_service_id is null
     limit 1);
end $$;

-- Stáhne z fronty zprávu, kterou si telefon ještě nevyzvedl. „stazeno“ = jistě
-- neodejde; „nejde“ = telefon ji už má (nebo je vyřízená) a rozhodne výsledek.
-- Souběh s sms_brana_vyzvedni řeší zámek řádku: kdo je první, ten zprávu má.
create or replace function public.sms_brana_stahni(p_zprava_id uuid)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  k record;
  v_sid text;
begin
  select m.twilio_sid, c.service_id, t.id as ticket_id, t.branch_id, t.location_branch_id into k
    from public.sms_messages m
    join public.sms_conversations c on c.id = m.conversation_id
    left join public.tickets t on t.id = c.ticket_id
   where m.id = p_zprava_id and m.direction = 'outbound';
  -- Stejně jako čtení chatu: člen servisu a zakázka jeho pobočky.
  if k.service_id is null
     or not exists (select 1 from public.service_memberships x where x.service_id = k.service_id and x.user_id = auth.uid())
     or k.service_id = any (public.vypnute_servisy()::uuid[])
     or (k.ticket_id is not null and not public.zakazka_viditelna_podle_mista(k.service_id, k.branch_id, k.location_branch_id)) then
    raise exception 'K této zprávě nemáte přístup.' using errcode = '42501';
  end if;
  update public.sms_brana_fronta set stav = 'propadlo', text = null, hotovo_at = now()
   where sid = k.twilio_sid and service_id = k.service_id and stav = 'ceka' returning sid into v_sid;
  if v_sid is not null then
    perform public.sms_dorucenka(v_sid, 'canceled', 'iphone_stazeno');
    return 'stazeno';
  end if;
  -- Druhé okno nebo dvojklik: už stažená (nebo propadlá) zpráva je taky v pořádku.
  return case when exists (select 1 from public.sms_brana_fronta where sid = k.twilio_sid and service_id = k.service_id and stav = 'propadlo')
              then 'stazeno' else 'nejde' end;
end $$;

revoke all on function public.sms_cislo_jobi(uuid), public.sms_brana_stahni(uuid) from public, anon, authenticated;
grant execute on function public.sms_cislo_jobi(uuid) to authenticated, service_role;
grant execute on function public.sms_brana_stahni(uuid) to authenticated;
