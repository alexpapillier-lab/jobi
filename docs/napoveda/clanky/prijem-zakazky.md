---
id: prijem-zakazky
kategorie: zakazky
nazev: Příjem a zpracování zakázky
shrnuti: Nová zakázka, hledání a filtry v seznamu zakázek, zařízení, řádek kroků, hodinová práce, kontrola po opravě, náhradní zařízení a povinná pole.
obrazovky: [orders, calendar, settings:orders_prace, settings:orders_kontrola, settings:orders_nahradni, settings:orders_required_fields, settings:orders_navrh_terminu, settings:orders_filters]
pruvodci: [nova-zakazka, detail-zakazky, kalendar, nastaveni-prace, nastaveni-kontrola, nastaveni-nahradni, nastaveni-povinna-pole]
klicova_slova: [nová zakázka, hledání, najít zakázku, vyhledat, bez háčků, příjem, zařízení, fotky, stopky, kauce, zápůjčka, checklist, termín dokončení, hotovo do, odhad termínu, kalendář, agenda, po termínu, změnit termín, vytížení, filtr zakázek, další filtry, převzetí, odevzdání, poštou, osobně, kurýrem, filtr podle technika, filtr podle firmy, b2b, stáří zakázky, čeká na díl, záruční oprava, pozáruční, bez faktury, vyfakturováno]
overeno: 2026-12-24
---

## Nová zakázka

Novou zakázku založíte tlačítkem **+ Nová zakázka** nad seznamem, nebo klávesou `n`.


Zákazníka stačí začít psát a jobi napoví z těch, které už máte. U firmy vyplníte název a IČO ručně; jobi u něj jen ohlídá, že má osm číslic. Zařízení vyberete z katalogu, nebo napíšete ručně; když je model v katalogu, nabídnou se k němu rovnou opravy i s cenami.


Nahoře ve formuláři jsou tři kroky – **Zákazník**, **Zařízení** a **Další údaje**. Kolečko u kroku ukazuje, jestli je vyplněný (fajfka), nebo v něm ještě chybí povinný údaj; kliknutím na krok na tu část formuláře sjedete a „Další údaje“ se přitom rozbalí. V novém vzhledu jsou kroky jako řádek pod hlavičkou, v původním jako malé odznaky vedle nadpisu (na telefonu v původním vzhledu nejsou).

Do jedné zakázky se vejde víc zařízení. U každého se zvlášť eviduje stav při převzetí, příslušenství a fotky.


## Hledání zakázky

Do pole nad seznamem napište číslo zakázky, jméno, telefon, zařízení, sériové číslo nebo IMEI. Nemusíte psát háčky ani mezery v telefonu: „dvorak“ najde Dvořáka a „777123“ najde +420 777 123 456. Víc slov může být v libovolném pořadí a každé se může týkat něčeho jiného – „novak iphone“ najde iPhone od pana Nováka.

Odkudkoli v aplikaci funguje **Hledat nebo skočit**: stiskněte **Ctrl+K** (na Macu **⌘K**) nebo klikněte na lupu v postranní liště. Napište název stránky („fak“ → Faktury), „nová zakázka“, nebo rovnou číslo, jméno či zařízení – volba **Hledat v zakázkách** otevře seznam s vyplněným hledáním. Od tří znaků okno nabídne i konkrétní zakázky, zákazníky a reklamace, a to i podle telefonu; výběrem se rovnou otevřou. Šipkami vyberete, Enter potvrdí, Esc okno zavře.

Ve webové verzi funguje i tlačítko **Zpět** prohlížeče (na telefonu přejetí prstem od kraje): zavře otevřené okno, zakázku nebo konverzaci, potom vrátí předchozí stránku jobi. Z aplikace odejde, až když už není kam se vracet. Neuložené změny ani neodeslaný komentář tím nezahodíte, jobi se zachová stejně jako při zavření křížkem.

## Filtry v seznamu zakázek

Nad seznamem zakázek vyberete skupinu (Aktivní, Vše, Dokončené…) a stav. Vedle filtru podle stavu jsou další filtry. Na začátku jsou zapnuté jen **Převzetí** a **Odevzdání**; které chcete mít, zaškrtnete v **{{nastaveni:orders_filters}}** v kartě **Další filtry zakázek**. Na telefonu je otevřete tlačítkem **Další filtry**. U každého filtru pak nad seznamem vyberete jednu hodnotu:

- **Převzetí** – jak zařízení přišlo do servisu: **Osobně**, **Poštou / zásilkou** nebo **Kurýrem**,
- **Odevzdání** – jak se zařízení vrací zákazníkovi (na zakázce Způsob předání), se stejnými možnostmi,
- **Stáří zakázky** – zakázky přijaté před 7, 14, 30 nebo 60 a více dny,
- **Čeká na díl** – zakázky ve stavu typu „Čeká na díl“ nebo s objednaným dílem, který ještě nepřišel (stejně jako na stránce Dnes), nebo naopak ty, které na díl nečekají,
- **Technik** – komu je zakázka přidělená, nebo **Nepřiděleno**; jen když servis přiděluje zakázky technikům,
- **Typ zařízení** – typ ze zakázky, nebo **Bez typu**; jen když máte typy zařízení,
- **Záruka** – **Záruční** (při příjmu zaškrtnutá záruka), nebo **Pozáruční**,
- **Faktura** – **Vyfakturováno** (i souhrnnou fakturou), nebo **Bez faktury**; zálohová faktura se nepočítá; jen když máte zapnuté Faktury,
- **Firma** – hlavní firma nebo další firma (IČO); jen když má servis další firmy,
- **B2B zákazník** – **Jen B2B** nebo **Bez B2B**.

Způsob převzetí a odevzdání si každý servis pojmenovává sám, proto jobi rozpozná druh podle textu stejně jako u automatického přiřazení firmy: „Poštou – DPD“, „Pomocí poštovní zásilky“ nebo „Zásilkovna“ je pošta, „Kurýrem“ je kurýr a nevyplněný nebo jiný text je osobně. Za B2B se bere zákazník s příznakem B2B na kartě nebo se slovem „B2B“ ve jméně či názvu firmy. Stáří se počítá po dnech: „Starší než 7 dní“ ukáže i zakázku přijatou přesně před týdnem.

Víc filtrů najednou musí platit všechny. Filtry platí uvnitř zvolené skupiny a stavu, počty u skupin nemění a reklamace se s nimi neukazují. Tlačítkem **Zrušit filtry** je zrušíte všechny. Které filtry máte zapnuté, je vaše osobní volba, ostatním v servisu se nic nemění.

## Návrh termínu dokončení

Pod polem **Předpokládaný termín dokončení** vám jobi nabídne termín podle toho, jak dlouho vám podobné opravy trvaly, třeba „Obvykle hotovo do čt 11. 12. (medián 2 dny, 37 podobných zakázek)“. Tlačítkem **Použít** ho vložíte do pole; sám se nevyplní a termín, který jste zadali, nepřepíše.

Počítá se z dokončených zakázek vašeho servisu za posledních 6 měsíců se stejným typem zařízení a stejnou nebo podobnou opravou (nejdřív stejný model). Doba se měří od přijetí do přepnutí do stavu typu Připraveno nebo Hotovo, jinak do vydání. Storno a výjimečně dlouhé nebo krátké zakázky se nepočítají. Návrh se ukáže, až je podobných zakázek aspoň pět. Když máte v nastavení online rezervací vybrané otevírací dny, počítá se jen v nich a státní svátky se přeskočí.

Návrh vypnete v **{{nastaveni:orders_navrh_terminu}}**.

## Kalendář: co je dnes a co hoří

**Kalendář** ukazuje rozpracované zakázky, reklamace a rezervace z webu podle termínu dokončení. Nahoře je souhrn (**Po termínu**, **Dnes**, **Zítra**, **Rezervace**, **Bez termínu**) a pás týdne s počtem termínů na každý den. Klepnutím na číslo nebo na den skočíte na příslušnou část agendy. Agenda je rozdělená na Po termínu, Dnes, Zítra, další dny týdne, Příští týden, Později a sbalené Bez termínu. U zakázky po termínu vidíte, o kolik je pozdě (třeba „o 2 dny“).

Termín změníte tlačítkem s hodinami u zakázky (na počítači **Termín**). Rychlé volby **Za 2 h**, **Dnes 17:00**, **Zítra 10:00**, nejbližší další otevřený den a **+1 den** se uloží hned a u každé je vidět, kolik termínů už ten den máte. Jiný den a čas vyberete pod nimi a potvrdíte **Uložit termín**; **Bez termínu** termín smaže. Na počítači je u zakázky ještě **+1 den** (u zakázky po termínu zítra ve stejný čas). Po každé změně můžete v hlášce kliknout na **Zpět**. Když nový termín padne na rezervaci z webu, kalendář na to upozorní.

**Filtr** nabízí předvolby **Rozpracované** (výchozí) a **Všechny** a jednotlivé stavy. Když servis přiděluje techniky, jde filtrovat i podle technika, včetně **Jen moje** a **Nepřidělené**. Na počítači je vpravo navíc **Vytížení techniků**: kolik termínů do konce týdne má kdo přidělených. Kliknutím na technika agendu vyfiltrujete. Lupou hledáte podle čísla zakázky, zákazníka nebo zařízení.

**Časová osa** ukazuje na počítači zakázky jako pruhy od přijetí do termínu (vysvětlení barev je pod tlačítkem **?**), na telefonu dny pod sebou s časem a čarou „teď“. Den, týden a měsíc přepnete pod šipkami.

Na počítači jde časová osa zobrazit i **po dnech**: každý den je sloupec s kartami zakázek, vlevo jsou zakázky po termínu a vpravo ty bez termínu. Kartu přetáhnete myší na jiný den a termín se hned uloží (do minulosti přetáhnout nejde, změnu vrátíte tlačítkem **Zpět** v hlášce). Když servis přiděluje techniky, tlačítko **Seskupit podle technika** dá v týdnu každému technikovi vlastní řádek. V novém vzhledu je osa po dnech vždy; v původním vzhledu ji zapnete tlačítkem **Po dnech** vedle přepínače Den / Týden / Měsíc a stejným tlačítkem se vrátíte k pruhům. Volba se pamatuje v prohlížeči.

## Detail zakázky a řádek kroků

Nahoře v detailu zakázky je **řádek kroků** od přijetí po předání se zvýrazněným dalším krokem a tlačítkem, které na něj skočí. Fotky, kontrola, nabídka a faktura jsou nepovinné; jakmile je hotové všechno povinné, řádek zmizí. Kdo ho už nepotřebuje, skryje ho křížkem nebo v **{{nastaveni:appearance_ui}}**.

Když už zařízení se stejným sériovým číslem nebo IMEI u vás dřív bylo, ukáže detail zakázky kartu **Historie zařízení**: dřívější zakázky i reklamace, nejnovější nahoře, s datem, stavem a tím, co se opravovalo. Klepnutím zakázku nebo reklamaci otevřete.


Mezi zakázkami se dá listovat bez zavírání okna: vpravo nahoře v okně zakázky je pořadí v seznamu (například „3 z 25“) a šipky na **předchozí** a **další zakázku**. Jdou v tom pořadí, v jakém je seznam právě seřazený a vyfiltrovaný. Řádek v seznamu otevřete i z klávesnice – tabulátorem na něj dojdete a potvrdíte klávesou Enter. Funguje to stejně v původním i novém vzhledu.

## Interní komentáře

Komentáře v detailu zakázky vidí jen váš tým. **Enter** komentář odešle, **Shift+Enter** udělá nový řádek. Rozepsaný a neodeslaný komentář se neztratí: zůstane v poli i po zavření detailu nebo obnovení stránky (na tomtéž počítači). Když detail zavíráte s neodeslaným komentářem, Jobi se zeptá, jestli ho odeslat, nebo zahodit.

## Hodinová práce a stopky

Kdo chce vědět, kolik času oprava skutečně stála, zapne v **{{nastaveni:orders_prace}}** **stopky na zakázce**: technik v detailu spustí a zastaví práci, vidí se, kdo právě pracuje, a odpracovaný čas jde do KPI techniků ve Statistikách. Ve výchozím stavu je to vypnuté, aby to nikoho nenutilo klikat.


K opravám z ceníku a ručním položkám se přidává i **hodinová práce**: hodiny × sazba a technik, který ji odvedl. Výchozí sazbu nastavíte v **{{nastaveni:orders_prace}}**, u konkrétní práce ji jde přepsat. Na fakturu i dokumenty jde položka jako hodiny × Kč/h.


## Kontrola po opravě

Před předáním projde technik **kontrolu po opravě**: šablona se vybere podle zařízení (telefon, počítač, obecná), každá položka je OK, Chyba nebo Neověřeno, u chyby poznámka. Výsledek se tiskne do protokolu. Vlastní šablony jsou v **{{nastaveni:orders_kontrola}}**.


## Náhradní zařízení

Když zákazníkovi půjčíte **náhradní zařízení**, zapíšete ho v detailu zakázky včetně kauce a vytisknete **smlouvu o zápůjčce**. Při vrácení stačí jedno tlačítko. Uloží se, kdo zařízení půjčil a kdo ho převzal zpět; celou historii zápůjček najdete v detailu zařízení v **{{nastaveni:orders_nahradni}}**. Pokud to máte v **{{nastaveni:orders_nahradni}}** zapnuté, označí se zařízení jako vrácené samo při vydání zakázky. Když je zakázka připravená k převzetí a zákazník půjčené zařízení ještě nevrátil, ukáže se v seznamu štítek **Vrátit náhradní zařízení** a v detailu zakázky upozornění s kaucí k vrácení. Tlačítkem **Převzato zpět** vrácení rovnou zapíšete.


## Fotky z telefonu

**Fotky před opravou** se dají nafotit telefonem: v detailu zakázky vygenerujete odkaz, otevřete ho v mobilu a fotky se objeví v zakázce. Odkaz se otevře v prohlížeči telefonu.

Nahrané fotky se k zakázce uloží hned, zakázku můžete během nahrávání zavřít. Fotit jde i u rozepsaného příjmu. Když ho mezitím uložíte, fotky poslané ze stejného odkazu se přidají k založené zakázce. Křížek u fotky se před smazáním zeptá, protože smazanou fotku už nejde obnovit.

Když ze zakázky omylem odstraníte provedenou opravu, klikněte v hlášce na **Vzít zpět**. Vrátí se i s upravenou cenou a rezervovanými díly.


## Povinná pole

Které údaje jsou povinné, si nastavíte v **{{nastaveni:orders_required_fields}}**. Doporučujeme nechat povinný alespoň telefon, jinak nejde poslat SMS ani odkaz na zákaznický portál.

## Co dál

Když potřebujete se zákazníkem odsouhlasit cenu, pošlete mu [cenovou nabídku ke schválení](/napoveda/nabidka-a-portal). Až je oprava hotová, přepněte zakázku do stavu Připraveno – zákazníkovi může zpráva odejít sama, viz [Stavy zakázek a automatizace](/napoveda/stavy-a-automatizace). Při výdeji vystavíte [fakturu](/napoveda/faktury).
