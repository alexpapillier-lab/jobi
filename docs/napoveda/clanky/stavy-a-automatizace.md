---
id: stavy-a-automatizace
kategorie: automatizace
nazev: Stavy zakázek a automatizace
shrnuti: Vlastní stavy zakázek, zprávy při změně stavu, upomínky a důvod storna.
obrazovky: [settings:orders_statuses, settings:communication_automations]
pruvodci: [nastaveni-statusy, nastaveni-automatizace]
klicova_slova: [status, stav, automatická zpráva, upomínka, recenze, storno, připraveno k vyzvednutí]
overeno: 2026-12-07
---

Stavy si servis pojmenuje sám v **{{nastaveni:orders_statuses}}**: název, barva, pořadí a jestli je stav konečný. Konečné stavy odečítají díly ze skladu a zakázka se přesune mezi dokončené.


Na změnu stavu se dají navěsit zprávy. V **{{nastaveni:communication_automations}}** nastavíte pravidlo „když se zakázka dostane do stavu X, pošli šablonu Y“ – typicky „Oprava hotová, můžete si zařízení vyzvednout“.


Automatizace umí hlídat i čas. Pošle upomínku, když zakázka čeká na vyzvednutí déle než zadaný počet dní, nebo žádost o recenzi po výdeji.


Historie každé změny zůstává v zakázce, včetně toho, kdo ji udělal. Když zakázka končí stornem (stav Zrušeno, Storno a podobně), jobi se zeptá na důvod a uloží ho do historie – hodí se pro statistiku i při sporu se zákazníkem.
