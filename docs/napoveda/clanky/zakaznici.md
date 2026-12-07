---
id: zakaznici
kategorie: zakaznici
nazev: Zákazníci – adresář, historie a import
shrnuti: Jak vzniká karta zákazníka, úpravy s historií, všechny jeho zakázky, zákazníci v kontaktech telefonu, import z CSV a anonymizace.
obrazovky: [customers, settings:communication_kontakty, settings:service_gdpr]
pruvodci: [zakaznici, nastaveni-gdpr]
klicova_slova: [zákazník, adresář, kontakt, historie zákazníka, import zákazníků, csv, kontakty v telefonu, gdpr, anonymizace]
overeno: 2026-12-07
---

## Jak zákazník vzniká

Zákazníka nemusíte zakládat zvlášť. Přibude do adresáře sám s první zakázkou: jméno a telefon napíšete jednou při příjmu a příště se po zadání telefonu nabídne. Při dalším příjmu tak nic nepřepisujete a všechny opravy jednoho člověka máte pohromadě.

## Hledání a úprava údajů

Na stránce **Zákazníci** napište jméno, telefon, e-mail nebo firmu – seznam se zúží už při psaní. Číslo vpravo u zákazníka je počet jeho zakázek.

Tlačítkem **Upravit** opravíte jméno, telefon, e-mail, firmu, IČO a adresu pro doklady. Každá změna se zapíše do **historie změn** zákazníka, takže je vidět, kdo a kdy údaje přepsal. Údaje se pak použijí v nových zakázkách i na fakturách.

Tlačítko **+ Vytvořit zakázku** přepne na příjem s tímto zákazníkem už vyplněným. Pod kartou najdete všechny jeho zakázky, kliknutím otevřete detail.

## Žádosti o hodnocení a souhlasy se SMS

Zaškrtnutím **Neposílat žádosti o recenzi** zákazníka vyřadíte z automatických žádostí o hodnocení, i když k nim dal souhlas. V kartě zákazníka je také historie jeho souhlasů se SMS. Jak souhlasy fungují, popisuje článek [SMS zákazníkům](/napoveda/sms).

## Smazání zákazníka

Smazání je nevratné. Jeho zakázky zůstanou zachované, jen už nebudou k zákazníkovi přiřazené. Smaže se i historie změn zákazníka.

## Zákazníci v kontaktech telefonu

V **{{nastaveni:communication_kontakty}}** si každý vytvoří přístup pro svůj telefon. Zákazníci servisu se pak objeví v Kontaktech telefonu a aktualizují se sami, včetně firmy, adresy a posledních zakázek v poznámce. Když zákazník volá, hned vidíte, kdo to je.

Kontakty v telefonu jsou jen pro čtení, upravují se v jobi. Ztracenému telefonu přístup zrušíte ve stejné sekci.

## Import zákazníků z jiného systému

Tlačítko **Import z CSV** na stránce Zákazníci nahraje zákazníky najednou z exportu jiného programu nebo z tabulky v Excelu uložené jako CSV. Sloupce se poznají podle názvů v hlavičce a jdou ručně opravit. Zákazník s telefonem, který už v jobi máte, se přeskočí, takže import můžete spustit i opakovaně. Více v článku [Online rezervace, Jobi Web, import dat a API](/napoveda/import-a-api).

## Ochrana osobních údajů

Osobní údaje se nesmí držet napořád. V **{{nastaveni:service_gdpr}}** nastavíte, že zákazník bez zakázky za zvolený počet let (doporučeno je 5) přijde o jméno, kontakty, adresu, fotky a SMS. Zakázky zůstanou jako záznam pro statistiky a faktury beze změny. Rozpracovaná zakázka nebo nezaplacená faktura zákazníka chrání.

Pravidlo se poprvé spouští ručně: v náhledu uvidíte, koho by se dotklo, a potvrdíte ho. Pak běží samo každou noc a každý běh se zapíše do protokolu. Nastavení může měnit majitel nebo administrátor.
