---
id: zakaznicky-portal
kategorie: portal
nazev: Co zákazník vidí v portálu
shrnuti: Odkaz na stav zakázky bez přihlášení: stav, termín, cena, nabídka ke schválení, fotky, podpis převzetí, souhlasy se SMS a QR platba.
obrazovky: [orders, settings:orders_detail, settings:service_contact]
pruvodci: [detail-zakazky, nastaveni-detail]
klicova_slova: [portál, zákaznický portál, odkaz pro zákazníka, stav opravy, sledování zakázky, podpis, qr kód, platba předem]
overeno: 2026-12-07
---

Zákaznický portál je stránka jedné zakázky, kterou zákazník otevře z odkazu v telefonu – bez instalace, registrace a hesla. Pro servis to znamená méně telefonátů „Jak to vypadá s mým telefonem?“ a zákazník má všechno na jednom místě.

## Co v portálu je

- **stav zakázky** a kdy byla přijata,
- **předpokládané dokončení**, dokud zakázka není hotová,
- zařízení a požadovaná oprava,
- způsob předání do servisu a vrácení zákazníkovi,
- cena opravy, případně **cenová nabídka ke schválení**,
- **fotky** z příjmu a z diagnostiky,
- **QR kód** pro platbu předem, pokud máte v **{{nastaveni:service_contact}}** vyplněný bankovní účet,
- kontakt na servis.

Telefon a e-mail zákazníka, IMEI, kód zámku, interní diagnostiku, nákupní ceny dílů ani jméno technika portál neukazuje, takže odkaz nic citlivého neprozradí, ani když ho zákazník někomu přepošle.

## Jak zákazníkovi poslat odkaz

Odkaz najdete v detailu zakázky v kartě **Zákaznický portál**. Pošlete ho SMS přímo z jobi, zkopírujete do e-mailu, nebo ho posílá automatizace sama, třeba při změně stavu. Jak na to, popisuje [Stavy zakázek a automatizace](/napoveda/stavy-a-automatizace).

## Podpis převzetí a souhlasy se SMS

Zákazník se v portálu může podepsat prstem nebo myší a potvrdit převzetí zařízení do opravy podle příjmového protokolu. Hodí se, když zařízení přijímáte bez papíru nebo poštou.

Spolu s podpisem může zaškrtnout souhlas se servisními SMS, s žádostí o hodnocení a s obchodními sděleními. Políčka jsou nepovinná a nic není předvyplněné. Souhlas se zapíše k zákazníkovi, viz [SMS zákazníkům](/napoveda/sms).

## Cenová nabídka

Když diagnostika ukáže, že oprava bude jiná nebo dražší, pošlete zákazníkovi nabídku a on ji v portálu schválí nebo zamítne. Postup popisuje [Cenová nabídka a zákaznický portál](/napoveda/nabidka-a-portal).

## Když portál nechcete používat

Kartu Zákaznický portál v detailu zakázky můžete skrýt v **{{nastaveni:orders_detail}}**.

## Zákazníkovi se odkaz neotevře

Zákazník uvidí „Odkaz není platný nebo vypršel“, když odkaz není celý (často se usekne při kopírování), když je zakázka smazaná v koši nebo když byly údaje zákazníka anonymizované. Pošlete mu odkaz znovu z detailu zakázky.
