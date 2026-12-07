#!/bin/bash
# RLS jednou za dotaz – migrace za provozu (deadlock při nasazení 7. 12. 2026,
# run 47843296985: migrace držela AccessExclusive na už upravených tabulkách,
# aplikační transakce s FK zámkem v opačném pořadí → deadlock).
#
# Zatímco se migrace aplikují (každý soubor ve vlastní transakci jako
# `supabase db push`), paralelní sezení v cyklu:
#   - zamykají dvojice tabulek v náhodném pořadí jako zápis s FK kontrolou
#     (ROW SHARE na odkazovanou, ROW EXCLUSIVE na zapisovanou – např.
#     objednávka skladu → produkty, zakázka → zákazník, faktura → zakázky),
#   - čtou (SELECT count(*)).
# Uprostřed navíc „aplikace“ podrží zámek na tabulce déle než lock_timeout:
# migrace musí selhat čistě (lock timeout) a opakování musí projít.
#
# Očekávání: žádný deadlock nikde; migrace buď projde, nebo čistě selže na
# lock timeout a projde při opakování; na konci nic nezbylo.
#
#   bash supabase/tests/rls_migrace_soubeh.sh "<psql bez -d>" <DB bez RLS migrací> <adresář migrací>
#   MONOLIT=<soubor>  … místo rozdělených migrací aplikuje jeden soubor (ukázka původního deadlocku)
set -uo pipefail
PSQL0="$1"
DB="$2"
MIGRACE="$3"
PSQL="$PSQL0 -d $DB -X -q -v ON_ERROR_STOP=1"
PRACE=$(mktemp -d)
WORKERU=${WORKERU:-6}
trap 'touch "$PRACE/konec"; wait 2>/dev/null; rm -rf "$PRACE"' EXIT

SOUBORY=$(ls "$MIGRACE"/2026121309*_rls_jednou_za_dotaz*.sql | sort)
TABULKY=$(for f in $SOUBORY; do b=$(basename "$f" .sql); t=${b#*_rls_jednou_za_dotaz_}; [ "$t" != "$b" ] && [ "$t" != kontrola ] && echo "$t"; done)
TABULKY=$($PSQL -At -c "select string_agg(x, ' ') from unnest(string_to_array('$(echo $TABULKY)', ' ')) x where to_regclass('public.' || x) is not null")
read -r -a T <<< "$TABULKY"
[ "${#T[@]}" -gt 10 ] || { echo "FAIL: málo tabulek (${#T[@]})"; exit 1; }

# Pracovní sezení: dávky krátkých transakcí, chyby do logu (bez přerušení).
worker() {
  local i=$1 n=0
  while [ ! -e "$PRACE/konec" ]; do
    {
      echo "set lock_timeout = 0;"
      for _ in $(seq 1 25); do
        a=${T[$((RANDOM % ${#T[@]}))]}; b=${T[$((RANDOM % ${#T[@]}))]}
        if [ $((RANDOM % 3)) = 0 ]; then
          echo "select count(*) from public.$a;"
        else
          echo "begin; lock table public.$a in row share mode; select pg_sleep(0.01); lock table public.$b in row exclusive mode; select pg_sleep(0.01); commit;"
        fi
      done
    } | $PSQL0 -d "$DB" -X -q -v ON_ERROR_STOP=0 >/dev/null 2>> "$PRACE/worker$i.log"
    n=$((n + 1))
  done
  echo "$n" > "$PRACE/worker$i.davek"
}
for i in $(seq 1 "$WORKERU"); do worker "$i" & done
sleep 1

# Migrace s opakováním při lock timeout (jako znovu spuštěný db push).
OPAKOVANI=0
SIMULOVANO=0
aplikuj() {
  local f=$1 pokus out
  for pokus in 1 2 3 4 5 6 7 8 9 10; do
    if out=$($PSQL -1 -f "$f" 2>&1); then return 0; fi
    echo "$out" >> "$PRACE/migrace.log"
    if echo "$out" | grep -q "lock timeout"; then OPAKOVANI=$((OPAKOVANI + 1)); sleep 0.3; continue; fi
    echo "FAIL: $(basename "$f"): $(echo "$out" | grep -m1 ERROR)"; return 1
  done
  echo "FAIL: $(basename "$f") ani na 10. pokus"; return 1
}

VYSLEDEK=0
if [ -n "${MONOLIT:-}" ]; then
  $PSQL -1 -f "$MONOLIT" > "$PRACE/migrace.log" 2>&1 || VYSLEDEK=1
else
  POCET=$(echo "$SOUBORY" | wc -l | tr -d ' ')
  STRED=$((POCET / 2))
  k=0
  for f in $SOUBORY; do
    k=$((k + 1))
    if [ "$k" = "$STRED" ]; then
      # Simulované selhání v půlce: dlouhé čtení drží zámek 5 s (> lock_timeout 3 s).
      t=$(basename "$f" .sql); t=${t#*_rls_jednou_za_dotaz_}
      $PSQL0 -d "$DB" -X -q -c "begin; lock table public.$t in access share mode; select pg_sleep(5); commit;" >/dev/null 2>&1 &
      sleep 0.5
      if $PSQL -1 -f "$f" > "$PRACE/selhani.log" 2>&1; then
        echo "FAIL: migrace $t měla na zamčené tabulce selhat"; VYSLEDEK=1; break
      fi
      grep -q "lock timeout" "$PRACE/selhani.log" || { echo "FAIL: neočekávaná chyba: $(grep -m1 ERROR "$PRACE/selhani.log")"; VYSLEDEK=1; break; }
      SIMULOVANO=1
    fi
    aplikuj "$f" || { VYSLEDEK=1; break; }
  done
fi
touch "$PRACE/konec"
wait

DEADLOCKU=$(cat "$PRACE"/worker*.log "$PRACE/migrace.log" 2>/dev/null | grep -c "deadlock detected")
JINE=$(cat "$PRACE"/worker*.log 2>/dev/null | grep "ERROR" | grep -vc "deadlock detected")
DAVEK=$(cat "$PRACE"/worker*.davek 2>/dev/null | awk "{s+=\$1} END {print s+0}")
ZBYLO=$($PSQL -At -c "select count(*) from pg_policy p join pg_class c on c.oid = p.polrelid
         where c.relnamespace = 'public'::regnamespace
          and regexp_replace(coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''),
                             'SELECT (public\.)?vypnute_servisy\(\)', '', 'g') ~ '(public\.)?vypnute_servisy\(\)'")
echo "souběh: ${#T[@]} tabulek, $WORKERU sezení, $DAVEK dávek po 25 transakcích; deadlocků $DEADLOCKU, jiných chyb sezení $JINE; opakování po lock timeout $OPAKOVANI; simulované selhání v půlce $SIMULOVANO; zbylo holých volání $ZBYLO"
if [ -n "${MONOLIT:-}" ]; then
  [ "$DEADLOCKU" -gt 0 ] && { echo "UKÁZKA: původní migrace v souběhu skončila deadlockem"; exit 0; }
  echo "UKÁZKA: deadlock se tentokrát neukázal (výsledek migrace: $VYSLEDEK)"; exit 0
fi
[ "$VYSLEDEK" = 0 ] || exit 1
[ "$DEADLOCKU" = 0 ] || { echo "FAIL: deadlock"; grep -h -m3 -A2 "deadlock detected" "$PRACE"/*.log; exit 1; }
[ "$JINE" = 0 ] || { echo "FAIL: chyby pracovních sezení"; grep -h -m3 ERROR "$PRACE"/worker*.log; exit 1; }
[ "$SIMULOVANO" = 1 ] || { echo "FAIL: selhání v půlce se nesimulovalo"; exit 1; }
[ "$ZBYLO" = 0 ] || { echo "FAIL: zbyla holá volání ($ZBYLO)"; exit 1; }
echo "OK: migrace za provozu bez deadlocku, čisté selhání na lock timeout a úspěšné opakování"
