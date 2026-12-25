---
id: import-a-api
kategorie: jobi-web
nazev: Online rezervace, jobi Web, import dat a API
shrnuti: Rezervace z webu, jobi Web, API a webhooky a nahrání zákazníků, katalogu a skladu ze souboru.
obrazovky: [calendar, dnes, customers, devices, settings:orders_rezervace, settings:service_api]
pruvodci: [nastaveni-rezervace, kalendar, objednavky-z-webu, nastaveni-api]
klicova_slova: [ceník na web, formulář objednávky, pošlete nám zařízení, rezervace, objednání, svátky, dovolená, oznámení zákazníkovi, připomínka, změna termínu, formulář na web, widget, import, csv, api, token, webhook]
overeno: 2026-12-25
---

**Online rezervace** má každý tarif a nastavíte je v **{{nastaveni:orders_rezervace}}**: zapnete přijímání, nastavíte otevírací dny a hodiny, zavřené dny a připomínku den předem a zkopírujete kód formuláře na svůj web. Adresu servisu, podle které formulář najde právě váš servis, nastavíte jednou pro celý web v **{{nastaveni:service_api}}** na záložce **Přehled**. Zákazník napíše, co má za zařízení a kdy chce přijít; rezervace přistane v **Kalendáři**, kde ji potvrdíte, přesunete nebo z ní jedním kliknutím založíte zakázku s předvyplněnými údaji. Nová rezervace se ohlásí upozorněním a číslem u Kalendáře v menu, i když máte otevřenou jinou obrazovku, a nepotvrzené najdete i na obrazovce **Dnes** v kartě „Nové rezervace k potvrzení“. S **jobi Webem** formulář navíc nabídne model a opravy z vašeho ceníku: zákazník si může zaškrtnout i víc oprav najednou a hned vidí předběžnou cenu, jak dlouho to potrvá a kdy bude hotovo. Zakázka založená z takové rezervace už má opravy připravené.

Formulář nabízí jen dny a časy, kdy máte otevřeno: minulost, zavřené dny, státní svátky, vaši dovolenou ani časy, které dnes už uplynuly, si zákazník nevybere, a termín mimo otevírací dobu se neuloží ani z vlastního formuláře přes API. Otevírací doba se počítá v českém čase. Barvy formuláře se přizpůsobí barvě textu vašeho webu, takže je čitelný na světlém i tmavém pozadí. Státní svátky jsou zavřené samy (vypnete to zaškrtávátkem v nastavení rezervací) a dovolenou nebo inventuru přidáte tamtéž v části **Zavřeno navíc** jako období od–do. Formulář pod výběrem data ukáže, kdy máte v nejbližších týdnech zavřeno.

Zákazník nemusí vybrat hodinu: když u času nechá **Kdykoliv během otevírací doby**, uvidíte u rezervace den a slovo **kdykoliv** – v Kalendáři, na obrazovce Dnes i v e-mailech. V Kalendáři taková rezervace patří k celému dni, s jinou nekoliduje a po termínu je až druhý den. Když ji přesunete, vyberete už konkrétní čas. Zakázka založená z takové rezervace má předpokládaný termín dokončení prázdný a den příchodu v poznámce k zařízení.

Rezervace s termínem uvidíte v **Kalendáři** přímo v agendě i na časové ose, modře a odlišené od zakázek; když se dvě rezervace časově překrývají, mají štítek **Kolize**. Rezervace bez termínu zůstávají jen v panelu **Rezervace z webu**: na počítači vpravo vedle agendy, na telefonu a tabletu ve sbaleném proužku nad agendou (klepnutím ho rozbalíte, telefon zákazníka jde rovnou vytočit).

**Potvrdit**, **Přesunout** a **Zrušit** otevřou okno, kde rovnou rozhodnete, jestli zákazníkovi dát vědět: e-mailem (když ho vyplnil) a se SMS modulem i SMS, pokud má zákazník souhlas se servisními SMS. Zpráva má pevný text – termín, zařízení, opravu z ceníku a kontakt na vás; u zrušení omluvu a nabídku jiného termínu. U zrušení můžete oznámení vypnout a zákazníkovi zavolat sami. Pod rezervací pak vidíte, jestli a kudy zákazník zprávu dostal, nebo proč neodešla (třeba chybí souhlas se SMS). Zrušenou rezervaci už nejde vrátit, proto se jobi před zrušením zeptá.

Když zákazník ve formuláři vyplní e-mail, přijde mu potvrzení, že rezervace dorazila, s termínem a kontaktem na servis. Potvrzení na jednu adresu i počet potvrzení za den jsou omezené, aby formulář nešlo zneužít k rozesílání pošty. Rezervace se uloží vždy, jen potvrzení pak nepřijde.

V potvrzení i v dalších e-mailech o rezervaci je odkaz, kterým si zákazník **sám změní termín nebo rezervaci zruší** – jde to nejpozději hodinu před termínem (u volby kdykoliv hodinu před koncem otevírací doby toho dne) a nový termín si vybere jen v otevírací době mimo svátky a vaše zavřené dny. Změna se vám hned ukáže v Kalendáři (u rezervace „Zákazník sám přesunul termín… – potvrďte ho“) a přijde vám o ní e-mail na adresu firmy. Přesunutá rezervace čeká znovu na vaše potvrzení.

V nastavení rezervací můžete zapnout **připomínku den před termínem**: potvrzeným rezervacím jobi ráno den předem pošle e-mail s termínem, adresou a odkazem na změnu. Se SMS modulem můžete přidat i SMS – dostanou ji jen zákazníci se souhlasem se servisními SMS a čerpá z vašeho balíčku. U rezervace pak vidíte, jestli připomínka odešla.

Proti robotům formulář chrání limity (10 rezervací za hodinu z jedné adresy, 100 za den na servis) a ověření, že zákazník není robot, které se ukáže nad tlačítkem Odeslat. Má-li váš web přísnou bezpečnostní politiku (Content-Security-Policy), povolte v ní skript a rámy z appjobi.com.


**Jobi Web** jsou hotové prvky pro váš vlastní web: formulář „Pošlete nám zařízení“, ceník oprav a rezervace s výběrem oprav a cenou. Kód pro vložení na web zkopírujete v **{{nastaveni:service_api}}** na záložce **Na váš web**; na záložce **Přehled** hned vidíte, co máte zapnuté a co ještě chybí. {{dostupnost:web}}

**Ceník na webu** nevypisuje všechny modely naráz. Zákazník vybere typ zařízení a model, případně model rovnou vyhledá, a uvidí opravy s cenou a dobou opravy. Když máte na stejné stránce i formulář „Pošlete nám zařízení“, tlačítko **Objednat** u opravy formulář rovnou předvyplní modelem i opravou. Je-li formulář na jiné stránce vašeho webu, přidejte k ceníku atribut s její adresou, třeba `data-formular="/objednavka"`, a tlačítko ji otevře s předvyplněnou opravou.

**Formulář „Pošlete nám zařízení“** vede zákazníka ve čtyřech krocích: zařízení a oprava z vašeho ceníku (s cenou), kontakt, jak zařízení předá (osobně nebo přepravcem s adresou pro vrácení) a souhlas s podmínkami. Chybně vyplněná pole ukáže přímo u nich. Barvu tlačítek nastavíte v {{nastaveni:service_api}} na záložce Na váš web u formuláře objednávky, u ceníku atributem `data-akcent="#e11d48"`. Ceník i formulář mají vlastní čitelné písmo, samy poznají, jestli je váš web světlý, nebo tmavý, a přizpůsobí se šířce místa, kam je vložíte, včetně mobilu. Přepínačem **Poslat zákazníkovi potvrzení e-mailem** tamtéž zapnete potvrzení: kdo vyplní e-mail, dostane číslo objednávky, opravu z ceníku a váš kontakt. Text, který zákazník do formuláře napsal, v e-mailu není, a potvrzení je ve výchozím stavu vypnuté.


Pro vlastní napojení, třeba pokladny nebo e-shopu, slouží **API a webhooky**. {{dostupnost:api}} API umí i **zápis** s tokenem: přes něj jde zakládat, upravovat a mazat produkty a opravy a spravovat značky, kategorie a modely. Kdo má vlastní pokladnu, e-shop nebo si chce udělat vlastní rozhraní na sklad, nemusí nic klikat v jobi. Klíče (tokeny) a dokumentaci najdete v {{nastaveni:service_api}} na záložce **Napojení programů**, upozornění pro váš web na záložce **Upozornění**.


**Zákazníky** z jiného systému nahrajete v **Zákazníci → Import ze souboru**: stačí export z předchozí aplikace nebo tabulka z Excelu (.xlsx nebo CSV). Sloupce se poznají podle názvů v hlavičce (jméno, telefon, e-mail, firma, IČO, adresa, poznámka) a jdou ručně opravit; zákazník s telefonem, který už v jobi máte, se přeskočí, takže import jde spustit i opakovaně.


Katalog zařízení a oprav jde nahrát hromadně: v **Zařízení** je tlačítko Import, které bere textový soubor se značkami, kategoriemi, modely a opravami zapsanými pomocí klíčových slov. Vzorový soubor si stáhnete tamtéž a duplicity se přeskočí samy. Ceny a náklady existujících oprav hromadně změníte nahráním souboru XLSX.


Stejným způsobem, textovým souborem, jde nahrát **produkty do skladu** ze sekce Sklad.


Přecházíte-li z jiného programu, napište nám. Převod dat z jiného systému řešíme po individuální domluvě.


Přes API jde vystavit váš ceník oprav nebo dostupnost skladu na vlastní web či e-shop, takže se ceny nikde neopisují. Klíče (tokeny) se spravují v **{{nastaveni:service_api}}** na záložce Napojení programů; každý jde kdykoli odvolat.
