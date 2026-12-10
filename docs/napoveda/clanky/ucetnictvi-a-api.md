---
id: ucetnictvi-a-api
kategorie: api-a-ucetnictvi
nazev: Napojení na iDoklad, Fakturoid a vlastní systémy
shrnuti: Odeslání faktur do iDokladu a Fakturoidu, faktury vystavené z e-shopu přes API, veřejný ceník a sklad pro váš web, zápis přes token a oznámení o změnách.
obrazovky: [invoices, settings:service_billing, settings:service_api]
pruvodci: [faktury, nastaveni-api, objednavky-z-webu]
klicova_slova: [idoklad, fakturoid, účetnictví, účetní, api, token, webhook, napojení, integrace, e-shop, pokladna, faktura z e-shopu, api faktury, pdf faktury]
overeno: 2026-12-10
---

## iDoklad a Fakturoid

Účetnictví vedete v iDokladu nebo ve Fakturoidu? Faktury vystavené v jobi tam nemusíte přepisovat. {{dostupnost:ucetni}}

V **{{nastaveni:service_billing}}** v části **Propojení s fakturační aplikací** vložíte přístupové údaje z účetní aplikace a kliknete na **Uložit a ověřit**. Jobi hned vyzkouší, že spojení funguje. Kde údaje najdete a ve kterém jejich tarifu je napojení dostupné, popisuje nápověda iDokladu a Fakturoidu. Propojení nastavuje majitel nebo administrátor.

Potom v detailu faktury jedním kliknutím pošlete fakturu i s odběratelem a položkami. Jobi si pamatuje, které faktury už odešly, takže se doklad nezaloží dvakrát. Propojit můžete i obě služby, tlačítko se pak v detailu faktury ukáže u každé. Zálohové faktury a dobropisy se neodesílají. Více o fakturách v článku [Faktury a účetnictví](/napoveda/faktury).

## Ceník a sklad na vašem webu

Jobi umí vystavit váš **ceník oprav** a **dostupnost dílů** pro vlastní web nebo e-shop, takže ceny udržujete jen na jednom místě. Čtení je veřejné a bez přihlášení. Kód pro vložení na web najdete v **{{nastaveni:service_api}}** na záložce **Na váš web**, adresy a ukázky pro webaře na záložce **Napojení programů**.

Co se zveřejní, máte pod kontrolou:

- náklady na opravu (vaše marže) se ven nikdy nedostanou,
- u každé značky, kategorie, modelu i opravy jde určit, jestli se posílá ven; skrytá značka skryje i všechno pod sebou,
- u skladu vyberete, jestli web uvidí jen **Skladem / není skladem** (doporučeno), **přesná čísla**, nebo nic.

Na záložce Napojení programů vidíte, kolik dotazů za poslední týden přišlo.

## Upozornění na váš web

Statický web se sám nedozví, že jste zdražili ani že se změnil stav zakázky. V **{{nastaveni:service_api}}** na záložce **Upozornění** zadáte jednu adresu vašeho webu a zaškrtnete, o čem se má dozvědět: změna ceníku nebo skladu, objednávky a zakázky, faktury. Pro změnu ceníku to bývá odkaz, který spustí přegenerování webu. {{dostupnost:api}}

Jobi na adresu pošle zprávu podepsanou tajným klíčem, nedoručenou zkusí znovu a v seznamu **Poslední doručení** vidíte, co odešlo. Tlačítkem **Poslat zkušební upozornění** si adresu vyzkoušíte.

## Zápis přes token

Udržuje sklad nebo ceník jiný systém, třeba pokladna nebo e-shop? S **tokenem** může zakládat, upravovat a mazat produkty i opravy a zakládat a přejmenovávat značky, kategorie a modely. Mazání značek, kategorií a modelů zůstává v aplikaci, aby se omylem neodnesl celý katalog. {{dostupnost:api}}

Token vydává majitel nebo administrátor v {{nastaveni:service_api}} na záložce **Napojení programů**. Ukáže se jen jednou, hned po vytvoření, takže si ho rovnou uložte. Každý token jde kdykoli odvolat.

## Faktury přes API

Prodáváte přes e-shop nebo vlastní web a fakturujete v jobi? Váš systém může fakturu v jobi **vystavit sám**, přečíst faktury pro účetnictví, stáhnout PDF a označit fakturu jako zaplacenou nebo ji stornovat. Potřebujete API a modul Fakturace. {{dostupnost:api}}

Faktura z API dostane číslo z vaší řady, údaje firmy, bankovní účet, QR platbu i stejnou šablonu jako faktura vystavená v aplikaci. V přehledu faktur ji najdete mezi ostatními a v detailu je u ní **Vznikla: přes API** s číslem objednávky z e-shopu. Zákazníkovi jobi nic samo neposílá – fakturu mu pošle váš e-shop, nebo ji odešlete tlačítkem Odeslat e-mailem.

V **{{nastaveni:service_api}}** na záložce **Napojení programů** v části **Faktury přes API**:

- vydáte token se zaškrtnutým **Vystavovat faktury a měnit jejich stav** (pro účetní program stačí **Číst faktury a stahovat PDF**),
- zvolíte, co se s fakturou stane, když program neřekne jinak: **Uložit jako koncept** (doporučeno – zkontrolujete ji a vystavíte v jobi), nebo **Rovnou vystavit**,
- zkopírujete ukázku pro programátora a odkaz na dokumentaci.

Jedna objednávka z e-shopu nikdy nedostane dvě faktury, ani když se požadavek kvůli výpadku sítě pošle znovu. Zaplacenou fakturu nejde přes API stornovat; vystavte k ní dobropis. Když chcete, aby se váš web dozvěděl o vystavení, zaplacení nebo stornu faktury, zaškrtněte tyto události na záložce **Upozornění**.

## Objednávky z webu zpět do jobi

Formulář „Pošlete nám zařízení“ na vašem webu zakládá objednávky, které uvidíte v Zakázkách nahoře v **Příchozích objednávkách**. Když chcete, aby se váš web dozvěděl, co se se zakázkou děje, nastavíte v {{nastaveni:service_api}} na záložce **Upozornění**. Postup je v článku [Online rezervace, Jobi Web, import dat a API](/napoveda/import-a-api).
