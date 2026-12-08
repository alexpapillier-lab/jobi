# Owner 2.0 – akceptace etap 5–8

Stav k 8. 12. 2026, větev `admin/kostra`, draft PR [#92](https://github.com/alexpapillier-lab/jobi/pull/92).
**Nic není nasazené.** „Hotovo“ znamená implementováno a otestováno lokálně (čistá DB,
unit testy, prohlížeč nad demo daty); produkční ověření proběhne až po nasazení
([OWNER_2_NASAZENI.md](OWNER_2_NASAZENI.md), sekce 6).

Legenda: ✅ hotovo · 🟡 hotovo s omezením (popsáno) · ⏸ záměrně odloženo / čeká na rozhodnutí.

## Etapa 5 – CRM a správa servisu

| # | Bod | Stav | Kde / poznámka |
|---|---|---|---|
| 1 | Profil servisu | ✅ | Detail → Profil (`owner_servis_profil`), akce nahoře, historie, CRM sloty |
| 2 | Tarify, moduly, nároky | ✅ | Předplatné a moduly; dialogy s náhledem dopadu; prodloužení zkušebního přímo (rozhodnutí 8. 12.) |
| 3 | Tým, pobočky, integrace | 🟡 | Tým a integrace; pobočky člena a přidělování technika jen v záloze „Původní panel“ (nastavení servisu) |
| 4 | Customer CRM | ✅ | `crm_*`, Obchod |
| 5 | Zájemci a pipeline | 🟡 | Kanban; na telefonu bez přetahování (fáze se mění výběrem) |
| 6 | Poznámky, úkoly | ✅ | Obchod → Úkoly, v detailu servisu; „Hotovo“ jedním klepnutím |
| 7 | Příležitosti | ✅ | Obchod → Příležitosti + signály z dat (v reportu „není v MRR“) |
| 8 | Historie a audit | 🟡 | Owner Audit Trail; audit nároků/předplatného/týmu zapisuje klient po akci – přesun na server odložen (rozhodnutí 8. 12., ROADMAP) |
| 9 | Uložené pohledy, ⌘K | ✅ | pohledy v prohlížeči; ⌘K: obrazovky, servisy, rychlé akce |
| 10 | Životní cyklus servisu | ✅ | deaktivace/aktivace, export, smazání (původní akce, nové místo) |

## Etapa 6 – provoz

| # | Bod | Stav | Poznámka |
|---|---|---|---|
| 11 | Globální stav Jobi | ✅ | Provoz → Stav Jobi |
| 12 | Centrum chyb | ✅ | skupiny podle otisku, stavy, export CSV (ochrana proti vzorcům) |
| 13 | Diagnostika servisu | ✅ | Provoz → Diagnostika i záložka v detailu |
| 14 | Release Center | 🟡 | verze webu/desktopu z telemetrie; Windows/iOS vydání „neevidováno“ (chybí zdroj dat) |
| 15 | Feature flags | 🟡 | správa hotová, neobchází RLS ani placené nároky; v zákaznické aplikaci nezapojeno (samostatné schválení) |
| 16 | SMS infrastruktura | ✅ | vše z původního panelu + segmenty, nedoručené, odhad nákladů; žádná testovací SMS |
| 17 | Spotřeba a kapacita | ✅ | |
| 18 | Incidenty a integrita | ✅ | `owner_incidenty`, kontroly integrity |

## Etapa 7 – růst

| # | Bod | Stav | Poznámka |
|---|---|---|---|
| 19 | Zdraví a riziko odchodu | ✅ | signály místo skóre, napojeno na CRM |
| 20 | Porovnání servisů | ✅ | |
| 21 | Produktová analytika | 🟡 | adopce a aktivita z telemetrie – plná data až po nasazení telemetrie (krok 4) |
| 22 | Onboarding a konverze | ✅ | napojeno na CRM zdroje získání |
| 23 | Feedback Center | ✅ | slučování/rozdělení, audit |
| 24 | Oznámení zákazníkům | 🟡 | koncept → výslovné zveřejnění s potvrzeným počtem; jen pro otevřený servis (rozhodnutí 8. 12.); **nic nezveřejněno**, v aplikaci nezapojeno |
| 25 | Měsíční report | ✅ | tisk / PDF |

## Etapa 8 – kvalita

| # | Bod | Stav | Doklad |
|---|---|---|---|
| 26–27 | Vizuální audit, nedostatky ze snímků | 🟡 | [OWNER_2_VZHLED.md](OWNER_2_VZHLED.md): 27 oprav, kontrast 2 360 → 7 míst; obrazovky bez demo dat (Zdraví, Porovnání, Feedback, Oznámení, Report, Provoz, Nastavení) zkontrolovat s daty |
| 28 | Mobil 320–430 | 🟡 | spodní navigace 5 + „Další“, tabulky jako karty; do strany se posouvá Adopce při 320 px |
| 29 | Efektivita | ✅ | kliky: úkol 4 → 1, platba ~3 → 2, nový úkol 4 → 2 |
| 30 | Funkční parita | ✅ | [OWNER_2.md, sekce 2](OWNER_2.md) + matice v `owner2/proud-B/C/F.md`; nic se nemaže, starý Owner funguje |
| 31 | Finanční výpočty | 🟡 | audit A1–A15 v `owner2/proud-F.md`; „Platby po splatnosti“ na Přehledu záměrně jen tento měsíc (popisek odkazuje na Pohledávky – sjednocení by Přehled zpomalilo) |
| 32 | Bezpečnost | ✅ | [OWNER_2_BEZPECNOST.md](OWNER_2_BEZPECNOST.md), test 7 rolí × 44 tabulek × 56 RPC; Cloudflare kroky dělá majitel |
| 33 | Soukromí a telemetrie | ✅ | text zásad schválen 7. 12. beze změny; zveřejní se s krokem 4 |
| 34 | Výkon | 🟡 | [OWNER_2_VYKON.md](OWNER_2_VYKON.md): chyby 7,6 s → 0,9 s při 1 000 servisech; Růst (`rust_adopce_mesicne`) 3,7 s při 1 000 – doporučeny denní agregáty |
| 35 | Testy | ✅ | [OWNER_2_TESTY.md](OWNER_2_TESTY.md): 19 kroků (336 kontrol), E2E demo 74 kontrol, lint = main; export servisu (krok 18) jen částečně (edge funkce) |
| 36 | Demo režim | ⏸ | přeskočeno podle majitele (demo je jen ve vývoji, v produkčním buildu není – ověřeno) |
| 37 | Finální vizuální kontrola | ✅ | `owner2/final/` 82 snímků + README + `final.zip` |
| 38 | Migrační balíčky | ✅ | [OWNER_2_NASAZENI.md](OWNER_2_NASAZENI.md): 23 migrací, pořadí, zámky, kroky 1–4 |
| 39 | Dokumentace | ✅ | OWNER_2.md, PROGRESS, ROADMAP, NASAZENI, BEZPECNOST, TESTY, VYKON, VZHLED, NAVOD, tato akceptace |
| 40 | PR a CI | viz PR #92 | draft; CI na skutečném HEAD |
| 41 | Závěrečný report | ✅ | zpráva majiteli v chatu |

## Rozhodnutí majitele

| Datum | Rozhodnutí |
|---|---|
| 7. 12. | Text zásad ochrany osobních údajů pro telemetrii schválen beze změny |
| 8. 12. | Zkušební období se prodlužuje přímo (ne ruční výjimkou) |
| 8. 12. | Oznámení jen v servisu, kterému bylo určeno |
| 8. 12. | Audit správy servisu na serveru – později (ROADMAP) |
| 8. 12. | TRUNCATE plošně jen pro backend – samostatný PR [#102](https://github.com/alexpapillier-lab/jobi/pull/102) |

## Čeká na majitele

1. Schválení nasazení po krocích 1–4 (koordinační session).
2. Cloudflare: Access pro náhledy `*.pages.dev`, přesměrování `jobi-web.pages.dev`, prověřit `jobi-eq4.pages.dev` (OWNER_2_BEZPECNOST.md, kap. 6).
3. Později samostatně: zapojení oznámení a feature flags v zákaznické aplikaci; denní agregáty pro Růst.
