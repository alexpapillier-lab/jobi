-- Owner 2.0, etapa 4 – částečné ruční platby
-- ============================================================================
--
-- PROČ: public.platby má jeden řádek na servis a měsíc a jeho existence pro
-- celou aplikaci znamená „měsíc zaplacen“ (Platby, nahlášení platby servisem,
-- upozornění). Doplatek bez faktury proto nejde zapsat – buď se měsíc označí
-- jako zaplacený celý, nebo vůbec.
--
-- CO: platby_casti – jednotlivé přijaté části za měsíc (datum, částka, klíč).
-- Dokud součet nedosáhne měsíční ceny, je měsíc „částečně zaplacený“ jen
-- v Owneru; public.platby se nemění, takže se nezmění význam „zaplaceno“
-- nikde jinde. Jakmile součet dosáhne ceny (nebo majitel výslovně uzavře
-- měsíc s menší částkou a důvodem), vznikne v jedné transakci řádek
-- public.platby se součtem – auditovaný (platby_audit, zdroj „castecna“).
--
-- Cena měsíce = platby_nastaveni.cena_mesicne v okamžiku zápisu. Roční
-- předplatné a měsíce už zaplacené se tudy nezapisují (roční jde fakturou,
-- zaplacený měsíc se opravuje přes owner_oprav_platbu).
--
-- ZÁVISÍ NA: 20261220100000_owner_platby_audit (trigger auditu, nastavení jobi.platba_*).
-- NEMĚNÍ: existující platby, ceny, fakturaci, nároky.
--
-- ROLLBACK (jen pokud nejsou otevřené části – jinak by zmizela evidence přijatých peněz):
--   select count(*) from public.platby_casti where zruseno_at is null and uzavreno_platba_id is null;  -- musí být 0
--   drop function if exists public.owner_platba_cast(uuid, text, numeric, date, text, text, boolean, text);
--   drop function if exists public.owner_platba_cast_zrus(uuid, text);
--   drop trigger if exists platby_casti_po_smazani on public.platby; drop function if exists public._platby_casti_po_smazani();
--   drop table if exists public.platby_casti;

create table if not exists public.platby_casti (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete cascade,
  obdobi text not null check (obdobi ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  castka numeric(12,2) not null check (castka > 0 and castka <= 1000000),
  prijato date not null,
  poznamka text check (poznamka is null or length(poznamka) <= 500),
  klic text not null unique check (length(klic) between 8 and 100),
  -- Vyplněno, když se z částí stal zaplacený měsíc (řádek public.platby).
  uzavreno_platba_id uuid,
  zruseno_at timestamptz,
  zruseno_duvod text check (zruseno_duvod is null or length(zruseno_duvod) between 3 and 500),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  check (zruseno_at is null or zruseno_duvod is not null)
);
create index if not exists platby_casti_mesic on public.platby_casti (service_id, obdobi) where zruseno_at is null;
comment on table public.platby_casti is 'Částečné ruční platby za měsíc. Měsíc je zaplacený až řádkem v public.platby (součet dosáhl ceny nebo majitel měsíc uzavřel).';

alter table public.platby_casti enable row level security;
drop policy if exists platby_casti_root on public.platby_casti;
create policy platby_casti_root on public.platby_casti for select to authenticated using (public.je_root_owner());
-- Zápis jen přes RPC (kontroly ceny a uzavření v jedné transakci).
revoke all on public.platby_casti from anon, authenticated;
grant select on public.platby_casti to authenticated;

create or replace function public.owner_platba_cast(
  p_service_id uuid, p_obdobi text, p_castka numeric, p_prijato date, p_poznamka text, p_klic text,
  p_uzavrit boolean default false, p_duvod_uzavreni text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  n public.platby_nastaveni;
  v_cast public.platby_casti;
  v_soucet numeric;
  v_posledni date;
  v_pocet int;
  v_platba uuid;
  v_dnes date := (now() at time zone 'Europe/Prague')::date;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if p_klic is null or length(p_klic) not between 8 and 100 then raise exception 'Chybí klíč platby.' using errcode = '22023'; end if;
  select * into v_cast from public.platby_casti where klic = p_klic;
  if found then
    return jsonb_build_object('ok', true, 'opakovani', true, 'id', v_cast.id);
  end if;
  if p_obdobi !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'Neplatný měsíc.' using errcode = '22023'; end if;
  if p_castka is null or p_castka <= 0 or p_castka > 1000000 or round(p_castka, 2) <> p_castka then raise exception 'Neplatná částka.' using errcode = '22023'; end if;
  if p_prijato is null or p_prijato > v_dnes then raise exception 'Datum přijetí nesmí být v budoucnu.' using errcode = '22023'; end if;
  if p_uzavrit and length(btrim(coalesce(p_duvod_uzavreni, ''))) < 3 then
    raise exception 'Uzavřít měsíc s nižší částkou jde jen s důvodem.' using errcode = '22023';
  end if;

  -- Zámek měsíce: dva souběžné zápisy částí téhož měsíce se seřadí.
  perform pg_advisory_xact_lock(hashtextextended('platby_casti:' || p_service_id || ':' || p_obdobi, 0));
  select * into n from public.platby_nastaveni where service_id = p_service_id;
  if not found or coalesce(n.cena_mesicne, 0) <= 0 then raise exception 'Servis nemá nastavenou měsíční cenu.' using errcode = '22023'; end if;
  if coalesce(n.rocne, false) then raise exception 'Roční předplatné se platí fakturou, ne po měsících.' using errcode = '22023'; end if;
  if exists (select 1 from public.platby where service_id = p_service_id and obdobi = p_obdobi) then
    raise exception 'Měsíc je už zaplacený. Změnu zapište jako opravu platby s důvodem.' using errcode = '22023';
  end if;

  insert into public.platby_casti (service_id, obdobi, castka, prijato, poznamka, klic, created_by)
  values (p_service_id, p_obdobi, p_castka, p_prijato, nullif(btrim(coalesce(p_poznamka, '')), ''), p_klic, auth.uid())
  returning * into v_cast;

  select sum(castka), max(prijato), count(*) into v_soucet, v_posledni, v_pocet
    from public.platby_casti where service_id = p_service_id and obdobi = p_obdobi and zruseno_at is null and uzavreno_platba_id is null;

  if v_soucet >= n.cena_mesicne or p_uzavrit then
    perform set_config('jobi.platba_duvod', case when v_soucet < n.cena_mesicne then btrim(p_duvod_uzavreni) end, true);
    perform set_config('jobi.platba_zdroj', 'castecna', true);
    insert into public.platby (service_id, obdobi, castka, zaplaceno_at, poznamka, created_by)
    values (p_service_id, p_obdobi, v_soucet, (v_posledni::timestamp + interval '12 hours') at time zone 'Europe/Prague',
            'Částečné platby (' || v_pocet || ')' || case when v_soucet < n.cena_mesicne then ' – uzavřeno s nižší částkou' else '' end, auth.uid())
    returning id into v_platba;
    perform set_config('jobi.platba_duvod', '', true);
    perform set_config('jobi.platba_zdroj', '', true);
    update public.platby_casti set uzavreno_platba_id = v_platba
     where service_id = p_service_id and obdobi = p_obdobi and zruseno_at is null and uzavreno_platba_id is null;
  end if;

  return jsonb_build_object('ok', true, 'id', v_cast.id, 'soucet', v_soucet, 'cena', n.cena_mesicne,
                            'zbyva', greatest(n.cena_mesicne - v_soucet, 0), 'zaplaceno', v_platba is not null);
end $$;
revoke all on function public.owner_platba_cast(uuid, text, numeric, date, text, text, boolean, text) from public, anon;
grant execute on function public.owner_platba_cast(uuid, text, numeric, date, text, text, boolean, text) to authenticated;
comment on function public.owner_platba_cast(uuid, text, numeric, date, text, text, boolean, text) is
  'Zápis části ruční platby za měsíc. Po dosažení ceny (nebo výslovném uzavření s důvodem) vznikne zaplacený měsíc v public.platby. Jen majitel aplikace.';

-- Zrušit chybně zapsanou část (jen dokud měsíc není uzavřený; pak oprava přes owner_oprav_platbu).
create or replace function public.owner_platba_cast_zrus(p_id uuid, p_duvod text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_cast public.platby_casti;
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_duvod, ''))) < 3 then raise exception 'Zrušení potřebuje důvod.' using errcode = '22023'; end if;
  select * into v_cast from public.platby_casti where id = p_id for update;
  if not found then raise exception 'Část platby neexistuje.' using errcode = 'P0002'; end if;
  if v_cast.zruseno_at is not null then return jsonb_build_object('ok', true, 'opakovani', true); end if;
  if v_cast.uzavreno_platba_id is not null then
    raise exception 'Měsíc je už zaplacený – opravte platbu měsíce s důvodem.' using errcode = '22023';
  end if;
  update public.platby_casti set zruseno_at = now(), zruseno_duvod = btrim(p_duvod) where id = p_id;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.owner_platba_cast_zrus(uuid, text) from public, anon;
grant execute on function public.owner_platba_cast_zrus(uuid, text) to authenticated;

-- Zrušená platba měsíce (oprava s důvodem nebo Původní evidence) zruší i části, ze kterých vznikla –
-- jinak by přijaté peníze visely u neexistující platby. Důvod se převezme z opravy.
create or replace function public._platby_casti_po_smazani() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.platby_casti
     set zruseno_at = now(),
         zruseno_duvod = left('Zrušena platba měsíce: ' || coalesce(nullif(current_setting('jobi.platba_duvod', true), ''), 'bez důvodu (Původní evidence)'), 500)
   where uzavreno_platba_id = old.id and zruseno_at is null;
  return null;
end $$;
drop trigger if exists platby_casti_po_smazani on public.platby;
create trigger platby_casti_po_smazani after delete on public.platby for each row execute function public._platby_casti_po_smazani();
