---
id: pripominky-servisu
kategorie: procesy
nazev: Připomínky pravidelného servisu
shrnuti: Připomeňte zákazníkovi SMS nebo e-mailem příští servis zařízení – za rok, za půl roku nebo k přesnému datu.
obrazovky: [orders, settings:orders_pripominky]
pruvodci: []
klicova_slova: [odhlášení, e-mail, časové pásmo, připomínka, pravidelný servis, příští servis, prohlídka, předsezónní servis, odvápnění, interval, souhlas, marketing]
overeno: 2026-12-07
---

Kolo na jarní prohlídku, sekačka na předsezónní servis, kávovar na odvápnění. Jobi může zákazníkovi příští servis připomenout SMS nebo e-mailem.

## Zapnutí

Připomínky jsou ve výchozím stavu vypnuté. Zapne je vlastník nebo správce v **{{nastaveni:orders_pripominky}}**. Tam nastavíte i výchozí interval, kanál a text, který se u zakázky předvyplní. V textu fungují stejné proměnné jako v automatizacích, třeba `{{customer_name}}`, `{{device_label}}` nebo `{{service_name}}`.

Den odeslání a okno 9–19 h se počítají v časovém pásmu servisu. To se uloží z počítače, na kterém připomínky zapnete, a v nastavení ho jde změnit.

Když připomínky vypnete, naplánované zůstanou, ale nic se neodešle. Po opětovném zapnutí odejdou v nejbližším okně, i když jejich datum už prošlo.

## Naplánování u zakázky

V detailu zakázky je karta **Příští servis**. Klikněte na **Naplánovat připomínku**, vyberte, kdy (za 3, 6, 12 nebo 24 měsíců, nebo přesné datum), kanál a případně upravte text. Připomínka odejde v daný den mezi 9. a 19. hodinou.

Zařízení se sériovým číslem nebo IMEI má vždy jen jednu čekající připomínku. Když totéž kolo přijde znovu a naplánujete připomínku u nové zakázky, původní se jen přesune, druhá nevznikne.

Bez sériového čísla nejde poznat, jestli jde o stejný kus. Zákazník může mít třeba dvě stejné sekačky. Jobi proto nic nepřepíše samo: pokud má zákazník čekající připomínku pro zařízení se stejným názvem, zeptá se, jestli jde o totéž zařízení (původní připomínka se nahradí), nebo o jiné (zůstanou obě).

Ukázkovým zakázkám se servis nepřipomíná.

## Přehled, změna a zrušení

V **{{nastaveni:orders_pripominky}}** je seznam nadcházejících termínů. U každého můžete změnit datum nebo připomínku zrušit. Totéž jde v kartě Příští servis u zakázky. Pod seznamem uvidíte i naposledy vyřízené připomínky a proč případně neodešly.

## Souhlas zákazníka

Připomínka nabízí další servis, je to tedy obchodní sdělení. Odejde jen se souhlasem zákazníka, a to zvlášť pro každý kanál a kontakt:

- **SMS** jen se souhlasem s marketingovými SMS k danému telefonnímu číslu. Zaznamenáte ho v panelu SMS u zakázky nebo v kartě zákazníka, víc v návodu [SMS zákazníkům](/napoveda/sms).
- **E-mail** jen se souhlasem s obchodními e-maily k dané e-mailové adrese. Souhlas se SMS pro e-mail neplatí. Když ho zákazník dá u zakázky, zaznamenáte ho přímo v kartě Příští servis po výběru kanálu E-mail.

Souhlasy se nikdy nedomýšlejí a starším zákazníkům se nic nedoplňuje. Souhlas se ověřuje znovu těsně před odesláním. Když zákazník souhlas odvolá, pošle STOP nebo se odhlásí odkazem v patičce e-mailu, připomínka se neodešle a v přehledu uvidíte důvod. SMS připomínka navíc potřebuje aktivní modul SMS a volné zprávy v balíčku. Karta u zakázky ukazuje, jestli zákazník pro zvolený kanál souhlas má.

Každá připomínka odejde nejvýš jednou. Pokud se odesílání přeruší a není jisté, jestli zpráva odešla, Jobi ji znovu neposílá a v přehledu ji označí jako chybu. Zkontrolujte ji a případně naplánujte znovu.
