---
id: pobocky-a-zasilky
kategorie: pobocky
nazev: Pobočky a zásilky mezi nimi
shrnuti: Více provozoven v jednom servisu, přepínání poboček, přístup kolegů a zásilky zakázek mezi pobočkami s předávacím protokolem.
obrazovky: [zasilky, settings:service_branches, settings:orders_zasilky]
pruvodci: [nastaveni-pobocky, zasilky, zasilky-prevzit, zasilky-z-detailu]
klicova_slova: [pobočka, provozovna, více poboček, zásilka, přesun, poslat na pobočku, převzít zásilku, předávací protokol, čtečka čárových kódů, sledovací číslo, svoz ppl]
overeno: 2026-12-10
---

## K čemu jsou pobočky

Máte víc provozoven? Každá zakázka patří pobočce. Na doklady jde adresa pobočky, její zkratka je v čísle zakázky a v Zakázkách, Skladu i Statistikách pobočka funguje jako filtr. Pobočka může být i jiná firma s vlastním IČO a bankovním účtem. {{dostupnost:pobocky}}

## Přidání pobočky

V **{{nastaveni:service_branches}}** klikněte na **Přidat pobočku**, napište název a zkratku do čísla zakázky (až tři písmena) a doplňte adresu, telefon, e-mail a otevírací dobu. Tyto údaje jdou na doklady a do portálu zákazníka. Fajfkou nastavíte výchozí pobočku pro nové zakázky. Pokud používáte přepravu PPL, označíte tu i pobočku, kde máte **pravidelný svoz PPL**; zásilky z ní pak v Zásilkách pojedou přes PPL. Pobočky spravuje majitel nebo administrátor.

## Přepínání poboček

V liště nad každou stránkou vyberete, kterou pobočku vidíte, nebo **Všechny pobočky**. Nové zakázky se zakládají na vybranou pobočku. Komu se jaká pobočka zobrazí, nastavíte v článku [Tým, oprávnění a pobočky](/napoveda/tym-a-pobocky).

## Zásilky: zakázky na cestě mezi pobočkami

Přijímáte na jedné pobočce a opravujete na druhé? Místo stavů typu „Posláno do Prahy“ vede jobi zvlášť, kde zařízení fyzicky je. Zásilky zapnete v **{{nastaveni:orders_zasilky}}**.

**Odeslání:** na stránce **Zásilky** klikněte na **+ Nová zásilka**, v okně vyberte, odkud a kam, a klikněte na **Založit zásilku**. Když se k vám vrací zakázky z jiné pobočky, okno je rovnou nabídne. V zásilce vyberte dopravce a doplňte sledovací číslo; u známých dopravců se objeví odkaz **Sledovat u dopravce**. Zakázky přidáte naskenováním štítku čtečkou čárových kódů (nebo napsáním čísla a Enter), případně je zaškrtnete v seznamu zakázek na pobočce. Vytiskněte **protokol**, vložte ho do krabice a klikněte dole na **Odeslat zásilku**. Zakázky se označí „na cestě“, stav opravy zůstává, jak byl. Jednu zakázku pošlete i rovnou z jejího detailu.

**Převzetí:** cílová pobočka vidí příchozí zásilky s číslem u Zásilek v navigaci a v dlaždici nahoře na stránce. Otevře zásilku, naskenuje nebo zaškrtá, co v krabici opravdu je, a klikne dole na **Převzít**. Co chybí, zůstane „na cestě“ se štítkem a dlaždicí, takže se nic neztratí bez povšimnutí.

**Hledání:** pole nad seznamem najde zásilku podle čísla zásilky, čísla zakázky, zákazníka, zařízení nebo sledovacího čísla. Filtry nahoře přepínají koncepty, zásilky na cestě a převzaté, s vybranou pobočkou i směr k nám / od nás.

V detailu zakázky karta **Kde je zakázka** ukazuje, na které pobočce zařízení právě je; číslo zásilky v ní otevře rovnou tu zásilku.

## Další volby přesunů

V **{{nastaveni:orders_zasilky}}** můžete dál zapnout:

- kroky přesunu v postupu zakázky, aby recepce viděla, kde zakázka vázne,
- rychlý filtr **Přesuny** v seznamu zakázek,
- upozornění, když zakázka leží na jiné pobočce zvolený počet dní beze změny,
- v zákaznickém portálu jen informaci „Zařízení je v opravně“ bez názvu pobočky.
