-- Konflikty souběhu: SQLSTATE PT409 místo 40001.
--
-- 40001 (serialization_failure) PostgREST bere jako konflikt serializace
-- a celou transakci opakuje – u chyby, kterou funkce vyhodí sama, se tak
-- opakuje donekonečna a požadavek z aplikace nikdy nedostane odpověď
-- (okno visí na „Ukládám…“). Vlastní kód PT409 PostgREST vrátí jako
-- HTTP 409 s hláškou a klient konflikt pozná (code === "PT409").
-- Ověřeno s PostgREST v14.3 v PR #199 (EET už PT409 používá).
--
-- Těla funkcí jsou beze změny zkopírovaná z poslední verze, jen errcode
-- '40001' → 'PT409'. Signatury se nemění, oprávnění (grant/revoke) zůstávají.

-- obor_pridat (z 20261216100000_obor_pridat.sql)
create or replace function public.obor_pridat(
  p_service_id uuid,
  p_otisk text,
  p_stavy jsonb,
  p_patch jsonb
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_config jsonb;
  v_klic text;
  v_stav jsonb;
  v_povolene text[] := array['typyZarizeni', 'typyUkonu', 'kontrolniSeznamy', 'deviceOptions', 'obory'];
  v_poradi int;
begin
  if auth.uid() is null then
    raise exception 'Nepřihlášený uživatel.' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.service_memberships m
    where m.service_id = p_service_id and m.user_id = auth.uid() and m.role in ('owner', 'admin')
  ) then
    raise exception 'Obor může přidat jen vlastník nebo správce servisu.' using errcode = '42501';
  end if;
  -- SECURITY DEFINER obchází RLS: pozastavený člen ani vlastník vypnutého
  -- servisu nesmí nastavení číst ani měnit (stejně jako politiky).
  if p_service_id = any ((select public.vypnute_servisy())::uuid[]) then
    raise exception 'Servis je vypnutý nebo je vaše členství pozastavené.' using errcode = '42501';
  end if;

  p_patch := coalesce(p_patch, '{}'::jsonb);
  p_stavy := coalesce(p_stavy, '[]'::jsonb);
  if jsonb_typeof(p_patch) <> 'object' or jsonb_typeof(p_stavy) <> 'array' then
    raise exception 'Neplatná data šablony.' using errcode = '22023';
  end if;
  for v_klic in select jsonb_object_keys(p_patch) loop
    if not v_klic = any(v_povolene) then
      raise exception 'Šablona nesmí měnit „%“.', v_klic using errcode = '22023';
    end if;
  end loop;
  if jsonb_array_length(p_stavy) > 30 or octet_length(p_patch::text) > 200000 then
    raise exception 'Šablona je příliš velká.' using errcode = '22023';
  end if;

  -- Jeden zápis šablony naráz; souběžné uložení configu jinou cestou
  -- odhalí otisk (řádek je zamčený for update).
  perform pg_advisory_xact_lock(hashtext('obor_pridat:' || p_service_id::text));
  select coalesce(ss.config, '{}'::jsonb) into v_config
  from public.service_settings ss where ss.service_id = p_service_id for update;
  v_config := coalesce(v_config, '{}'::jsonb);
  if md5(v_config::text) is distinct from p_otisk then
    raise exception 'Nastavení servisu se mezitím změnilo. Náhled se načte znovu.' using errcode = 'PT409';
  end if;

  select coalesce(max(order_index), -1) + 1 into v_poradi from public.service_statuses where service_id = p_service_id;
  for v_stav in select value from jsonb_array_elements(p_stavy) loop
    if coalesce(v_stav ->> 'key', '') !~ '^[a-z0-9_]{1,40}$' or char_length(coalesce(v_stav ->> 'label', '')) not between 1 and 60 then
      raise exception 'Neplatný stav v šabloně.' using errcode = '22023';
    end if;
    insert into public.service_statuses (service_id, key, label, bg, fg, is_final, order_index)
    values (p_service_id, v_stav ->> 'key', v_stav ->> 'label', nullif(v_stav ->> 'bg', ''), nullif(v_stav ->> 'fg', ''),
            coalesce((v_stav ->> 'isFinal')::boolean, false), v_poradi)
    on conflict (service_id, key) do nothing;
    if found then v_poradi := v_poradi + 1; end if;
  end loop;

  v_config := v_config || p_patch;
  insert into public.service_settings (service_id, config) values (p_service_id, v_config)
  on conflict (service_id) do update set config = excluded.config;
  return md5(v_config::text);
end;
$$;

-- pripominka_ulozit (z 20261217100000_pripominky_servisu.sql)
create or replace function public.pripominka_ulozit(
  p_ticket_id uuid, p_datum date, p_kanal text, p_text text, p_nahradit uuid default null
) returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t public.tickets;
  v_klic text;
  v_id uuid;
  v_zapnuto boolean;
begin
  if auth.uid() is null then
    raise exception 'Nepřihlášený uživatel.' using errcode = '42501';
  end if;
  select * into t from public.tickets where id = p_ticket_id;
  if t.id is null or t.deleted_at is not null then
    raise exception 'Zakázka neexistuje.' using errcode = '22023';
  end if;
  if t.service_id = any (public.vypnute_servisy()::uuid[]) then
    raise exception 'Servis je vypnutý nebo je vaše členství pozastavené.' using errcode = '42501';
  end if;
  if not public.has_capability(t.service_id, auth.uid(), 'can_manage_tickets_basic') then
    raise exception 'Nemáte oprávnění upravovat zakázky.' using errcode = '42501';
  end if;
  -- SECURITY DEFINER obchází RLS zakázek: člen omezený na pobočku smí jen
  -- zakázky, které vidí (stejné pravidlo jako tickets_jen_vlastni_pobocka).
  if not public.zakazka_viditelna_podle_mista(t.service_id, t.branch_id, t.location_branch_id) then
    raise exception 'Zakázka neexistuje.' using errcode = '22023';
  end if;
  if t.ukazka then
    raise exception 'Ukázkové zakázce se servis nepřipomíná.' using errcode = '22023';
  end if;
  select coalesce((ss.config -> 'pripominkyServisu' ->> 'zapnuto')::boolean, false) into v_zapnuto
    from public.service_settings ss where ss.service_id = t.service_id;
  if not coalesce(v_zapnuto, false) then
    raise exception 'Připomínky servisu jsou vypnuté (Nastavení → Zakázky → Připomínky servisu).' using errcode = '22023';
  end if;
  -- Dnešek podle UTC: přesný „zítřek“ v pásmu servisu hlídá aplikace,
  -- databáze jen nepustí minulost a vzdálenou budoucnost.
  if p_datum is null or p_datum < current_date or p_datum > current_date + interval '5 years' then
    raise exception 'Datum příštího servisu musí být v budoucnu (nejvýš za 5 let).' using errcode = '22023';
  end if;
  if p_kanal not in ('sms', 'email') then
    raise exception 'Kanál musí být SMS, nebo e-mail.' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_text, ''))) not between 1 and 640 then
    raise exception 'Text připomínky musí mít 1 až 640 znaků.' using errcode = '22023';
  end if;

  v_klic := public.pripominka_klic(t);
  perform pg_advisory_xact_lock(hashtext('pripominka:' || t.service_id::text || ':' || v_klic));

  if p_nahradit is not null then
    update public.pripominky_servisu
       set stav = 'zruseno', detail = 'Nahrazeno připomínkou zakázky ' || coalesce(t.code, ''),
           updated_by = auth.uid(), updated_at = now()
     where id = p_nahradit and service_id = t.service_id and stav = 'planovano' and klic <> v_klic;
    if not found and not exists (select 1 from public.pripominky_servisu
                                  where id = p_nahradit and service_id = t.service_id and klic = v_klic) then
      raise exception 'Nahrazovanou připomínku už nejde změnit (odesílá se nebo je vyřízená).' using errcode = 'PT409';
    end if;
  end if;

  update public.pripominky_servisu
     set ticket_id = t.id, datum = p_datum, kanal = p_kanal, text = btrim(p_text),
         stav = 'planovano', detail = null, pokusy = 0, claimed_at = null,
         updated_by = auth.uid(), updated_at = now()
   where service_id = t.service_id and klic = v_klic and stav = 'planovano'
  returning id into v_id;
  if v_id is not null then
    return v_id;
  end if;
  -- Právě se odesílá: neměnit pod rukama, nová by vznikla jako duplicita.
  if exists (select 1 from public.pripominky_servisu
              where service_id = t.service_id and klic = v_klic and stav = 'odesila') then
    raise exception 'Připomínka tohoto zařízení se právě odesílá. Zkuste to za chvíli.' using errcode = 'PT409';
  end if;

  insert into public.pripominky_servisu (service_id, ticket_id, klic, datum, kanal, text, created_by, updated_by)
  values (t.service_id, t.id, v_klic, p_datum, p_kanal, btrim(p_text), auth.uid(), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- _crm_zakaznik_zapis (z 20261221110000_owner_crm.sql)
create or replace function public._crm_zakaznik_zapis(p_service_id uuid, p_zmeny jsonb, p_verze integer, p_duvod text, p_klic text, p_vraci_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c_pole constant text[] := array['vztah', 'zdroj', 'zdroj_detail', 'prvni_kontakt', 'zacatek_spoluprace', 'posledni_kontakt', 'dalsi_kontakt', 'stitky', 'podminky', 'duvod_ukonceni'];
  r public.crm_zakaznici;
  v_stare jsonb;
  v_rozdil jsonb;
  v_neznama text;
begin
  if p_zmeny is null or jsonb_typeof(p_zmeny) <> 'object' then raise exception 'Chybí změny.' using errcode = '22023'; end if;
  select k into v_neznama from jsonb_object_keys(p_zmeny) k where k <> all (c_pole) limit 1;
  if v_neznama is not null then raise exception 'Neznámé pole CRM: %', v_neznama using errcode = '22023'; end if;
  if not exists (select 1 from public.services where id = p_service_id) then raise exception 'Servis neexistuje.' using errcode = '22023'; end if;

  insert into public.crm_zakaznici (service_id, updated_by) values (p_service_id, auth.uid()) on conflict (service_id) do nothing;
  select * into r from public.crm_zakaznici where service_id = p_service_id for update;
  if p_verze is not null and p_verze <> r.verze then
    raise exception 'CRM profil mezitím změnil někdo jiný (verze %). Načtěte ho znovu.', r.verze using errcode = 'PT409';
  end if;
  v_stare := to_jsonb(r);
  r := jsonb_populate_record(r, p_zmeny);
  r.zdroj_detail := nullif(btrim(r.zdroj_detail), '');
  r.podminky := nullif(btrim(r.podminky), '');
  r.duvod_ukonceni := nullif(btrim(r.duvod_ukonceni), '');
  r.stitky := array(select distinct btrim(s) from unnest(coalesce(r.stitky, '{}')) s where btrim(s) <> '' order by 1);
  if exists (select 1 from unnest(r.stitky) s where length(s) > 40) then raise exception 'Štítek může mít nejvýš 40 znaků.' using errcode = '22023'; end if;
  v_rozdil := public._crm_rozdil(v_stare, to_jsonb(r), c_pole);
  if v_rozdil -> 'nove' = '{}'::jsonb then
    return jsonb_build_object('ok', true, 'id', p_service_id, 'verze', r.verze, 'bezeZmeny', true);
  end if;
  update public.crm_zakaznici set
    vztah = r.vztah, zdroj = r.zdroj, zdroj_detail = r.zdroj_detail, prvni_kontakt = r.prvni_kontakt,
    zacatek_spoluprace = r.zacatek_spoluprace, posledni_kontakt = r.posledni_kontakt, dalsi_kontakt = r.dalsi_kontakt,
    stitky = r.stitky, podminky = r.podminky, duvod_ukonceni = r.duvod_ukonceni,
    verze = verze + 1, updated_at = now(), updated_by = auth.uid()
  where service_id = p_service_id
  returning * into r;
  perform public.owner_audit_zapis(p_service_id, null, 'crm_zakaznik', p_service_id::text,
    case when p_vraci_id is not null then 'vraceni' when v_rozdil -> 'nove' ? 'vztah' then 'vztah' else 'zmenen' end,
    v_rozdil -> 'puvodni', v_rozdil -> 'nove', p_duvod, p_klic, p_vraci_id is null, p_vraci_id);
  return jsonb_build_object('ok', true, 'id', p_service_id, 'verze', r.verze);
end $$;

-- _crm_zajemce_zapis (z 20261221110000_owner_crm.sql)
create or replace function public._crm_zajemce_zapis(p_id uuid, p_data jsonb, p_verze integer, p_vedome boolean, p_klic text, p_vraci_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c_pole constant text[] := array['nazev', 'ico', 'mesto', 'web', 'faze', 'zdroj', 'poznamka', 'dalsi_krok', 'termin', 'hodnota_mesicne', 'duvod_neuspechu'];
  r public.crm_zajemci;
  v_stare jsonb;
  v_rozdil jsonb;
  v_neznama text;
  v_dup record;
  v_novy boolean := p_id is null;
  v_kontakt jsonb := p_data -> 'kontakt';
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'Chybí data zájemce.' using errcode = '22023'; end if;
  select k into v_neznama from jsonb_object_keys(p_data) k where k <> all (c_pole) and k <> 'kontakt' limit 1;
  if v_neznama is not null then raise exception 'Neznámé pole zájemce: %', v_neznama using errcode = '22023'; end if;
  if not v_novy and v_kontakt is not null then raise exception 'Kontakt existujícího zájemce se upravuje v kontaktech.' using errcode = '22023'; end if;

  if v_novy then
    r := jsonb_populate_record(null::public.crm_zajemci, p_data - 'kontakt');
    r.faze := coalesce(r.faze, 'novy');
    v_stare := '{}'::jsonb;
  else
    select * into r from public.crm_zajemci where id = p_id for update;
    if not found then raise exception 'Zájemce neexistuje.' using errcode = '22023'; end if;
    if r.archivovano_at is not null then raise exception 'Zájemce je archivovaný.' using errcode = '22023'; end if;
    if p_verze is not null and p_verze <> r.verze then
      raise exception 'Zájemce mezitím změnil někdo jiný (verze %). Načtěte ho znovu.', r.verze using errcode = 'PT409';
    end if;
    v_stare := to_jsonb(r);
    r := jsonb_populate_record(r, p_data);
  end if;
  r.nazev := btrim(r.nazev);
  r.ico := nullif(regexp_replace(coalesce(r.ico, ''), '\s', '', 'g'), '');
  r.mesto := nullif(btrim(r.mesto), ''); r.web := nullif(btrim(r.web), ''); r.poznamka := nullif(btrim(r.poznamka), '');
  r.dalsi_krok := nullif(btrim(r.dalsi_krok), ''); r.duvod_neuspechu := nullif(btrim(r.duvod_neuspechu), '');
  if r.faze = 'neuspesna' and (r.duvod_neuspechu is null or btrim(r.duvod_neuspechu) = '') then
    raise exception 'Neúspěšná příležitost potřebuje důvod.' using errcode = '22023';
  end if;

  -- Kontrola duplicit (nové jméno nebo IČO). Stejné IČO hlídá i unikátní index.
  if v_novy or (v_stare ->> 'nazev') is distinct from r.nazev or (v_stare ->> 'ico') is distinct from r.ico then
    select * into v_dup from public.crm_zajemce_duplicity(r.nazev, r.ico, p_id) d where d.shoda in ('ico', 'nazev') order by d.shoda limit 1;
    if found and (v_dup.shoda = 'ico' or not coalesce(p_vedome, false)) then
      raise exception 'Možná duplicita: % „%“ (shoda %).', case when v_dup.druh = 'servis' then 'servis' else 'zájemce' end, v_dup.nazev,
        case when v_dup.shoda = 'ico' then 'IČO' else 'názvu' end using errcode = '23505', hint = 'crm_duplicita';
    end if;
  end if;

  if v_novy then
    insert into public.crm_zajemci (nazev, ico, mesto, web, faze, zdroj, poznamka, dalsi_krok, termin, hodnota_mesicne, duvod_neuspechu, created_by)
    values (r.nazev, r.ico, r.mesto, r.web, r.faze, r.zdroj, r.poznamka, r.dalsi_krok, r.termin, r.hodnota_mesicne, r.duvod_neuspechu, auth.uid())
    returning * into r;
    if v_kontakt is not null and nullif(btrim(v_kontakt ->> 'jmeno'), '') is not null then
      insert into public.crm_kontakty (zajemce_id, jmeno, role, email, telefon, hlavni)
      values (r.id, btrim(v_kontakt ->> 'jmeno'), nullif(btrim(v_kontakt ->> 'role'), ''), nullif(btrim(v_kontakt ->> 'email'), ''), nullif(btrim(v_kontakt ->> 'telefon'), ''), true);
    end if;
    perform public.owner_audit_zapis(null, r.id, 'crm_zajemce', r.id::text, 'vytvoren', null,
      jsonb_build_object('nazev', r.nazev, 'faze', r.faze, 'zdroj', r.zdroj, 'hodnota_mesicne', r.hodnota_mesicne, 'kontakt', v_kontakt is not null),
      null, p_klic, false, null);
    return jsonb_build_object('ok', true, 'id', r.id, 'verze', r.verze);
  end if;

  v_rozdil := public._crm_rozdil(v_stare, to_jsonb(r), c_pole);
  if v_rozdil -> 'nove' = '{}'::jsonb then return jsonb_build_object('ok', true, 'id', r.id, 'verze', r.verze, 'bezeZmeny', true); end if;
  update public.crm_zajemci set
    nazev = r.nazev, ico = r.ico, mesto = r.mesto, web = r.web, faze = r.faze, zdroj = r.zdroj, poznamka = r.poznamka, dalsi_krok = r.dalsi_krok,
    termin = r.termin, hodnota_mesicne = r.hodnota_mesicne, duvod_neuspechu = r.duvod_neuspechu, verze = verze + 1, updated_at = now()
  where id = p_id returning * into r;
  perform public.owner_audit_zapis(r.service_id, r.id, 'crm_zajemce', r.id::text,
    case when p_vraci_id is not null then 'vraceni' when v_rozdil -> 'nove' ? 'faze' then 'faze' else 'zmenen' end,
    v_rozdil -> 'puvodni', v_rozdil -> 'nove', null, p_klic, p_vraci_id is null, p_vraci_id);
  return jsonb_build_object('ok', true, 'id', r.id, 'verze', r.verze);
end $$;

-- crm_prilezitost_uloz (z 20261221110000_owner_crm.sql)
create or replace function public.crm_prilezitost_uloz(p_id uuid, p_data jsonb, p_verze integer, p_klic text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c_pole constant text[] := array['nazev', 'typ', 'signal', 'mrr_navyseni', 'stav', 'termin', 'poznamka', 'duvod', 'service_id', 'zajemce_id'];
  v jsonb; r public.crm_prilezitosti; v_stare jsonb; v_neznama text; v_rozdil jsonb;
begin
  perform public._crm_root();
  v := public._crm_opakovani(p_klic);
  if v is not null then return v; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'Chybí data příležitosti.' using errcode = '22023'; end if;
  select k into v_neznama from jsonb_object_keys(p_data) k where k <> all (c_pole) limit 1;
  if v_neznama is not null then raise exception 'Neznámé pole příležitosti: %', v_neznama using errcode = '22023'; end if;
  if p_id is null then
    r := jsonb_populate_record(null::public.crm_prilezitosti, p_data);
    insert into public.crm_prilezitosti (service_id, zajemce_id, nazev, typ, signal, mrr_navyseni, stav, termin, poznamka, duvod, uzavreno_at, created_by)
    values (r.service_id, r.zajemce_id, btrim(r.nazev), coalesce(r.typ, 'jine'), r.signal, r.mrr_navyseni, coalesce(r.stav, 'otevrena'), r.termin,
            nullif(btrim(r.poznamka), ''), nullif(btrim(r.duvod), ''), case when r.stav in ('vyhrana', 'prohrana') then now() end, auth.uid())
    returning * into r;
    perform public.owner_audit_zapis(r.service_id, r.zajemce_id, 'crm_prilezitost', r.id::text, 'vytvoren', null,
      jsonb_build_object('nazev', r.nazev, 'typ', r.typ, 'signal', r.signal, 'mrr_navyseni', r.mrr_navyseni, 'stav', r.stav), null, p_klic, false, null);
    return jsonb_build_object('ok', true, 'id', r.id, 'verze', r.verze);
  end if;
  select * into r from public.crm_prilezitosti where id = p_id for update;
  if not found then raise exception 'Příležitost neexistuje.' using errcode = '22023'; end if;
  if p_verze is not null and p_verze <> r.verze then
    raise exception 'Příležitost mezitím změnil někdo jiný (verze %). Načtěte ji znovu.', r.verze using errcode = 'PT409';
  end if;
  v_stare := to_jsonb(r);
  r := jsonb_populate_record(r, p_data);
  if r.stav = 'prohrana' and (r.duvod is null or btrim(r.duvod) = '') then raise exception 'Prohraná příležitost potřebuje důvod.' using errcode = '22023'; end if;
  v_rozdil := public._crm_rozdil(v_stare, to_jsonb(r), c_pole);
  if v_rozdil -> 'nove' = '{}'::jsonb then return jsonb_build_object('ok', true, 'id', r.id, 'verze', r.verze, 'bezeZmeny', true); end if;
  update public.crm_prilezitosti set nazev = btrim(r.nazev), typ = r.typ, signal = r.signal, mrr_navyseni = r.mrr_navyseni, stav = r.stav, termin = r.termin,
    poznamka = nullif(btrim(r.poznamka), ''), duvod = nullif(btrim(r.duvod), ''), service_id = r.service_id, zajemce_id = r.zajemce_id,
    uzavreno_at = case when r.stav in ('vyhrana', 'prohrana') then coalesce(uzavreno_at, now()) else null end,
    verze = verze + 1, updated_at = now()
  where id = p_id returning * into r;
  perform public.owner_audit_zapis(r.service_id, r.zajemce_id, 'crm_prilezitost', r.id::text,
    case when v_rozdil -> 'nove' ? 'stav' then 'stav' else 'zmenen' end, (v_rozdil -> 'puvodni') - 'poznamka', (v_rozdil -> 'nove') - 'poznamka', null, p_klic, false, null);
  return jsonb_build_object('ok', true, 'id', r.id, 'verze', r.verze);
end $$;

-- owner_audit_vrat (z 20261221110000_owner_crm.sql)
create or replace function public.owner_audit_vrat(p_audit_id bigint, p_duvod text, p_klic text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb; a public.owner_audit; v_ted jsonb; k text;
begin
  perform public._crm_root();
  v := public._crm_opakovani(p_klic);
  if v is not null then return v; end if;
  if p_duvod is null or btrim(p_duvod) = '' then raise exception 'Vrácení změny potřebuje důvod.' using errcode = '22023'; end if;
  select * into a from public.owner_audit where id = p_audit_id;
  if not found then raise exception 'Auditní záznam neexistuje.' using errcode = '22023'; end if;
  if not a.vratitelne or a.entita not in ('crm_zakaznik', 'crm_zajemce') then raise exception 'Tuto změnu nelze bezpečně vrátit.' using errcode = '22023'; end if;
  if exists (select 1 from public.owner_audit where vraci_id = a.id) then raise exception 'Změna už byla vrácena.' using errcode = '23505'; end if;
  if a.entita = 'crm_zakaznik' then select to_jsonb(z) into v_ted from public.crm_zakaznici z where service_id = a.service_id;
  else select to_jsonb(z) into v_ted from public.crm_zajemci z where id = a.entita_id::uuid and archivovano_at is null; end if;
  if v_ted is null then raise exception 'Záznam už neexistuje.' using errcode = '22023'; end if;
  -- Vrací se jen, když pole od té doby nikdo nezměnil (jinak by vrácení přepsalo novější změnu).
  for k in select jsonb_object_keys(a.nove) loop
    if (v_ted -> k) is distinct from (a.nove -> k) then
      raise exception 'Pole „%“ se od té doby změnilo – vrácení by přepsalo novější změnu.', k using errcode = 'PT409';
    end if;
  end loop;
  if a.entita = 'crm_zakaznik' then
    return public._crm_zakaznik_zapis(a.service_id, a.puvodni, null, p_duvod, p_klic, a.id);
  end if;
  return public._crm_zajemce_zapis(a.entita_id::uuid, a.puvodni, null, true, p_klic, a.id);
end $$;

-- rust_oznameni_zverejnit (z 20261224120000_owner_oznameni.sql)
create or replace function public.rust_oznameni_zverejnit(p_id uuid, p_pocet integer, p_potvrzeni text)
returns integer
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_o public.oznameni;
  v_pocet integer;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_potvrzeni is distinct from 'ZVEŘEJNIT' then
    raise exception 'Zveřejnění potřebuje výslovné potvrzení.' using errcode = '22023';
  end if;
  select * into v_o from public.oznameni where id = p_id for update;
  if not found then
    raise exception 'Oznámení neexistuje.' using errcode = 'P0002';
  end if;
  if v_o.stav <> 'koncept' then
    raise exception 'Zveřejnit jde jen koncept.' using errcode = '22023';
  end if;
  if v_o.zobrazit_do <= now() then
    raise exception 'Období zobrazení už skončilo.' using errcode = '22023';
  end if;
  select count(*) into v_pocet from public._oznameni_cil(p_id);
  if v_pocet = 0 then
    raise exception 'Oznámení nemá žádného příjemce.' using errcode = '22023';
  end if;
  if p_pocet is distinct from v_pocet then
    raise exception 'Rozsah příjemců se změnil (teď %, potvrzeno %). Zkontrolujte náhled znovu.', v_pocet, p_pocet using errcode = 'PT409';
  end if;
  perform set_config('jobi.oznameni_zverejnit', p_id::text, true);
  insert into public.oznameni_prijemci (oznameni_id, service_id) select p_id, c.service_id from public._oznameni_cil(p_id) c;
  update public.oznameni set stav = 'zverejneno', prijemcu = v_pocet, zverejneno_at = now(), zverejnil = auth.uid(), updated_at = now() where id = p_id;
  perform set_config('jobi.oznameni_zverejnit', '', true);
  return v_pocet;
end;
$$;
