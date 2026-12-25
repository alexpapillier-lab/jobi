---
id: tym-a-pobocky
kategorie: tym
nazev: Tým, oprávnění a pobočky
shrnuti: Pozvání kolegů, role a práva, přístup k pobočkám, odměny za opravy a tarify podle počtu uživatelů.
obrazovky: [settings:service_team, settings:service_branches, settings:service_odmeny, odmeny]
pruvodci: [nastaveni-tym, nastaveni-pobocky, nastaveni-odmeny, odmeny]
klicova_slova: [kolega, zaměstnanec, technik, role, oprávnění, pozvánka, pobočka, odměny, prémie, provize, nabídnuto navíc, žebříček]
overeno: 2026-12-25
---

Technikovi, který má pracovat jen s některými pobočkami, vyberete v **{{nastaveni:service_team}}** pobočky, ke kterým má přístup: zakázky, reklamace a faktury ostatních poboček neuvidí. Správce a majitel vidí vždy všechno. Hlídá to databáze, ne jen aplikace.


Kolegy pozvete v **{{nastaveni:service_team}}** tlačítkem **Pozvat člena**: zadáte e-mail a roli. Kolegovi přijde e-mail s tlačítkem **Přijmout pozvánku**. Kdo účet v jobi nemá, založí si ho s vyplněným e-mailem a po registraci je rovnou v servisu; kdo účet má, jen se přihlásí. V aplikaci pro počítač jde místo odkazu zadat kód z e-mailu v **{{nastaveni:profile_me}}**.

Pozvánka platí 14 dní a jen pro adresu, na kterou šla – kdo se přihlásí jiným e-mailem, pozvánku nepřijme. Dokud čeká, zabírá místo v tarifu. V seznamu **Čekající pozvánky** uvidíte, jestli e-mail odešel a kdy pozvánka vyprší. **Poslat znovu** pošle e-mail ještě jednou a prodlouží platnost o 14 dní (odkaz zůstává stejný, propadlé pozvánce se vytvoří nový). **Kopírovat odkaz** se hodí, když e-mail nedorazil – odkaz pošlete třeba zprávou. **Zrušit** odkaz zneplatní a uvolní místo. Když kolega pozvánku přijme, přijde vám e-mail. Automaticky jobi nic nepřipomíná.


Na stránce **{{nastaveni:service_team}}** nahoře vidíte přehled týmu: kolik je členů, kdo je právě online, kolik zakázek tým za zvolené období přijal a dokončil a kolik pozvánek čeká. U každého člena je za posledních 7 dní, 30 dní nebo tento měsíc vidět, kolik zakázek přijal (založil), kolik dokončil (naposledy přepnul do hotového stavu, storno se nepočítá), kolik hodin si naměřil stopkami a kdy naposledy něco v zakázkách změnil. Jsou to stejná čísla jako ve Statistikách na záložce Členové (tam navíc tržba, zisk, doba opravy a reklamace) a vidí je jen vlastník a administrátoři. Tlačítko **Oprávnění** ukazuje, kolik práv má člen zapnutých; změnu role a odebrání z týmu najdete v nabídce **⋯** u člena.


Role jsou tři. **Vlastník** (owner) může všechno včetně smazání servisu. **Administrátor** spravuje tým, nastavení a ceník oprav. **Člen** dělá zakázky; co přesně smí, se zapíná po jednotlivých právech: úpravy zakázek, změna stavu, mazání a archiv zakázek, úpravy zákazníků, stavy zakázek v nastavení, dokumenty a šablony, tisk a export, stránka Zařízení, úpravy skladu a množství na skladu, nastavení servisu, statistiky a pokladna.


{{dostupnost:uzivatele}} Přístup můžete dát i brigádníkovi jen na příjem zakázek.


**Pobočky:** {{dostupnost:pobocky}} Zakázky, sklad a faktury se dají vést odděleně po pobočkách, každá může mít vlastní IČO, bankovní účet a hlavičku dokumentů. Pobočka s vlastním IČO je na dokladech jiný subjekt, proto se u ní netiskne zápis v rejstříku hlavní firmy; subjekt s vlastním zápisem v rejstříku a nastavením DPH přidejte jako firmu v **{{nastaveni:service_firmy}}**. Člověk má domovskou pobočku, ale může se přepnout na kteroukoli, ke které má přístup. Zakládání poboček a zásilky zakázek mezi nimi popisuje článek [Pobočky a zásilky mezi nimi](/napoveda/pobocky-a-zasilky).

## Odměny za opravy

Odměny jsou prémie pro tým za opravy, které zákazníkovi **nabídne navíc** – třeba pevnou částku za každé prodané servisní čištění. Když zákazník s opravou přišel sám, odměna není. Pravidla nastavuje majitel nebo správce v **{{nastaveni:service_odmeny}}**:

- **Pravidla** – text, který je v názvu opravy (třeba „servisní čištění“), odměna v Kč nebo procentech z ceny a komu se připíše: kdo opravu na zakázku přidal, nebo přidělený technik. Když sedí víc pravidel, platí první v pořadí. Do pole pod tabulkou napíšete název opravy a hned uvidíte, které pravidlo by platilo.
- **Kdy se odměna připočítá** – po vydání zakázky (doporučeno, za storno a nevyzvednutou zakázku nic), hned po přidání opravy, nebo až zakázka poprvé dosáhne vybraného stavu. Podle toho se odměna počítá do měsíce.
- **Kdo co vidí** – stránku Odměny v menu pro celý tým a jestli kolegové vidí celý žebříček, nebo jen své odměny.
- **Ruční odměny bez schvalování** – zaměstnanec si může na stránce Odměny přidat odměnu ručně; započítá se, až ji schválíte. Komu tu zaškrtnete, tomu se schválí rovnou.

U opravy, na kterou sedí pravidlo, se v detailu zakázky ukáže přepínač **Nabídnuto navíc?** – kdo opravu zákazníkovi prodal, ho zapne. Starší zakázky bez tohoto příznaku se nepočítají. Přehled za měsíc, vyplácení a zaměstnance měsíce najdete na stránce Odměny.

**Vyplacený měsíc je uzavřený.** Jakmile u člověka zvolíte **Označit vyplaceno**, jeho odměny za ten měsíc zůstanou, jak byly: změna pravidla, ceny opravy ani storno zakázky je už nepřepočítá. Nevyplacené měsíce se dál počítají podle platných pravidel. Co do vyplaceného měsíce přibude až potom, třeba zakázka vydaná poslední den, se přičte k další výplatě. Když potřebujete vyplacené odměny opravit, zrušte vyplacení tlačítkem **Zpět**: měsíc se odemkne a spočítá znovu podle dnešních pravidel.
