-- Fotky z telefonu, které se ještě nahrávají, když kolega uloží příjem.
--
-- Uložení příjmu odkaz z QR kódu smazalo: rozdělané nahrávání skončilo
-- hláškou „Neplatný odkaz“ a fotka v zakázce chyběla. Odkaz se teď převede
-- na založenou zakázku a do konce své platnosti nahrává do ní.
--
-- Obě funkce si zamknou řádek odkazu, takže souběžné nahrání a uložení
-- příjmu fotku neztratí ani nepřidají dvakrát. Volá je jen server
-- (capture-upload, capture-claim-draft).

-- Přidá nahranou fotku: ke konceptu příjmu, nebo rovnou k zakázce.
create or replace function public.capture_pridej_fotku(p_token_id uuid, p_url text, p_pred boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket uuid;
begin
  select t.ticket_id into v_ticket from public.capture_tokens t where t.id = p_token_id for update;
  if not found then
    raise exception 'Odkaz už neexistuje.' using errcode = 'P0002';
  end if;
  if v_ticket is null then
    insert into public.draft_capture_photos (capture_token_id, photo_url) values (p_token_id, p_url);
  else
    perform public.pridej_fotku_zakazky(v_ticket, p_url, p_pred);
  end if;
end;
$$;

-- Převede odkaz konceptu na zakázku a dosavadní fotky k ní připojí (v pořadí
-- nahrání). Vrací počet připojených; opakování se stejnou zakázkou nic nezdvojí.
create or replace function public.capture_prevezmi_fotky(p_token_id uuid, p_ticket_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_servis uuid;
  v_ticket uuid;
  v_fotky jsonb;
begin
  select t.service_id, t.ticket_id into v_servis, v_ticket
  from public.capture_tokens t where t.id = p_token_id for update;
  if not found or (v_ticket is not null and v_ticket <> p_ticket_id) then
    raise exception 'Odkaz už neexistuje nebo patří jiné zakázce.' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.tickets k where k.id = p_ticket_id and k.service_id = v_servis) then
    raise exception 'Zakázka nepatří servisu odkazu.' using errcode = '42501';
  end if;

  with smazane as (
    delete from public.draft_capture_photos f where f.capture_token_id = p_token_id
    returning f.photo_url, f.created_at, f.id
  )
  select coalesce(jsonb_agg(s.photo_url order by s.created_at, s.id), '[]'::jsonb) into v_fotky from smazane s;

  if v_fotky <> '[]'::jsonb then
    update public.tickets k
       set diagnostic_photos_before = coalesce(k.diagnostic_photos_before, '[]'::jsonb) || v_fotky
     where k.id = p_ticket_id;
  end if;
  update public.capture_tokens t set ticket_id = p_ticket_id where t.id = p_token_id and t.ticket_id is null;
  return jsonb_array_length(v_fotky);
end;
$$;

revoke all on function public.capture_pridej_fotku(uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.capture_prevezmi_fotky(uuid, uuid) from public, anon, authenticated;
grant execute on function public.capture_pridej_fotku(uuid, text, boolean) to service_role;
grant execute on function public.capture_prevezmi_fotky(uuid, uuid) to service_role;
