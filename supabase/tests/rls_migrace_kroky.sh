#!/bin/bash
# RLS jednou za dotaz po krocích (migrace 20261213090000–20261213090104):
#
#   1) DB bez těchto migrací → scénář oprávnění (144 kontrol) = vzor.
#   2) Migrace se aplikují po jedné, každá ve vlastní transakci (jako
#      `supabase db push`), a po KAŽDÉ se scénář zopakuje: oprávnění musí
#      být v každém mezistavu totožná se vzorem (částečné nasazení).
#   3) Opakovatelnost: všechny soubory znovu → 0 převedených politik
#      a politiky beze změny (nic se nezdvojí).
#
#   bash supabase/tests/rls_migrace_kroky.sh "<psql do DB bez RLS migrací>" <adresář migrací>
#
# DB se tím převede do stavu po migracích. V CI ho volá
# scripts/test-migrace-na-cisto.sh (SQL_TESTY=1).
set -euo pipefail
PSQL="$1"
MIGRACE="$2"
SCENAR="$(cd "$(dirname "$0")" && pwd)/rls_jednou_za_dotaz_scenar.psql"
PRACE=$(mktemp -d)
trap 'rm -rf "$PRACE"' EXIT

politiky() {
  $PSQL -At -c "select c.relname || '.' || p.polname || '|' || coalesce(pg_get_expr(p.polqual, p.polrelid), '') || '|' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')
                  from pg_policy p join pg_class c on c.oid = p.polrelid order by 1"
}
hole() {
  $PSQL -At -c "select count(*) from pg_policy p join pg_class c on c.oid = p.polrelid
                 where c.relnamespace = 'public'::regnamespace
                   and regexp_replace(coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''),
                                      'SELECT (public\.)?vypnute_servisy\(\)', '', 'g') ~ '(public\.)?vypnute_servisy\(\)'"
}

SOUBORY=$(ls "$MIGRACE"/2026121309*_rls_jednou_za_dotaz*.sql | sort)
[ "$(echo "$SOUBORY" | wc -l | tr -d ' ')" -ge 3 ] || { echo "FAIL: RLS migrace nenalezeny"; exit 1; }

$PSQL -f "$SCENAR" > "$PRACE/vzor.txt"
KONTROL=$(grep -c . "$PRACE/vzor.txt")
PRED=$(hole)
[ "$PRED" -gt 0 ] || { echo "FAIL: DB bez migrací nemá co převádět"; exit 1; }

KROKU=0
for f in $SOUBORY; do
  $PSQL -1 -f "$f" > /dev/null 2>&1 || { echo "FAIL: $(basename "$f") selhala"; $PSQL -1 -f "$f" 2>&1 | tail -3; exit 1; }
  $PSQL -f "$SCENAR" > "$PRACE/krok.txt"
  if ! diff -q "$PRACE/vzor.txt" "$PRACE/krok.txt" > /dev/null; then
    echo "FAIL: oprávnění se liší po $(basename "$f")"
    diff -u "$PRACE/vzor.txt" "$PRACE/krok.txt" | head -20
    exit 1
  fi
  KROKU=$((KROKU + 1))
done
[ "$(hole)" = "0" ] || { echo "FAIL: po migracích zbyla holá volání"; exit 1; }

# Opakování: nic se nesmí změnit.
politiky > "$PRACE/po1.txt"
ZMEN=0
for f in $SOUBORY; do
  out=$($PSQL -1 -f "$f" 2>&1) || { echo "FAIL: opakování $(basename "$f") selhalo"; echo "$out" | tail -3; exit 1; }
  n=$(echo "$out" | grep -oE "– [0-9]+ politik" | grep -oE "[0-9]+" || true)
  ZMEN=$((ZMEN + ${n:-0}))
done
politiky > "$PRACE/po2.txt"
[ "$ZMEN" = "0" ] || { echo "FAIL: opakování převedlo $ZMEN politik"; exit 1; }
diff -q "$PRACE/po1.txt" "$PRACE/po2.txt" > /dev/null || { echo "FAIL: opakování změnilo politiky"; diff -u "$PRACE/po1.txt" "$PRACE/po2.txt" | head; exit 1; }

echo "OK: $PRED politik převedeno v $KROKU krocích, po každém $KONTROL kontrol oprávnění totožných; opakování 0 změn"
