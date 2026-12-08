#!/bin/bash
# Sestaví SPOLEČNÝ výstup pro Cloudflare Pages:
#   /          – marketingový web (web/)
#   /servis/   – webová verze aplikace
#   /servisadmin/ – Jobi admin (jen pro majitele Jobi)
#
# Díky tomu stačí jeden Pages projekt a jedna doména (appjobi.com).
# Výstup: dist-site/
#
# Cloudflare Pages:
#   Build command:  npm ci && npm run build:site
#   Output dir:     dist-site

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$SCRIPT_DIR/.."
cd "$ROOT"

OUT="$ROOT/dist-site"
APP_PATH="servis"
ADMIN_PATH="servisadmin"

echo "==> Úklid $OUT"
rm -rf "$OUT"
mkdir -p "$OUT"

echo "==> Marketingový web -> /"
cp -R web/. "$OUT"/
# README do nasazení nepatří
rm -f "$OUT/README.md"

# Stavová stránka volá Supabase REST s veřejným (publishable) klíčem. V repu
# je jen zástupný text, hodnota přijde z prostředí buildu (Cloudflare Pages:
# VITE_SUPABASE_PUBLISHABLE_KEY, záložně starý VITE_SUPABASE_ANON_KEY).
VEREJNY_KLIC="${VITE_SUPABASE_PUBLISHABLE_KEY:-${VITE_SUPABASE_ANON_KEY:-}}"
if [ -n "$VEREJNY_KLIC" ]; then
  if ! printf '%s' "$VEREJNY_KLIC" | grep -Eq '^[A-Za-z0-9_.-]+$'; then
    echo "Veřejný klíč Supabase má nečekané znaky – stavová stránka ho nedostane." >&2
  else
    sed -i.bak "s|%%SUPABASE_PUBLISHABLE_KEY%%|$VEREJNY_KLIC|" "$OUT/status.html" && rm -f "$OUT/status.html.bak"
  fi
else
  echo "Upozornění: bez VITE_SUPABASE_PUBLISHABLE_KEY stavová stránka volá REST bez klíče." >&2
fi

echo "==> Aplikace -> /$APP_PATH/"
JOBI_WEB_BASE="/$APP_PATH/" npm run build:web
mkdir -p "$OUT/$APP_PATH"
cp -R dist-web/. "$OUT/$APP_PATH"/

echo "==> Jobi admin -> /$ADMIN_PATH/"
# Typy už zkontroloval build:web výše (stejný tsconfig), proto jen vite build.
npm run build:admin
mkdir -p "$OUT/$ADMIN_PATH"
cp -R dist-admin/. "$OUT/$ADMIN_PATH"/

echo "==> Skládám _headers"
# Hlavičky marketingového webu + aplikace + adminu (mají své prefixy).
{
  cat web/_headers 2>/dev/null || true
  echo ""
  cat dist-web/_headers 2>/dev/null || true
  echo ""
  cat dist-admin/_headers 2>/dev/null || true
} > "$OUT/_headers"
rm -f "$OUT/$APP_PATH/_headers" "$OUT/$ADMIN_PATH/_headers"

echo "==> robots.txt do KOŘENE"
# robots.txt platí jen v kořeni domény; v /servis/ by ho roboti ignorovali.
# Aplikace je záložní nástroj pro servisy, nemá se indexovat.
cat > "$OUT/robots.txt" <<ROBOTS
# appjobi.com
# Webová verze Jobi (/servis/) je neveřejný záložní nástroj pro servisy.
User-agent: *
Disallow: /$APP_PATH/
Disallow: /$ADMIN_PATH/
Disallow: /z/

Sitemap: https://appjobi.com/sitemap.xml
ROBOTS

echo "==> sitemap.xml z existujících stránek ve web/"
# Cloudflare Pages servíruje stránky bez přípony (/funkce), proto je tak
# uvádíme i tady. Do mapy nepatří: 404, /status (noindex), portál /z/ a
# soubory, které nejsou stránky. Stránka, která ve web/ neexistuje, se do
# mapy nedostane sama.
SITEMAP="$OUT/sitemap.xml"
{
  echo '<?xml version="1.0" encoding="UTF-8"?>'
  echo '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
  (cd web && find . -name '*.html' ! -path './z/*' ! -name '404.html' ! -name 'status.html' | sed 's|^\./||' | sort) | while read -r f; do
    case "$f" in
      index.html) loc="/" ;;
      */index.html) loc="/${f%/index.html}" ;;
      *) loc="/${f%.html}" ;;
    esac
    mod="$(git log -1 --format=%cs -- "web/$f" 2>/dev/null || true)"
    [ -z "$mod" ] && mod="$(date +%Y-%m-%d)"
    echo "  <url><loc>https://appjobi.com${loc}</loc><lastmod>${mod}</lastmod></url>"
  done
  echo '</urlset>'
} > "$SITEMAP"
echo "  $(grep -c '<loc>' "$SITEMAP") adres v sitemap.xml"

echo ""
echo "Hotovo: $OUT"
echo "  /            $(ls "$OUT" | grep -c . ) položek"
echo "  /$APP_PATH/  $(ls "$OUT/$APP_PATH" | wc -l | tr -d ' ') položek"
echo "  /$ADMIN_PATH/  $(ls "$OUT/$ADMIN_PATH" | wc -l | tr -d ' ') položek"
echo ""
echo "Lokální kontrola:"
echo "  python3 -m http.server 8080 --directory dist-site"
echo "  -> http://localhost:8080/  a  http://localhost:8080/$APP_PATH/"
