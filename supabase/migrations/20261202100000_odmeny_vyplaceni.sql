-- Odměny: vyplacení s volitelným výdejem z pokladny a převod rozdílů
-- ============================================================================
--
-- Nové sloupce na odmeny_vyplaty:
--   pokladna_pohyb_id – výdej hotovosti zapsaný při vyplacení (volitelný),
--                       „Zpět“ ho stornuje,
--   odepsano          – kolik z rozdílu po vyplacení správce smazal, aby se
--                       nepřevádělo dál (třeba po smazání pravidla).
--
-- Rozdíl po vyplacení (do vyplaceného měsíce něco přibylo nebo z něj ubylo)
-- počítá aplikace: součet vyplacených měsíců − vyplaceno − odepsáno. Přičte
-- se k další výplatě, historie vyplacených částek se nepřepisuje.
--
-- Obě funkce běží s právy volajícího (security invoker): platí tytéž politiky
-- RLS jako při přímém zápisu a zápis do pokladny hlídá pokladna sama. Výplata
-- a výdej jsou v jedné transakci – buď oboje, nebo nic.

alter table public.odmeny_vyplaty
  add column if not exists pokladna_pohyb_id uuid references public.pokladna_pohyby(id) on delete set null,
  add column if not exists odepsano numeric not null default 0;

-- p_polozky: [{"userId": uuid, "castka": numeric}, …]
create or replace function public.odmeny_vyplatit(
  p_service_id uuid,
  p_obdobi text,
  p_polozky jsonb,
  p_pokladna_id uuid default null,
  p_popis_obdobi text default null
)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  r record;
  v_id uuid;
  v_jmeno text;
  v_pohyb public.pokladna_pohyby;
  v_pocet integer := 0;
begin
  if not public.odmeny_je_spravce(p_service_id) then
    raise exception 'Odměny vyplácí majitel nebo správce servisu.' using errcode = '42501';
  end if;
  if p_obdobi is null or p_obdobi !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Neplatný měsíc.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_polozky) is distinct from 'array' or jsonb_array_length(p_polozky) = 0 then
    raise exception 'Není komu vyplatit.' using errcode = '22023';
  end if;
  if p_pokladna_id is not null
     and not exists (select 1 from public.pokladny p where p.id = p_pokladna_id and p.service_id = p_service_id) then
    raise exception 'Pokladna nepatří servisu.' using errcode = '42501';
  end if;

  for r in select * from jsonb_to_recordset(p_polozky) as x("userId" uuid, castka numeric) loop
    if r."userId" is null or r.castka is null or r.castka < 0 or r.castka >= 10000000 then
      raise exception 'Neplatná částka k vyplacení.' using errcode = '22023';
    end if;

    v_id := null;
    insert into public.odmeny_vyplaty (service_id, user_id, obdobi, castka, created_by)
    values (p_service_id, r."userId", p_obdobi, round(r.castka, 2), auth.uid())
    on conflict (service_id, user_id, obdobi) do nothing
    returning id into v_id;
    if v_id is null then
      raise exception 'Někomu z vybraných už je za tenhle měsíc vyplaceno. Obnovte stránku.' using errcode = '23505';
    end if;

    if p_pokladna_id is not null and round(r.castka, 2) > 0 then
      -- Profil kolegy RLS nepustí, jméno dává seznam členů.
      v_jmeno := null;
      select nullif(btrim(c.nickname), '') into v_jmeno
        from public.clenove_servisu(p_service_id) c where c.user_id = r."userId";
      v_pohyb := public.pokladna_zapis(
        p_pokladna_id, 'vydej', round(r.castka, 2), 'cash', 'Odměny',
        'Odměny ' || coalesce(nullif(btrim(p_popis_obdobi), ''), p_obdobi) || ' – ' || coalesce(v_jmeno, 'kolega')
      );
      update public.odmeny_vyplaty set pokladna_pohyb_id = v_pohyb.id where id = v_id;
    end if;
    v_pocet := v_pocet + 1;
  end loop;

  return v_pocet;
end;
$$;
revoke all on function public.odmeny_vyplatit(uuid, text, jsonb, uuid, text) from public, anon;
grant execute on function public.odmeny_vyplatit(uuid, text, jsonb, uuid, text) to authenticated;
comment on function public.odmeny_vyplatit(uuid, text, jsonb, uuid, text) is
  'Odměny týmu: zapíše vyplacení za měsíc jednomu nebo víc lidem, volitelně i výdej hotovosti z pokladny. Majitel/správce.';

-- Zrušení vyplacení; vrací true, když se stornoval i výdej v pokladně.
create or replace function public.odmeny_vyplatu_zrusit(p_service_id uuid, p_user_id uuid, p_obdobi text)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_pohyb uuid;
  v_nalezeno integer;
begin
  if not public.odmeny_je_spravce(p_service_id) then
    raise exception 'Odměny vyplácí majitel nebo správce servisu.' using errcode = '42501';
  end if;

  delete from public.odmeny_vyplaty
   where service_id = p_service_id and user_id = p_user_id and obdobi = p_obdobi
  returning pokladna_pohyb_id into v_pohyb;
  get diagnostics v_nalezeno = row_count;
  if v_nalezeno = 0 then
    raise exception 'Vyplacení už neexistuje. Obnovte stránku.' using errcode = 'P0002';
  end if;

  -- Výdej, který někdo mezitím stornoval přímo v pokladně, se nestornuje znovu.
  if v_pohyb is null or exists (select 1 from public.pokladna_pohyby s where s.storno_id = v_pohyb) then
    return false;
  end if;
  perform public.pokladna_storno(v_pohyb, 'Zrušené vyplacení odměn');
  return true;
end;
$$;
revoke all on function public.odmeny_vyplatu_zrusit(uuid, uuid, text) from public, anon;
grant execute on function public.odmeny_vyplatu_zrusit(uuid, uuid, text) to authenticated;
comment on function public.odmeny_vyplatu_zrusit(uuid, uuid, text) is
  'Odměny týmu: zruší vyplacení člověka za měsíc a stornuje k němu zapsaný výdej v pokladně. Majitel/správce.';
