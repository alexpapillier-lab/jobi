---
id: stavy-a-automatizace
kategorie: automatizace
nazev: Stavy zakázek a automatizace
shrnuti: Vlastní stavy zakázek a automatické zprávy zákazníkům – krok za krokem nastavení zprávy „Připraveno k vyzvednutí“.
obrazovky: [settings:orders_statuses, settings:orders_dni_ve_stavu, settings:communication_automations, orders, dnes]
pruvodci: [nastaveni-statusy, nastaveni-dni-ve-stavu, nastaveni-automatizace]
klicova_slova: [status, stav, automatická zpráva, upomínka, recenze, storno, připraveno k vyzvednutí, dlouho ve stavu, zapomenutá zakázka, rychlá odpověď, šablona sms, hotová odpověď, způsob předání, poštou, kurýr, osobně]
overeno: 2027-01-02
---

## Stavy zakázek

Nový servis začíná se stavy Přijato, Diagnostika, Oprava, Testování, Připraveno, Dokončeno a Zrušeno. Přejmenujete je, přidáte nebo změníte pořadí v **{{nastaveni:orders_statuses}}**: název, barva, pořadí a jestli je stav konečný. Konečné stavy odečítají díly ze skladu a zakázka se přesune mezi dokončené.

Historie každé změny zůstává v zakázce, včetně toho, kdo ji udělal. Najdete v ní i odeslané SMS s textem a s tím, kdo je poslal. Když zakázka končí stornem (stav Zrušeno, Storno a podobně), jobi se zeptá na důvod a uloží ho do historie – hodí se pro statistiku i při sporu se zákazníkem.

## Zakázky, které leží ve stavu moc dlouho

Stává se, že zakázka zůstane třeba ve stavu Dokončeno a nikdo ji nepřepne na Připraveno k vyzvednutí. V **{{nastaveni:orders_dni_ve_stavu}}** zaškrtněte stavy, které chcete hlídat, a u každého zadejte, po kolika dnech má upozornit. Každý stav může mít jiný počet dní, třeba Dokončeno po 2 dnech a Čeká na díl po 14. Nově zaškrtnutý stav dostane stejný počet dní jako ostatní a můžete ho změnit. Zakázka, která je ve vybraném stavu tolik dní nebo déle, má v seznamu zakázek i v detailu červený štítek „V tomto stavu 5 dní“. Uvidíte ji na první pohled, nemusíte ji otevírat.

Dny se počítají od poslední změny stavu. Úprava oprav, poznámky nebo ceny je nenuluje. Když zakázku přepnete do jiného stavu, štítek zmizí. Funkce je ve výchozím stavu vypnutá a zapnete ji zaškrtnutím aspoň jednoho stavu. Měnit ji může admin nebo člen s oprávněním upravovat nastavení servisu.

### Jak zapomenuté zakázky najít

V seznamu zakázek je vedle filtru podle stavu tlačítko **Dlouho ve stavu** s počtem v závorce, třeba „Dlouho ve stavu (4)“. Počet říká, kolik zakázek ve zvolené skupině (Aktivní, Vše, Moje…) a stavu je déle, než máte nastavené. Po kliknutí seznam ukáže jen tyhle zakázky, dalším kliknutím filtr zrušíte. Reklamace se s tímto filtrem neukazují. Tlačítko je vidět jen tehdy, když máte hlídání zapnuté.

Na stránce **Dnes** je karta **Zapomenuté zakázky**. Ukazuje, kolik rozpracovaných zakázek je v jednotlivých stavech déle, než máte nastavené, a u každého stavu i nejdelší dobu. Klikněte na stav a otevře se seznam zakázek s tímto stavem a zapnutým filtrem Dlouho ve stavu. Tlačítko Zobrazit v Zakázkách ukáže všechny najednou. Karta se objeví, jen když je hlídání zapnuté a nějaká zakázka limit překročila. Konečné stavy (třeba Vydáno) karta nepočítá. Jde jen o upozornění v aplikaci, zákazníkovi se nic neposílá.

Dokud hlídání nastavené nemáte, ukazuje Dnes kartu **Měsíc beze změny** se zakázkami, které 30 dní nikdo nepřepnul do jiného stavu. Nejstarší jsou první a kliknutím otevřete detail. Po nastavení vlastních limitů ji nahradí Zapomenuté zakázky.

## K čemu jsou automatizace

Automatizace za vás pošle zákazníkovi zprávu ve chvíli, kdy se se zakázkou něco stane. Nemusíte nikomu volat, že je oprava hotová, a nezapomenete na zákazníka, který si zařízení týden nevyzvedl. Pravidla nastavíte v **{{nastaveni:communication_automations}}**. Pravidlo má vždy dvě části: **kdy** se spustí a **co** udělá.

Kdy se může spustit:

- zakázka se přepne do určitého stavu,
- zakázka je ve stavu déle, než zadáte (například 3 dny), i s opakováním,
- založí se nová zakázka nebo se zakázka vydá,
- zákazník na portálu schválí nebo zamítne nabídku, podepíše příjem nebo otevře odkaz na stav zakázky.

Co může udělat: poslat zákazníkovi SMS nebo e-mail, přepnout zakázku do jiného stavu, připsat poplatek (třeba skladné) nebo zapsat poznámku technikovi.

## Návod: zpráva „Připraveno k vyzvednutí“

- Otevřete **{{nastaveni:communication_automations}}** a klikněte na **Nové pravidlo**.
- Pojmenujte ho, třeba „Hotovo k vyzvednutí“.
- Jako spouštěč vyberte **Zakázka se přepne do stavu** a stav **Připraveno** (nebo jak ho máte pojmenovaný).
- Jako akci vyberte **Poslat SMS zákazníkovi** nebo **Poslat e-mail zákazníkovi**.
- Napište text. Do zprávy vložíte proměnné, které jobi doplní za každou zakázku, například číslo zakázky, zařízení, celkovou cenu, odkaz na stav zakázky, název, telefon a adresu servisu. U zakázky z pobočky se použije telefon a adresa pobočky, pokud je má vyplněné.
- Uložte a zkontrolujte, že je pravidlo **Zapnuto**.

Příklad textu: „Dobrý den, vaše zařízení je opravené a připravené k vyzvednutí. Stav a cenu vidíte tady: (odkaz na stav zakázky). (název servisu), (telefon servisu)“.

Od teď stačí zakázku přepnout do stavu Připraveno a zpráva odejde sama. Co automatizace poslala nebo proč něco přeskočila, vidíte v přehledu spuštění pod pravidly.

Pravidla, která běží podle času (třeba **Připomínka vyzvednutí**), posílají SMS a e-maily jen mezi 9. a 19. hodinou. Co vyjde na noc, odejde ráno. Zpráva po ručním přepnutí stavu odchází hned.

### Zakázky poslané poštou nebo kurýrem

Zákazník, kterému zařízení pošlete poštou, si ho nepřijde vyzvednout, a SMS „Připraveno k vyzvednutí“ ho jen zmate. V pravidle se SMS nebo e-mailem zaškrtněte v části Podmínky **Jen podle způsobu předání** a nechte zaškrtnuté jen **Osobně**. U každé možnosti (Osobně, Poštou / zásilkou, Kurýrem) jobi ukáže, které z vašich způsobů předání pod ni patří.

Rozhoduje pole **Způsob předání**, tedy jak se zařízení vrací zákazníkovi. Kdo ho přinesl osobně a chce ho poslat, zprávu k vyzvednutí nedostane. Když pole není vyplněné, a u pravidel při založení zakázky, rozhoduje **Způsob převzetí**.

Jobi pozná způsob předání podle textu na zakázce: „Poštou“, „Pomocí poštovní zásilky“ nebo „Poštou – DPD – svoz kurýrem“ z webové objednávky patří pod poštu, ostatní text se slovem „kurýr“ (třeba „Prostřednictvím kurýra po Praze“) pod kurýra. Zakázka bez vyplněného způsobu předání, nebo s vlastním textem, který jobi nepozná, se bere jako osobní, aby se na žádného zákazníka nezapomnělo. Přeskočené zakázky najdete v přehledu spuštění i s důvodem, třeba „Způsob předání „Poštou“ (poštou / zásilkou) – pravidlo platí jen pro: osobně“.

## Hotová pravidla na jedno kliknutí

- **Připomínka vyzvednutí** – když zakázka leží ve stavu k vyzvednutí 3 dny, pošle SMS a každé 3 dny ji zopakuje.
- **Nabídka bez odpovědi** – když zákazník 2 dny neschválí cenovou nabídku, pošle mu odkaz znovu. Kdo už v portálu rozhodl, zprávu nedostane. Stejnou podmínku (**Jen dokud zákazník nerozhodl o odeslané cenové nabídce**) můžete zapnout u kteréhokoli pravidla; u dřív uloženého pravidla ji zaškrtněte ručně.

Obě po přidání upravíte jako jakékoli jiné pravidlo. Žádost o recenzi po vydání zakázky má vlastní kartu se zpožděním, denním oknem a limitem, aby stálý zákazník nedostával žádost ke každé opravě. Volba **Každému zákazníkovi jen jednou** pošle žádost stejnému zákazníkovi (podle karty, telefonu i e-mailu) jen jednou za celou dobu. Volba **Jen u osobních zakázek** vynechá zakázky převedené z webové objednávky – hodnocení jim jobi nepošle vůbec (ani SMS, ani e-mailem), hodí se, když ho u objednávek z webu posílá váš web.

## Rychlé odpovědi v SMS chatu

Rychlé odpovědi jsou hotové texty, které v SMS chatu vložíte jedním klikem. Na rozdíl od pravidel se **nikdy nepošlou samy**: jen předvyplní pole zprávy a odešlete je až vy.

- V **{{nastaveni:communication_automations}}** najdete kartu **Rychlé odpovědi v SMS chatu**. Klikněte na **Nová rychlá odpověď**, nebo začněte jednou z hotových šablon (Hotovo k vyzvednutí, Cena opravy, Kde nás najdete).
- Napište název, pod kterým ji uvidíte v nabídce, a text. Proměnné jsou stejné jako u automatických SMS: číslo zakázky, zařízení, cena, stav, název, telefon a adresa servisu a další.
- Zaškrtnutím **V nabídce** odpověď v chatu zobrazíte nebo skryjete, šipkami změníte pořadí.

V chatu klikněte na tlačítko s bleskem vedle pole zprávy a vyberte odpověď. Jobi doplní údaje zakázky, ke které je konverzace navázaná, a text vloží na místo kurzoru. Nabídka ukazuje i texty vašich automatických SMS a žádosti o recenzi, takže je můžete poslat i ručně. Když nějaký údaj doplnit nejde (chat bez zakázky, zakázka bez ceny), objeví se v textu v hranatých závorkách, třeba „[Celková cena]“, a pod polem upozornění. Před odesláním ho přepište. Rychlé odpovědi spravuje admin. V chatu je může použít každý, kdo smí psát SMS.

## Na co myslet

- SMS automatizace posílá jen zákazníkům, kteří k SMS dali souhlas. Posíláte-li z vlastního čísla přes Jobi SMS, můžete u servisní zprávy (třeba „Hotovo“) zaškrtnout podmínku **Poslat i bez zapsaného souhlasu**. Kdo SMS odvolal nebo poslal STOP, zprávu nedostane ani tak. Podrobnosti v návodu [SMS zákazníkům](/napoveda/sms).
- Bez telefonu nejde poslat SMS a bez e-mailu e-mail. Proto doporučujeme nechat povinný alespoň telefon v **{{nastaveni:orders_required_fields}}**.
