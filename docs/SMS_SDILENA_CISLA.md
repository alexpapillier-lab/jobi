# Bezpečnost sdílených SMS čísel – návrh (7. 12. 2026)

Stav: **jen návrh, nic není změněné ani nasazené.** Žádné číslo se nekupuje,
produkční konfigurace se nemění, ceny, tarify ani fakturace se netýká.
Zachovává se sdílení čísel a výchozí kapacita 20 servisů na číslo
(`SMS_POOL_MAX_SERVICES`).

Cíl: **žádná zpráva zákazníka nesmí skončit v cizím servisu.** Když nejde
určit jediný správný servis, zpráva nepatří nikomu (čeká na ruční přiřazení),
ne „nejpravděpodobnějšímu“.

## 1. Současný stav (kód + read-only kontrola produkce)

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

## 2. Návrh řešení

### 2.1 Trvalá vazba číslo + zákazník → servis (bod 1)

Nová tabulka `sms_vazby`:

```
twilio_number  text      -- naše číslo (E.164)
customer_phone text      -- zákazník (E.164, stejná normalizace jako dnes)
service_id     uuid
stav           text      -- aktivni | kolize | uvolnena
zdroj          text      -- odchozi | prichozi_jednoznacna | rucne | prevod
posledni_at    timestamptz
unique (twilio_number, customer_phone) where stav = 'aktivni'
```

- Vazbu **zakládá první odchozí SMS** servisu S zákazníkovi C z čísla N (`sms-send`, `automations-run`), v téže transakci jako rezervace kvóty (`sms_rezervuj`), pod zámkem `pg_advisory_xact_lock(hash(N, C))`.
- Příchozí SMS na N od C jde **jen** servisu z aktivní vazby. Bez vazby viz 2.4.
- Vazba trvá. Neuvolňuje se časem, protože pozdní odpověď by po uvolnění mohla skončit u jiného servisu. Uvolní ji jen majitel aplikace v Owner panelu, nebo převod na jiné číslo (2.3).
- RLS: servis vidí jen svoje vazby. Cizí vazby nevidí ani v počtech.

### 2.2 Detekce kolize (bod 2)

Servis T chce poslat SMS zákazníkovi C z čísla N, ale (N, C) už patří servisu S:

1. Zpráva z N **neodejde**. Odpověď by šla servisu S.
2. Použije se alternativní číslo (2.3), pokud ho T má nebo smí dostat.
3. Jinak `sms-send` vrátí 409 `kolize_cisla` s textem: „Zákazník už přes sdílené číslo Jobi komunikuje s jiným servisem. Pro SMS tomuto zákazníkovi je potřeba jiné číslo – kontaktujte podporu.“ Servis se nedozví, se kterým servisem.
4. Do `sms_kolize` se zapíše záznam (N, C, S, T, čas) pro Owner panel.

Automatizace se v kolizi zachovají stejně: akce SMS se přeskočí s důvodem `kolize_cisla` a e-mail z téže automatizace odejde dál.

### 2.3 Alternativní číslo (bod 3)

- `service_phone_numbers`: servis smí mít víc řádků. Přibude `typ` (`hlavni` | `zalozni` | `vyhrazene`). Unikátní bude `(service_id, twilio_number)` a jedno `hlavni` na servis. Stávající řádky dostanou `typ = 'hlavni'` beze změny čísla.
- Při kolizi se použije záložní číslo servisu T, které pro C ještě nemá cizí vazbu. Když žádné nemá, přidělí se mu jiné číslo z poolu s kapacitou, a to jen pokud:
  - je to **číslo, které už v Jobi je** (nic se nekupuje),
  - je ze stejné země jako hlavní číslo servisu (CZ),
  - servis má zapnuté „Povolit záložní číslo“ (výchozí: povoleno, servis to vidí v Nastavení → SMS),
  - kapacita čísla se počítá stejně jako u hlavních (2.7).
- Vazba (N2, C) → T vznikne první odchozí zprávou. Zákazník tak vidí, že mu servis T píše z jiného čísla. Pro jistotu se v první zprávě z nového čísla připojí podpis servisu (název je ve zprávě už dnes).
- Produkce má dnes jen jedno číslo, takže alternativa zatím neexistuje a kolize skončí bodem 2.2.3.

### 2.4 Nejednoznačná příchozí zpráva (body 4 a 5)

`vyberServis` se nahradí:

1. Aktivní vazba (N, From) → doručit tomu servisu.
2. Bez vazby: kandidáti jsou servisy na čísle N, které mají From v konverzaci, zakázce nebo kartě zákazníka.
   - **Přesně jeden kandidát** → doručit a založit vazbu se `zdroj = 'prichozi_jednoznacna'`.
   - Nula nebo víc kandidátů → **nedoručit nikomu**.
3. Nedoručená zpráva jde do `sms_neprirazene`: číslo, telefon, text, čas a kandidáti. Vidí ji jen majitel aplikace (Owner → SMS). Ten ji přiřadí servisu, čímž zároveň založí vazbu, nebo ji zahodí. Zákazníkovi se automaticky nic neodpovídá: odpověď by stála peníze a prozradila by, že číslo patří víc servisům.
4. **Fallback na `is_pool_primary` se odstraní.** Sloupec zůstane jen jako informace, kdo číslo koupil.

Kolize, při které existují vazby k víc servisům, nastat nemůže (unikátní index). Pokud by přesto vznikla, třeba ručním zásahem do DB, zpráva jde do `sms_neprirazene`.

### 2.5 Převod existujících dat (body 6 a 7)

Migrace jen přidá, nic nemaže:

- Pro každé (číslo, telefon) s konverzací **v jednom servisu** se založí vazba se `zdroj = 'prevod'`.
- Pro (číslo, telefon) s konverzacemi **ve víc servisech** (dnes 1 případ) se vazba nezaloží. Případ se zapíše do `sms_kolize` se stavem `k_rozhodnuti`. Další příchozí zprávy od tohoto zákazníka půjdou do `sms_neprirazene`, dokud majitel nerozhodne. Odchozí zprávy ze všech tří servisů se zablokují, než rozhodne.
- Konverzace, zprávy, čísla servisů ani nastavení Twilia se nemění. Historie zůstává tam, kde je.
- Pojistka v migraci: počet konverzací a zpráv před a po musí sedět, jinak se migrace zruší.

### 2.6 STOP/START a izolace servisů (bod 8)

- Twilio standardně (Default/Advanced Opt-Out) zpracuje STOP, STOPALL, UNSUBSCRIBE, CANCEL, END a QUIT **pro dvojici (naše číslo, zákazník)**. Další zprávy z čísla N tomu zákazníkovi Twilio odmítne chybou 21610, a to **všem servisům na čísle N**. START, YES a UNSTOP blokaci zruší. Pro naše CZ číslo ověřit v Twilio Console (Messaging → Opt-Out), jen čtením. Z kódu to zjistit nejde.
- Důsledek: odhlášení od jednoho servisu blokuje i ostatní na stejném čísle. Únik obsahu to není, je to omezení sdílení. Plně ho odstraní jen vyhrazené číslo (2.8).
- Návrh:
  - `sms-incoming` pozná klíčová slova a zapíše `sms_odhlaseni(twilio_number, customer_phone, stav, cas)`.
  - Zpráva „STOP“ se doručí jen podle vazby (2.4), nikdy odhadem.
  - `sms-send` zkontroluje odhlášení před rezervací kvóty. Servis dostane „Zákazník si zrušil odběr SMS z tohoto čísla“, segment se nespotřebuje a Twilio se nevolá.
  - Při kolizi s odhlášením se nepoužije záložní číslo. Zákazník odběr zrušil, takže psát mu z jiného čísla by obcházelo jeho vůli.
  - Chyba 21610 z Twilia se mapuje na stejný stav (pojistka, kdyby se slovo nepoznalo).

### 2.7 Souběžné přidělování a kapacita poolu (bod 9)

- Přidělení čísla v SQL funkci `sms_pridel_cislo(service_id)` pod `pg_advisory_xact_lock(hashtext('sms_pool'))`: výběr čísla s kapacitou a vložení proběhne v jedné transakci.
- Trigger na `service_phone_numbers` (insert, změna `active`) pod stejným zámkem odmítne překročení kapacity. Limit bude v tabulce nastavení místo proměnné prostředí, aby databáze i funkce znaly stejné číslo; výchozí 20.
- Nákup nového čísla (pokud bude povolený, 2.9) si nejdřív zapíše „probíhá nákup“ (`sms_nakupy`, unikátně jeden otevřený). Souběžný požadavek pak čeká nebo dostane „číslo se připravuje“, takže nevzniknou dva nákupy.
- Hovory (`sms-voice`): přesměrovat podle vazby (N, From) na `forwarding_number` daného servisu. Bez vazby hláška „nedostupné“ jako dnes.

### 2.8 Vyhrazené číslo – budoucí placený modul (bod 10)

- Nárok `sms_vyhrazene_cislo`, řádek `service_phone_numbers.typ = 'vyhrazene'` s kapacitou 1. Jiný servis se k číslu nepřidá (trigger z 2.7).
- Výhody pro servis: vlastní odhlášení (STOP se týká jen jeho), žádné kolize, stálé číslo na vizitky a web, přesměrování hovorů bez omezení.
- Zřízení **jen schválením majitele** v Owner panelu, nikdy automaticky. Číslo kupuje majitel, nebo funkce po jeho potvrzení.
- Přechod ze sdíleného čísla: vazby servisu na sdíleném čísle zůstanou, takže odpovědi starých konverzací dál chodí. Nové konverzace jdou z vyhrazeného čísla. Zákazníkům se nic hromadně neposílá.
- Cena: náklad Twilia za CZ číslo ověřit v Console (Phone Numbers → cena čísla) před stanovením ceny modulu. Návrh ceny je rozhodnutí majitele, tady se nevymýšlí. Stávající tarify ani ceník se nemění.

### 2.9 Automatický nákup čísel (bod 11)

Dnes: když v poolu ani na účtu Twilio není CZ číslo s kapacitou, `sms-provision` **sám koupí nové – CZ, jinak US**.

Návrh:

- **US (a jakékoli zahraniční) fallback odstranit.** Zahraniční číslo jen ručně po schválení majitele.
- Ani CZ číslo se nekupuje automaticky. Bez kapacity vznikne `sms_nakupy` se stavem `ceka_na_schvaleni`, majitel dostane e-mail a servis vidí „Telefonní číslo se připravuje, ozveme se“. Majitel nákup potvrdí v Owner panelu: funkce koupí CZ číslo a nastaví webhooky.
- Přepínač `sms_auto_nakup_cz` (výchozí vypnuto) pro případ, že majitel bude chtít automatický nákup CZ čísel zpět. US nikdy.
- Proměnné prostředí a nastavení Twilia se tímhle návrhem nemění. Mění se jen kód funkce.

## 3. Rozsah změn

| Část | Změna |
|---|---|
| Migrace | `sms_vazby`, `sms_kolize`, `sms_neprirazene`, `sms_odhlaseni`, `sms_nakupy`, nastavení poolu; `service_phone_numbers.typ` a změna unikátnosti; funkce `sms_pridel_cislo`, `sms_vazba_pro_odeslani`, `sms_smerovani_prichozi`; trigger kapacity; převod dat (2.5); RLS a `trg_brana_zapisu` u nových tabulek se `service_id` (MIGRATIONS_SAFETY.md, bod 5) |
| `_shared/sms.ts` | `vyberServis` → `smerujPrichozi` (vazba / jednoznačný kandidát / nepřiřazeno), klíčová slova STOP/START, mapování chyby 21610 |
| `sms-incoming` | směrování podle vazby, nepřiřazené zprávy, odhlášení |
| `sms-send`, `automations-run` | vazba a kolize před rezervací kvóty, záložní číslo, kontrola odhlášení |
| `sms-provision` | přidělení přes `sms_pridel_cislo`, bez US fallbacku, nákup jen po schválení |
| `sms-voice` | přesměrování podle vazby |
| Aplikace | chyba „kolize“ a „odhlášeno“ v SMS a v detailu zakázky; Nastavení → SMS: přepínač záložního čísla; Owner → SMS: nepřiřazené zprávy, kolize, žádosti o nákup čísla |
| Starší klienti | dostanou z `sms-send` chybu 409 nebo 403 s textem. Zobrazí ji jako dnes jiné chyby odeslání, žádná nová RPC není povinná. |

Odhad: 2–3 dny práce včetně testů. Tarifů ani větve `tarify/doplnky` se nedotýká.

## 4. Testovací scénáře

Lokální DB (SQL testy) a testy `_shared/sms.ts` (vitest, mock Twilia). Proti produkci nic.

1. **Jeden servis na čísle:** odchozí založí vazbu, příchozí jde jemu, nic do nepřiřazených.
2. **Dva servisy, různí zákazníci:** odpovědi jdou každá svému servisu bez ohledu na pořadí posledních změn.
3. **Kolize:** S píše C z N, pak T chce psát C. Bez záložního čísla vrátí 409, nic neodejde, kvóta T se nespotřebuje a vznikne `sms_kolize`. Další odpověď C jde jen S.
4. **Kolize se záložním číslem:** T má záložní N2. Zpráva odejde z N2 a vznikne vazba (N2, C) → T. Odpověď na N jde S, na N2 jde T.
5. **Záložní číslo zakázané** servisem T: chová se jako 3.
6. **Neznámý odesílatel** na sdíleném čísle: nikdo ho nemá, zpráva je v `sms_neprirazene`, žádný servis ji nevidí (RLS) a nic se neodpovídá.
7. **Odesílatel známý dvěma servisům bez vazby:** nepřiřazeno. **Známý jednomu:** doručí se a vznikne vazba `prichozi_jednoznacna`.
8. **Hlavní servis čísla** nedostane nic, co mu nepatří (regrese fallbacku).
9. **Převod dat:** konverzace jednoho servisu dají vazbu. Kolizní případ (3 servisy) vazbu nedostane, jde do `k_rozhodnuti`, příchozí od něj do nepřiřazených. Počty konverzací a zpráv se nezmění.
10. **Ruční přiřazení majitelem:** zpráva přejde do konverzace vybraného servisu, vznikne vazba a další zprávy jdou rovnou.
11. **STOP:** zapíše odhlášení. Odeslání z kteréhokoli servisu na N tomuto zákazníkovi vrátí „odhlášeno“ bez volání Twilia a bez spotřeby. Záložní číslo se nepoužije. **START** to zruší. Chyba 21610 z mocku Twilia vede na stejný stav.
12. **Izolace STOP:** „STOP“ od zákazníka s vazbou na S se uloží jen u S. Bez vazby jde do nepřiřazených.
13. **Souběh přidělení:** 25 souběžných `sms_pridel_cislo` na pool s kapacitou 20 nevloží víc než 20 a zbytek dostane „čeká na číslo“ (stejný postup jako `soubeh_kvot.sh`).
14. **Souběh vazby:** dva servisy současně první SMS témuž zákazníkovi z N. Vznikne právě jedna vazba, druhý dostane kolizi.
15. **Nákup:** pool plný. Nic se nekoupí, vznikne žádost `ceka_na_schvaleni`. US se nikdy nezkouší (mock Twilia ověří, že nepadl dotaz na `AvailablePhoneNumbers/US`).
16. **Kapacita při ručním vložení** 21. servisu do čísla (trigger) neprojde.
17. **Hovor** na sdílené číslo od zákazníka s vazbou se přesměruje na číslo jeho servisu. Bez vazby zazní hláška.
18. **Starší klient:** 409 a 403 z `sms-send` zobrazí jako chybu odeslání. Zpráva se neopakuje donekonečna (fronta odeslání ji bere jako trvalou chybu).
19. **Vyhrazené číslo:** k číslu `vyhrazene` se další servis nepřidá. Odhlášení na něm neovlivní sdílené číslo.

## 5. Nasazení (až po schválení)

1. Migrace na lokální DB a testy 1–19. Generálka migrace na produkci v transakci s `rollback` (jako u tarifů), kontrola počtů.
2. Rozhodnutí majitele o kolizním telefonu (bod 1) – komu patří, případně nic (zůstane nepřiřazený).
3. `db push`, nasazení `sms-incoming`, `sms-send`, `automations-run`, `sms-provision`, `sms-voice` najednou. Přechodně funguje i stará verze `sms-incoming` (vazby nečte, ale nic nepoškodí).
4. Ověření: testovací SMS z testovacího telefonu majitele na sdílené číslo, ne zákazníkům.
5. Rollback: funkce z `main`, tabulky zůstanou (nic se nemaže), `vyberServis` se vrátí.
