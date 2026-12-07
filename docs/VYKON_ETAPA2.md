# Výkon – etapa 2: prověření a plán

Stav: **prověřeno, ke schválení rozsahu** (7. 12. 2026). Navazuje na
etapu 1 (PR #62, `docs/ZATEZ.md` oddíl 8). Čísla z falešného backendu při
50 000 zakázek a CPU 4×, pokud není uvedeno jinak.

## Přehled

| oblast | zjištění | návrh | odhad |
|---|---|---|---|
| Statistiky | Karty a grafy už počítá server (`statistiky_prehled`, `statistiky_technici`). Prohlížeč navíc stahuje časy **všech** zakázek (7 sloupců, ~5 MB při 50k) pro grafy doby opravy. Plné řádky (36 sloupců) jen pro tabulku a export pro AI. **Oprava etapy 1:** 67 MB / 6,4 s bylo měřeno se záložním výpočtem (falešný backend RPC nevracel) – v provozu se plná sada bez tabulky nestahuje. | Grafy časů z nové agregace `statistiky_casy` (histogram / mediány po měsících) místo 50k řádků; tabulka po stránkách (`range` podle období), export pro AI stránkovaně. | 1–2 dny + migrace |
| Kalendář | Po etapě 1 37 MB (sloupce zúžené), pořád **všechny** zakázky a reklamace; po **každé** realtime změně znovu vše. | Načítat jen viditelné období (`expected_completion_at` / `created_at` v rozsahu týdne/měsíce + nedokončené po termínu); realtime změnu aplikovat na jeden řádek (payload obsahuje řádek) místo znovunačtení. | 1–2 dny |
| Realtime obecně | Kalendář a Statistiky na změnu reagují znovunačtením všeho; seznam zakázek už patchuje řádek. | Stejný vzor jako seznam: upsert/delete jednoho řádku. | v rámci bodů výš |
| Sklad v detailu | `useKatalogASklad` načte při **každém** otevření detailu celý sklad (13–14 dotazů). | Načíst jednou za servis, pak držet aktuální přes realtime `inventory_*` (jako ceník o pár řádků výš); znovu jen po návratu po výpadku. | 0,5 dne |
| Reklamace | `select *` všech reklamací (~2,4 MB z 8,7 MB při 10k). | Sada sloupců pro seznam jako u zakázek (`SLOUPCE_SEZNAMU_REKLAMACI`), plný řádek až v detailu (stejný vzor jako `jePlnyRadekZakazky`). | 1 den |
| Dnes | Ve falešném backendu se položka nezobrazí (podmíněná) – **nezměřeno**. | Změřit na Supabase v E2E servisu po nasazení etapy 1 (čtení, bez zakládání dat); optimalizovat jen pokud překročí limity. | 0,5 dne měření |
| Seskupení podle stavu – SMS odznaky | Načítají se pro **všechny** zakázky (po 180 id). | Jen pro vykreslené karty. | 0,5 dne |

## Měření po nasazení etapy 1 (bod 4 zadání)

- Na Supabase proti **E2E servisu** (žádné desítky tisíc nových zakázek
  v produkci bez samostatného schválení). Po nočním úklidu má E2E servis
  ~150 zakázek – pro 10k+ je potřeba buď schválit naplnění (≈10 000
  syntetických zakázek v E2E servisu, úklid je za 24 h sám smaže), nebo
  měřit na stagingu (`docs/STAGING_NAVRH.md`).
- Metriky: první řádek, celý seznam, úhoz, detail, objem dat, počet
  požadavků, halda; **medián a p95** z ≥ 10 průchodů (spec
  `e2e-vykon/seznam-zakazek.spec.ts` doplnit o p95).
- Limity (`e2e-vykon/rozpocty.ts`) beze změny.

## Pořadí

1. Sklad v detailu (nejlevnější, týká se každého otevření detailu).
2. Reklamace – sloupce seznamu.
3. Kalendář – období + realtime po řádcích.
4. Statistiky – `statistiky_casy` na serveru.
5. Dnes – změřit, pak rozhodnout.

Každý bod samostatný commit s měřením před/po stejným způsobem jako
etapa 1; migrace (bod 4) ke schválení zvlášť.
