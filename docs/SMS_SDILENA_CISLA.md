# Bezpečnost sdílených SMS čísel (7. 12. 2026)

Stav: **implementováno ve větvi `sms/sdilena-cisla-navrh`, nic není pushnuté ani nasazené.**
Žádné číslo se nekupuje, produkční konfigurace se nemění, tarifů ani fakturace se netýká.

Rozsah podle zadání z 7. 12. 2026: zatím **jedno stávající české Twilio číslo** sdílené
servisy (výchozí kapacita 20, mění se v Owner panelu). Vyhrazená čísla, placené moduly
čísel ani automatický nákup se neimplementují; další číslo jde přidat do poolu ručně.

Cíl: **žádná zpráva zákazníka nesmí skončit v cizím servisu.** Když nejde určit jediný
správný servis, zpráva se zadrží pro majitele aplikace, nikdy se neodhaduje.

## 1. Výchozí stav před změnou (kód + read-only kontrola produkce)

**Kód**

| Místo | Co dělá | Riziko |
|---|---|---|
| `sms-incoming` → `vyberServis` (`_shared/sms.ts`) | Číslo sdílí víc servisů → vybere servis s nejnovější konverzací s tímto telefonem; jinak s nejnovější zakázkou (posledních 1 000); jinak se zákazníkem v evidenci; **jinak hlavní servis čísla** (`is_pool_primary`) | Odhad, ne vazba. Napíše-li zákazník servisu A, ale naposledy psal B, odpověď dostane B. Neznámý odesílatel vždy skončí u hlavního servisu. |
| `sms-send`, `automations-run` | Posílají z čísla servisu (`service_phone_numbers`, jeden řádek na servis) | Odchozí zpráva nevytváří žádnou vazbu „číslo + zákazník → servis“. |
| `sms-provision` | Spočítá obsazenost čísel a přidá servis k nejplnějšímu s volnou kapacitou; jinak použije +420 číslo z účtu Twilio, které v DB není; **jinak koupí nové – CZ, a když není, US** | Počítání a vložení nejsou pod zámkem: dva souběžné požadavky mohou překročit 20 nebo koupit dvě čísla. Nákup (i zahraničního čísla) bez schválení. |
| `sms-voice` | `maybeSingle()` podle čísla | U sdíleného čísla vrátí víc řádků → chyba → volajícímu „nedostupné“. Neuniká nic, ale přesměrování hovorů na sdíleném čísle nefunguje. |
| STOP/START | V kódu žádné zpracování | Twilio odhlášení řeší sám podle dvojice (naše číslo, zákazník) – viz bod 6. Zpráva „STOP“ se uloží do konverzace podle odhadu výše. |

**Produkce (jen SELECT, 7. 12. 2026)**

- Jedno české číslo, sdílí ho 3 servisy: iSwap Repair Point Praha, MajkaPajka, TEST2. Hlavní je jeden z nich.
- 9 konverzací, 26 zpráv, z toho 15 příchozích. Žádná příchozí zpráva nepřišla do konverzace bez předchozí odchozí.
- **Kolize: 1 telefon zákazníka má konverzaci ve všech třech servisech**, patří k ní 14 z 15 příchozích zpráv. Zpětně nejde určit, kterému servisu byly odpovědi míněné – rozhodovalo pořadí posledních změn konverzací. Podle počtu servisů jde nejspíš o testovací telefon; ověří majitel (telefon tu záměrně neuvádím).
- 4 telefony jsou v evidenci zákazníků u víc než jednoho servisu se sdíleným číslem – potenciální kolize do budoucna.

## 2. Jak to funguje teď

### 2.1 Vazba (číslo Jobi, telefon zákazníka) → servis

- Tabulka `sms_vazby`, primární klíč (číslo, telefon). Vzniká **první odchozí zprávou**
  servisu (`sms_vazba_pro_odeslani`), převodem historie nebo ručně majitelem aplikace
  s povinnou poznámkou, jak bylo ověřeno.
- Vazba se **nikdy nepřepisuje ani nepřevádí** – ani po odpojení či smazání servisu
  (bez cizího klíče). Odpověď na telefon smazaného servisu se zadrží.
- Souběh dvou servisů rozhodne primární klíč: první vyhraje, druhý má kolizi.

### 2.2 Příchozí zpráva (`sms-incoming` → `sms_prijmi`)

1. Ověření podpisu Twilia (HMAC-SHA1, porovnání v konstantním čase). Bez tokenu 503,
   špatný podpis 403 – nic se nezapíše.
2. Idempotence podle `MessageSid` (`sms_webhooky`, atomicky) – opakované doručení se ignoruje.
3. STOP/START (viz 2.5) se zapíše vždy.
4. Je vazba → doručit do konverzace servisu (jméno z jeho kartotéky, připojení k jeho
   poslední zakázce s tím telefonem).
5. Číslo s jediným servisem, který ho kdy měl → doručit tomuto servisu (vazbu vytvoří až jeho odpověď).
6. Jinak **zadržet** v `sms_neprirazene` (důvod `bez_vazby`, `kolize`, `nezname_cislo`,
   `servis_neexistuje`). Při chybě DB se zpráva zkusí zadržet s důvodem `chyba`
   a funkce vrátí 500 (vidět v Twilio logu, chyba 11200). Záložní odhad neexistuje.

Odstraněno: `vyberServis` (poslední konverzace → zakázka → zákazník → hlavní servis `is_pool_primary`).

### 2.3 Odchozí zpráva (`sms-send`, `automations-run`)

Po rezervaci kvóty a před voláním Twilia se volá `sms_vazba_pro_odeslani`:

| Výsledek | Co se stane |
|---|---|
| `ok` | odešle se (nová vazba se vytvoří) |
| `kolize` – telefon má vazbu na jiný servis nebo je v historické kolizi | **neodešle se**, kvóta se uvolní, 409 `kolize_cisla` s obecnou hláškou bez údajů o druhém servisu; pokus se zapíše do `sms_kolize` |
| `odhlaseno` – zákazník poslal STOP | neodešle se, 409 `odhlaseno` |
| chyba DB | neodešle se (fail closed), 503 |

Kolize se kontroluje **před** odhlášením, aby se servis nedozvěděl nic ani o tom,
že si cizí zákazník odhlásil zprávy.

Twilio zprávu jistě odmítl → nová vazba, ze které nic neodešlo, se zruší
(`sms_vazba_zrus_novou`), aby telefon nezůstal blokovaný. Nejistý výsledek
(timeout, 5xx) → vazba zůstává, zpráva mohla odejít. Chyba 21610 → zapíše se odhlášení.

### 2.4 Převod existující historie (`sms_prevod_vazeb`, idempotentní)

- Vazba vznikne jen tam, kde telefonu **skutečně odešla odchozí zpráva** z právě jednoho
  servisu čísla. Samotná existence konverzace nestačí.
- Odchozí zprávy z více servisů → historická kolize, bez vazby (příchozí se zadrží,
  odchozí se zablokují, dokud majitel nerozhodne).
- Zprávy se nepřesouvají ani nemažou.
- Náhled na produkci (jen SELECT, 7. 12. 2026): **2 vazby, 1 kolizní telefon**
  (odchozí z MajkaPajka i TEST2), 5 telefonů jen s příchozími zprávami bez vazby.

### 2.5 STOP/START

Podle Twilia (výchozí zpracování, long code, platí pro dvojici naše číslo + příjemce):
STOP, STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT, REVOKE, OPTOUT → odhlášení;
START, YES, UNSTOP → přihlášení. Celé tělo zprávy, bez ohledu na velikost písmen.
Twilio blokuje sám (chyba 21610); Jobi to zrcadlí v `sms_odhlaseni`, aby se neposílalo
zbytečně a aby **jiné číslo nikdy neobešlo odhlášení** – blokuje se i nové číslo, pokud
zákazník odhlásil číslo, ze kterého mu servis psal.

### 2.6 Pool čísel a kapacita

- `sms_cisla` = pool. Ruční přidání čísla: koupit v Twilio Console (se schválením
  majitele), nastavit SMS webhook na `…/functions/v1/sms-incoming` a
  `insert into public.sms_cisla (twilio_number) values ('+420…');`
  `prijima_nove = false` číslo vyřadí z přidělování nových servisů.
- `sms-provision` už **nic nekupuje** (CZ ani zahraniční) a nesahá na Twilio účet.
  Volá `sms_pridel_cislo` pod zámkem poolu: nejplnější číslo pod kapacitou, jinak 409 `bez_kapacity`.
- Trigger na `service_phone_numbers` drží kapacitu i při zápisu jinou cestou.
- Členové servisu už nesmí `service_phone_numbers` vkládat ani měnit (dřív si mohli
  přes REST přepsat číslo); odpojení (delete) zůstává.
- `sms-voice` (přesměrování hovorů) beze změny – české číslo umí jen SMS.

### 2.7 Owner → SMS čísla Jobi (jen majitel aplikace)

Obsazenost čísel a kapacita (úprava kapacity a hranice upozornění), připojené servisy,
počty vazeb a odhlášení, kolize, zadržené zprávy, spotřeba odchozích/příchozích SMS
po servisech v tomto měsíci, audit.
Telefony jsou maskované a texty zadržených zpráv skryté; každé zobrazení, přiřazení,
odložení i rozhodnutí kolize se zapíše do `sms_owner_audit`. Přiřazení i rozhodnutí
vyžadují poznámku o ověření a nikdy nepřepíšou existující vazbu. Odložená zpráva
zůstává uložená.

Upozornění e-mailem (`alerts-check`, s tlumením): číslo na ≥ 80 % kapacity;
zadržené zprávy nebo kolize čekající na rozhodnutí.

### 2.8 Připraveno na později (neimplementováno)

Vyhrazené číslo = číslo v `sms_cisla` s `prijima_nove = false` přidělené jednomu servisu;
vazby fungují stejně. Placený modul ani nákup nejsou.

## 3. Testy

- `supabase/tests/sms_smerovani.sql` – 67 kontrol: zadržení bez vazby, duplicitní webhook,
  kolize a obecná odpověď, doručení podle vazby, STOP/START a 21610, jiné číslo
  neobejde odhlášení, zrušení vazby po odmítnutí, číslo s jedním servisem, neznámé číslo,
  smazaný servis, převod historie, kapacita a trigger, oprávnění členů, Owner funkce a audit.
- `supabase/tests/soubeh_sms.sh` – souběh: přidělení nad kapacitu, 5 servisů na jeden
  telefon (1 vazba + 4 kolize), 12× stejný MessageSid.
- `src/lib/sms.test.ts` – vazba před odesláním (fail closed), úklid po odmítnutí,
  pojistky ve zdrojácích (žádný odhad v `sms-incoming`, žádný nákup v `sms-provision`,
  vazba před Twiliem v chatu i automatizacích).

## 4. Nasazení (až po schválení)

Pořadí – žádný krok neobnoví nebezpečné směrování:

1. Migrace `20261211100000_sms_bezpecne_smerovani.sql` (převod historie proběhne v ní).
   Starý `sms-incoming` do přepnutí běží jako dosud – nic horšího než dnes.
2. `sms-send` a `automations-run` (začnou zakládat vazby a hlídat kolize).
3. Znovu `select public.sms_prevod_vazeb();` (zachytí odchozí z mezidobí; idempotentní).
4. `sms-incoming` (od teď jen podle vazeb).
5. `sms-provision`, `alerts-check`, pak aplikace (Owner panel).
6. Ověření: testovací SMS z telefonu bez vazby → zadržená v Owner panelu; odpověď
   na zprávu odeslanou z TEST2 → v TEST2.

**Návrat:** starý `sms-incoming` se znovu nenasazuje. Při potížích se nasadí nový
`sms-incoming`, který jen zadržuje (`sms_prijmi` beze změny drží vše bez vazby).
Tabulky se nemažou; historie zůstává.

Volitelně (změna konfigurace Twilia, jen se schválením): k URL webhooku přidat
`#rc=2`, aby Twilio při chybě 5xx doručení zopakoval – idempotence to unese.

## Identifikace odesílatele, STOP a souhlasy (12. 2026)

Číslo patří platformě Jobi (SaaS/ISV), zprávy posílají servisy.

### Text SMS (`rozborSms` v `_shared/sms.ts`, stejná funkce v aplikaci i na serveru)
- **Odesílatel:** zpráva musí servis uvádět jako odesílatele – začínat jeho názvem
  („Servis Novák: …“) nebo jím končit jako podpis (poslední věta/řádek, i „S pozdravem …“
  nebo „- Servis Novák“; pokyn k odhlášení za podpisem nevadí). Název uprostřed věty podpis
  není → doplní se ZA text na nový řádek: „\n- Název“ (LF a spojovník jsou GSM-7, 3 znaky
  navíc). Pořadí: text → podpis → dovětek STOP (na vlastním řádku, vždy úplně poslední).
  Výsledek je stabilní: hotová zpráva projde `rozborSms` znovu beze změny.
- **STOP:** první odchozí zpráva servisu danému telefonu musí obsahovat pokyn k odhlášení
  (STOP jako slovo + „odhlášení“/„nechcete“… ve stejné větě). Jinak se doplní
  „Pro odhlaseni odpovezte STOP.“
- **Délka:** nic se nezkracuje. Nad 1 600 znaků (po doplnění) se zpráva neodešle;
  chat a editor automatizací to ukážou předem a odeslání zablokují.
- **Segmenty:** z výsledného textu – GSM-7 160/153, rozšířené znaky (€ [ ] { } ~ …) po dvou
  septetech a nedělí se mezi díly, Unicode 70/67 jednotek, emoji = 2 jednotky. Chat i editor
  ukazují skutečný počet včetně podpisu a STOP.

### Souhlasy (`sms_souhlasy`, migrace 20261212100000)
- Kniha událostí (jen přidávání): servis, telefon, druh, udělen/odvolán, způsob, přesné znění,
  doklad, kdo, kdy. Platí poslední událost; historie zůstává. Existujícím zákazníkům se nic nevytvořilo.
- **Druhy:** `servisni`, `recenze` a `marketing` – každý jen s předchozím výslovným
  souhlasem (Twilio ho vyžaduje i pro informační SMS; absence odvolání nestačí). Existující
  zákazníci bez záznamu tedy SMS nedostávají, dokud souhlas nezaznamená obsluha nebo ho
  zákazník neudělí. Žádost o recenzi je samostatný druh; bez souhlasu se přeskočí
  (automaticky se NEnahrazuje e-mailem).
  Automatizace „SMS“ má volbu Servisní / Marketing.
- **Získání:** příjem zakázky (nezaškrtnutá políčka pod telefonem ve formuláři nové zakázky
  nebo SMS panel zakázky, doklad = zakázka), elektronický podpis
  zakázkového listu v portálu (zaškrtnutí, doklad = zakázka, čas, IP, prohlížeč), webový
  formulář objednávky (doklad = číslo objednávky, IP, prohlížeč), karta zákazníka (doklad
  = popis, např. podepsaný formulář). API objednávek (`api-orders`) zatím souhlasy nepřijímá.
- **Odeslání:** `sms_smi_poslat` před každou SMS (chat, automatizace, recenze). Jediná výjimka:
  RUČNÍ přímá odpověď z chatu na zprávu, kterou zákazník sám poslal v posledních 24 h (bez
  souhlasu nebo po odvolání v kartě, ne po STOP). Nikdy pro automatizace, recenze ani marketing.
- **Dobrovolnost:** všechna políčka (nová zakázka, portál, webový formulář) jsou nepovinná
  a ve výchozím stavu nezaškrtnutá; podpis ani objednávka na nich nezávisí.
- **STOP/START:** STOP odvolá všechny tři druhy u vázaného servisu; START obnoví jen servisní,
  recenze a marketing ne.

## Doručenky SMS (7. 12. 2026)

**Problém:** do `sms_messages.status` se ukládala jen první odpověď Twilia (vždy
`queued`) a nic ji neměnilo – v produkci bylo všech 18 odchozích SMS `queued`
i po doručení. Servis nevěděl, že zpráva nedorazila.

**Jak to funguje teď**

1. `odesliPresTwilio` (`_shared/sms.ts`) posílá s každou zprávou `StatusCallback`
   – v `sms-send` (chat) i `automations-run` (automatizace). URL skládá
   `urlDorucenek` (`_shared/smsDorucenky.ts`): Edge secret
   `TWILIO_STATUS_CALLBACK_URL`, jinak `${SUPABASE_URL}/functions/v1/sms-status`.
   Lokální adresa (http, `kong`, localhost) se nepředává – Twilio by na ni
   nedosáhlo. Nic se nemění v konfiguraci Twilia ani čísel; callback je
   parametr jednotlivé zprávy.
2. Edge funkce `sms-status` (`verify_jwt = false`) ověří `X-Twilio-Signature`
   sdíleným `_shared/twilioPodpis.ts` (stejný kód teď používá `sms-incoming`),
   bez platného podpisu 403 a nic se nezapíše. Pak zavolá
   `sms_dorucenka(sid, status, chyba_kod)` a odpoví 204.
3. `sms_dorucenka` (migrace `20261218120000_sms_dorucenky.sql`, jen `service_role`):
   - podle `twilio_sid` najde odchozí zprávu a posune stav **jen dopředu**
     (`sms_stav_poradi`: accepted/scheduled 1 < queued 2 < sending 3 < sent 4 <
     delivered/undelivered/failed/canceled 5 < read 6). Pozdní `sent` nepřepíše
     `delivered`, konečné stavy se mezi sebou nepřepisují, opakovaný webhook
     vrátí `beze_zmeny` (idempotence);
   - u nedoručené uloží `chyba_kod` (Twilio ErrorCode, např. 30003 nedostupný
     telefon, 30005 neexistující číslo, 30007 filtr operátora) a `status_zmenen_at`;
   - když řádek zprávy ještě neexistuje (doručenka předběhla zápis – `sms-send`
     zapisuje až po odpovědi Twilia), odloží ji do `sms_dorucenky_cekajici`
     (bez práv pro anon/authenticated, úklid po 7 dnech). Trigger
     `trg_sms_dorucenka_pri_zapisu` ji při insertu převezme. Obě cesty berou
     `pg_advisory_xact_lock` na SID, takže se souběh nemine.
4. Aplikace (`SmsChat.tsx`): pod poslední odchozí zprávou nenápadně
   „Odesláno“ / „✓ Doručeno“ (tooltip s vysvětlením), nedoručená zpráva má vždy
   červený rámeček „Nedoručeno“ s důvodem (`popisStavuSms`). Stav se mění přes
   realtime (UPDATE na `sms_messages`) a po návratu do okna se znovu načte.
   Starší zprávy bez doručenky (`queued`) se ukazují jako „Odesláno“.

**Testy:** `supabase/tests/sms_dorucenky.sql` (pořadí, idempotence, odložení a
převzetí při insertu, práva), `src/lib/smsDorucenky.test.ts` (podpis proti
nezávislému HMAC, kandidáti URL, parsování webhooku, shoda pořadí TS × SQL,
StatusCallback v požadavku na Twilio, popisky).

**Nasazení (až po schválení), pořadí:**

1. Migrace `20261218120000_sms_dorucenky.sql` samostatně (web čte `chyba_kod`).
2. Funkce `sms-status` (musí běžet dřív, než na ni Twilio začne posílat).
3. Funkce `sms-send` a `automations-run` (začnou posílat `StatusCallback`).
   `sms-incoming` jen přešel na sdílený podpis beze změny chování – nasadit
   s nimi, nebo později.
4. Web (zobrazení stavu + nápověda).
5. Ověření: SMS z TEST2 na vlastní telefon → stav `sent` → `delivered`
   (`select status, chyba_kod from sms_messages where twilio_sid = …`, jen čtení);
   v Twilio logu u zprávy bez chyb 11200.

**Návrat:** předchozí `sms-send`/`automations-run` callback neposílají – stav
pak zase zůstane `queued`. Sloupce a funkce migrace nikomu nevadí.

`sms-voice` má vlastní (starší) kontrolu podpisu s porovnáním `===`; převod na
`_shared/twilioPodpis.ts` je samostatná drobná úprava.
