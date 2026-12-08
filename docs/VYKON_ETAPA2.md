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
  měřit na stagingu (`jobi-interni:docs/STAGING_NAVRH.md`).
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

## Výsledky (7. 12. 2026)

### Skutečná velikost dat v produkci (jen čtení)

Největší servis: 4 293 zakázek, 146 reklamací; sklad má 4 servisy, nejvíc
37 produktů (p90 17). Podle toho:

- **Reklamace, Statistiky, Dnes** – zatím beze změny (schváleno). Dnes při
  50 000 zakázkách 0,3 s / 4,8 MB, při 100 000 2,0 s / 9,7 MB.
- **Sklad v detailu** – odloženo: ~10 malých souběžných dotazů, které
  vykreslení detailu neblokují, sklady do 37 položek. Jednoduchá úprava
  (cache) by ukazovala zastaralý stav skladu; bezpečná (realtime
  invalidace skladu i rezervací) není jednoduchá. Přínos neodpovídá riziku.

### Kalendář (hotovo)

- Aktivní položky jednou (agenda je potřebuje všechny), dokončené jen na
  časové ose, jen když je filtr stavů pouští (výchozí filtr = jen aktivní),
  a jen pro zobrazené období ±1 období (`Calendar/nacitani.ts`).
- Realtime: nová / změněná / smazaná zakázka nebo reklamace se zapracuje
  po jednom řádku z payloadu, bez dotazu. Změna stavu přesune položku mezi
  aktivní a dokončené; smazání i koš (`deleted_at`) ji odstraní.
- Po obnovení spojení (realtime se znovu přihlásí) se načte znovu – změny
  z výpadku nepřijdou. Návrat na kartu / stáří dat beze změny
  (`obnovaKalendare.ts`).
- Pobočka: filtr zůstává v prohlížeči nad načtenými řádky (beze změny).
  Oprávnění: dotazy i realtime jdou přes RLS přihlášeného.
- Časy: hranice období v místním čase, do dotazu jako okamžik; testy
  přechodu letní/zimní čas (`nacitani.test.ts`, spuštěno v Europe/Prague
  i America/New_York).

Falešný backend, CPU 4× (`e2e-vykon/mock-kalendar.spec.ts`), před → po:

| zakázek | otevření | změna od kolegy (nová / termín / smazání) |
|---|---|---|
| 1 000 | 8 dotazů, 732 kB → 4 dotazy, 176 kB | celý kalendář → **0 dotazů, 0 kB** |
| 10 000 | 20 dotazů, 7,3 MB, 0,9 s → 8 dotazů, 1,8 MB, 0,2 s | 18 dotazů, 7,3 MB, 0,5–0,9 s → **0 dotazů, 0 kB, 0,07–0,14 s** |
| 50 000 | 69 dotazů, 37 MB → 20 dotazů, 8,9 MB, 1,1 s | celý kalendář → **0 kB, 0,2–0,9 s** |
| 100 000 | 126 dotazů, 73 MB, 8,0 s → 36 dotazů, 17,8 MB, 1,9 s | 125 dotazů, 73 MB, 8,8–11,3 s → **0 kB, 0,3–1,1 s** |

Dokončené na časové ose (filtr „Všechny“, měsíc ±1): 10k 683 kB, 100k 5,4 MB.

Zbývá: přepnutí na časovou osu vykresluje pruh pro každou aktivní
položku (falešná data mají ~27 % aktivních → 100k: 8 s bez jediného
dotazu, stejně jako dřív). Skutečné servisy mají aktivních zakázek
řádově stovky; řešit jen pokud to potvrdí měření na stagingu.

### Kalendář – cílené ověření realtime (7. 12. 2026)

`e2e-vykon/mock-kalendar-opravneni.spec.ts`. Falešný backend napodobuje RLS
poboček: řádek mimo povolené pobočky dotaz nevrátí a realtime změnu, po
které řádek není vidět, nepošle (jako Supabase Realtime).

| scénář | výsledek |
|---|---|
| Přesun do jiné povolené pobočky | změna přijde, filtr aktivní (domovské) pobočky ji schová; přesun zpět ji hned ukáže |
| Přesun do pobočky, kterou člen nevidí | realtime nepošle nic (RLS). Položka zmizí **pojistkou omezeného člena po 60 s** (`POJISTKA_OMEZENY_MS`, jedno načtení aktivních, 18 dotazů); u neomezeného po 5 min nebo hned po návratu do kalendáře. Přesun zpět přijde jako nová položka. |
| Ztráta oprávnění (správce odebere pobočku) | po návratu do kalendáře položky pobočky zmizí; jinak nejpozději pojistka |
| Výpadek spojení | po opětovném přihlášení odběru se načte znovu, změna z doby výpadku je vidět |
| Změna během načítání (obnova i nové období) | změny přijaté během dotazu se po odpovědi zapracují znovu (`prehrajZmeny`) – starší snímek je nepřepíše; ověřeno pro novou zakázku při obnově a smazání dokončené při přechodu na týden mimo okno |

**Nalezená chyba mimo Kalendář:** u člena omezeného na pobočky
(`branch_ids` / `branch_only`) se `BranchContext` zacyklil – pobočky
a členství se stahovaly pořád dokola (> 1 000 dotazů za 8 s). V produkci
se týká 1 člena v 1 servisu. Oprava je samostatný commit (a samostatné PR
do `main`), tady převzatá kvůli ověření.

Měření `mock-kalendar` při 10 000 beze změny (otevření 8 dotazů / 1,8 MB,
změna od kolegy 0 dotazů / 0 kB).
