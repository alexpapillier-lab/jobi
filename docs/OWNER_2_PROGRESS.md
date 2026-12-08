# Owner 2.0 – průběžný stav etap 5–8

Soubor pro bezpečné navázání (vyčerpání kontextu, limit). Aktualizuje se po každém bloku.
Zadání: „MASTER PROMPT: kompletní dokončení produktu“ (7. 12. 2026). Bod 36 (jednotná
demo data) majitel vynechal – demo se jen udržuje funkční, nové moduly ho nemusí plnit.

## Rozdělení práce (paralelně, každý proud ve vlastním worktree a větvi z `admin/kostra` @ cae8398)

| Proud | Body zadání | Adresář kódu | Migrace (časový rozsah) | Port čisté DB | Port dev serveru |
|---|---|---|---|---|---|
| A – CRM | 4–9 (CRM, pipeline, poznámky/úkoly, příležitosti, časová osa + Owner Audit Trail, uložené pohledy, ⌘K) | `src/admin/crm/` | `20261221100000`–`20261221199999` | 55441 | 1451 |
| B – Profil a správa servisu | 1–3, 10 (profil, tarify/moduly/nároky, tým/pobočky/integrace, životní cyklus) | `src/admin/servis/` | `20261222100000`–`20261222199999` | 55442 | 1452 |
| C – Provoz | 11–18 (stav Jobi, chyby, diagnostika, Release Center, feature flags, SMS, spotřeba, incidenty a integrita) | `src/admin/provoz/` | `20261223100000`–`20261223199999` | 55443 | 1453 |
| D – Růst a analytika | 19–25 (zdraví, porovnání, adopce, onboarding/konverze, Feedback, oznámení, měsíční report) | `src/admin/rust/` | `20261224100000`–`20261224199999` | 55444 | 1454 |
| F – Finance a parita | 27 (Ekonomika, Platby, Náklady, scénář, grafy), 30 (Provize nově + parita), 31 (audit výpočtů) | `src/admin/ekonomika/`, `finance/`, `provize/` | `20261225100000`–`20261225199999` | 55445 | 1455 |
| Hlavní session | 26, 28, 29 (design, mobil, UX napříč), 32–35, 37–41 (bezpečnost, soukromí, výkon, testy, vizuální kontrola, nasazení, dokumentace, PR) | sdílené soubory, integrace | – | 55432 | 1440/1441 |

Sdílená lokální Supabase (54321/54322) se **nikdy neresetuje**; každý proud do ní pouští
jen své migrace přes psql a testovací data maže.

## Stav

| Proud | Stav | Větev | Poznámka |
|---|---|---|---|
| A – CRM | hotovo, sloučeno | `owner2/proud-a-crm` | docs/owner2/proud-A.md; migrace 20261221100000/110000/120000 |
| B – profil servisu | hotovo, sloučeno (5fa8f54) | `admin/proud-b-servis` | docs/owner2/proud-B.md; migrace 20261222100000 |
| C – provoz | hotovo, sloučeno | `admin/proud-c-provoz` | docs/owner2/proud-C.md; migrace 20261223100000 |
| D – růst | hotovo, sloučeno | `admin/proud-d-rust` | docs/owner2/proud-D.md; migrace 20261224* |
| F – finance | hotovo, sloučeno (c285e12) | `admin/proud-f-finance` | docs/owner2/proud-F.md; bez migrace |
| Integrace | probíhá (hlavní session) | `admin/kostra` | |

## Rozhodnutí

- Paralelizace podle oblastí s oddělenými adresáři a časovými rozsahy migrací, aby
  slučování do `admin/kostra` nekonfliktovalo; sdílené soubory (`smerovani.ts`,
  `AdminApp.tsx`, `admin.css`, `data.ts`) mění proudy jen minimálně, slučuje hlavní session.
- Migrace etap 5–8 mají časová razítka **po** všech migracích etapy 4 (žádné předbíhání).

## Lint – vysvětlení „2 vs. 837 varování“ (bod 35)

- „2 varování“ z dřívějších etap = `npx eslint src/admin` (jen adresář adminu).
- „837 varování“ = `npm run lint` nad celým `src` (CI hlídá jen chyby, `--max-warnings=9999`).
- Stejný příkaz na aktuálním `main` (7ff530c, 7. 12. 2026): **818 varování, 0 chyb**.
  Rozdíl +19 je celý v `src/admin`: 2 starší v `data.ts` (`set-state-in-effect`) + 17
  v Ekonomice (`only-export-components`, „memoization could not be preserved“).
  Opravu Ekonomiky dostal proud F; `data.ts` opraví hlavní session při integraci.
  Zbytek (`no-explicit-any` 651 atd.) je mimo Owner – nemění se.

## Hotovo v hlavní session

- `docs/OWNER_2_ZASADY_TELEMETRIE.md` – samostatný návrh zásad (bod 33).
- 7. 12. 2026: majitel v chatu schválil text zásad pro telemetrii beze změn → zapracováno do `web/ochrana-osobnich-udaju.html` (v1.2). Telemetrie (migrace `20261218140000` + klient) může jít do nasazovacího plánu; spuštění migrace dál jen přes koordinační session.
- Sloučeno: proud B (5fa8f54), proud F (c285e12). Úkoly pro integraci z F: A11 roční faktura manažersky po 1/12; `prehled.ts` „po splatnosti“ na definici Plateb; sdílené `.ow-dialog form { display: contents }`.
- Sloučeny všechny proudy (A, B, C, D, F) a `origin/main` (7ff530c). **Přejmenování migrací**: `main` mezitím dostal `20261218120000_sms_dorucenky` (nasazenou), takže nespuštěné `20261218100000_owner_agregace` a `20261218110000_owner_telemetrie` by byly starší než už nasazená migrace (`db push` by je bez `--include-all` odmítl). Přejmenováno na `20261218130000_owner_agregace` a `20261218140000_owner_telemetrie` (obsah beze změny); totéž ve větvi `nasazeni/owner-agregace`.

## Etapa 8 – stav 8. 12. 2026

| Proud | Větev | Výsledek | Sloučeno |
|---|---|---|---|
| G bezpečnost | `admin/proud-G` | audit 7 rolí, 6 oprav, migrace `20261226100000`, `OWNER_2_BEZPECNOST.md` | ano |
| H výkon | `admin/proud-H` | 4 migrace `202612278000xx`, klient lazy-load, `OWNER_2_VYKON.md` | ano |
| I vzhled a mobil | `admin/proud-I` | 27 oprav, snímky `owner2/final/`, `OWNER_2_VZHLED.md` | ano |
| J testy | `admin/proud-J` | 19 kroků `owner_tok.sql`, E2E demo, `OWNER_2_TESTY.md` | ano |

Rozhodnutí majitele 8. 12.: zkušební přímo (`20261226110000`), oznámení jen pro otevřený servis,
audit na serveru později, TRUNCATE plošně v PR #102. Po sloučení všeho a `main` (3e7e739):
tsc OK, vitest 2911 OK, eslint src/admin 0, čistá DB 37 SQL testů OK. Akceptace: `OWNER_2_AKCEPTACE.md`.
