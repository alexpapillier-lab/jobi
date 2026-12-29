-- Zkušební SMS v průvodci zapojením iPhonu (Nastavení → SMS).
--
-- Správce zadá vlastní mobil, Jobi přes spárovaný telefon pošle jednu krátkou
-- zprávu a průvodce ukazuje, jestli odešla a jestli dorazila odpověď.
--
-- Jde stejnou cestou jako SMS z chatu: souhlas (sms_smi_poslat), předvolby,
-- pojistky a rezervace (sms_rezervuj), STOP a vazba čísla (sms_vazba_pro_odeslani),
-- fronta telefonu (sms_brana_zarad). Všechno v jedné transakci: buď se zařadí
-- celá, nebo nic. Opakovaný požadavek se stejným klíčem druhou SMS nepošle.
-- Proti zneužití: jen majitel nebo správce, pevný text a nejvýš 5 za 24 hodin.
--
-- Žádná existující funkce se nemění.

set local lock_timeout = '3s';

alter table public.sms_brany add column if not exists zkouska_id uuid;
comment on column public.sms_brany.zkouska_id is 'Poslední zkušební SMS tohoto telefonu (sms_rezervace.id).';

create or replace function public.sms_brana_zkouska_stav(p_service_id uuid, p_branch_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.pokladna_spravce(p_service_id) then
    raise exception 'Nastavení SMS vidí majitel nebo správce servisu.' using errcode = '42501';
  end if;
  return (select jsonb_build_object(
      'telefon', c.customer_phone, 'status', m.status, 'chyba_kod', m.chyba_kod, 'kdy', m.sent_at,
      -- Stáří počítá server: hodiny v počítači obsluhy mohou jít jinak.
      'stari_s', floor(extract(epoch from now() - m.sent_at)),
      'vyzvednuto', exists (select 1 from public.sms_brana_fronta f where f.rezervace_id = b.zkouska_id and f.vydano_at is not null),
      'odpoved', exists (select 1 from public.sms_messages o where o.conversation_id = m.conversation_id and o.direction = 'inbound' and o.sent_at >= m.sent_at))
    from public.sms_brany b
    join public.sms_messages m on m.sms_rezervace_id = b.zkouska_id
    join public.sms_conversations c on c.id = m.conversation_id and c.service_id = b.service_id
   where b.service_id = p_service_id and b.branch_id is not distinct from p_branch_id and b.token_otisk is not null
   limit 1);
end $$;

create or replace function public.sms_brana_zkouska(p_service_id uuid, p_telefon text, p_souhlas boolean, p_klic text, p_branch_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  b public.sms_brany;
  v_tel text := regexp_replace(coalesce(p_telefon, ''), '[^0-9+]', '', 'g');
  v_klic text := 'zkouska:' || coalesce(p_klic, '');
  v_nazev text;
  v_text text;
  v_smi jsonb;
  v_rez jsonb;
  v_vazba jsonb;
  v_fronta jsonb;
  v_konv uuid;
begin
  if not public.pokladna_spravce(p_service_id) then
    raise exception 'Zkušební SMS posílá majitel nebo správce servisu.' using errcode = '42501';
  end if;
  if not public.servis_smi_pracovat(p_service_id) then
    raise exception 'Servis je vypnutý nebo mu skončil přístup.' using errcode = '42501';
  end if;
  if not public.has_entitlement(p_service_id, 'sms') then
    raise exception 'Modul SMS není pro tento servis aktivní.' using errcode = '42501';
  end if;
  if coalesce(p_klic, '') !~ '^[A-Za-z0-9_-]{8,100}$' then
    raise exception 'Chybí klíč požadavku.' using errcode = '22023';
  end if;
  select * into b from public.sms_brany
   where service_id = p_service_id and branch_id is not distinct from p_branch_id and token_otisk is not null;
  if b.id is null then
    raise exception 'Telefon pro SMS není spárovaný.' using errcode = '22023';
  end if;

  if v_tel ~ '^[0-9]{9}$' then v_tel := '+420' || v_tel; end if;
  if v_tel ~ '^00' then v_tel := '+' || substr(v_tel, 3); end if;
  if v_tel !~ '^\+[1-9][0-9]{8,14}$' or (v_tel ~ '^\+42[01]' and length(v_tel) <> 13)
     or not exists (select 1 from unnest(public.sms_predvolby(p_service_id)) p where starts_with(v_tel, p)) then
    raise exception 'Zadejte platné číslo svého mobilu.' using errcode = '22023';
  end if;
  if exists (select 1 from public.sms_cisla where twilio_number = v_tel) then
    raise exception 'Zadejte jiný telefon než ten, ze kterého se SMS posílají.' using errcode = '22023';
  end if;

  -- Stejný zámek jako sms_rezervuj: dvě souběžná kliknutí strop nepřelezou.
  perform pg_advisory_xact_lock(hashtext('sms_kvota:' || p_service_id::text));
  if (select count(*) from public.sms_rezervace
       where service_id = p_service_id and starts_with(klic, 'zkouska:') and klic <> v_klic
         and stav <> 'uvolneno' and created_at > now() - interval '24 hours') >= 5 then
    raise exception 'Za posledních 24 hodin už odešlo 5 zkušebních SMS. Zkuste to zítra.' using errcode = '22023';
  end if;

  v_smi := public.sms_smi_poslat(p_service_id, v_tel, 'servisni', false);
  if (v_smi ->> 'smi')::boolean is not true then
    if v_smi ->> 'duvod' is distinct from 'bez_souhlasu' then
      raise exception 'Na tohle číslo jsou SMS odhlášené (STOP nebo odvolaný souhlas). Zadejte jiný svůj mobil.' using errcode = '22023';
    end if;
    if p_souhlas is not true then
      raise exception 'Potvrďte, že je to váš mobil a souhlasíte se zasláním SMS.' using errcode = '22023';
    end if;
    -- Souhlas se eviduje stejně jako z karty zákazníka, včetně toho, kdo ho potvrdil.
    perform public.sms_souhlas_zapis(p_service_id, v_tel, 'servisni', true, 'karta_zakaznika',
      'Je to můj mobil a souhlasím, aby na něj servis posílal SMS.',
      jsonb_build_object('poznamka', 'Zkušební SMS při zapojení iPhonu, potvrdil správce servisu'));
  end if;

  select left(btrim(regexp_replace(coalesce(nullif(btrim(n.config -> 'companyData' ->> 'name'), ''), s.name), '\s+', ' ', 'g')), 60) into v_nazev
    from public.services s left join public.service_settings n on n.service_id = s.id where s.id = p_service_id;
  v_text := 'Zkušební zpráva z jobi: telefon pro SMS posílá. Odpovězte prosím ANO, ať ověříme i příjem.'
    || E'\n- ' || v_nazev || E'\nPro odhlášení odpovězte STOP.';

  v_rez := public.sms_rezervuj(p_service_id, ceil(length(v_text) / 67.0)::integer, v_klic, 0, 'chat', true);
  if v_rez ->> 'vysledek' = 'uz_odeslano' then
    return jsonb_build_object('vysledek', 'ok');
  elsif v_rez ->> 'vysledek' = 'pojistka' then
    -- Bez výjimky, ať zůstane záznam o zastavení v pojistky_udalosti.
    return jsonb_build_object('vysledek', 'pojistka', 'duvod', v_rez ->> 'duvod');
  elsif v_rez ->> 'vysledek' <> 'rezervovano' then
    raise exception 'Zkušební SMS teď nejde poslat. Zkuste to za chvíli.' using errcode = '22023';
  end if;

  v_vazba := public.sms_vazba_pro_odeslani(p_service_id, b.cislo, v_tel);
  if v_vazba ->> 'stav' = 'odhlaseno' then
    raise exception 'Na tohle číslo jsou SMS odhlášené (STOP nebo odvolaný souhlas). Zadejte jiný svůj mobil.' using errcode = '22023';
  elsif v_vazba ->> 'stav' is distinct from 'ok' then
    raise exception 'Na tohle číslo zkušební SMS poslat nejde. Zadejte jiný svůj mobil.' using errcode = '22023';
  end if;

  insert into public.sms_conversations (service_id, customer_phone) values (p_service_id, v_tel)
  on conflict (service_id, customer_phone) do nothing;
  select id into v_konv from public.sms_conversations where service_id = p_service_id and customer_phone = v_tel;

  v_fronta := public.sms_brana_zarad(p_service_id, b.cislo, v_tel, v_text, (v_rez ->> 'id')::uuid);
  if v_fronta ->> 'stav' is distinct from 'ok' then
    raise exception 'Telefon pro SMS není spárovaný.' using errcode = '22023';
  end if;
  perform public.sms_rezervace_dokonci((v_rez ->> 'id')::uuid, 'odeslano', v_fronta ->> 'sid');
  insert into public.sms_messages (conversation_id, direction, body, twilio_sid, status, sms_rezervace_id)
  values (v_konv, 'outbound', v_text, v_fronta ->> 'sid', 'accepted', (v_rez ->> 'id')::uuid);
  update public.sms_brany set zkouska_id = (v_rez ->> 'id')::uuid where id = b.id;
  return jsonb_build_object('vysledek', 'ok');
end $$;

revoke all on function public.sms_brana_zkouska_stav(uuid, uuid), public.sms_brana_zkouska(uuid, text, boolean, text, uuid) from public, anon;
grant execute on function public.sms_brana_zkouska_stav(uuid, uuid), public.sms_brana_zkouska(uuid, text, boolean, text, uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
