-- Žádná tabulka v public nesmí mít TRUNCATE pro anon ani authenticated
-- (migrace 20261218125000_bez_truncate). Jen lokální / čistá DB.
\set ON_ERROR_STOP 1
do $$
declare v text;
begin
  select string_agg(c.oid::regclass::text, ', ') into v
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
     and (has_table_privilege('anon', c.oid, 'truncate') or has_table_privilege('authenticated', c.oid, 'truncate'));
  if v is not null then raise exception 'FAIL: TRUNCATE pro klienty na: %', v; end if;
  -- Nová tabulka po migraci (jako postgres) taky bez TRUNCATE.
  create table public._test_bez_truncate (id int);
  if has_table_privilege('authenticated', 'public._test_bez_truncate', 'truncate') then
    raise exception 'FAIL: nová tabulka má TRUNCATE pro authenticated (default privileges)';
  end if;
  drop table public._test_bez_truncate;
  raise notice 'ok  bez TRUNCATE pro anon/authenticated';
end $$;
select 'bez_truncate.sql: OK' as vysledek;
