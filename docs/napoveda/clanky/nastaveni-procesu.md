---
id: nastaveni-procesu
kategorie: procesy
nazev: Přizpůsobení zakázek vašemu provozu
shrnuti: Povinná pole, sekce detailu, technik, slevy, hodinová práce, kontrola po opravě, náhradní zařízení, záruka a koš smazaných zakázek.
obrazovky: [settings:orders_required_fields, settings:orders_detail, settings:orders_slevy, settings:orders_prace, settings:orders_kontrola, settings:orders_nahradni, settings:orders_reklamace, settings:orders_device_options, settings:orders_handoff_options, settings:orders_deleted]
pruvodci: [nastaveni-povinna-pole, nastaveni-detail, nastaveni-slevy, nastaveni-prace, nastaveni-kontrola, nastaveni-nahradni, nastaveni-reklamace, nastaveni-statusy]
klicova_slova: [nastavení zakázek, historie zápůjček, kdo půjčil, povinné pole, technik, sleva, hodinová sazba, stopky, kontrolní seznam, zápůjčka, náhradní telefon, vrácení zápůjčky, záruka, koš, obnovit zakázku]
overeno: 2026-12-09
---

Jobi funguje hned po založení, ale každý servis pracuje trochu jinak. Většinu věcí níže najdete v Nastavení v části **Průběh zakázky**, ceny (slevy, hodinová práce) v části **Ceny** a náhradní zařízení v **Doplňkových službách**. Ke každé položce je v aplikaci průvodce „Ukázat, jak“. Co máte nastavené a co ještě chybí, ukáže první stránka Nastavení **Začínáme**.

## Povinná pole

V **{{nastaveni:orders_required_fields}}** určíte, bez čeho nejde zakázku uložit. Typicky telefon zákazníka, abyste se mu vždy dovolali. Platí pro novou zakázku i úpravu.

## Detail zakázky a přidělování technika

V **{{nastaveni:orders_detail}}** schováte sekce detailu, které nepoužíváte, takže je detail kratší pro všechny v servisu. Data ve vypnutých sekcích zůstávají a sekce jde kdykoli zapnout zpátky.

Zapnete-li **Technika**, objeví se v detailu karta s tlačítkem „Přidělit mně“, v přehledu zakázek skupina Moje a na kartě zakázky jméno technika. Každý tak hned vidí, co má na stole.

## Stavy zařízení, příslušenství a způsob předání

V **{{nastaveni:orders_device_options}}** si připravíte seznamy stavů zařízení (například poškrábaný displej) a příslušenství (nabíječka, obal). Při příjmu je pak jen zaškrtáte a na zakázkovém listu je černé na bílém, v jakém stavu zařízení přišlo.

V **{{nastaveni:orders_handoff_options}}** nastavíte způsoby převzetí a vrácení zařízení, třeba osobně, poštou nebo kurýrem. Zákazník je vidí i v portálu.

## Slevy na jedno kliknutí

Slevy, které dáváte často (stálý zákazník, dlouhé čekání), si uložíte v **{{nastaveni:orders_slevy}}** v procentech nebo v korunách. V detailu zakázky se u ceny oprav ukážou jako tlačítka. Ruční zadání slevy zůstává.

## Hodinová práce a stopky

Opravu bez pevné ceny účtujete jako hodiny × sazba. V **{{nastaveni:orders_prace}}** nastavíte výchozí hodinovou sazbu a můžete zapnout **stopky**: technik na zakázce spustí a zastaví práci a naměřený čas se přidá jako práce, zaokrouhlený nahoru na zvolený krok. Odpracovaný čas se promítne i do výkonu techniků ve Statistikách.

## Kontrola po opravě

V **{{nastaveni:orders_kontrola}}** připravíte kontrolní seznamy, co technik ověří před předáním (displej, nabíjení, kamera…). Šablona se v zakázce vybere sama podle názvu zařízení a výsledek jde do protokolu. Méně reklamací typu „po opravě nefunguje kamera“ a doklad, že při předání fungovala.

## Náhradní zařízení

Půjčujete zákazníkům telefon na dobu opravy? V **{{nastaveni:orders_nahradni}}** si vedete seznam zápůjčních zařízení s kaucí. V zakázce pak zařízení vyberete, vyplní se smlouva o zápůjčce a je vidět, u koho právě je.

V seznamu vidíte u každého zařízení název, sériové číslo, pobočku a jestli je **Půjčeno**, nebo **Volné**. Klikem na zařízení otevřete jeho detail. Je v něm aktuální stav (v jaké zakázce zařízení je, komu a od kdy, s odkazem na zakázku), úprava údajů a **historie zápůjček**: každá zakázka, kde bylo zařízení půjčené, se zákazníkem, datem půjčení a vrácení, kaucí a tím, kdo zařízení půjčil a kdo ho převzal zpět. Pod tím je historie zařízení (kdo ho přidal a přesouval mezi pobočkami). U starších zápůjček se nezaznamenávalo, kdo je půjčil a převzal, proto je tam pomlčka. Zařízení smažete v detailu tlačítkem **Smazat zařízení**.

Vrací vám zákazník náhradní zařízení vždy při vyzvednutí opravy? Zapněte tam **Při vydání zakázky označit náhradní zařízení jako vrácené**. Jakmile zakázku přepnete do koncového stavu vydání, doplní se u zapůjčeného zařízení dnešní datum vrácení. Platí to i pro hromadnou změnu stavu, pokladnu a automatizace. Storno ani vrácení bez opravy zařízení nevrátí a ručně zadané datum vrácení zůstane. Výchozí je vypnuto.

## Záruka na opravu a reklamace

V **{{nastaveni:orders_reklamace}}** nastavíte délku záruky zvlášť pro spotřebitele a pro firmy (zákazníky s IČO). Při vydání se na zakázku zapíše „Záruka na opravu do …“ podle nejdelší záruky z provedených oprav. Když zákazník přijde reklamovat, jobi hned ukáže, jestli je oprava v záruce, a po záruce nabídne placenou opravu. Oprava v ceníku může mít vlastní délku záruky.

Stejná délka se tiskne na záruční list a na výdejku reklamace. V úpravě dokumentů se nenastavuje; když si tam ale napíšete délku do vlastního textu, vytiskne se váš text.

## Stavy zakázek

Stavy a automatické zprávy zákazníkům popisuje článek [Stavy zakázek a automatizace](/napoveda/stavy-a-automatizace).

## Smazaná zakázka

Smazaná zakázka nezmizí hned. Najdete ji v **{{nastaveni:orders_deleted}}** (Nastavení, část Pokročilé) a odtud ji obnovíte. Smazat a obnovit zakázku může jen ten, kdo k tomu má oprávnění.
