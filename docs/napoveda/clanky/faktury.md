---
id: faktury
kategorie: faktury-a-pokladna
nazev: Faktury a účetnictví
shrnuti: Faktura vašim zákazníkům ze zakázky, DPH, QR platba, zálohy, dobropisy, denní uzávěrka a odeslání do iDokladu či Fakturoidu.
obrazovky: [invoices, settings:service_billing]
pruvodci: [faktury, faktury-souhrnna]
klicova_slova: [faktura, číselná řada, číslo faktury, splatnost, ares, vrátit úhradu, export pro účetní, csv, po splatnosti, datum úhrady, odeslat e-mailem, vyúčtování, dph, neplátce, záloha, dobropis, variabilní symbol, idoklad, fakturoid, uzávěrka]
overeno: 2026-12-10
---

## Faktura ze zakázky

Fakturu vystavíte přímo ze zakázky, položky se převezmou z provedených oprav.

**Čísla faktur** přiděluje jobi samo, v řadě podle druhu a roku: FV2026-0001 pro fakturu, ZF pro zálohovou fakturu a DB pro dobropis. Nová řada začíná každý rok od 0001. Když máte víc firem (IČO), dostane každá vlastní řadu s kódem firmy, například FVB2026-0001 – kód nastavíte v **{{nastaveni:service_firmy}}**. Ruční nastavení řady jobi nemá.

**Splatnost** je u nové faktury 14 dní; datum splatnosti změníte přímo ve faktuře. Plátcovství DPH a výchozí sazbu nastavíte v **{{nastaveni:service_billing}}**, číslo účtu pro QR platbu v **{{nastaveni:service_basic}}**.


Když nejste plátce DPH, nechte sazbu nulovou a do patičky faktury se doplní věta, že nejste plátce.


## Odběratel z ARES

Když v editoru faktury vypíšete odběrateli IČO, tlačítkem **Načíst z ARES** doplníte název firmy, DIČ a adresu z veřejného rejstříku. E-mail a telefon zůstanou, jak jste je napsali.


## Odeslání faktury e-mailem

Vystavenou fakturu pošlete zákazníkovi tlačítkem **Odeslat e-mailem** v detailu faktury. PDF se přiloží samo. Předmět a text e-mailu jsou jednotné (druh a číslo dokladu, pozdrav s názvem vaší firmy) a v okně vidíte jejich náhled.

E-mail se předvyplní adresou zákazníka z faktury. Když napíšete jinou adresu, třeba účetní zákazníka, jobi se zeptá, jestli ji opravdu chcete použít, a adresa se zapíše do historie faktury. Za den jde poslat omezený počet faktur e-mailem, ve zkušebním období menší. Při běžném provozu na limit nenarazíte. Když ano, jobi to napíše a další faktury půjdou odeslat druhý den. Před prvním odesláním musíte mít ověřený svůj e-mail.


## QR platba

Na faktuře může být **QR platba**, takže zákazník zaplatí telefonem a nemusíte hlídat variabilní symbol. Stačí vyplnit číslo účtu, IBAN si jobi odvodí.


## Přehled a hledání faktur

Dlaždice nad seznamem ukazují, kolik je **k úhradě** (vystavené a odeslané faktury včetně těch po splatnosti), kolik z toho je **po splatnosti** a co bylo v tomto měsíci zaplaceno a vystaveno. Kliknutím na dlaždici se seznam vyfiltruje na stejné doklady. Částky v cizí měně se nesčítají s korunami, ukazují se zvlášť. Dobropisy se do částky k úhradě nepočítají a po splatnosti se neoznačují.

Seznam jde filtrovat podle stavu, období, druhu dokladu a u více IČO podle firmy. Hledat můžete podle čísla, odběratele, IČO, variabilního symbolu nebo částky. Kliknutím na název sloupce seznam seřadíte. V detailu faktury vidíte, jestli byla odeslána a kdy je splatná, a variabilní symbol zkopírujete jedním kliknutím.


## Zaplaceno a denní uzávěrka

Při označení faktury jako zaplacené se jobi zeptá, čím a kdy zákazník platil (hotově, kartou, převodem). Datum úhrady je předvyplněné na dnešek. Když zapisujete platbu z výpisu zpětně, vyberte den, kdy peníze přišly. Tlačítko **Uzávěrka** nad seznamem faktur pak ukáže **denní uzávěrku**: zaplacené doklady daného dne rozdělené podle způsobu platby, s tiskem pro předání pokladny. Šipkami přejdete na předchozí nebo další den. Uzávěrka počítá jen doklady vybrané pobočky.

Když jste úhradu zaznamenali omylem, v detailu faktury zvolte v nabídce **⋯** možnost **Vrátit úhradu**. Faktura se vrátí do stavu před úhradou (u faktury po splatnosti rovnou mezi faktury po splatnosti) a v historii dokladu zůstane, kdo a kdy úhradu vrátil. Úhradu zapsanou v Pokladně takhle vrátit nejde. Vraťte ji stornem pohybu v Pokladně, aby seděla hotovost, a faktura se vrátí sama.


## Export pro účetní

Tlačítko **Export pro účetní** stáhne doklady podle nastaveného filtru jako soubor CSV, který otevřete v Excelu nebo nahrajete do účetního programu. Obsahuje číslo, druh a stav dokladu, odběratele s IČO a DIČ, data vystavení, zdanitelného plnění, splatnosti a úhrady, způsob úhrady, základ, DPH a celkovou částku. Koncepty se nevyvážejí. Třeba za minulý měsíc: v seznamu zvolte období **Minulý měsíc** a klikněte na Export pro účetní.


## Zálohová faktura a dobropis

Kromě běžné faktury vystavíte **zálohovou fakturu** (třeba na drahý díl) a po zaplacení ji jedním kliknutím vyúčtujete – záloha se odečte. K vystavené faktuře jde vystavit **dobropis**. Každý druh má vlastní číselnou řadu (FV, ZF, DB) a doklady na sebe odkazují.


## Variabilní symbol

**Variabilní symbol** se odvodí z čísla dokladu a vpředu má číslici druhu: 1 pro fakturu, 2 pro zálohovou, 3 pro dobropis. Faktura FV2026-0001 tak má symbol 120260001. Bez toho by faktura a zálohová faktura se stejným pořadovým číslem měly symbol shodný a banka by platby nerozeznala. Symbol si můžete u konkrétního dokladu přepsat.


## iDoklad a Fakturoid

Fakturu jde odeslat do **iDokladu** nebo **Fakturoidu**, každou zvlášť; zálohové faktury a dobropisy se neodesílají. {{dostupnost:ucetni}} Napojení je ve stejné sekci; potřebujete z účetní aplikace API klíč. Kde ho najdete a ve kterém jejich tarifu je dostupný, popisuje nápověda iDokladu a Fakturoidu.

## Faktury vašim zákazníkům a faktury za jobi

Tento návod je o fakturách, které **vy vystavujete svým zákazníkům** (stránka Faktury v levém menu). Faktury, které jobi vystavuje vám za předplatné, jsou jinde – v **{{nastaveni:service_subscription}}**, viz [Předplatné, tarify a doplňky](/napoveda/predplatne).
