-- Anonymizace zákazníků: doplnění tabulek, které vznikly až po ní.
--
-- Nápověda slibuje, že zákazník přijde o jméno, kontakty, adresu, fotky a SMS.
-- Objednávky z webu, připomínky servisu, žádosti o recenzi a přijímací fotky
-- reklamací ale anonymizace neznala, takže v nich údaje zůstaly.
--
-- Mění se jen tělo anonymizace_provest (jinak beze změny proti
-- 20260927120000). Migrace sama žádná data nemění. Práva zůstávají –
-- create or replace je zachovává, pro jistotu se opakují.

create or replace function public.anonymizace_provest(p_service_id uuid, p_zdroj text, p_spustil uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, storage
as $$
declare
  v_let integer;
  v_hranice timestamptz;
  v_zakaznici uuid[];
  v_bez_karty uuid[];
  v_zakazky uuid[];
  v_reklamace uuid[];
  v_telefony text[];
  v_soubory text[];
  v_sms integer := 0;
  v_log uuid;
  -- Klíče historie zakázky s osobními údaji (nebo odkazy na smazané soubory).
  c_klice constant text[] := array[
    'customer_name', 'customer_phone', 'customer_email',
    'customer_address_street', 'customer_address_city', 'customer_address_zip', 'customer_address_country',
    'customer_info', 'device_passcode', 'intake_signature_url',
    'diagnostic_photos', 'diagnostic_photos_before',
    'quote_decision_meta', 'portal_token', 'portal_token_expires_at'
  ];
begin
  if p_zdroj not in ('rucne', 'cron') then
    raise exception 'Neznámý zdroj spuštění.' using errcode = '22023';
  end if;
  v_let := public.anonymizace_po_letech(p_service_id);
  if v_let is null then
    raise exception 'Pravidlo anonymizace je vypnuté – nejdřív ho zapněte a uložte počet let.' using errcode = '22023';
  end if;
  if p_zdroj = 'cron' and not exists (
    select 1 from public.gdpr_anonymizace_log l
    where l.service_id = p_service_id and l.zdroj = 'rucne' and l.po_letech <= v_let
  ) then
    raise exception 'První anonymizaci musí ručně potvrdit správce servisu (i po zpřísnění počtu let).' using errcode = '42501';
  end if;

  -- Dva běhy téhož servisu naráz (ruční + cron) by si šlapaly po frontě souborů.
  perform pg_advisory_xact_lock(hashtextextended('gdpr_anonymizace:' || p_service_id::text, 0));

  v_hranice := now() - make_interval(years => v_let);

  select coalesce(array_agg(k.id) filter (where k.druh = 'zakaznik'), '{}'),
         coalesce(array_agg(k.id) filter (where k.druh = 'zakazka'), '{}')
    into v_zakaznici, v_bez_karty
  from public.anonymizace_kandidati(p_service_id, v_hranice) k;

  -- Denní úloha bez práce nic nezapisuje – protokol by zaplavily prázdné řádky.
  if p_zdroj = 'cron' and cardinality(v_zakaznici) = 0 and cardinality(v_bez_karty) = 0 then
    return jsonb_build_object('logId', null, 'pocetZakazniku', 0, 'pocetZakazekBezKarty', 0, 'pocetZakazek', 0, 'soubory', '[]'::jsonb);
  end if;

  select coalesce(array_agg(t.id), '{}') into v_zakazky
  from public.tickets t
  where t.service_id = p_service_id and (t.customer_id = any(v_zakaznici) or t.id = any(v_bez_karty));

  select coalesce(array_agg(w.id), '{}') into v_reklamace
  from public.warranty_claims w
  where w.service_id = p_service_id
    and (w.customer_id = any(v_zakaznici) or (w.customer_id is null and w.source_ticket_id = any(v_zakazky)));

  -- Telefony pro SMS konverzace: jen ty, které nepatří i jinému (neanonymizovanému) zákazníkovi.
  select coalesce(array_agg(distinct c.phone_norm), '{}') into v_telefony
  from public.customers c
  where c.service_id = p_service_id and c.id = any(v_zakaznici) and c.phone_norm is not null
    and not exists (
      select 1 from public.customers c2
      where c2.service_id = p_service_id and c2.phone_norm = c.phone_norm and not (c2.id = any(v_zakaznici))
    );

  -- Soubory ještě podle odkazů, které se za chvíli vymažou.
  v_soubory := public.anonymizace_soubory(p_service_id, v_zakazky);
  -- Přijímací fotky reklamace, které nepoužívá žádná jiná (ponechaná) reklamace.
  -- Jen složka tohoto servisu – cizí odkaz v datech nesmí smazat cizí soubor.
  select array(
    select distinct x.cesta from (
      select unnest(v_soubory) as cesta
      union all
      select public.anonymizace_cesta(e #>> '{}')
      from public.warranty_claims w
      cross join lateral jsonb_array_elements(case when jsonb_typeof(w.intake_photos) = 'array' then w.intake_photos else '[]'::jsonb end) e
      where w.service_id = p_service_id and w.id = any(v_reklamace) and jsonb_typeof(e) = 'string'
        and public.anonymizace_cesta(e #>> '{}') like p_service_id::text || '/%'
        and not exists (
          select 1 from public.warranty_claims w2
          cross join lateral jsonb_array_elements(case when jsonb_typeof(w2.intake_photos) = 'array' then w2.intake_photos else '[]'::jsonb end) e2
          where w2.service_id = p_service_id and not (w2.id = any(v_reklamace)) and jsonb_typeof(e2) = 'string'
            and public.anonymizace_cesta(e2 #>> '{}') = public.anonymizace_cesta(e #>> '{}')
        )
        and not exists (
          select 1 from public.tickets t2
          cross join lateral public.anonymizace_odkazy_zakazky(t2.diagnostic_photos, t2.diagnostic_photos_before, t2.intake_signature_url) u
          where t2.service_id = p_service_id and not (t2.id = any(v_zakazky))
            and public.anonymizace_cesta(u) = public.anonymizace_cesta(e #>> '{}')
        )
    ) x where x.cesta is not null order by x.cesta
  ) into v_soubory;

  -- Zakázky: osobní údaje pryč, zakázka jako záznam zůstává. IČO a firma zůstávají.
  update public.tickets t set
    customer_name = public.anonymizace_jmeno(case when t.customer_id = any(v_zakaznici) then t.customer_id end),
    customer_phone = null,
    customer_email = null,
    customer_address_street = null,
    customer_address_city = null,
    customer_address_zip = null,
    customer_address_country = null,
    customer_info = null,
    device_passcode = null,
    intake_signature_url = null,
    diagnostic_photos = '[]'::jsonb,
    diagnostic_photos_before = '[]'::jsonb,
    portal_token = null,
    portal_token_expires_at = null,
    quote_decision_meta = null
  where t.service_id = p_service_id and t.id = any(v_zakazky);

  -- Historie zakázky: trigger právě zapsal staré hodnoty (jméno, telefon…) –
  -- z historie se osobní klíče odstraní, a to i ze starších záznamů.
  update public.ticket_history h set details =
    case when jsonb_typeof(h.details -> 'changes') = 'object'
      then jsonb_set(h.details - c_klice, '{changes}', (h.details -> 'changes') - c_klice)
      else h.details - c_klice
    end
  where h.service_id = p_service_id and h.ticket_id = any(v_zakazky)
    and (h.details ?| c_klice or (jsonb_typeof(h.details -> 'changes') = 'object' and (h.details -> 'changes') ?| c_klice));
  -- Záznamy „upraveno“, ve kterých po vyčištění nic nezbylo (i ten dnešní), pryč.
  delete from public.ticket_history h
  where h.service_id = p_service_id and h.ticket_id = any(v_zakazky)
    and h.action = 'updated' and h.details -> 'changes' = '{}'::jsonb;

  -- Reklamace zákazníka: stejné sloupce jako zakázka.
  update public.warranty_claims w set
    customer_name = public.anonymizace_jmeno(case when w.customer_id = any(v_zakaznici) then w.customer_id end),
    customer_phone = null,
    customer_email = null,
    customer_address_street = null,
    customer_address_city = null,
    customer_address_zip = null,
    customer_address_country = null,
    customer_info = null,
    device_passcode = null,
    intake_photos = '[]'::jsonb
  where w.service_id = p_service_id and w.id = any(v_reklamace);
  -- Trigger historie reklamace zapsal prázdné „updated“ – nic neříká, pryč.
  delete from public.warranty_claim_history h
  where h.service_id = p_service_id and h.warranty_claim_id = any(v_reklamace)
    and h.action = 'updated' and h.details = '{}'::jsonb and h.created_at = now();

  -- Karta zákazníka.
  update public.customers c set
    name = public.anonymizace_jmeno(c.id),
    phone = null,
    phone_norm = null,
    email = null,
    address_street = null,
    address_city = null,
    address_zip = null,
    address_country = null,
    info = null,
    note = null,
    anonymized_at = now()
  where c.service_id = p_service_id and c.id = any(v_zakaznici);
  -- Historie karty = staré kontakty a adresy. Celá pryč.
  delete from public.customer_history h
  where h.service_id = p_service_id and h.customer_id = any(v_zakaznici);

  -- SMS: konverzace k dotčeným zakázkám nebo na telefon zákazníka, ve kterých
  -- se od hranice nic nedělo. Zprávy se smažou kaskádou. Živá konverzace
  -- (psal nedávno) zůstane – s tím číslem se zjevně pořád komunikuje.
  with smazane as (
    delete from public.sms_conversations k
    where k.service_id = p_service_id
      and k.updated_at < v_hranice
      and (k.ticket_id = any(v_zakazky)
        or (k.customer_phone = any(v_telefony) and (k.ticket_id is null or k.ticket_id = any(v_zakazky))))
    returning 1
  )
  select count(*) into v_sms from smazane;

  -- Portál: otisk (IP, prohlížeč, poznámka zákazníka) pryč, událost zůstává.
  update public.ticket_portal_events e set meta = null
  where e.service_id = p_service_id and e.ticket_id = any(v_zakazky) and e.meta is not null;

  -- Log automatizací: detail nese telefon nebo e-mail („SMS na +420…“).
  -- Předpona event:<id> slouží k odfiltrování zpracovaných událostí, zůstává.
  update public.automation_runs r set detail = substring(r.detail from '^event:[0-9a-fA-F-]{36}')
  where r.service_id = p_service_id and r.ticket_id = any(v_zakazky) and r.detail is not null;

  -- Online rezervace, ze kterých zakázka vznikla.
  update public.bookings b set
    customer_name = public.anonymizace_jmeno(null),
    customer_phone = '',
    customer_email = null,
    note = null
  where b.service_id = p_service_id and b.ticket_id = any(v_zakazky);

  -- Objednávky z webu: kontakt, adresy, heslo zařízení i volný text zákazníka.
  -- Firma, IČO a DIČ zůstávají jako u zakázky.
  update public.web_objednavky o set
    zakaznik_jmeno = public.anonymizace_jmeno(null),
    zakaznik_telefon = null,
    zakaznik_email = null,
    zakaznik_ulice = null,
    zakaznik_mesto = null,
    zakaznik_psc = null,
    heslo_zarizeni = null,
    vydejni_misto = null,
    adresa_zpet = null,
    poznamka = null
  where o.service_id = p_service_id
    and (o.ticket_id = any(v_zakazky) or o.claim_id = any(v_reklamace));

  -- Připomínky servisu a žádosti o recenzi: kam se poslaly a co v nich stálo.
  update public.pripominky_servisu p set text = 'Anonymizováno', odeslano_na = null, detail = null
  where p.service_id = p_service_id and p.ticket_id = any(v_zakazky);
  update public.zadosti_o_recenzi z set telefon = null, email = null
  where z.service_id = p_service_id and (z.ticket_id = any(v_zakazky) or z.customer_id = any(v_zakaznici));

  insert into public.gdpr_anonymizace_log (
    service_id, zdroj, spustil, po_letech, hranice,
    pocet_zakazniku, pocet_zakazek_bez_karty, pocet_zakazek, pocet_reklamaci, pocet_sms_konverzaci, pocet_souboru,
    zakaznici, zakazky, soubory_cekaji, soubory_smazano_at
  ) values (
    p_service_id, p_zdroj, p_spustil, v_let, v_hranice,
    cardinality(v_zakaznici), cardinality(v_bez_karty), cardinality(v_zakazky), cardinality(v_reklamace), v_sms, cardinality(v_soubory),
    v_zakaznici, v_zakazky, v_soubory, case when cardinality(v_soubory) = 0 then now() end
  ) returning id into v_log;

  return jsonb_build_object(
    'logId', v_log,
    'poLetech', v_let,
    'pocetZakazniku', cardinality(v_zakaznici),
    'pocetZakazekBezKarty', cardinality(v_bez_karty),
    'pocetZakazek', cardinality(v_zakazky),
    'pocetReklamaci', cardinality(v_reklamace),
    'pocetSmsKonverzaci', v_sms,
    'soubory', to_jsonb(v_soubory)
  );
end;
$$;

revoke all on function public.anonymizace_provest(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.anonymizace_provest(uuid, text, uuid) to service_role;
