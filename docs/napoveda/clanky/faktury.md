---
id: faktury
kategorie: faktury-a-pokladna
nazev: Faktury a účetnictví
shrnuti: Faktura vašim zákazníkům ze zakázky, DPH, QR platba, zálohy, dobropisy, denní uzávěrka a odeslání do iDokladu či Fakturoidu.
obrazovky: [invoices, settings:service_billing, customers]
pruvodci: [faktury, faktury-souhrnna]
klicova_slova: [faktura, automatická faktura, souhrnná faktura za měsíc, více firem, víc IČO, přiřazení firmy, b2b, číselná řada, číslo faktury, splatnost, ares, vrátit úhradu, export pro účetní, csv, po splatnosti, datum úhrady, odeslat e-mailem, poslat fakturu v sms, odkaz na fakturu, vyúčtování, dph, neplátce, záloha, dobropis, variabilní symbol, idoklad, fakturoid, uzávěrka]
overeno: 2027-01-02
---

## Faktura ze zakázky

Fakturu vystavíte přímo ze zakázky, položky se převezmou z provedených oprav.

**Odběratel** se vyplní ze zakázky a z karty zákazníka. Když má zákazník IČO, vystaví se faktura na název firmy, ne na kontaktní osobu, a doplní se i DIČ z karty. Všechno můžete před vystavením přepsat.

**Čísla faktur** přiděluje jobi samo, v řadě podle druhu a roku: FV2026-0001 pro fakturu, ZF pro zálohovou fakturu a DB pro dobropis. Nová řada začíná každý rok od 0001. Když máte víc firem (IČO), dostane každá vlastní řadu s kódem firmy, například FVB2026-0001 – kód nastavíte v **{{nastaveni:service_firmy}}**. Ruční nastavení řady jobi nemá.

**Splatnost** je u nové faktury 14 dní; datum splatnosti změníte přímo ve faktuře. Plátcovství DPH a výchozí sazbu nastavíte v **{{nastaveni:service_billing}}**, číslo účtu pro QR platbu v **{{nastaveni:service_contact}}**.


Když nejste plátce DPH, mají položky sazbu 0 % a jinou zvolit nejde; do patičky faktury se doplní věta, že nejste plátce.


## Automatická faktura při vydání zakázky

jobi může fakturu vytvořit samo, když zakázka přejde do zvoleného stavu (typicky Vydáno). Zapnete to v **{{nastaveni:service_billing}}** v části **Automatická faktura** – měnit ji může jen majitel nebo správce servisu. Ve výchozím stavu je vypnutá.

- **Při změně stavu na** – stav, při kterém faktura vznikne.
- **Platí od** – den, od kterého se faktury vytvářejí. Zakázky vydané dřív fakturu nedostanou, ani zpětně. Prázdné pole znamená hned.
- **Připravit koncept** – připraví se koncept faktury. V detailu zakázky se pak ukáže **Zkontrolovat a vystavit fakturu** a na stránce Faktury lišta s koncepty, které čekají na kontrolu.
- **Rovnou vystavit** – faktura se vystaví s číslem z řady. Když chybí údaje firmy, připraví se jen koncept.
- **Po zaplacení fakturu vytisknout** – jen u volby Rovnou vystavit. Když zakázku zaplatíte v Pokladně nebo tlačítkem **Zaplatit** v zakázce, faktura se hned vytiskne s poznámkou „Uhrazeno“. Ve webové verzi se otevře tiskový dialog prohlížeče, v počítačové aplikaci jde tisk rovnou přes JobiDocs. Koncept se netiskne a po záloze faktura nevyjede.

**Variabilní symbol do platebního terminálu.** Když párujete platby kartou podle faktury, klikněte v zakázce na **Zaplatit** a vyberte **Kartou**. Je-li faktura už vystavená, okno rovnou ukáže variabilní symbol a číslo faktury, které opíšete do terminálu. Když ještě není, klikněte na **Vystavit fakturu a ukázat variabilní symbol**. Faktura se vystaví hned a stav zakázky se nezmění. Na Vydáno ho přepne až **Zaplaceno**, které fakturu označí jako zaplacenou a vytiskne ji. Samotnou volbou Kartou se nic nevystaví. Tlačítko je v okně jen se zapnutou automatickou fakturou a volbou **Rovnou vystavit**. Když se po vystavení změní cena, fakturu na stránce Faktury stornujte a v okně platby si nechte vystavit novou. Dostane nové číslo i variabilní symbol.

Když zákazník nakonec nezaplatí, faktura zůstane k úhradě a příště v okně najdete stejný symbol. Pokud se zakázka platit nebude, fakturu stornujte na stránce Faktury. Když zakázku po stornu přece jen zaplatíte, jobi při platbě vystaví novou fakturu samo, i u hotovosti. Bez platby ji vystavíte tlačítkem **Vystavit fakturu**. Změní-li se cena zakázky po vystavení, okno na to upozorní: zaplatit se má podle faktury, proto nejdřív opravte ji. **Jméno zákazníka není nutné:** zakázka uložená bez jména má na faktuře „Anonymní zákazník“. Do deseti tisíc korun včetně DPH to jako zjednodušený daňový doklad stačí. U vyšší částky, nebo když zákazník chce fakturu na firmu, údaje před vystavením doplňte.

Položky, ceny a sleva jsou stejné jako u tlačítka **Vystavit fakturu** v zakázce. Faktura jde na firmu (IČO) zakázky a do její číselné řady.

Druhou fakturu zakázka nikdy nedostane. Platí to i tehdy, když ji vrátíte do jiného stavu a znovu vydáte, když stav změní dva lidé naráz, nebo když už fakturu má z ruky, ze souhrnné faktury či přes API. Automatická faktura se nevytvoří ani u reklamace a záruční opravy, u stornované zakázky a u zakázky s nulovou cenou nebo bez cen.

Když zákazník zakázku zaplatil v **Pokladně**, faktura se rovnou označí jako zaplacená stejným způsobem (hotově, kartou, převodem) a platba se k ní připojí. Platí to i pro platbu zapsanou až po vzniku faktury. Zaplacená je faktura, až když ji platby pokryjí celou: po částečné platbě zůstane k úhradě a Pokladna příště nabídne jen doplatek. Stornovaná faktura, dobropis a faktura v cizí měně se v Pokladně neplatí. U konceptu se způsob platby předvyplní a faktura se označí zaplacená při vystavení. Evidence tržeb jde jen z platby v Pokladně, faktura sama nic neeviduje.

Co se stalo, uvidíte v historii zakázky („Automaticky vytvořena faktura FV…“, případně proč se nevytvořila). Když se fakturu vytvořit nepodařilo, detail zakázky ukáže chybu s tlačítkem **Zkusit znovu**. Na stránce Faktury je pak seznam takových zakázek.

### Souhrnná faktura za měsíc

U odběratelů, kteří chtějí jednu fakturu za měsíc, zapněte na kartě zákazníka v části Fakturace **Souhrnná faktura za měsíc**. Jejich zakázky pak automatickou fakturu jednotlivě nedostanou. Prvního dne v měsíci jobi každému takovému zákazníkovi připraví koncept souhrnné faktury za vydané zakázky z minulého měsíce, zvlášť pro každou firmu. Zakázky, které už fakturu mají, se do ní nezapočítají. Hned ho připravíte tlačítkem **Připravit za minulý měsíc** v části Automatická faktura. Koncept zkontrolujete a vystavíte na stránce Faktury.

Každý řádek souhrnné faktury nese číslo zakázky a **den plnění**, tedy den, kdy jste zakázku vydali (například „Zakázka SRV26000123 · plnění 3. 12. 2026 · iPhone 13 · Výměna displeje“). Text řádku jde v editoru upravit.


## Kdo smí fakturovat

Faktury smí zakládat, vystavovat a měnit každý člen týmu, dokud mu to majitel nebo správce nezakáže: v **Nastavení → Tým** u člena vypněte oprávnění **Fakturace**. Takový člen faktury dál vidí, vytiskne a vyveze, ale nezaloží novou, nevystaví koncept, neoznačí fakturu jako zaplacenou ani ji nestornuje. Platba přijatá v Pokladně fakturu označí jako zaplacenou i jemu.

## Splatnost

Nová faktura má splatnost 14 dní od vystavení. Jiný počet dní nastavíte v **Nastavení → Firma → Fakturace a DPH → Splatnost faktur**. Platí pro faktury z aplikace, automatické faktury i faktury z API, pokud program splatnost sám nepošle. U jednotlivé faktury jde datum splatnosti v editoru změnit; už založených faktur se změna nastavení netýká.

## Ceny s DPH a data na dokladu

Máte-li ceny oprav zadané **včetně DPH**, faktura ze zakázky zní přesně na částku ze zakázky: daň se u každého řádku počítá jako rozdíl ceny s daní a základu. Součet základu a daně tak vyjde na haléř stejně jako cena, kterou zákazník u zakázky vidí, a na faktuře nepřibývá řádek se zaokrouhlením haléřů. Když cenu nebo sazbu řádku v editoru přepíšete, počítá se řádek dál z ceny bez daně, kterou jste zadali. Dříve vystavených dokladů se změna netýká.

**Datum vystavení** konceptu je den, kdy koncept vznikl. Vystavíte-li ho až později, jobi datum vystavení posune na dnešek a splatnost o stejný počet dní; **datum zdanitelného plnění** nechá. Datum, které jste sami nastavili před vznik konceptu nebo do budoucna, zůstává. Automatická faktura má datum zdanitelného plnění v den vydání zakázky, souhrnná faktura poslední den fakturovaného období (nejpozději v den vystavení). Datum zdanitelného plnění jde v editoru vždy přepsat.

## Odběratel z ARES

Když v editoru faktury vypíšete odběrateli IČO, tlačítkem **Načíst z ARES** doplníte název firmy, DIČ a adresu z veřejného rejstříku. E-mail a telefon zůstanou, jak jste je napsali.


## Odeslání faktury e-mailem

Vystavenou fakturu pošlete zákazníkovi tlačítkem **Odeslat e-mailem** v detailu faktury. PDF se přiloží samo. Předmět a text e-mailu jsou jednotné (druh a číslo dokladu, pozdrav s názvem vaší firmy) a v okně vidíte jejich náhled.

E-mail se předvyplní adresou zákazníka z faktury. Když napíšete jinou adresu, třeba účetní zákazníka, jobi se zeptá, jestli ji opravdu chcete použít, a adresa se zapíše do historie faktury. Za den jde poslat omezený počet faktur e-mailem, ve zkušebním období menší. Při běžném provozu na limit nenarazíte. Když ano, jobi to napíše a další faktury půjdou odeslat druhý den. Před prvním odesláním musíte mít ověřený svůj e-mail.


## Poslat fakturu odkazem v SMS

Vystavenou nebo zaplacenou fakturu pošlete zákazníkovi i do telefonu: v detailu faktury klikněte na **Poslat odkaz v SMS**, v detailu zakázky na **Faktura v SMS** vedle tlačítka **Přejít na fakturu**. Jobi ukáže číslo a text zprávy a SMS odejde, až když ji potvrdíte. Sama se nikdy neposílá a tisk funguje dál jako dřív. Tlačítko uvidíte, když má servis zapnuté SMS.

Zákazník otevře odkaz bez přihlášení, uvidí částku a stav faktury a stáhne si PDF. U nezaplacené faktury najde i QR platbu. Zprávu posílá jobi na telefon ze zakázky, a když tam není, na telefon z faktury. Platí pro ni stejná pravidla jako pro ostatní SMS, takže zákazníkovi, který se odhlásil, neodejde.

Odkaz platí 90 dní. V detailu faktury vidíte, jestli ho zákazník otevřel, a tlačítkem **Zrušit odkaz** ho hned vypnete. Koncept poslat nejde. Když fakturu později stornujete, na stránce se ukáže jako stornovaná a PDF už nejde stáhnout.


## QR platba

Na faktuře může být **QR platba**, takže zákazník zaplatí telefonem a nemusíte hlídat variabilní symbol. Stačí vyplnit číslo účtu, IBAN si jobi odvodí. Překlep v čísle účtu jobi pozná podle kontrolního součtu a upozorní na něj hned u pole.


## Přehled a hledání faktur

Dlaždice nad seznamem ukazují, kolik je **k úhradě** (vystavené a odeslané faktury včetně těch po splatnosti), kolik z toho je **po splatnosti** a co bylo v tomto měsíci zaplaceno a vystaveno. Kliknutím na dlaždici se seznam vyfiltruje na stejné doklady. Částky v cizí měně se nesčítají s korunami, ukazují se zvlášť. Dobropisy se do částky k úhradě nepočítají a po splatnosti se neoznačují.

Seznam jde filtrovat podle stavu, období, druhu dokladu a u více IČO podle firmy. Hledat můžete podle čísla, odběratele, IČO, variabilního symbolu nebo částky. Kliknutím na název sloupce seznam seřadíte. V detailu faktury vidíte, jestli byla odeslána a kdy je splatná, a variabilní symbol zkopírujete jedním kliknutím.


V otevřeném dokladu jsou vpravo nahoře šipky na **předchozí** a **další doklad** a pořadí v seznamu. Listují podle toho, jak je přehled právě seřazený a vyfiltrovaný, takže nemusíte doklad zavírat a hledat další řádek.

## Zaplaceno a denní uzávěrka

Při označení faktury jako zaplacené se jobi zeptá, čím a kdy zákazník platil (hotově, kartou, převodem). Datum úhrady je předvyplněné na dnešek. Zaplacená faktura se pak tiskne s poznámkou „Uhrazeno“, dnem a způsobem úhrady a bez QR platby, aby ji zákazník nezaplatil podruhé. Když zapisujete platbu z výpisu zpětně, vyberte den, kdy peníze přišly. Tlačítko **Uzávěrka** nad seznamem faktur pak ukáže **denní uzávěrku**: zaplacené doklady daného dne rozdělené podle způsobu platby, s tiskem pro předání pokladny. Šipkami přejdete na předchozí nebo další den. Uzávěrka počítá jen doklady vybrané pobočky.

Když přišlo **víc úhrad najednou**, třeba z výpisu, klepněte nad seznamem na **Označit víc zaplacených**. Zaškrtněte faktury (nebo je vyberte všechny podle nastaveného filtru), zvolte **Označit zaplacené** a jednou vyberte den a způsob platby. Platí pro všechny vybrané, takže faktury placené jinak nebo v jiný den označte zvlášť.

Když jste úhradu zaznamenali omylem, v detailu faktury zvolte v nabídce **⋯** možnost **Vrátit úhradu**. Faktura se vrátí do stavu před úhradou (u faktury po splatnosti rovnou mezi faktury po splatnosti) a v historii dokladu zůstane, kdo a kdy úhradu vrátil. Úhradu zapsanou v Pokladně takhle vrátit nejde. Vraťte ji stornem pohybu v Pokladně, aby seděla hotovost, a faktura se vrátí sama.


## Export pro účetní

Tlačítko **Export pro účetní** stáhne doklady podle nastaveného filtru jako soubor CSV, který otevřete v Excelu nebo nahrajete do účetního programu. Obsahuje číslo, druh a stav dokladu, odběratele s IČO a DIČ, data vystavení, zdanitelného plnění, splatnosti a úhrady, způsob úhrady, základ, DPH a celkovou částku. Koncepty se nevyvážejí. Třeba za minulý měsíc: v seznamu zvolte období **Minulý měsíc** a klikněte na Export pro účetní.

Tlačítko **⋯** vedle něj nabízí další soubory ze stejného výběru:

- **CSV s položkami** – jeden řádek na položku dokladu: množství, cena za jednotku bez DPH, sazba, základ, daň a součet.
- **CSV s rozpisem DPH** – jeden řádek na doklad se základem a daní v každé sazbě a s částkami dokladu pro kontrolu.
- **Pohoda XML** – vydané faktury, zálohové faktury a dobropisy k importu do účetního programu Pohoda (Soubor → Datová komunikace → XML import). Dávka je vždy pro jednu firmu; máte-li v servisu víc firem, nejdřív jednu vyfiltrujte. Dobropis plátce DPH jde jako opravný daňový doklad. **Stornované doklady** se nevyvážejí – Pohoda je při importu jako stornované převzít neumí, storno v ní udělá účetní ručně (Záznam → Storno) a jobi vám po exportu řekne, kolika dokladů se to týká. **Doklady v cizí měně** se vyvážejí s částkami v té měně; kurz jobi neeviduje, doplní ho Pohoda ze svého kurzového lístku, a v Pohodě musí být cizí měny zapnuté a měna označená jako používaná. První import si s účetní zkontrolujte na několika dokladech.


## Zálohová faktura a dobropis

Kromě běžné faktury vystavíte **zálohovou fakturu** (třeba na drahý díl) a po zaplacení ji jedním kliknutím vyúčtujete – záloha se odečte. K vystavené faktuře jde vystavit **dobropis**: převezme položky faktury se zápornou cenou, takže stačí smazat nebo upravit, co se nevrací. Dobropisy dohromady nesmí přesáhnout částku faktury a fakturu, která dobropis má, nejde stornovat. Každý druh má vlastní číselnou řadu (FV, ZF, DB) a doklady na sebe odkazují.


## Číslo faktury

Koncept číslo nemá – v seznamu je vidět jako **Koncept**. Číslo z řady dostane doklad až ve chvíli, kdy ho **vystavíte**. Čísla tak jdou po sobě podle toho, jak doklady skutečně vystavujete, a smazaný koncept nenechá v řadě díru. Každý druh dokladu má vlastní řadu (faktury FV, zálohové faktury ZF, dobropisy DB) a každá firma servisu také. Rok v čísle je rok **data vystavení**, ne den, kdy na Vystavit kliknete: faktura s datem vystavení v prosinci, kterou vystavíte až v lednu, dostane další číslo loňské řady. Vystavit jde doklad s datem vystavení v loňském, letošním nebo příštím roce; jiný rok aplikace odmítne – upravte datum vystavení.

Vlastní číslo můžete napsat do pole **Číslo faktury** v části Údaje dokladu; takové číslo se při vystavení nemění. Variabilní symbol se doplní z čísla, pokud ho nevyplníte sami.

Faktury, kterým uběhla splatnost, se označí **Po splatnosti** samy – není potřeba stránku Faktury otevírat.

## Vystavený doklad se nemění

Upravit a smazat jde jen **koncept**. Jakmile doklad vystavíte, jeho číslo, data, odběratel, položky ani částky už změnit nejdou – hlídá to přímo databáze, ne jen tlačítka v aplikaci. Chybu opravíte **dobropisem** a novou fakturou. Vystavený doklad nejde ani smazat: buď ho stornujete (zůstane v přehledu přeškrtnutý), nebo k němu vystavíte dobropis. Stornovaný doklad už zpět nevrátíte a zaplacenou fakturu stornovat nejde – nejdřív vraťte úhradu.

Dál jde měnit stav dokladu (odesláno, zaplaceno), způsob a datum úhrady a interní poznámka.

## Storno, dobropis a vratka

**Stornovat** jde fakturu, která ještě neodešla zákazníkovi – typicky překlep, kterého si všimnete hned. Fakturu, kterou jste už **odeslali e-mailem**, stornovat nejde: opraví se **dobropisem** (v detailu faktury ⋯ → Vystavit dobropis). Zálohovou fakturu stornovat jde i po odeslání.

Když v **Pokladně** vrátíte zákazníkovi peníze za platbu, ke které patří vystavená faktura, jobi nabídne **Vytvořit dobropis**. Vznikne koncept dobropisu k té faktuře: při vrácení celé částky se všemi položkami, při částečné vratce s jedním řádkem na vrácenou částku (u plátce rozděleným podle sazeb DPH). Koncept zkontrolujte a vystavte.

## Uzamčení období

V **Nastavení → Firma → Fakturace a DPH** si můžete zvolit den, do kterého jsou doklady **uzamčené** – třeba konec měsíce, za který už má podklady účetní. Doklad s datem vystavení do toho dne včetně pak nejde vystavit ani stornovat; opravíte ho dobropisem s novějším datem. Zaznamenat úhradu jde dál. Uzamčení je volitelné a po instalaci vypnuté; vypnete ho smazáním data.

## Variabilní symbol

**Variabilní symbol** se odvodí z čísla dokladu a vpředu má číslici druhu: 1 pro fakturu, 2 pro zálohovou, 3 pro dobropis. Faktura FV2026-0001 tak má symbol 120260001. Bez toho by faktura a zálohová faktura se stejným pořadovým číslem měly symbol shodný a banka by platby nerozeznala. Symbol si můžete u konkrétního dokladu přepsat.


## iDoklad a Fakturoid

Fakturu jde odeslat do **iDokladu** nebo **Fakturoidu**, každou zvlášť; zálohové faktury a dobropisy se neodesílají. {{dostupnost:ucetni}} Napojení je ve stejné sekci; potřebujete z účetní aplikace API klíč. Propojení je jedno na servis a patří hlavní firmě: fakturu vystavenou na další firmu (víc IČO) jobi do iDokladu ani Fakturoidu nepošle, protože by vznikla v účetnictví hlavní firmy. Takové faktury předejte účetní přes **Export pro účetní** s filtrem na firmu. Kde ho najdete a ve kterém jejich tarifu je dostupný, popisuje nápověda iDokladu a Fakturoidu.

## Víc firem v jednom servisu

Když servis fakturuje pod víc IČO, přidáte další firmy v **{{nastaveni:service_firmy}}**. Hlavní firma jsou dál údaje firmy z nastavení, kde má vlastní pole **Zápis v rejstříku**. U každé další firmy vyplníte i **Zápis v rejstříku** (u s.r.o. je na faktuře povinný, třeba „zapsaná v obchodním rejstříku vedeném Krajským soudem v …, oddíl C, vložka …“) a zaškrtnete, jestli je **Plátce DPH**. Doklady firmy, která plátcem není, vyjdou bez DIČ a bez rekapitulace DPH, s textem „Nejsme plátci DPH“, a položky mají sazbu 0 %. Firma zakázky se tiskne na zakázkový list, předávací protokol i fakturu a zákazník ji vidí v portálu u podpisu zakázky. V detailu zakázky ji můžete změnit ručně.

Každá firma může mít i vlastní pokladnu. V **{{nastaveni:service_pokladna}}** ji přiřadíte v poli **Firma pokladny** a platby zakázek a faktur té firmy se do ní zapisují samy. Podrobnosti najdete v článku [Reklamace, pokladna, zásilky a týmový chat](/napoveda/dalsi-moduly).

### Automatické přiřazení firmy

Aby nikdo nemusel u každé zakázky přemýšlet, pod koho patří, nastavte v **{{nastaveni:service_firmy}}** pravidla. Klikněte na **Nastavit pravidla**, zapněte **Přiřazovat automaticky** a zvolte datum **Platí od** – starší zakázky zůstanou, jak jsou. Každé pravidlo má podmínky a firmu:

- **Pobočka** – jen zakázky vybraných poboček.
- **Zákazník** – konkrétní zákazníci, nebo **Jen B2B zákazník**. Za B2B se bere zákazník se zapnutým přepínačem B2B na kartě zákazníka, nebo s „B2B“ ve jménu.
- **Zařízení** – Apple (iPhone, iPad, Mac…) nebo Dyson rozdělený na zařízení do zásuvky (fén, Airwrap, žehlička, čistička) a bezdrátové vysavače. Jobi pozná zařízení podle značky, modelu i názvu zakázky.
- **Předání** – osobně, poštou / zásilkou, nebo kurýrem.

Cílem pravidla může být i hlavní firma.

Podmínky jednoho pravidla musí platit všechny zároveň. Pravidla se procházejí shora dolů a platí **první, které sedí** – pořadí změníte šipkami. Když nesedí žádné, dostane zakázka firmu z řádku **Když žádné pravidlo nesedí**. Tlačítko **Odhad za 12 měsíců** ukáže, kolik zakázek a tržeb by na každé pravidlo připadlo. U řádku výchozí firmy jobi ukáže, kolik zakázek do ní od začátku platnosti pravidel skončilo a kolik z nich mělo zařízení zadané jen jako „Ostatní“ nebo „Jiné“ – u takových zakázek stojí za to zařízení doplnit.

Firma se určí při založení zakázky – ručně, z webové objednávky, z rezervace i z importu – a přepočítá se, když změníte zařízení, zákazníka, pobočku nebo způsob předání. Jakmile zakázkový list nebo jiný doklad zakázky vytisknete či uložíte do PDF, zákazník ho podepíše nebo odsouhlasí, nebo je k zakázce faktura, firma se už sama nemění – v detailu zakázky to ukazuje štítek **Firma zamčená dokladem**. Ručně firmu změnit můžete dál; když už má zákazník doklad na původní firmu, jobi upozorní **Vytiskněte nový zakázkový list** a upozornění zmizí po novém tisku. U objednávky z webu rozhoduje o firmě den, kdy zákazník zakázkový list na webu odsouhlasil – i když objednávku převedete na zakázku později. Firmu vybranou ručně v detailu zakázky pravidla nepřepíšou; volbou **Podle pravidel** ji vrátíte pravidlům. Když při příjmu napíšete jen „Ostatní“ nebo „Jiné“ bez značky a modelu, jobi upozorní **Firma podle výchozího pravidla – doplňte zařízení**. Ve formuláři objednávky na vašem webu zákazník vidí ještě před souhlasem, která firma zakázku přijme.

Firma bez IČO (třeba nově zakládaná) jde do pravidel dát, ale jobi ji v nastavení i u zakázky výrazně označí – doklady s ní by neměly odejít, dokud IČO nedoplníte.

## Faktury vašim zákazníkům a faktury za jobi

Tento návod je o fakturách, které **vy vystavujete svým zákazníkům** (stránka Faktury v levém menu). Faktury, které jobi vystavuje vám za předplatné, jsou jinde – v **{{nastaveni:service_subscription}}**, viz [Předplatné, tarify a doplňky](/napoveda/predplatne).
