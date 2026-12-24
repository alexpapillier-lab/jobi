---
id: nejcastejsi-problemy
kategorie: problemy
nazev: Když něco nejde – nejčastější problémy
shrnuti: Zapomenuté heslo, aplikace se nepřipojí, chybějící stránka nebo zakázky, neodeslaná SMS, tisk, smazaná zakázka, ukázková data a jak nahlásit chybu.
obrazovky: [settings:about_help, settings:appearance_modules, settings:orders_deleted, settings:service_subscription, settings:profile_me]
pruvodci: []
klicova_slova: [nejde, nefunguje, chyba, problém, heslo, zapomenuté heslo, pin, přepnutí účtu, dvoufázové ověření, 2fa, ověřovací aplikace, kód z aplikace, nevidím, chybí, nahlásit chybu, podpora, ukázková data, připojení, cloud není dostupný, offline, internet, oznámení od jobi, proužek, údržba, novinka]
overeno: 2026-12-24
---

## Zapomněl jsem heslo

Na přihlašovací obrazovce klikněte na **Zapomněl jsem heslo** a zadejte e-mail, kterým se přihlašujete. Přijde vám kód, se kterým si nastavíte nové heslo.

Na sdíleném počítači to jde i z přepínače účtů: u **Přihlásit se heslem** klikněte na **Zapomněl jsem heslo**, opište kód z e-mailu, nastavte nové heslo a přihlaste se jím.

Když PIN po delší pauze počítače nejde ověřit, aplikace se nejdřív sama znovu připojí. Kdyby to nestačilo, napíše, ať se přihlásíte heslem.


Nové heslo musí mít alespoň 8 znaků. Starší kratší heslo platí dál, dokud si ho nezměníte.

## Dvoufázové ověření

Dvoufázové ověření chrání účet, i kdyby někdo zjistil vaše heslo. Zapnete ho v **{{nastaveni:profile_me}}** v části **Přihlášení a zabezpečení**: klikněte na **Zapnout**, naskenujte QR kód ověřovací aplikací v telefonu (Google Authenticator, Microsoft Authenticator, 1Password, Hesla v iPhonu…) a opište šestimístný kód. Od té doby po hesle (i po přihlášení přes Google) zadáváte i kód z aplikace. Kód se mění každých 30 sekund.

Na ostatních počítačích a telefonech, kde jste přihlášení, si jobi po zapnutí kód vyžádá také. Dokud ho tam nezadáte, data se v nich nenačtou ani neuloží. Kód hlídá i server, takže samotné heslo k datům nestačí ani mimo aplikaci.

Doporučujeme přidat i **záložní zařízení** (druhý telefon, tablet nebo správce hesel). Když o telefon přijdete, přihlásíte se kódem ze zálohy. Bez zálohy napište z e-mailu svého účtu na info@appjobi.com. Po ověření totožnosti vám ověření vypneme. Obnova hesla dvoufázové ověření nevypíná.

Zařízení odeberete tamtéž tlačítkem **Odebrat**. Když odeberete poslední, dvoufázové ověření se vypne a přihlášení bude chtít zase jen heslo.

## Nahoře v aplikaci je proužek Oznámení od Jobi

Tímhle proužkem vám dáváme vědět o novinkách, plánované údržbě nebo důležité změně v Jobi. Najednou se ukážou nejvýš dvě oznámení a každé zmizí samo po skončení období, kdy má být vidět. Když ho už nepotřebujete, zavřete ho křížkem vpravo. Zavření si pamatuje jen tohle zařízení a prohlížeč, na jiném počítači ho uvidíte znovu. Má-li oznámení odkaz **Více informací**, otevře se v novém okně s podrobnostmi.
## Červená hláška nezmizí

To je záměr: hláška o chybě zůstane, dokud ji nezavřete, abyste ji nepřehlédli. Zavřete ji křížkem, kliknutím nebo klávesou **Esc**. Potvrzení jako „Uloženo“ zmizí samo za pár vteřin. Najednou jsou vidět nejvýš tři hlášky; když jich přijde víc, ostatní se rozbalí tlačítkem **+ další · zobrazit**.

## Aplikace se nepřipojí ke cloudu

Když se jobi po spuštění nemůže spojit s cloudem, ukáže po pár vteřinách **Trvá to déle než obvykle** a tlačítko **Zkusit znovu**. Když se cloud neozve ani pak, objeví se **Cloud není dostupný** s důvodem a odpočtem dalšího pokusu. Jobi to zkouší samo dál, nejdřív po pár vteřinách, později jednou za minutu. Jakmile se spojení vrátí, aplikace se načte sama. Zkontrolujte internet, nebo klikněte na **Zkusit znovu**.

## Nevidím stránku nebo tlačítko, které má kolega

Bývá to jedno ze tří:

- **Oprávnění.** Člen týmu vidí jen to, co mu majitel nebo administrátor povolil, třeba Statistiky nebo Pokladnu. Viz [Tým, oprávnění a pobočky](/napoveda/tym-a-pobocky).
- **Tarif.** Některé části patří k vyššímu tarifu nebo doplňku. Co máte, vidí majitel v **{{nastaveni:service_subscription}}**, viz [Předplatné, tarify a doplňky](/napoveda/predplatne).
- **Vypnutý modul.** Faktury jde vypnout v **{{nastaveni:appearance_modules}}**, pokud fakturujete jinde. Pak zmizí i tlačítko „Vystavit fakturu“ u zakázek.

## Nevidím některé zakázky

Podívejte se do lišty nahoře, jestli nemáte vybranou jen jednu pobočku místo **Všech poboček**, a jestli v Zakázkách není zapnutý filtr. Člen týmu omezený na některé pobočky zakázky ostatních poboček nevidí. Viz [Pobočky a zásilky mezi nimi](/napoveda/pobocky-a-zasilky).

## Smazal jsem zakázku omylem

Smazaná zakázka je v **{{nastaveni:orders_deleted}}** a odtud ji obnovíte.

## Zákazníkovi nepřišla SMS

Nejčastější důvod je, že zákazník k té zprávě nedal souhlas, nebo poslal STOP. Jobi mu pak SMS nepošle. Zkontrolujte také, jestli máte SMS zapnuté a nevyčerpaný limit. Vše popisuje článek [SMS zákazníkům](/napoveda/sms).

## Tisk nefunguje, jak má

Bez doplňku JobiDocs jobi tiskne přes tiskový dialog prohlížeče. Tisk bez dialogu a automatický tisk na příjmu potřebují JobiDocs. Viz [Tisk dokumentů a JobiDocs](/napoveda/tisk-dokumentu).

## Zákazníkovi se neotevře odkaz na zakázku

Viz [Co zákazník vidí v portálu](/napoveda/zakaznicky-portal#zakaznikovi-se-odkaz-neotevre).

## Jak se zbavit ukázkových dat

Ukázkové zakázky, ceník a díly smažete v **{{nastaveni:about_help}}** tlačítkem **Smazat ukázková data**. Vaše vlastní zakázky a zákazníci zůstanou.

## Nic z toho nepomohlo

V **{{nastaveni:about_help}}** popište v části **Nahlásit chybu**, co jste dělali a co se stalo. K hlášení se automaticky přiloží verze aplikace a technické údaje o posledních chybách, takže nic nemusíte dohledávat. Odpovíme na váš e-mail. Můžete také napsat na info@appjobi.com.
