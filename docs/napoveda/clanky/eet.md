---
id: eet
kategorie: faktury-a-pokladna
nazev: EET 2.0 v Jobi – co nastavit před spuštěním
shrnuti: Evidence tržeb od roku 2027: co eviduje Jobi samo z Pokladny, co musí servis zařídit v DIS+ a jak poznat tržbu, která vyžaduje řešení.
obrazovky: [pokladna, settings:service_eet]
pruvodci: []
klicova_slova: [eet, eet 2.0, evidence tržeb, tržba, pok, certifikát, eič, dič, evidenční jednotka, provozovna, dis+, finanční správa, playground, storno, vratka, dobírka, qr platba, výpadek internetu, čas platby, dvě zařízení]
overeno: 2027-01-02
---

Od 1. 1. 2027 platí nová evidence tržeb (EET 2.0). Jobi umí tržby evidovat samo: když v **Pokladně** nebo tlačítkem **Zaplatit** u zakázky zapíšete platbu, tržba se hned odešle finanční správě. Obsluha nemusí nic dalšího dělat. Když spojení nevyjde, Jobi tržbu posílá znovu, dokud ji finanční správa nepřijme.

## Co se eviduje

- **Hotovost** vždy.
- **Platba kartou** na terminálu v provozovně.
- **Převod nebo QR kód**, jen když ho zákazník zadal přímo u vás na provozovně. V okně platby zaškrtněte **Zaplaceno tady na provozovně**.
- **Záloha i doplatek** se evidují každý zvlášť, ve chvíli, kdy je zákazník zaplatí.
- **Storno** a **vrácení části platby** (v detailu platby v Historii) se evidují jako záporná tržba.

**Neevidují se** převody předem nebo na fakturu, platby přes platební bránu nebo QR kód na webu a dobírky, které dopravce vybere a pošle na účet. Neevidují se ani vklady, výběry a převody mezi pokladnami.

**Dýško** zapsané v okně platby se eviduje, když patří firmě. Když se rozděluje zaměstnancům, nastavte u firmy **Dýško patří: Zaměstnancům** a evidovat se nebude.

**Za koho se tržba eviduje:** za firmu zakázky nebo faktury. U ručního příjmu můžete firmu vybrat v okně příjmu. Když pokladna patří jedné firmě, jde příjem vždy za ni. Pobočka s vlastním IČO (zadaným v nastavení pobočky) eviduje sama za sebe, takže platby z její pokladny nejdou pod hlavní firmu.

**Víc firem (IČO) v jednom servisu:** okno platby ukáže firmu, pod kterou platba půjde. U karty použijte terminál této firmy. Když firma nemá nastavenou EET, okno na to upozorní.

## Co musí servis zařídit před spuštěním

### 1. Registrace v DIS+

V daňové informační schránce finanční správy (DIS+) požádejte o přístup k EET, a to za každou firmu (IČO), která v servisu přijímá platby.

### 2. Evidenční jednotky

V DIS+ zaregistrujte každou provozovnu, kde přijímáte platby. Finanční správa jí přidělí číslo, například 11.

### 3. Pokladní certifikát

V DIS+ si pro každou firmu vygenerujte certifikát (soubor .p12) a zapamatujte si jeho heslo. Certifikát platí rok, pak je potřeba nový.

### 4. Nastavení v Jobi

V {{nastaveni:service_eet}} má každá firma (IČO) jednu kartu. Nahoře je přehled všech firem: u těch, které evidují v Jobi, ukazuje certifikát a jeho platnost, číslo provozovny, zkušební platbu a ostrý provoz – co je hotové, je zelené, co chybí, červené. Firmy, které neevidují, jsou dole v jednom řádku s tlačítkem **Nastavit**.

V kartě firmy vyberte, kdo tržby eviduje:

- **Eviduje Jobi**: postupujte shora dolů.
  1. **Pokladní certifikát**: vyberte soubor .p12 z DIS+, zadejte jeho heslo a klikněte na **Nahrát**.
  2. **EIČ**: nemusíte ho opisovat, Jobi si ho přečte z certifikátu. Když certifikát neodpovídá IČO firmy (u fyzické osoby vždy, její EIČ není IČO), Jobi se nejdřív zeptá, jestli certifikát opravdu patří této firmě. Když už je vyplněné a certifikát je vydaný pro jiné, Jobi certifikát neuloží a nabídne **Použít EIČ z certifikátu**. Použijte ho jen tehdy, když je správně certifikát; jinak nahrajte certifikát té firmy.
  3. **Čísla provozoven**: vyplňte číslo evidenční jednotky u každé pobočky, kde firma přijímá platby. Ostatní pobočky nechte prázdné.
  4. Klikněte na **Zapnout EET**.

  Nastavit to může majitel nebo správce servisu.
- **Jiný systém**: tržby evidujete jinou pokladnou nebo terminálem. Jobi je pak neposílá, aby nebyly v evidenci dvakrát.
- **Neeviduje**: výchozí stav. Hodí se pro firmy, kterých se EET netýká (například poplatník v paušálním režimu, který si zvolil EET OFF).

### 5. Zkouška

Nově zapnutá evidence běží na zkušebním prostředí finanční správy (Playground). Na zkoušku stačí veřejný testovací certifikát finanční správy z eet.gov.cz (vlastní certifikát z DIS+ zkušební prostředí nepřijímá). Zkušební tržby pak jdou pod testovacím EIČ, ne pod EIČ firmy. Zaplaťte zkušební platbu a v Historii Pokladny zkontrolujte, že má zelenou značku ✓ a v detailu platby stav „evidováno · Playground (zkušební)“. Zkouška není povinná.

Jakmile nahrajete certifikát firmy z DIS+, zkušební provoz pro tu firmu končí: v {{nastaveni:service_eet}} i v Pokladně uvidíte „Připraveno na ostrý provoz, do zapnutí se nic neposílá“ a krok „Zkušební platba“ je označený jako nepotřebný. Platby zapisujte jako obvykle – do pokladny se zapíšou, finanční správě se zatím neposílají a v Pokladně kvůli nim nic nesvítí.

### 6. Zapnutí ostré evidence

Ostrou evidenci zapíná majitel nebo správce servisu v {{nastaveni:service_eet}}. Jakmile má firma platný certifikát z DIS+, EIČ a číslo provozovny, objeví se na její kartě tlačítko „Zapnout ostrou evidenci“. Když je připravených firem víc, jde je zapnout najednou tlačítkem pod přehledem. Co případně chybí, karta napíše.

Před zapnutím se Jobi zeptá, od kdy:

- **Od půlnoci zvoleného dne** – výchozí je 1. 1. 2027. Evidence se zapne sama o půlnoci, nikdo nemusí nic mačkat. Platby před půlnocí se neevidují, platby po ní ano. Do té doby karta i Pokladna ukazují, kdy se evidence zapne, a naplánované zapnutí jde tlačítkem „Zrušit plán“ zrušit.
- **Hned** – finanční správě jde už další platba.

Od zapnutí se tržby posílají finanční správě pod EIČ firmy. Zpět do zkušebního režimu se firma v aplikaci vrátit nedá. Platby zapsané před zapnutím se do ostré evidence neposílají – ani ty, které zapíšete dodatečně s dřívějším časem platby.

Když Nastavení nebo Pokladna píše, že odesílání finanční správě zatím není v Jobi povolené, nic se neděje: ostré tržby čekají ve frontě a odešlou se samy, jakmile odesílání povolíme.

Platby, které jste zapsali dřív, než jste EET zapnuli, se dodatečně neevidují.

## Kde vidím, že je všechno v pořádku

V **Historii** Pokladny má každá evidovaná platba před částkou značku EET:

- **✓** (zelená): finanční správa tržbu přijala.
- **…** (oranžová): tržba čeká na odeslání nebo se právě posílá. Odejde sama.
- **!** (červená): tržba vyžaduje řešení. Například chybí certifikát nebo číslo provozovny, nebo certifikát vypršel.

Klepnutím na platbu otevřete její detail. V části **EET** uvidíte stav, kód POK, pořadové číslo, provozovnu a u chyby její důvod s tlačítkem **Odeslat do EET znovu**.

Když nějaká tržba vyžaduje řešení nebo čeká déle než hodinu, ukáže se nahoře v Pokladně červený pruh. Tržba musí odejít nejpozději do 48 hodin od zaplacení. Tlačítko **Zobrazit tržby** ukáže všechny takové tržby, i ze starších dnů a z jiných pokladen: kdy a za kolik byly, proč visí a tlačítko **Odeslat znovu**. Tlačítko **Odeslat čekající** pošle všechny čekající tržby hned.

**Opakované kliknutí nevadí.** Když platbu potvrdíte dvakrát nebo vypadne spojení, Jobi zapíše platbu i tržbu jen jednou.

**Dvě zařízení naráz.** Když zakázku mezitím zaplatil někdo jiný (třeba kolega na druhém počítači), Jobi vaši platbu nezapíše a ukáže, kolik už je zaplaceno. Okno se zavře. Zkontrolujte částku a případný doplatek zapište znovu.

**Víc firem v servisu:** každá firma má vlastní nastavení EET – jedno na IČO. Pobočka s vlastním IČO má vlastní kartu jen tehdy, když to IČO nemá hlavní firma ani žádná firma v {{nastaveni:service_firmy}}. Pobočka se stejným IČO, jako má některá firma, eviduje pod kartou té firmy (stejný certifikát i řada čísel tržeb) a v její kartě má jen vlastní číslo provozovny. Totéž se stane samo, když shoda vznikne později – třeba když pobočce nebo firmě změníte IČO: dosavadní nastavení pobočky i řada čísel tržeb přejdou pod firmu. Když jedna firma v jobi eviduje a druhá EET nastavenou nemá, platby té druhé se neevidují. Pokladna na to upozorní červeným pruhem **EET: některé platby se neevidují** s názvem firmy, počtem plateb a částkou. Správce servisu jí EET nastaví v {{nastaveni:service_eet}}; když firma eviduje v jiném systému, zvolí **Jiný systém** a upozornění zmizí. Platby zapsané před nastavením se dodatečně neodešlou.

## Výpadek internetu

Bez internetu Jobi platbu zapsat nemůže. Když vypadne:

- Platbu od zákazníka normálně přijměte.
- Na papír si zapište zakázku, částku, způsob platby (hotově, kartou) a **čas**, kdy zákazník platil.
- Až internet naskočí, zapište platbu v Pokladně nebo tlačítkem **Zaplatit** u zakázky. V okně platby klepněte na **Zákazník platil dřív? Zadat skutečný čas platby** a vyplňte čas z papíru.

Do EET pak půjde čas, kdy zákazník skutečně platil, ne čas zápisu. U platby zůstane uložené i to, kdo a kdy ji zapsal. Čas jde zadat nejvýš 48 hodin zpátky, protože do 48 hodin musí tržba odejít do EET. Platbu starší než 48 hodin Jobi nepřijme, proto ji řešte s účetní.

Tlačítko **Zadat skutečný čas platby** se v okně platby ukazuje, jen když eviduje Jobi.

## Faktury

Fakturu firmy, která eviduje v Jobi, zaplacenou hotově nebo kartou zapište v Pokladně. Faktura se pak označí jako zaplacená sama a tržba se zaeviduje. Ve Fakturách ji jako zaplacenou hotově nebo kartou označit nejde, protože by se tržba nezaevidovala. Převodem ji tam označit jde.

Když zákazník část faktury zaplatil v Pokladně (třeba zálohu), ve Fakturách ji jako zaplacenou hotově nebo kartou označit jde, až platby v Pokladně pokryjí celou částku faktury. Do té doby zapište zbytek v Pokladně, jinak by se zbytek tržby nezaevidoval. Jobi v hlášce ukáže, kolik je v Pokladně zaplaceno z celkové částky.

## Účtenka

Účtenka zákazníkovi už podle nových pravidel povinná není. Kód POK najdete u platby v Historii Pokladny.
