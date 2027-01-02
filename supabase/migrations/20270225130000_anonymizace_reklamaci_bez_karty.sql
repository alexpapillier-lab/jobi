-- Anonymizace starých reklamací bez zakázky i karty zákazníka – VYPNUTÁ.
--
-- PROČ: anonymizace_kandidati vybírá jen karty zákazníků a zakázky; reklamace
-- se berou až přes ně. Reklamace bez karty (customer_id) i bez zdrojové
-- zakázky (source_ticket_id) se proto neanonymizovala nikdy.
--
-- Migrace sama NIC neanonymizuje a po nasazení se chování nemění: anonymizace
-- je nevratná a tyhle reklamace čekají na výslovné povolení majitele aplikace
-- (app_nastaveni, klíč anonymizace_reklamaci_bez_karty). Klient ho změnit
-- nemůže – na tabulku nemá žádná práva.
--
-- ZAPNUTÍ a vypnutí, počty předem: docs/GDPR_ANONYMIZACE.md, oddíl 7.
--
-- Po zapnutí platí stejná pravidla jako u zakázek: počet let podle servisu
-- (vypnuté pravidlo = nic), první běh ručně potvrzený správcem, nikdy
-- otevřená reklamace, stejný zámek, protokol a fronta souborů.

-- ---------------------------------------------------------------------------
-- 1) Vypínač
-- ---------------------------------------------------------------------------
insert into public.app_nastaveni (klic, hodnota, poznamka)
values (
  'anonymizace_reklamaci_bez_karty',
  'vypnuto',
  'GDPR: smí anonymizace zasáhnout i reklamace bez zakázky a karty? Jen přesně „zapnuto“ = ano. Nevratné; zapíná se po výslovném schválení majitele.'
)
on conflict (klic) do nothing;

create or replace function public.anonymizace_reklamaci_povolena()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.app_nastaveni n
    where n.klic = 'anonymizace_reklamaci_bez_karty' and n.hodnota = 'zapnuto'
  );
$$;
revoke all on function public.anonymizace_reklamaci_povolena() from public, anon, authenticated;
grant execute on function public.anonymizace_reklamaci_povolena() to service_role;

-- ---------------------------------------------------------------------------
-- 2) Protokol
-- ---------------------------------------------------------------------------
alter table public.gdpr_anonymizace_log
  add column if not exists pocet_reklamaci_bez_karty integer not null default 0,
  add column if not exists reklamace_bez_karty uuid[] not null default '{}';
comment on column public.gdpr_anonymizace_log.pocet_reklamaci_bez_karty is
  'Reklamace bez zakázky i karty zákazníka (jsou i v pocet_reklamaci).';

-- ---------------------------------------------------------------------------
-- 3) Kdo je kandidát (stejné pravidlo jako vyberKandidaty v src/lib/anonymizace.ts)
-- ---------------------------------------------------------------------------
-- Na vypínač se neptá – ptá se volající, tady je jen pravidlo.
create or replace function public.anonymizace_kandidati_reklamace(p_service_id uuid, p_hranice timestamptz)
returns table (id uuid, jmeno text, kod text, posledni timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select w.id, w.customer_name, w.code, a.posledni
  from public.warranty_claims w
  cross join lateral (
    select greatest(w.created_at, w.received_at, w.released_at, w.completed_at, w.converted_at) as posledni
  ) a
  where w.service_id = p_service_id
    and w.customer_id is null
    and w.source_ticket_id is null
    and a.posledni < p_hranice
    and case
      -- Převedená na zakázku: řídí se jí. Údaje přijdou pryč, až když je
      -- anonymizovaná ona (kvůli otevřené zakázce nebo nezaplacené faktuře).
      when w.converted_ticket_id is not null then exists (
        select 1 from public.tickets t
        where t.id = w.converted_ticket_id and t.service_id = p_service_id
          and t.customer_name like 'Anonymizovaný zákazník%'
      )
      -- Zakázka z převodu už neexistuje; reklamace zůstala uzavřená.
      when w.converted_at is not null then true
      -- Jinak jen koncový stav. Neznámý stav je otevřená (opatrně).
      else coalesce(nullif(w.status, ''), 'received') in (
        select st.key from public.service_statuses st
        where st.service_id = p_service_id and st.is_final
      )
    end
    -- Je na ní ještě co anonymizovat?
    and (
      (nullif(btrim(w.customer_name), '') is not null and w.customer_name not like 'Anonymizovaný zákazník%')
      or nullif(btrim(w.customer_phone), '') is not null or nullif(btrim(w.customer_email), '') is not null
      or nullif(btrim(w.customer_address_street), '') is not null or nullif(btrim(w.customer_address_city), '') is not null
      or nullif(btrim(w.customer_address_zip), '') is not null or nullif(btrim(w.customer_info), '') is not null
      or nullif(btrim(w.device_passcode), '') is not null
      or (w.intake_photos is not null and w.intake_photos not in ('[]'::jsonb, 'null'::jsonb))
      or (jsonb_typeof(w.intake_consent) = 'object' and w.intake_consent ?| array['signer_name', 'ip', 'user_agent', 'signature_url'])
    );
$$;
revoke all on function public.anonymizace_kandidati_reklamace(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.anonymizace_kandidati_reklamace(uuid, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- 4) Soubory reklamací bez karty
-- ---------------------------------------------------------------------------
-- Přijímací fotky, obrázek podpisu souhlasu z webu a co leží ve složce
-- reklamace. Jen složka tohoto servisu a jen soubor, na který se neodkazuje
-- žádná ponechaná reklamace, zakázka ani objednávka.
--   p_bez = reklamace bez karty, p_reklamace a p_zakazky = vše, co se teď anonymizuje.
create or replace function public.anonymizace_soubory_reklamaci(p_service_id uuid, p_bez uuid[], p_reklamace uuid[], p_zakazky uuid[])
returns text[]
language sql
stable
security definer
set search_path = public, storage
as $$
  with odkazy_reklamaci as (
    select w.id, public.anonymizace_cesta(u.odkaz) as cesta
    from public.warranty_claims w
    cross join lateral (
      select public.anonymizace_odkazy_zakazky(w.intake_photos, null, w.intake_consent ->> 'signature_url') as odkaz
    ) u
    where w.service_id = p_service_id and cardinality(p_bez) > 0
  ),
  odkazy_objednavek as (
    select o.claim_id, o.ticket_id, public.anonymizace_cesta(o.souhlas ->> 'signature_url') as cesta
    from public.web_objednavky o
    where o.service_id = p_service_id and cardinality(p_bez) > 0 and o.souhlas ->> 'signature_url' is not null
  ),
  kandidati as (
    select r.cesta from odkazy_reklamaci r where r.id = any(p_bez)
    union
    select o.cesta from odkazy_objednavek o where o.claim_id = any(p_bez)
    union
    select s.name from storage.objects s
    where cardinality(p_bez) > 0 and s.bucket_id = 'diagnostic-photos'
      and s.name like p_service_id::text || '/%'
      and split_part(s.name, '/', 2) = any(p_bez::text[])
  ),
  zustava as (
    select r.cesta from odkazy_reklamaci r where not (r.id = any(p_reklamace))
    union all
    select o.cesta from odkazy_objednavek o where not coalesce(o.claim_id = any(p_reklamace), false)
    union all
    select public.anonymizace_cesta(u.odkaz)
    from public.tickets t
    cross join lateral (
      select public.anonymizace_odkazy_zakazky(t.diagnostic_photos, t.diagnostic_photos_before, t.intake_signature_url) as odkaz
      union all
      select t.intake_consent ->> 'signature_url'
    ) u
    where t.service_id = p_service_id and cardinality(p_bez) > 0 and not (t.id = any(p_zakazky))
  )
  select coalesce(array_agg(k.cesta order by k.cesta), '{}')
  from kandidati k
  where k.cesta like p_service_id::text || '/%'
    and not exists (select 1 from zustava z where z.cesta = k.cesta);
$$;
revoke all on function public.anonymizace_soubory_reklamaci(uuid, uuid[], uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.anonymizace_soubory_reklamaci(uuid, uuid[], uuid[], uuid[]) to service_role;

-- ---------------------------------------------------------------------------
-- 5) Provedení
-- ---------------------------------------------------------------------------
-- Beze změny proti 20270218090000 kromě větví s v_rekl_bez.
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
  -- Reklamace bez zakázky i karty; dokud nejsou povolené, zůstává prázdné.
  v_rekl_bez uuid[] := '{}';
  v_id uuid;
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
  -- Osobní klíče elektronického souhlasu (Souhlas v _shared/objednavky.ts).
  c_souhlas constant text[] := array['signer_name', 'ip', 'user_agent', 'signature_url'];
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

  if public.anonymizace_reklamaci_povolena() then
    select coalesce(array_agg(k.id), '{}') into v_rekl_bez
    from public.anonymizace_kandidati_reklamace(p_service_id, v_hranice) k;
  end if;

  -- Denní úloha bez práce nic nezapisuje – protokol by zaplavily prázdné řádky.
  if p_zdroj = 'cron' and cardinality(v_zakaznici) = 0 and cardinality(v_bez_karty) = 0 and cardinality(v_rekl_bez) = 0 then
    return jsonb_build_object('logId', null, 'pocetZakazniku', 0, 'pocetZakazekBezKarty', 0, 'pocetReklamaciBezKarty', 0, 'pocetZakazek', 0, 'soubory', '[]'::jsonb);
  end if;

  select coalesce(array_agg(t.id), '{}') into v_zakazky
  from public.tickets t
  where t.service_id = p_service_id and (t.customer_id = any(v_zakaznici) or t.id = any(v_bez_karty));

  select coalesce(array_agg(w.id), '{}') into v_reklamace
  from public.warranty_claims w
  where w.service_id = p_service_id
    and (w.customer_id = any(v_zakaznici) or (w.customer_id is null and w.source_ticket_id = any(v_zakazky))
      or w.id = any(v_rekl_bez));

  -- Telefony pro SMS konverzace: jen ty, které nepatří i jinému (neanonymizovanému) zákazníkovi.
  select coalesce(array_agg(distinct c.phone_norm), '{}') into v_telefony
  from public.customers c
  where c.service_id = p_service_id and c.id = any(v_zakaznici) and c.phone_norm is not null
    and not exists (
      select 1 from public.customers c2
      where c2.service_id = p_service_id and c2.phone_norm = c.phone_norm and not (c2.id = any(v_zakaznici))
    );

  -- Telefon reklamace bez karty: SMS konverzace na ni nemá odkaz, pozná se jen
  -- podle čísla. Nesmí patřit nikomu, kdo zůstává (karta, zakázka, reklamace).
  if cardinality(v_rekl_bez) > 0 then
    with tel as (
      select distinct public.telefon_pro_pravidla(w.customer_phone) as t
      from public.warranty_claims w
      where w.service_id = p_service_id and w.id = any(v_rekl_bez)
    ),
    zustava as (
      select c.phone_norm as t from public.customers c
      where c.service_id = p_service_id and not (c.id = any(v_zakaznici))
      union all
      select public.telefon_pro_pravidla(z.customer_phone) from public.tickets z
      where z.service_id = p_service_id and not (z.id = any(v_zakazky)) and z.customer_phone is not null
      union all
      select public.telefon_pro_pravidla(w.customer_phone) from public.warranty_claims w
      where w.service_id = p_service_id and not (w.id = any(v_reklamace)) and w.customer_phone is not null
    )
    select v_telefony || coalesce(array_agg(tel.t), '{}') into v_telefony
    from tel
    where tel.t is not null and not exists (select 1 from zustava z where z.t = tel.t);
  end if;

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

  if cardinality(v_rekl_bez) > 0 then
    v_soubory := array(
      select distinct c from (
        select unnest(v_soubory) as c
        union all
        select unnest(public.anonymizace_soubory_reklamaci(p_service_id, v_rekl_bez, v_reklamace, v_zakazky))
      ) x order by c
    );
  end if;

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
  -- Elektronický souhlas z webu: kdy a jak zůstává, kdo a odkud ne.
  if cardinality(v_rekl_bez) > 0 then
    -- Po jedné: trigger warranty_claims_intake_consent_ochrana pustí přihlášeného
    -- správce (přímé RPC) jen k reklamaci uvedené v app.souhlas_reklamace.
    for v_id in
      select w.id from public.warranty_claims w
      where w.service_id = p_service_id and w.id = any(v_rekl_bez)
        and jsonb_typeof(w.intake_consent) = 'object' and w.intake_consent ?| c_souhlas
    loop
      perform set_config('app.souhlas_reklamace', v_id::text, true);
      update public.warranty_claims w set intake_consent = w.intake_consent - c_souhlas where w.id = v_id;
    end loop;
    perform set_config('app.souhlas_reklamace', '', true);
    update public.web_objednavky o set souhlas = o.souhlas - c_souhlas
    where o.service_id = p_service_id and o.claim_id = any(v_rekl_bez)
      and jsonb_typeof(o.souhlas) = 'object' and o.souhlas ?| c_souhlas;
  end if;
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
    zakaznici, zakazky, soubory_cekaji, soubory_smazano_at,
    pocet_reklamaci_bez_karty, reklamace_bez_karty
  ) values (
    p_service_id, p_zdroj, p_spustil, v_let, v_hranice,
    cardinality(v_zakaznici), cardinality(v_bez_karty), cardinality(v_zakazky), cardinality(v_reklamace), v_sms, cardinality(v_soubory),
    v_zakaznici, v_zakazky, v_soubory, case when cardinality(v_soubory) = 0 then now() end,
    cardinality(v_rekl_bez), v_rekl_bez
  ) returning id into v_log;

  return jsonb_build_object(
    'logId', v_log,
    'poLetech', v_let,
    'pocetZakazniku', cardinality(v_zakaznici),
    'pocetZakazekBezKarty', cardinality(v_bez_karty),
    'pocetZakazek', cardinality(v_zakazky),
    'pocetReklamaci', cardinality(v_reklamace),
    'pocetReklamaciBezKarty', cardinality(v_rekl_bez),
    'pocetSmsKonverzaci', v_sms,
    'soubory', to_jsonb(v_soubory)
  );
end;
$$;

revoke all on function public.anonymizace_provest(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.anonymizace_provest(uuid, text, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 6) Náhled a protokol: počet a seznam reklamací bez karty
-- ---------------------------------------------------------------------------
-- Náhled je beze změny proti 20260927120000, protokol proti 20261009160000 (běh
-- majitele aplikace = „Systém“); přibývají jen reklamace bez karty a jejich soubory.
create or replace function public.anonymizace_nahled(p_service_id uuid, p_po_letech integer default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, storage
as $$
declare
  v_nastaveno integer;
  v_let integer;
  v_hranice timestamptz;
  v_vysledek jsonb;
begin
  if auth.role() is distinct from 'service_role'
     and (auth.uid() is null or not public.is_owner_or_admin(p_service_id)) then
    raise exception 'Náhled anonymizace vidí jen majitel nebo správce servisu.' using errcode = '42501';
  end if;
  v_nastaveno := public.anonymizace_po_letech(p_service_id);
  v_let := coalesce(p_po_letech, v_nastaveno, 5);
  if v_let not between 3 and 10 then
    raise exception 'Počet let musí být 3 až 10.' using errcode = '22023';
  end if;
  v_hranice := now() - make_interval(years => v_let);

  -- Jeden dotaz (funkce je stable a PostgREST ji pouští v transakci jen pro čtení).
  with k as materialized (
    select * from public.anonymizace_kandidati(p_service_id, v_hranice)
  ),
  ids as (
    select coalesce(array_agg(k.id) filter (where k.druh = 'zakaznik'), '{}'::uuid[]) as zakaznici,
           coalesce(array_agg(k.id) filter (where k.druh = 'zakazka'), '{}'::uuid[]) as bez_karty
    from k
  ),
  -- Jen když je majitel aplikace povolil; jinak prázdné a náhled je jako dřív.
  rekl as materialized (
    select r.* from public.anonymizace_kandidati_reklamace(p_service_id, v_hranice) r
    where public.anonymizace_reklamaci_povolena()
  ),
  zak as (
    select coalesce(array_agg(t.id), '{}'::uuid[]) as zakazky
    from public.tickets t, ids
    where t.service_id = p_service_id and (t.customer_id = any(ids.zakaznici) or t.id = any(ids.bez_karty))
  )
  select jsonb_build_object(
    'poLetech', v_let,
    'nastaveno', v_nastaveno,
    'hranice', v_hranice,
    'pocetZakazniku', cardinality(ids.zakaznici),
    'pocetZakazekBezKarty', cardinality(ids.bez_karty),
    'pocetZakazek', cardinality(zak.zakazky),
    'pocetReklamaciBezKarty', (select count(*) from rekl),
    'pocetSouboru', cardinality(public.anonymizace_soubory(p_service_id, zak.zakazky))
      + cardinality(public.anonymizace_soubory_reklamaci(p_service_id,
          (select coalesce(array_agg(r.id), '{}') from rekl r), (select coalesce(array_agg(r.id), '{}') from rekl r), zak.zakazky)),
    'idZakazniku', to_jsonb(ids.zakaznici),
    'idZakazek', to_jsonb(ids.bez_karty),
    -- Seznam do dialogu: nejstarší napřed, nejvýš 300 (celkový počet je výše).
    'zakaznici', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'jmeno', x.jmeno, 'posledni', x.posledni, 'zakazek', x.zakazek) order by x.posledni, x.jmeno)
      from (select * from k where k.druh = 'zakaznik' order by k.posledni, k.jmeno limit 300) x
    ), '[]'::jsonb),
    'zakazkyBezKarty', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'jmeno', x.jmeno, 'kod', x.kod, 'posledni', x.posledni) order by x.posledni, x.kod)
      from (select * from k where k.druh = 'zakazka' order by k.posledni, k.kod limit 300) x
    ), '[]'::jsonb),
    'reklamaceBezKarty', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'jmeno', x.jmeno, 'kod', x.kod, 'posledni', x.posledni) order by x.posledni, x.kod)
      from (select * from rekl order by rekl.posledni, rekl.kod limit 300) x
    ), '[]'::jsonb),
    -- Smí denní úloha pokračovat sama? Jen po ručním běhu se stejně nebo přísněji nastaveným počtem let.
    'potvrzenoRucne', exists (
      select 1 from public.gdpr_anonymizace_log l
      where l.service_id = p_service_id and l.zdroj = 'rucne' and l.po_letech <= v_let
    ),
    'automatickyBezi', v_nastaveno is not null and exists (
      select 1 from public.gdpr_anonymizace_log l
      where l.service_id = p_service_id and l.zdroj = 'rucne' and l.po_letech <= v_nastaveno
    )
  )
  into v_vysledek
  from ids, zak;

  return v_vysledek;
end;
$$;
revoke all on function public.anonymizace_nahled(uuid, integer) from public, anon;
grant execute on function public.anonymizace_nahled(uuid, integer) to authenticated, service_role;

create or replace function public.anonymizace_protokol(p_service_id uuid, p_limit integer default 10)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not public.is_owner_or_admin(p_service_id) then
    raise exception 'Protokol anonymizace vidí jen majitel nebo správce servisu.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    -- Nejpřísnější ručně potvrzené pravidlo: denní úloha běží, když je
    -- nastavený počet let stejný nebo mírnější.
    'potvrzenoLet', (
      select min(x.po_letech) from public.gdpr_anonymizace_log x
      where x.service_id = p_service_id and x.zdroj = 'rucne'
    ),
    'behy', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', l.id,
      'spustenoAt', l.spusteno_at,
      'zdroj', l.zdroj,
      -- root: spuštění majitelem aplikace je pro ostatní „Systém“.
      'spustil', case when l.spustil = public.root_owner_skryty_id() then 'Systém'
                      else coalesce(nullif(btrim(p.nickname), ''), case when l.spustil is not null then 'člen týmu' end) end,
      'poLetech', l.po_letech,
      'hranice', l.hranice,
      'pocetZakazniku', l.pocet_zakazniku,
      'pocetZakazekBezKarty', l.pocet_zakazek_bez_karty,
      'pocetReklamaciBezKarty', l.pocet_reklamaci_bez_karty,
      'pocetZakazek', l.pocet_zakazek,
      'pocetSmsKonverzaci', l.pocet_sms_konverzaci,
      'pocetSouboru', l.pocet_souboru,
      'souboruCeka', cardinality(l.soubory_cekaji),
      'souboryHotovo', l.soubory_smazano_at,
      'chybaSouboru', l.chyba_souboru
    ) order by l.spusteno_at desc)
    from (
      select * from public.gdpr_anonymizace_log x
      where x.service_id = p_service_id
      order by x.spusteno_at desc
      limit greatest(1, least(coalesce(p_limit, 10), 50))
    ) l
    left join public.profiles p on p.id = l.spustil
  ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.anonymizace_protokol(uuid, integer) from public, anon;
grant execute on function public.anonymizace_protokol(uuid, integer) to authenticated;
