#!/usr/bin/env bash
# Zálohy databáze v Cloudflare R2: nahrání, retence, výpis a stažení.
#
# Denní záloha (.github/workflows/backup-db.yml) se dřív ukládala jako artefakt
# GitHub Actions. Repozitář je veřejný, takže artefakty si mohl stáhnout každý
# přihlášený uživatel GitHubu. Teď jde zašifrovaná záloha do soukromého R2,
# stejnou cestou (rclone, S3 protokol) jako zrcadlo souborů z backup-storage.yml.
#
# Rozložení v R2 (bucket R2_BUCKET, výchozí jobi-zaloha-storage):
#   db/denni/zaloha-db-RRRRMMDD-HHMM.tar.gz.age   denní zálohy, drží se 30 dní
#   db/mesicni/zaloha-db-RRRRMM.tar.gz.age        první záloha měsíce, drží se 12 měsíců
#   (.gpg místo .age = šifrováno symetricky heslem BACKUP_PASSPHRASE, viz níž)
# Zrcadlo souborů bydlí vedle v aktualni/, smazane/, metadata/, denik/ –
# rclone sync z backup-storage.sh sahá jen do aktualni/, db/ nechává být.
#
# Šifrování (dělá workflow, ne tenhle skript):
#   .age  asymetricky klíčem age (veřejný klíč v .github/zaloha-db-prijemci.txt).
#         Soukromý klíč má jen majitel offline; kdo ukradne zálohu nebo secrets
#         z CI, nerozšifruje ji.
#   .gpg  symetricky heslem BACKUP_PASSPHRASE – přechodně, dokud majitel klíč age
#         nenastaví. Heslo je v secrets CI, takže tahle varianta chrání jen
#         proti úniku samotného souboru.
#
# Retence je tady ve skriptu (ne jen lifecycle pravidly R2), protože počítá
# zálohy, ne stáří: když se zálohování na pár týdnů zastaví, poslední dobré
# zálohy zůstanou. Lifecycle v R2 je jen pojistka (docs/OBNOVA_ZE_ZALOHY.md
# v jobi-interni).
#
# Použití:
#   bash scripts/zaloha-db-r2.sh nahraj <zaloha-db-RRRRMMDD-HHMM.tar.gz.age|.gpg>
#   bash scripts/zaloha-db-r2.sh seznam
#   bash scripts/zaloha-db-r2.sh stahni [posledni | denni/<soubor> | mesicni/<soubor>] <cilova-slozka>
#   bash scripts/zaloha-db-r2.sh prijemci <soubor>   počet klíčů age; exit 3 = žádný, 2 = soukromý klíč
#
# Proměnné prostředí:
#   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY   vždy
#   R2_BUCKET               výchozí jobi-zaloha-storage
#   R2_JURISDICTION         eu pro bucket s jurisdikcí EU (jiný endpoint)
#   ZALOHA_DB_PREFIX        výchozí db
#   ZALOHA_DENNICH          kolik dní denních záloh držet, výchozí 30
#   ZALOHA_MESICNICH        kolik měsíčních záloh držet, výchozí 12
#   ZALOHA_AGE_IDENTITA     stahni: soubor se soukromým klíčem age (i zaheslovaný)
#   BACKUP_PASSPHRASE       stahni: heslo ke starším zálohám .gpg

set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=zaloha-storage-spolecne.sh
. "$SCRIPT_DIR/zaloha-storage-spolecne.sh"

R2_BUCKET="${R2_BUCKET:-jobi-zaloha-storage}"
PREFIX="${ZALOHA_DB_PREFIX:-db}"
DENNICH="${ZALOHA_DENNICH:-30}"
MESICNICH="${ZALOHA_MESICNICH:-12}"
DENNI="r2:$R2_BUCKET/$PREFIX/denni"
MESICNI="r2:$R2_BUCKET/$PREFIX/mesicni"
VZOR_DENNI='^zaloha-db-[0-9]{8}-[0-9]{4}\.tar\.gz\.(age|gpg)$'
VZOR_MESICNI='^zaloha-db-[0-9]{6}\.tar\.gz\.(age|gpg)$'

pouziti() {
  sed -n '29,34p' "$0" | sed 's/^# \{0,1\}//'
  exit 1
}

case "$DENNICH$MESICNICH" in *[!0-9]*) chyba "ZALOHA_DENNICH a ZALOHA_MESICNICH musí být čísla."; exit 1 ;; esac
if [ "$DENNICH" -lt 7 ] || [ "$MESICNICH" -lt 1 ]; then
  chyba "Retence pod 7 denních nebo 1 měsíční záloh nepustím (ZALOHA_DENNICH=$DENNICH, ZALOHA_MESICNICH=$MESICNICH)."
  exit 1
fi

pripoj_r2() {
  potrebuju rclone
  local chybi="" p
  for p in R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY; do
    [ -z "${!p:-}" ] && chybi="$chybi $p"
  done
  if [ -n "$chybi" ]; then
    chyba "Chybí:$chybi (token R2 s právy k bucketu $R2_BUCKET)."
    exit 1
  fi
  PRACOVNI="$(mktemp -d)"
  chmod 700 "$PRACOVNI"
  trap 'rm -rf "$PRACOVNI"' EXIT
  izoluj_rclone "$PRACOVNI"
  nastav_r2
}

RCLONE_SPOLECNE=(--retries 5 --low-level-retries 10)

# Soubory v adresáři R2 odpovídající vzoru, seřazené od nejnovějšího.
vypis() {
  local kde="$1" vzor="$2"
  { rclone lsf "$kde" --files-only "${RCLONE_SPOLECNE[@]}" 2>/dev/null || true; } \
    | grep -E "$vzor" | sort -r || true
}

prorez_denni() {
  local soubory datumy ponechat smazat=0 f d
  soubory="$(vypis "$DENNI" "$VZOR_DENNI")"
  [ -n "$soubory" ] || return 0
  # Drží se všechny zálohy z DENNICH posledních dnů, kdy nějaká vznikla
  # (víc běhů za den = víc souborů, počítá se den).
  datumy="$(printf '%s\n' "$soubory" | sed -E 's/^zaloha-db-([0-9]{8})-.*/\1/' | sort -ru)"
  ponechat="$(printf '%s\n' "$datumy" | head -n "$DENNICH")"
  while IFS= read -r f; do
    d="$(printf '%s' "$f" | sed -E 's/^zaloha-db-([0-9]{8})-.*/\1/')"
    if ! grep -qx -- "$d" <<< "$ponechat"; then
      echo "  retence: mažu denni/$f"
      rclone deletefile "$DENNI/$f" "${RCLONE_SPOLECNE[@]}"
      smazat=$((smazat + 1))
    fi
  done <<< "$soubory"
  echo "  denní zálohy: $(printf '%s\n' "$datumy" | head -n "$DENNICH" | wc -l | tr -d ' ') dní, smazáno $smazat souborů"
}

prorez_mesicni() {
  local soubory smazat=0 f
  soubory="$(vypis "$MESICNI" "$VZOR_MESICNI")"
  [ -n "$soubory" ] || return 0
  while IFS= read -r f; do
    [ -z "$f" ] && continue
    echo "  retence: mažu mesicni/$f"
    rclone deletefile "$MESICNI/$f" "${RCLONE_SPOLECNE[@]}"
    smazat=$((smazat + 1))
  done < <(printf '%s\n' "$soubory" | tail -n +"$((MESICNICH + 1))")
  echo "  měsíční zálohy: $(printf '%s\n' "$soubory" | head -n "$MESICNICH" | wc -l | tr -d ' '), smazáno $smazat souborů"
}

nahraj() {
  local soubor="${1:-}" nazev velikost velikost_r2 mesic pripona
  [ -f "$soubor" ] || { chyba "Soubor '$soubor' není."; exit 1; }
  nazev="$(basename "$soubor")"
  if ! grep -Eq "$VZOR_DENNI" <<< "$nazev"; then
    chyba "Název '$nazev' neodpovídá zaloha-db-RRRRMMDD-HHMM.tar.gz.age|gpg."
    exit 1
  fi
  pripoj_r2
  velikost="$(wc -c < "$soubor" | tr -d ' ')"

  echo "Nahrávám $nazev ($velikost B) do $DENNI/ (jurisdikce ${R2_JURISDICTION:-default})"
  # rclone po nahrání porovná MD5 se serverem; nesedí-li, skončí chybou.
  rclone copyto "$soubor" "$DENNI/$nazev" "${RCLONE_SPOLECNE[@]}"
  velikost_r2="$(rclone lsf --format s "$DENNI/$nazev" "${RCLONE_SPOLECNE[@]}" | tr -d ' ')"
  if [ "$velikost_r2" != "$velikost" ]; then
    chyba "V R2 je $nazev o velikosti '$velikost_r2' B, nahrával jsem $velikost B."
    exit 1
  fi
  echo "  ověřeno: v R2 je $velikost_r2 B"

  # Měsíční záloha = první úspěšná záloha v měsíci. Kontroluje se existence,
  # ne den v měsíci, takže když běh 1. selže, vezme se 2.
  mesic="$(printf '%s' "$nazev" | sed -E 's/^zaloha-db-([0-9]{6}).*/\1/')"
  pripona="${nazev#*.}"
  if grep -q "^zaloha-db-$mesic\." <<< "$(vypis "$MESICNI" "$VZOR_MESICNI")"; then
    echo "  měsíční záloha za $mesic už je"
  else
    echo "  měsíční záloha za $mesic: kopíruji na mesicni/zaloha-db-$mesic.$pripona"
    rclone copyto "$DENNI/$nazev" "$MESICNI/zaloha-db-$mesic.$pripona" "${RCLONE_SPOLECNE[@]}"
  fi

  echo "Retence: $DENNICH dní denních, $MESICNICH měsíčních"
  prorez_denni
  prorez_mesicni
}

seznam() {
  pripoj_r2
  echo "== $DENNI"
  rclone lsf --format tsp --separator '  ' --files-only "$DENNI" "${RCLONE_SPOLECNE[@]}" 2>/dev/null | sort -r -k3 || true
  echo "== $MESICNI"
  rclone lsf --format tsp --separator '  ' --files-only "$MESICNI" "${RCLONE_SPOLECNE[@]}" 2>/dev/null | sort -r -k3 || true
}

stahni() {
  local co="${1:-}" cil="${2:-}" nazev zdroj sifra
  [ -n "$co" ] && [ -n "$cil" ] || pouziti
  pripoj_r2
  case "$co" in
    posledni)
      nazev="$(vypis "$DENNI" "$VZOR_DENNI" | head -n 1)"
      [ -n "$nazev" ] || { chyba "V $DENNI není žádná záloha."; exit 1; }
      zdroj="$DENNI/$nazev" ;;
    denni/*|mesicni/*)
      nazev="${co#*/}"
      zdroj="r2:$R2_BUCKET/$PREFIX/$co" ;;
    *) chyba "Neznámá záloha '$co' (posledni | denni/<soubor> | mesicni/<soubor>)."; exit 1 ;;
  esac
  echo "Stahuji $zdroj"
  # Rozbalená záloha je celá databáze zákazníků: jen do soukromé složky.
  mkdir -p "$cil"
  chmod 700 "$cil"
  sifra="$PRACOVNI/$nazev"
  rclone copyto "$zdroj" "$sifra" "${RCLONE_SPOLECNE[@]}"
  case "$nazev" in
    *.age)
      potrebuju age
      [ -n "${ZALOHA_AGE_IDENTITA:-}" ] && [ -f "$ZALOHA_AGE_IDENTITA" ] || {
        chyba "Záloha je šifrovaná klíčem age. Nastav ZALOHA_AGE_IDENTITA na soubor se soukromým klíčem."
        exit 1
      }
      age --decrypt -i "$ZALOHA_AGE_IDENTITA" -o "$PRACOVNI/zaloha.tar.gz" "$sifra" \
        || { chyba "Rozšifrování selhalo – je to správný klíč (age-keygen -y ukáže veřejný)?"; exit 1; } ;;
    *.gpg)
      potrebuju gpg
      [ -n "${BACKUP_PASSPHRASE:-}" ] || { chyba "Záloha je šifrovaná heslem. Nastav BACKUP_PASSPHRASE."; exit 1; }
      # Heslo přes deskriptor, ne na příkazové řádce (bylo by vidět v ps).
      gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3 \
          --decrypt -o "$PRACOVNI/zaloha.tar.gz" "$sifra" 3<<<"$BACKUP_PASSPHRASE" \
        || { chyba "Rozšifrování selhalo – špatné BACKUP_PASSPHRASE?"; exit 1; } ;;
    *) chyba "Neznámá přípona '$nazev'."; exit 1 ;;
  esac
  rm -f "$sifra"
  tar -xzf "$PRACOVNI/zaloha.tar.gz" -C "$cil"
  rm -f "$PRACOVNI/zaloha.tar.gz"
  for f in schema.sql data.sql; do
    [ -s "$cil/$f" ] || { chyba "V záloze chybí $f."; exit 1; }
  done
  echo "Rozbaleno do $cil ($nazev)"
  echo "$nazev" > "$cil/.zdroj"
}

# Kontrola souboru s příjemci (.github/zaloha-db-prijemci.txt). Komentáře
# (# …) se přeskakují – v nich se o soukromém klíči smí psát. Vypíše počet
# veřejných klíčů age1…; exit 0 = aspoň jeden, 3 = žádný, 2 = mezi
# nekomentovanými řádky je soukromý klíč (repo je veřejné, spadnout hned).
prijemci() {
  local soubor="${1:-}" radky pocet
  [ -f "$soubor" ] || { chyba "Soubor příjemců '$soubor' není."; exit 1; }
  radky="$(grep -v '^[[:space:]]*#' "$soubor" || true)"
  if grep -qi 'AGE-SECRET-KEY-' <<< "$radky"; then
    chyba "V $soubor je SOUKROMÝ klíč age. Okamžitě ho odstraň, vygeneruj nový pár a starý považuj za vyzrazený."
    exit 2
  fi
  pocet="$(grep -Ec '^[[:space:]]*age1[0-9a-z]+[[:space:]]*$' <<< "$radky" || true)"
  echo "$pocet"
  [ "$pocet" -gt 0 ] || exit 3
}

prikaz="${1:-}"
[ $# -gt 0 ] && shift
case "$prikaz" in
  nahraj) nahraj "$@" ;;
  seznam) seznam ;;
  stahni) stahni "$@" ;;
  prijemci) prijemci "$@" ;;
  *) pouziti ;;
esac
