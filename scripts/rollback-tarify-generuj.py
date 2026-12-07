#!/usr/bin/env python3
"""Vygeneruje rollback SQL pro migrace vynucování tarifů.

Porovná katalog dvou LOKÁLNÍCH databází:
  PRED – všechny migrace kromě 20261208100000 a 20261208110000
  PO   – všechny migrace
a zapíše SQL, které vrátí funkce, politiky RLS, triggery, práva funkcí a
cron úlohy do stavu PRED. Tabulky, sloupce a data nechává (nic nemaže).

  PRED="psql …/jobi_base" PO="psql …/jobi_t" python3 scripts/rollback-tarify-generuj.py > supabase/rollback/…sql
"""
import json, os, subprocess, sys

def dotaz(psql, sql):
    out = subprocess.run(psql.split() + ["-qAtX", "-c", sql], capture_output=True, text=True, check=True).stdout.strip()
    return json.loads(out) if out else []

FUNKCE = """select coalesce(json_agg(json_build_object('k', p.oid::regprocedure::text, 'def', pg_get_functiondef(p.oid),
  'acl', (select coalesce(json_agg(json_build_object('kdo', case when a.grantee = 0 then 'public' else a.grantee::regrole::text end) order by 1), '[]')
            from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.privilege_type = 'EXECUTE'))), '[]')
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname in ('public') and p.prokind in ('f','p')
   and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')"""
POLITIKY = """select coalesce(json_agg(json_build_object('k', schemaname||'.'||tablename||'.'||policyname, 's', schemaname, 't', tablename, 'p', policyname,
  'perm', permissive, 'roles', roles, 'cmd', cmd, 'qual', qual, 'chk', with_check)), '[]') from pg_policies
 where schemaname in ('public','storage')"""
TRIGGERY = """select coalesce(json_agg(json_build_object('k', c.relnamespace::regnamespace||'.'||c.relname||'.'||t.tgname, 'tab', t.tgrelid::regclass::text,
  'n', t.tgname, 'def', pg_get_triggerdef(t.oid), 'en', t.tgenabled)), '[]')
  from pg_trigger t join pg_class c on c.oid = t.tgrelid
 where not t.tgisinternal and c.relnamespace::regnamespace::text in ('public','storage')"""
CRON = """select case when to_regclass('cron.job') is null then '[]'::json
  else (select coalesce(json_agg(jobname), '[]') from cron.job) end"""

pred, po = os.environ["PRED"], os.environ["PO"]
def mapa(psql, sql): return {x["k"]: x for x in dotaz(psql, sql)}
fA, fB = mapa(pred, FUNKCE), mapa(po, FUNKCE)
pA, pB = mapa(pred, POLITIKY), mapa(po, POLITIKY)
tA, tB = mapa(pred, TRIGGERY), mapa(po, TRIGGERY)

def q(i): return '"' + i.replace('"', '""') + '"'
def politika(x):
    roles = ", ".join("public" if r == "public" else q(r) for r in x["roles"])
    s = f'create policy {q(x["p"])} on {q(x["s"])}.{q(x["t"])} as {x["perm"].lower()} for {x["cmd"].lower()} to {roles}'
    if x["qual"]: s += f'\n  using ({x["qual"]})'
    if x["chk"]: s += f'\n  with check ({x["chk"]})'
    return s + ";"
def prava(k, acl):
    kdo = sorted({a["kdo"] for a in acl})
    s = f"revoke all on function {k} from public, anon, authenticated, service_role;\n"
    for g in kdo:
        if g in ("postgres", "supabase_admin"): continue
        s += f"grant execute on function {k} to {g};\n"
    return s

o = []
o.append("-- ROLLBACK migrací 20261208100000_vynucovani_tarifu + 20261208110000_tarify_doplneni")
o.append("-- Vygenerováno scripts/rollback-tarify-generuj.py z katalogu lokálních DB. NESPOUŠTĚT bez schválení.")
o.append("-- Vrací funkce, politiky RLS, triggery, práva funkcí a cron. Tabulky, sloupce a data zůstávají")
o.append("-- (nové sloupce mají bezpečné výchozí hodnoty a staré funkce je ignorují).")
o.append("-- Edge funkce a web vraťte na předchozí verzi PŘED spuštěním (nové volají RPC, které tu zmizí).")
o.append("begin;\nset local lock_timeout = '10s';\n")
o.append("-- 1. Plánovač")
o.append("""do $$ begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobname) from cron.job where jobname in ('jobi-naroky-prepocet', 'jobi-uloziste-spotreba');
  end if;
end $$;""")
o.append("\n-- 2. Triggery")
for k, x in sorted(tB.items()):
    if k not in tA or tA[k]["def"] != x["def"]:
        o.append(f'drop trigger if exists {q(x["n"])} on {x["tab"]};')
for k, x in sorted(tA.items()):
    if k not in tB or tB[k]["def"] != x["def"]:
        o.append(x["def"] + ";")
        if x["en"] == "D": o.append(f'alter table {x["tab"]} disable trigger {q(x["n"])};')
o.append("\n-- 3. Politiky RLS")
for k, x in sorted(pB.items()):
    if k not in pA or pA[k] != x:
        o.append(f'drop policy if exists {q(x["p"])} on {q(x["s"])}.{q(x["t"])};')
for k, x in sorted(pA.items()):
    if k not in pB or pB[k] != x:
        o.append(politika(x))
o.append("\n-- 4. Funkce v původní podobě")
for k, x in sorted(fA.items()):
    if k not in fB or fB[k]["def"] != x["def"]:
        o.append(x["def"].rstrip() + ";")
for k, x in sorted(fA.items()):
    if k not in fB or fB[k]["acl"] != x["acl"]:
        o.append(prava(k, x["acl"]).rstrip())
o.append("\n-- 5. Nové funkce pryč (až po politikách a triggerech, které je používaly)")
for k in sorted(set(fB) - set(fA)):
    o.append(f"drop function if exists {k};")
o.append("\ncommit;")
print("\n".join(o))
print(f"-- funkce: {len(set(fB)-set(fA))} nových, {sum(1 for k in fA if k in fB and fA[k]['def'] != fB[k]['def'])} změněných; "
      f"politiky: {len(set(pB)-set(pA))} nových, {sum(1 for k in pA if k in pB and pA[k] != pB[k])} změněných, {len(set(pA)-set(pB))} odebraných; "
      f"triggery: {len(set(tB)-set(tA))} nových, {sum(1 for k in tA if k in tB and tA[k]['def'] != tB[k]['def'])} změněných", file=sys.stderr)
