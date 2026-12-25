---
id: sklad
kategorie: sklad
nazev: Sklad, díly a marže
shrnuti: Díly a nákupní ceny, příjem skenem, historie pohybů, rezervace, minimum a doobjednání, marže a Statistiky (tržby, zisk, DPH, díly, doba opravy, členové).
obrazovky: [inventory, statistics]
pruvodci: [sklad, sklad-objednavky, statistiky]
klicova_slova: [díl, náhradní díl, zásoby, minimum, objednávka, marže, EAN, čárový kód, čtečka, sklad pobočky, příjem zboží, výdej, přesun, historie pohybů, export, statistiky, tržby, zisk, dph, medián, doba opravy, členové, technik]
overeno: 2026-12-25
---

Ve skladu jsou produkty, jejich počty a nákupní ceny. Produkt jde navázat na model zařízení i na konkrétní opravu, takže se při zadání opravy sám nabídne.


Nahoře vidíte, co **dochází**, co **chybí na zakázky** (rezervováno víc kusů, než je skladem) a co je **na cestě** od dodavatele. Klik na dlaždici zúží seznam. Hledat jde podle názvu, kódu, **EAN** i modelu zařízení. Když do hledání naskenujete čárový kód čtečkou, otevře se rovnou ten díl.


Klik na díl otevře **detail**: ceny a marži, kusy v každém skladu s tlačítky + a −, rezervace na zakázkách, spotřebu za posledních 90 dní s odhadem, na kolik dní díl vydrží, a **historii pohybů** – kdo, kdy a proč kusy přidal nebo ubral. Odtud jde díl také **přijmout**, **vydat** (s důvodem, třeba prodej přes pult), **přesunout** do jiného skladu nebo objednat. Na telefonu je detail přes celou obrazovku. Na počítači jsou nad detailem šipky na **předchozí** a **další díl** podle právě zobrazeného seznamu.


Když přijde dodávka, klikněte na **Příjem zboží** a skenujte čárové kódy – každý sken přidá jeden kus. Bez čtečky stačí napsat kus názvu. Neznámý EAN nabídne rovnou založit nový díl. Tlačítko Přijmout zapíše všechno najednou.


Počet kusů mění jen člen s právem upravovat množství ve skladu, díly zakládá a upravuje člen s právem upravovat sklad. Tlačítkem **Export** stáhnete zobrazené díly do tabulky pro Excel, třeba jako podklad k inventuře.


Díl se na zakázce **rezervuje**, ne hned odepisuje. Ze skladu zmizí, až se zakázka dostane do konečného stavu. Do té doby je vidět, že je zamluvený, a nikdo ho nepoužije na jinou opravu.


Máte **víc poboček**? Díl se zarezervuje a odečte ze skladu pobočky, ke které zakázka patří. Výchozí sklad pobočky má přednost před jejími dalšími sklady. Když tam není dost volných kusů, vezme se ze skladu, kde je ho nejvíc, takže se dokončení zakázky nezastaví. Přesun zakázky na jinou pobočku už zarezervované díly nemění: odejdou ze skladu, kde jsou zarezervované. Odkud díl odešel, ukáže historie pohybů v jeho detailu.


U produktu se dá nastavit **minimum**. Když počet klesne pod něj, jobi to označí a díl můžete doobjednat u dodavatele přímo z aplikace.


**Statistiky** se otevřou na tomto měsíci. Šipkami vedle období listujete zpět po měsících (týdnech, kvartálech, rocích) a každé číslo ukazuje změnu oproti předchozímu období, nebo oproti stejnému období loni. Nahoře jsou tržby, zisk, marže a přijaté zakázky s křivkou za posledních 12 měsíců, pod nimi karta **Co se změnilo** (která oprava nebo pobočka roste či klesá a kde chybí náklady), rozpracované zakázky podle stavu i s tím, které v něm leží déle než týden, graf po měsících a žebříček oprav a zařízení. Klepnutím na měsíc, opravu nebo zařízení se celé Statistiky zúží jen na ně. Jednotlivé zakázky období jsou na záložce **Zakázky v období** a menu **Export** je stáhne jako CSV pro účetní, nebo celé Statistiky anonymně pro AI.


Peníze se počítají ze zakázek vydaných v období, počty podle přijetí. Když je servis **plátce DPH**, jsou tržby ve výchozím stavu bez DPH a přepínač v liště je ukáže s DPH; zisk a marže jsou vždy bez DPH, protože daň není peníz servisu. Neplátce přepínač nevidí a částky jsou tak, jak jsou na zakázkách.


Karta **Díly** ukazuje, které díly ze skladu se na vydaných zakázkách použily nejvíc, kolik stál jejich nákup a jaká je na nich marže (ceníková cena dílu ve skladu minus nákupní cena, u plátce bez DPH). Karta **Doba opravy** ukazuje medián – polovina zakázek byla hotová dřív – vedle průměru, celkem i podle opravy nebo zařízení; jedna zapomenutá zakázka medián nerozhodí. Karta **Kdy lidé chodí** ukazuje, ve které dny a hodiny lidé zařízení nosí a vyzvedávají.

Na záložce **Členové** je pro každého člena týmu vidět, kolik zakázek přijal, opravil (zakázky, které má přidělené a byly v období vydané) a dokončil, tržba a zisk z jeho oprav, medián doby opravy a reklamace jeho zakázek, vše se změnou proti minulému období. Přijal, Dokončil a čas na opravách jsou stejná čísla jako v **Nastavení → Tým**; součet tržeb všech členů je stejný jako Tržby na Přehledu. Zakázky bez přiděleného technika, z portálu a automatizací jsou v řádku „Bez technika“. Čísla členů platí, když má každý technik vlastní přihlášení a zakázky přidělené na sebe.


Nákupní ceny se propisují do **marže** ve Statistikách – uvidíte, kolik na které opravě a kterém technikovi skutečně zůstane.
