-- Více firem – firmu zakázky zamyká už vydaný doklad; objednávka z webu
-- nese firmu ke dni souhlasu zákazníka
-- ============================================================================
--
-- Navazuje na 20270115100000_firmy_pravidla.sql. Dvě díry:
--
--   1) Firma zakázky se zamykala jen podpisem převzetí, souhlasem z webu
--      nebo fakturou. Po vytištění papírového zakázkového listu ji pozdější
--      oprava zařízení, názvu, zákazníka, pobočky nebo způsobu předání
--      potichu změnila – zákazník pak měl v ruce list jiné firmy, než která
--      zakázku vede.
--      Nově: každý vydaný zákaznický doklad zakázky (tisk nebo export
--      zakázkového listu, diagnostického protokolu, záručního listu, smlouvy
--      o zápůjčce) se zapíše do zakazky_vydane_doklady i s firmou, která na
--      něm byla, a od té chvíle pravidla firmu samy nemění. Ruční změna
--      firmy zůstává možná – aplikace pak podle posledního záznamu pozná,
--      že vydaný doklad je na jinou firmu, a vyzve k novému tisku.
--
--   2) Objednávka z webu: zákazník na webu odsouhlasil zakázkový list
--      konkrétní firmy. O firmě proto rozhoduje den jeho souhlasu
--      (souhlas.signed_at, pražský čas), ne den vzniku objednávky ani den,
--      kdy ji servis převede na zakázku. Dosud objednávka odsouhlasená před
--      „platí od“ a převedená po něm dostala firmu podle dne převodu
--      a souhlas ji pak zamkl.
--      Nově:
--        * web_objednavky.firma_souhlas_at – čas souhlasu, ke kterému je
--          firma objednávky určená. Dokud platí tentýž souhlas (stejné id
--          a čas), firma objednávky se už nemění – ani změnou zařízení nebo
--          dopravy přes API, ani změnou pravidel.
--        * souhlas.company_id (nepovinné, posílá web přes API): firma, jejíž
--          zakázkový list zákazník viděl („main“ = hlavní firma, jinak id
--          firmy). Platí to, co zákazník podepsal: když se liší od firmy
--          podle pravidel ke dni souhlasu (web posílá objednávku i dny po
--          podpisu a pravidla se mezitím mohla změnit), objednávka se uloží
--          na odsouhlasenou firmu a rozdíl se zapíše do firma_neshoda – API
--          ho vrátí jako varování a aplikace ho ukáže u objednávky. Nic se
--          tiše nepřepíše. Firma, která servisu nepatří, je archivovaná nebo
--          v den souhlasu ještě nevystavuje, zápis odmítne s vysvětlením.
--        * papírový list vytištěný z webu (data.tisteny_list: printed_on,
--          company_id) u objednávky bez souhlasu: totéž ke dni tisku
--          (web_objednavky.firma_list_den); při převodu se list zapíše jako
--          vydaný doklad, takže firmu zakázky zamkne.
--        * web_objednavka_prevest: zakázka převezme firmu objednávky se
--          souhlasem vždy (i když pravidla v den souhlasu ještě neplatila –
--          pak je to hlavní firma) a souhlas se zapíše jako vydaný doklad.
--
-- Existující řádky migrace NEMĚNÍ: jen nová tabulka, jeden nový sloupec
-- (prázdný) a nové verze funkcí. Servis bez dalších firem a bez pravidel
-- nepozná změnu – firma_id jeho zakázek i objednávek zůstává null.
-- ============================================================================

-- ── 1) Vydané doklady zakázky ───────────────────────────────────────────────
create table if not exists public.zakazky_vydane_doklady (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  -- Který doklad: tiskové typy zakázky, nebo souhlas se zakázkovým listem na webu.
  druh text not null check (druh in ('zakazkovy_list', 'zarucni_list', 'diagnosticky_protokol', 'smlouva_zapujcka', 'souhlas_web')),
  zpusob text not null check (zpusob in ('tisk', 'export', 'web')),
  -- Firma na dokladu; null = hlavní firma (Údaje firmy servisu).
  firma_id uuid references public.firmy(id) on delete restrict,
  vydano_at timestamptz not null default now(),
  vydal uuid
);
create index if not exists zakazky_vydane_doklady_ticket_idx on public.zakazky_vydane_doklady (ticket_id, vydano_at desc);
comment on table public.zakazky_vydane_doklady is
  'Zákaznické doklady vydané k zakázce (tisk, export, souhlas z webu) s firmou, která na nich byla. První záznam zamyká firmu zakázky proti automatické změně pravidly; poslední říká, na jakou firmu má zákazník doklad. Zapisuje jen server (zakazka_doklad_vydan, web_objednavka_prevest).';

alter table public.zakazky_vydane_doklady enable row level security;

-- Čte, kdo vidí zakázku (RLS zakázek platí i v poddotazu). Zápis jen funkcemi.
drop policy if exists zakazky_vydane_doklady_cte_kdo_vidi_zakazku on public.zakazky_vydane_doklady;
create policy zakazky_vydane_doklady_cte_kdo_vidi_zakazku on public.zakazky_vydane_doklady for select to authenticated
  using (exists (select 1 from public.tickets t where t.id = zakazky_vydane_doklady.ticket_id));

revoke all on public.zakazky_vydane_doklady from anon, authenticated;
grant select on public.zakazky_vydane_doklady to authenticated;

-- Zakázka už má doklad: fakturu, podpis převzetí, souhlas z webu – a nově
-- i jakýkoli vydaný (vytištěný / exportovaný) zákaznický doklad.
create or replace function public.zakazka_ma_doklad(p_ticket uuid, p_podpis timestamptz, p_souhlas jsonb)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_podpis is not null or p_souhlas is not null
      or exists (select 1 from public.zakazky_vydane_doklady d where d.ticket_id = p_ticket)
      or exists (select 1 from public.invoices i where i.ticket_id = p_ticket and i.deleted_at is null)
      or exists (select 1 from public.invoice_tickets it join public.invoices i on i.id = it.invoice_id
                  where it.ticket_id = p_ticket and i.deleted_at is null);
$$;
revoke all on function public.zakazka_ma_doklad(uuid, timestamptz, jsonb) from public, anon, authenticated;

-- Aplikace hlásí vydaný doklad (po úspěšném tisku / exportu). p_firma_id je
-- firma, která na dokladu skutečně byla (null = hlavní). Vrací firmu zakázky
-- v databázi a jestli s dokladem souhlasí.
create or replace function public.zakazka_doklad_vydan(p_ticket_id uuid, p_druh text, p_zpusob text, p_firma_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_t record;
begin
  if v_uid is null then
    raise exception 'Nepřihlášený' using errcode = '42501';
  end if;
  if p_druh is null or p_druh not in ('zakazkovy_list', 'zarucni_list', 'diagnosticky_protokol', 'smlouva_zapujcka') then
    raise exception 'Neznámý druh dokladu' using errcode = '22023';
  end if;
  if p_zpusob is null or p_zpusob not in ('tisk', 'export') then
    raise exception 'Neznámý způsob vydání dokladu' using errcode = '22023';
  end if;
  select id, service_id, branch_id, firma_id, deleted_at into v_t from public.tickets where id = p_ticket_id;
  if not found or v_t.deleted_at is not null
     or not exists (select 1 from public.service_memberships m where m.service_id = v_t.service_id and m.user_id = v_uid)
     or v_t.service_id = any ((select public.vypnute_servisy())::uuid[])
     or not public.pobocka_povolena(v_t.service_id, v_t.branch_id) then
    raise exception 'Zakázka neexistuje nebo k ní nemáte přístup' using errcode = '42501';
  end if;
  -- Doklad vydává jen ten, kdo smí tisknout a exportovat (stejné právo jako tlačítka v aplikaci).
  if not public.has_capability(v_t.service_id, v_uid, 'can_print_export') then
    raise exception 'Na tisk a export dokladů nemáte oprávnění' using errcode = '42501';
  end if;
  if p_firma_id is not null and not exists (select 1 from public.firmy f where f.id = p_firma_id and f.service_id = v_t.service_id) then
    raise exception 'Firma nepatří tomuto servisu.' using errcode = '23503';
  end if;
  -- Strop: zámek drží od prvního záznamu, stovky dalších řádků už nic nepřidají.
  -- Doklad jiné firmy, než byl poslední, se zapíše vždy (aplikace podle něj upozorňuje).
  if (select count(*) from public.zakazky_vydane_doklady d where d.ticket_id = p_ticket_id) < 200
     or (select d.firma_id from public.zakazky_vydane_doklady d where d.ticket_id = p_ticket_id
          order by d.vydano_at desc, d.id desc limit 1) is distinct from p_firma_id then
    insert into public.zakazky_vydane_doklady (ticket_id, druh, zpusob, firma_id, vydal)
    values (p_ticket_id, p_druh, p_zpusob, p_firma_id, v_uid);
  end if;
  return jsonb_build_object('firma_id', v_t.firma_id, 'shoda', v_t.firma_id is not distinct from p_firma_id);
end;
$$;
revoke all on function public.zakazka_doklad_vydan(uuid, text, text, uuid) from public, anon;
grant execute on function public.zakazka_doklad_vydan(uuid, text, text, uuid) to authenticated;
comment on function public.zakazka_doklad_vydan(uuid, text, text, uuid) is
  'Více firem: zapíše vydaný zákaznický doklad zakázky (tisk / export) s firmou, která na něm byla. Od prvního záznamu pravidla firmu zakázky samy nemění.';

-- ── 2) Objednávka z webu: firma ke dni souhlasu ─────────────────────────────
alter table public.web_objednavky add column if not exists firma_souhlas_at timestamptz;
comment on column public.web_objednavky.firma_souhlas_at is
  'Čas souhlasu zákazníka na webu (souhlas.signed_at), ke kterému je firma objednávky určená. Dokud platí tentýž souhlas, firma se nemění. null = objednávka bez souhlasu (firma podle dne vzniku, mění se s daty).';
alter table public.web_objednavky add column if not exists firma_neshoda jsonb;
comment on column public.web_objednavky.firma_neshoda is
  'Zákazník na webu odsouhlasil zakázkový list jiné firmy (souhlas.company_id), než kterou k tomu dni určují pravidla: { podle_pravidel: „main“ | id firmy, den }. Objednávka je na odsouhlasené firmě. null = shoda nebo web firmu neposlal.';

alter table public.web_objednavky add column if not exists firma_list_den date;
comment on column public.web_objednavky.firma_list_den is
  'Den (pražský), kdy si zákazník na webu vytiskl papírový zakázkový list (data.tisteny_list.printed_on). Objednávka bez elektronického souhlasu má firmu určenou k tomuto dni a dokud se den nezmění, firma zůstává. null = bez tištěného listu.';

-- Den tisku papírového listu z data.tisteny_list.printed_on (RRRR-MM-DD);
-- chybějící nebo nečitelná hodnota = bez listu (API ji ověřuje předem).
create or replace function public.tisteny_list_den(p_data jsonb)
returns date
language plpgsql
immutable
as $$
declare
  v text;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' or jsonb_typeof(p_data -> 'tisteny_list') is distinct from 'object' then
    return null;
  end if;
  v := p_data -> 'tisteny_list' ->> 'printed_on';
  if v is null or v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    return null;
  end if;
  return v::date;
exception when others then
  return null;
end;
$$;

-- Čas souhlasu z JSONu; nečitelná hodnota = bez času (API ji ověřuje předem).
create or replace function public.souhlas_cas(p_souhlas jsonb)
returns timestamptz
language plpgsql
immutable
as $$
begin
  if p_souhlas is null or jsonb_typeof(p_souhlas) <> 'object' or coalesce(p_souhlas ->> 'signed_at', '') = '' then
    return null;
  end if;
  return (p_souhlas ->> 'signed_at')::timestamptz;
exception when others then
  return null;
end;
$$;

create or replace function public.web_objednavky_firma()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v record;
  v_souhlas_at timestamptz := public.souhlas_cas(new.souhlas);
  -- Papírový list platí jen u objednávky bez elektronického souhlasu.
  v_list_den date := case when v_souhlas_at is null then public.tisteny_list_den(new.data) end;
  v_odsouhlasena text := nullif(btrim(coalesce(
    case when v_souhlas_at is not null then new.souhlas ->> 'company_id'
         when v_list_den is not null then new.data -> 'tisteny_list' ->> 'company_id' end, '')), '');
  v_pole text := case when v_souhlas_at is not null then 'consent.company_id' else 'data.tisteny_list.company_id' end;
  v_urcena text;
  v_den date;
  v_firma uuid;
begin
  -- Po převodu na zakázku se nemění (dál platí firma zakázky).
  if tg_op = 'UPDATE' and (new.ticket_id is not null or new.claim_id is not null) then
    return new;
  end if;
  -- Tentýž souhlas jako dosud: firma, kterou zákazník odsouhlasil, zůstává –
  -- i kdyby se mezitím změnilo zařízení, doprava nebo pravidla servisu.
  if tg_op = 'UPDATE' and old.firma_souhlas_at is not null and v_souhlas_at is not null
     and old.firma_souhlas_at = v_souhlas_at
     and (old.souhlas ->> 'id') is not distinct from (new.souhlas ->> 'id')
     -- Web doplnil nebo změnil firmu podpisu: určí se znovu, ať JSON souhlasu a firma objednávky sedí.
     and lower(coalesce(old.souhlas ->> 'company_id', '')) = lower(coalesce(new.souhlas ->> 'company_id', '')) then
    new.firma_id := old.firma_id;
    new.firma_pravidlo_id := old.firma_pravidlo_id;
    new.firma_urcena := old.firma_urcena;
    new.firma_souhlas_at := old.firma_souhlas_at;
    new.firma_list_den := null;
    new.firma_neshoda := old.firma_neshoda;
    return new;
  end if;
  -- Tentýž papírový list (stejný den tisku i firma): firma zůstává stejně jako u souhlasu.
  if tg_op = 'UPDATE' and v_souhlas_at is null and old.firma_souhlas_at is null
     and v_list_den is not null and old.firma_list_den = v_list_den
     and lower(coalesce(old.data -> 'tisteny_list' ->> 'company_id', '')) = lower(coalesce(new.data -> 'tisteny_list' ->> 'company_id', '')) then
    new.firma_id := old.firma_id;
    new.firma_pravidlo_id := old.firma_pravidlo_id;
    new.firma_urcena := old.firma_urcena;
    new.firma_souhlas_at := null;
    new.firma_list_den := old.firma_list_den;
    new.firma_neshoda := old.firma_neshoda;
    return new;
  end if;
  -- Den, ke kterému pravidla platí: den souhlasu zákazníka, jinak den tisku
  -- papírového listu, jinak den vzniku objednávky.
  v_den := case when v_souhlas_at is null and v_list_den is not null then v_list_den
                else (coalesce(v_souhlas_at, new.created_at, now()) at time zone 'Europe/Prague')::date end;
  select * into v from public.firmy_pro_objednavku(
    new.service_id, new.branch_id, new.zarizeni, new.model_id, new.doprava_tam,
    new.zakaznik_telefon, new.zakaznik_jmeno, new.zakaznik_firma, v_den
  );
  new.firma_urcena := coalesce(v.pouzit, false);
  new.firma_id := case when v.pouzit then v.firma_id end;
  new.firma_pravidlo_id := case when v.pouzit then v.pravidlo_id end;
  new.firma_souhlas_at := v_souhlas_at;
  new.firma_list_den := v_list_den;
  new.firma_neshoda := null;
  -- Web poslal, čí zakázkový list zákazník odsouhlasil. Platí podpis: když se
  -- liší od firmy podle pravidel k tomu dni, objednávka jde na odsouhlasenou
  -- firmu a rozdíl se zapíše (API ho vrátí jako varování, aplikace ho ukáže).
  if v_odsouhlasena is not null then
    v_odsouhlasena := lower(v_odsouhlasena);
    v_urcena := coalesce(new.firma_id::text, 'main');
    if v_odsouhlasena <> v_urcena then
      if v_odsouhlasena = 'main' then
        v_firma := null;
      else
        if v_odsouhlasena !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
          raise exception '% musí být „main“ nebo id firmy z preview=company.', v_pole using errcode = 'P0001';
        end if;
        select f.id into v_firma from public.firmy f
         where f.id = v_odsouhlasena::uuid and f.service_id = new.service_id
           and not f.archivovana and (f.platna_od is null or f.platna_od <= v_den);
        if not found then
          raise exception '%: firma, jejíž zakázkový list zákazník odsouhlasil, k tomuto servisu nepatří, je archivovaná nebo k % ještě nevystavuje doklady. Načtěte znovu preview=company a nechte zákazníka souhlas potvrdit znovu.',
            v_pole, to_char(v_den, 'FMDD. FMMM. YYYY')
            using errcode = 'P0001';
        end if;
      end if;
      new.firma_id := v_firma;
      new.firma_pravidlo_id := null;
      new.firma_urcena := true;
      new.firma_neshoda := jsonb_build_object('podle_pravidel', v_urcena, 'den', v_den,
        'zdroj', case when v_souhlas_at is not null then 'souhlas' else 'tisteny_list' end);
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.web_objednavky_firma() from public, anon, authenticated;

drop trigger if exists web_objednavky_firma on public.web_objednavky;
create trigger web_objednavky_firma
  before insert or update of branch_id, zarizeni, model_id, doprava_tam, zakaznik_telefon, zakaznik_jmeno, zakaznik_firma, souhlas, data
  on public.web_objednavky
  for each row execute function public.web_objednavky_firma();

-- Převod objednávky na zakázku. Proti 20270115100000:
--   * objednávka se souhlasem předá firmu zakázce vždy (firma ke dni souhlasu;
--     když pravidla ten den ještě neplatila, je to hlavní firma),
--   * souhlas se zapíše jako vydaný doklad s firmou objednávky – i když servis
--     při převodu vybral firmu ručně (aplikace pak na rozdíl upozorní),
--   * objednávka s papírovým listem vytištěným z webu (data.tisteny_list) se
--     chová stejně: firma ke dni tisku, list se zapíše jako vydaný doklad.
create or replace function public.web_objednavka_prevest(p_id uuid, p_ticket_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_o public.web_objednavky;
  v_t record;
  v_n integer;
begin
  if v_uid is null then
    raise exception 'Nepřihlášený' using errcode = '42501';
  end if;
  select * into v_o from public.web_objednavky where id = p_id for update;
  if not found then
    raise exception 'Objednávka neexistuje' using errcode = 'P0002';
  end if;
  if not public.has_capability(v_o.service_id, v_uid, 'can_manage_tickets_basic')
     or not (v_o.service_id = any (public.servisy_kde_smim_pracovat()))
     or not public.pobocka_povolena(v_o.service_id, v_o.branch_id) then
    raise exception 'Na převod objednávky nemáte oprávnění' using errcode = '42501';
  end if;
  select id, service_id, branch_id, deleted_at into v_t from public.tickets where id = p_ticket_id;
  if not found or v_t.service_id <> v_o.service_id or v_t.deleted_at is not null then
    raise exception 'Zakázka k objednávce nepatří' using errcode = '42501';
  end if;
  if not public.pobocka_povolena(v_t.service_id, v_t.branch_id) then
    raise exception 'Zakázka je na pobočce, kterou nevidíte' using errcode = '42501';
  end if;
  if v_o.stav not in ('nova', 'na_ceste', 'dorazilo') then
    return false;
  end if;
  update public.web_objednavky
     set stav = 'prevedeno', ticket_id = p_ticket_id, prevedeno_at = now(),
         dorazilo_at = coalesce(dorazilo_at, now())
   where id = p_id;
  -- Firma objednávky na zakázku: když ji určila pravidla, nebo když zákazník
  -- na webu souhlasil (pak platí firma ke dni souhlasu, i hlavní). Jen dokud
  -- zakázka nemá vlastní souhlas ani ručně vybranou firmu.
  if v_o.firma_urcena or v_o.souhlas is not null or v_o.firma_list_den is not null then
    perform set_config('app.firma_automaticky', p_ticket_id::text, true);
    update public.tickets
       set firma_id = v_o.firma_id, firma_pravidlo_id = v_o.firma_pravidlo_id
     where id = p_ticket_id and intake_consent is null and not firma_rucne
       and (firma_id is distinct from v_o.firma_id or firma_pravidlo_id is distinct from v_o.firma_pravidlo_id);
    perform set_config('app.firma_automaticky', '', true);
  end if;
  -- Souhlas z webu na zakázku. Jen když tam ještě žádný není – zakázka
  -- založená z jiné objednávky si svůj nechá.
  if v_o.souhlas is not null then
    perform set_config('app.souhlas_ticket', p_ticket_id::text, true);
    update public.tickets
       set intake_consent = v_o.souhlas || jsonb_build_object(
             'order_id', v_o.id, 'external_id', v_o.externi_cislo, 'source', v_o.zdroj, 'transferred_at', now())
     where id = p_ticket_id and intake_consent is null;
    get diagnostics v_n = row_count;
    perform set_config('app.souhlas_ticket', '', true);
    if v_n > 0 then
      insert into public.zakazky_vydane_doklady (ticket_id, druh, zpusob, firma_id, vydano_at, vydal)
      values (p_ticket_id, 'souhlas_web', 'web', v_o.firma_id, coalesce(public.souhlas_cas(v_o.souhlas), now()), null);
    end if;
  elsif v_o.firma_list_den is not null then
    -- Papírový list vytištěný z webu je zákaznický doklad: zapíše se s firmou
    -- objednávky a dnem tisku (poledne pražského času), takže firmu zamkne.
    insert into public.zakazky_vydane_doklady (ticket_id, druh, zpusob, firma_id, vydano_at, vydal)
    values (p_ticket_id, 'zakazkovy_list', 'web', v_o.firma_id,
            (v_o.firma_list_den::timestamp + interval '12 hours') at time zone 'Europe/Prague', null);
  end if;
  perform public.api_webhook_zarad(p_id, 'order.converted');
  return true;
end;
$$;
revoke all on function public.web_objednavka_prevest(uuid, uuid) from public, anon;
grant execute on function public.web_objednavka_prevest(uuid, uuid) to authenticated, service_role;
