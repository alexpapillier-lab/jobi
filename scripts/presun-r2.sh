#!/usr/bin/env bash
# Jednorázový přesun záloh mezi buckety R2 – typicky do bucketu s jurisdikcí EU.
#
# Jurisdikci R2 bucketu nejde změnit, takže přechod do EU = nový bucket a kopie
# všeho ze starého: db/ (šifrované zálohy databáze), aktualni/ (zrcadlo souborů),
# smazane/, denik/, metadata/. Pouští ho .github/workflows/presun-r2.yml.
#
# NIC NEMAŽE. Jen kopíruje (rclone copy, ne sync) a pak ověří, že všechno ze
# zdroje je i v cíli se stejnou velikostí a otiskem. Starý bucket zůstane, jak
# byl – smazat ho jde až po ověření nového, se souhlasem majitele.
# Spustit ho jde opakovaně; podruhé dokopíruje jen to, co mezitím přibylo.
#
# Proměnné prostředí:
#   R2_ACCOUNT_ID                               účet (oba buckety jsou v jednom)
#   R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY      token s Read & Write na CÍL
#                                               (a na zdroj, není-li R2_ZDROJ_*)
#   R2_ZDROJ_ACCESS_KEY_ID, R2_ZDROJ_SECRET_ACCESS_KEY
#                                               volitelně: jiný token pro ZDROJ
#   ZDROJ_BUCKET, ZDROJ_JURISDIKCE              např. jobi-zaloha-storage, (prázdná)
#   CIL_BUCKET, CIL_JURISDIKCE                  např. jobi-zalohy-eu, eu
#   NANECISTO=1                                 jen vypsat, co by se zkopírovalo

set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=zaloha-storage-spolecne.sh
. "$SCRIPT_DIR/zaloha-storage-spolecne.sh"

potrebuju rclone python3

chybi=""
for p in R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY ZDROJ_BUCKET CIL_BUCKET; do
  [ -z "${!p:-}" ] && chybi="$chybi $p"
done
if [ -n "$chybi" ]; then
  chyba "Chybí:$chybi."
  exit 1
fi
ZDROJ_JURISDIKCE="${ZDROJ_JURISDIKCE:-}"
CIL_JURISDIKCE="${CIL_JURISDIKCE:-}"
NANECISTO="${NANECISTO:-0}"
over_nazev() {
  case "$1" in
    *[!a-z0-9-]*|-*|*-) chyba "Neplatný název bucketu '$1'."; exit 1 ;;
  esac
}
over_nazev "$ZDROJ_BUCKET"
over_nazev "$CIL_BUCKET"
if [ "$ZDROJ_BUCKET" = "$CIL_BUCKET" ] && [ "${ZDROJ_JURISDIKCE:-default}" = "${CIL_JURISDIKCE:-default}" ]; then
  chyba "Zdroj a cíl jsou stejný bucket ($ZDROJ_BUCKET, ${ZDROJ_JURISDIKCE:-default})."
  exit 1
fi

PRACOVNI="$(mktemp -d)"
trap 'rm -rf "$PRACOVNI"' EXIT
izoluj_rclone "$PRACOVNI"
nastav_r2_remote ZDROJ "$R2_ACCOUNT_ID" \
  "${R2_ZDROJ_ACCESS_KEY_ID:-$R2_ACCESS_KEY_ID}" "${R2_ZDROJ_SECRET_ACCESS_KEY:-$R2_SECRET_ACCESS_KEY}" \
  "$ZDROJ_JURISDIKCE"
nastav_r2_remote CIL "$R2_ACCOUNT_ID" "$R2_ACCESS_KEY_ID" "$R2_SECRET_ACCESS_KEY" "$CIL_JURISDIKCE"

ZDROJ="zdroj:$ZDROJ_BUCKET"
CIL="cil:$CIL_BUCKET"
SPOLECNE=(--fast-list --checkers 16 --transfers 8 --retries 5 --low-level-retries 10)

velikost() {
  rclone size "$1" --fast-list --json \
    | python3 -c 'import json,sys; d=json.load(sys.stdin); print("souborů: %d, %.1f MB" % (d["count"], d["bytes"] / 1e6))'
}

echo "Zdroj: $ZDROJ_BUCKET (jurisdikce ${ZDROJ_JURISDIKCE:-default})"
echo "Cíl:   $CIL_BUCKET (jurisdikce ${CIL_JURISDIKCE:-default})"
ZDROJ_VEL="$(velikost "$ZDROJ")" || { chyba "Zdroj nejde vypsat – token, název bucketu, jurisdikce?"; exit 1; }
echo "Ve zdroji: $ZDROJ_VEL"
# Prázdný výpis cíle je v pořádku (nový bucket), chyba přístupu ne.
CIL_PRED="$(velikost "$CIL")" || { chyba "Cíl nejde vypsat – existuje bucket a má token na něj práva (Object Read & Write, jurisdikce $CIL_JURISDIKCE)?"; exit 1; }
echo "V cíli před kopií: $CIL_PRED"

if [ "$NANECISTO" = 1 ]; then
  rclone copy "$ZDROJ" "$CIL" --dry-run "${SPOLECNE[@]}" 2>&1 | tail -n 30
  echo "Nanečisto – nic se nezkopírovalo."
  exit 0
fi

# copy, ne sync: v cíli se nic nemaže, ani to, co ve zdroji není.
rclone copy "$ZDROJ" "$CIL" "${SPOLECNE[@]}" --stats 1m --stats-one-line --stats-log-level NOTICE

echo ""
echo "== Ověření: všechno ze zdroje je v cíli (velikost a otisk)"
overeni=0
rclone check "$ZDROJ" "$CIL" --one-way "${SPOLECNE[@]}" 2>&1 | tail -n 20 | tee "$PRACOVNI/check.txt" || overeni=1
CIL_PO="$(velikost "$CIL")"
echo "V cíli po kopii: $CIL_PO"

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### Přesun R2: $ZDROJ_BUCKET (${ZDROJ_JURISDIKCE:-default}) → $CIL_BUCKET (${CIL_JURISDIKCE:-default})"
    echo "* zdroj: $ZDROJ_VEL"
    echo "* cíl před: $CIL_PRED, po: $CIL_PO"
    echo "* ověření: $([ "$overeni" = 0 ] && echo "v pořádku" || echo "NESEDÍ")"
  } >> "$GITHUB_STEP_SUMMARY"
fi
if [ "$overeni" != 0 ]; then
  chyba "Cíl nesedí se zdrojem – podrobnosti výš. Pusť přesun znovu; nic se nesmazalo."
  exit 1
fi
echo "Hotovo. Starý bucket zůstává beze změny."
