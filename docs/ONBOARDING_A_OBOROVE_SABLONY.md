# Onboarding a oborové šablony Jobi: analýza, návrh a implementační plán

Stav: **schváleno majitelem 7. 12. 2026** s upřesněními v oddílu 15. Implementuje se po
etapách E0 → E5, každá v samostatném PR. E0 (izolace ukázkových dat) je v PR #64.
Větev dokumentu: `onboarding/oborove-sablony`.

**Vztah k PR #53** (`docs/ONBOARDING_OBORY.md`, větev `onboarding/obory-navrh`): tento
dokument na PR #53 **navazuje a rozšiřuje ho**. Přebírá jeho audit registrace, princip
„šablona = běžná data a nastavení, existujícím servisům se nic nemění“ a rozhodnutí
nepředvyplňovat ceník s cenami. Liší se ve třech bodech, které je potřeba rozhodnout
(oddíl 15):

1. **Více oborů najednou.** PR #53 má jeden `services.obor`, tady je seznam oborů v
   `service_settings.config.obory` bez nového sloupce.
2. **Kočárky** podle zadání zatím vynecháváme a přidáváme **Hodinky a šperky** a
   **Vlastní nastavení**.
3. **Typy zařízení s vlastními poli.** PR #53 mění jen popisky příjmu (`config.prijemPole`),
   tady přibývají typy zařízení s vlastními poli (oddíl 8), protože bez nich kola,
   spotřebiče a hodinky neevidují, co potřebují.

Doporučení: PR #53 nemergovat samostatně a po schválení ho zavřít s odkazem sem.
Plán F1–F3 z PR #53 odpovídá etapám E1–E3 níže.

Značení zdrojů: **[ověřeno]** znamená, že jsem informaci přečetl na oficiálním webu nebo
v dokumentaci výrobce (odkaz u ní). **[recenze]** pochází z agregátorů recenzí.
**[předpoklad]** je odhad z oborové praxe, který je potřeba potvrdit u skutečných servisů.

---

## Obsah

1. Analýza konkurence se zdroji
2. Potřeby oborů
3. Porovnání s Jobi (cílený audit)
4. Matice funkcí a šablon
5. Návrh registrace
6. Návrh UI onboardingu a prvního spuštění
7. Obsah každé šablony
8. Zhodnocení datového modelu
9. Nové funkce podle priorit
10. Potřebné DB a aplikační změny
11. Implementační plán po etapách
12. Testovací scénáře
13. Rizika a omezení
14. Které obory oslovovat dnes a které potřebují vývoj
15. Otázky k rozhodnutí
16. Manažerské shrnutí

---

## 1. Analýza konkurence

### 1.1 Nejdůležitější zjištění

**SerwisOS (Polsko) dělá přesně to, co chceme my, a je to dnes nejbližší vzor.** [ověřeno,
https://serwisos.pl/en/industries a podstránky oborů]

- 11 oborů. Při založení servisu průvodce podle oboru nahraje typy zařízení, pole zařízení,
  ceník se *navrženými* cenami a časy, příjmový seznam příslušenství, názvy v menu a sadu
  zapnutých modulů. Vše jde později změnit.
- Konkrétně uvádí:
  - **Kola**: typy Kolo (11 polí) a Elektrokolo (21 polí). Pole jsou typ kola, velikost rámu
    a kola, pohon, počet převodů, brzdy, odpružení, vidlice a číslo rámu, u e-kola baterie
    a firmware. Ceník má 56 úkonů. Příjem eviduje nosič, blatníky, světla, cyklocomputer
    a košík.
  - **Spotřebiče**: typy Velké spotřebiče (13 polí), Kávovar, Malé spotřebiče a TV. Pole
    jsou PNC (Electrolux/AEG/Zanussi), E-Nr/FD (Bosch/Siemens), chybový kód, datum nákupu,
    prodejce a krytí (záruka). Typy zakázek rozlišují dílnu, výjezd a posudek, servis má
    adresu instalace a fakturaci výrobci.
  - **Zahrada a nářadí**: typy Zahradní technika (12 polí) a Nářadí (7 polí). Pole jsou
    pohon, bateriová platforma, motohodiny, datum nákupu a prodejce. Příjem eviduje lištu
    a řetěz, kryt, baterie, nabíječku, kufr a koš. Zakázky dělí na opravu, pravidelný
    (předsezónní) servis a záruku výrobce.
  - **Hodinky a šperky**: typy Hodinky (12 polí), Šperk (9 polí) a Hodiny. Pole jsou
    strojek, kalibr, pouzdro, sklíčko, vodotěsnost, šroubovací korunka, kov, ryzost,
    hmotnost, kameny a deklarovaná hodnota. Výměna baterie má „rychlou zakázku“.
  - **Ostatní**: vlastní typy zařízení a pole.
- Má registr zařízení s historií oprav podle sériového čísla a časovou osu stavů (kdo
  a kdy).
- Kromě toho nabízí „Reminders and campaigns“, „Loaner devices“ a „Storage and deposit“
  (PRO), SMS má zatím ve stavu „coming soon“.
- **Poučení pro Jobi:** obor má měnit *data* (typy, pole, seznamy, ceník), ne kód.
  Navržené ceny u SerwisOS jsou „your price“, takže je stejně musí servis přepsat. Tím se
  potvrzuje rozhodnutí z PR #53 ceny nepředvyplňovat.

**Orderry**: formuláře zakázek předkonfiguruje podle „activity type“ zvoleného při
registraci, umí až 250 vlastních polí a různé typy zakázek s vlastním formulářem
(notebook, lednice, cartridge). [ověřeno, help.orderry.com, články 9148773 a 9148785]
Varování z jejich dokumentace: **smazání pole ho odstraní ze všech existujících zakázek.**
Jobi musí pole jen skrývat (archivovat), nikdy nesmí mazat hodnoty.

**RepairShopr**: má vlastní pole zakázek s typy. Uživatelé dlouhodobě žádají pole podle
typu zakázky a výběr, která pole jdou do PDF a e-mailů. [ověřeno jako feature requesty,
feedback.repairshopr.com] Ukazuje se tu, že plochý seznam polí pro všechny zakázky nestačí.
Pole musí patřit k typu zařízení.

**RepairDesk** (elektronika): hodnocení 4,7 na Capterře. Opakovaná výtka je, že první
nastavení je náročné a „ponechané na zákazníkovi“ bez průvodce, a začátečníci se těžko
učí. [recenze, capterra.com/p/146659, g2.com] Přesně tady je příležitost pro Jobi.

**MyRepair**: Jobi ho prošlo v září 2026 (`docs/ROADMAP.md`, oddíl „Inspirace
z MyRepair“). Má přes 50 položek menu, což je pro malý servis zahlcující. Jobi má držet
jednoduchost.

### 1.2 Oborová řešení

| Řešení | Obor | Co dělá (zdroj) | Poučení |
|---|---|---|---|
| **Bikebook Workshop** (UK) | kola, mobilita | Kanban „Booked in / Working on / Waiting for approval / Waiting for parts / Bike ready“ s vlastními názvy stavů. Online rezervace se zálohou a kapacitou mechaniků. **Schválení práce navíc s fotkou a cenou jedním klepnutím**, SMS a e-mail při změně stavu, víc kol na jedné zakázce, katalogy dodavatelů. Stojí 50 GBP/měs. a nabízí 28 dní zdarma. [ověřeno, bikebook.co.uk/workshop] Připomínky servisu jsou podle jejich starších stránek „coming soon“ a podle novějších hotové. [ověřeno, nejednotné] | Jobi to všechno kromě kapacity rezervací už má: stavy, nabídku se schválením, SMS a portál. Pro kola chybí jen pole a připomínky. |
| **Cykloon** (SK/CZ) | kola | Zakázky, klienti, **evidence kol**, ceník úkonů, plánování na mechaniky a pracovní kalendář, sklad, dodavatelé, reporty a 100 SMS měsíčně. Stojí 1 199 Kč/měs. do 5 účtů a dává 30 dní zdarma. Nabízí školení a migraci. [ověřeno, cykloon.com/cs] | Kolo je samostatná entita. Jobi je obsahem srovnatelné a dražší jen u velmi malých servisů. |
| **Chytrý Servis** (CZ) | kola + univerzálně | Od roku 2011 má 83 servisů. Cílí na kola, zahradu, zlatnictví, elektroniku, hodinky a motocykly. Má sklad, pokladnu, reklamace, SMS a e-mail, online booking a „registraci produktů“. Postup popisuje jako „registrace → nastavte servis → přijměte opravu“. Free tarif má 15 oprav, placené jsou za 239–799 Kč/měs. [ověřeno, chytryservis.cz] | Nejlevnější český konkurent pro malé dílny. Jobi nemá soupeřit cenou, ale tím, že servis bez zaškolení běží hned. |
| **Timoty** (CZ) | výjezdový servis (klima, kotle, kávovary…) | Plánování výjezdů, evidence zařízení s QR kódem, **historie zařízení**, vlastní formuláře a PDF protokoly s podpisem na displeji, **hlídání termínů u zařízení (záruka, další servis)**, **hledání firem v ARES**. Dává 7 dní zdarma. [ověřeno, timoty.cz/servis] | Jiný segment, protože jde o technika v terénu. Ukazuje ale hodnotu evidence zařízení s termíny a ARES. Pro spotřebiče s výjezdy je to konkurent. |
| **Jewel360** (US) | šperky | Pokladna se zakázkami. Zakázka má termín, stav, přiřazení zlatníkovi, fotky a SMS „hotovo“. Umí víc zakázek v jedné transakci a marži služeb. [ověřeno, jewel360.com/custom-work-and-repairs] | Zlatnictví je hlavně obchod s prodejem. Zakázky jsou doplněk pokladny. |
| **JewelIntake** (Android, AU) | šperky, hodinky | Jedna zakázka může mít **víc kusů**. Každý kus má popis, požadovanou práci, stav a rozměry, volitelně materiál, kameny a hodnotu. Hodinky mají značku, model a sériové číslo či referenci. Fotky mají **kategorie** (od zákazníka, při převzetí, poškození, dílna, hotovo, výdej). Nabídka se položkuje po kusech. **Převzetí kusu je oddělené od schválení nabídky** a má podpis. Tiskne štítky 62 × 30 mm. Online schválení nemá. [ověřeno, jewelintake.app/features] | Fotky stavu při převzetí a podpis jsou u šperků zásadní kvůli odpovědnosti za cenný předmět. Jobi umí fotky i podpis v portálu a chybí mu jen pole (materiál, hmotnost, hodnota). |
| **Rossware ServiceDesk** (US) | spotřebiče | Příjem hovorů, plánování a dispečink techniků, sklad, nabídky, faktury. Běží na Windows. [ověřeno sekundárně přes agregátor s citací rossware.com] | Spotřebiče v USA jsou hlavně výjezdy. V ČR je běžný i příjem do dílny. [předpoklad] |
| **Money S3, modul Servis** (CZ) | univerzálně (i zahradní technika) | Evidence servisovaného předmětu a historie oprav k výrobku. [ověřeno, money.cz/produkty/…/servis] | Česká dílna zahradní techniky často používá účetní systém nebo papír. [předpoklad] Specializovaný SaaS pro nářadí a zahradu jsem v ČR nenašel. |
| **Anolla** | zahradní služby | Plánování týmů a strojů na mapě. [ověřeno, anolla.com] | Jde o údržbu zahrad, ne o dílnu. Není relevantní. |

**Výchozí seznam ze zadání, který jsem neověřil:** RepairShopr a Orderry mám jen
z dokumentace (viz výše). MyRepair vychází z roadmapy. Rossware jsem ověřil jen
sekundárně. Videa a screenshoty z aplikací jsem neprocházel, abych šetřil kredity.
Přesnost tvrzení u nich odpovídá jejich webům.

### 1.3 Opakované stížnosti a příležitosti pro Jobi

| Stížnost u konkurence | Zdroj | Příležitost pro Jobi |
|---|---|---|
| Složité první nastavení bez průvodce | RepairDesk [recenze] | Výběr oboru, průvodci a checklist. Jobi má průvodce už dnes. |
| Zahlcující menu a příliš mnoho modulů | MyRepair (ROADMAP) | Obor nic nevypíná, jen předvyplní. Menu zůstane stejné. |
| Smazání pole smaže data | Orderry [ověřeno v dokumentaci] | Pole se jen archivují a hodnoty zůstanou. |
| Vlastní pole nejdou omezit podle typu zakázky ani na tisk | RepairShopr [ověřeno, feature requesty] | Pole patří k typu zařízení a u každého jde zapnout „na doklad“. |
| Platba za uživatele | MyRepair, Cykloon (do 5 účtů) | Jobi Business a Enterprise nemají limit uživatelů. Starter je omezený (viz `docs/TARIFY_VYNUCOVANI.md`). |
| Online schválení nabídky chybí | JewelIntake [ověřeno] | Jobi ho má v portálu. |

---

## 2. Potřeby oborů (každodenní provoz)

Shrnutí z webů konkurence [ověřeno, viz oddíl 1] doplněné oborovou praxí
[předpoklad – k ověření rozhovorem se 2–3 servisy z každého oboru].

### Elektronika a IT
- **Příjem:** zákazník přijde s telefonem nebo notebookem, obvykle bez rezervace. Servis
  eviduje IMEI nebo SN, heslo či kód (nebo odmítnutí ho dát), Find My a FRP, stav displeje
  a krytu, kontakt s kapalinou, příslušenství a souhlas se ztrátou dat.
- **Diagnostika:** funkční test (displej, dotyk, kamery, nabíjení, sítě, biometrie).
- **Nabídka:** často se dělá hned na místě. U poškození vodou se diagnostika platí
  a nabídka se schvaluje.
- **Stavy:** Přijato → Diagnostika → Čeká na schválení → Čeká na díl → Oprava → Testování
  → Připraveno → Vydáno.
- **Díly:** displeje, baterie, konektory a kvalita dílů (originál, OEM, kopie).
- **Záruka:** zákonná záruka na opravu a reklamace dílu. Záruční oprava výrobce
  (autorizace) je u malých servisů vzácná.
- **Komunikace:** SMS „hotovo“.
- **Pravidelný servis:** žádný.

### Domácí spotřebiče
- **Příjem:** rozlišuje se dílna (malé spotřebiče, kávovary) a výjezd (pračky, myčky,
  lednice). Servis eviduje výrobní a typové číslo (PNC, E-Nr), chybový kód, datum nákupu,
  prodejce a doklad. Při výjezdu potřebuje adresu instalace.
- **Záruka:** **záruční oprava se fakturuje výrobci nebo prodejci** (plátce není
  zákazník). [ověřeno, SerwisOS „manufacturer billing“]
- **Kontrola po opravě:** funkční zkouška a test elektrické bezpečnosti (revize spotřebiče
  po opravě [předpoklad, norma ČSN 33 1610]).
- **Stavy** navíc: Objednán výjezd a Čeká na díl od výrobce (díly bývají týdny).
- **Kávovary:** pravidelné odvápnění a servis (připomínka).

### Jízdní kola a elektromobilita
- **Rezervace:** silná sezónnost. Na jaře servisy rezervují termíny dopředu a kapacita
  mechaniků se plánuje. [ověřeno, Bikebook, Cykloon]
- **Příjem:** eviduje číslo rámu, značku a model, typ a velikost, u e-kola motor
  a baterii (SN, kapacitu) a příslušenství (světla, nosič, computer).
- **Diagnostika:** prohlídka (brzdy, řazení, řetěz a jeho natažení, kola, ložiska,
  vidlice, utažení).
- **Práce navíc:** během servisu se najde opotřebený díl a práce navíc se schvaluje
  telefonem nebo fotkou. [ověřeno, Bikebook]
- **Ceník:** paušální servisní balíčky (základní, rozšířený, kompletní).
- **Kolo a historie:** jedno kolo se vrací každý rok, proto je důležitá jeho historie
  a připomínka servisu.
- **Více kol:** jeden zákazník často přiveze víc kol najednou (rodina).

### Nářadí a zahradní technika
- **Sezónnost:** předsezónní servis sekaček na jaře a pil na podzim. [ověřeno, SerwisOS]
- **Příjem:** eviduje výrobce, model, SN, pohon (benzín, aku, síť), motohodiny,
  bateriovou platformu, datum nákupu a záruku. Záruční opravy jdou přes výrobce
  (Husqvarna, Stihl a podobně). [předpoklad]
- **Příslušenství:** lišta, řetěz, kryt, baterie, nabíječka, kufr a koš.
- **Kontrola po opravě:** zkouška chodu a bezpečnostních prvků (brzda řetězu, vypínač,
  kryty) a u síťového nářadí elektrická bezpečnost.
- **Uskladnění:** stroje často čekají na vyzvednutí týdny, což vyžaduje upomínku
  a případně skladné (Jobi má upomínky na vyzvednutí podle ROADMAP).

### Hodinky a šperky
- **Rychlé zakázky:** převládá výměna baterie a zkrácení řemínku, často na počkání.
  [ověřeno, SerwisOS „batteries while you wait“]
- **Příjem:** eviduje typ, značku, model, referenci a SN, materiál, ryzost, hmotnost,
  kameny, deklarovanou hodnotu, popis stavu a **fotky při převzetí** (odpovědnost za cenný
  předmět). [ověřeno, JewelIntake, SerwisOS] U hodinek také strojek a kalibr
  a vodotěsnost.
- **Zakázková výroba:** přání zákazníka, nákres a záloha.
- **Externí servis:** část zakázek jde do servisního centra značky (stav „Odesláno do
  servisu výrobce“).
- **Výdej:** podpis a ověření totožnosti u cenných kusů. [předpoklad]

### Ostatní (univerzální)
- Drony, hudební nástroje, foto, tiskárny, obuv a podobně. Stačí obecné stavy, volný
  popis, SN, fotky, nabídka a vlastní pole.

---

## 3. Porovnání s Jobi (cílený audit)

Audit vychází z kódu větve `main` (commit a4a95c0) a z `docs/ROADMAP.md`. Podrobný audit
registrace je v PR #53 a tady se neopakuje.

### 3.1 Co Jobi umí pro všechny obory (a nový zákazník to často neobjeví)

| Funkce | Kde v Jobi | Objeví ji nový zákazník? |
|---|---|---|
| Cenová nabídka se schválením v portálu | `QuoteBuilder.tsx`, portál | ne, bez průvodce |
| Zákaznický portál (stav, fotky, podpis, QR platba) | `portal-ticket`, `PortalCard.tsx` | ne |
| Fotky z příjmu přes QR z mobilu | `capture-*`, `CaptureQrModal.tsx` | ne |
| Kontrola po opravě (šablony podle názvu zařízení) | `kontrolniSeznamy.ts`, `tickets.test_checklist` | jen u telefonu a notebooku |
| Historie zařízení podle SN | `zarizeniHistorie.ts` | ano, při příjmu |
| Záruční / pozáruční oprava, datum nákupu, doklad | `tickets.warranty_claim`, `purchase_date`, `purchase_proof` | ano |
| Záruka na opravu a reklamace | `warranty_until`, `warranty_claims` | částečně |
| Zápůjčka náhradního zařízení se smlouvou | `tickets.loaner`, `ZapujckaKarta.tsx` | ne |
| Automatizace (SMS a e-mail podle stavu, upomínka vyzvednutí, žádost o recenzi) | `automation_rules`, `automations-run` | ne |
| Online rezervace na web | `public-booking` | ne |
| Kalendář, termín dokončení, přiřazení technika, stopky | `Calendar`, `expected_completion_at`, `assigned_to` | částečně |
| Sklad, objednávky u dodavatelů, rezervace dílu na zakázku | `inventory_*` | ne |
| Hodinová práce, slevy, faktury, pokladna | | částečně |
| Import zákazníků, zakázek a ceníku z CSV | `MigraceSettings.tsx` | ne |
| Stránka Dnes (po termínu, k převzetí, čeká na díl) | `Dnes.tsx` | ne, výchozí je Zakázky |
| Více zařízení na jedné zakázce při příjmu | `NovaZakazkaZarizeni.tsx` (vznikne zakázka pro každé) | ano |

**Závěr:** z hlediska *funkcí* Jobi pokrývá většinu potřeb všech pěti oborů. Chybí hlavně
**oborová data** (pole, seznamy, stavy, kontroly) a **odstranění elektronických popisků
natvrdo v kódu**.

### 3.2 Co je dnes laděné na elektroniku

- Příjem (`NovaZakazkaZarizeni.tsx`) má natvrdo „IMEI / SN“, „Heslo / kód“, „Zkontrolovat
  IMEI“, placeholdery „Výměna displeje, výměna baterie“, „Nabíječka, pouzdro“ a „Rozbitý
  displej“ a souhrn „IMEI, heslo, stav…“.
- Find My je jen u Apple, což je v pořádku (zobrazí se podle značky).
- Kontrolní seznamy mají výchozí šablony Telefon/tablet, Počítač a Obecná.
- Ukázková data obsahují „Ukázka (Apple)“, iPhony a displeje a **zakládají se samy při
  prvním otevření** (`config.demo_auto`).
- Katalog zařízení je hierarchie značka → kategorie → model → oprava (s povinnou cenou).
  To funguje i pro kola („Trek → Horská → Marlin 7“) a spotřebiče, jen se u nich málokdy
  vyplatí evidovat modely, protože servis pracuje s paušálními úkony.
- `deviceOptions` (stav a příslušenství) jsou v `localStorage`, ne v configu servisu.
  Přednastavení by tedy platilo jen na jednom počítači. **To je nutné opravit před
  šablonami** (oddíl 10).

### 3.3 Co Jobi nemá

- Vlastní pole zařízení a zakázky (žádný `custom_fields`).
- Typ zařízení jako samostatný údaj (dnes jen název, značka a model).
- Evidenci zařízení zákazníka mimo zakázky (historie se skládá podle SN ze zakázek).
- Připomínku pravidelného servisu.
- ARES (doplnění firmy podle IČO). Dnes se nepoužívá nikde.
- Výjezdy (adresa zásahu, trasa) a fakturaci záruky výrobci jako plátci.

### 3.4 Zásadní riziko: ukázková data

Ukázkové zakázky jsou **skutečné řádky v `tickets`** (stopa v `config.demo_data`). Kromě
onboardingu je nic nevylučuje:

- **Statistiky, limity tarifu a exporty** je počítají.
- **Automatizace** (`automations-run`) se spouští při změně stavu. Když zákazník zkusí
  přepnout ukázkovou zakázku do „Připraveno“, pravidlo SMS se může pokusit poslat zprávu
  na **„+420 777 123 456“, což je reálně vypadající číslo**. Spotřebuje to kvótu SMS
  a může to oslovit cizího člověka.
- Ukázkové díly jsou ve skladu a v inventuře.

Podle zadání ukázková data nesmí ovlivnit nic skutečného. **Oprava je P0 a předchází
šablonám** (oddíl 9, E0).

---

## 4. Matice funkcí a šablon

Kategorie: **A** Jobi už podporuje · **B** přes existující nastavení · **C** stačí
oborová šablona · **D** drobná úprava · **E** větší nová funkcionalita · **X** teď není
relevantní.

Obory: EL elektronika · SP spotřebiče · KO kola · NA nářadí a zahrada · HŠ hodinky
a šperky · vše = všechny.

| Funkce | Obor | Konkurence | Jobi dnes | Chybějící část | Kat. | Priorita |
|---|---|---|---|---|---|---|
| Výběr oboru při založení a přednastavení | vše | SerwisOS, Orderry | nic (PR #53 navrhuje) | výběr oborů a aplikace šablony | D | P0 |
| Ukázková data izolovaná od ostrých | vše | SerwisOS (demo zvlášť) | reálné řádky | příznak `ukazka` a filtry | D | P0 |
| Oborové stavy (Čeká na díl, Čeká na schválení, Výjezd…) | vše | Bikebook, SerwisOS | ruční nastavení | obsah šablony | C | P0 |
| Typy zařízení s vlastními poli | vše | SerwisOS, Orderry | ne | `config.typyZarizeni` a `tickets.device_fields` | E (malá) | P0 |
| Příjem bez natvrdo IMEI a hesla | vše kromě EL | SerwisOS | natvrdo | popisky z typu zařízení | D | P0 |
| Seznam stavu a příslušenství při příjmu | vše | SerwisOS | `deviceOptions` jen lokálně | přesun do configu a obsah šablony | D a C | P0 |
| Kontrola po opravě podle oboru | vše | Timoty (formuláře) | ano, 3 šablony | obsah šablony a vazba na typ | C | P0 |
| Diagnostika podle osnovy | vše | | volný text | předvyplnění osnovou | D | P1 |
| Typy úkonů bez cen (našeptávač) | vše | SerwisOS (s cenami) | ceník s povinnou cenou | `config.typyUkonu` | D | P1 |
| SN a historie zařízení | vše | SerwisOS, Timoty, Cykloon | ano (podle SN) | popisek „Číslo rámu“ apod. | A a C | – |
| IMEI s kontrolou Luhn, Find My | EL | SerwisOS | ano | – | A | – |
| Nabídka a online schválení | vše | Bikebook, SerwisOS | ano | jen objevitelnost | A | – |
| Fotky z příjmu | vše, hlavně HŠ | JewelIntake | ano | kategorie fotek | A | P2 |
| Podpis při převzetí a výdeji | vše, hlavně HŠ | JewelIntake, Timoty | podpis v portálu, `intake_consent` | – | A | – |
| Záruční a pozáruční oprava, datum nákupu | EL, SP, NA | SerwisOS | ano | – | A | – |
| Plátce záruky = výrobce nebo prodejce | SP, NA | SerwisOS | ne (fakturuje se zákazníkovi, firma jde) | firma jako plátce (`firmy` existují) | B | P2 |
| Zakázkový list, diagnostický protokol, záruční list | vše | všichni | ano (JobiDocs a web) | proměnná vlastních polí | D | P0 |
| SMS a e-mail šablony a automatizace | vše | všichni | ano | oborové texty (vypnuté) | C | P1 |
| Upomínka vyzvednutí | vše, hlavně NA | SerwisOS (storage) | ano | – | A | – |
| Připomínka pravidelného servisu | KO, NA, SP (kávovary) | SerwisOS PRO, Timoty, Bikebook | ne | datum dalšího servisu, souhlas a plánovač | D a E | P1 |
| Evidence zařízení zákazníka (nezávislá na zakázce) | KO, NA, SP | SerwisOS, Timoty, Cykloon | historie podle SN | tabulka `zarizeni` | E | P2 |
| Online rezervace | KO, NA | Bikebook, Cykloon | ano | kapacita na mechanika | A a E | P2 |
| Plánování techniků, kalendář | vše | Cykloon, Bikebook | termín, přiřazení, kalendář | vytížení | A | P3 |
| Výjezdy (adresa zásahu, trasa) | SP | Rossware, Timoty | ne | – | E | P3 |
| Více kusů na jedné zakázce (šperky) | HŠ | JewelIntake | víc zakázek z jednoho příjmu | – | B | – |
| Deklarovaná hodnota, materiál, hmotnost | HŠ | SerwisOS, JewelIntake | ne | vlastní pole (šablona) | C | P0 pro HŠ |
| Odeslání do servisu výrobce | HŠ, SP, NA | SerwisOS | stav a poznámka | stav v šabloně | C | P1 |
| ARES podle IČO | vše | Timoty | ne | edge proxy na ARES | D | P1 |
| Názvy menu podle oboru („Kola“ místo „Zařízení“) | vše | SerwisOS | ne | – | X | P3 |
| Pokladna a prodej | HŠ, KO | Jewel360, Chytrý Servis | ano (pokladna) | – | A | – |
| QR štítek na zařízení | NA, SP | Timoty | tisk štítku (JobiDocs) | – | A | – |
| Motohodiny, odpracované hodiny stroje | NA | SerwisOS | ne | vlastní pole (číslo) | C | P0 pro NA |
| Elektrická revize po opravě | SP, NA | [předpoklad] | ne | kontrolní seznam a protokol | C | P1 |

---

## 5. Návrh registrace

### 5.1 Dnes

Dnešní registrace (detail v PR #53, `Login.tsx`, `FirstServiceSetup.tsx`, edge funkce
`service-create`):

1. Na `/servis/?registrace=1` se zadá e-mail, heslo a nepovinný kód pozvánky.
2. Ve „Založte si servis“ je jediné pole s názvem.
3. `service-create` založí servis, členství owner, 30denní zkušební nároky
   a `companyData.name`.
4. Při prvním načtení se vytvoří 7 obecných stavů.
5. Automaticky se založí ukázková data (Apple).
6. Na Zakázkách se zobrazí karta „První kroky“: firma, zkratka, kontakt, JobiDocs nebo
   vzhled dokumentů, první zakázka a kolega.

Silné stránky: registrace je krátká a zkušební období začne hned. Slabé stránky: aplikace
je nastavená na elektroniku, IČO a adresu je nutné přepsat ručně a ukázková data jsou
ostrá.

### 5.2 Navrhovaná nejkratší cesta

Kroky ze zadání slučuji do **dvou obrazovek a jednoho volitelného kroku**:

**Obrazovka 1 – Účet** (dnešní, beze změny): e-mail a heslo. Pozvaný člověk jde rovnou do
servisu a obor nevybírá.

**Obrazovka 2 – Váš servis** (rozšířený `FirstServiceSetup`):

```
Váš servis
┌───────────────────────────────────────────────┐
│ Název servisu  [ Cykloservis Novák        ]   │
│ IČO (nepovinné)[ 12345678 ] [Doplnit z ARES]  │
│   → Novák Jan, Hlavní 12, Plzeň  ✓ použít     │
│                                               │
│ Co opravujete? (můžete vybrat víc)            │
│ [📱 Elektronika a IT] [🧺 Domácí spotřebiče]   │
│ [🚲 Kola a elektromobilita] [🪚 Nářadí a zahrada]│
│ [⌚ Hodinky a šperky] [🧰 Něco jiného]          │
│ Nastavit sám, bez přednastavení ›             │
│                                               │
│ Podle oboru přednastavíme stavy, údaje při     │
│ příjmu a kontroly. Nic se tím neomezí a vše    │
│ změníte v Nastavení.                          │
│                    [ Založit servis a začít ] │
└───────────────────────────────────────────────┘
```

Pravidla obrazovky:

- **Obor je povinný výběr**, ale „Něco jiného“ (univerzální) a „Nastavit sám“ (bez
  přednastavení) jsou rovnocenné volby. Nic není předvybrané.
  - Rozhodnutí k potvrzení: alternativa je výchozí „Něco jiného“.
- Ikony se vezmou z `components/icons.tsx`, a když tam chybí, doplní se ve stejném
  stylu. Emoji ve skice jsou jen zástupné.
- Odkaz z oborové stránky webu (`?obor=kola`) předvybere obor (PR #53).
- **ARES:** po zadání 8 číslic a kliknutí na „Doplnit z ARES“ se načte název, adresa
  a DIČ a ukáže se náhled. Uloží se jen po „použít“. Při nedostupnosti ARES se zobrazí
  tichá hláška „ARES teď neodpovídá, údaje doplníte později“ a pokračuje se.
  - ARES je veřejná a bezplatná služba státu (REST API ARES), takže se nejedná
    o placenou závislost.
  - Volání musí jít přes edge funkci (CORS) s limitem požadavků.
- **První pobočka:** nevzniká jako samostatný krok. Adresa z ARES se uloží do
  `companyData`, kterou dnes čte dokument i portál. Pobočky jsou placený modul `branches`
  a kdo ho nemá, pobočku nepotřebuje. Kdo ho má, má výchozí pobočku podle dnešní logiky.
- **Logo, telefon, e-mail a zkratka** se tu nevyplňují a zůstávají jako kroky „Prvních
  kroků“ (dnes už existují).
- **Pozvání kolegů** zůstává jako volitelný krok checklistu.
- **Zkušební období:** beze změny. `service-create` dál nastaví 30 dní a nic z oboru
  nemění tarif, nároky ani ceny.

**Po založení** aplikace otevře rovnou **Novou zakázku** s nápovědou „Zkuste přijmout
první zakázku – třeba vlastní kolo“. Zavřením se pokračuje na Zakázky s checklistem.

Kroky 1–9 ze zadání se zobrazí takto:

| Krok | Kde |
|---|---|
| účet | obrazovka 1 |
| obory | obrazovka 2 |
| základní údaje | obrazovka 2 (název) |
| ARES | obrazovka 2 (nepovinné) |
| pobočka | automaticky, viz výše |
| logo | checklist (volitelné) |
| přednastavení | automaticky při založení |
| první zakázka | otevře se sama |
| pozvání | checklist (volitelné) |

---

## 6. Návrh UI onboardingu a prvního spuštění

Zachovává se současný vizuální styl (karty, `var(--…)` proměnné, ikony z `icons.tsx`).
Žádný redesign.

### 6.1 Karta „První kroky“ (existuje, upravit)

Dnešní `OnboardingChecklist` je skrytelný (`config.onboarding_hidden`) a neblokuje práci.
To je správně a zůstane to tak. Úpravy:

1. **Pořadí podle hodnoty:**
   1. Založte první zakázku
   2. Pošlete zákazníkovi odkaz na stav zakázky (portál)
   3. Vyplňte údaje firmy (předvyplněné z ARES)
   4. Nahrajte logo (volitelné)
   5. Vyzkoušejte cenovou nabídku (volitelné)
   6. Nastavte tisk dokumentů
   7. Pozvěte kolegu (volitelné)
2. **Oborový krok** „Doplňte typy úkonů a ceny“ odkazuje do Ceníku nebo importu CSV.
3. Každý krok má jako dnes „Ukázat, jak“ s průvodcem, „Přeskočit“ a ukazatel „3 z 6“.
4. **Novinka pro obor:** dole se zobrazí řádek „Přednastaveno pro: Kola, Nářadí ·
   Upravit“, který vede do Nastavení → Obory a šablony.

### 6.2 Prázdné obrazovky

Na stránkách bez dat se místo prázdné tabulky zobrazí karta s jednou větou a jednou
primární akcí:

| Stránka | Text | Primární akce |
|---|---|---|
| Zakázky | „Zatím tu nic není. První zakázku založíte za minutu.“ | **Nová zakázka** · sekundárně „Prohlédnout ukázku“ |
| Zákazníci | „Zákazníci vznikají sami z první zakázky. Můžete je i importovat.“ | **Import z CSV** |
| Zařízení a ceník | „Úkony bez cen máte přednastavené podle oboru. Doplňte ceny, ať je nabídka hotová jedním klikem.“ | **Doplnit ceny** |
| Sklad | „Díly přidáte ručně nebo importem. Kategorie dílů máte podle oboru.“ | **Přidat díl** |
| Kalendář | „Termíny dokončení a rezervace z webu uvidíte tady.“ | **Zapnout online rezervace** |

### 6.3 Ukázka bez rizika (místo dnešních ukázkových dat)

Doporučuji **ukázkovou zakázku jako označený záznam**, ne samostatný demo režim.
Demo režim by znamenal druhou sadu dat nebo přepínání kontextu ve všech dotazech, což je
drahé a rizikové.

- `tickets.ukazka boolean default false`. Ukázka vzniká **jen na kliknutí** („Prohlédnout
  ukázku“), už ne automaticky.
- Kontakty ukázky jsou **prázdné** (jméno „Ukázka – Jana Nováková“, bez telefonu
  a e-mailu). SMS ani e-mail tak nejde poslat ani omylem.
- Vylučuje se z:
  - statistik a exportů,
  - limitů tarifu,
  - automatizací (`automations-run` a triggery plánovače),
  - `sms-send` a e-mailů,
  - fakturace (tlačítko „Vystavit fakturu“ je u ukázky nedostupné s vysvětlením),
  - odměn a provizí,
  - Dnes a přehledů,
  - API a webhooků.
- Ukázkový obsah se řídí oborem: kolo „Ukázka – Trek Marlin“ s úkonem „Servisní
  prohlídka“, spotřebič „Ukázka – pračka“ apod. Bere se první vybraný obor.
- Ukázka **nevytváří** katalog, ceny ani skladové díly. Pracuje jen s úkony bez cen,
  takže úklid je triviální.
- Detail ukázky má žlutý pruh „Ukázková zakázka – nic se neodešle ani nezapočítá ·
  Smazat ukázku“.
- **Existující ukázková data** (stará stopa `demo_data`) zůstanou, jak jsou, a dál půjdou
  smazat tlačítkem. Migrace jim jen nastaví `ukazka = true` podle `demo_data.ticketIds`.
  Je to bezpečná a idempotentní aktualizace příznaku, nic se nemaže.

### 6.4 První zakázka, zákazník, nabídka, dokumenty, portál, komunikace

- **První zakázka:** formulář se nemění, jen pole a popisky jdou z typu zařízení
  (oddíl 8). Typ zařízení je první volba („Co přijímáte? Kolo / E-kolo / …“) jako řada
  karet. Při jediném typu se volba skryje.
- **Zákazník:** vzniká sám z telefonu (dnes). Beze změny.
- **Nabídka:** po prvním uložení zakázky se zobrazí jednorázová bublina u „Cenová nabídka“
  s textem „Pošlete zákazníkovi rozpis ke schválení jedním klikem“.
- **Dokumenty:** výchozí šablony obsahují blok „Údaje zařízení“ s vlastními poli
  označenými „na doklad“. Webový tisk funguje bez JobiDocs, takže krok s JobiDocs zůstává
  volitelný.
- **Portál:** v detailu první zakázky karta „Odkaz pro zákazníka“ s „Kopírovat“
  a s vysvětlením, co zákazník uvidí.
- **Pozvání:** beze změny (Tým → Pozvat).
- **Komunikace:** oborové SMS a e-mail šablony se založí **vypnuté**. Checklist nabídne
  „Zapnout SMS při Připraveno k vyzvednutí“ s náhledem textu. Bez souhlasu majitele nic
  neodchází.

### 6.5 Responzivita

Obrazovka 2 a karty jsou jednosloupcové pod 640 px, dlaždice oborů ve 2 sloupcích
a tlačítko „Založit servis“ je přilepené dole. Typ zařízení v příjmu je na mobilu
vodorovně posuvný řádek.

---

## 7. Obsah šablon

Obsah šablon je stručný, bez cen a bez značek. Vše je návrh k připomínkování u reálných
servisů.

### Společný základ (všechny šablony kromě „Vlastní nastavení“)

**Stavy** (klíče, na kterých stojí odměny, statistiky, Dnes a ukázka, zůstávají stejné):

| Klíč | Název | Typ |
|---|---|---|
| `received` | Přijato | – |
| `diagnosis` | Diagnostika | – |
| `waiting_approval` | Čeká na schválení | – |
| `waiting_part` | Čeká na díl | – |
| `repair` | V opravě | – |
| `ready` | Připraveno k vyzvednutí | – |
| `completed` | Vydáno | koncový |
| `cancelled` | Zrušeno | koncový |

Stav `testing` (Testování) je jen u elektroniky.

**Výstupní kontrola „Obecná“** (existuje): funkce dle požadavku, čistota, příslušenství
vráceno.

**SMS šablony** (všechny vypnuté):

- *Přijato:* „{servis}: zakázku {kód} jsme přijali. Stav: {odkaz}“
- *Čeká na schválení:* „{servis}: nabídka k zakázce {kód} čeká na vaše schválení: {odkaz}“
- *Připraveno:* „{servis}: {zařízení} je připraveno k vyzvednutí. {otevírací doba}“

**E-maily:** stejné texty plus potvrzení příjmu s PDF zakázkového listu.

**Doporučené automatizace** (nabídnout, nezapínat):

- SMS při Připraveno,
- upomínka vyzvednutí po 7 dnech,
- žádost o recenzi (existuje).

**Kategorie dílů:** Spotřební materiál, Ostatní.

### Elektronika a IT (`elektronika`)

- **Typy zařízení:**
  - Telefon: IMEI s kontrolou, Heslo / kód, Find My / FRP vypnuto.
  - Tablet: stejné jako telefon.
  - Notebook / PC: SN, Heslo / BitLocker, Záloha dat ano/ne.
  - Herní konzole: SN.
  - Ostatní elektronika: SN.
- **Povinné:** nic navíc oproti dnešku (IMEI není povinné, protože zákazník ho často
  nezná).
- **Typy úkonů:** Diagnostika, Výměna displeje, Výměna baterie, Výměna nabíjecího
  konektoru, Čištění po kontaktu s kapalinou, Záloha a přenos dat, Instalace systému,
  Čištění a výměna pasty.
- **Stav při příjmu:** prasklý displej, škrábance na displeji, prasklé zadní sklo,
  odřený rám, ohnuté tělo, stopy kapaliny, nezapíná se.
- **Příslušenství:** nabíječka, kabel, pouzdro, SIM, paměťová karta, krabice.
- **Kontroly po opravě:** dnešní „Telefon a tablet“ a „Počítač“.
- **Diagnostická osnova:** Napájení a baterie, Displej a dotyk, Kamery, Audio, Konektory,
  Sítě, Biometrie, Stopy kapaliny.
- **Kategorie dílů:** Displeje, Baterie, Konektory a flexy, Kryty a skla, Kamery,
  Ostatní.
- **Terminologie:** zařízení, zakázka (beze změny).

### Domácí spotřebiče (`spotrebice`)

- **Typy zařízení:**
  - Velký spotřebič (pračka, sušička, myčka, lednice, trouba): Výrobní číslo (SN),
    Typové / produktové číslo (PNC, E-Nr), Chybový kód, Datum nákupu (existuje),
    Prodejce, Adresa instalace (text).
  - Kávovar: SN, Počet výdejů (číslo), Chybový kód.
  - Malý spotřebič: SN.
  - TV a audio: SN, Úhlopříčka.
- **Povinné:** u velkého spotřebiče typové číslo, protože podle něj se objednávají díly.
- **Stavy navíc:** `waiting_visit` Objednán výjezd a `manufacturer` Řeší výrobce.
- **Typy úkonů:** Diagnostika v dílně, Výjezd a diagnostika, Výměna čerpadla, Výměna
  ložisek, Výměna topného tělesa, Výměna těsnění, Výměna elektroniky, Odvápnění
  a servis kávovaru, Čištění.
- **Stav při příjmu:** promáčklý plášť, poškrábaný, chybí díly, zápach, nekompletní.
- **Příslušenství:** přívodní kabel, hadice, nádržka na vodu, odkapávací miska, tryska,
  dálkový ovladač.
- **Výstupní kontrola:**
  - Velký spotřebič: těsnost, ohřev, napouštění a vypouštění, odstřeďování a hlučnost,
    chybový kód smazán, test elektrické bezpečnosti.
  - Kávovar: tlak a průtok, teplota, mlýnek, napěňovač, těsnost.
- **Diagnostická osnova:** Chybový kód, Napájení, Ohřev, Voda, Motor a mechanika,
  Elektronika.
- **Kategorie dílů:** Čerpadla, Ložiska a těsnění, Topná tělesa, Elektronika, Filtry,
  Ostatní.
- **Připomínka:** odvápnění kávovaru za 12 měsíců (vypnuto).
- **Terminologie:** spotřebič (jen v placeholderech).

### Jízdní kola a elektromobilita (`kola`)

- **Typy zařízení:**
  - Kolo: Číslo rámu (SN), Typ (silniční, horské, gravel, trek, městské, dětské),
    Velikost rámu, Velikost kol, Brzdy (ráfkové, mechanické a hydraulické kotoučové).
  - Elektrokolo: totéž plus Motor (značka, poloha), SN baterie, Kapacita baterie (Wh),
    Najeto km.
  - Koloběžka / e-koloběžka: SN, SN baterie, Najeto km.
- **Povinné:** nic. Číslo rámu je doporučené, kvůli historii a krádežím.
- **Typy úkonů:** Základní servis, Rozšířený servis, Kompletní servis, Seřízení řazení,
  Seřízení brzd, Odvzdušnění hydraulických brzd, Výměna řetězu, Výměna kazety
  a převodníků, Výměna pláště nebo duše, Centrování kola, Servis vidlice, Servis tlumiče,
  Diagnostika e-kola, Aktualizace firmwaru.
- **Stav při příjmu:** odřený rám, prasklý plášť, ohnutá patka, nefunkční světlo,
  natažený řetěz, poškozený lak.
- **Příslušenství:** světla, cyklocomputer, nosič, blatníky, stojánek, zámek, nabíječka
  (e-kolo), baterie (e-kolo), brašna.
- **Výstupní kontrola:** brzdy, řazení, utažení kritických šroubů (představec, řídítka,
  sedlovka, osy), kola a ložiska, tlak v pláštích, světla, zkušební jízda. U e-kola navíc
  motor, baterie a displej.
- **Diagnostická osnova:** Brzdy, Řazení, Pohon a řetěz (natažení), Kola a ložiska,
  Vidlice a odpružení, Rám, Elektrosystém.
- **Kategorie dílů:** Pláště a duše, Řetězy a pohon, Brzdy a destičky, Lanka a bowdeny,
  Ložiska, Elektro, Ostatní.
- **Připomínka:** servisní prohlídka za 12 měsíců (vypnuto, jen se souhlasem zákazníka).
- **Terminologie:** kolo, mechanik (jen v placeholderech).

### Nářadí a zahradní technika (`naradi`)

- **Typy zařízení:**
  - Zahradní technika (sekačka, traktor, křovinořez, plotostřih, fukar): SN, Pohon
    (benzín, aku, síť), Motohodiny, Datum nákupu.
  - Motorová pila: SN, Pohon, Délka lišty, Motohodiny.
  - Elektrické nářadí: SN, Pohon (aku, síť), Bateriová platforma.
- **Povinné:** nic.
- **Stavy navíc:** `manufacturer` Řeší výrobce (záruka).
- **Typy úkonů:** Předsezónní servis, Výměna oleje, Výměna svíčky, Výměna vzduchového
  filtru, Seřízení a čištění karburátoru, Broušení nože, Broušení řetězu, Výměna
  řetězu nebo lišty, Výměna uhlíků, Výměna spínače, Diagnostika akumulátoru, Zazimování.
- **Stav při příjmu:** chybí kryt, poškozený nůž, únik oleje, nestartuje, prasklý plast.
- **Příslušenství:** lišta a řetěz, kryt lišty, akumulátor (počet), nabíječka, kufr,
  koš, klíč.
- **Výstupní kontrola:** start a chod, volnoběh, bezpečnostní prvky (brzda řetězu,
  bezpečnostní páka a vypínač), kryty, únik oleje a paliva, nože a řetěz. U síťového
  nářadí test elektrické bezpečnosti.
- **Diagnostická osnova:** Start a zapalování, Palivo a karburátor, Mazání, Řezné
  ústrojí, Bezpečnostní prvky, Elektro a akumulátor.
- **Kategorie dílů:** Svíčky a filtry, Řetězy a lišty, Nože, Oleje a maziva, Uhlíky
  a spínače, Akumulátory, Ostatní.
- **Připomínka:** předsezónní servis za 12 měsíců (vypnuto).
- **Terminologie:** stroj (jen v placeholderech).

### Hodinky a šperky (`hodinky`)

- **Typy zařízení:**
  - Hodinky: Reference a SN, Strojek (quartz, automatický, manuální), Kalibr, Materiál
    pouzdra, Vodotěsnost, Deklarovaná hodnota.
  - Šperk: Druh (prsten, řetízek, náušnice, náramek), Materiál, Ryzost, Hmotnost (g),
    Kameny, Velikost, Deklarovaná hodnota.
  - Nástěnné a stolní hodiny: Druh, Strojek.
- **Povinné:** u šperku materiál a hmotnost, protože jsou důležité pro odpovědnost.
  Fotka při převzetí je **doporučená** a připomene ji upozornění, ale není povinná.
- **Stavy navíc:** `manufacturer` Odesláno do servisu značky.
- **Typy úkonů:** Výměna baterie, Výměna baterie a těsnění se zkouškou vodotěsnosti,
  Zkouška vodotěsnosti, Výměna řemínku, Zkrácení náramku, Revize strojku, Leštění,
  Výměna sklíčka, Čištění šperku, Změna velikosti prstenu, Pájení řetízku, Zasazení
  kamene, Rytí, Zakázková výroba.
- **Stav při příjmu:** škrábance, chybí kámen, uvolněný kámen, ohnutý, prasklé sklíčko,
  stojí, zamlžené.
- **Příslušenství:** řemínek nebo náramek, náhradní články (ks), krabička, záruční list.
- **Výstupní kontrola (hodinky):** chod a přesnost, vodotěsnost, funkce korunky
  a tlačítek, čistota. **Šperk:** pevnost kamenů, spoje, povrch, hmotnost po opravě.
- **Kategorie dílů:** Baterie, Těsnění, Řemínky a náramky, Sklíčka, Materiál (drahé
  kovy), Ostatní.
- **Terminologie:** předmět, kus (jen v placeholderech).

### Ostatní – univerzální šablona (`ostatni`)

- **Typy zařízení:** jen „Zařízení“ s polem SN.
- **Stavy:** společný základ bez oborových stavů.
- **Typy úkonů:** Diagnostika, Oprava, Servis, Čištění.
- **Výstupní kontrola:** Obecná.
- Ostatní položky prázdné. Vše si servis doplní sám.

### Vlastní nastavení (`vlastni`)

Nepřednastaví se nic kromě dnešních 7 výchozích stavů, aby šlo zakázku vůbec uložit.
Chování je přesně jako dnes.

### Kombinace oborů

Sjednocení se řídí těmito pravidly:

- **stavy** podle klíče (první název vyhrává),
- **typy zařízení** podle `id`,
- **seznamy** podle normalizovaného textu (bez diakritiky a velikosti písmen),
- **kontroly** podle `id`,
- **pořadí** podle pořadí vybraných oborů.

Elektronika a kola tedy dají 8 typů zařízení a jeden společný seznam stavů. U pole, které
mají oba obory, se použije první název.

---

## 8. Zhodnocení datového modelu

### 8.1 Je model příliš orientovaný na elektroniku?

Méně, než se zdá. Rozdíly a dopady:

| Oblast | Stav | Dopad pro jiné obory |
|---|---|---|
| Povinná pole | jen zákazník a název zařízení | v pořádku |
| IMEI | sloupec `device_imei`, nepovinný, kontrola jen u 15 číslic | v pořádku, jen se skryje |
| Heslo | `device_passcode`, nepovinné | skrýt mimo elektroniku |
| SN | `device_serial` | univerzální: číslo rámu, výrobní číslo, reference |
| Značka a model | `device_brand`, `device_model`, `device_label` | univerzální |
| Záruka a nákup | `warranty_claim`, `purchase_date`, `purchase_proof`, `warranty_until` | univerzální |
| Stav a příslušenství | `device_condition`, `device_accessories` (text) | univerzální |
| Kontrola po opravě | `test_checklist` jsonb | univerzální |
| **Vlastní pole** | **neexistují** | **chybí** (motohodiny, rám, hmotnost, PNC…) |
| **Typ zařízení** | **neexistuje** (jen název) | **chybí**, protože podle něj se volí pole a kontrola |
| Zařízení zákazníka | jen přes SN napříč zakázkami | stačí pro historii, nestačí pro připomínky a evidenci kol |

### 8.2 Návrh: jedna univerzální architektura

**Definice v configu servisu** (`service_settings.config`, už dnes per servis, chráněno
RLS):

```ts
typyZarizeni: Array<{
  id: string;              // "kolo", "e-kolo", "velky-spotrebic"…
  nazev: string;           // "Elektrokolo"
  ikona?: string;          // klíč z icons.tsx
  archivovano?: boolean;   // skryje v nabídce, nikdy nemaže
  zdroj?: { obor: string; verze: number }; // odkud přišlo (šablona)
  popisky?: { serial?: string; passcodeSkryt?: boolean; imeiSkryt?: boolean };
  pole: Array<{
    id: string;            // stabilní klíč hodnoty
    nazev: string;
    typ: "text" | "cislo" | "datum" | "vyber" | "ano_ne";
    moznosti?: string[];   // pro "vyber"
    jednotka?: string;     // "Wh", "g", "mth"
    povinne?: boolean;
    naDoklad?: boolean;    // zobrazit na zakázkovém listu a protokolu
    archivovano?: boolean;
    kdyz?: { pole: string; je: string }; // podmíněné pole (jednoduché, jedna úroveň)
  }>;
  kontrolaId?: string;     // výchozí kontrolní seznam
  stavPriPrijmu?: string[];
  prislusenstvi?: string[];
}>;
typyUkonu: string[];          // našeptávač bez cen
diagnostikaOsnova: Record<string /*typId*/, string>;
obory: Array<{ obor: string; verze: number; pouzito: string /*ISO*/ ; casti: string[] }>;
```

**Hodnoty na zakázce:** jen dva nové sloupce.

- `tickets.device_type text null` obsahuje id typu. Bez typu se zakázka chová jako dnes.
- `tickets.device_fields jsonb null` má tvar `{ "<poleId>": hodnota }` a ukládá
  **i název pole v době zápisu** (`{ "motohodiny": { "v": 120, "n": "Motohodiny" } }`).
  Přejmenování nebo archivace pole tak nezmění starou zakázku ani tisk. Tím se vyhneme
  problému Orderry.

**Odpovědi na otázky ze zadání:**

- *Uživatelská, kategoriová a podmíněná pole:* řeší je `typyZarizeni[].pole` s `kdyz`.
  Podmínka je záměrně jen jedna úroveň. Složitější logiku nestavět.
- *Více zařízení jednoho zákazníka:* dnes funguje „víc zařízení při příjmu = víc zakázek“
  a historie podle `customer_id` a SN. To stačí.
- *Opakované opravy:* historie podle SN (`zarizeniHistorie.ts`) funguje pro všechny obory,
  pokud se SN vyplní.
- *Historie zařízení nezávislá na zakázce a jednotná evidence:* **samostatnou tabulku
  `zarizeni` zatím nezavádět (P2).** Důvody:
  1. Historie podle SN už funguje.
  2. Připomínku dalšího servisu lze navázat na zakázku (oddíl 9).
  3. Tabulka zařízení zdvojí data (SN na zakázce i na zařízení) a vyžádá si slučování
     duplicit a migraci 100 % zakázek.

  Zavést ji až tehdy, kdy o evidenci kol a strojů požádají platící zákazníci.
- *Kombinace šablon:* pravidla v oddílu 7.
- *Proč config, ne tabulky:* definice jsou malé (desítky položek), čtou se celé, mění je
  jen owner nebo admin a config už má synchronizaci (`serviceSettingsSync`) i RLS.
  Tabulky by byly nutné, kdyby se nad hodnotami polí filtrovalo nebo agregovalo, a to
  teď nikdo nepotřebuje. Hledání v seznamu zakázek může prohledávat `device_fields::text`.

### 8.3 Zjištěná vada: `deviceOptions` v localStorage

Seznamy stavu a příslušenství (`src/lib/deviceOptions.ts`) jsou jen v `localStorage`
prohlížeče. Druhý počítač nebo kolega je nevidí a šablona by je nemohla nastavit.
**Přesunout do `config.deviceOptions`.** Klíč je v PR #53 zmíněný jako existující. Při
prvním načtení se z localStorage sloučí do configu (jen přidání). V rámci typů zařízení
pak slouží jako výchozí seznam pro typy bez vlastního seznamu.

---

## 9. Nové funkce podle priorit

Kritérium: přínos pro více oborů najednou a nízká náročnost. Nic neděláme jen proto, že
to má konkurence.

### P0 – nutné před oslovením nových oborů

| # | Funkce | Obory | Problém | Konkurence | Jobi dnes | Náročnost | Přínos | Závislosti | Rizika |
|---|---|---|---|---|---|---|---|---|---|
| P0-1 | **Izolace ukázkových dat** (`tickets.ukazka`, ukázka jen na klik, bez kontaktů, filtry) | vše | ukázka může poslat SMS a kazí statistiky a limity | SerwisOS má demo oddělené | ostré řádky | 1–1,5 dne | vysoký (bezpečnost, důvěra) | – | filtry na mnoha místech. Mitigace: jeden helper a test, který hlídá všechny dotazy na `tickets` v edge funkcích |
| P0-2 | **Šablony oborů jako data** (`_shared/obory.ts`, verze, testy) | vše | nový servis začíná od nuly | SerwisOS, Orderry | – | 1 den (+ obsah) | vysoký | potvrzení obsahu | špatný obsah. Mitigace: validace u 2–3 servisů |
| P0-3 | **Výběr oborů při založení** a aplikace šablony v `service-create` | vše | – | SerwisOS | 1 pole | 1 den | vysoký | P0-2 | chyba šablony nesmí zrušit založení (jako dnes `companyData`) |
| P0-4 | **Typy zařízení a vlastní pole** (config a 2 sloupce, příjem, detail, editor v Nastavení) | vše kromě EL | nelze evidovat rám, motohodiny, hmotnost, PNC | SerwisOS, Orderry | – | 3–4 dny | velmi vysoký | P0-2 | rozsah editoru. Mitigace: v1 bez řazení tažením a bez víceúrovňových podmínek |
| P0-5 | **Příjem bez natvrdo elektroniky** (popisky, IMEI a heslo podle typu) | vše | „IMEI / Heslo“ u sekačky působí neprofesionálně | – | natvrdo | 0,5 dne | vysoký | P0-4 | servis bez typů musí vidět přesně dnešek |
| P0-6 | **Vlastní pole na dokladech** (proměnná `{{device.fields}}` ve webovém tisku a JobiDocs) | vše | údaje z příjmu nejsou na zakázkovém listu | všichni | – | 1 den (+ rebuild JobiDocs) | vysoký | P0-4 | JobiDocs se distribuuje zvlášť, takže webový tisk jde první |
| P0-7 | **`deviceOptions` do configu** | vše | přednastavení platí jen na jednom PC | – | localStorage | 0,5 dne | střední | – | sloučení bez ztráty |

### P1 – vysoká hodnota, nízká náročnost

| # | Funkce | Obory | Problém | Konkurence | Jobi dnes | Náročnost | Přínos | Závislosti | Rizika |
|---|---|---|---|---|---|---|---|---|---|
| P1-1 | **Doplnit obor nebo část šablony** s náhledem (Nastavení → Obory a šablony) | vše | servis přibere obor nebo chce jen kontrolu | SerwisOS (jen při založení) | – | 2 dny | vysoký (i pro dnešní servisy) | P0-2 | souběh a duplicity, viz oddíl 10.3 |
| P1-2 | **ARES podle IČO** | vše | ruční přepis adresy, překlepy na fakturách | Timoty | – | 1 den | střední | – | výpadek ARES. Mitigace: nepovinné, tichá chyba, limit |
| P1-3 | **Připomínka dalšího servisu** (datum na zakázce, souhlas zákazníka, plánovač `automation_schedule`, vypnuto) | KO, NA, SP | sezónní zákazníci se nevrací | SerwisOS PRO, Timoty, Bikebook | plánovač existuje (recenze) | 2 dny | vysoký pro KO a NA | P0-4 nepovinně | zprávy bez souhlasu. Mitigace: odejde jen při souhlasu a zapnutém pravidle, okno 9–19, odhlášení `sms_odhlaseni` |
| P1-4 | **Typy úkonů bez cen** jako našeptávač a „Doplnit ceny“ (převod úkonu do ceníku) | vše | ceník od nuly | SerwisOS (s cenami) | ceník s cenou | 1 den | střední | P0-2 | – |
| P1-5 | **Osnova diagnostiky** předvyplněná podle typu | vše | prázdný protokol | – | volný text | 0,5 dne | střední | P0-4 | – |
| P1-6 | **Prázdné obrazovky a úprava checklistu** | vše | nový zákazník neobjeví nabídku, portál ani import | RepairDesk (stížnosti) | checklist existuje | 1 den | vysoký | – | – |
| P1-7 | **Oborové SMS a e-mail šablony** (vypnuté) a nabídka zapnutí s náhledem | vše | – | všichni | automatizace existují | 0,5 dne | střední | P0-2 | zapnutí jen ručně |

### P2 – budoucí rozšíření

- **Evidence zařízení zákazníka** (tabulka `zarizeni`) pro KO, NA a SP: historie
  a termíny bez vazby na zakázku a QR štítek. Náročnost 5–8 dní. Až na žádost zákazníků.
- **Plátce záruky = výrobce nebo prodejce** pro SP a NA: faktura firmě z `firmy` místo
  zákazníkovi. Náročnost 2 dny. Z velké části jde už dnes přes výběr firmy.
- **Kategorie fotek** (příjem, poškození, hotovo, výdej), hlavně pro HŠ. 1 den.
- **Kapacita online rezervací na mechanika** pro KO. 2–3 dny.
- **Rychlá zakázka na počkání** (výměna baterie hodinek) pro HŠ a EL. 1 den. Částečně
  se dnes dá udělat přes rychlé vydání.

### P3 – teď nepotřebné

- Výjezdy s trasou a mapou (SP). Je to jiný segment, kde konkurují Timoty a Rossware.
- Názvy menu podle oboru („Kola“ místo „Zařízení“).
- Odkup a další prodej, skladné jako modul, BDO (odpady).
- Kočárky a autoservisy (podle zadání).
- Napojení na katalogy dodavatelů.

---

## 10. Potřebné DB a aplikační změny

Nic z toho se teď neimplementuje. Jde o podklad pro odhad a schválení.

### 10.1 Migrace (všechny jsou additivní a pro existující data bez efektu)

1. `tickets.ukazka boolean not null default false` a částečný index
   `where ukazka`. Aktualizace příznaku podle `service_settings.config->demo_data->ticketIds`
   (jen `true`, idempotentní).
2. `tickets.device_type text null` a `tickets.device_fields jsonb null` s checkem, že
   `device_fields` je objekt a menší než 16 kB.
3. RPC `jobi_sablona_zapis(p_service_id uuid, p_zmeny jsonb, p_config_verze timestamptz)`:
   - `security definer` a kontrola owner/admin přes existující helper členství,
   - `pg_advisory_xact_lock(hashtext('sablona:'||p_service_id))`,
   - optimistická kontrola `service_settings.updated_at = p_config_verze`, jinak chyba
     „nastavení se mezitím změnilo, načtěte náhled znovu“,
   - `insert … on conflict (service_id, key) do nothing` pro stavy,
   - sloučení configu přes `jsonb` jen přidáním.

   RLS se nemění a funkce pracuje jen se servisem volajícího.
4. (P1-3) `tickets.dalsi_servis_at date null` a `tickets.dalsi_servis_souhlas boolean
   default false`. Plánování přes existující `automation_schedule` (trigger při vydání
   jako u recenzí).

Žádná změna `services`, `service_entitlements`, tarifů, fakturace Jobi ani SMS
infrastruktury (`sms_*`).

### 10.2 Aplikace a edge funkce

| Soubor nebo oblast | Změna |
|---|---|
| `supabase/functions/_shared/obory.ts` (nový) | definice šablon a verze a čistá funkce `naplanujZmeny(config, stavy, obory, casti) → {pridat, preskocit, konflikty}`, sdílená klientem (náhled) i edge funkcí. Vitest. |
| `service-create` | parametr `obory[]` a `ico` (nepovinné). Po založení zapíše šablonu přes stejnou funkci. Při chybě loguje a servis založí s výchozími stavy. |
| `statuses-init-defaults` | beze změny (platí pro „Vlastní nastavení“ a staré servisy) |
| edge `ares` (nová, bez service role) | proxy na veřejné REST API ARES, validace IČO (8 číslic, kontrolní součet), limit `rate_hits`, cache 24 h |
| edge `sablona-oboru` (nová) | `náhled` (vrátí plán) a `použít` (zavolá RPC). Jen owner/admin. |
| `FirstServiceSetup.tsx` | dlaždice oborů, IČO a ARES, `?obor=` |
| `NovaZakazkaZarizeni.tsx` | volba typu, pole z typu, skrývání IMEI a hesla podle typu, placeholdery z typu |
| `DetailPrehled.tsx` a `UpravaZakazky.tsx` | zobrazení a úprava `device_fields` |
| `kontrolniSeznamy.ts` | výběr šablony nejdřív podle `typ.kontrolaId`, pak dnešní klíčová slova |
| `DetailDiagnostika.tsx` | osnova u prázdného protokolu |
| `documentData.ts`, `webPrint`, JobiDocs | `{{device.type}}`, `{{device.fields}}` (jen `naDoklad`) |
| `deviceOptions.ts` | čtení a zápis přes config a jednorázové sloučení z localStorage |
| `demoData.ts` | ukázka podle oboru, bez katalogu, skladu a kontaktů, s `ukazka = true`. Zrušit `demo_auto`. |
| filtry ukázky | `automations-run`, `sms-send`, e-maily zakázek, `statistiky_*` RPC, limity (`limityServisu.ts` a SQL), `api-orders`, webhooky, Dnes, odměny, faktury ze zakázky |
| Nastavení → Zakázky → **Typy zařízení a pole** (nová sekce) | seznam typů, pole (přidat, přejmenovat, archivovat, povinné, na doklad), stav a příslušenství podle typu |
| Nastavení → Firma → **Obory a šablony** (nová sekce) | přehled použitých šablon a verzí, „Doplnit obor“ s náhledem |
| `onboardingKroky.ts`, `OnboardingChecklist.tsx`, prázdné stavy | podle oddílu 6 |
| `pruvodci.ts` | průvodce „Typy zařízení a pole“ a kotvy (test `pruvodci.test.ts`) |

### 10.3 Dodatečné přidání oboru nebo části šablony

Postup v Nastavení → Obory a šablony → **Doplnit obor**:

1. Uživatel vybere obor a **části** (zaškrtávací): stavy, typy zařízení a pole, kontroly
   po opravě, typy úkonů, stav a příslušenství, diagnostické osnovy, SMS a e-mail šablony
   (vypnuté), kategorie dílů.
2. **Náhled:** „Přidá se: 2 stavy, 3 typy zařízení (14 polí), 1 kontrola, 12 úkonů.
   Přeskočí se (už máte): Čeká na díl, Pračka. Nic se nezmění ani nesmaže.“ U každé
   položky jde odškrtnout, že ji nechci.
3. **Použít:** jeden požadavek a jedna transakce (RPC). Výsledek se zobrazí jako toast
   a záznam v `config.obory`.

**Záruky (z kódu, ne z disciplíny):**

| Zadání | Jak je to zajištěné |
|---|---|
| nepřepíše vlastní nastavení | plán obsahuje jen `pridat`. Existující klíč, id nebo text se přeskočí, i když se liší název nebo barva. |
| nemaže kategorie | RPC nemá žádnou operaci mazání ani update existující položky |
| nevytváří duplicity | stavy podle unikátního `(service_id, key)`, ostatní podle id nebo normalizovaného textu. Opakované spuštění vrátí „nic k přidání“. |
| nemění zakázky | RPC nesahá na `tickets` |
| nepřepíše dokumenty | šablony dokumentů nejsou součástí oborové šablony. Proměnná `{{device.fields}}` je jen ve *výchozí* šabloně a vlastní šablony servisu zůstanou. |
| nenaruší automatizace | SMS a e-mail šablony se přidají jako **vypnutá** pravidla s novým id |
| nemění ceny | šablona ceny neobsahuje. Typy úkonů jsou config, ne `repairs`. |
| neaktivuje placené služby | RPC nesahá na `service_entitlements`, `service_billing` ani `sms_*` |
| souběh | advisory lock na servis a optimistická kontrola verze configu. Druhý požadavek dostane „změnilo se, obnovte náhled“. |

**Verzování šablon:**

- Každá šablona má `verze` (celé číslo) a každá položka stabilní `id`.
- `config.obory[]` si pamatuje, kterou verzi servis použil a jaké části.
- Nová verze šablony **nic nezmění automaticky.** V Nastavení se zobrazí „Pro obor Kola
  jsou nové položky (verze 3)“ a „Doplnit“ s náhledem jen nových položek. Nové jsou
  položky s id, které servis nemá.
- Odebrání položky z šablony existující servisy nijak neovlivní.

---

## 11. Implementační plán po etapách

Každá etapa je samostatný PR a prochází CI. Nasazení koordinuje určená session (pravidla
v CLAUDE.md). Odhady jsou čistý vývoj bez čekání na review.

| Etapa | Obsah | Odhad | Výstup a ověření |
|---|---|---|---|
| **E0 – Bezpečná ukázka** (P0-1) | migrace `ukazka`, filtry, ukázka jen na klik, bez kontaktů, oborová ukázka (zatím EL a obecná) | 1,5 dne | test: ukázková zakázka v `automations-run`, `sms-send`, statistikách a limitech nic nespustí ani nezapočítá. Probe RLS beze změny. |
| **E1 – Šablony a výběr oboru** (P0-2, P0-3, P0-7) | `_shared/obory.ts` (7 voleb), `service-create` s `obory[]`, `FirstServiceSetup`, `deviceOptions` do configu | 2,5 dne | E2E: registrace s Kola a Nářadí, servis má sjednocené stavy a seznamy. Existující servis beze změny (snapshot configu před a po). |
| **E2 – Typy zařízení a pole** (P0-4, P0-5, P0-6) | migrace 2 sloupců, příjem, detail, úprava, editor v Nastavení, webový tisk, JobiDocs proměnné | 4–5 dní | E2E: příjem e-kola s polem baterie, pole na zakázkovém listu, archivace pole nezmění starou zakázku |
| **E3 – Doplnění oboru s náhledem** (P1-1) | edge `sablona-oboru`, RPC, UI náhledu, verze | 2 dny | test souběhu (2 paralelní „Použít“), idempotence, cizí servis odmítnut |
| **E4 – První spuštění** (P1-2, P1-4 až P1-7) | ARES, checklist, prázdné stavy, osnova, typy úkonů, vypnuté šablony zpráv | 3 dny | E2E: nový servis vytvoří první zakázku do 3 minut bez Nastavení (měřeno v testu) |
| **E5 – Připomínka servisu** (P1-3) | sloupce, souhlas při příjmu, plánovač, pravidlo vypnuté | 2 dny | test: bez souhlasu nic, s odhlášením nic, jen okno 9–19 |

Celkem **E0–E4 ≈ 13–14 dní** vývoje a E5 další 2 dny. Před E1 je potřeba **validovat
obsah šablon** u 2–3 servisů na obor (úkol pro majitele, oddíl 15).

Pořadí nasazení každé etapy (podle `docs/NASAZENI_A_ROLLBACK.md`): migrace → edge funkce
→ web. Rollback: nové sloupce a klíče configu staré verze ignorují.

---

## 12. Testovací scénáře

**Jednotkové testy (vitest)**

1. Každá šablona má `received` a aspoň jeden koncový stav, unikátní klíče a id, žádné
   ceny a neprázdné popisky.
2. `naplanujZmeny`:
   - prázdný servis vede na vše v `pridat`,
   - opakované volání vede na prázdné `pridat`,
   - existující stav s jiným názvem je v `preskocit`,
   - normalizace textu („Nabíječka“ = „nabijecka “),
   - kombinace 2 oborů je deterministická.
3. Výběr kontroly: `typ.kontrolaId` má přednost před klíčovými slovy. Bez typu platí
   dnešní chování.
4. `device_fields`: archivované pole se zobrazí ze staré zakázky s uloženým názvem.
5. Validace IČO (kontrolní součet) a mapování odpovědi ARES.

**SQL a RLS (`scripts/rls-probe.sql`, lokální Supabase)**

6. `jobi_sablona_zapis`:
   - člen bez admin práv dostane odmítnutí,
   - cizí `service_id` dostane odmítnutí,
   - dvě souběžné transakce dají jednu úspěšnou a jednu chybu verze, bez duplicit.
7. Migrace `ukazka` označí jen id ze stopy a druhé spuštění nic nezmění.
8. Statistiky, limity a `automations-run` ignorují `ukazka = true`.

**E2E (Playwright, staging, nikdy produkce)**

9. Registrace, obor Kola, IČO z ARES (mock) a první zakázka e-kola s polem baterie, tisk
   zakázkového listu s polem.
10. Registrace s „Vlastní nastavení“ dá stejný stav jako dnes (7 stavů, žádná pole).
11. Existující servis: po nasazení E1–E3 je jeho config byte po bytu stejný, dokud
    nespustí „Doplnit obor“.
12. „Doplnit obor“ Spotřebiče, jen části Stavy a Typy:
    - náhled ukáže přesný seznam,
    - po použití se nezměnily ceny, zakázky ani automatizace,
    - druhé použití ukáže „nic k přidání“.
13. Ukázka: přepnutí ukázkové zakázky do „Připraveno“ při zapnutém pravidle SMS
    neodešle nic (`sms_messages` beze změny) a ukázka se nezapočítá ve statistikách.
14. Mobil 375 px: obrazovka „Váš servis“ a příjem s výběrem typu.
15. Připomínka (E5): bez souhlasu se nic nenaplánuje, se souhlasem vznikne záznam
    v `automation_schedule` a po odhlášení čísla se nic neodešle.

---

## 13. Rizika a omezení

| Riziko | Dopad | Mitigace |
|---|---|---|
| Obsah šablon neodpovídá praxi | zákazník maže položky a ztrácí důvěru | validace u reálných servisů, šablony radši kratší, vše upravitelné |
| Filtry ukázky se zapomenou na novém místě | ukázka se započítá nebo odešle | helper a test, který prohledá edge funkce na dotazy `tickets` bez filtru. Ukázka nemá kontakty, takže SMS ani e-mail fyzicky nejde poslat. |
| Editor polí se rozroste | složitost proti cíli „bez zaškolení“ | v1 bez řazení tažením, bez víceúrovňových podmínek a bez vzorců |
| JobiDocs se distribuuje zvlášť | pole na tisku z desktopu až po aktualizaci | webový tisk první, JobiDocs v rámci běžného release |
| Výpadek nebo změna API ARES | nefunkční doplnění | nepovinné, tichá chyba, test mapování |
| Souběh s paralelními sessions (tarify, výkon, SMS) | konflikt v `service-create`, limitech nebo `automations-run` | E0 a E1 koordinovat s vlastníky těchto oblastí. Na tarify ani SMS se nesahá, jen se přidává filtr. |
| Obory přitáhnou zákazníky s potřebou výjezdů (SP) | nespokojenost | na webu u spotřebičů jasně „servis v dílně, výjezdy evidujete jako zakázku s adresou“ |
| Překryv s PR #53 | dvojí práce | rozhodnout (oddíl 15), PR #53 zavřít s odkazem |
| Omezení analýzy konkurence | – | aplikace konkurence jsem nezkoušel, vycházím z jejich webů, dokumentace a recenzí. Oborové potřeby označené [předpoklad] je nutné potvrdit. |

---

## 14. Které obory oslovovat dnes a které potřebují vývoj

| Obor | Dnes? | Co chybí | Kdy |
|---|---|---|---|
| **Elektronika a IT** | **ano** | nic zásadního. Jen E0 (bezpečná ukázka). | hned |
| **Ostatní (univerzální)** | **ano, opatrně** | příjem má popisky IMEI a heslo. Funguje, ale nepůsobí oborově. | hned, po E2 plně |
| **Jízdní kola** | po E2 | číslo rámu jde do SN už dnes, chybí pole (e-kolo, baterie) a připomínky servisu | po E2, s E5 silná nabídka na jarní sezónu |
| **Nářadí a zahrada** | po E2 | motohodiny a pohon (pole), připomínka předsezónního servisu | po E2 a E5, kampaň před sezónou (únor až březen) |
| **Domácí spotřebiče** | po E2, jen dílny | PNC a E-Nr (pole), adresa instalace. Výjezdy a fakturace výrobci jen částečně. | po E2 pro servisy s dílnou. Výjezdové firmy neoslovovat. |
| **Hodinky a šperky** | po E2, nižší priorita | materiál, hmotnost a hodnota (pole). Zlatnictví je převážně obchod, kde je hlavní pokladna a prodej. | po E2 oslovit hodinářské dílny, zlatnictví později |

---

## 15. Rozhodnutí majitele (7. 12. 2026)

1. PR #59 nahrazuje PR #53. PR #53 se zavírá a jeho poznatky jsou převzaté (oddíl 17).
2. Výběr oboru je **povinný**. „Něco jiného“ a „Vlastní nastavení“ jsou rovnocenné volby.
3. Obory jde **kombinovat**.
4. Kočárky a autoservisy zatím vynecháváme.
5. Ukázková data vznikají **jen na výslovné kliknutí**.
6. Šablony se ověřují u servisů postupně a implementaci to neblokuje.
7. Typy úkonů jsou **bez navržených cen**.
8. Připomínky pravidelného servisu se dělají v E5 hned po E4.
9. Pořadí etap je E0 → E1 → E2 → E3 → E4 → E5.

**Upřesnění k E0 (bezpečnost ukázky):**
- Žádné automatické zakládání, žádné reálně vypadající telefony ani doručitelné e-maily.
- Izolace se vynucuje na serveru: ukázka nespouští SMS, e-maily, webhooky, faktury,
  skladové pohyby, odměny ani jiné automatizace a neovlivní statistiky, tarifní limity
  ani exporty.
- Stávající ukázky se označí jen tehdy, když jsou jednoznačné. Nic se automaticky nemaže.
- Klient příznak nesmí změnit. Ošetřit kopírování a navázané záznamy. Připravit
  regresní testy.

**Upřesnění k E1 a E2 (obory a vlastní pole):**
- Vlastní pole jsou dostupná i servisům elektroniky.
- Pole má vlastní název, jednotku, výběrové hodnoty, povinnost a jednoduché podmíněné
  zobrazení.
- Povinná pole nesmí zbytečně blokovat příjem, proto jsou výchozí šablony konzervativní.
- **Viditelnost se nastavuje zvlášť pro každé pole:** zákaznický portál, zakázkový list
  a diagnostický protokol. Tím se nahrazuje jediný příznak `naDoklad` z oddílu 8.2.
- **Citlivá pole** (hesla, přístupové kódy, interní poznámky) jsou ve výchozím stavu
  jen interní.
- Archivace ani přejmenování pole nepoškodí historii ani dokumenty. U historické hodnoty
  se ukládá i název, **jednotka a formát** pole.
- Validace vlastních polí se vynucuje i na serveru.
- Vyhledávání podle relevantních polí respektuje oprávnění.
- Seznamy příjmu a příslušenství se synchronizují mezi počítači a zaměstnanci. Přesun
  z localStorage zachová dosavadní individuální nastavení.
- Vše musí fungovat i při kombinaci více oborů.
- E1 a E2 se zákazníkům zpřístupní společně, aby nikdo nedostal nekompletní šablonu.

**Upřesnění k E3 a E4:**
- Přidání oboru proběhne s náhledem a bez automatického přepisování.
- ARES je nepovinný.
- Checklist jde skrýt a má kontextové odkazy do nápovědy. Obsah se koordinuje se session
  nápovědy (knowledge base).

**Upřesnění k E5 (připomínky pravidelného servisu):**
- Připomínky jsou univerzální pro všechny obory.
- Umožní interval nebo konkrétní datum, vlastní text, kanál SMS nebo e-mail, přehled
  nadcházejících termínů, změnu i zrušení a zabrání duplicitám při opakovaných opravách.
- Použije se **existující evidence komunikačních souhlasů a STOP** (migrace
  `sms_souhlasy`) a tarifní oprávnění. Druhý systém souhlasů nevznikne.
- Výchozí stav je vypnuto.

**Další mantinely:**
- Žádná samostatná evidence zařízení, výjezdy ani mapy.
- Žádné placené závislosti.
- Beze změn tarifů a automatické fakturace.
- Nezveřejňovat neveřejné postupy migrace z konkurenčních systémů.
- V marketingu uvádět jen dostupné funkce. Neomezený počet uživatelů se týká jen tarifů
  Business a Enterprise.
- Zachovat současný vizuální styl.

## 16. Manažerské shrnutí

**Co Jobi už zvládá:** pro všechny navržené obory umí většinu toho, co konkurence:

- příjem, stavy a historii podle SN,
- záruku a reklamace,
- nabídku s online schválením a portál s podpisem a fotkami,
- automatizace SMS a e-mailů, upomínky a recenze,
- sklad s objednávkami, kalendář, rezervace, zápůjčky, faktury a pokladnu,
- import z CSV.

Řada konkurentů má méně, například JewelIntake nemá online schválení a Cykloon platí do
5 účtů. Problém není v chybějících funkcích, ale v tom, že **aplikace se
nového zákazníka na nic neptá a tváří se jako servis telefonů.** Popisky IMEI a heslo jsou
natvrdo, ukázka obsahuje iPhony, vlastní pole chybí a řadu silných funkcí nový zákazník
neobjeví.

**Co skutečně doplnit (P0, ≈ 9 dní):**

1. Bezpečnou ukázku. Dnes jsou ukázkové zakázky ostrá data, která se počítají do
   statistik a mohou spustit SMS.
2. Oborové šablony jako data s výběrem více oborů při založení.
3. Typy zařízení s vlastními poli na příjmu, v detailu a na dokladech.
4. Přesun seznamů příjmu z prohlížeče do nastavení servisu.

**P1 (≈ 7 dní):**

- doplnění oboru existujícím servisům s náhledem a bez přepisování,
- ARES,
- přepracovaný checklist a prázdné obrazovky,
- připomínky pravidelného servisu se souhlasem.

**Co nevyvíjet:**

- samostatný datový model pro každý obor,
- evidenci zařízení jako novou entitu (zatím stačí historie podle SN),
- výjezdy a mapy,
- přejmenování menu podle oboru,
- navržené ceny,
- demo režim jako samostatné prostředí,
- kočárky a autoservisy.

**Konkurenční výhody Jobi:**

- jeden systém pro více oborů najednou (SerwisOS dovolí při založení jen jeden),
- neomezený počet uživatelů v tarifech Business a Enterprise (Starter je omezený),
- online schválení nabídky a portál,
- česká SMS infrastruktura,
- tisk bez dialogu,
- marže na opravu a technika,
- obor nic neomezuje.

**Co implementovat první:** **E0 (bezpečná ukázka)**. Je krátká a řeší skutečné riziko
i u dnešních servisů elektroniky. Hned po ní **E1 a E2**, po kterých lze oslovit kola,
nářadí a dílny spotřebičů. Elektroniku a univerzální servisy lze oslovovat už dnes.

---

## 17. Převzato z PR #53 (`docs/ONBOARDING_OBORY.md`)

PR #53 se zavírá. Jeho relevantní poznatky jsou zapracované tady:

- **Audit registrace:** popis dnešního toku (`Login.tsx` → `FirstServiceSetup.tsx` →
  `service-create` → `statuses-init-defaults` → průvodci, checklist a ukázka) je v oddílu
  5.1.
- **Místa laděná na elektroniku:** tabulka z PR #53 je v oddílu 3.2 (příjem, kontrolní
  seznamy, ukázka, prázdné `deviceOptions`, chybějící stavy Čeká na díl a Čeká na
  schválení, katalog s povinnou cenou).
- **Stabilní klíče stavů** (`received`, `diagnosis`, `repair`, `ready`, `completed`,
  `cancelled`), na kterých stojí odměny, statistiky a stránka Dnes: oddíl 7, společný
  základ.
- **Šablony jako jeden verzovaný soubor** `supabase/functions/_shared/obory.ts`, který
  čte edge funkce i klient a hlídá vitest (unikátní klíče, `received` a koncový stav,
  žádné ceny): oddíly 10.2 a 12.
- **Šablonu zakládá jen `service-create`** pro právě vzniklý servis. Chyba šablony servis
  neruší, protože vznikne s obecnými stavy a chyba se zaloguje: oddíl 10.2.
- **Odkaz z oborové stránky webu** `/servis/?registrace=1&obor=kola` předvybere obor:
  oddíl 5.2.
- **Obor se volí v kroku servisu, ne v registraci účtu.** Pozvaný technik obor nevybírá
  a jeden účet může mít víc servisů: oddíl 5.2.
- **Záznam použité šablony v configu** (v PR #53 `config.oborSablona`) se rozšiřuje na
  seznam `config.obory[]` s verzí a částmi: oddíl 8.2.
- **„Doplnit šablonu oboru“** je jen additivní a jen pro owner a admin: oddíl 10.3.
- **Rollback:** nové klíče configu a sloupce starý kód ignoruje: oddíl 11.
- **Kočárky:** návrh šablony z PR #53 (stavy, typy oprav, kontrola: brzda, zámky skládání,
  kola, popruhy, korba) zůstává v historii PR #53 pro pozdější rozšíření. Teď se podle
  rozhodnutí neimplementuje.

