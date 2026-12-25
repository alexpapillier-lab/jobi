---
id: nabidka-a-portal
kategorie: nabidky
nazev: Cenová nabídka a zákaznický portál
shrnuti: Odkaz na stav zakázky pro zákazníka, cenová nabídka ke schválení online, podpis převzetí a QR platba.
obrazovky: [orders, settings:communication_portal, settings:communication_automations]
pruvodci: [detail-zakazky, nastaveni-automatizace]
klicova_slova: [nabídka, schválení, portál, odkaz pro zákazníka, podpis, qr platba, stav zakázky, průběh opravy, platnost odkazu, zneplatnit odkaz, upozornění, e-mail o schválení]
overeno: 2026-12-09
---

## Co je zákaznický portál

Každá zakázka má vlastní **odkaz na stav zakázky**. Zákazník ho otevře v telefonu bez instalace a bez přihlášení a vidí:

- zařízení, požadovanou opravu, předpokládané dokončení a kde zařízení je,
- jak daleko je oprava, pokud si to zapnete (viz níže),
- cenovou nabídku ke schválení, výrazně nahoře, dokud na ni nezareaguje,
- cenu a QR kód pro platbu předem,
- fotky z příjmu a diagnostiky,
- kontakt na servis: tlačítka Zavolat, Napsat a Navigovat a otevírací dobu.

Stránka je udělaná hlavně pro telefon a v tmavém režimu telefonu se zobrazí tmavě.

Přínos pro servis: méně telefonátů „Jak to vypadá s mým telefonem?“ a zákazník má všechno na jednom místě.

## Stav zakázky v portálu

Ve výchozím nastavení zákazník stav zakázky nevidí. Zapnete ho v **{{nastaveni:communication_portal}}** přepínačem **Ukazovat zákazníkovi stav zakázky**.

Zákazník pak uvidí jednoduchou osu pěti kroků: **Přijato → Diagnostika → V opravě → Hotovo, k vyzvednutí → Předáno** a od kdy je zakázka v aktuálním kroku. Vaše interní názvy stavů neuvidí.

U každého svého stavu vyberete, ke kterému kroku patří. Jobi při zapnutí navrhne přiřazení podle názvů stavů, vy ho jen zkontrolujete. Dále můžete zvolit:

- **Ukončeno bez opravy** – například u zrušené zakázky nebo opravy, kterou zákazník odmítl,
- **Nezobrazovat** – zákazník u takového stavu neuvidí žádný krok ani datum, stránka vypadá stejně jako s vypnutou funkcí.

Nový stav, který přidáte později, dostane navržený krok; v Nastavení je u něj poznámka „(návrh)“. Měnit to smí admin a člen s oprávněním upravovat nastavení servisu.

## Jak zákazníkovi poslat odkaz

Odkaz najdete v detailu zakázky v kartě **Zákaznický portál**. Pošlete ho SMS přímo z jobi, nebo ho zkopírujete a pošlete e-mailem či jinou cestou. Automaticky ho může posílat i automatizace – do zprávy vložíte proměnnou odkaz na stav zakázky, viz [Stavy zakázek a automatizace](/napoveda/stavy-a-automatizace).

## Jak dlouho odkaz platí

Odkaz platí, dokud je zakázka otevřená, a ještě **90 dní po jejím uzavření**, aby se zákazník mohl k opravě vrátit. Pak se odkaz zavře a zákazník místo zakázky uvidí jen hlášení, že platnost vypršela, a kontakt na váš servis. Když zakázku znovu otevřete, odkaz zase platí bez omezení. Do kdy odkaz platí, vidíte v kartě **Zákaznický portál** pod odkazem.

Potřebujete poslat odkaz k zakázce, která je uzavřená déle? Otevřete její detail. Jobi k ní samo vytvoří nový odkaz platný dalších 90 dní a ten zákazníkovi pošlete.

## Zneplatnění odkazu

Když se odkaz dostal k někomu, komu nepatří (zákazník ho přeposlal, prodal telefon se zprávou), klikněte v kartě **Zákaznický portál** na **Zneplatnit a vytvořit nový odkaz**. Starý odkaz okamžitě přestane fungovat a vznikne nový, který zákazníkovi pošlete znovu. Zneplatnění se zapíše do historie portálu u zakázky. Smí ho udělat člen týmu s oprávněním upravovat zakázky.

## Podpis převzetí do opravy

Na portálu se zákazník může podepsat prstem nebo myší a potvrdit tak převzetí zařízení do opravy podle příjmového protokolu. Hodí se, když zařízení přijímáte bez papíru nebo poštou. Podpis i čas uvidíte v zakázce.

## Cenová nabídka a schválení online

Když se při diagnostice ukáže, že oprava bude jiná nebo dražší, sestavíte **cenovou nabídku** v detailu zakázky v kartě Zákaznický portál. Položky přidáte z ceníku oprav k danému zařízení nebo ručně a ceny jdou u každé přepsat. Formulář se předvyplní tím, co už na zakázce je.

Zákazník na portálu uvidí rozpis položku po položce a výzvu, že bez schválení opravu nezahájíte. Může:

- **Schválit opravu** – tím souhlasí s opravou za uvedenou cenu,
- **nesouhlasit** – a připsat poznámku, například že si zařízení vyzvedne neopravené.

Rozhodnutí se okamžitě objeví v zakázce i s časem. Nemusíte zákazníkovi volat a máte písemný doklad, s čím souhlasil.

Rozhodnutí může zapsat jen zákazník v portálu. V jobi nabídku za zákazníka schválit ani zamítnout nejde a nabídku, o které už rozhodl, nejde dodatečně změnit ani zrušit. Když se cena změní, pošlete mu novou nabídku tlačítkem **Poslat novou nabídku**. Původní rozhodnutí zůstane v historii portálu.

Jakmile zakázku vydáte nebo stornujete, nabídka bez odpovědi zákazníkovi z portálu zmizí a schválit ji už nejde. Když zakázku znovu otevřete, nabídka se vrátí.

## Upozornění na rozhodnutí zákazníka

Když zákazník schválí nebo zamítne nabídku nebo podepíše převzetí, jobi vám to hned ukáže v aplikaci. Uvidíte bublinu s kódem zakázky a tlačítkem **Otevřít zakázku**. Když máte povolená systémová oznámení (například kvůli chatu týmu) a jobi zrovna nemáte v popředí, přijde i systémové oznámení. Upozornění uvidí jen ti, kdo mají přístup k pobočce zakázky.

Chcete-li navíc e-mail, zapněte v **Nastavení → Komunikace se zákazníkem → Zákaznický portál** volbu **Posílat upozornění e-mailem**. Můžete zadat adresu, kam e-mail půjde. Bez ní přijde na kontaktní e-mail servisu, nebo pobočky, pokud má vlastní. E-mail obsahuje kód zakázky, zařízení, částku nabídky a poznámku zákazníka.

## Po schválení

Tlačítkem **Přenést do provedených oprav** převezmete schválené položky do zakázky, takže se faktura nemůže rozejít s tím, na čem jste se dohodli.

Automatizace umí na rozhodnutí zákazníka reagovat: po schválení třeba přepnout zakázku do stavu Oprava, po zamítnutí zapsat poznámku technikovi. Hotové pravidlo **Nabídka bez odpovědi** pošle zákazníkovi odkaz znovu, když 2 dny nereaguje.

## Platba předem

Pokud máte v **{{nastaveni:service_contact}}** vyplněný bankovní účet, zákazník uvidí na portálu QR kód a může zaplatit předem, nebo až při vyzvednutí.

Částka k platbě je vždy stejná jako cena na portálu: součet provedených oprav po slevě, a dokud žádné nejsou, schválená cenová nabídka. Dokud cenová nabídka čeká na rozhodnutí zákazníka, QR kód pro platbu se neukáže. Nezobrazí se ani tehdy, když má zakázka zaplacenou fakturu.
