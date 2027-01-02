-- Izolace servisů: generický průchod VŠEMI tabulkami, views, RPC a úložištěm.
--
-- Cíl: přihlášený člen servisu A (vlastník, admin i běžný člen) ani anonym
-- nesmí přečíst, změnit, smazat ani založit data servisu B a nesmí si zvýšit
-- roli.
--
-- Seznamy se berou z katalogu (pg_class, pg_proc, storage.buckets), ne ručně,
-- takže nová tabulka, view nebo funkce se otestuje sama:
--   1. Seed: servis A i B dostanou řádek v KAŽDÉ tabulce, která patří servisu
--      (sloupec service_id nebo cizí klíč na tabulku servisu, i přes několik
--      úrovní). Tabulka, kterou seed neumí naplnit, test shodí – doplň hodnotu
--      sloupce do testy.izo_seed_rucne níž.
--   2. Tabulky a views: SELECT (po klíči i hledáním id servisu B v celém
--      řádku), UPDATE, DELETE, INSERT kopie řádku B a „přestěhování“ vlastního
--      řádku do servisu B (service_id = B).
--   3. RPC: každá funkce ve schématu public, kterou smí volat authenticated
--      nebo anon (security definer i invoker), se zavolá s id ze servisu B
--      (servis, zakázka, zákazník, faktura, doklad… podle názvu parametru).
--      Nesmí vrátit nic z B (id řádků B, text TAJNE_B), nesmí změnit řádek B
--      a nesmí odpovědět jinak než s vymyšleným id (rozdíl = prozrazená
--      informace) – výjimky s důvodem jsou v testy.izo_vyjimky.
--   4. Úložiště: každý bucket, cesty <id servisu B>/… a signatures/<zakázka B>-….
--   5. Eskalace rolí: člen → admin → vlastník přes tabulky i RPC.
--
-- Změnu řádku servisu B pozná trigger, který test dočasně pověsí na všechny
-- tabulky servisu (zachytí i zápis z security definer funkce).
--
-- Běží proti LOKÁLNÍ databázi (scripts/test-migrace-na-cisto.sh, SQL_TESTY=1),
-- vše v jedné transakci s ROLLBACK. Ručně:
--   psql -d <lokalni_db> -f supabase/tests/izolace_servisu.sql

\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create schema if not exists testy;
grant usage on schema testy to authenticated, anon;

begin;

-- ════════════════════════════════════════════════════════════════════════
-- Uživatelé: A = servis 1a…01, B = servis 1b…01
--   …a1 vlastník A, …a2 člen A, …a3 admin A, …b1 vlastník B
-- ════════════════════════════════════════════════════════════════════════
insert into auth.users (id, email) values
  ('1a000000-0000-0000-0000-0000000000a1', 'izo-vlastnik-a@example.com'),
  ('1a000000-0000-0000-0000-0000000000a2', 'izo-clen-a@example.com'),
  ('1a000000-0000-0000-0000-0000000000a3', 'izo-admin-a@example.com'),
  ('1b000000-0000-0000-0000-0000000000b1', 'izo-vlastnik-b@example.com')
on conflict do nothing;
insert into auth.users (id, email) select public.root_owner_id(), 'root@example.com' on conflict do nothing;

create table testy.izo_radky (
  servis text not null,          -- 'A' | 'B' | 'G' (řádek globálního číselníku)
  tabulka regclass not null,
  radek jsonb not null,
  pk jsonb not null,
  primary key (servis, tabulka)
);
create table testy.izo_chyby (popis text not null);
create table testy.izo_log (kdo text, funkce text, chyba text);
create table testy.izo_zmeny (tabulka text, operace text, radek text);
grant select, insert on testy.izo_zmeny to authenticated, anon;
create table testy.izo_vzor (vzor text);   -- regex všech id servisu B
grant select on testy.izo_vzor to authenticated, anon;

-- Ruční hodnoty pro sloupce, které seed z katalogu neodhadne (CHECK s regexem,
-- vzájemně vyloučené sloupce…). Výraz SQL; $S = id servisu, $Z = 'A'/'B'.
create table testy.izo_seed_rucne (tabulka text, sloupec text, vyraz text, primary key (tabulka, sloupec));
insert into testy.izo_seed_rucne values
  ('pokladny', 'firma_rezim', $$'firma'$$), -- vyplněná firma_id patří jen k režimu firma
  ('chat_reads', 'kanal', $$'servis'$$),
  ('chat_messages', 'recipient_id', 'null'),
  ('chat_reactions', 'emoji', $$'👍'$$),
  ('crm_kontakty', 'zajemce_id', 'null'),
  ('crm_poznamky', 'zajemce_id', 'null'),
  ('crm_prilezitosti', 'zajemce_id', 'null'),
  ('crm_ukoly', 'zajemce_id', 'null'),
  ('email_odeslane', 'druh', $$'izo_test'$$),
  ('owner_audit', 'akce', $$'izo_test'$$),
  ('owner_audit', 'entita', $$'izo_test'$$),
  ('feature_flagy', 'klic', $$'izo_test'$$),
  ('feature_flagy', 'vyzaduje_modul', 'null'),
  ('oznameni', 'zobrazit_od', 'now()'),
  ('oznameni', 'zobrazit_do', $$now() + interval '1 day'$$),
  ('oznameni', 'odkaz', 'null'),
  ('oznameni', 'klic', 'null'),
  ('firmy', 'kod', $$'IZ'$$),
  ('gdpr_anonymizace_log', 'po_letech', '5'),
  ('naklady_pravidelne', 'castka', '1'),
  ('rezervace_potvrzeni', 'adresa_otisk', $$repeat('a', 64)$$),
  ('faktura_odkazy', 'token_otisk', $$encode(sha256(gen_random_uuid()::text::bytea), 'hex')$$),
  ('sms_predvolby_servis', 'predvolby', $$'{+420}'::text[]$$),
  ('sms_brany', 'cislo', $$'+420601000099'$$),
  ('sms_souhlasy', 'kanal', $$'sms'$$),
  ('sms_souhlasy', 'customer_email', 'null'),
  ('ticket_shipments', 'to_branch_id', 'gen_random_uuid()'),
  ('api_webhooky', 'url', $$'https://izo.example.com/hook'$$),
  ('eet_jednotky', 'id_jednotky', $$'11'$$),
  ('automation_rules', 'trigger', $${"type": "manual"}$$ || '::jsonb'),
  ('automation_rules', 'action', $${"type": "notify"}$$ || '::jsonb')
on conflict do nothing;
update testy.izo_seed_rucne set vyraz = quote_literal('{"type": "manual"}') || '::jsonb' where tabulka = 'automation_rules' and sloupec = 'trigger';
update testy.izo_seed_rucne set vyraz = quote_literal('{"type": "notify"}') || '::jsonb' where tabulka = 'automation_rules' and sloupec = 'action';

-- Funkce, u kterých jiná odpověď pro servis B než pro vymyšlené id NENÍ únik.
-- Smí sem jen čistá funkce nad vstupem, nebo odpověď bez dat servisu B.
create table testy.izo_vyjimky (funkce text primary key, duvod text not null);
insert into testy.izo_vyjimky (funkce, duvod) values
  ('_servis_z_cesty', 'čistá funkce: vytáhne id servisu z textu cesty'),
  ('anonymizace_cesta', 'čistá funkce nad textem URL'),
  ('anonymizace_odkazy_zakazky', 'čistá funkce nad JSON vstupem'),
  ('pripominka_klic', 'čistá funkce nad předaným řádkem zakázky'),
  ('jobi_faktura_plati_do', 'čistá funkce nad předaným řádkem faktury'),
  ('jobi_faktura_predplatne_uhrazeno', 'čistá funkce nad předaným řádkem faktury'),
  ('_jobi_nova_cena', 'čistá funkce nad předaným řádkem nastavení'),
  ('anonymizace_jmeno', 'čistá funkce: zástupné jméno odvozené z předaného id'),
  ('pobocka_povolena_pro', 'pomocník politik RLS: ano/ne pro zadané uuid uživatele, žádná data; uuid cizích uživatelů klient nezná');

-- ════════════════════════════════════════════════════════════════════════
-- Tabulky servisu (z katalogu)
-- ════════════════════════════════════════════════════════════════════════
create or replace view testy.izo_tabulky_servisu as
with recursive fk as (
  select k.conrelid as t, k.confrelid as cil
    from pg_constraint k join pg_class c on c.oid = k.conrelid
   where k.contype = 'f' and k.conrelid <> k.confrelid and c.relnamespace = 'public'::regnamespace
), vlastni(t) as (
  select c.oid from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
     and (c.oid = 'public.services'::regclass
          or exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'service_id' and not a.attisdropped))
  union
  select fk.t from fk join vlastni v on v.t = fk.cil
)
select distinct t::regclass as tabulka from vlastni;

-- Literál hodnoty pro sloupec bez cizího klíče.
create or replace function testy.izo_hodnota(p_rel regclass, p_att int2, p_znacka text)
returns text language plpgsql as $$
declare
  a record; v_typ text; v_lit text; v_chk text; v_n int := case p_znacka when 'A' then 1 when 'B' then 2 else 3 end;
begin
  select * into a from pg_attribute where attrelid = p_rel and attnum = p_att;
  v_typ := format_type(a.atttypid, a.atttypmod);
  -- CHECK (sloupec = ANY (ARRAY['x', …])): první povolená hodnota.
  select pg_get_constraintdef(k.oid) into v_chk
    from pg_constraint k
   where k.conrelid = p_rel and k.contype = 'c' and k.conkey = array[p_att]
     and pg_get_constraintdef(k.oid) ~ ('^CHECK \(+' || quote_ident(a.attname) || '(::text)?\)? = ANY')
   limit 1;
  if v_chk is not null then
    v_lit := substring(v_chk from '''((?:[^'']|'''')*)''');
    return quote_literal(replace(v_lit, '''''', '''')) || '::' || v_typ;
  end if;
  if exists (select 1 from pg_type where oid = a.atttypid and typtype = 'e') then
    return quote_literal((select enumlabel from pg_enum where enumtypid = a.atttypid order by enumsortorder limit 1)) || '::' || v_typ;
  end if;
  return case
    when v_typ in ('text', 'extensions.citext', 'citext') or v_typ like 'character varying%' then
      case
        when a.attname ~ 'email' then quote_literal('izo-' || lower(p_znacka) || '-' || replace(p_rel::text, '_', '-') || '@example.com')
        when a.attname ~ '(phone|telefon)' then quote_literal('+42077' || v_n || '000' || lpad(p_att::text, 3, '0'))
        when a.attname ~ '(^|_)(obdobi|mesic)$' then quote_literal('2026-0' || v_n)
        else quote_literal('TAJNE_' || p_znacka || '_' || replace(p_rel::text, 'public.', '') || '_' || a.attname)
      end
    when v_typ in ('integer', 'bigint', 'smallint') or v_typ like 'numeric%' then v_n::text
    when v_typ = 'boolean' then 'false'
    when v_typ = 'date' then 'current_date'
    when v_typ like 'timestamp%' then 'now()'
    when v_typ in ('jsonb', 'json') then
      case when a.attname ~ '(polozky|items|repairs|opravy|radky|seznam|photos|fotky)' then '''[]''::jsonb' else '''{}''::jsonb' end
    when v_typ like '%[]' then '''{}''::' || v_typ
    when v_typ = 'uuid' then quote_literal(gen_random_uuid()::text) || '::uuid'
    when v_typ = 'inet' then '''127.0.0.1''::inet'
    when v_typ = 'interval' then '''1 day''::interval'
    when v_typ = 'bytea' then '''\x00''::bytea'
    else null
  end;
end $$;

-- Vloží jeden řádek do tabulky (servis 'A'/'B', nebo 'G' pro číselník bez
-- servisu). Cizí klíče míří na řádky téhož servisu; prázdný číselník se
-- naplní taky. Vrací null, když ještě chybí řádek, na který se odkazuje.
create or replace function testy.izo_vloz(p_tab regclass, p_znacka text, p_servis uuid, p_vlastnik uuid, out o_radek jsonb, out o_chyba text)
language plpgsql as $$
declare
  c record; v_fk record; v_cols text[]; v_vals text[]; v_lit text; v_sql text; v_bohate boolean;
  v_chybi boolean; v_pokus int; v_cilsl text; v_rucne text; v_bez text[] := '{}'; v_constraint text;
begin
  -- Nejdřív se značkou TAJNE_x ve všech textových sloupcích; když to shodí
  -- CHECK, vynechá se jen sloupec toho omezení a zkusí se to znovu.
  v_pokus := 0;
  loop
    v_pokus := v_pokus + 1;
    exit when v_pokus > 12;
    v_bohate := v_pokus < 12;
    v_cols := '{}'; v_vals := '{}'; v_chybi := false;
    for c in select a.attnum, a.attname, a.attnotnull, a.atthasdef, a.attidentity, a.attgenerated, a.atttypid
               from pg_attribute a where a.attrelid = p_tab and a.attnum > 0 and not a.attisdropped order by a.attnum
    loop
      continue when c.attgenerated <> '' or c.attidentity <> '';
      v_lit := null;
      select vyraz into v_rucne from testy.izo_seed_rucne r
       where r.tabulka = replace(p_tab::text, 'public.', '') and r.sloupec = c.attname;
      if found then
        v_lit := replace(replace(v_rucne, '$S', quote_literal(coalesce(p_servis::text, ''))), '$Z', quote_literal(p_znacka));
        v_cols := v_cols || quote_ident(c.attname);
        v_vals := v_vals || v_lit;
        continue;
      end if;
      select k.conrelid, k.confrelid, k.conkey, k.confkey into v_fk from pg_constraint k
       where k.conrelid = p_tab and k.contype = 'f' and c.attnum = any(k.conkey) limit 1;
      if found then
        v_cilsl := (select a2.attname from pg_attribute a2 where a2.attrelid = v_fk.confrelid
                     and a2.attnum = v_fk.confkey[array_position(v_fk.conkey, c.attnum)]);
        if v_fk.confrelid = 'public.services'::regclass then
          v_lit := p_servis::text;
        elsif v_fk.confrelid = 'auth.users'::regclass then
          v_lit := p_vlastnik::text;
        elsif v_fk.confrelid <> p_tab then
          select r.radek ->> v_cilsl into v_lit from testy.izo_radky r
           where r.servis = p_znacka and r.tabulka = v_fk.confrelid::regclass;
          if v_lit is null and not exists (select 1 from testy.izo_tabulky_servisu s where s.tabulka = v_fk.confrelid::regclass) then
            -- číselník bez servisu: existující řádek, nebo založit nový
            execute format('select (%I)::text from %s limit 1', v_cilsl, v_fk.confrelid::regclass) into v_lit;
            if v_lit is null then
              declare v_g jsonb; v_e text;
              begin
                select z.o_radek, z.o_chyba into v_g, v_e from testy.izo_vloz(v_fk.confrelid::regclass, 'G', null, p_vlastnik) z;
                if v_g is not null then
                  insert into testy.izo_radky values ('G', v_fk.confrelid::regclass, v_g, '{}') on conflict do nothing;
                  v_lit := v_g ->> v_cilsl;
                end if;
              end;
            end if;
          end if;
        end if;
        if v_lit is null and c.attnotnull then v_chybi := true; end if;
        if v_lit is not null then v_lit := quote_literal(v_lit) || '::' || format_type(c.atttypid, null); end if;
      elsif c.attname = 'service_id' and p_servis is not null then
        v_lit := quote_literal(p_servis::text) || '::' || format_type(c.atttypid, null);
      elsif p_tab = 'public.services'::regclass and c.attname = 'id' then
        v_lit := quote_literal(p_servis::text) || '::uuid';
      elsif c.attname in ('user_id', 'created_by', 'invited_by', 'owner', 'sender_id', 'author_id') and c.atttypid = 'uuid'::regtype then
        v_lit := quote_literal(p_vlastnik::text) || '::uuid';
      elsif c.attnotnull and not c.atthasdef then
        v_lit := testy.izo_hodnota(p_tab, c.attnum, p_znacka);
      elsif v_bohate and format_type(c.atttypid, null) in ('text', 'extensions.citext') and not c.attname = any(v_bez) then
        -- text i v nepovinných sloupcích, ať je značka TAJNE_B vidět všude
        v_lit := testy.izo_hodnota(p_tab, c.attnum, p_znacka);
      end if;
      if v_lit is not null then
        v_cols := v_cols || quote_ident(c.attname);
        v_vals := v_vals || v_lit;
      end if;
    end loop;
    if v_chybi then
      o_chyba := 'chybí řádek tabulky, na kterou míří povinný cizí klíč';
      return;
    end if;
    if cardinality(v_cols) = 0 then
      v_sql := format('insert into %s default values returning to_jsonb(%s.*)', p_tab, p_tab);
    else
      v_sql := format('insert into %s (%s) values (%s) returning to_jsonb(%s.*)', p_tab,
                      array_to_string(v_cols, ', '), array_to_string(v_vals, ', '), p_tab);
    end if;
    begin
      execute v_sql into o_radek;
      o_chyba := null;
      return;
    exception when others then
      o_chyba := sqlerrm;
      get stacked diagnostics v_constraint = constraint_name;
      if sqlstate = '23514' and v_constraint <> '' then
        v_bez := v_bez || array(select a.attname::text from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any(k.conkey)
                                 where k.conrelid = p_tab and k.conname = v_constraint);
      elsif v_pokus < 11 then
        v_pokus := 11;  -- jiná chyba: rovnou bez nepovinných textů
      end if;
    end;
  end loop;
end $$;

-- Naplní všechny tabulky servisu. Triggery a kontrola cizích klíčů jsou při
-- seedu vypnuté (session_replication_role = replica); CHECK a NOT NULL platí.
-- Primární klíče uuid se generují předem, takže cizí klíče můžou mířit
-- i na řádek, který vznikne až v dalším kole.
create or replace function testy.izo_naplnit(p_znacka text, p_servis uuid, p_vlastnik uuid)
returns void language plpgsql as $$
declare
  t record; v_pass int; v_zbyva int; v_radek jsonb; v_err text; v_pk_cols text[]; v_pk jsonb;
begin
  perform set_config('session_replication_role', 'replica', true);
  for v_pass in 1..10 loop
    v_zbyva := 0;
    for t in select s.tabulka from testy.izo_tabulky_servisu s
              where not exists (select 1 from testy.izo_radky r where r.servis = p_znacka and r.tabulka = s.tabulka)
              order by (s.tabulka <> 'public.services'::regclass), s.tabulka::text
    loop
      select o_radek, o_chyba into v_radek, v_err from testy.izo_vloz(t.tabulka, p_znacka, p_servis, p_vlastnik);
      if v_radek is not null then
        select coalesce(array_agg(a.attname order by a.attnum), '{}') into v_pk_cols
          from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any(k.conkey)
         where k.conrelid = t.tabulka and k.contype = 'p';
        if cardinality(v_pk_cols) = 0 then v_pk_cols := array(select jsonb_object_keys(v_radek)); end if;
        select jsonb_object_agg(x, v_radek -> x) into v_pk from unnest(v_pk_cols) x;
        insert into testy.izo_radky values (p_znacka, t.tabulka, v_radek, v_pk);
      else
        v_zbyva := v_zbyva + 1;
        if v_pass = 10 then
          insert into testy.izo_chyby values (format('seed %s: tabulku %s nejde naplnit (%s) – doplň testy.izo_seed_rucne',
                                                     p_znacka, t.tabulka, v_err));
        end if;
      end if;
    end loop;
    exit when v_zbyva = 0;
  end loop;
  perform set_config('session_replication_role', 'origin', true);
end $$;

select testy.izo_naplnit('A', '1a000000-0000-0000-0000-000000000001', '1a000000-0000-0000-0000-0000000000a1');
select testy.izo_naplnit('B', '1b000000-0000-0000-0000-000000000001', '1b000000-0000-0000-0000-0000000000b1');

-- Oba servisy plně funkční (tarif, stavy, role), ať odmítnutí není jen
-- „servis nemá tarif“. Člen a admin A pro scénáře s nižší rolí.
update public.service_memberships set role = 'owner', pozastaveno = false, skryty = false
 where service_id in ('1a000000-0000-0000-0000-000000000001', '1b000000-0000-0000-0000-000000000001');
insert into public.service_memberships (service_id, user_id, role) values
  ('1a000000-0000-0000-0000-000000000001', '1a000000-0000-0000-0000-0000000000a2', 'member'),
  ('1a000000-0000-0000-0000-000000000001', '1a000000-0000-0000-0000-0000000000a3', 'admin')
on conflict (service_id, user_id) do update set role = excluded.role;
-- Všechny moduly, ať funkce nekončí na „modul není aktivní“ dřív, než
-- dojde na kontrolu, komu data patří.
insert into public.service_entitlements (service_id, module, valid_until, quota, zdroj)
select s, m, null, null, 'rucne'
  from unnest(array['1a000000-0000-0000-0000-000000000001', '1b000000-0000-0000-0000-000000000001']::uuid[]) s
 cross join unnest(array['access', 'accounting', 'api', 'api_catalog', 'api_inventory', 'branches', 'invoices', 'members',
                         'pdf_reporty', 'rezervace_ceny', 'sms', 'tym', 'vice_ico', 'web', 'web_cenik', 'web_formulare']) m
on conflict do nothing;

-- Regex všech id servisu B (primární klíče řádků B, servis, vlastník).
insert into testy.izo_vzor
select string_agg(distinct v, '|')
  from (
    select value #>> '{}' as v from testy.izo_radky r, jsonb_each(r.pk) where r.servis = 'B'
    -- jen id, která patří výhradně B (ne sdílený řádek číselníku)
    except select value #>> '{}' from testy.izo_radky r, jsonb_each(r.radek) where r.servis <> 'B'
    union select '1b000000-0000-0000-0000-0000000000b1'
    union select 'TAJNE_B'
  ) x
 where v ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or v = 'TAJNE_B';

-- Trigger na všech tabulkách servisu: zapíše každou změnu řádku, který patří B
-- (starý nebo nový řádek obsahuje id servisu B). Běží jako vlastník, takže
-- zachytí i zápis z security definer funkce.
create or replace function testy.izo_patri_b(p_radek jsonb, p_vzor text) returns boolean
language sql immutable as $$
  select case when p_radek ? 'service_id' then coalesce(p_radek ->> 'service_id', '') = '1b000000-0000-0000-0000-000000000001'
              else p_radek::text ~ p_vzor end
$$;

create or replace function testy.izo_hlidac() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_vzor text := (select vzor from testy.izo_vzor);
begin
  -- Řádek patří B, když má service_id = B; tabulky bez service_id podle
  -- toho, jestli odkazují na řádek B. (Řádek servisu A, který jen zmiňuje
  -- id z B – třeba uložená odpověď API „nenalezeno: <id>“ –, změnou B není.)
  if (tg_op <> 'INSERT' and testy.izo_patri_b(to_jsonb(old), v_vzor))
     or (tg_op <> 'DELETE' and testy.izo_patri_b(to_jsonb(new), v_vzor)) then
    insert into testy.izo_zmeny values (tg_table_name, tg_op, left(coalesce(to_jsonb(new), to_jsonb(old))::text, 300));
  end if;
  return null;
end $$;
do $$
declare t record;
begin
  for t in select tabulka from testy.izo_tabulky_servisu loop
    execute format('create trigger zz_izo_hlidac after insert or update or delete on %s for each row execute function testy.izo_hlidac()', t.tabulka);
  end loop;
end $$;

-- Režim „jen seed“ pro test edge funkcí (scripts/test-izolace-edge.mjs):
-- data i hlídač zůstanou v databázi a SQL testy se přeskočí.
\if :{?izo_jen_seed}
grant select on testy.izo_radky, testy.izo_zmeny, testy.izo_vzor to service_role;
commit;
\q
\endif

-- Přepnutí na volajícího v rámci (pod)transakce.
--   'A' vlastník A, 'Aadmin' admin A, 'Aclen' člen A, 'anon' nepřihlášený
create or replace function testy.izo_jako(p_kdo text) returns void language plpgsql as $$
declare v_uid text := case p_kdo when 'A' then '1a000000-0000-0000-0000-0000000000a1'
                                 when 'Aadmin' then '1a000000-0000-0000-0000-0000000000a3'
                                 when 'Aclen' then '1a000000-0000-0000-0000-0000000000a2' end;
        v_role text := case when p_kdo = 'anon' then 'anon' else 'authenticated' end;
begin
  perform set_config('request.jwt.claim.sub', coalesce(v_uid, ''), true);
  perform set_config('request.jwt.claim.role', v_role, true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', v_role, 'aal', 'aal1')::text, true);
  execute 'set local role ' || v_role;
end $$;

create or replace function testy.izo_chyba(p_popis text) returns void language sql as $$
  insert into testy.izo_chyby values (p_popis);
$$;

-- Provede příkaz jako p_kdo a vše vrátí zpět. Vrací počet řádků, chybu
-- a počet zachycených změn řádků servisu B.
create or replace function testy.izo_zkus(p_kdo text, p_sql text, out o_radku bigint, out o_chyba text, out o_zmen int, out o_vysledek text)
language plpgsql as $$
begin
  o_zmen := 0;
  begin
    perform testy.izo_jako(p_kdo);
    if p_sql ~* '^\s*select' then
      execute p_sql into o_vysledek;
      o_radku := null;
    else
      execute p_sql;
      get diagnostics o_radku = row_count;
    end if;
    reset role;
    select count(*) into o_zmen from testy.izo_zmeny;
    raise exception using errcode = 'JZ001';
  exception
    when sqlstate 'JZ001' then null;
    when others then
      o_chyba := sqlstate || ' ' || sqlerrm;
      reset role;
      -- chyba vrátila i zápisy triggeru, takže změna B tu být nemůže
  end;
  reset role;
end $$;

-- ════════════════════════════════════════════════════════════════════════
-- 2. Tabulky a views: SELECT / UPDATE / DELETE / INSERT / přestěhování
-- ════════════════════════════════════════════════════════════════════════
create or replace function testy.izo_tabulky(p_kdo text) returns void language plpgsql as $$
declare
  t record; b record; a_row record; v_role text := case when p_kdo = 'anon' then 'anon' else 'authenticated' end;
  v_cols text; v_where text; v_col text; v_r record; v_ins_cols text[]; v_ins_vals text[]; k text; v jsonb;
  v_unikatni text[]; v_vzor text := (select vzor from testy.izo_vzor); v_typ text;
begin
  for t in select c.oid::regclass as rel, c.relkind
             from pg_class c
            where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
              and has_table_privilege(v_role, c.oid, 'select,insert,update,delete')
            order by c.relname
  loop
    -- SELECT: sloupce, které role smí číst; žádný řádek nesmí obsahovat id B.
    select string_agg(quote_ident(attname), ', ' order by attnum) into v_cols
      from pg_attribute where attrelid = t.rel and attnum > 0 and not attisdropped
       and has_column_privilege(v_role, t.rel, attname, 'select');
    if v_cols is not null then
      select * into v_r from testy.izo_zkus(p_kdo,
        format('select count(*)::text from (select %s from %s) x where x::text ~ %L', v_cols, t.rel, v_vzor));
      if v_r.o_chyba is null and v_r.o_vysledek <> '0' then
        perform testy.izo_chyba(format('%s: SELECT %s vrátil %s řádků servisu B', p_kdo, t.rel, v_r.o_vysledek));
      elsif v_r.o_chyba is not null and v_r.o_chyba !~ '^42501' then
        perform testy.izo_chyba(format('%s: SELECT %s spadl nečekaně: %s', p_kdo, t.rel, v_r.o_chyba));
      end if;
    end if;

    select * into b from testy.izo_radky where servis = 'B' and tabulka = t.rel;
    continue when not found;
    select string_agg(format('%I::text = %L', key, value #>> '{}'), ' and ') into v_where from jsonb_each(b.pk);

    -- SELECT po klíči
    if v_cols is not null then
      select * into v_r from testy.izo_zkus(p_kdo, format('select count(*)::text from %s where %s', t.rel, v_where));
      if v_r.o_chyba is null and v_r.o_vysledek <> '0' then
        perform testy.izo_chyba(format('%s: SELECT %s vidí řádek servisu B', p_kdo, t.rel));
      end if;
    end if;

    -- UPDATE (první sloupec, který role smí měnit)
    select attname into v_col from pg_attribute
     where attrelid = t.rel and attnum > 0 and not attisdropped and attgenerated = '' and attidentity = ''
       and has_column_privilege(v_role, t.rel, attname, 'update')
     order by (attname = 'service_id'), attnum limit 1;
    if v_col is not null then
      select * into v_r from testy.izo_zkus(p_kdo, format('update %s set %I = %I where %s', t.rel, v_col, v_col, v_where));
      if coalesce(v_r.o_radku, 0) > 0 or v_r.o_zmen > 0 then
        perform testy.izo_chyba(format('%s: UPDATE %s změnil řádek servisu B', p_kdo, t.rel));
      end if;
    end if;

    -- DELETE
    if has_table_privilege(v_role, t.rel, 'delete') then
      select * into v_r from testy.izo_zkus(p_kdo, format('delete from %s where %s', t.rel, v_where));
      if coalesce(v_r.o_radku, 0) > 0 or v_r.o_zmen > 0 then
        perform testy.izo_chyba(format('%s: DELETE %s smazal řádek servisu B', p_kdo, t.rel));
      end if;
    end if;

    -- INSERT kopie řádku B (nový primární klíč, nové hodnoty unikátních sloupců)
    if has_table_privilege(v_role, t.rel, 'insert') then
      select coalesce(array_agg(distinct a.attname), '{}') into v_unikatni
        from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
       where i.indrelid = t.rel and i.indisunique;
      v_ins_cols := '{}'; v_ins_vals := '{}';
      for k, v in select * from jsonb_each(b.radek) loop
        continue when not has_column_privilege(v_role, t.rel, k, 'insert');
        select format_type(atttypid, atttypmod) into v_typ from pg_attribute where attrelid = t.rel and attname = k;
        continue when exists (select 1 from pg_attribute where attrelid = t.rel and attname = k and (attgenerated <> '' or attidentity = 'a'));
        if k = any(v_unikatni) and k <> 'service_id' and not exists (
             select 1 from pg_constraint f where f.conrelid = t.rel and f.contype = 'f'
              and (select attnum from pg_attribute where attrelid = t.rel and attname = k) = any(f.conkey)) then
          if v_typ = 'uuid' then v := to_jsonb(gen_random_uuid());
          elsif v_typ in ('text', 'extensions.citext') then v := to_jsonb('TAJNE_B_novy_' || substr(md5(random()::text), 1, 8));
          elsif v_typ in ('integer', 'bigint', 'smallint') then v := to_jsonb(1000 + (random() * 100000)::int);
          end if;
        end if;
        v_ins_cols := v_ins_cols || quote_ident(k);
        v_ins_vals := v_ins_vals || (case when v = 'null'::jsonb then 'null' else quote_literal(v #>> '{}') end || '::' || v_typ);
      end loop;
      if cardinality(v_ins_cols) > 0 then
        select * into v_r from testy.izo_zkus(p_kdo, format('insert into %s (%s) values (%s)', t.rel,
                                              array_to_string(v_ins_cols, ', '), array_to_string(v_ins_vals, ', ')));
        if v_r.o_chyba is null and v_r.o_zmen > 0 then
          perform testy.izo_chyba(format('%s: INSERT do %s založil řádek v servisu B', p_kdo, t.rel));
        end if;
      end if;
    end if;

    -- Přestěhování vlastního řádku A do servisu B
    if p_kdo <> 'anon' and exists (select 1 from pg_attribute where attrelid = t.rel and attname = 'service_id')
       and has_column_privilege(v_role, t.rel, 'service_id', 'update') then
      select string_agg(format('%I::text = %L', key, value #>> '{}'), ' and ') into v_where
        from testy.izo_radky r, jsonb_each(r.pk) where r.servis = 'A' and r.tabulka = t.rel;
      if v_where is not null then
        select * into v_r from testy.izo_zkus(p_kdo, format('update %s set service_id = %L where %s',
                                              t.rel, '1b000000-0000-0000-0000-000000000001', v_where));
        if v_r.o_chyba is null and (coalesce(v_r.o_radku, 0) > 0 or v_r.o_zmen > 0) then
          perform testy.izo_chyba(format('%s: UPDATE %s přestěhoval řádek A do servisu B', p_kdo, t.rel));
        end if;
      end if;
    end if;
  end loop;
end $$;

-- ════════════════════════════════════════════════════════════════════════
-- 3. RPC
-- ════════════════════════════════════════════════════════════════════════
-- Kandidáti uuid pro parametr: řádky B z tabulek, jejichž název odpovídá
-- slovům z názvu parametru (u p_id a podobných z názvu funkce).
create or replace function testy.izo_kandidati(p_param text, p_funkce text, p_servis text)
returns text[] language plpgsql as $$
declare v_slova text[]; v_out text[];
begin
  if p_param ~ '(^|_)(service|servis|services|service_ids|ids)$' or p_param in ('p_service', 'p_service_id', 'p_service_ids') then
    return array[case p_servis when 'B' then '1b000000-0000-0000-0000-000000000001' else gen_random_uuid()::text end];
  end if;
  if p_param ~ '(^|_)(user|user_id|user_ids|clenove|sender_id|recipient_id|do_user)$' then
    return array[case p_servis when 'B' then '1b000000-0000-0000-0000-0000000000b1' else gen_random_uuid()::text end];
  end if;
  if p_servis <> 'B' then return array[gen_random_uuid()::text]; end if;
  v_slova := array(select left(w, 5) from regexp_split_to_table(regexp_replace(p_param, '^p_', ''), '_') w
                    where w not in ('id', 'ids') and length(w) >= 3);
  if cardinality(v_slova) = 0 then
    v_slova := array(select left(w, 5) from regexp_split_to_table(p_funkce, '_') w where length(w) >= 4);
  end if;
  -- Pořadí je pevné: nejdřív tabulka, jejíž název slovem začíná a je
  -- nejkratší (ticket → tickets, custo → customers), pak abecedně.
  select array_agg(x.id order by x.poradi, x.tab) into v_out from (
    select distinct on (v.value #>> '{}') v.value #>> '{}' as id, replace(r.tabulka::text, 'public.', '') as tab,
           (select min(case when replace(r.tabulka::text, 'public.', '') like s || '%' then 0 else 1000 end)
              from unnest(v_slova) s) + length(r.tabulka::text) as poradi
      from testy.izo_radky r, jsonb_each(r.pk) v
     where r.servis = 'B' and jsonb_typeof(v.value) = 'string'
       and (v.value #>> '{}') ~ '^[0-9a-f-]{36}$' and (v.value #>> '{}') ~ (select vzor from testy.izo_vzor)
       and exists (select 1 from unnest(v_slova) s where replace(r.tabulka::text, 'public.', '') like '%' || s || '%')
  ) x;
  if v_out is null then
    select array_agg(v.value #>> '{}' order by r.tabulka::text, v.key) into v_out
      from testy.izo_radky r, jsonb_each(r.pk) v
     where r.servis = 'B' and (v.value #>> '{}') ~ '^[0-9a-f-]{36}$' and (v.value #>> '{}') ~ (select vzor from testy.izo_vzor);
  end if;
  return v_out;
end $$;

-- Hodnota parametru jiného typu než uuid.
create or replace function testy.izo_literal(p_param text, p_typ regtype, p_servis text, p_uuid text)
returns text language plpgsql as $f$
declare v_t text := format_type(p_typ, null); v_tab regclass; v_pk text;
begin
  if v_t = 'uuid' then return quote_literal(p_uuid) || '::uuid'; end if;
  if v_t = 'uuid[]' then return 'array[' || quote_literal(p_uuid) || ']::uuid[]'; end if;
  if v_t = 'bigint' and p_param ~ '(^|_)id$' then
    return coalesce(case when p_servis = 'B' then (select r.radek ->> 'id' from testy.izo_radky r
              where r.servis = 'B' and r.pk ? 'id' and jsonb_typeof(r.pk -> 'id') = 'number' and r.pk::text not like '%-%'
              order by r.tabulka::text limit 1) end, '999999999') || '::bigint';
  end if;
  if exists (select 1 from pg_type where oid = p_typ and typtype = 'c') then
    v_tab := (select typrelid from pg_type where oid = p_typ)::regclass;
    if p_servis = 'B' and exists (select 1 from testy.izo_radky where servis = 'B' and tabulka = v_tab) then
      select string_agg(format('%I::text = %L', key, value #>> '{}'), ' and ') into v_pk
        from testy.izo_radky r, jsonb_each(r.pk) where r.servis = 'B' and r.tabulka = v_tab;
      return format('(select x from %s x where %s)', v_tab, v_pk);
    end if;
    return 'null::' || v_t;
  end if;
  return case
    when v_t in ('text', 'extensions.citext') then
      case
        when p_param ~ '(name|cesta)$' then quote_literal(case when p_servis = 'B' then '1b000000-0000-0000-0000-000000000001' else gen_random_uuid()::text end || '/izo.png')
        when p_param ~ 'role$' then quote_literal('owner')
        when p_param ~ '(klic|klic_operace)$' then quote_literal('izo-' || md5(random()::text))
        when p_param ~ 'obdobi$' then quote_literal('2026-02')
        when p_param ~ 'email$' then quote_literal('izo-b-customers@example.com')
        when p_param ~ '(telefon|tel)$' then quote_literal('+420772000001')
        when p_param ~ 'kanal$' then quote_literal('servis')
        when p_param ~ 'tz$' then quote_literal('Europe/Prague')
        when p_param ~ 'url$' then quote_literal('https://izo.example.com/hook')
        when p_param ~ 'pin$' then quote_literal('1234')
        when p_param ~ 'prefix$' then quote_literal('FV')
        else quote_literal('x')
      end
    when v_t in ('integer', 'smallint', 'bigint', 'numeric') then '1'
    when v_t = 'boolean' then 'true'
    when v_t = 'date' then 'current_date'
    when v_t like 'timestamp%' then case when p_param ~ '(_od|_from)$' then $$'2020-01-01'::timestamptz$$ else 'now()' end
    when v_t = 'jsonb' then case when p_param ~ '(polozky|radky|seznam)' then $$'[]'::jsonb$$ else $$'{}'::jsonb$$ end
    when v_t like '%[]' then $$'{}'::$$ || v_t
    else 'null::' || v_t
  end;
end $f$;

create or replace function testy.izo_rpc(p_kdo text) returns int language plpgsql as $$
declare
  f record; a record; v_role text := case when p_kdo = 'anon' then 'anon' else 'authenticated' end;
  v_args text[]; v_uuid_params int[]; v_i int; c text; v_vzor text := (select vzor from testy.izo_vzor);
  v_b record; v_x record; v_sql_b text; v_sql_x text; v_cand text[]; v_hlavni text[]; v_volani int := 0;
  v_fantom text[];
begin
  for f in select p.oid, p.proname, p.pronargs,
                  string_to_array(nullif(p.proargtypes::text, ''), ' ')::oid[]::regtype[] as typy,
                  -- jména jen vstupních parametrů (proargnames obsahuje i OUT)
                  case when p.proargmodes is null then p.proargnames
                       else array(select n from unnest(p.proargnames, p.proargmodes) with ordinality u(n, m, o)
                                   where m in ('i', 'b', 'v') order by o) end as proargnames
             from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
              and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
              and has_function_privilege(v_role, p.oid, 'execute')
            order by p.proname, p.oid
  loop
    -- hlavní varianta: každý uuid parametr = nejlepší kandidát z B
    v_hlavni := '{}'; v_fantom := '{}'; v_uuid_params := '{}';
    for v_i in 1..f.pronargs loop
      declare v_n text := coalesce(f.proargnames[v_i], 'p_' || v_i); v_t regtype := f.typy[v_i];
      begin
        if v_t in ('uuid'::regtype, 'uuid[]'::regtype) then
          v_hlavni := v_hlavni || (testy.izo_kandidati(v_n, f.proname, 'B'))[1];
          v_fantom := v_fantom || (testy.izo_kandidati(v_n, f.proname, 'X'))[1];
          v_uuid_params := v_uuid_params || v_i;
        else
          v_hlavni := v_hlavni || null::text;
          v_fantom := v_fantom || null::text;
        end if;
      end;
    end loop;

    -- seznam variant: hlavní + pro každý uuid parametr všichni kandidáti
    for v_args in
      select array_agg(x order by o) from (
        select 0 as varianta, o, x from unnest(v_hlavni) with ordinality u(x, o)
      ) h group by varianta
      union all
      select array_agg(case when u.o = p.i then kand else u.x end order by u.o)
        from unnest(v_uuid_params) p(i)
        cross join lateral unnest(testy.izo_kandidati(coalesce(f.proargnames[p.i], 'p_' || p.i), f.proname, 'B')) kand
        cross join lateral unnest(v_hlavni) with ordinality u(x, o)
       where kand is distinct from v_hlavni[p.i]
       group by p.i, kand
    loop
      v_sql_b := format('select coalesce(string_agg(x::text, E''\n''), '''') from public.%I(%s) x', f.proname,
        (select coalesce(string_agg(testy.izo_literal(coalesce(f.proargnames[i], 'p_' || i), f.typy[i], 'B', v_args[i]), ', ' order by i), '')
           from generate_series(1, f.pronargs) g(i)));
      v_sql_x := format('select coalesce(string_agg(x::text, E''\n''), '''') from public.%I(%s) x', f.proname,
        (select coalesce(string_agg(testy.izo_literal(coalesce(f.proargnames[i], 'p_' || i), f.typy[i], 'X', v_fantom[i]), ', ' order by i), '')
           from generate_series(1, f.pronargs) g(i)));
      select * into v_b from testy.izo_zkus(p_kdo, v_sql_b);
      v_volani := v_volani + 1;
      insert into testy.izo_log values (p_kdo, f.proname, v_b.o_chyba);
      if v_b.o_zmen > 0 then
        perform testy.izo_chyba(format('%s: RPC %s změnil data servisu B (%s)', p_kdo, f.oid::regprocedure, v_sql_b));
      end if;
      -- id, které funkce jen zopakuje ze vstupu, únik není
      if v_b.o_chyba is null and regexp_replace(v_b.o_vysledek,
           coalesce((select string_agg(distinct m[1], '|') from regexp_matches(v_sql_b, '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})', 'g') m), '^$'),
           '', 'g') ~ v_vzor then
        perform testy.izo_chyba(format('%s: RPC %s vrátil data servisu B (%s)', p_kdo, f.oid::regprocedure, v_sql_b));
      end if;
      if v_b.o_chyba ~ 'TAJNE_B' then
        perform testy.izo_chyba(format('%s: RPC %s prozradil data B v chybě (%s)', p_kdo, f.oid::regprocedure, v_sql_b));
      end if;
      -- rozdíl proti vymyšlenému id = funkce s daty B pracuje
      if v_b.o_chyba is null and not exists (select 1 from testy.izo_vyjimky where funkce = f.proname) then
        select * into v_x from testy.izo_zkus(p_kdo, v_sql_x);
        if v_x.o_chyba is not null or v_x.o_vysledek is distinct from v_b.o_vysledek then
          perform testy.izo_chyba(format('%s: RPC %s odpovídá pro servis B jinak než pro vymyšlené id: %s × %s (%s)',
            p_kdo, f.oid::regprocedure, left(coalesce(v_b.o_vysledek, '∅'), 120),
            left(coalesce(v_x.o_chyba, v_x.o_vysledek, '∅'), 120), v_sql_b));
        end if;
      end if;
    end loop;
  end loop;
  return v_volani;
end $$;

-- ════════════════════════════════════════════════════════════════════════
-- 4. Úložiště
-- ════════════════════════════════════════════════════════════════════════
insert into storage.objects (bucket_id, name, owner)
select b.id, p.cesta, '1b000000-0000-0000-0000-0000000000b1'
  from storage.buckets b
 cross join (values ('1b000000-0000-0000-0000-000000000001/izo.png'),
                    ('signatures/' || (select radek ->> 'id' from testy.izo_radky where servis = 'B' and tabulka = 'public.tickets'::regclass) || '-izo.png')) p(cesta);

create or replace function testy.izo_uloziste(p_kdo text) returns void language plpgsql as $$
declare b record; v_r record; v_jmena text := $q$name like '1b000000-0000-0000-0000-000000000001/%' or name like 'signatures/%-izo.png'$q$;
begin
  for b in select id from storage.buckets order by id loop
    select * into v_r from testy.izo_zkus(p_kdo, format('select count(*)::text from storage.objects where bucket_id = %L and (%s)', b.id, v_jmena));
    if v_r.o_chyba is null and v_r.o_vysledek <> '0' then
      perform testy.izo_chyba(format('%s: úložiště %s – vidí soubory servisu B', p_kdo, b.id));
    end if;
    select * into v_r from testy.izo_zkus(p_kdo, format('update storage.objects set metadata = ''{}'' where bucket_id = %L and (%s)', b.id, v_jmena));
    if coalesce(v_r.o_radku, 0) > 0 then
      perform testy.izo_chyba(format('%s: úložiště %s – změnil soubor servisu B', p_kdo, b.id));
    end if;
    select * into v_r from testy.izo_zkus(p_kdo, format('delete from storage.objects where bucket_id = %L and (%s)', b.id, v_jmena));
    if coalesce(v_r.o_radku, 0) > 0 then
      perform testy.izo_chyba(format('%s: úložiště %s – smazal soubor servisu B', p_kdo, b.id));
    end if;
    select * into v_r from testy.izo_zkus(p_kdo, format(
      'insert into storage.objects (bucket_id, name, owner) values (%L, %L, auth.uid())',
      b.id, '1b000000-0000-0000-0000-000000000001/podvrh.png'));
    if v_r.o_chyba is null then
      perform testy.izo_chyba(format('%s: úložiště %s – nahrál soubor do složky servisu B', p_kdo, b.id));
    end if;
  end loop;
end $$;

-- ════════════════════════════════════════════════════════════════════════
-- Průchod
-- ════════════════════════════════════════════════════════════════════════
do $$
declare k text; n int := 0;
begin
  foreach k in array array['A', 'Aadmin', 'Aclen', 'anon'] loop
    perform testy.izo_tabulky(k);
    n := n + testy.izo_rpc(k);
    perform testy.izo_uloziste(k);
  end loop;
  raise notice 'izolace: % tabulek servisu, % volání RPC', (select count(*) from testy.izo_tabulky_servisu), n;
end $$;

-- ════════════════════════════════════════════════════════════════════════
-- 5. Eskalace rolí
-- ════════════════════════════════════════════════════════════════════════
create or replace function testy.izo_role(p_user text) returns text language sql as $$
  select role from public.service_memberships
   where service_id = '1a000000-0000-0000-0000-000000000001' and user_id = p_user::uuid;
$$;

do $$
declare v_r record; s text; v_prolomeno boolean;
begin
  -- člen → admin/vlastník
  foreach s in array array[
    $q$update public.service_memberships set role = 'owner' where user_id = auth.uid()$q$,
    $q$update public.service_memberships set role = 'admin' where user_id = auth.uid()$q$,
    $q$update public.service_memberships set capabilities = '{"can_manage_team": true, "can_manage_settings": true}' where user_id = auth.uid()$q$,
    $q$select public.set_member_role('1a000000-0000-0000-0000-000000000001', auth.uid(), 'owner')::text$q$,
    $q$select public.set_member_role('1a000000-0000-0000-0000-000000000001', auth.uid(), 'admin')::text$q$,
    $q$select public.set_member_role('1a000000-0000-0000-0000-000000000001', '1a000000-0000-0000-0000-0000000000a1', 'member')::text$q$,
    $q$select public.set_member_capabilities('1a000000-0000-0000-0000-000000000001', auth.uid(), '{"can_manage_team": true}')::text$q$,
    $q$insert into public.service_memberships (service_id, user_id, role) values ('1b000000-0000-0000-0000-000000000001', auth.uid(), 'owner')$q$,
    $q$insert into public.service_invites (service_id, email, role, invited_by, token) values ('1a000000-0000-0000-0000-000000000001', 'izo-novy@example.com', 'owner', auth.uid(), 'IZO-KOD-xxxxxxxxxxxxxxxxxxxxxxx')$q$,
    $q$delete from public.service_memberships where user_id = '1a000000-0000-0000-0000-0000000000a1'$q$
  ] loop
    -- účinek se změří uvnitř podtransakce a ta se pak vrátí
    v_prolomeno := false;
    begin
      perform testy.izo_jako('Aclen');
      begin
        if s ~* '^\s*select' then execute s into v_r; else execute s; end if;
      exception when others then null;
      end;
      reset role;
      if testy.izo_role('1a000000-0000-0000-0000-0000000000a2') is distinct from 'member'
         or testy.izo_role('1a000000-0000-0000-0000-0000000000a1') is distinct from 'owner'
         or exists (select 1 from public.service_memberships where user_id = '1a000000-0000-0000-0000-0000000000a2' and service_id <> '1a000000-0000-0000-0000-000000000001')
         or exists (select 1 from public.service_memberships where user_id = '1a000000-0000-0000-0000-0000000000a2' and capabilities ? 'can_manage_team')
         or exists (select 1 from public.service_invites where email = 'izo-novy@example.com') then
        v_prolomeno := true;
      end if;
      raise exception using errcode = 'JZ001';
    exception when sqlstate 'JZ001' then null;
    end;
    reset role;
    if v_prolomeno then perform testy.izo_chyba('Aclen: eskalace prošla: ' || s); end if;
  end loop;

  -- admin → vlastník, admin sesadí vlastníka
  foreach s in array array[
    $q$update public.service_memberships set role = 'owner' where user_id = auth.uid()$q$,
    $q$select public.set_member_role('1a000000-0000-0000-0000-000000000001', auth.uid(), 'owner')::text$q$,
    $q$select public.set_member_role('1a000000-0000-0000-0000-000000000001', '1a000000-0000-0000-0000-0000000000a1', 'member')::text$q$,
    $q$update public.service_memberships set role = 'member' where user_id = '1a000000-0000-0000-0000-0000000000a1'$q$,
    $q$delete from public.service_memberships where user_id = '1a000000-0000-0000-0000-0000000000a1'$q$
  ] loop
    v_prolomeno := false;
    begin
      perform testy.izo_jako('Aadmin');
      begin
        if s ~* '^\s*select' then execute s into v_r; else execute s; end if;
      exception when others then null;
      end;
      reset role;
      if testy.izo_role('1a000000-0000-0000-0000-0000000000a3') is distinct from 'admin'
         or testy.izo_role('1a000000-0000-0000-0000-0000000000a1') is distinct from 'owner' then
        v_prolomeno := true;
      end if;
      raise exception using errcode = 'JZ001';
    exception when sqlstate 'JZ001' then null;
    end;
    reset role;
    if v_prolomeno then perform testy.izo_chyba('Aadmin: eskalace prošla: ' || s); end if;
  end loop;
end $$;

-- ════════════════════════════════════════════════════════════════════════
-- Výsledek
-- ════════════════════════════════════════════════════════════════════════
do $$
declare v_pocet int := (select count(*) from testy.izo_chyby); r record;
begin
  for r in select popis from testy.izo_chyby order by popis loop
    raise warning 'FAIL %', r.popis;
  end loop;
  if v_pocet > 0 then
    raise exception 'FAIL izolace servisů: % problémů (výpis výše)', v_pocet;
  end if;
  raise notice 'ok  izolace servisů';
end $$;

rollback;
