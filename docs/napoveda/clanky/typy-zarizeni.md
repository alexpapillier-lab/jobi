---
id: typy-zarizeni
kategorie: procesy
nazev: Obory, typy zařízení a vlastní pole
shrnuti: Obor servisu přednastaví stavy a typy zařízení. U typu si nastavíte vlastní pole, třeba číslo rámu, chybový kód nebo motohodiny.
obrazovky: [orders, settings:orders_obory, settings:orders_typy_zarizeni, settings:orders_device_options]
pruvodci: []
klicova_slova: [obor, typ zařízení, vlastní pole, číslo rámu, kolo, spotřebič, hodinky, nářadí, parametry, zákazník neví]
overeno: 2026-12-07
---

Při založení servisu vyberete, čím se zabýváte: elektronika, domácí spotřebiče, kola a elektromobilita, nářadí a zahradní technika, hodinky a šperky, nebo něco jiného. Oborů jde vybrat víc najednou. Kdo chce začít úplně od nuly, zvolí **Vlastní nastavení**.


Obor jen přednastaví, nic neomezí. Přidá stavy zakázek (třeba „Čeká na díl“ nebo „Řeší výrobce“), typy zařízení, návrhy úkonů, kontroly po opravě a nabídku stavu zařízení a příslušenství při příjmu. Ceny obor nenastavuje. Všechno jde později změnit.


## Přidání dalšího oboru

Když servis rozšíří služby, přidá vlastník nebo správce další obor v **{{nastaveni:orders_obory}}**. Vyberete obor a které části šablony použít (stavy, typy zařízení, návrhy úkonů, kontroly, nabídka při příjmu). Než cokoli uložíte, uvidíte **náhled**: co přesně přibude a co zůstane beze změny.


Přidání nikdy nic nepřepíše ani nesmaže. Stav, typ zařízení, pole nebo kontrola, které už máte (i přejmenované), zůstanou, jak jsou. Když mezitím nastavení změnil někdo jiný, náhled se načte znovu a potvrdíte ho podle aktuálního stavu.


U použitých šablon je vidět jejich verze. Když jobi šablonu oboru vylepší, objeví se tam upozornění a novou verzi přidáte stejně – zase jen doplní, co chybí.


## Typ zařízení při příjmu

Když má servis typy zařízení, vyberete typ v nové zakázce nad názvem zařízení. Podle typu se:

- nabídnou vlastní pole typu, třeba typ kola, kapacita baterie nebo chybový kód;
- přejmenuje sériové číslo, třeba na **Číslo rámu** nebo **Výrobní číslo**;
- skryje kontrola IMEI a pole pro heslo tam, kde nedávají smysl;
- předvybere kontrola po opravě.

Typ vybírat nemusíte. Zakázka bez typu funguje jako dosud.


Některá pole můžou být povinná. Když zákazník údaj nezná, zaškrtněte **Zákazník neví** a zakázku normálně založíte. Pole se může ukázat jen tehdy, když jiné pole má určitou hodnotu. Například počet motohodin se ukáže jen u benzínového pohonu.


## Vlastní pole

Typy a pole nastavíte v **{{nastaveni:orders_typy_zarizeni}}**. U pole zvolíte název, druh (text, číslo s jednotkou, datum, výběr z možností, ano/ne) a jestli je povinné.


U každého pole zvlášť určíte, kde je vidět: v zákaznickém portálu, na zakázkovém listu a v diagnostickém protokolu. Pole označené jako **citlivé** (kód zámku, interní poznámka) zůstane jen v jobi. Nejde do portálu, na doklady ani do hledání.


Typy ani pole se nemažou, jen archivují. Archivované pole se v nové zakázce nenabízí, ale staré zakázky si údaj ponechají i s názvem a jednotkou, jaké měl v době zápisu. Stejně tak přejmenování pole nezmění, co je na starých zakázkách a dokladech.


V seznamu zakázek najdete zakázku i podle hodnoty vlastního pole, třeba podle čísla rámu. Citlivá pole se nehledají.


Na zakázkový list a protokol se pole tisknou v řádku **Údaje zařízení**. Kdo má v JobiDocs vlastní šablonu, přidá si proměnnou **Údaje zařízení** sám.


## Nabídka stavu a příslušenství

Nabídka stavu zařízení a příslušenství v **{{nastaveni:orders_device_options}}** je společná pro celý servis a všechny počítače. Při příjmu se k ní přidají návrhy z vybraného typu zařízení.
