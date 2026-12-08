-- Owner 2.0, etapa 4 – auditovaná oprava ruční platby
-- ============================================================================
--
-- PROČ: ruční platba (public.platby, jeden řádek = zaplacený měsíc) se dnes
-- opravuje přepsáním nebo smazáním v Původní evidenci. Nezůstane po tom stopa:
-- kdo, kdy, z jaké částky na jakou a proč.
--
-- CO:
--   1) platby_audit – každá změna řádku public.platby (vložení, úprava, smazání)
--      s původními a novými hodnotami, autorem a důvodem. Zapisuje ji trigger,
--      takže se zachytí i opravy z Původní evidence a zrcadlení plateb faktur.
--   2) owner_oprav_platbu() – oprava s POVINNÝM důvodem v jedné transakci
--      (jen majitel aplikace). Zrcadlo platby faktury („Faktura …“) se tudy
--      neopravuje – to se řeší na faktuře (storno/opravný doklad).
--   Smazání přes RPC = „zrušení platby“: řádek zmizí (měsíc je znovu nezaplacený,
--   jak to dnes čtou všechny obrazovky), původní hodnoty zůstanou v auditu.
--
-- NEMĚNÍ: existující data v platby, práva Původní evidence, fakturaci, ceny.
--
-- ROLLBACK:
--   drop function if exists public.owner_oprav_platbu(uuid, text, numeric, date, text, text);
--   drop trigger if exists platby_audit on public.platby;
--   drop function if exists public._platby_audit();
--   drop table if exists public.platby_audit;

create table if not exists public.platby_audit (
  id bigint generated always as identity primary key,
  platba_id uuid not null,
  service_id uuid not null,
  obdobi text not null,
  akce text not null check (akce in ('vlozeni', 'uprava', 'smazani')),
  puvodni jsonb,
  nove jsonb,
  duvod text check (duvod is null or length(duvod) between 3 and 500),
  -- Idempotence opravy přes RPC: stejný klíč = stejná oprava (dvojklik, opakování po výpadku sítě).
  klic text check (klic is null or length(klic) between 8 and 100),
  zdroj text not null default 'tabulka' check (zdroj in ('tabulka', 'oprava', 'castecna')),
  kdo uuid,
  at timestamptz not null default now()
);
create index if not exists platby_audit_mesic on public.platby_audit (service_id, obdobi, at desc);
create unique index if not exists platby_audit_klic on public.platby_audit (klic) where klic is not null;
comment on table public.platby_audit is 'Historie změn ručních plateb (public.platby): kdo, kdy, původní a nové hodnoty, důvod. Jen čtení pro majitele aplikace.';

alter table public.platby_audit enable row level security;
drop policy if exists platby_audit_root on public.platby_audit;
create policy platby_audit_root on public.platby_audit for select to authenticated using (public.je_root_owner());
revoke all on public.platby_audit from anon, authenticated;
grant select on public.platby_audit to authenticated;

-- Důvod, klíč a zdroj předává RPC přes nastavení platné jen do konce transakce.
create or replace function public._platby_audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_duvod text := nullif(current_setting('jobi.platba_duvod', true), '');
  v_klic text := nullif(current_setting('jobi.platba_klic', true), '');
  v_zdroj text := coalesce(nullif(current_setting('jobi.platba_zdroj', true), ''), 'tabulka');
  v_r public.platby;
begin
  if tg_op = 'UPDATE' and to_jsonb(new) = to_jsonb(old) then return null; end if;
  v_r := case when tg_op = 'DELETE' then old else new end;
  insert into public.platby_audit (platba_id, service_id, obdobi, akce, puvodni, nove, duvod, klic, zdroj, kdo)
  values (v_r.id, v_r.service_id, v_r.obdobi,
          case tg_op when 'INSERT' then 'vlozeni' when 'UPDATE' then 'uprava' else 'smazani' end,
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end,
          v_duvod, v_klic, v_zdroj, auth.uid());
  -- Jeden klíč patří jedné změně; další změny v téže transakci (např. zrcadlo faktury) ho nedědí.
  perform set_config('jobi.platba_klic', '', true);
  return null;
end $$;
drop trigger if exists platby_audit on public.platby;
create trigger platby_audit after insert or update or delete on public.platby
  for each row execute function public._platby_audit();

-- Oprava s důvodem. p_castka null = zrušit platbu (měsíc bude nezaplacený).
create or replace function public.owner_oprav_platbu(
  p_service_id uuid, p_obdobi text, p_castka numeric, p_zaplaceno date, p_duvod text, p_klic text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_p public.platby;
  v_duvod text := btrim(coalesce(p_duvod, ''));
begin
  if not public.je_root_owner() then raise exception 'Jen majitel aplikace.' using errcode = '42501'; end if;
  if length(v_duvod) < 3 or length(v_duvod) > 500 then raise exception 'Oprava platby potřebuje důvod (3–500 znaků).' using errcode = '22023'; end if;
  if p_klic is null or length(p_klic) not between 8 and 100 then raise exception 'Chybí klíč opravy.' using errcode = '22023'; end if;
  if exists (select 1 from public.platby_audit where klic = p_klic) then
    return jsonb_build_object('ok', true, 'opakovani', true);
  end if;
  if p_castka is not null and (p_castka <= 0 or p_castka > 1000000 or round(p_castka, 2) <> p_castka) then
    raise exception 'Neplatná částka.' using errcode = '22023';
  end if;
  if p_zaplaceno is not null and p_zaplaceno > (now() at time zone 'Europe/Prague')::date then
    raise exception 'Datum platby nesmí být v budoucnu.' using errcode = '22023';
  end if;

  select * into v_p from public.platby where service_id = p_service_id and obdobi = p_obdobi for update;
  if not found then raise exception 'Platba za tento měsíc není zapsaná.' using errcode = 'P0002'; end if;
  if v_p.poznamka like 'Faktura %' then
    raise exception 'Platba pochází z faktury (%). Opravte ji na faktuře – storno nebo opravný doklad.', v_p.poznamka using errcode = '22023';
  end if;

  perform set_config('jobi.platba_duvod', v_duvod, true);
  perform set_config('jobi.platba_klic', p_klic, true);
  perform set_config('jobi.platba_zdroj', 'oprava', true);
  if p_castka is null then
    delete from public.platby where id = v_p.id;
  else
    update public.platby
       set castka = p_castka,
           zaplaceno_at = case when p_zaplaceno is null then zaplaceno_at
                               else (p_zaplaceno::timestamp + interval '12 hours') at time zone 'Europe/Prague' end
     where id = v_p.id;
  end if;
  perform set_config('jobi.platba_duvod', '', true);
  perform set_config('jobi.platba_zdroj', '', true);
  return jsonb_build_object('ok', true, 'zruseno', p_castka is null);
end $$;
revoke all on function public.owner_oprav_platbu(uuid, text, numeric, date, text, text) from public, anon;
grant execute on function public.owner_oprav_platbu(uuid, text, numeric, date, text, text) to authenticated;
comment on function public.owner_oprav_platbu(uuid, text, numeric, date, text, text) is
  'Oprava nebo zrušení ruční platby s povinným důvodem (audit v platby_audit). Jen majitel aplikace; platby z faktur ne.';
