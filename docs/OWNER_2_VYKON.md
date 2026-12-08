# Owner 2.0 – výkon (bod 34)

Měření databáze a klienta Owner 2.0 (`src/admin`, `servisadmin.html`) při 30, 300
a 1000 servisech, nalezené problémy, opravy a doporučení. Stav: větev
`admin/proud-H` z `admin/kostra` (8. 12. 2026).

## Shrnutí

- **DB:** nejhorší byly Centrum chyb (`owner_chyby_skupiny` 7,6 s při 1000
  servisech) a všechny dotazy na Owner tabulky s RLS `je_root_owner()` (funkce
  se volala pro každý řádek; `provize_polozky` 2,2 s). Po opravě 0,9 s / 16 ms.
  Zbylé pomalé dotazy jsou agregace v Růstu (1–3,6 s při 1000 servisech), které
  ze své podstaty čtou velkou část `tickets` – řešení je předpočítání, ne index.
- **Klient:** O(n²) seskupování v demo/analytice/ekonomice, celý `useAdminData`
  s novou identitou při každém renderu (přepočet souhrnů při každé změně hashe),
  ⌘K překresloval celou obrazovku. Ekonomika při 1000 servisech 1,5 s → 0,3 s vykreslení (0,6 s včetně
  prvního načtení líného modulu v dev režimu),
  Využití funkcí 1,7 s → 0,6 s, ⌘K 95–139 ms → 17 ms.
- **Bundle:** hlavní chunk `servisadmin` 1 202 kB (gzip 354 kB) → 609 kB
  (gzip 192 kB); těžké obrazovky jsou líné a stahují se v klidu na pozadí.

## Metodika

### Data

`scripts/owner-vykon/data.sql` – deterministický generátor (`setseed(0.34)`,
id z md5) do čisté DB se všemi migracemi:

```bash
KEEP_CLUSTER=1 PGPORT_TEST=55447 bash scripts/test-migrace-na-cisto.sh   # čistý cluster, nechá běžet
createdb -p 55447 -T jobi_sablona vykon_1000
psql -p 55447 -d vykon_1000 -v n=1000 -f scripts/owner-vykon/data.sql
```

Každý servis má 100–2 000 zakázek (`100 + (i·7919) mod 1901`), historii
(vznik + úpravy), portál, pracovní relace, SMS (2/3 servisů, 40 konverzací × 8
zpráv), úložiště, 150 chyb za 90 dní, platby a ceny, 24 faktur Jobi, náklady,
provize (každý 10. servis je partner), CRM, audit, feedback, aktivitu členů,
onboarding, entitlementy, pobočky a stavy.

| DB | servisů | zakázek | historie | error_logs | sms_messages | provize_polozky | velikost | generování |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| vykon_30 | 31 | 35 tis. | 65 tis. | 5 tis. | 6,4 tis. | 3,4 tis. | 74 MB | pár s |
| vykon_300 | 301 | 320 tis. | 591 tis. | 46,5 tis. | 64 tis. | 27,5 tis. | 478 MB | 24 s |
| vykon_1000 | 1001 | 1,05 mil. | 1,95 mil. | 155 tis. | 213 tis. | 90,7 tis. | 1,5 GB | 91 s |

### DB měření

`scripts/owner-vykon/mereni-db.mjs` – 41 dotazů, které Owner 2.0 volá (RPC
i přímé selecty přes PostgREST), seskupené podle obrazovek. Každý dotaz běží jako
role `authenticated` s JWT claims root ownera (stejně jako přes PostgREST, tj.
včetně RLS) přes `explain (analyze, format json)`: 1 zahřátí + 5 běhů, uvádí se
medián (min–max) v ms. SRF se počítají přes `count(*)`, ne `limit 0` (ten
funkci nespustí). `--plany` vypíše seq scany, `DOTAZY=regex` filtruje.

```bash
PGPORT=55447 node scripts/owner-vykon/mereni-db.mjs --db vykon_30,vykon_300,vykon_1000
```

Plány uvnitř funkcí: `auto_explain` (`log_nested_statements`,
`log_min_duration=0`, `log_level=notice`) v session.

### Klient

`scripts/owner-vykon/mereni-klient.mjs` – Playwright (Chromium headless) proti
dev serveru v demo režimu (`?demo=30|300|1000`, demo data generuje
`src/admin/demo.ts`). Měří se čas od akce (klik / klávesa / změna hashe) do
stavu, kdy je `.ow-page` vykreslena a nezůstal žádný skeleton (`.ow-skel`),
čekání přes `requestAnimationFrame`. Před měřením jeden zahřívací kontext,
pak 5 nových kontextů, medián (min–max). `--profil` vypíše CDP profil
nejdražších funkcí ze `src/`.

```bash
npx vite --config vite.config.admin.ts --port 1457 --strictPort &
node scripts/owner-vykon/mereni-klient.mjs --n 30,300,1000 --opakovani 5
```

Pozor: demo běží jen v dev režimu (nezminifikovaný React, Vite moduly po
jednom), absolutní čísla jsou proto horší než v produkci; důležité jsou
poměry a škálování 30 → 1000.

### Hardware a software

Apple M4 (10 jader), 16 GB RAM, macOS 27.0, interní SSD. PostgreSQL 17.11
(Homebrew, výchozí konfigurace, `shared_buffers` 128 MB), Node 24.12, Vite
7.3.6, React 19.2.3, Playwright 1.63.0 (Chromium). Měřeno na stroji, kde
běžely i jiné procesy (jiné worktree, dev servery) – rozptyl min–max je
v surových výstupech; jednotlivé odlehlé hodnoty (např. 30 servisů „před“) byly
přeměřeny bez souběhu.

## Výsledky – databáze (ms, medián z 5)

| Oblast | Dotaz | 30 před | 30 po | 300 před | 300 po | 1000 před | 1000 po |
|---|---|---:|---:|---:|---:|---:|---:|
| Přehled | owner_aktivita_servisu(30) | 14,3 | 14,8 | 152 | 143 | 488 | 465 |
| Přehled | platby_prehled(měsíc) | 3,55 | 3,51 | 32,0 | 30,9 | 110 | 104 |
| Přehled | jobi_faktury_servisy() | 3,19 | 3,13 | 27,5 | 27,5 | 93,2 | 92,4 |
| Přehled | sms_owner_prehled() | 1,11 | 1,15 | 6,98 | 9,81 | 21,8 | 19,0 |
| Analytika | owner_denni_rada(S, 30 d) | 2,07 | 2,10 | 2,16 | 2,25 | 2,66 | 2,27 |
| Analytika | owner_denni_rada(S, 730 d) | 5,90 | 5,90 | 12,0 | 6,87 | 6,12 | 6,00 |
| Analytika | owner_pouziti_funkci(30 d, S) | 9,10 | 9,70 | 22,6 | 9,20 | 11,7 | 10,8 |
| Analytika | owner_pouziti_funkci(30 d, vše) | 14,6 | 14,4 | 55,1 | 50,7 | 220 | 190 |
| Detail | owner_servis_profil(S) | 0,78 | 0,83 | 0,83 | 0,83 | 0,80 | 0,97 |
| Detail | crm 360: owner_audit servisu | 0,60 | 0,08 | 0,68 | 0,08 | 0,65 | 0,17 |
| Detail | crm 360: platby servisu | 0,22 | 0,21 | 0,39 | 0,36 | 0,20 | 0,20 |
| Ekonomika | owner_spotreba_servisu(měsíc) | 8,29 | 8,29 | 39,8 | 37,7 | 114 | 101 |
| Ekonomika | jobi_spotreba_prehled() | 9,80 | 9,13 | 22,3 | 16,7 | 85,7 | 77,4 |
| Ekonomika | naklady (24 měs.) | 56,3 | 1,58 | 76,0 | 2,01 | 120 | 3,11 |
| Ekonomika | provize_polozky (24 měs.) | 63,7 | 1,14 | 494 | 8,72 | 2177 | 16,0 |
| Ekonomika | platby_ceny (vše) | 1,71 | 0,09 | 16,8 | 0,47 | 54,2 | 1,26 |
| Ekonomika | faktury: jednorázové položky | 17,0 | 1,15 | 178 | 11,6 | 585 | 41,6 |
| Provize | provize_prehled(P) | 47,3 | 47,6 | 36,7 | 36,3 | 37,1 | 36,7 |
| Provize | provize_cekajici(P) | 12,9 | 13,4 | 11,5 | 12,1 | 13,5 | 13,4 |
| CRM | crm_zajemci | 1,45 | 0,09 | 13,8 | 0,71 | 46,8 | 1,02 |
| CRM | crm_ukoly | 1,26 | 0,23 | 11,6 | 0,56 | 34,3 | 1,07 |
| CRM | crm_zakaznici | 0,56 | 0,10 | 5,41 | 0,10 | 17,5 | 0,21 |
| CRM | crm_kontakty | 2,67 | 0,12 | 27,4 | 0,32 | 89,0 | 0,80 |
| CRM | crm_poznamky (požadavky 90 d) | 0,35 | 0,13 | 2,76 | 0,54 | 7,85 | 1,21 |
| CRM | owner_audit (100) | 1,76 | 0,08 | 1,82 | 0,10 | 1,82 | 0,08 |
| Provoz | owner_provoz_stav() | 3,70 | 3,91 | 30,7 | 27,5 | 73,9 | 73,2 |
| Provoz | owner_chyby_skupiny(7 d) | 234 | 37,9 | 2335 | 270 | 7587 | 913 |
| Provoz | owner_chyby_skupiny(30 d, S) | 227 | 15,2 | 2224 | 101 | 7243 | 329 |
| Provoz | owner_chyby_vyskyty(otisk) | 206 | 1,25 | 30,3 | 1,28 | 32,1 | 1,19 |
| Provoz | owner_diagnostika_servisu(S) | 4,24 | 4,37 | 2,29 | 2,27 | 2,11 | 2,75 |
| Provoz | owner_kontroly_integrity() | 1,41 | 1,53 | 12,7 | 12,3 | 39,5 | 39,7 |
| Provoz | owner_sms_doruceni(30) | 4,76 | 4,89 | 51,8 | 51,5 | 99,7 | 98,9 |
| Provoz | owner_verze() | 12,4 | 12,5 | 103 | 102 | 212 | 206 |
| Růst | rust_tydenni_rady(12) | 49,2 | 43,8 | 373 | 366 | 1344 | 1315 |
| Růst | rust_milniky_servisu() | 51,2 | 53,4 | 514 | 509 | 1737 | 1710 |
| Růst | rust_aktivita_obdobi(30 d) | 22,2 | 22,3 | 202 | 194 | 646 | 633 |
| Růst | rust_pouziti_obdobi(30 d) | 20,2 | 20,5 | 118 | 115 | 371 | 375 |
| Růst | rust_adopce_mesicne(12 měs.) | 108 | 114 | 1040 | 976 | 3655 | 3584 |
| Růst | rust_chyby_obdobi(30 d) | 0,91 | 0,91 | 6,01 | 7,28 | 20,6 | 20,3 |
| Feedback | feedback_pozadavky | 0,96 | 0,10 | 2,75 | 0,35 | 9,35 | 0,30 |
| Feedback | feedback_zdroje | 1,14 | 0,08 | 12,7 | 0,45 | 35,8 | 0,72 |

Řádky beze změny (Přehled, Analytika, Provoz kromě chyb, Růst) se liší jen
šumem měření.

## Výsledky – klient (ms, medián z 5, dev režim)

| Akce | 30 před | 30 po | 300 před | 300 po | 1000 před | 1000 po |
|---|---:|---:|---:|---:|---:|---:|
| Přehled – načtení stránky | 405 | 281 | 435 | 310 | 646 | 406 |
| Seznam servisů | 55 | 54 | 158 | 147 | 205 | 151 |
| Filtr pohledu (Pozornost) | 33 | 30 | 83 | 63 | 135 | 69 |
| Řazení (Zakázky 30 d ↓) | 47 | 46 | 69 | 57 | 111 | 60 |
| Hledání v seznamu | 28 | 25 | 30 | 26 | 78 | 27 |
| Další stránka (100 → 200) | 46 | 45 | 110 | 80 | 275 | 88 |
| ⌘K – otevření palety | 15 | 11 | 139 | 24 | 95 | 24 |
| ⌘K – hledání „novak“ | 42 | 36 | 27 | 38 | 41 | 37 |
| Detail servisu (Souhrn) \* | 86 | 355 | 168 | 396 | 531 | 521 |
| Ekonomika \* | 73 | 358 | 135 | 431 | 1477 | 588 |
| Platby \* | 49 | 341 | 278 | 499 | 599 | 691 |
| Využití funkcí (adopce) | 460 | 458 | 612 | 480 | 1712 | 585 |
| Onboarding | 26 | 32 | 37 | 28 | 79 | 26 |
| Obchod – zájemci | 31 | 32 | 41 | 32 | 73 | 30 |
| Zpět na Přehled | 32 | 32 | 48 | 32 | 77 | 32 |

\* Detail, Ekonomika a Platby jsou po změně líné chunky. V dev režimu jejich
první otevření v nové záložce zahrnuje načtení desítek nezabalených modulů
z Vite (proto ~350–700 ms i při 30 servisech, nezávisle na objemu dat). Měření
otevírá obrazovku hned po Přehledu; v běžném provozu se chunky stáhnou
v klidu na pozadí (`predNactiObrazovky`) a v produkci jde o jeden soubor
(gzip 8–38 kB). Čistý čas vykreslení (bez načtení modulu) odpovídá tabulce
„po“ před líným načítáním: Detail 52 / 117 / 240 ms, Ekonomika 49 / 130 /
300 ms, Platby 43 / 175 / 351 ms.

## Výsledky – bundle (`npx vite build --config vite.config.admin.ts`)

| Chunk | před | po |
|---|---:|---:|
| `servisadmin` (JS, vstup) | 1 201,7 kB (gzip 353,7) | 608,9 kB (gzip 192,1) |
| `servisadmin` (CSS) | 122,34 kB | 122,34 kB (bajtově totožné) |
| `DetailServisu` | – | 132,5 kB (gzip 37,9) |
| `Ekonomika` | – | 95,1 kB (gzip 26,6) |
| `Provoz` | – | 92,9 kB (gzip 26,1) |
| `ProvizePanel`, `SpotrebaPanel`, `DiagnostikaServisu` | – | 36–42 kB každý |
| `Provize`, `Platby`, `FakturyJobiPanel`, `Feedback`, `Oznameni`, `Faktury`, `Porovnani`, `Report`, … | – | 1,6–29 kB |

Složení původního chunku (z source map): react-dom 179 kB, původní panely
`src/pages/Settings` 148 kB (jen pro Peníze/Ekonomiku), ekonomika 138 kB,
provoz 123 kB, obrazovky 106 kB, růst 101 kB, crm 98 kB. Ve vstupu zůstává
React, kostra, Přehled, seznam servisů, ⌘K, analytika, CRM a Růst (Využití
funkcí, Onboarding, Obchod) – tedy vše, co potřebuje první obrazovka a paleta.

CSS líných obrazovek (`ekonomika.css`, `provoz.css`, `servis.css`,
`provize.css`) se dál importuje ze `src/admin/main.tsx`, aby zůstalo
v hlavním CSS a vzhled se nezměnil (ověřeno shodným hashem souboru).

## Nalezené problémy a opravy

### DB

1. **Centrum chyb počítalo otisk pro celou tabulku `error_logs`.**
   `_chyba_otisk(code, message)` (md5 z hlášky normalizované 10 regexy, ~40 µs)
   je `set search_path`, neinlinuje se a `owner_chyby_skupiny` ho volala pro
   každý řádek – i mimo zvolené období kvůli „prvnímu výskytu vůbec“.
   `owner_chyby_vyskyty` totéž při hledání výskytů jedné skupiny.
   *Oprava* (`20261227800000_owner_vykon.sql`): výrazový index
   `error_logs_otisk_cas (_chyba_otisk(code, message), created_at desc)` a
   přepis `owner_chyby_skupiny` – otisk jen pro řádky v období, první výskyt
   vůbec přes index jen pro otisky z období. Výstup funkce je stejný (SQL test).
   7,6 s → 0,9 s (7 dní), 7,2 s → 0,33 s (30 dní, jeden servis), výskyty
   32 ms → 1,2 ms.
2. **RLS `using (je_root_owner())` se vyhodnocovala pro každý řádek.**
   `je_root_owner()` je `security definer` se `set search_path` → planner ji
   neinlinuje ani nepovažuje za konstantu, ~19 µs × počet řádků. Zabalení do
   `(select public.je_root_owner())` z ní udělá InitPlan (jednou za dotaz).
   *Oprava:* `20261227800100_owner_vykon_rls.sql` (nové Owner 2.0 tabulky:
   CRM, feedback, náklady, audit, platby_audit/casti/ceny, provize_prijmy,
   jobi_faktury_rozpis, clen_aktivita, onboarding_kroky, oznameni_prijemci),
   `…800200_…provize_polozky.sql`, `…800300_…jobi_faktury.sql` (u
   `jobi_faktury_cteni` navíc `(select auth.uid())`). Výrazy politik se mění
   jen syntakticky; SQL test ověřuje, že vlastník servisu dál nevidí provize
   ani CRM a u faktur jen své. `provize_polozky` 2 177 → 16 ms, faktury
   585 → 42 ms, CRM 35–89 → ~1 ms.
3. **Zvažováno a nepřidáno:** částečný index `tickets(created_at)` pro Růst
   (bez měřitelného zlepšení – dotazy stejně čtou většinu tabulky); globální
   index `sms_messages(sent_at)` (`owner_sms_doruceni` 99 ms při 1000 je
   přijatelné).

### Klient

| Problém | Kde | Oprava |
|---|---|---|
| `useAdminData` vracel nový objekt při každém renderu → `sestavSouhrny` (~40 ms při 1000) při každé změně hashe | `data.ts` | `useMemo` nad `{...data, obnov}` |
| ⌘K otevření/zavření překreslilo celou obrazovku (seznam 1000 řádků) | `Servisy.tsx`, `Prehled.tsx` | `React.memo` |
| Demo/analytika filtrovaly všechny řádky pro každý servis (O(n²)) | `analytika/demo.ts`, `analytika/zdroj.ts` | seskupení do `Map` jednou |
| `stavVyuctovani` filtroval příjmy pro každé vyúčtování (O(n²)) | `ekonomika/model.ts`, `ProvizePrijmy.tsx` | `prijmyPodleVyuctovani` → `Map` |
| `souhrny.some` uvnitř filtru (O(n²)) | `rust/Report.tsx` | `Set` id |
| Řazení počítalo klíč a `localeCompare` při každém porovnání | `prehled.ts` | klíč jednou, sdílený `Intl.Collator` |
| `toLocaleString` vytváří formátovač při každém volání | `format.ts` | sdílené `Intl.NumberFormat` / `DateTimeFormat` |
| Demo data se generovala znovu při každém `obnov` | `demo.ts` | cache 60 s podle `?demo=` (jen dev) |
| 1,2 MB vstupní chunk | `AdminApp.tsx` | `React.lazy` + `Suspense` pro detail, Peníze, Provoz, Růst/Porovnání/Feedback/Oznámení/Report; přednačtení přes `requestIdleCallback` |

Testy: `src/admin/vykon.test.ts` (21 testů) – nové řazení dává totéž co staré
pro všechny sloupce a směry na 400 náhodných servisech, formátovače totéž co
`toLocaleString`, `souhrnProvizi`/`stavVyuctovani` totéž co před změnou.
SQL: `supabase/tests/owner_vykon.sql`.

## Migrace, zámky a nasazení

| Migrace | Co | Zámek | Riziko |
|---|---|---|---|
| `20261227800000_owner_vykon.sql` | `create index if not exists error_logs_otisk_cas`, `create or replace owner_chyby_skupiny` | SHARE na `error_logs` po dobu stavby indexu (zápisy chyb čekají) | error_logs drží ~30 dní → desítky ms. Při velké tabulce založit předem `create index concurrently if not exists …` mimo transakci (postup v hlavičce migrace). |
| `20261227800100_owner_vykon_rls.sql` | `alter policy` na Owner 2.0 tabulkách | ACCESS EXCLUSIVE na každé dotčené tabulce (krátce) | Tabulky zatím nejsou v produkci; `lock_timeout 3s` – při čekání migrace selže místo blokování. |
| `20261227800200_…_provize_polozky.sql` | `alter policy provize_polozky_root` | ACCESS EXCLUSIVE na `provize_polozky` | Produkční tabulka → samostatná migrace (poučení z deadlocku 7. 12.), `lock_timeout 3s`. |
| `20261227800300_…_jobi_faktury.sql` | `alter policy jobi_faktury_cteni` | ACCESS EXCLUSIVE na `jobi_faktury` | Totéž; čte ji i servisní aplikace. |

- **Výrazový index a změna normalizace:** po `create or replace` funkcí
  `_chyba_normalizace` / `_chyba_otisk` je nutné
  `reindex index concurrently public.error_logs_otisk_cas;` – jinak by
  vyhledání podle otisku vracelo neúplné výsledky. Poznámka je v hlavičce
  migrace.
- **Zápis do `error_logs`** nově spočítá jeden otisk (~40 µs) – zanedbatelné.
- **Rollback:** `drop index …` a vrácení těla funkce z
  `20261223100000_owner_provoz.sql`; u politik vrátit `using (je_root_owner())`
  (funkčně totožné, jen pomalejší).

## Doporučení (neřešeno v tomto bodě)

1. **Růst při > 300 servisech:** `rust_adopce_mesicne` 3,6 s, `rust_milniky`
   1,7 s, `rust_tydenni_rady` 1,3 s při 1000 servisech – seq scan `tickets`
   / `ticket_history` je podstata dotazu. Řešení: denní agregát (materializovaný
   pohled nebo tabulka plněná cronem) po servisu × den × metrika; Owner pak čte
   stovky řádků místo milionů.
2. **`owner_aktivita_servisu`** (Přehled, 0,47 s při 1000) – stejný agregát.
3. **error_logs při velkém objemu:** místo výrazového indexu uložený sloupec
   `otisk` (generated column nebo trigger), aby se otisk nepočítal při každém
   REINDEXu a šel zobrazit.
4. **`provize_prehled`** není stránkovaný a má korelované poddotazy; dnes
   ~37–48 ms, roste s historií jednoho partnera, ne s počtem servisů. Stránkovat
   při > ~1 000 vyúčtováních.
5. **Zbylé produkční politiky s `je_root_owner()`** (platby, platby_nastaveni,
   jobi_* tabulky mimo faktury) zabalit stejně – každou tabulku samostatnou
   migrací s `lock_timeout`.
6. **Seznam servisů:** stránkování po 100 je dostatečné; virtualizace by
   pomohla až při „Zobrazit vše“ (dnes ~150 ms při 1000).
7. **Vstupní chunk** (609 kB) dál zmenšit vyčleněním CRM a Růstu (~200 kB)
   – zatím ponecháno, protože jsou v ⌘K a na Přehledu.

## Co nelze změřit lokálně

- **Edge funkce** (`services-list`, `entitlements-manage`, `error-logs-list`)
  – cold start, latence Deno runtime a jejich dotazy na produkčních datech.
- **Síť a PostgREST:** latence k Supabase (EU), serializace JSON velkých
  odpovědí, limity `max_rows`.
- **CPU a paměť instance Supabase** (sdílený plán je výrazně pomalejší než M4;
  čísla DB berte jako relativní).
- **Produkční build s demo daty** – demo je jen v dev režimu, takže klientská
  čísla obsahují dev režii Reactu a Vite; produkce bude rychlejší.
- **Reálné rozložení dat** (počty zakázek a chyb na servis, délka textů) a
  souběh s ostatními uživateli DB.

## Ověření

`npx tsc --noEmit -p .`, `npx vitest run src/admin` (255 testů),
`npx eslint src/admin --max-warnings 0` a
`PGPORT_TEST=55447 SQL_TESTY=1 bash scripts/test-migrace-na-cisto.sh` (všechny
SQL testy včetně `owner_vykon.sql`, souběhu a porovnání RLS) prošly.
Výjimka: `owner_rust_analytika.sql` padá kolem půlnoci („aktivní dny bez úkonů
majitele Jobi: čekal jsem 2, je 1“) – test vkládá historii `now() - 1 h / 2 h`
a počítá dny v Europe/Prague. Padá stejně i na DB bez migrací tohoto bodu, jde
o křehký test (mimo rozsah bodu 34).
