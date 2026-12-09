---
id: import-a-api
kategorie: jobi-web
nazev: Online rezervace, jobi Web, import dat a API
shrnuti: Rezervace z webu, jobi Web, API a webhooky a nahrání zákazníků, katalogu a skladu ze souboru.
obrazovky: [calendar, customers, devices, settings:orders_rezervace, settings:service_api]
pruvodci: [nastaveni-rezervace, kalendar, objednavky-z-webu, nastaveni-api]
klicova_slova: [rezervace, objednání, formulář na web, widget, import, csv, api, token, webhook]
overeno: 2026-12-09
---

**Online rezervace** má každý tarif a nastavíte je v **{{nastaveni:orders_rezervace}}**: zapnete přijímání, vyplníte adresu servisu, otevírací dny a hodiny a zkopírujete kód formuláře na svůj web. Zákazník napíše, co má za zařízení a kdy chce přijít; rezervace přistane v **Kalendáři**, kde ji potvrdíte nebo z ní jedním kliknutím založíte zakázku s předvyplněnými údaji. S **jobi Webem** formulář navíc nabídne model a opravy z vašeho ceníku: zákazník si může zaškrtnout i víc oprav najednou a hned vidí předběžnou cenu, jak dlouho to potrvá a kdy bude hotovo. Zakázka založená z takové rezervace už má opravy připravené.

Formulář nabízí jen dny a časy, kdy máte otevřeno: minulost, zavřené dny ani časy, které dnes už uplynuly, si zákazník nevybere, a termín mimo otevírací dobu se neuloží ani z vlastního formuláře přes API. Otevírací doba se počítá v českém čase. Barvy formuláře se přizpůsobí barvě textu vašeho webu, takže je čitelný na světlém i tmavém pozadí. Rezervaci zrušíte tlačítkem **Zrušit** v Kalendáři; jobi se nejdřív zeptá, protože zrušenou rezervaci už nejde vrátit, a zákazníkovi nic nepošle – dejte mu vědět sami.

Když zákazník ve formuláři vyplní e-mail, přijde mu potvrzení, že rezervace dorazila, s termínem a kontaktem na servis. Potvrzení na jednu adresu i počet potvrzení za den jsou omezené, aby formulář nešlo zneužít k rozesílání pošty. Rezervace se uloží vždy, jen potvrzení pak nepřijde.


**Jobi Web** jsou hotové prvky pro váš vlastní web: formulář „Pošlete nám zařízení“, ceník oprav a rezervace s výběrem oprav a cenou. Kód pro vložení na web zkopírujete v **{{nastaveni:service_api}}**. {{dostupnost:web}}


Pro vlastní napojení, třeba pokladny nebo e-shopu, slouží **API a webhooky**. {{dostupnost:api}} API umí i **zápis** s tokenem: přes něj jde zakládat, upravovat a mazat produkty a opravy a spravovat značky, kategorie a modely. Kdo má vlastní pokladnu, e-shop nebo si chce udělat vlastní rozhraní na sklad, nemusí nic klikat v jobi. Dokumentace je v {{nastaveni:service_api}}.


**Zákazníky** z jiného systému nahrajete v **Zákazníci → Import z CSV**: stačí export z předchozí aplikace nebo tabulka z Excelu uložená jako CSV. Sloupce se poznají podle názvů v hlavičce (jméno, telefon, e-mail, firma, IČO, adresa, poznámka) a jdou ručně opravit; zákazník s telefonem, který už v jobi máte, se přeskočí, takže import jde spustit i opakovaně.


Katalog zařízení a oprav jde nahrát hromadně: v **Zařízení** je tlačítko Import, které bere textový soubor se značkami, kategoriemi, modely a opravami zapsanými pomocí klíčových slov. Vzorový soubor si stáhnete tamtéž a duplicity se přeskočí samy. Ceny a náklady existujících oprav hromadně změníte nahráním souboru XLSX.


Stejným způsobem, textovým souborem, jde nahrát **produkty do skladu** ze sekce Sklad.


Přecházíte-li z jiného programu, napište nám. Převod dat z jiného systému řešíme po individuální domluvě.


Přes API jde vystavit váš ceník oprav nebo dostupnost skladu na vlastní web či e-shop, takže se ceny nikde neopisují. Tokeny se spravují v **{{nastaveni:service_api}}**; každý token jde kdykoli odvolat.
