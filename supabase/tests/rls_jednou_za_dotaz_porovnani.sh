#!/bin/bash
# Porovnání RLS před a po migraci 20261213090000_rls_jednou_za_dotaz:
# stejný scénář (rls_jednou_za_dotaz_scenar.psql – role, anonym, dva
# servisy, vypnutý servis, ruční a prošlý nárok; čtení i zápis) na databázi
# bez migrace a s ní. Výstupy musí být totožné.
#
#   bash supabase/tests/rls_jednou_za_dotaz_porovnani.sh "<psql do DB bez migrace>" "<psql do DB s migrací>"
#
# V CI ho volá scripts/test-migrace-na-cisto.sh (SQL_TESTY=1).
set -euo pipefail
SCENAR="$(cd "$(dirname "$0")" && pwd)/rls_jednou_za_dotaz_scenar.psql"
PRACE=$(mktemp -d)
trap 'rm -rf "$PRACE"' EXIT
$1 -X -f "$SCENAR" > "$PRACE/pred.txt"
$2 -X -f "$SCENAR" > "$PRACE/po.txt"
[ -s "$PRACE/po.txt" ] || { echo "FAIL: scénář nic nevypsal"; exit 1; }
if diff -u "$PRACE/pred.txt" "$PRACE/po.txt"; then
  echo "OK: RLS po migraci totožné ($(grep -c . "$PRACE/po.txt") kontrol)"
  if [ -n "${UKAZ:-}" ]; then cat "$PRACE/po.txt"; fi
  exit 0
fi
echo "FAIL: RLS po migraci se liší"
exit 1
