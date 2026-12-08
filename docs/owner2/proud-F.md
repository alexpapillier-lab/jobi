# Owner 2.0 – proud F: finance, provize, audit výpočtů

Větev `admin/proud-f-finance` (základ `admin/kostra` 64da804). Body zadání 27, 30, 31
z `docs/OWNER_2_ZADANI_E5-8.md`. Bez migrací, bez zásahu do produkce, automatická
fakturace i upomínky zůstávají vypnuté. Ekonomika není účetní ani daňový zisk – tak je to
v UI i tady.

## 1. Co je hotové

### Bod 27 – Ekonomika, Platby, Náklady, scénář, grafy

| Požadavek | Řešení | Test |
|---|---|---|
| Neúplné náklady nesmí vypadat jako potvrzená 100% marže | `uplnostVysledku()`: výsledek je **předběžný**, když chybí doklady (neúplnost), období zasahuje do běžícího měsíce nebo čekají očekávané (nepotvrzené) náklady. Hero „Provozní výsledek · předběžný“ s důvodem, marže „Zatím neurčena“. Stejné varování v Ziskovosti. | `audit.test.ts` |
| Peněžní × manažerský pohled se musí lišit | Ukázková data minulého měsíce: roční licence (peněžně celá, manažersky 1/12) a přijatý nezaplacený doklad. | `audit.test.ts` (rozdíl > 3 000 Kč, `spocitejObdobi` dává různé výsledky) |
| CAC, LTV, bod zvratu | `jednotkovaEkonomika()` + `MIN_HISTORIE` (CAC: 6 uzavřených měsíců nákladů a ≥ 3 noví platící; LTV: ≥ 2 odchody; bod zvratu: 3 měsíce nákladů). Bez dost historie se číslo **neukáže**, místo něj důvod; metoda v info bublině. | `audit.test.ts` |
| Platby: Očekáváno / Přijato / uhrazené povinnosti / míra inkasa | Řádek „rovnice“ pod KPI: Očekáváno = uhrazeno + zbývá; míra inkasa = uhrazeno / očekáváno **jen u splatných povinností**; Přijato = peníze, které v období přišly (i za jiné měsíce, bez kreditu). Tooltip + „X z Y splatných“. | `kontext.test.ts` (základ míry inkasa) |
| „Po splatnosti“ stejně všude | Jedna funkce `jePoSplatnosti()` (finance/model): zbývá > 0 a stav po splatnosti, nebo částečně zaplaceno po splatnosti; 3denní tolerance ruční evidence, bez „k ověření“. Ekonomika ukazuje stejné číslo „k dnešku, posledních 12 měsíců“ a odkazuje na Pohledávky. | `kontext.test.ts` |
| Platební dialog s kontextem | `CilZapisu { serviceId, obdobi?, fakturaId? }` + `vyberPovinnost()` (faktura → měsíc → nejstarší otevřená). Když předaný kontext neexistuje, **nic se nepředvybere** a dialog to řekne (dřív tiše spadl na nejstarší dluh). Předává se z Přehledu, roční historie, Pohledávek i Faktur. | `kontext.test.ts` |
| Formulář nákladu – rychlý režim | Základ: dodavatel, kategorie, částka, měna, datum, Uhrazeno, období (měsíc / čtvrtletí / rok / vlastní). „Rozpočítat“ jen u období > 1 měsíc, kurz ČNB jen u cizí měny, ostatní v „Další volby“ (název – výchozí z dodavatele/kategorie, stav, vlastní období, doklad přijat, přímý náklad servisu, DPH, poznámka, popis). | ručně (1440 i 375 px) |
| Scénář růstu | Štítek „Hypotéza“ zůstal, šrafa přes celý panel pryč (jen čárkovaný okraj), vedle posuvníků přesná čísla (`CisloPole`, potvrzení Enter / opuštěním). | ručně |
| Grafy | `Graf` i `GrafToku`: jednotka nad osou Y, neúplné období šrafou + v legendě + v tooltipu stejným textem, chybějící výsledek „nedostupné“, legenda pro měsíce mimo období. Barvy: Ekonomika příjem = akcent, náklad = tmavě šedá, očekávané = šrafa; `Graf` (aktivita) zůstává neutrálně šedý s akcentem pro předchozí období – jiná data, záměrně. | ručně |

### Bod 30 – Peníze → Provize (nová obrazovka)

`src/admin/provize/` (`Provize.tsx`, `model.ts`, `data.ts`, `provize.css`, `provize.test.ts`).
Tři oddělené kroky, které se nesčítají:

1. **Výpočet** – sazba a pravidla (jen čtení, změna v původním panelu), KPI k vyúčtování /
   ke kontrole / čeká na vydání (odhad) / vyřazené, měsíční částka s kurzem ČNB, ruční +/−,
   řádky s filtry (nevyúčtované, ke kontrole, vyloučené opravami, vyřazené, vše, konkrétní
   vyúčtování) a hledáním; rozhodnutí bez / plně / vlastní základ, počítat vše, vyřadit/vrátit,
   smazat ruční.
2. **Vyúčtování** – potvrzovací dialog, „poslat souhrn e-mailem“ zaškrtnuté jako dosud;
   stav doložení u každého vyúčtování, značka vyplaceno jednotlivě i hromadně s výslovným
   vysvětlením, že **značka není doklad příjmu**; KPI „Jen značka vyplaceno“; zrušení
   s potvrzením (upozorní na doložené přijetí).
3. **Skutečně přijaté peníze** – `ProvizePrijmy` filtrované na servis (`provize_prijmy`).

Záložka **Původní panel** = `ProvizePanel` beze změny (nastavení, sdílení se členy, import
z Google tabulky, statistiky). Zápisy jen stávajícími RPC/tabulkami
(RPC `provize_synchronizuj`, `provize_prehled`, `provize_cekajici`, `provize_vyuctuj`,
`provize_zrus_vyuctovani`, `provize_rozhodni`, `provize_pocitat_vse`; tabulky `provize_vyuctovani.vyplaceno_at`
a `provize_polozky` (ruční/měsíční položky, vyřazení); edge funkce `provize-mail`) – stejné volání
jako původní panel. Telefon: kompaktní řádky, žádná široká tabulka.

#### Matice parity – finanční funkce (ADMIN-AUDIT.md §3) → nový Owner

| Funkce | Původně | Nově | Stav |
|---|---|---|---|
| Fakturační údaje servisu, e-mail, režim | FakturyJobiPanel | Faktury → Správa a vystavení (původní panel), detail servisu (kontrola chybějících údajů) | parita přes původní panel |
| Údaje dodavatele, ostrý režim automatu | FinanceJobiPanel | Nastavení → Fakturace a automat (původní panel) | parita, automat vypnutý |
| Účet pro platby / QR, připomínka | PlatbyServisuPanel | Platby → Původní evidence | parita přes původní panel |
| Kredity | FinanceJobiPanel / faktury | Platby (zůstatky kreditů, kredit není příjem), Faktury (započtený kredit), dialog platby | nové zobrazení, zápis původně |
| Nespárované platby | FinanceJobiPanel | Nastavení → Fakturace a automat (původní panel) | parita přes původní panel; nová obrazovka chybí |
| Storna | FakturyJobiPanel | Faktury (zobrazení, vyloučení z KPI), akce v Správa a vystavení | parita |
| Dobropisy | FakturyJobiPanel | Faktury (KPI „dobropisy v roce“, záporné částky), akce v Správa a vystavení | parita |
| Exporty | FinanceJobiPanel (účetnictví) | Nastavení → Fakturace a automat; nově CSV nákladů v Ekonomice | parita + nové |
| Hromadné akce | vystavení faktur, vyplaceno provizí | Faktury → Správa a vystavení; Provize → „Označit všechna jako vyplacená“ (s potvrzením) | parita |
| Provize: nastavení, sazba, stavy, filtr, vyloučené opravy | ProvizePanel | Provize → Původní panel (nová obrazovka je jen zobrazuje) | parita |
| Provize: rozhodnutí u nejasných | ProvizePanel | Provize → krok 1 | nové |
| Provize: vyúčtování, zrušení, souhrn e-mailem | ProvizePanel | Provize → krok 2 | nové |
| Provize: ruční položky, měsíční částka ČNB | ProvizePanel | Provize → krok 1 | nové |
| Provize: import, sdílení se členy, statistiky | ProvizePanel | Provize → Původní panel | parita přes původní panel |
| Provize: doložení příjmu | – | Provize → krok 3, Ekonomika | nové |

### Bod 31 – audit finančních výpočtů

| # | Nález | Řešení |
|---|---|---|
| A1 | **Dvojí započtení jednorázových položek** v manažerském příjmu: povinnost podle faktury nese celou částku faktury (vč. jednorázových položek a oprav) a k tomu se přičítaly znovu položky téže faktury. Jednorázová faktura vystavená v jiném měsíci než splatnost padla do dvou měsíců. Týkalo se Přehledu, Ziskovosti i grafu. | Opraveno: `predpisAJednorazove()` (položky faktury v povinnosti se jen přesunou z „předepsáno“ do „jednorázové“, jinak měsíc povinnosti faktury). Test `audit.test.ts`. |
| A2 | Jednorázové položky interních servisů se počítaly do manažerského příjmu, jejich předplatné ne. | Opraveno: bez „včetně interních“ se nepočítají. |
| A3 | 100% marže při nepotvrzených nákladech (všechny náklady běžícího měsíce jen očekávané). | Opraveno: předběžný výsledek (bod 27). |
| A4 | „Po splatnosti“ – tři definice (Platby s tolerancí, Ekonomika `splatnost <= dnes` za období, Pohledávky). | Opraveno: `jePoSplatnosti()` všude. |
| A5 | Platební dialog z faktury mohl předvybrat jiný měsíc / tiše nejstarší dluh. | Opraveno: `vyberPovinnost()`. |
| A6 | CAC/LTV/bod zvratu se ukazovaly i z 1–2 měsíců dat. | Opraveno: minimální historie, jinak důvod. |
| A7 | Provize: značka „vyplaceno“ by šla číst jako příjem. | Ověřeno: Ekonomika počítá jen `provize_prijmy`; provize zaplacená fakturou se nepočítá podruhé (`prijatoFakturou`). Nově KPI „Jen značka“. Test `provize.test.ts`. |
| A8 | Kredity: použití kreditu není nový příjem. | Ověřeno: `prijatoVObdobi` vynechává `zdroj = kredit` a zrcadla faktur; částečné platby po částech v den přijetí. |
| A9 | Kurzy ČNB: peněžně skutečně odepsaná Kč (výpis) > kurz ČNB > ruční; bez přepočtu je částka „nepřepočteno“ a výsledek neúplný. | Ověřeno, beze změny. |
| A10 | Přímé × sdílené náklady: odhady přímých nákladů (SMS) se odečítají od sdíleného fondu, aby se Twilio nepočítalo dvakrát. | Ověřeno, beze změny. |
| A11 | **Roční faktura předplatného** je v manažerském pohledu celá v prvním měsíci (ostatní měsíce „kryto fakturou“), ne 1/12. | **Opraveno (hlavní session)**: `rozpocitejViceMesicni` ve `vypocet.ts` – manažerský předpis i úhrada po 1/`mesicu` (poslední díl dorovná haléře), faktury se pro Ekonomiku čtou o 12 měsíců dřív; Platby beze změny (roční faktura = jedna povinnost). Test `rozpocitani.test.ts`. |
| A12 | Hlavní Přehled (`prehled.ts`, mimo můj rozsah) ukazuje „Platby po splatnosti“ jen za tento měsíc. | Zdokumentováno, popisek to říká; sjednocení na `jePoSplatnosti` za 12 měsíců doporučeno vlastníkovi Přehledu. |
| A13 | Seznam Pohledávek obsahuje i nesplatné položky běžícího měsíce (jsou otevřené, ale ne po splatnosti). | Záměr – popsáno v nápovědě obrazovky; KPI „po splatnosti“ je nezahrnuje. |
| A14 | Zaokrouhlení: součty v Kč na haléře (`Math.round(x*100)/100`) v provizích a přesunech; rozpočítání nákladu bez zaokrouhlení na měsíc (součet přes rok sedí). | Ověřeno. |
| A15 | Hranice období: měsíce jako `YYYY-MM`, intervaly `[od, do)` v místním čase; datum přijetí částí platby v poledne (bez posunu přes půlnoc UTC). | Ověřeno. |

## 2. Testy a kontroly

- `npx vitest run`: 2 711 testů prošlo, 6 přeskočeno (nové: `audit.test.ts`, `kontext.test.ts`, `provize.test.ts`).
- `npx tsc --noEmit -p .` čisté; `npm run lint` 0 chyb, v `src/admin` jen 2 varování v `data.ts` (koordinátor), v mých souborech 0; `npm run build:admin` prošel.
- Čistá DB (`PGPORT_TEST=55445 SQL_TESTY=1`) prošla, `owner_ekonomika_integrace.sh` prošel – beze změn schématu.
- Ručně v `?demo=60` při 1440 a 375 px: Provize (všechny 3 kroky, potvrzovací dialog),
  Ekonomika (graf, formulář nákladu), detail servisu (graf aktivity).

## 3. Sdílené soubory

- `AdminApp.tsx` – 2 řádky (import a směrování `penize/provize`).
- `admin.css` – `.ow-rovnice` a jednotka osy grafu (`.ow-graf-jednotka`), jen přidáno.

## 4. Rozhodnutí

- Nová obrazovka provizí sazby **nemění** ani nezobrazuje k úpravě – jediné místo zůstává
  původní panel, aby nevznikly dvě cesty ke stejnému zápisu.
- Souhrn e-mailem po vyúčtování zůstává výchozí (jako dosud), jde vypnout v potvrzení.
- Formulář jako tělo dialogu přebíjel `.ow-dialog form { display: contents }` – opraveno
  úzce v `ekonomika.css`, sdílené pravidlo beze změny.

## 5. Co chybí / další kroky

- Nespárované platby a export pro účetnictví zatím jen v původním panelu.
- Snímky obrazovek pro proud F nejsou v `docs/owner2/` (ověřeno ručně v prohlížeči).
