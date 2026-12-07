---
id: prijem-zakazky
kategorie: zakazky
nazev: Příjem a zpracování zakázky
shrnuti: Nová zakázka, zařízení, řádek kroků, hodinová práce, kontrola po opravě, náhradní zařízení a povinná pole.
obrazovky: [orders, settings:orders_prace, settings:orders_kontrola, settings:orders_nahradni, settings:orders_required_fields]
pruvodci: [nova-zakazka, detail-zakazky, nastaveni-prace, nastaveni-kontrola, nastaveni-nahradni, nastaveni-povinna-pole]
klicova_slova: [nová zakázka, příjem, zařízení, fotky, stopky, kauce, zápůjčka, checklist]
overeno: 2026-12-07
---

Novou zakázku založíte tlačítkem **+ Nová zakázka** nad seznamem, nebo klávesou `n`.


Zákazníka stačí začít psát a jobi napoví z těch, které už máte. U firmy vyplníte název a IČO ručně; jobi u něj jen ohlídá, že má osm číslic. Zařízení vyberete z katalogu, nebo napíšete ručně; když je model v katalogu, nabídnou se k němu rovnou opravy i s cenami.


Do jedné zakázky se vejde víc zařízení. U každého se zvlášť eviduje stav při převzetí, příslušenství a fotky.


Nahoře v detailu zakázky je **řádek kroků** od přijetí po předání se zvýrazněným dalším krokem a tlačítkem, které na něj skočí. Fotky, kontrola, nabídka a faktura jsou nepovinné; jakmile je hotové všechno povinné, řádek zmizí. Kdo ho už nepotřebuje, skryje ho křížkem nebo v **{{nastaveni:appearance_ui}}**.


Kdo chce vědět, kolik času oprava skutečně stála, zapne v **{{nastaveni:orders_prace}}** **stopky na zakázce**: technik v detailu spustí a zastaví práci, vidí se, kdo právě pracuje, a odpracovaný čas jde do KPI techniků ve Statistikách. Ve výchozím stavu je to vypnuté, aby to nikoho nenutilo klikat.


K opravám z ceníku a ručním položkám se přidává i **hodinová práce**: hodiny × sazba a technik, který ji odvedl. Výchozí sazbu nastavíte v **{{nastaveni:orders_prace}}**, u konkrétní práce ji jde přepsat. Na fakturu i dokumenty jde položka jako hodiny × Kč/h.


Před předáním projde technik **kontrolu po opravě**: šablona se vybere podle zařízení (telefon, počítač, obecná), každá položka je OK, Chyba nebo Neověřeno, u chyby poznámka. Výsledek se tiskne do protokolu. Vlastní šablony jsou v **{{nastaveni:orders_kontrola}}**.


Když zákazníkovi půjčíte **náhradní zařízení**, zapíšete ho v detailu zakázky včetně kauce a vytisknete **smlouvu o zápůjčce**. Při vrácení stačí jedno tlačítko.


**Fotky před opravou** se dají nafotit telefonem: v detailu zakázky vygenerujete odkaz, otevřete ho v mobilu a fotky se objeví v zakázce. Odkaz se otevře v prohlížeči telefonu.


Které údaje jsou povinné, si nastavíte v **{{nastaveni:orders_required_fields}}**. Doporučujeme nechat povinný alespoň telefon, jinak nejde poslat SMS ani odkaz na zákaznický portál.
