# Zadání etap 5–8 (majitel, 7. 12. 2026)

Poznámka majitele: bod 36 (demo režim) lze přeskočit; práci je možné rozdělit mezi agenty.

```text
JOBI OWNER 2.0 – MASTER PROMPT: KOMPLETNÍ DOKONČENÍ PRODUKTU
Nyní chci dokončit celý Jobi Owner 2.0.
Etapy 1–4 jsou implementované. Navazuj na aktuální stav větve admin/kostra, draft PR #92, ADMIN-AUDIT.md, docs/OWNER_2.md, docs/ROADMAP.md a všechna předchozí zadání.
Toto zadání zahrnuje kompletní zbývající etapy:

* Etapa 5: Customer CRM a kompletní správa servisů.
* Etapa 6: Provozní centrum, diagnostika a správa verzí.
* Etapa 7: Obchodní růst, produktová analytika a zpětná vazba.
* Etapa 8: Finální design, UX, bezpečnost, výkon a akceptace.

0. Režim samostatné práce
Několik následujících hodin nebudu k dispozici. Chci, abys pracoval maximálně samostatně a efektivně.
Nezastavuj se po dokončení jednotlivých etap a nečekej na moje potvrzení běžných vývojových rozhodnutí.
Pokud existuje více rozumných implementačních variant, vyber nejjednodušší, nejbezpečnější a dlouhodobě udržitelnou variantu. Rozhodnutí dokumentuj.
Pokud narazíš na blokaci vyžadující moje schválení, zaznamenej ji a pokračuj jinou nezávislou částí práce.
Můžeš samostatně:

* Analyzovat kód a databázovou strukturu.
* Implementovat nové funkcionality.
* Vytvářet lokální migrace.
* Spouštět migrace na lokální testovací databázi.
* Vytvářet bezpečná testovací data.
* Provádět refactoring souvisejícího kódu.
* Spouštět testy.
* Kontrolovat vzhled a chování aplikace v prohlížeči.
* Vytvářet lokální commity.
* Aktualizovat dokumentaci.

Pushuj pouze do vlastní vývojové větve, pokud to aktuální pravidla hlavní koordinační session dovolují.
Nesmíš bez samostatného schválení:

* Mergovat do main.
* Nasazovat produkční aplikaci.
* Spouštět produkční migrace.
* Měnit produkční Cloudflare konfiguraci.
* Měnit skutečné zákaznické tarify a nároky.
* Aktivovat automatickou fakturaci nebo upomínky.
* Odesílat skutečné SMS nebo e-maily.
* Vystavovat skutečné faktury.
* Přidávat placené služby nebo infrastrukturu.

Nadále platí veškerá pravidla CLAUDE.md a pokyny hlavní koordinační session.
Pracuj v logických blocích a vytvářej průběžné commity. Aktualizuj průběžný stav v docs/OWNER_2_PROGRESS.md, aby bylo možné bezpečně navázat i při vyčerpání kontextu nebo limitu využití.
Nevydávej rozpracované, neotestované nebo pouze vizuálně připravené funkce za dokončené.
Pokud je rozsah větší, než lze v dostupném čase kvalitně dokončit, prioritizuj funkční a bezpečné dokončení základních pracovních postupů před vytvářením nefunkčních doplňků.
ETAPA 5 – CUSTOMER CRM A KOMPLETNÍ SPRÁVA SERVISŮ
1. Kompletní profil servisu
Přepracuj zbývající části detailu servisu. Výsledkem musí být skutečně kontextový zákaznický profil, nikoliv staré globální panely umístěné do nových záložek.
Chci vidět:

* Identitu servisu.
* Obchodní stav.
* Stav plateb.
* Tarif a individuální podmínky.
* Datum začátku spolupráce.
* Poslední doloženou aktivitu.
* Zdraví zákaznického vztahu.
* Ekonomiku servisu.
* Využívané funkcionality.
* Tým a pobočky.
* Integrace.
* Technický stav.
* Interní poznámky.
* Otevřené úkoly.
* Obchodní příležitosti.
* Historii významných událostí.

Vytvoř reprezentativní hlavičku profilu, kontextové hlavní akce a rychlé přepínání mezi servisy z aktuálního filtrovaného seznamu.
Nejčastější akce nesmí být schované pouze v menu.
Přidej oblíbené a připnuté servisy.
2. Tarify, moduly a nároky
Kompletně přepracuj správu tarifů a modulů.
Zobraz základní cenu, doplňkové moduly, individuální slevy, platnost nároků, zkušební období, ruční výjimky a limity.
U každého modulu rozlišuj:

* Nárok.
* Aktivaci.
* Konfiguraci.
* Skutečné používání.
* Zdroj nároku.
* Platnost.
* Limit a jeho využití.

Seskup moduly podle logických oblastí.
Umožni pohodlnou úpravu ceny, limitu, platnosti a poznámek.
Před změnou ovlivňující cenu, fakturaci nebo přístup zákazníka zobraz přesný dopad.
Propoj změny s historií cen a auditní evidencí.
Neměň existující obchodní pravidla, ceny ani prioritu nároků. Feature flags nesmějí obcházet placené nároky.
3. Tým, pobočky a integrace
Vytvoř přehlednou správu týmu, rolí, pozvánek, poboček, limitů a relevantních oprávnění.
Zachovej existující pravidla zabezpečení.
U integrací zobraz dostupnost, aktivaci, konfiguraci, poslední doložený úspěšný stav, chyby a kontextové akce.
Zahrň SMS, DPD, účetnictví, API a další skutečně existující integrace.
Citlivé přístupové údaje maskuj. Neukládej tajemství do auditních záznamů, logů nebo diagnostických reportů.
Nevytvářej falešný stav funkčnosti integrace, pokud jej nelze ověřit.
4. Customer CRM
Vytvoř jednoduché, ale plnohodnotné interní CRM zákazníků Jobi.
U zákazníka eviduj:

* Kontaktní osoby.
* Zdroj získání zákazníka.
* Obchodní stav.
* První kontakt.
* Začátek spolupráce.
* Interní poznámky.
* Vlastní štítky.
* Individuální obchodní podmínky.
* Poslední kontakt.
* Další plánovaný kontakt.
* Důvod případného ukončení spolupráce.

CRM musí být dostupné výhradně majiteli Jobi.
Nevztahuje se na koncové zákazníky jednotlivých servisů.
5. Zájemci a obchodní pipeline
Umožni evidovat firmy a zájemce, kteří zatím nemají založený servis v Jobi.
Vytvoř Kanban i tabulkový pohled.
Fáze:

* Nový zájemce.
* Kontaktováno.
* Domluvená prezentace.
* Rozhodování.
* Zkušební období.
* Platící zákazník.
* Neúspěšná příležitost.
* Ukončená spolupráce.

U zájemce zobraz kontakt, zdroj, poznámku, další krok, termín a očekávanou hodnotu spolupráce.
Umožni bezpečné propojení zájemce s nově založeným servisem.
Zabraň duplicitám. Neslučuj automaticky záznamy podle podobného názvu.
Změna obchodní fáze sama o sobě nesmí měnit oprávnění, tarif nebo finanční stav servisu.
6. Poznámky, úkoly a komunikace
Umožni rychlé vytváření interních poznámek, evidenci telefonického kontaktu, schůzky, zákaznického požadavku, technického problému a obchodní nabídky.
Poznámky musí mít autora a čas.
Umožni důležité poznámky připnout.
Vytvoř interní úkoly s termínem, prioritou, stavem a vazbou na zákazníka, zájemce nebo příležitost.
Globální přehled úkolů rozděl na:

* Po splatnosti.
* Dnes.
* Nadcházející.
* Dokončené.

Úkoly integruj do sekce K vyřízení.
Zatím pouze interní připomínky v Owneru. Žádné automatické externí kontaktování.
7. Obchodní příležitosti
Propoj CRM se Service Intelligence.
Zobraz objektivní signály obchodních příležitostí:

* Blížící se limit členů, SMS nebo poboček.
* Dlouhodobý růst servisu.
* Zájem o nový modul.
* Požadavek na individuální funkcionalitu.
* Aktivovaný, ale nedokončený modul.
* Vhodná integrace podle skutečného používání Jobi.

Umožni ručně vytvořit příležitost s očekávaným navýšením měsíčního příjmu.
Obchodní potenciál nesmí být započítán do skutečného MRR.
Žádné automatické změny tarifů ani automatické nabídky zákazníkům.
8. Jednotná historie a audit
Vytvoř chronologickou časovou osu zákazníka.
Propoj:

* Platby a faktury.
* Změny cen.
* Změny modulů.
* Změny členství a oprávnění.
* Obchodní stav.
* Interní poznámky.
* Úkoly.
* Příležitosti.
* Technické incidenty.
* Administrativní změny.

Využívej existující zdroje, nevytvářej zbytečné kopie finančních a provozních událostí.
Owner Audit Trail musí evidovat původce, čas, servis, typ změny, bezpečné původní a nové hodnoty a případně důvod změny.
Auditní záznamy musí být chráněny před neoprávněnou editací.
Možnost vrátit změnu přidej pouze tam, kde je bezpečná.
9. Uložené pohledy a rychlé akce
Umožni ukládat kombinace filtrů, řazení a viditelných sloupců.
Rozšiř command palette o:

* Servisy.
* Zájemce.
* Úkoly.
* Faktury.
* Nejčastější administrativní akce.
* Navigaci do všech významných obrazovek.

Přidej rychlé přístupy k oblíbeným zákazníkům.
Nezahlcuj sidebar desítkami samostatných položek.
10. Správa životního cyklu servisu
Dokonči bezpečné založení servisu, pozvánku majitele, přejmenování, aktivaci, deaktivaci, export a trvalé smazání.
Nebezpečné akce vizuálně odděl.
Zobraz jejich konkrétní důsledky.
Trvalé smazání vyžaduje odpovídající explicitní potvrzení.
Neimplementuj skryté přihlášení za zákazníka, převzetí účtu ani obcházení autentizace.
ETAPA 6 – PROVOZNÍ A VÝVOJOVÉ CENTRUM
11. Globální stav Jobi
Přepracuj celou sekci Provoz na profesionální provozní centrum.
Chci vidět aktuální a historický stav dostupných částí systému:

* Webová aplikace.
* Desktopová aplikace.
* iOS aplikace.
* Databáze.
* Edge funkce.
* SMS infrastruktura.
* Zákaznický portál.
* Fakturace.
* Integrace.
* Naplánované úlohy, pokud jsou jejich výsledky dostupné.

Rozlišuj skutečně ověřený stav, poslední známý stav a nedostupná data.
Absence hlášené chyby není automaticky důkazem funkčnosti služby.
Zobraz čas poslední kontroly.
Nevytvářej agresivní polling ani další placenou monitorovací infrastrukturu.
12. Centrum chyb
Kompletně přepracuj přehled technických chyb.
Stejné opakující se chyby seskupuj podle bezpečného a stabilního identifikátoru.
U skupiny zobraz:

* Typ chyby.
* První výskyt.
* Poslední výskyt.
* Počet výskytů.
* Počet dotčených servisů.
* Platformu.
* Verzi aplikace.
* Závažnost.
* Stav řešení.

Přidej filtry podle období, servisu, platformy, verze a typu chyby.
Umožni označit problém jako nový, řešený, vyřešený nebo ignorovaný s důvodem.
Přidej možnost znovu otevřít vyřešený problém při jeho opakování.
Rozlišuj nové chyby od známých dlouhodobých problémů.
Technické detaily zobraz až po rozkliknutí.
Sanitizuj citlivé údaje před jejich zobrazením a exportem. Zabraň tomu, aby logy obsahovaly autentizační údaje nebo soukromá zákaznická data.
13. Diagnostické centrum servisu
Vytvoř sekci technické podpory konkrétního servisu.
Když mi zákazník zavolá, že mu něco nefunguje, chci během několika sekund vidět:

* Používané platformy.
* Poslední evidované verze aplikace.
* Relevantní chyby.
* Stav modulů.
* Stav integrací.
* Dostupné limity.
* Poslední doloženou aktivitu.
* Nedávné administrativní změny.
* Známé incidenty.
* Případné související problémy dalších servisů.

Přidej tlačítko Vytvořit diagnostický report.
Report musí být vhodný pro předání vývojářskému AI agentovi.
Musí obsahovat technické informace potřebné k diagnostice, ale nesmí obsahovat tokeny, API klíče, hesla, zákaznické telefony, obsah zakázek nebo texty soukromých zpráv.
Umožni náhled reportu před zkopírováním nebo exportem.
Nevytvářej automatické odesílání dat externím AI službám.
14. Release Center
Vytvoř přehled verzí Jobi.
Chci vidět:

* Aktuální dostupnou verzi každé platformy.
* Skutečně používané verze.
* Počet aktivních servisů nebo klientů na jednotlivých verzích podle dostupné telemetrie.
* Poslední evidovanou aktivitu.
* Chybovost podle verze.
* Vývoj adopce aktualizací.
* Servisy používající zastaralou verzi.

Využij existující release metadata, changelog a navrženou telemetrii.
Pokud některé údaje zatím nelze zjistit, zobraz neevidováno.
Nezaměňuj poslední hlášenou verzi s prokazatelně nainstalovanou verzí na všech zařízeních.
15. Feature flags a postupné vydávání funkcí
Prověř existující architekturu feature flags.
Pokud je možné bezpečně využít stávající mechanismus, vytvoř jeho přehlednou správu.
Chci mít možnost řízeně zpřístupňovat nové funkcionality:

* Interním servisům.
* Beta testerům.
* Vybraným servisům.
* Všem oprávněným zákazníkům.

U každé funkcionality zobraz rozsah dostupnosti, stav, důvod, historii změn a případné závislosti.
Feature flag nesmí obcházet RLS, bezpečnostní oprávnění ani placené moduly.
Pokud žádný bezpečný mechanismus neexistuje, připrav minimální funkční implementaci oddělenou od placených nároků, s lokálními testy.
Nevytvářej univerzální přepínač schopný libovolně vypínat bezpečnostní nebo účetní mechanismy.
Žádnou skutečnou funkcionalitu zákazníkům nyní nezapínej.
16. SMS infrastruktura
Kompletně přepracuj současné panely SMS.
Chci vidět:

* Sdílená čísla.
* Připojené servisy.
* Obsazenost a kapacitu.
* Spotřebu SMS a segmentů.
* Příchozí a odchozí provoz.
* Chyby doručování.
* Zadržené zprávy.
* Kolize telefonních čísel.
* Dostupné limity.
* Evidované nebo odhadované náklady.

Zachovej všechny existující mechanismy STOP/START, souhlasů, ochrany soukromí a řešení kolizí.
Telefonní čísla a obsah zpráv zůstávají standardně skryté.
Jejich odhalení je možné pouze existujícím autorizovaným a auditovaným postupem.
Nevytvářej způsob, jak obcházet souhlasy zákazníků.
Neodesílej testovací SMS na skutečné produkční kontakty.
17. Spotřeba a kapacita
Vytvoř globální přehled spotřeby jednotlivých servisů.
Podle dostupných dat:

* SMS segmenty.
* Úložiště.
* Počet zakázek.
* Počet členů.
* Počet poboček.
* API požadavky.
* Využití jednotlivých limitů.
* Historický trend spotřeby.

Propoj spotřebu s Ekonomikou a nákladovou analytikou.
Přidej upozornění na neobvyklý nárůst, překročení limitu a potenciálně nevýhodný tarif.
Neodhaduj spotřebu, pokud neexistuje použitelný zdroj dat.
18. Incidenty a integrita dat
Vytvoř jednoduchou evidenci incidentů:

* Název.
* Závažnost.
* Dotčené části systému.
* Dotčené servisy.
* Začátek a konec.
* Stav.
* Příčina.
* Řešení.
* Preventivní opatření.

Propoj incidenty s chybami a zákaznickou historií.
Vytvoř read-only kontroly datové integrity tam, kde dávají smysl:

* Podezřelé duplicitní platby.
* Nesoulad faktury a plateb.
* Nekonzistentní nároky.
* Chybějící konfigurace integrací.
* Neplatné vazby.
* Chybějící povinné údaje.

Výsledky zobraz jako problémy k prověření.
Neopravuj automaticky produkční data.
Přidej přehled záloh a výsledků obnovovacích testů pouze tehdy, pokud lze číst skutečné výsledky existujících workflow nebo jiné důvěryhodné evidence.
ETAPA 7 – OBCHODNÍ RŮST A PRODUKTOVÁ ANALYTIKA
19. Customer Health a riziko odchodu
Dokonči systém zdraví zákaznického vztahu.
Zohledni:

* Vývoj aktivity.
* Aktivní dny.
* Změny v počtu zakázek.
* Využívání funkcionalit.
* Platby.
* Onboarding.
* Technické problémy.
* Otevřené zákaznické požadavky.

Posuzuj aktivitu relativně k obvyklému fungování konkrétního servisu.
Respektuj nové zákazníky, sezónnost, nedostatečná data a rozdílnou velikost provozů.
Preferuj vysvětlitelné objektivní signály.
Číselné skóre 0–100 není povinné, pokud pro něj zatím nemáme dostatečnou historii.
Neoznačuj zákazníka za rizikového bez konkrétního důvodu.
Přidej pohled zákazníků vyžadujících pozornost, propojený s CRM a interními úkoly.
20. Porovnávání servisů
Umožni vybrat několik servisů a porovnat je vedle sebe podle stejného období a metodiky.
Metriky:

* Aktivita.
* Vytvořené a dokončené zakázky.
* Aktivní členové.
* Využívané funkcionality.
* SMS a další spotřeba.
* Tarif.
* Příjmy.
* Přímé náklady.
* Příspěvková marže.
* Relevantní technické problémy.

Přidej možnost porovnání podobně velkých skupin servisů.
Zobraz omezení srovnatelnosti, pokud jsou některá data neúplná.
21. Pokročilá produktová analytika
Rozšiř existující Product Adoption Matrix.
Chci vidět:

* Počet oprávněných servisů.
* Aktivované moduly.
* Nakonfigurované moduly.
* Skutečně používané moduly.
* Vývoj adopce v čase.
* První a poslední doložené použití.
* Přechod od aktivace ke skutečnému používání.
* Funkcionality s nízkou adopcí.

Umožni přechod na seznam konkrétních servisů.
Nesčítej nesrovnatelné jednotky různých funkcionalit.
Připrav produktový přehled, který mi pomůže rozhodovat, kam investovat další vývojový čas.
22. Onboarding a obchodní konverze
Dokonči analytiku životního cyklu zákazníka.
Rozlišuj aktuální stav onboardingu od historických konverzí.
Po schválení telemetrie bude možné sledovat skutečné datum dokončení kroků.
Umožni vyhodnotit:

* Registrace.
* Založení servisu.
* Dokončení základní konfigurace.
* První zakázka.
* První dokončená zakázka.
* Pravidelné používání.
* Přechod na placený tarif.
* Ukončení spolupráce.

Rozlišuj fáze podle skutečných dat, nikoliv podle předpokladů.
Historické konverze neodvozuj zpětně z pouhého aktuálního stavu.
Přidej analytiku zdrojů získávání zákazníků prostřednictvím CRM.
CAC a LTV zobraz pouze při dostatečných datech a zdokumentované metodice.
23. Feedback Center
Vytvoř centrální evidenci zpětné vazby zákazníků Jobi.
Podporuj:

* Požadavky na nové funkce.
* Nahlášené chyby.
* UX problémy.
* Obchodní požadavky.
* Individuální integrace.
* Podněty k cenám.

U každého požadavku eviduj:

* Název.
* Popis.
* Dotčené servisy.
* Počet nezávislých zákazníků, kteří o něj požádali.
* Prioritu.
* Stav.
* Datum přijetí.
* Interní poznámku.
* Případný odkaz na GitHub issue nebo PR.

Umožni propojit podobné požadavky bez ztráty informace o jejich původu.
Vytvoř jednoduchou interní produktovou roadmapu nad touto evidencí.
Nevytvářej další plnohodnotný systém řízení vývoje, pokud stačí propojení s existujícím GitHub workflow.
24. Oznámení zákazníkům
Připrav bezpečnou správu oznámení o novinkách, plánované údržbě a významných změnách Jobi.
Oznámení může být určeno:

* Všem zákazníkům.
* Vybraným servisům.
* Interním servisům.
* Beta testerům.
* Uživatelům relevantní platformy nebo modulu, pokud je to bezpečně podporováno.

Podporuj koncept, náhled, období zobrazení a výběr cílové skupiny.
Před zveřejněním musí být viditelný přesný rozsah příjemců.
V této etapě nic skutečným zákazníkům nezveřejňuj.
Pokud implementace vyžaduje změny běžné aplikace, odděl je do samostatně kontrolovatelné části.
25. Měsíční report Jobi
Vytvoř jeden souhrnný manažerský report za zvolené období.
Obsah:

* Počet zákazníků.
* Noví a ukončení zákazníci.
* MRR a jeho změny.
* Skutečně přijaté příjmy.
* Evidované náklady.
* Provozní výsledek.
* Neuhrazené pohledávky.
* Provize.
* Aktivita servisů.
* Adopce funkcionalit.
* Významné technické problémy.
* Zákazníci vyžadující pozornost.
* Obchodní příležitosti.

Umožni zobrazení, tisk a vhodný export.
Report musí vznikat ze stejných datových zdrojů jako jednotlivé části Owneru.
Nevytvářej druhou paralelní evidenci výsledků.
ETAPA 8 – FINÁLNÍ DESIGN, UX, BEZPEČNOST A AKCEPTACE
26. Zásadní vizuální audit
Prošel jsem všech 32 screenshotů v docs/owner2/.
Funkcionalita je velmi dobrá, ale design stále nedosahuje požadované prémiové úrovně.
Vizuální kvalita je nyní subjektivně přibližně 7/10. Chci se přiblížit úrovni Linear, Stripe Dashboard, Attio a Vercel.
Nechci kopírovat tyto produkty ani předělávat všechno od nuly.
Chci důsledně sjednotit a vylepšit vlastní vizuální systém Jobi Owner.
Zaměř se na:

* Výraznější vizuální identitu Jobi.
* Konzistentní využití modré akcentní barvy.
* Kvalitní typografii.
* Lepší kontrast.
* Precizní zarovnání.
* Konzistentní velikosti ovládacích prvků.
* Čitelné tabulky.
* Výrazné hlavní akce.
* Přirozenou hierarchii.
* Jednotné grafy.
* Kvalitní kontextové panely a dialogy.
* Profesionální loading, empty a error states.
* Přístupnost a klávesnicovou navigaci.

Vyvaruj se generického AI dashboardu, gradientů, zbytečných stínů, dekorativních ikon a přehnaně velkých karet.
Současně se vyvaruj přílišné šedivosti, slabého kontrastu a vizuálního dojmu staré interní administrace.
27. Konkrétní nedostatky ze screenshotů
Ekonomika
Pokud jsou náklady neúplné, nesmí hlavní KPI vytvářet dojem potvrzené 100% marže.
Neúplný výsledek zobraz jako předběžný, případně zobraz samotnou evidovanou hodnotu bez zavádějícího procenta.
Ověř peněžní a manažerský pohled. Dodané screenshoty obou pohledů vypadají shodně. Připrav demo scénář, ve kterém roční licence nebo neuhrazený náklad prokazatelně způsobí rozdílný výsledek.
Prověř metodiku CAC, LTV a bodu zvratu, včetně dostatečnosti historie.
Platby
Ověř srozumitelnost vztahu očekávaných plateb, přijatých plateb, uhrazených závazků a míry inkasa.
Na screenech nemusí míra inkasa intuitivně odpovídat poměru zobrazených přijatých a očekávaných plateb. Pokud je příčinou rozdílná metodika, jasně ji vysvětli přímo v rozhraní.
Prověř konzistenci částek po splatnosti v Platbách, Pohledávkách a Ekonomice. Rozdílné hodnoty mohou být legitimní, ale uživatel musí rozumět jejich rozsahu a období.
Ověř, že platební dialog otevřený z faktury, roční historie nebo pohledávky vždy používá správný kontext.
Náklady
Formulář nákladů má příliš mnoho polí najednou.
Vytvoř jednoduchý základní režim a kontextové pokročilé volby.
Kurz, rozpočítání, DPH, vazba na servis a další nastavení zobrazuj podle relevance.
Běžný měsíční náklad chci zadat rychle.
Scénář růstu
Zachovej interaktivní scénář a jednoznačné označení hypotézy.
Odstraň nebo výrazně zmírni šrafování celého panelu.
Umožni kromě posuvníků také přesné zadání čísel.
Grafy
Sjednoť osy, legendy, tooltipy, barvy a jednotky.
Důležité trendy musí být srozumitelné na první pohled.
Zachovej informaci o neúplných obdobích a nedostupných datech.
Detail servisu
Vytvoř reprezentativnější zákaznický profil.
Nejdůležitější akce a informace musí být ihned dostupné.
Omez nadbytečné záložky a horizontálně posouvané navigace.
28. Mobilní UX
Proveď samostatný důkladný audit všech obrazovek na telefonu.
Testuj šířky 320, 375, 390 a 430 px.
Nespokoj se s horizontálním posouváním desktopových tabulek.
Pro důležité pracovní postupy vytvoř vhodné mobilní prezentace:

* Kompaktní řádky se stavem a hlavní hodnotou.
* Rozbalitelný detail.
* Kontextové bottom sheets.
* Přístupné filtry.
* Viditelné hlavní akce.
* Přirozené formuláře.
* Vhodné dotykové plochy.
* Bezpečné odstupy od spodní navigace.

Na telefonu musím být schopen pohodlně:

* Zkontrolovat stav Jobi.
* Najít servis.
* Zapsat platbu.
* Přidat náklad.
* Upravit relevantní nastavení.
* Vyřešit upozornění.
* Přidat poznámku.
* Dokončit úkol.
* Prohlédnout ekonomiku.
* Zkontrolovat technický problém.

Roční platební historii a komplexní porovnávací tabulky můžeš řešit vhodným specializovaným posouváním, pokud zůstanou použitelné.
29. Intuitivnost a efektivita
Proveď audit skutečných pracovních úloh z pohledu majitele Jobi.
Nejčastější operace:

* Zjistit, co je potřeba řešit.
* Najít konkrétní servis.
* Zapsat platbu.
* Ověřit dlužníka.
* Upravit tarif.
* Zapnout nebo vypnout modul.
* Prodloužit zkušební období.
* Přidat náklad.
* Vytvořit interní úkol.
* Přidat poznámku.
* Zkontrolovat technický problém.
* Vyúčtovat provize.

Cílem je minimalizovat počet kliknutí a přechodů mezi obrazovkami.
Pokud stejné akce existují na více místech, využívej sdílené komponenty a jeden konzistentní backendový postup.
Přidej kontextové rychlé akce.
Udržuj stav filtrů, období, řazení a návratovou navigaci.
Klávesnice, ⌘K, vyhledávání a přímé URL musí fungovat konzistentně.
30. Dokončení funkční parity
Vrať se k úplnému původnímu ADMIN-AUDIT.md.
Zkontroluj každou jednotlivou funkci starého Owneru.
Zvláštní pozornost věnuj:

* Provizím, jejich vyúčtování, ručním položkám a původním importům.
* Správě DPD.
* Hromadné správě modulů.
* Fakturačním údajům a nastavení dodavatele.
* Účtu pro platby a QR.
* Kreditům a nespárovaným platbám.
* Stornům a dobropisům.
* Exportům.
* Hromadným fakturačním akcím.
* Zkušebním obdobím.
* Ručním výjimkám.
* Zadrženým SMS.
* GDPR exportu a smazání servisu.

Provize nesmějí zůstat zapomenutou částí se starým vizuálem. Přepracuj jejich rozhraní, zachovej všechny existující funkce a jasně odděl výpočet, vyúčtování a skutečně přijaté peníze.
Pokud některá původní funkce není používána, pouze navrhni její odstranění. Bez mého souhlasu ji nemaž.
Vytvoř finální matici funkční parity.
Starý Owner zatím zachovej jako funkční záložní variantu.
31. Kontrola finančních výpočtů
Proveď důkladný audit celého finančního datového modelu.
Ověř:

* MRR a ARR.
* Historii cen.
* Doplňkové moduly.
* Individuální slevy.
* Částečné platby.
* Opravy plateb.
* Dobropisy.
* Kredity.
* Jednorázové služby.
* Externí a interní provize.
* Peněžní a manažerskou evidenci.
* Historické kurzy ČNB.
* Roční a pravidelné náklady.
* Přímé a sdílené náklady.
* Příspěvkovou marži.
* Provozní výsledek.
* Neúplnost dat.

Zabraň dvojímu započtení finanční transakce.
Zkontroluj zaokrouhlování, hranice období a jednotnou metodiku mezi obrazovkami.
Nikdy nevydávej předběžný manažerský výsledek za účetní nebo daňový zisk.
Automatická fakturace a automatické upomínky zůstávají vypnuté.
32. Globální bezpečnostní audit
Proveď finální audit všech nových obrazovek, API, RPC a edge funkcí.
Testuj skutečný přístup pro:

* Nepřihlášeného uživatele.
* Zaměstnance běžného servisu.
* Vlastníka běžného servisu.
* Majitele jiného servisu.
* Root Ownera Jobi.

Ověř:

* RLS.
* Serverovou autorizaci.
* Tenant isolation.
* Přímé volání API.
* Neoprávněné zápisy.
* Manipulaci s identifikátory servisů.
* Přístup k finančním datům.
* Přístup k CRM.
* Přístup k auditním záznamům.
* Ochranu citlivých údajů.
* Ochranu tajemství.
* Bezpečné exporty.
* Idempotenci kritických operací.
* Souběžné změny.
* Nebezpečné administrativní akce.

Nezaměňuj ochranu UI s autorizací na serveru.
Ověř všechny alternativní vstupní body administrace.
Připrav finální postup Cloudflare Access včetně bezpečného řešení pages.dev a preview deployments.
Produkční konfiguraci zatím neměň.
33. Soukromí a telemetrie
Dodej samostatně čitelný návrh aktualizace zásad ochrany osobních údajů.
Dokumentuj skutečný rozsah telemetrie, účel, navrhovaný právní základ, dobu uchovávání a oprávnění přístupu.
Posuzuj identifikovatelné členy servisů jako potenciální osobní údaje.
Preferuj minimální agregované provozní údaje.
Nesleduj soukromé zprávy, obsah zakázek, jednotlivá kliknutí, polohu nebo jiné nepotřebné údaje.
Připrav potřebné retenční a výmazové mechanismy.
Telemetrii neaktivuj v produkci před schválením.
34. Výkon a škálovatelnost Owneru
Zachovej již dosaženou optimalizaci serverových agregací.
Proveď měření celého nového Owneru na reprezentativních datech:

* Desítky servisů.
* 300 servisů.
* Pokud je to prakticky možné, 1 000 servisů.
* Stovky tisíc zakázek.
* Větší množství CRM záznamů.
* Dlouhá finanční historie.
* Velké množství technických událostí.

Měř:

* Počet requestů.
* Objem přenášených dat.
* Čas do načtení.
* Čas do použitelného stavu obrazovky.
* Databázové dotazy.
* Opakované načítání.
* Přepínání mezi servisy.
* Filtrování.
* Řazení.
* Práci s cache.
* Potenciální zbytečný polling.

Nevytvářej N+1 dotazy.
Nenačítej všechny detaily servisů, finanční historie nebo logy při vstupu do administrace.
Používej serverové agregace, stránkování, lazy loading a přiměřenou cache.
Neprováděj nyní samostatnou globální optimalizaci běžného Jobi. Ta bude řešena v jiné etapě mimo Owner.
35. Kompletní automatizované a integrační testování
Spusť:

* Celou unit test sadu.
* Typecheck.
* Lint.
* SQL testy.
* Test migrací na čisté databázi.
* REST integrační testy.
* Edge permission testy.
* Produkční build všech relevantních částí.
* Browser E2E testy.

Porovnej lint se stejným příkazem na aktuálním main.
Vysvětli dřívější rozdíl mezi dvěma a 837 varováními. Oprav relevantní nově vzniklá varování, ale nedělej plošný refactoring mimo Owner.
Testuj mimo jiné kompletní průchod:

1. Vytvoření zájemce.
2. Založení testovacího servisu.
3. Propojení s CRM.
4. Nastavení tarifu.
5. Aktivace a konfigurace modulu.
6. Evidence platby.
7. Částečná platba a její oprava.
8. Vytvoření testovací faktury bez produkčního odeslání.
9. Evidence přijaté provize.
10. Přidání nákladu v cizí měně.
11. Potvrzení pravidelného nákladu.
12. Kontrola ekonomiky servisu.
13. Vytvoření poznámky a úkolu.
14. Založení obchodní příležitosti.
15. Zobrazení diagnostického reportu.
16. Zpracování testovacího incidentu.
17. Kontrola auditní historie.
18. Export dat.
19. Negativní bezpečnostní scénáře.

Všechno prováděj lokálně nebo v bezpečném testovacím prostředí.
36. Demo režim
Vytvoř jednotná konzistentní demo data pro všechny etapy.
Musí obsahovat:

* Platící servisy.
* Dlužníky.
* Zkušební období.
* Interní a testovací servisy.
* Ztrátové servisy.
* Servisy s vysokou spotřebou SMS.
* Servisy s poklesem aktivity.
* Technické incidenty.
* Zájemce.
* Úkoly.
* Obchodní příležitosti.
* Finanční historii.
* Roční náklady.
* Externí a interní provize.
* Různé fáze onboardingu.

Demo režim musí být kompletně izolovaný od produkčních dat a zápisů.
V produkčním buildu nesmí být dostupný.
Ověř to skutečnými síťovými testy.
37. Finální vizuální kontrola
Spusť reálnou aplikaci v prohlížeči.
Proveď vizuální kontrolu všech obrazovek při šířkách:

* 1920 px.
* 1440 px.
* 1024 px.
* 768 px.
* 430 px.
* 390 px.
* 375 px.
* 320 px.

U hlavních obrazovek proveď samostatný druhý průchod zaměřený výhradně na UX a vizuální kvalitu.
Oprav nečitelnost, přetékání, nekonzistentní komponenty, špatné zarovnání, skryté akce a další nedostatky.
Zkontroluj, že screenshoty nezachycují náhodně ponechané otevřené dialogy z předchozí obrazovky.
Dokumentuj skutečnou implementaci, nikoliv makety.
FINÁLNÍ PŘÍPRAVA K NASAZENÍ
38. Migrace a nasazovací balíčky
Vytvoř úplný seznam všech potřebných migrací.
U každé uveď:

* Název.
* Účel.
* Závislosti.
* Dotčené tabulky a funkce.
* Oprávnění.
* Dopad na existující aplikaci.
* Výsledky testů.
* Očekávané zámky.
* Postup nasazení.
* Produkční ověření.
* Rollback nebo bezpečný forward-fix.

Zohledni souběžnou práci ostatních session a aktuální stav main.
Zkontroluj chronologické pořadí všech čekajících migrací.
Nesmí dojít k přeskočení dřívější migrace kvůli přednostnímu nasazení pozdější.
Odděl nasazovací části, které lze bezpečně schválit nezávisle:

* Serverové agregace.
* Historie cen.
* Telemetrie.
* Finanční migrace.
* CRM.
* Provozní a analytické rozšíření.
* Nový klient Owneru.
* Případné změny běžného klienta Jobi.

Připrav finální nasazovací plán pro hlavní koordinační session.
Nenarušuj již připravený samostatný balíček agregací.
Nic nenasazuj.
39. Finální dokumentace
Aktualizuj:

* docs/OWNER_2.md
* docs/OWNER_2_PROGRESS.md
* docs/ROADMAP.md
* docs/OWNER_NASAZENI_AGREGACI.md, pokud se změnily relevantní skutečnosti.

Vytvoř také:

* docs/OWNER_2_AKCEPTACE.md
* docs/OWNER_2_NASAZENI.md
* docs/OWNER_2_BEZPECNOST.md

Dokumentace musí obsahovat skutečný stav, nikoliv pouze plán.
Připrav krátký praktický návod pro majitele Jobi, jak používat nejdůležitější části nové administrace.
40. PR a finální CI
Udržuj draft PR #92 aktuální.
Před případným pushem ověř aktuální pravidla hlavní koordinační session.
Aktualizuj název a popis PR podle skutečného rozsahu.
Ověř CI přímo nad skutečným aktuálním HEAD.
Neoznačuj staré zelené CI za výsledek aktuálního kódu.
Pokud vzdálené CI nelze dokončit, zaznamenej konkrétní důvod a lokální výsledky.
PR ponech jako draft do mé akceptace.
41. Závěrečný report pro majitele
Až práci dokončíš nebo narazíš na skutečný limit využití, předlož mi jeden kompletní závěrečný report.
Musí obsahovat:

1. Stav každé etapy 1–8.
2. Co je skutečně implementováno.
3. Co je funkčně otestováno.
4. Co je pouze připraveno k nasazení.
5. Co stále chybí.
6. Výsledky všech testů.
7. Benchmarky výkonu.
8. Výsledky bezpečnostních testů.
9. Stav aktuálního CI.
10. Seznam commitů.
11. Seznam migrací a jejich závislostí.
12. Přesný návrh pořadí nasazování.
13. Konkrétní text zásad ochrany osobních údajů ke schválení.
14. Přesný postup zabezpečení Cloudflare.
15. Seznam rozhodnutí, která vyžadují můj souhlas.
16. Finální matici funkční parity.
17. Odkaz na draft PR.

Vytvoř nové reprezentativní screenshoty hlavních obrazovek všech etap na desktopu i telefonu.
Ulož je do přehledně strukturované složky docs/owner2/final/ s README.
Připrav ZIP se screenshoty, abych je mohl jednoduše předat k nezávislému designovému auditu.
Nezamlčuj nedokončené části ani neúspěšné testy.
DEFINICE HOTOVÉHO OWNERU 2.0
Owner 2.0 je dokončený pouze tehdy, pokud:

* Zachovává všechny potřebné funkce původního Owneru.
* Nové funkcionality jsou skutečně použitelné.
* Finanční hodnoty jsou konzistentní a doložitelné.
* Administrace bezpečně odděluje zákaznická data.
* Je vhodná pro stovky servisů.
* Funguje kvalitně na desktopu i telefonu.
* Má profesionální jednotný design.
* Neobsahuje nefunkční tlačítka a fiktivní analytiku.
* Má kompletní testy a dokumentaci.
* Je připravena k řízenému produkčnímu nasazení.

Moje produktová vize je jednoduchá:
Chci otevřít Owner a během několika sekund vědět, jak se daří Jobi, co dělají jednotlivé servisy, jak aplikaci využívají, kdo platí, kdo potřebuje pomoc, kolik Jobi vydělává, co stojí jeho provoz a kde máme další obchodní příležitosti.
Chci nejlepší možnou kombinaci jednoduchosti, funkčnosti, rychlosti, bezpečnosti a prémiového designu.
Pokračuj nyní samostatně ve všech zbývajících etapách. Nezastavuj se zbytečně po jednotlivých krocích. Dodržuj bezpečnostní hranice, dokumentuj rozhodnutí a průběžně ukládej výsledky.
```
