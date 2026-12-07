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

| Proud | Stav | Větev / commity | Poznámka |
|---|---|---|---|
| A | spuštěno | – | |
| B | spuštěno | – | |
| C | hotovo (čeká na sloučení) | `admin/proud-c-provoz` | Provoz 11–18, docs/owner2/proud-C.md; migrace 20261223100000 čeká na schválení nasazení |
| D | spuštěno | – | |
| F | spuštěno | – | |
| Integrace | čeká na proudy | – | |

## Rozhodnutí

- Paralelizace podle oblastí s oddělenými adresáři a časovými rozsahy migrací, aby
  slučování do `admin/kostra` nekonfliktovalo; sdílené soubory (`smerovani.ts`,
  `AdminApp.tsx`, `admin.css`, `data.ts`) mění proudy jen minimálně, slučuje hlavní session.
- Migrace etap 5–8 mají časová razítka **po** všech migracích etapy 4 (žádné předbíhání).
