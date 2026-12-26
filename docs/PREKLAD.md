# Anglická verze Jobi

Stav k 24. 12. 2026: základ hotový, převedený Kalendář. Angličtina je skrytá, čeština se nemění.

## Zásady

1. **Jazyk patří uživateli, země servisu.** Jazyk mění nápisy na obrazovce. Země servisu určuje měnu, daně, zápis čísel, předvolbu, dopravce a místní funkce. Anglicky mluvící technik v českém servisu vidí anglické nápisy a částky v Kč.
2. **Přepnutí jazyka nikdy nezmění ani nepřepočte částku**, uložená data ani doklad, který už vznikl.
3. **Čeština je výchozí a záchranná.** Chybí-li překlad, ukáže se český text. Česky se slovník ani nestahuje.
4. **Co si servis napsal sám** (stavy, ceník, šablony, poznámky), se nepřekládá samo.
5. **Do databáze se ukládají hodnoty, ne překlady.** Kód nesmí rozhodovat podle zobrazeného textu.

## Jak to funguje

Český text zůstává v kódu a je zároveň klíčem (`src/i18n/preklad.ts`):

```tsx
tr("Po termínu")
tr("Termín změněn na {kdy}", { kdy })
trN(n, "{n} termín", "{n} termíny", "{n} termínů")     // anglicky dva tvary: "{n} item|{n} items"
tr("Zpět", undefined, "vzít zpět")                       // stejné slovo, jiný význam
<Tr t="Klikněte na <b>Uložit</b>." b={(o) => <strong>{o}</strong>} />
const POPISEK = trText("Den");   … trD(POPISEK)          // konstanta mimo funkci
```

- Data a časy jdou přes `src/i18n/format.ts`. Anglicky se měsíc vždy píše slovem, protože 6/9 čte Brit a Američan jinak.
- Soubory, které se jazykem člověka neřídí (exporty), sestaví `cesky(() => …)` vždy česky.
- Slovník je `src/i18n/en.json`, načte se jen pro angličtinu, před prvním vykreslením.
- Vlastní řešení místo knihovny: potřebujeme dosazení, množné číslo a záložní češtinu, to je asi sto řádků. Knihovna by přidala balíček do každého načtení a klíče typu `calendar.header.title`, podle kterých se v kódu špatně hledá.
- Pro vyzkoušení: `?jazyk=en` v adrese zapne angličtinu na tomto zařízení, `?jazyk=cs` ji vypne. Přepínač v nastavení zatím není a jazyk prohlížeče se schválně nečte.

## Převod další části

1. Snímky a texty před převodem (vzor `e2e-vykon/mock-preklad-kalendar.spec.ts`, proměnná `PREKLAD_OTISK`).
2. `node scripts/preklad/preved.ts <soubory>` obalí texty a vypíše místa k ruční kontrole.
3. Ručně: věty skládané z kousků spojit do jedné, rozhodování podle textu nahradit hodnotou, data přes `format.ts`.
4. Soubory zapsat do `scripts/preklad/prevedeno.json`, doplnit angličtinu, `npm run preklad:kontrola`.
5. Snímky po převodu a `node scripts/preklad/porovnej-otisky.ts <pred> <po>`: texty musí být znak po znaku stejné.
6. Angličtina: žádné zbylé české slovo, nic uříznutého, oba vzhledy, počítač i telefon.

V CI hlídá `src/i18n/preklad.test.ts`: v převedených souborech nesmí být text napevno, `"cs-CZ"` ani `tr()` mimo funkci, nesmí chybět anglický překlad a musí sedět proměnné, značky a tvary. Výjimka je komentář `bez-prekladu: důvod`.

Kdo změní český text v převedené části, změní i klíč: kontrola si řekne o nový anglický překlad.

### Porovnání před převodem a po něm

- Scénář obrazovky stojí na `e2e-vykon/mock/preklad.ts` (`prohlidka`). `PREKLAD_JAZYKY=cs PREKLAD_OTISK=<složka>` uloží texty a snímky; první běh patří **před** převod. Potom `node scripts/preklad/porovnej-otisky.ts <před> <po>`. Po anglickém běhu ještě `node scripts/preklad/stejne-texty.ts <cs> <en>`: vypíše texty stejné v obou jazycích, protože česká slova bez háčků a čárek kontrola „zbylá čeština“ nepozná.
- `node scripts/preklad/porovnej-zdroj.ts <větev>` porovná české texty přímo v kódu, i ty, které scénář neukáže. Zbýt smějí jen věty, které se schválně spojily.

### Co zůstává česky i v převedeném souboru

- Text ukládaný do databáze (poznámka zakázky z objednávky): čtou ho i kolegové s jiným jazykem. Řádek nese `bez-prekladu: důvod`, celý úsek `bez-prekladu-od: důvod` až `bez-prekladu-do`.
- Texty ze souborů společných se serverem (`supabase/functions/_shared`, `jobidocs/core`) se překládají při zobrazení přes `trD`; konstanty a funkce vyjmenovává `scripts/preklad/sdilene.json` (`KONSTANTA.vlastnost` hlídá jen tuhle vlastnost).
- Editor šablon: překládá se ovládání, obsah dokladu zůstává česky. Popisky uvnitř náhledu překládá v hotovém rámu `jobidocs/src/editor/prekladDokumentu.ts`, jádro `jobidocs/core` se nemění.
- Stavy zakázek pojmenovává servis, nepřekládají se. Karty na stránce Dnes navíc poznávají „hotovo“ a „čeká na díl“ podle českých slov v názvu nebo klíči (`src/lib/dnes.ts`): servis s anglickými názvy stavů potřebuje roli stavu uloženou v nastavení (krok 7).

## Export a import překladů

- `npm run preklad:export` uloží texty bez překladu do `~/Downloads/jobi-preklad-en` (soubory JSON, zadání pro ChatGPT se slovníčkem, návod).
- `npm run preklad:import` načte odpovědi ze složky `2-hotove`. Překlad se ztracenou proměnnou, značkou nebo tvarem čísla odmítne, dlouhé a podezřelé vypíše. `--zkouska` nic nezapíše.
- Texty, jejichž obrazovka ještě není převedená, jdou do zásoby `scripts/preklad/navrhy-en.json`. Ta se do aplikace nebalí, takže nezvětšuje stahování a nikdo neuvidí překlad, který člověk nečetl. Vložené skripty a stránky se nepřebírají vůbec.
- Při převodu obrazovky vypíše `npm run preklad:navrhy` návrhy pro chybějící texty a `-- --zapis` je přesune do slovníku. Potom je přečtěte v diffu a slaďte se slovníkem: ChatGPT píše „Could not“ a „Handover method“, slovník „Couldn’t“ a „Return method“.
- Přebírá se jen část `aplikace`. Části `pravni` (souhlasy, GDPR, záruky, daně, EET), `zakaznikum` (SMS, e-maily, portál, doklady, výchozí hodnoty servisu) a `strojove` (hledaná slova, hodnoty pro program) čekají na rozhodnutí. Česká hledaná slova musí fungovat dál, anglická se k nim jen přidají.
- Klíč `k_…` se počítá z českého textu, takže vydrží přesun souboru i převod na `tr()`. Export jde spustit i nad nepřevedenými částmi; překlad pak čeká ve slovníku. Výjimkou jsou věty, které se při převodu spojí nebo rozdělí. Ty se objeví v dalším exportu.

## Mapa: kolik čeho je

Zhruba 11 200 různých textů (asi 530 tisíc znaků), bez administrace majitele (`src/admin`, asi 4 100 textů), která zůstává česky.

| Část | Textů | Znaků |
|---|---|---|
| Menu, Dnes, Kalendář, společná okna, Zakázky, Zákazníci | 2 680 | 74 000 |
| Sklad, Zařízení, Faktury, Pokladna, Statistiky, SMS chaty, zásilky, společné hlášky | 3 180 | 92 000 |
| Nastavení a průvodci | 3 900 | 166 000 |
| Doklady a JobiDocs, e-maily, SMS, portál, veřejné formuláře, výchozí hodnoty | 2 780 | 207 000 |
| EET | 250 | 9 000 |

Mimo tento počet: asi 560 hlášek přímo v databázových funkcích, nápověda (asi 19 600 slov v `docs/napoveda/clanky`), marketingový web (`web/`), texty pro App Store.

Na 115 místech kód rozhoduje podle českého textu (`npm run preklad:kontrola -- --rizika`). Část je v pořádku (rozpoznávání sloupců při importu, odstranění háčků). Opravit před převodem je potřeba hlavně:
- hledání hlášky serveru podle znění (`src/lib/pokladna.ts`, `skladPohyby.ts`, `branches.ts`, `errorNormalizer.ts`, `srozumitelnaChyba.ts`) → kód chyby,
- poznání stornovaného stavu podle názvu (`stornoStav.ts`, `recenze.ts`, `statistikyReport.ts`, `Orders.tsx`) → vlastnost stavu. V anglickém servisu by se stav „Cancelled“ počítal do tržeb,
- „Osobně“ a „Poštou“ jako hodnota způsobu předání (`Orders.tsx`, `koncept.ts`, `public-order-form`),
- odstraňování „Kč“ při čtení částky (`ciselnaPole.ts`, `pokladna.ts`, `provizeKontrola.ts`, `importCeniku.ts`).

## Co závisí na zemi

Dnes je měna uložená jen u faktury (sloupec `currency`, výchozí CZK). Ceník, zakázky, sklad, pokladna i statistiky ji nemají a počítají s Kč.

| Oblast | Dnes | Co je potřeba |
|---|---|---|
| Měna | „Kč“ napevno na stovkách řádků, šest různých funkcí na zápis částky | jedna funkce s měnou servisu; měna v nastavení servisu; změna jen dokud nemá doklady |
| Zápis částky | `1 490 Kč`, haléře většinou skryté | symbol a desetinná místa podle měny (`€19.90`, `19,90 €`) |
| Hotovost | zaokrouhlení na celé koruny | podle země: EUR na 5 centů jen někde, GBP bez zaokrouhlení |
| Statistiky a exporty | počítají jen s Kč | sčítat v měně servisu a měnu uvést v názvu sloupce |
| QR platba | český formát SPAYD v Kč | SEPA QR pro eura; jinde QR nenabízet |
| Účet | české číslo účtu s kontrolou, IBAN | IBAN a BIC, u Británie sort code |
| Daně | 21 / 12 / 0 %, DPH, neplátce | sazby a názvy podle země, možnost vlastních |
| Doklady | IČO, DIČ, české povinné údaje | názvy a povinné údaje podle země; zkontroluje účetní |
| Firmy | doplnění z ARES | jen Česko (Slovensko má vlastní rejstřík); jinde ruční vyplnění |
| Telefon | +420 doplněné v 11 souborech | předvolba podle země, mezinárodní zápis |
| Adresa | PSČ 5 číslic, pořadí ulice–PSČ–město | volné PSČ, pořadí podle země |
| Čas | Praha napevno v databázi, funkcích i aplikaci | časové pásmo v nastavení servisu; týká se rezervací, uzávěrek, statistik a připomínek |
| Řazení a hledání | česká abeceda (`ch`, háčky) | podle jazyka uživatele; hledání bez diakritiky funguje všude |
| Dopravci | Zásilkovna, PPL, DPD, Balíkovna | nabízet podle země |
| EET | Česko | v jiné zemi vůbec neukazovat |
| SMS | česká čísla a cena | cena podle země příjemce; háčky zkracují zprávu ze 160 na 70 znaků, angličtina bez zvláštních znaků je levnější |
| GDPR texty | české znění | EU stejné nařízení, Británie obdobné; texty od právníka |

## Doklady a zprávy zákazníkům

Jazyk dokladů, e-mailů, SMS a portálu **neřídí jazyk toho, kdo zrovna kliká**. Návrh:
- servis má v nastavení jazyk pro zákazníky (výchozí podle země), zakázka ho může mít jiný,
- vystavená faktura si jazyk uloží, aby opakovaný tisk byl stejný,
- společný kód na serveru dostane jazyk jako parametr. Globální jazyk se tam nesmí použít, protože jeden proces obsluhuje víc servisů najednou.

Text šablon, který si servis upravil, zůstává jeho. Nový servis v cizí zemi dostane výchozí stavy, ceník a šablony rovnou v jazyce servisu. Stávajícímu servisu nabídneme jen u nezměněných výchozích textů tlačítko „vložit anglickou podobu“, nic se nepřepíše samo.

Právní texty (obchodní podmínky, GDPR, záruční podmínky) se strojově nepřekládají jako závazné. Do kontroly člověkem zůstane česká verze s poznámkou, že je rozhodná.

## Pořadí prací

1. **Hotovo:** základ, kontroly, export a import, Kalendář, menu, Dnes, hlášky a chyby, Zákazníci, seznam zakázek.
2. Příjem zakázky (okno Nová zakázka), detail zakázky, reklamace a historie, První kroky – hotovo. Dál společná okna (po menších PR).
   V detailu zůstává česky platba s automatickou fakturou (`ZaplatitZakazku`, `AutoFakturaUpozorneni`, až po náběhu EET). Česky se dál ukládají důvody storna, názvy oprav, poznámky a diagnostika při převodu reklamace a texty zpráv zákazníkům; česky zůstávají i řádky automatické faktury v historii a výchozí kontrolní seznamy podle oboru.
3. Kódy chyb místo znění a stav s vlastností „storno“.
4. Sklad, Zařízení, chat týmu, SMS chaty, Zásilky s přepravou DPD a PPL a Statistiky – hotovo. Soubory ze Statistik (CSV, přehled pro AI) a statistiky e-mailem zůstávají česky.
   V chatech zůstává česky to, co odejde zákazníkovi: text SMS, podpis, dovětek STOP a v rychlých odpovědích i místa k doplnění („[Celková cena]“). Česky zatím přijdou i chybové odpovědi funkce `sms-send` (krok 3).
   V Zásilkách zůstává česky předávací protokol, uložený dopravce „Vlastní svoz“ (překládá se jen na obrazovce), události ze sledování od dopravců a chybové odpovědi funkcí `zasilka-dpd` a `zasilka-ppl` (krok 3).
5. Nastavení po částech. Hotovo: sekce kolem zakázek a zařízení (rezervace, souhlasy při příjmu, kontroly po opravě, převzetí a předání, stavy a typy zařízení, náhradní zařízení, návrh termínu, dlouho ve stavu, části detailu, obory, připomínky, slevy, přesuny mezi pobočkami). Obsah šablon oborů a nová šablona kontroly zůstávají česky, ukládají se do servisu.
   Zbývá menu a nadpisy Nastavení, firma, tým, SMS a automatizace, web a API, průvodci; přepínač jazyka u účtu, stále jen pro majitele.
6. Pokladna, faktury a EET: nejdřív po náběhu EET v lednu 2027.
7. Země servisu: měna, daně, předvolba, časové pásmo.
8. Doklady, e-maily, SMS, portál, formuláře, výchozí hodnoty.
9. Zapnutí angličtiny pro zákazníky. Potom nápověda a web.

Zapnout angličtinu českým servisům jde po kroku 6. Prodej do zahraničí vyžaduje i kroky 7 a 8.

## Rozhodnutí majitele (24. 12. 2026)

1. **Jazyk = uživatel, země = servis.** Přepnutí jazyka nikdy nezmění částku ani měnu.
2. **První země:** nejdřív angličtina pro cizojazyčné zaměstnance českých servisů, potom Slovensko a Irsko. Británie a USA později.
3. **Jazyk dokladů a zpráv** podle servisu, s možností změnit u zakázky.
4. **Funkce svázané s českými zákony:** EET a ARES jinde skrýt, daně podle země, právní texty zkontroluje právník.
