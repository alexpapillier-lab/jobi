-- SMS: kolik zpráv zbývá v měsíčním balíčku (údaj u pole pro psaní SMS).
--
-- Spotřebu počítá sms_rezervuj (20261208110000) z tabulky sms_rezervace,
-- kterou přihlášený uživatel číst nesmí. Tahle funkce vrátí jen součet pro
-- vlastní servis volajícího: limit z nároku a spotřebu měsíce = rezervace
-- (bez uvolněných) + zprávy odeslané tento měsíc bez rezervace (starší kód;
-- jejich segmenty se odhadnou podle délky textu, text se ukládá bez
-- diakritiky → GSM 160/153 znaků). Od ledna 2027 jsou všechny zprávy
-- s rezervací a údaj je přesný. Nic nezapisuje, cenu ani limit nemění.

create or replace function public.sms_zbyva(p_service_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_mesic text := to_char(now() at time zone 'UTC', 'YYYY-MM');
  v_zacatek timestamptz := date_trunc('month', now() at time zone 'UTC') at time zone 'UTC';
  v_narok public.service_entitlements%rowtype;
  v_spotreba integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not exists (
       select 1 from public.service_memberships m where m.service_id = p_service_id and m.user_id = auth.uid()) then
    raise exception 'Nejste členem servisu.' using errcode = '42501';
  end if;
  if coalesce(auth.role(), '') <> 'service_role' and p_service_id = any (public.vypnute_servisy()::uuid[]) then
    raise exception 'Servis je vypnutý nebo je vaše členství pozastavené.' using errcode = '42501';
  end if;

  select * into v_narok from public.service_entitlements e
   where e.service_id = p_service_id and e.module = 'sms' and e.active
     and (e.valid_until is null or e.valid_until > now());
  if v_narok.id is null then
    return jsonb_build_object('aktivni', false);
  end if;

  select public._sms_spotreba_rezervaci(p_service_id, v_mesic)
       + coalesce((
           select sum(case when length(m.body) <= 160 then 1 else ceil(length(m.body) / 153.0) end)::integer
             from public.sms_messages m
             join public.sms_conversations c on c.id = m.conversation_id
            where c.service_id = p_service_id and m.direction = 'outbound'
              and m.sms_rezervace_id is null and m.sent_at >= v_zacatek), 0)
    into v_spotreba;

  return jsonb_build_object(
    'aktivni', true,
    'limit', v_narok.quota,
    'spotrebovano', v_spotreba,
    'zbyva', case when v_narok.quota is null then null else greatest(v_narok.quota - v_spotreba, 0) end
  );
end;
$$;

comment on function public.sms_zbyva(uuid) is
  'Měsíční balíček SMS servisu: limit, spotřeba, zbývá (jen pro členy servisu).';

revoke all on function public.sms_zbyva(uuid) from public, anon;
grant execute on function public.sms_zbyva(uuid) to authenticated, service_role;
