---
id: zakaznici
kategorie: zakaznici
nazev: Zákazníci – adresář, historie a import
shrnuti: Karta zákazníka, hledání a filtry, rychlé akce, zařízení a útrata, duplicity, úpravy s ARES a historií, kontakty v telefonu, import z CSV a anonymizace.
obrazovky: [customers, settings:communication_kontakty, settings:service_gdpr]
pruvodci: [zakaznici, nastaveni-gdpr]
klicova_slova: [zákazník, adresář, kontakt, historie zákazníka, nový zákazník, duplicita, ares, dič, zavolat, imei, import zákazníků, csv, kontakty v telefonu, gdpr, anonymizace]
overeno: 2026-12-10
---

## Jak zákazník vzniká

Zákazníka nemusíte zakládat zvlášť. Přibude do adresáře sám s první zakázkou: jméno a telefon napíšete jednou při příjmu a příště se po zadání telefonu nabídne. Při dalším příjmu tak nic nepřepisujete a všechny opravy jednoho člověka máte pohromadě.

Zákazníka bez zakázky (například firmu, se kterou teprve domlouváte spolupráci) založíte tlačítkem **+ Zákazník**. Když telefon už má jiný zákazník, jobi ho nabídne místo druhé karty se stejným číslem.

## Hledání a úprava údajů

Na stránce **Zákazníci** napište jméno, telefon, e-mail, firmu, IČO nebo zařízení – seznam se zúží už při psaní. Hledá se i bez háčků („dvoracek“ najde Dvořáček), telefon i s mezerami a zařízení podle názvu, sériového čísla nebo IMEI. Když se zákazník našel podle zařízení, řádek to napíše.

Pod hledáním jsou filtry **Otevřená zakázka**, **Firmy**, **Bez telefonu** a **Možné duplicity** a vpravo řazení podle jména, posledního příchodu do servisu, počtu zakázek nebo data založení. U zákazníka v seznamu vidíte, jestli má otevřenou zakázku, kolik zakázek měl a kdy byl v servisu naposledy.

## Karta zákazníka

Karta začíná kontakty a tlačítky **Zavolat**, **SMS**, **E-mail** a **+ Nová zakázka** (otevře příjem s tímto zákazníkem už vyplněným). Poznámka k zákazníkovi, třeba „volat až po 16. hodině“, je hned nahoře, aby ji nikdo nepřehlédl.

Pod tím je přehled: počet zakázek, otevřené zakázky, kolik zákazník u vás utratil (součet uzavřených zakázek po slevě) a kdy byl v servisu naposledy. Následují otevřené zakázky, jeho zařízení (seskupená podle sériového čísla, s počtem oprav), historie zakázek a se zapnutým modulem Faktury i jeho faktury. Kliknutím otevřete detail.

Na telefonu se karta otevře přes celou obrazovku a tlačítka Volat, SMS a + Zakázka jsou pořád dole po ruce. Zpět na seznam vede **‹ Zákazníci** nahoře.

## Úprava údajů

Tlačítkem **Upravit** opravíte jméno, telefon, e-mail, firmu, IČO, DIČ a adresu pro doklady. U firmy stačí napsat IČO a kliknout na **Načíst z ARES** – doplní se název, DIČ a sídlo. Každá změna se zapíše do **historie změn** zákazníka, takže je vidět, kdo a kdy údaje přepsal. Údaje se pak použijí v nových zakázkách i na fakturách.

Upravovat, mazat, importovat a zakládat zákazníky v adresáři může jen ten, kdo má oprávnění **Správa zákazníků**. Ostatní kartu jen čtou; zákazníka při příjmu zakázky založí každý.

## Možné duplicity

Dva zákazníci nemůžou mít stejný telefon. Když má stejné jméno karta bez telefonu a karta s telefonem, nebo dvě karty stejný e-mail, ukáže karta upozornění **Možná duplicita** s odkazem na druhou kartu. Všechny takové karty najdete filtrem **Možné duplicity**.

## Žádosti o hodnocení a souhlasy se SMS

Zaškrtnutím **Neposílat žádosti o recenzi** zákazníka vyřadíte z automatických žádostí o hodnocení, i když k nim dal souhlas. V kartě zákazníka je také historie jeho souhlasů se SMS. Jak souhlasy fungují, popisuje článek [SMS zákazníkům](/napoveda/sms).

## Smazání zákazníka

Zákazníka smažete v kartě přes **⋯ → Smazat zákazníka**. Potvrzení řekne, kolik zakázek a faktur se ho týká. Smazání je nevratné. Jeho zakázky a faktury zůstanou zachované, jen už nebudou k zákazníkovi přiřazené. Smaže se i historie změn zákazníka.

## Zákazníci v kontaktech telefonu

V **{{nastaveni:communication_kontakty}}** si každý vytvoří přístup pro svůj telefon. Zákazníci servisu se pak objeví v Kontaktech telefonu a aktualizují se sami, včetně firmy, adresy a posledních zakázek v poznámce. Když zákazník volá, hned vidíte, kdo to je.

Kontakty v telefonu jsou jen pro čtení, upravují se v jobi. Ztracenému telefonu přístup zrušíte ve stejné sekci.

## Import zákazníků z jiného systému

Tlačítko **Import z CSV** na stránce Zákazníci (na telefonu v nabídce **⋯**) nahraje zákazníky najednou z exportu jiného programu nebo z tabulky v Excelu uložené jako CSV. Sloupce se poznají podle názvů v hlavičce a jdou ručně opravit. Zákazník s telefonem, který už v jobi máte, se přeskočí, takže import můžete spustit i opakovaně. Více v článku [Online rezervace, Jobi Web, import dat a API](/napoveda/import-a-api).

## Ochrana osobních údajů

Osobní údaje se nesmí držet napořád. V **{{nastaveni:service_gdpr}}** nastavíte, že zákazník bez zakázky za zvolený počet let (doporučeno je 5) přijde o jméno, kontakty, adresu, fotky a SMS. Zakázky zůstanou jako záznam pro statistiky a faktury beze změny. Rozpracovaná zakázka nebo nezaplacená faktura zákazníka chrání.

Pravidlo se poprvé spouští ručně: v náhledu uvidíte, koho by se dotklo, a potvrdíte ho. Pak běží samo každou noc a každý běh se zapíše do protokolu. Nastavení může měnit majitel nebo administrátor.
