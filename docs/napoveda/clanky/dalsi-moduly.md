---
id: dalsi-moduly
kategorie: zakazky
nazev: Reklamace, pokladna, zásilky a týmový chat
shrnuti: Reklamace, pokladna s denní uzávěrkou, zásilky mezi pobočkami s DPD nebo PPL a týmový chat.
obrazovky: [orders, pokladna, zasilky, settings:service_pokladna, settings:orders_zasilky]
pruvodci: [nova-reklamace, zasilky, nastaveni-chat]
klicova_slova: [reklamace, záruka, pokladna, hotovost, uzávěrka, pokladna podle firmy, více firem, zásilka, dpd, ppl, štítek ppl, chat, zmínka, upozornění, sms v chatu, zákazníci sms]
overeno: 2027-01-02
---

**Reklamace** se zakládají tlačítkem **Nová reklamace** na stránce Zakázky a mají vlastní filtr v seznamu. Najdete je i v oprávněních týmu; člen s vybranými pobočkami vidí jen reklamace těchto poboček.

Když zařízení přijmete jako novou zakázku a teprve pak zjistíte, že zákazník reklamuje dřívější opravu, otevřete v detailu té zakázky nabídku **…** → **Založit reklamaci z této zakázky**. Údaje z příjmu (SN, stav zařízení, příslušenství, způsob převzetí, fotky) se převezmou. Jobi podle SN a telefonu navrhne **původní zakázku**, ke které reklamace patří. Přijatá zakázka se po založení reklamace přesune do smazaných, aby zařízení nebylo v systému dvakrát. Když to nechcete, zrušte zaškrtnutí v okně reklamace.

V detailu reklamace je karta **Historie zařízení**. Ukazuje všechny zakázky se stejným SN nebo IMEI a zakázku, ke které reklamace patří. Klepnutím zakázku otevřete.


**Pokladna** je samostatná stránka v levém menu. Eviduje pohyby hotovosti včetně záloh a doplatků k zakázkám, odvodů a storen a nabízí denní uzávěrku. Klepnutím na pohyb v Historii otevřete jeho **detail**: kdo a kdy ho zapsal, způsob platby, zakázku a její fakturu (klepnutím ji otevřete), navazující storno nebo vratky, stav v EET a tlačítka **Vrátit část…** a **Stornovat…**. K pohybu můžete i později **dopsat poznámku**, třeba komu se vracelo. Částka ani popis se tím nemění a u poznámky je vidět, kdo a kdy ji naposledy upravil. Můžete mít více pokladen a mezi nimi přepínat. U hotovosti můžete do pole **Zákazník dal** napsat přijatou částku: Jobi spočítá, kolik vrátit, a po zaplacení to nechá na obrazovce, dokud neklepnete na **Vráceno**. Když zákazník dá méně, platba se nezapíše.

**Pokladna pro každou firmu:** když máte v servisu víc firem (IČO), může mít každá vlastní pokladnu. V **{{nastaveni:service_pokladna}}** vyberte u pokladny v poli **Firma pokladny**, které firmě patří, nebo nechte **Všechny firmy**. Platba zakázky nebo faktury se pak sama zapíše do pokladny firmy, které doklad patří, i když máte zrovna otevřenou jinou. Kam platba půjde, vidíte v okně platby ještě před zapsáním. Když taková pokladna na pobočce není, zapíše se do pokladny pro všechny firmy. Platba se kvůli tomu nikdy nezastaví: když není ani ta, zůstane v otevřené pokladně. Ruční příjem v pokladně přiřazené firmě patří vždy této firmě. Dřívější pohyby se změnou nastavení nepřesunou.


**Zásilky** mezi pobočkami se v levém menu objeví po zapnutí modulu **Přesuny mezi pobočkami** v Nastavení → Firma ({{od_tarifu:branches}}, aspoň dvě pobočky). Když vám zapneme přepravu DPD s vaší smlouvou u DPD, objednáte ji v detailu zásilky: vyberete štítek nebo kurýra, počet balíků a pracovní den svozu, a pak uvidíte stav, čísla balíků a můžete vytisknout štítek nebo přepravu zrušit.

Podobně funguje **přeprava PPL** s vaší smlouvou u PPL: v detailu zásilky zadejte počet balíků a klikněte na **Vytvořit štítek PPL**. Štítek se otevře k tisku a číslo zásilky se zapíše do zásilky. Kurýra PPL jobi neobjednává. Z pobočky, kterou máte v Nastavení → Firma → Pobočky označenou jako **Pobočka má pravidelný svoz PPL**, vezme balík pravidelný svoz. Z ostatních poboček podejte balík se štítkem na výdejním místě PPL. Když máte zapnuté DPD i PPL, nabídne jobi u zásilky z pobočky se svozem PPL rovnou PPL, u ostatních DPD; dopravce můžete přepnout. Jinak to nastavíte pro jednotlivé trasy v Nastavení → Přesuny mezi pobočkami u volby **Výchozí dopravce podle trasy** (třeba Hlavní pobočka → Brno: PPL). Druhý dopravce zůstane v zásilce na výběr. Zásilku PPL zrušíte, dokud ji PPL nepřevezme.


**Týmový chat** slouží k domluvě uvnitř servisu. Otevírá se bublinou vpravo dole. V seznamu konverzací je kanál celého servisu, kanály poboček a soukromé zprávy s kolegy; u každé konverzace vidíte poslední zprávu a počet nepřečtených (modré číslo se zavináčem znamená, že vás někdo zmínil). Na počítači jde panel tlačítkem ⤢ rozšířit, aby byl seznam konverzací vedle zpráv; na telefonu se nejdřív ukáže seznam a klepnutím otevřete konverzaci. Tlačítko **Nová zpráva** v hlavičce chatu otevře výběr s hledáním: napište jméno kolegy nebo název kanálu a rovnou pište. Rozepsaná zpráva zůstává u své konverzace: když přepnete jinam, pole je prázdné a po návratu text najdete tam, kde jste ho psali. Po obnovení stránky nebo odhlášení se neodeslaný text zahodí.

Ve zprávě napište **#** a číslo zakázky nebo jméno zákazníka, případně **@** a jméno kolegy. Zmínka zakázky nebo zákazníka po kliknutí otevře jeho detail; rozkliknout jde i číslo zakázky napsané bez křížku. Zprávy, které vás zmiňují, jsou zvýrazněné a nad nepřečtenými zprávami je čára **Nové zprávy**. Vlastní zprávu upravíte tužkou u zprávy nebo šipkou nahoru v prázdném poli. Přílohy (fotky, PDF) uvidí jen ti, kdo vidí samotnou zprávu.

**SMS zákazníkům v chatu.** Když má servis zapnuté SMS, je nad seznamem konverzací přepínač **Tým / Zákazníci – SMS**. SMS se zákazníky se tak nemíchají s týmovými kanály. V části Zákazníci – SMS jsou nahoře konverzace s novou odpovědí zákazníka, pod nimi ostatní. U každé vidíte jméno zákazníka, číslo zakázky a zařízení a počet nepřečtených, stejný jako u SMS chatů v menu. Tlačítko **Otevřít zakázku** přepne na detail zakázky. Odpověď píšete stejně jako v SMS chatech, včetně rychlých odpovědí. Nad polem je ale vždy upozornění **Placená SMS zákazníkovi**, protože každá zpráva se započítá do SMS v tarifu a odejde zákazníkovi se jménem servisu. Vidíte jen konverzace k zakázkám, které smíte vidět; člen omezený na pobočky má jen zakázky svých poboček.

Na co vás chat upozorní, si každý nastaví ikonou zvonku v panelu: **všechny zprávy**, **zmínky a soukromé zprávy**, nebo **nic** (jen číslo na bublině). Tamtéž vypnete zvuk nebo ztlumíte právě otevřený kanál. Nastavení platí pro dané zařízení.
