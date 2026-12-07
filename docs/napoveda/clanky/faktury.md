---
id: faktury
kategorie: faktury-a-pokladna
nazev: Faktury a účetnictví
shrnuti: Faktura ze zakázky, DPH, QR platba, zálohové faktury, dobropisy, uzávěrka a odeslání do účetnictví.
obrazovky: [invoices, settings:service_billing]
pruvodci: [faktury, faktury-souhrnna]
klicova_slova: [faktura, vyúčtování, dph, neplátce, záloha, dobropis, variabilní symbol, idoklad, fakturoid, uzávěrka]
overeno: 2026-12-07
---

Fakturu vystavíte přímo ze zakázky, položky se převezmou z provedených oprav. Číselné řady, splatnost a údaje pro DPH nastavíte v **{{nastaveni:service_billing}}**.


Když nejste plátce DPH, nechte sazbu nulovou a do patičky faktury se doplní věta, že nejste plátce.


Na faktuře může být **QR platba**, takže zákazník zaplatí telefonem a nemusíte hlídat variabilní symbol. Stačí vyplnit číslo účtu, IBAN si jobi odvodí.


Při označení faktury jako zaplacené se jobi zeptá, čím zákazník platil (hotově, kartou, převodem). Tlačítko **Uzávěrka** nad seznamem faktur pak ukáže **denní uzávěrku**: zaplacené doklady daného dne rozdělené podle způsobu platby, s tiskem pro předání pokladny.


Kromě běžné faktury vystavíte **zálohovou fakturu** (třeba na drahý díl) a po zaplacení ji jedním kliknutím vyúčtujete – záloha se odečte. K vystavené faktuře jde vystavit **dobropis**. Každý druh má vlastní číselnou řadu (FV, ZF, DB) a doklady na sebe odkazují.


**Variabilní symbol** se odvodí z čísla dokladu a vpředu má číslici druhu: 1 pro fakturu, 2 pro zálohovou, 3 pro dobropis. Faktura FV2026-0001 tak má symbol 120260001. Bez toho by faktura a zálohová faktura se stejným pořadovým číslem měly symbol shodný a banka by platby nerozeznala. Symbol si můžete u konkrétního dokladu přepsat.


Fakturu jde odeslat do **iDokladu** nebo **Fakturoidu**, každou zvlášť; zálohové faktury a dobropisy se neodesílají. {{dostupnost:ucetni}} Napojení je ve stejné sekci; potřebujete z účetní aplikace API klíč. Kde ho najdete a ve kterém jejich tarifu je dostupný, popisuje nápověda iDokladu a Fakturoidu.
