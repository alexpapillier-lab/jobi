---
id: ucetnictvi-a-api
kategorie: api-a-ucetnictvi
nazev: Napojení na iDoklad, Fakturoid a vlastní systémy
shrnuti: Odeslání faktur do iDokladu a Fakturoidu, veřejný ceník a sklad pro váš web, zápis přes token a oznámení o změnách.
obrazovky: [invoices, settings:service_billing, settings:service_api]
pruvodci: [faktury, nastaveni-api, objednavky-z-webu]
klicova_slova: [idoklad, fakturoid, účetnictví, účetní, api, token, webhook, napojení, integrace, e-shop, pokladna]
overeno: 2026-12-07
---

## iDoklad a Fakturoid

Účetnictví vedete v iDokladu nebo ve Fakturoidu? Faktury vystavené v jobi tam nemusíte přepisovat. {{dostupnost:ucetni}}

V **{{nastaveni:service_billing}}** v části **Propojení s fakturační aplikací** vložíte přístupové údaje z účetní aplikace a kliknete na **Uložit a ověřit**. Jobi hned vyzkouší, že spojení funguje. Kde údaje najdete a ve kterém jejich tarifu je napojení dostupné, popisuje nápověda iDokladu a Fakturoidu. Propojení nastavuje majitel nebo administrátor.

Potom v detailu faktury jedním kliknutím pošlete fakturu i s odběratelem a položkami. Jobi si pamatuje, které faktury už odešly, takže se doklad nezaloží dvakrát. Propojit můžete i obě služby, tlačítko se pak v detailu faktury ukáže u každé. Zálohové faktury a dobropisy se neodesílají. Více o fakturách v článku [Faktury a účetnictví](/napoveda/faktury).

## Ceník a sklad na vašem webu

Jobi umí vystavit váš **ceník oprav** a **dostupnost dílů** pro vlastní web nebo e-shop, takže ceny udržujete jen na jednom místě. Čtení je veřejné a bez přihlášení. Adresy a ukázky pro webaře najdete v **{{nastaveni:service_api}}**.

Co se zveřejní, máte pod kontrolou:

- náklady na opravu (vaše marže) se ven nikdy nedostanou,
- u každé značky, kategorie, modelu i opravy jde určit, jestli se posílá ven; skrytá značka skryje i všechno pod sebou,
- u skladu vyberete, jestli web uvidí jen **Skladem / není skladem** (doporučeno), **přesná čísla**, nebo nic.

Ve stejné sekci vidíte, kolik dotazů za poslední týden přišlo.

## Upozornění na změnu ceníku

Statický web se sám nedozví, že jste zdražili. Do pole **Upozornění na změnu** zadáte adresu, kterou jobi zavolá po každé úpravě ceníku nebo skladu. Typicky je to odkaz, který spustí přegenerování vašeho webu. Tlačítkem **Poslat zkušební** si to vyzkoušíte.

## Zápis přes token

Udržuje sklad nebo ceník jiný systém, třeba pokladna nebo e-shop? S **tokenem** může zakládat, upravovat a mazat produkty i opravy a zakládat a přejmenovávat značky, kategorie a modely. Mazání značek, kategorií a modelů zůstává v aplikaci, aby se omylem neodnesl celý katalog. {{dostupnost:api}}

Token vydává majitel nebo administrátor. Ukáže se jen jednou, hned po vytvoření, takže si ho rovnou uložte. Každý token jde kdykoli odvolat.

## Objednávky z webu zpět do jobi

Formulář „Pošlete nám zařízení“ na vašem webu zakládá objednávky, které uvidíte v Zakázkách nahoře v **Příchozích objednávkách**. Když chcete, aby se váš web dozvěděl, co se se zakázkou děje, nastavíte ve stejné sekci **webhook**. Postup je v článku [Online rezervace, Jobi Web, import dat a API](/napoveda/import-a-api).
