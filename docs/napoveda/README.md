# Nápověda – jak psát články

Zdroj veřejné nápovědy appjobi.com/napoveda. Návrh a plán: [../CENTRUM_NAPOVEDY.md](../CENTRUM_NAPOVEDY.md).

- Článek = `clanky/<id>.md`. Po úpravě spusť `npm run napoveda` (Node ≥ 22.18) a commitni i vygenerované `web/napoveda.html` a `web/napoveda/*`. CI (`src/lib/napoveda.test.ts`) selže, když výstup neodpovídá článkům.
- Hlavička: `id` (= název souboru, nikdy neměnit), `kategorie` (jedna ze 17 v `scripts/napoveda/sestav.ts`), `nazev`, `shrnuti` (≤ 160 znaků, jde do meta description), `obrazovky` (`orders`, `settings:service_sms` …), `pruvodci` (id z `src/lib/pruvodci.ts`), `klicova_slova`, `overeno` (datum, kdy byl text **skutečně ověřen v aplikaci**), volitelně `stare_kotvy`.
- Text: odstavce, `## Nadpis`, `### Nadpis`, odrážky `- `, `**tučně**`, `` `klávesa` ``, `[odkaz](/napoveda/id#kotva)`. HTML se nepropouští.
- Cesty v Nastavení piš jen jako `{{nastaveni:klic}}`, dostupnost v tarifech jen jako `{{dostupnost:web|ucetni|api|sms|uzivatele|pobocky}}` nebo `{{od_tarifu:modul}}`. **Žádné ceny** – odkaz na `/#cenik`.
- Nezveřejňuj: interní architekturu, databázi, bezpečnostní mechanismy, provoz SMS (dodavatel, sdílená čísla), postupy převodu dat od konkurence, neveřejné obchodní postupy. Ukázky jen s fiktivními daty.
- Dokumentuj jen funkce nasazené v produkci. Faktury servisu jeho zákazníkům ≠ faktury za předplatné jobi.
- Piš přirozenou češtinou pro zaměstnance servisu: co to je, k čemu je to dobré, jak na to.

## Videa

- Video vložíš do článku samostatným odstavcem `{{video:id|Popisek}}`. Generátor zkontroluje, že ve `web/napoveda/videa/` jsou `id.mp4`, `id.webm` a `id.jpg` (plakát). Video se stahuje až po kliknutí (`preload="none"`).
- Videa se točí v ukázkovém servisu s vymyšlenými daty, nikdy v ostrém servisu: scénáře jsou v `e2e/videa`, konfigurace `playwright.videa.config.ts`. Přihlášení probíhá mimo záznam a co scénář založí, po natočení smaže.
- Natáčí se ručním spuštěním workflow **Videa do nápovědy** (GitHub Actions). Artefakt `videa-napovedy` obsahuje MP4, WebM a JPG. Soubory zkopíruj do `web/napoveda/videa/` a commitni v PR.
- Když se změní obrazovka, kterou video ukazuje, workflow pusť znovu (vstup „video“ = část názvu scénáře).
