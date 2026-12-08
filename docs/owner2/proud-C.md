# Owner 2.0 – proud C: Provoz (etapa 6, body 11–18)

Větev `admin/proud-c-provoz` (z `admin/kostra` 64da804). Kód v `src/admin/provoz/`,
migrace `20261223100000_owner_provoz.sql`, testy `supabase/tests/owner_provoz.sql`.
Nápověda aplikace servisů: **netýká se** (jen interní Owner, root).

## Co je hotové a jak je ověřené

Sekce **Provoz** má 8 podstránek (`#/provoz/<část>`), výchozí je Stav Jobi.

| Bod | Obrazovka / soubor | Co umí | Ověření |
|---|---|---|---|
| 11 | Stav Jobi – `StavJobi.tsx`, `model.ts › sestavStavJobi` | Web, desktop, iOS, databáze, edge, SMS, portál, fakturace, integrace, naplánované úlohy (+ zálohy). U každé části jistota **Ověřeno teď / Poslední známý stav / Data nedostupná**, čas poslední kontroly, zdroj. Načtení při otevření a tlačítkem; volitelně „Obnovovat každou minutu“ (≥ 60 s, jen viditelná karta). Absence chyb se nikde nevydává za funkčnost. | vitest (úrovně jistoty, staré údaje, výpadek zdroje), prohlížeč 1440/375 |
| 12 | Chyby – `CentrumChyb.tsx` | Skupiny podle otisku (kód + normalizovaná hláška), první/poslední výskyt, počet, servisy, platforma, verze, závažnost, stav (nový / řeší se / vyřešený / ignorovaný s důvodem), znovuotevření při opakování, filtry (období, servis, platforma, verze, typ, i testy), pohledy nové vs. dlouhodobé, detail až po rozkliknutí, export CSV (sanitizovaný), odkaz „Založit incident“. | SQL testy, vitest (sanitizace, CSV), prohlížeč (změna stavu, detail) |
| 13 | Diagnostika – `DiagnostikaServisu.tsx` (+ obrazovka s výběrem servisu `?s=`) | API: `<DiagnostikaServisu serviceId={id} kompaktni? />`. Platformy a verze, aktivita, limity, moduly a integrace (bez konfigurace), chyby 30 dní, problémy jiných servisů, incidenty, nedávné administrativní změny. „Vytvořit diagnostický report“ → náhled Markdownu s poznámkou, Kopírovat / Stáhnout .md; nic se neodesílá. | vitest „otrávený“ report (tokeny, klíče, hesla, telefony, e-maily, obsah zakázek/zpráv se do reportu nedostanou; pojistka report zastaví), SQL test „diagnostika bez tajemství“ |
| 14 | Verze a vydání – `ReleaseCenter.tsx` | Dostupné verze jen z doložitelných zdrojů (GitHub Releases desktopu, `version.json` webu v produkci, `package.json` buildu Owneru); Windows/iOS „neevidováno“. Používané verze z `clen_aktivita` (je-li nasazená) a `error_logs.app_version`, chybovost a pády podle verze, adopce poslední verze, servisy na zastaralé verzi, changelog. Poslední hlášená verze ≠ instalovaná (uvedeno v textu). | vitest (porovnání verzí, nejnovější desktop), prohlížeč |
| 15 | Feature flags – `FeatureFlagy.tsx`, `src/lib/featureFlags.ts` | Seznam, nový/úprava (důvod povinný, potvrzení pro „všichni“, závislosti, placený modul, vybrané servisy), náhled „zapnuto u N servisů“, cílové skupiny interní/beta, historie. Čtečka `featureFlags.ts` + testy, **nezapojená do aplikace**. | SQL testy (cílení, modul, závislosti, cyklus, zakázané názvy, historie, idempotence), vitest čtečky, prohlížeč |
| 16 | SMS infrastruktura – `SmsInfrastruktura.tsx` | Vše z původního panelu (viz parita) + segmenty vůči limitům, nedoručené 30 dní, trend 6 měsíců, odhad nákladů ze sazeb, odkaz na Ekonomiku. Telefony a texty skryté; odhalení jen přes auditované `sms_owner_odhal`. Žádná testovací SMS. | prohlížeč (lokálně bez čísel), typy |
| 17 | Spotřeba – `Spotreba.tsx` | SMS segmenty, úložiště, zakázky, členové, pobočky, API po servisech; limity z nároků (`members`, `branches` quota, SMS limit), trend 6 měsíců, upozornění (nárůst, překročení, nevýhodný tarif), odhad přímých nákladů jen se sazbami, odkaz na Ekonomiku. Bez zdroje „–“. E-maily, výkon a přenosy se neevidují → neodhadují se. | vitest `upozorneniSpotreby`, prohlížeč |
| 18 | Incidenty a integrita – `Incidenty.tsx` | Incidenty (název, závažnost, části, servisy, začátek/konec, stav, příčina, řešení, prevence, otisky chyb), předvyplnění z Centra chyb. Kontroly integrity (jen čtení, seskupené, nic se neopravuje). Zálohy jen ze skutečných výsledků (běhy GitHub workflow `backup-db.yml` vč. zkoušky obnovy, `backup-storage.yml`) + chyby `zaloha.*`. | SQL testy (incidenty, integrita nic nemění – md5 před/po), prohlížeč |

Ověřeno: `npx vitest run` (2712 testů, z toho 27 nových), `npx tsc --noEmit -p .`,
`npm run lint` (0 chyb, žádné varování v souborech proudu C), `npm run build:admin`,
`supabase/tests/owner_provoz.sql` (96 kontrol) lokálně i na čisté DB
(`PGPORT_TEST=55443 SQL_TESTY=1 bash scripts/test-migrace-na-cisto.sh` – vše OK),
`supabase/tests/owner_edge_opravneni.sh` (vlastník a zaměstnanec 403 na nových RPC,
root 200, anon 401). Prohlížeč na lokální DB (port 1453) 1440 i 375 px: všechny
podstránky, změna stavu chyby, založení flagu a skupiny, incident z otisku, report.
Testovací data po kontrole smazána.

## Parita s původními panely Provozu

Původní panely zůstávají jako záloha: tlačítko **Původní panel** (`?puvodni=1`) na
stránkách Chyby, SMS a Spotřeba, s cestou zpět.

| Původní panel | Funkce | Nová obrazovka |
|---|---|---|
| ErrorLogsPanel | filtr platformy | ano (+ servis, verze, typ) |
| | období 24 h / 7 / 30 dní | ano |
| | „Zobrazit i chyby z testů a vývoje“ | ano (stejný seznam testovacích účtů + `context.dev/automat`) |
| | nejčastější kódy | ano – skupiny řazené podle závažnosti a četnosti |
| | seznam hlášení (čas, servis, platforma, verze, kód, zdroj, hláška) | ano – v detailu skupiny (posledních N výskytů, sanitizované, bez uživatele) |
| | Obnovit | ano |
| SmsPoolPanel | kapacita čísla a práh upozornění (uložení) | ano (`sms_owner_nastav`) |
| | čísla, obsazenost, vypnuté / nepřijímá nové, vazby, odhlášení (STOP), připojené servisy | ano |
| | kolize: zobrazit telefon (audit), rozhodnout (servis / jen uzavřít + ověření) | ano |
| | zadržené: zobrazit (audit), přiřadit, odložit s důvodem, důvod a STOP/START | ano |
| | spotřeba tento měsíc (odchozí/příchozí) | ano (+ segmenty, limit, nedoručené, odhad nákladů) |
| | audit | ano |
| SpotrebaPanel | úložiště, počet souborů, rozpad podle bucketů, nárůst za 30 dní | ano (souborů a buckety v title, nárůst pod hodnotou) |
| | SMS tento měsíc / limit / modul vypnutý | ano |
| | „Všechny servisy“ | ano („I servisy bez spotřeby“) |
| | mimo servisy (portál) | ano (poznámka pod tabulkou) |
| | datum měření | ano (KPI Úložiště) |

## Migrace `20261223100000_owner_provoz.sql`

- **Účel:** evidence stavu chyb, incidentů a feature flags; čtecí RPC pro stav Jobi,
  verze, diagnostiku, spotřebu, doručování SMS a kontroly integrity.
- **Tabulky** (RLS: select jen `je_root_owner()`; anon bez práv; authenticated bez
  insert/update/delete – zápis jen přes RPC):
  `owner_provoz_audit` (historie, unikátní `klic` = idempotence), `owner_chyby_stav`,
  `owner_incidenty`, `feature_flagy`, `feature_skupiny_servisu`, `feature_flagy_vybrane`.
  Nové tabulky se servisem jsou zapsané ve výjimkách zápisové brány
  (`supabase/tests/brana_zapisu_vyjimky.txt`) – Owner je nastavuje i servisům jen pro čtení.
- **Zápisové RPC** (security definer, kontrola root → 42501, povinný `klic`):
  `owner_chyba_nastav_stav`, `owner_incident_uloz`, `owner_flag_uloz` (důvod ≥ 5 znaků,
  zamítá cyklus závislostí a „bezpečnostní/účetní“ názvy), `owner_flag_skupina`.
- **Čtecí RPC** (root): `owner_chyby_skupiny` (okno ≤ 31 dní), `owner_chyby_vyskyty`,
  `owner_provoz_stav`, `owner_verze`, `owner_diagnostika_servisu`, `owner_spotreba_doplnek`,
  `owner_sms_doruceni`, `owner_kontroly_integrity`. Pro servis: `feature_flagy_servisu`
  (člen servisu nebo root; flag AND platný nárok).
- **Pomocné funkce** (`_provoz_sanitizuj`, `_chyba_*`, `_flag_zapnuty`) jsou odebrané
  public/anon/authenticated.
- **Zámky:** jen řádkové `for update` na upravovaný záznam (stav chyby, incident, flag).
  Migrace pouze zakládá nové objekty, na existující tabulky nesahá. Telemetrie
  (`clen_aktivita`), pg_cron a pg_net se čtou dynamicky přes `to_regclass` – chybějící
  rozšíření = „nedostupné“, ne chyba.
- **Rollback:** v hlavičce migrace (drop funkcí a tabulek v pořadí závislostí).
- **Testy:** `supabase/tests/owner_provoz.sql` – sanitizace a otisk, oprávnění (anon,
  vlastník, zaměstnanec, root), skupiny a filtry, stav/idempotence/znovuotevření,
  incidenty, flags (cílení, modul, závislosti, cyklus, zakázané názvy, historie),
  diagnostika bez tajemství, integrita nic nemění. Fixtury `auth.users` jen `(id, email)`,
  test po sobě uklízí.

## Sanitizace

- Stejná pravidla v SQL (`_provoz_sanitizuj`) a TS (`sanitizace.ts`): JWT, `Bearer …`,
  `klíč=hodnota` u hesel/tokenů/klíčů, prefixy klíčů (`sk_`, `re_`, `ghp_` …), dlouhé
  řetězce ≥ 40 znaků, e-maily, telefony/IMEI/účty (9+ číslic, i s mezerami).
  TS navíc nechá být poslední blok UUID (aby ID servisu v reportu nezmizelo).
- Otisk skupiny = `md5(kód | normalizovaná hláška)`, 16 hex znaků; normalizace odstraní
  tajemství, ID, e-maily, čísla (telefon s mezerami = jedno číslo) – otisk nic neprozradí.
- Čistí se před zobrazením i exportem (CSV, report). Report má pojistku
  `zajistiBezpecnost`: když po čištění zůstane něco citlivého, report se nevytvoří.
- Výskyty se vracejí bez `user_id`; integrace bez konfigurace (jen příznak chyby).

## Co chybí / otevřené

- `docs/ADMIN-AUDIT.md` v repozitáři není (povinné čtení se nedalo splnit).
- Telemetrie `clen_aktivita` není v produkci → používané verze desktopu jen z chyb;
  adopce v čase „neevidováno“ (telemetrie drží jen poslední stav).
- Windows a iOS vydání neexistují → „neevidováno“. Web `version.json` se ověří jen v produkci.
- Migraci `20261223100000` na produkci nasadí hlavní session po schválení majitelem.
- Zapojení `DiagnostikaServisu` do detailu servisu (karta/záložka) je na proudu B /
  hlavní session; čtečka feature flags se do aplikace servisů zapojí až s první funkcí.
- Sazby `naklady_sazby` lokálně prázdné → odhad nákladů „–“ (správně, bez sazby žádný odhad).

## Rozhodnutí

- Žádná změna edge funkcí: místo rozšíření `error-logs-list` čtou nové obrazovky root RPC
  (stejná kontrola root, testované přes HTTP v `owner_edge_opravneni.sh`).
- Externí kontroly (dostupnost, syntetický hlídač, zálohy, vydání) z veřejného GitHub API
  bez tokenu, mezipaměť 5 min (limit 60 požadavků/h); nic placeného.
- Feature flags: vlastní minimální tabulka (dřív žádný mechanismus nebyl). Stav
  vypnuto → interní → beta → vybrané → všichni; flag nikdy nenahrazuje nárok
  (efektivní = flag AND nárok) ani oprávnění; nic není zapnuté zákazníkům.
- Závažnost skupiny chyb je pravidlo, ne odhad: kritická = pád UI, edge, záloha;
  vysoká = ≥ 3 servisy nebo ≥ 50 výskytů; střední = ≥ 2 servisy nebo ≥ 10; jinak nízká.
- Demo režim Owneru: Provoz se nezobrazuje (čte jen ostrá data, nic se nepředstírá).

## Změněné sdílené soubory

- `src/admin/smerovani.ts` – `CASTI.provoz` (8 podstránek, výchozí `stav`) + test.
- `src/admin/AdminApp.tsx` – import a jedna větev `provoz` → `<Provoz />`.
- `admin.css`, `data.ts`, `Puvodni.tsx` beze změny (vzhled proudu je v `provoz/provoz.css`).
