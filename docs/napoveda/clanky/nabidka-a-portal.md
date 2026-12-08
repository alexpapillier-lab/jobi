---
id: nabidka-a-portal
kategorie: nabidky
nazev: Cenová nabídka a zákaznický portál
shrnuti: Odkaz na stav zakázky pro zákazníka, cenová nabídka ke schválení online, podpis převzetí a QR platba.
obrazovky: [orders, settings:communication_automations]
pruvodci: [detail-zakazky, nastaveni-automatizace]
klicova_slova: [nabídka, schválení, portál, odkaz pro zákazníka, podpis, qr platba]
overeno: 2026-12-07
---

## Co je zákaznický portál

Každá zakázka má vlastní **odkaz na stav zakázky**. Zákazník ho otevře v telefonu bez instalace a bez přihlášení a vidí:

- v jakém stavu zakázka je a kde je zařízení,
- požadovanou opravu, předpokládané dokončení a cenu,
- cenovou nabídku ke schválení,
- fotky z příjmu a diagnostiky,
- QR kód pro platbu předem,
- telefon servisu, aby mohl rovnou zavolat.

Přínos pro servis: méně telefonátů „Jak to vypadá s mým telefonem?“ a zákazník má všechno na jednom místě.

## Jak zákazníkovi poslat odkaz

Odkaz najdete v detailu zakázky v kartě **Zákaznický portál**. Pošlete ho SMS přímo z jobi, nebo ho zkopírujete a pošlete e-mailem či jinou cestou. Automaticky ho může posílat i automatizace – do zprávy vložíte proměnnou odkaz na stav zakázky, viz [Stavy zakázek a automatizace](/napoveda/stavy-a-automatizace).

## Podpis převzetí do opravy

Na portálu se zákazník může podepsat prstem nebo myší a potvrdit tak převzetí zařízení do opravy podle příjmového protokolu. Hodí se, když zařízení přijímáte bez papíru nebo poštou. Podpis i čas uvidíte v zakázce.

## Cenová nabídka a schválení online

Když se při diagnostice ukáže, že oprava bude jiná nebo dražší, sestavíte **cenovou nabídku** v detailu zakázky v kartě Zákaznický portál. Položky přidáte z ceníku oprav k danému zařízení nebo ručně a ceny jdou u každé přepsat. Formulář se předvyplní tím, co už na zakázce je.

Zákazník na portálu uvidí rozpis položku po položce a výzvu, že bez schválení opravu nezahájíte. Může:

- **Schválit opravu** – tím souhlasí s opravou za uvedenou cenu,
- **nesouhlasit** – a připsat poznámku, například že si zařízení vyzvedne neopravené.

Rozhodnutí se okamžitě objeví v zakázce i s časem. Nemusíte zákazníkovi volat a máte písemný doklad, s čím souhlasil.

## Po schválení

Tlačítkem **Přenést do provedených oprav** převezmete schválené položky do zakázky, takže se faktura nemůže rozejít s tím, na čem jste se dohodli.

Automatizace umí na rozhodnutí zákazníka reagovat: po schválení třeba přepnout zakázku do stavu Oprava, po zamítnutí zapsat poznámku technikovi. Hotové pravidlo **Nabídka bez odpovědi** pošle zákazníkovi odkaz znovu, když 2 dny nereaguje.

## Platba předem

Pokud máte v **{{nastaveni:service_contact}}** vyplněný bankovní účet, zákazník uvidí na portálu QR kód a může zaplatit předem, nebo až při vyzvednutí.
