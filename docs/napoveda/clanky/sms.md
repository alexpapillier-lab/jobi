---
id: sms
kategorie: sms-a-emaily
nazev: SMS zákazníkům
shrnuti: Zapnutí SMS, balíček a limit, proč bez diakritiky a kde jsou odpovědi zákazníků.
obrazovky: [sms, settings:service_sms]
pruvodci: [sms]
klicova_slova: [esemeska, zpráva, diakritika, limit, balíček, odpověď, doručenka, doručeno, nedoručeno, rychlá odpověď, šablona, sms chaty, archiv, nepřečtené, hledání]
overeno: 2026-12-10
---

{{dostupnost:sms}} Zapínají se v **{{nastaveni:service_sms}}**.


Zprávy se posílají **bez diakritiky**. Důvod je cenový: zpráva s háčky se počítá po 70 znacích místo 160, takže by stála dvojnásobek. Text se převádí automaticky, psát můžete česky.


Balíček je **strop**. Když měsíční limit vyčerpáte, další zpráva se neodešle a jobi to oznámí. Nic se nedoúčtuje. Kolik zpráv zbývá, vidíte v **{{nastaveni:service_subscription}}**.

Kromě měsíčního balíčku hlídá jobi i denní limit a rychlost odesílání, aby nešlo SMS zneužít. Při běžném provozu na ně nenarazíte. Když se zpráva kvůli nim neodešle, jobi napíše proč (třeba „Odesíláte příliš mnoho SMS najednou“) a text zprávy vám v poli zůstane. Pošlete ji za chvíli znovu. Pokud vidíte hlášku, že je odesílání dočasně pozastavené, ozvěte se podpoře.

SMS jdou jen na česká (+420) a slovenská (+421) čísla. Na číslo z jiné země se zpráva neodešle a jobi napíše, které předvolby jsou povolené. Když potřebujete psát zákazníkům do další země, napište podpoře a odesílání tam zapneme.

**Souhlas zákazníka.** Každou SMS – servisní (stav opravy, vyzvednutí), žádost o hodnocení i obchodní sdělení – jobi pošle jen zákazníkovi, který ji má v evidenci povolenou: výslovným souhlasem, nebo u žádosti o hodnocení tím, že ji při příjmu neodmítl (viz níže). Souhlas zaškrtnete na jeho pokyn při příjmu (pod telefonem v nové zakázce), zákazník ho může dát sám při podpisu zakázkového listu v portálu nebo ve webové objednávce, případně ho zaznamenáte v kartě zákazníka i s dokladem. Políčka jsou nepovinná a ve výchozím stavu nic není předvyplněné. Když zákazník souhlasí se vším, stačí kliknout na **Zákazník souhlasí se vším** pod políčky – zaškrtne všechny souhlasy, které ještě nemá. Vlastník nebo správce si může v **{{nastaveni:orders_required_fields}}** zapnout **Při příjmu předem zaškrtnout souhlas se servisními SMS**. U nové zakázky pak bude po zadání telefonu zaškrtnutý souhlas se servisními SMS (stav opravy, vyzvednutí). Pokud ho zákazník nechce, odškrtněte ho – neuloží se. Stejně jde zapnout **Při příjmu předem zaškrtnout žádost o hodnocení**. Zákazníkovi při příjmu řekněte, že mu přijde jedna SMS se žádostí o hodnocení a že ji může odmítnout; když odmítne, políčko odškrtněte. Neodškrtnutá žádost se do evidence zapíše jako „zákazník neodmítl“, ne jako souhlas. K tomu doporučujeme v automatizaci Žádost o recenzi zapnout **Každému zákazníkovi jen jednou**. U zakázky převedené z webové objednávky se hodnocení nepředvyplňuje – zákazník u přepážky není a možnost odmítnout mu nikdo neřekl. Obchodní sdělení se předem nezaškrtávají nikdy, zákazník s nimi musí souhlasit výslovně. Dále jde zapnout **Předvyplnit dříve udělené souhlasy zákazníka**. U nové zakázky se pak podle telefonu zobrazí zaškrtnuté jen ty souhlasy, které zákazník vašemu servisu už dříve dal a neodvolal ani neodpověděl STOP. Znovu se nezapisují a odvolat je jde v kartě zákazníka. Tento přepínač žádný nový souhlas nevytvoří. Bez souhlasu můžete jen ručně odpovědět na zprávu, kterou zákazník sám poslal (do 24 hodin). Žádost o hodnocení bez souhlasu se přeskočí, e-mailem se automaticky nenahrazuje. První zpráva zákazníkovi končí větou „Pro odhlášení odpovězte STOP.“ (v SMS bez diakritiky). Odpověď **STOP** odhlásí všechny SMS, **START** obnoví jen servisní. Historii souhlasů vidíte v kartě zákazníka.

**Podpis servisu.** SMS chodí ze sdíleného čísla jobi, proto každá nese název servisu. Když ho text sám neuvádí, jobi ho doplní na konec zprávy na nový řádek, například „- Servis Novák“ (obchodní název z údajů firmy). Podpis se nepřidá, když zpráva názvem servisu začíná nebo jím končí, třeba „S pozdravem Servis Novák“, takže se nikdy nezdvojí. První SMS zákazníkovi má úplně na konci, až za podpisem, ještě pokyn k odhlášení. V chatu i v nastavení automatizací vidíte, jak zpráva přesně odejde, a skutečný počet SMS včetně tohoto doplnění. Příliš dlouhou zprávu jobi nezkrátí, ale upozorní vás a neodešle ji, dokud text neupravíte.

**Doručení zprávy.** Pod poslední odeslanou zprávou v chatu vidíte její stav: **Odesláno** (zpráva odešla a čeká se na potvrzení od operátora) a **✓ Doručeno**, jakmile operátor potvrdí doručení do telefonu zákazníka. Když se zprávu doručit nepodaří, zůstane u ní červeně **Nedoručeno** s důvodem, třeba vypnutý telefon nebo neexistující číslo. V takovém případě ověřte číslo zákazníka nebo ho kontaktujte jinak. Stav se v otevřeném chatu mění sám. Zprávy odeslané před zavedením doručenek ukazují jen Odesláno.

**Rychlé odpovědi.** Tlačítko s bleskem vedle pole zprávy (v SMS chatech i v detailu zakázky) nabídne hotové texty. Jobi do nich doplní číslo zakázky, zařízení, cenu, stav, název a adresu servisu a text jen vloží do pole – nic se neodešle samo. Texty připravíte v **{{nastaveni:communication_automations}}**, postup je v návodu [Stavy zakázek a automatizace](/napoveda/stavy-a-automatizace).

Odpovědi zákazníků chodí do **SMS chatů** v levém menu, takže konverzace zůstane u zakázky a ne v soukromém telefonu některého z techniků.

**SMS chaty.** V seznamu je u každé konverzace čas a začátek poslední zprávy (u vaší zprávy s „Vy:“), číslo zakázky a nahoře ty s nejnovější zprávou. Nepřečtené odpovědi jsou tučně s červeným počtem a najdete je i v záložce **Nepřečtené**. Když se poslední odeslaná zpráva nedoručila, svítí u konverzace **⚠ Nedoručeno**. Hledat můžete podle jména, telefonu (i bez předvolby), čísla zakázky, zařízení nebo textu poslední zprávy. V otevřeném chatu je nahoře karta zakázky se zařízením a stavem a tlačítko **Otevřít zakázku**, u zákazníka s kartou tlačítko **Karta zákazníka** a pod nimi souhlasy zákazníka se SMS. Zprávy jsou rozdělené po dnech a čára **Nové zprávy** ukáže, odkud jste ještě nečetli. Vyřízený chat schováte tlačítkem **Archivovat** v hlavičce chatu. Zprávy zůstanou u zakázky a v záložce **Archiv** chat najdete a tlačítkem **Vrátit z archivu** vrátíte.
