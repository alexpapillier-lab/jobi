---
id: pripominky-servisu
kategorie: procesy
nazev: Připomínky pravidelného servisu
shrnuti: Připomeňte zákazníkovi SMS nebo e-mailem příští servis zařízení – za rok, za půl roku nebo k přesnému datu.
obrazovky: [orders, settings:orders_pripominky]
pruvodci: []
klicova_slova: [připomínka, pravidelný servis, příští servis, prohlídka, předsezónní servis, odvápnění, interval, souhlas, marketing]
overeno: 2026-12-07
---

Kolo na jarní prohlídku, sekačka na předsezónní servis, kávovar na odvápnění. Jobi může zákazníkovi příští servis připomenout SMS nebo e-mailem.

## Zapnutí

Připomínky jsou ve výchozím stavu vypnuté. Zapne je vlastník nebo správce v **{{nastaveni:orders_pripominky}}**. Tam nastavíte i výchozí interval, kanál a text, který se u zakázky předvyplní. V textu fungují stejné proměnné jako v automatizacích, třeba `{{customer_name}}`, `{{device_label}}` nebo `{{service_name}}`.

Když připomínky vypnete, naplánované zůstanou, ale nic se neodešle. Po opětovném zapnutí odejdou v nejbližším okně, i když jejich datum už prošlo.

## Naplánování u zakázky

V detailu zakázky je karta **Příští servis**. Klikněte na **Naplánovat připomínku**, vyberte, kdy (za 3, 6, 12 nebo 24 měsíců, nebo přesné datum), kanál a případně upravte text. Připomínka odejde v daný den mezi 9. a 19. hodinou.

Stejné zařízení má vždy jen jednu čekající připomínku. Zařízení se pozná podle sériového čísla nebo IMEI, bez něj podle zákazníka a názvu zařízení. Když totéž kolo přijde znovu a naplánujete připomínku u nové zakázky, původní se jen přesune, druhá nevznikne.

Ukázkovým zakázkám se servis nepřipomíná.

## Přehled, změna a zrušení

V **{{nastaveni:orders_pripominky}}** je seznam nadcházejících termínů. U každého můžete změnit datum nebo připomínku zrušit. Totéž jde v kartě Příští servis u zakázky. Pod seznamem uvidíte i naposledy vyřízené připomínky a proč případně neodešly.

## Souhlas zákazníka

Připomínka nabízí další servis, je to tedy obchodní sdělení. Odejde jen zákazníkovi, který má v evidenci souhlasů zaznamenaný souhlas s **marketingem**. Souhlas se vede k telefonnímu číslu, a proto platí i pro e-mail. Zaznamenáte ho v panelu SMS u zakázky nebo v kartě zákazníka, víc v návodu [SMS zákazníkům](/napoveda/sms).

Když zákazník souhlas odvolá nebo pošle STOP, připomínka se neodešle a v přehledu uvidíte důvod. SMS připomínka navíc potřebuje aktivní modul SMS a volné zprávy v balíčku. Karta u zakázky ukazuje, jestli zákazník souhlas má.
