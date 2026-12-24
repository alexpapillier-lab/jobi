-- Sloučení zákazníků nezahodí „Souhrnná faktura za měsíc“ a „B2B“.
-- Obě volby přibyly až po funkci a ta je z mizející karty nepřevzala.
-- Jinak je tělo beze změny proti 20270112100000. Práva funkce zůstávají.
create or replace function public.zakaznik_sloucit(p_service uuid, p_cil uuid, p_zdroj uuid, p_pole jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_pole jsonb := coalesce(p_pole, '{}'::jsonb);
  c public.customers;
  z public.customers;
  v_vysledek public.customers;
  v_presun jsonb;
  v_klic text;
  v_volba text;
  v_ponechany text;
  v_druhy text;
  v_druh text;
  v_posl_druhy boolean;
  v_posl_ponechany boolean;
  v_souhlasy_prevzate text[] := '{}';
  v_poznamka text;
  v_info text;
begin
  perform public._zakaznik_slouceni_kontrola(p_service, p_cil, p_zdroj, true);

  for v_klic, v_volba in select key, value #>> '{}' from jsonb_each(v_pole) loop
    if v_klic not in ('name', 'phone', 'email', 'company', 'ico', 'dic', 'adresa', 'note', 'info') then
      raise exception 'Neznámé pole %', v_klic using errcode = '22023';
    end if;
    if v_volba is null or v_volba not in ('cil', 'zdroj', 'oba') or (v_volba = 'oba' and v_klic not in ('note', 'info')) then
      raise exception 'Neplatná volba pole %', v_klic using errcode = '22023';
    end if;
  end loop;

  select * into c from public.customers where id = p_cil;
  select * into z from public.customers where id = p_zdroj;
  v_presun := public._zakaznik_vazby(p_service, p_zdroj);

  -- Zakázky přesouvá jen ten, kdo smí zakázky upravovat (stejné pravidlo jako
  -- změna zákazníka v zakázce). Bez toho by trigger zakázky zápis odmítl.
  if (v_presun->>'zakazky')::int > 0
     and not public.has_capability(p_service, v_uid, 'can_manage_tickets_basic') then
    raise exception 'Sloučení přesouvá zakázky – potřebujete i oprávnění upravovat zakázky.' using errcode = '42501';
  end if;

  -- Výsledné hodnoty polí.
  v_vysledek := c;
  if coalesce(v_pole->>'name', case when coalesce(btrim(c.name), '') = '' then 'zdroj' else 'cil' end) = 'zdroj' then
    v_vysledek.name := z.name;
  end if;
  if coalesce(v_pole->>'phone', case when c.phone_norm is null then 'zdroj' else 'cil' end) = 'zdroj' then
    v_vysledek.phone := z.phone; v_vysledek.phone_norm := z.phone_norm;
  end if;
  if coalesce(v_pole->>'email', case when coalesce(btrim(c.email), '') = '' then 'zdroj' else 'cil' end) = 'zdroj' then
    v_vysledek.email := z.email;
  end if;
  if coalesce(v_pole->>'company', case when coalesce(btrim(c.company), '') = '' then 'zdroj' else 'cil' end) = 'zdroj' then
    v_vysledek.company := z.company;
  end if;
  if coalesce(v_pole->>'ico', case when coalesce(btrim(c.ico), '') = '' then 'zdroj' else 'cil' end) = 'zdroj' then
    v_vysledek.ico := z.ico;
  end if;
  if coalesce(v_pole->>'dic', case when coalesce(btrim(c.dic), '') = '' then 'zdroj' else 'cil' end) = 'zdroj' then
    v_vysledek.dic := z.dic;
  end if;
  if coalesce(v_pole->>'adresa', case when coalesce(btrim(c.address_street), '') = '' and coalesce(btrim(c.address_city), '') = ''
                                        then 'zdroj' else 'cil' end) = 'zdroj' then
    v_vysledek.address_street := z.address_street; v_vysledek.address_city := z.address_city;
    v_vysledek.address_zip := z.address_zip; v_vysledek.address_country := z.address_country;
  end if;
  v_poznamka := case coalesce(v_pole->>'note', 'oba')
    when 'cil' then c.note
    when 'zdroj' then z.note
    else nullif(concat_ws(E'\n\n', nullif(btrim(c.note), ''), case when btrim(z.note) is distinct from btrim(c.note) then nullif(btrim(z.note), '') end), '')
  end;
  v_info := case coalesce(v_pole->>'info', 'oba')
    when 'cil' then c.info
    when 'zdroj' then z.info
    else nullif(concat_ws(E'\n\n', nullif(btrim(c.info), ''), case when btrim(z.info) is distinct from btrim(c.info) then nullif(btrim(z.info), '') end), '')
  end;

  -- Druhé telefonní číslo (obě karty měly různá čísla): do poznámky
  -- a převzetí odvolaných souhlasů na ponechané číslo.
  v_ponechany := v_vysledek.phone_norm;
  v_druhy := case when v_ponechany is not distinct from c.phone_norm then z.phone_norm else c.phone_norm end;
  if v_druhy is not null and v_ponechany is not null and v_druhy <> v_ponechany then
    v_poznamka := concat_ws(E'\n\n', nullif(btrim(v_poznamka), ''),
      'Další telefon (sloučená karta): ' || coalesce(nullif(btrim(case when v_druhy = c.phone_norm then c.phone else z.phone end), ''), v_druhy));
    if v_ponechany ~ '^\+[0-9]{8,15}$' and v_druhy ~ '^\+[0-9]{8,15}$' then
      foreach v_druh in array array['servisni', 'recenze', 'marketing'] loop
        select s.udelen into v_posl_druhy from public.sms_souhlasy s
          where s.service_id = p_service and s.customer_phone = v_druhy and s.druh = v_druh
          order by s.poradi desc limit 1;
        select s.udelen into v_posl_ponechany from public.sms_souhlasy s
          where s.service_id = p_service and s.customer_phone = v_ponechany and s.druh = v_druh
          order by s.poradi desc limit 1;
        -- Servisní SMS jsou bez události povolené, recenze a marketing ne.
        if v_posl_druhy is false and coalesce(v_posl_ponechany, v_druh = 'servisni') then
          insert into public.sms_souhlasy (service_id, customer_phone, druh, udelen, zpusob, doklad, created_by)
          values (p_service, v_ponechany, v_druh, false, 'karta_zakaznika',
                  jsonb_build_object('poznamka', 'Sloučení zákazníků – odvolání převzato z čísla ' || v_druhy,
                                     'slouceni_zdroj', p_zdroj),
                  v_uid);
          v_souhlasy_prevzate := v_souhlasy_prevzate || v_druh;
        end if;
        v_posl_druhy := null; v_posl_ponechany := null;
      end loop;
    end if;
  end if;

  -- Přesun všeho, co patří zdrojové kartě.
  update public.tickets set customer_id = p_cil where service_id = p_service and customer_id = p_zdroj;
  update public.invoices set customer_id = p_cil where service_id = p_service and customer_id = p_zdroj;
  update public.warranty_claims set customer_id = p_cil where service_id = p_service and customer_id = p_zdroj;
  update public.zadosti_o_recenzi set customer_id = p_cil where service_id = p_service and customer_id = p_zdroj;
  update public.customer_history set customer_id = p_cil where service_id = p_service and customer_id = p_zdroj;
  insert into public.customer_tag_links (customer_id, tag_id, service_id, created_by)
    select p_cil, l.tag_id, p_service, v_uid from public.customer_tag_links l
     where l.service_id = p_service and l.customer_id = p_zdroj
    on conflict (customer_id, tag_id) do nothing;

  -- Zdroj pryč dřív, než cíl převezme jeho telefon (unikátní číslo v servisu).
  delete from public.customers where id = p_zdroj and service_id = p_service;

  update public.customers set
    name = v_vysledek.name,
    phone = v_vysledek.phone,
    phone_norm = v_vysledek.phone_norm,
    email = v_vysledek.email,
    company = v_vysledek.company,
    ico = v_vysledek.ico,
    dic = v_vysledek.dic,
    address_street = v_vysledek.address_street,
    address_city = v_vysledek.address_city,
    address_zip = v_vysledek.address_zip,
    address_country = v_vysledek.address_country,
    note = v_poznamka,
    info = v_info,
    -- Kdo odmítl žádosti o recenzi na kterékoli kartě, odmítá je dál.
    neposilat_zadost_o_recenzi = (coalesce(c.neposilat_zadost_o_recenzi, false) or coalesce(z.neposilat_zadost_o_recenzi, false)),
    -- Souhrnná faktura a B2B platí, když je měla kterákoli karta. Jinak by
    -- zakázky odložené na měsíční fakturu zůstaly nevyfakturované.
    souhrnna_faktura_mesicne = (coalesce(c.souhrnna_faktura_mesicne, false) or coalesce(z.souhrnna_faktura_mesicne, false)),
    b2b = (coalesce(c.b2b, false) or coalesce(z.b2b, false))
  where id = p_cil and service_id = p_service;

  insert into public.customer_history (customer_id, service_id, changed_by, change_type, diff)
  values (p_cil, p_service, v_uid, 'merge', jsonb_build_object(
    'slouceno_z', jsonb_build_object('id', z.id, 'name', z.name, 'phone', z.phone, 'email', z.email, 'created_at', z.created_at),
    'pole', v_pole,
    'presunuto', v_presun,
    'souhlasy_prevzate', to_jsonb(v_souhlasy_prevzate)
  ));

  return jsonb_build_object('cil', p_cil, 'presunuto', v_presun, 'souhlasy_prevzate', to_jsonb(v_souhlasy_prevzate));
end;
$$;
