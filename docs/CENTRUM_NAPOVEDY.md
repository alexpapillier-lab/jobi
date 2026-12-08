# Centrum nápovědy Jobi – audit, návrh a plán

Stav: **návrh ke schválení** (7. 12. 2026), větev `help/knowledge-base`.
Nic z toho zatím není implementované ani nasazené.

Cíl: zákazník najde odpověď sám, aniž by potřeboval zaškolení nebo psal na podporu.
Rozsah: obsah a struktura nápovědy, hledání, kontextové odkazy z aplikace,
katalog krátkých návodů, příprava pro AI asistenta a proces aktualizace.
Mimo rozsah: registrace, výběr oborů, onboarding checklist, ukázková data,
prázdné obrazovky. To řeší session onboardingu (větev `onboarding/oborove-sablony`),
viz kapitola 10. Převody dat z konkurenčních systémů nápověda neřeší (majitel je
dělá individuálně) a zůstává jen věta „napište nám“.

---

## 1. Audit současného stavu

### 1.1 Co existuje

| Kanál | Kde | Co dělá | Hodnocení |
|---|---|---|---|
| Veřejná nápověda | `web/napoveda.html` → appjobi.com/napoveda | Jedna stránka, 11 kapitol, asi 2 200 slov, kotvy `#prvni-kroky` … `#dalsi-moduly` | Dobře psaná, věcná. Je to ale jedna dlouhá stránka bez hledání. |
| Nastavení → Aplikace → Nápověda a podpora | `src/pages/Settings/HelpSupportSettings.tsx` | 10 odkazů na kapitoly veřejné nápovědy (otevírají prohlížeč), seznam průvodců, formulář Nahlásit chybu (edge `support-report` sám přiloží verzi, platformu a log), ukázková data | Dobré jádro. Odkazy vedou jen na kapitoly, ne na konkrétní návod. |
| Panel „?“ v postranním menu | `src/components/NapovedaPanel.tsx` | Hledání v průvodcích (bez diakritiky, i v jednotlivých krocích), průvodci k aktuální obrazovce, novinky | Hledá **jen v průvodcích**. Texty veřejné nápovědy v něm nejsou. |
| Interaktivní průvodci | `src/lib/pruvodci.ts` | 46 průvodců navázaných na stránku nebo podsekci Nastavení, filtrovaných podle rolí a modulů, s novinkami podle `novinkaOd` | Nejsilnější část. Zákazník je ale najde jen přes „?“. |
| AI agent | `supabase/functions/napoveda-agent`, `AGENT_ZAPNUTY` | Odpovídá podle katalogu průvodců a ručně psaného popisu funkcí | **Vypnutý natvrdo** (majitel neplatí API). Prompt ho popisuje jako „opravny elektroniky“. |
| Karta První kroky | nad seznamem zakázek | 5 bodů, odškrtávají se samy | Patří onboardingu. Nápověda na ni jen odkazuje. |
| Stránky funkcí | `web/funkce/*.html` | Marketing (zakázky, komunikace, sklad, pobočky, fakturace) | Nejsou nápověda, ale můžou na ni odkazovat. |

### 1.2 Zjištěné problémy

**Obsah, který neodpovídá aplikaci.** Před zveřejněním je potřeba ho opravit nebo
ověřit, protože jde o nejrychlejší výhru:

1. **Tarify a doplňky.** Text tvrdí „Od tarifu Business jde faktura odeslat do iDokladu
   nebo Fakturoidu“ a „Veřejné API (tarif Enterprise)“. Podle `jobi-interni:docs/TARIFY_DOPLNKY.md`
   (12/2026) má Starter účetní integraci a Jobi Web jako doplněk, Business má API
   jako doplněk a Jobi Web je samostatný nárok. Nápověda o Jobi Webu nemá ani slovo.
2. **Cesty v Nastavení si odporují.** Pro API tokeny uvádí jednou „Nastavení → Firma →
   Veřejné API“ a jindy „Nastavení → Lidé a přístupy → API“. V aplikaci je sekce
   „Jobi Web a API“ (`service_api`). Cesty k menu jsou psané ručně a s přejmenováním
   sekcí zastarávají.
3. **iDoklad.** Věta „API klíč … je dostupný až od tarifu Oblíbený“ popisuje cizí
   ceník a časem zastará. Je potřeba ověřit nebo přeformulovat obecně.
4. **Jedna věta k ověření** (nechci tvrdit, že je chybná): online rezervace s výběrem
   oprav „v tarifu Enterprise“. Ověřit proti `vynucovaniTarifu` a nárokům `web_*`.

**Chybějící témata** podle zadání:
- evidence zákazníků (detail, historie, sloučení, GDPR, anonymizace);
- Jobi Web;
- předplatné, tarify a doplňky (jen zmínky);
- automatizace a e-maily (jen odstavec);
- zaměstnanci (jen odstavec; chybí PIN, odměny a provize);
- pokladna (jen odstavec);
- dokumenty (bez úprav šablon);
- náhradní zařízení;
- nejčastější problémy (chybí úplně, je jen „napište nám“).

**Struktura:**
- Všechno je na jedné stránce. Hledání má jen prohlížeč (⌘F) a odkaz vede vždy na
  celou kapitolu.
- Aplikace a web mají dva oddělené zdroje textu (průvodci vs. `napoveda.html`). Panel
  „?“ tak nenajde odpověď, která je na webu napsaná.
- Kontextové odkazy existují jen jako seznam kapitol v Nastavení. Z obrazovky
  (SMS, Fakturace a DPH, Automatizace) se na návod nedostanete.
- Nikde se nehlídá, že nápověda odpovídá aplikaci. Text se mění ručně, bez kontroly
  v CI.

**Bezpečnost obsahu:** veřejná stránka neobsahuje interní architekturu, databázi ani
tajemství. Jediný hraniční detail je věta „Hlídá to databáze, ne jen aplikace“
(izolace poboček). Je to přínosné ujištění, ne popis mechanismu, a doporučuji ji
ponechat.

---

## 2. Návrh: jeden zdroj, tři výstupy

```
docs/napoveda/*.md  (zdroj pravdy: články v Markdownu s hlavičkou)
        │  scripts/napoveda-build (Node, součást buildu; bez placených služeb)
        ├─► web/napoveda/…html        veřejné centrum nápovědy (statické stránky na Cloudflare Pages)
        ├─► napoveda-index.json       index pro hledání (web i aplikace)
        └─► src/generated/napoveda.ts mapa obrazovka → články pro panel „?“ (přibalená do aplikace, funguje i offline)
```

Proč takhle:
- **Jeden text na jednom místě.** Průvodci zůstávají v `pruvodci.ts`, protože ukazují
  *kde* klikat. Články vysvětlují *proč a jak*. Oba zdroje se propojí přes id.
- **Statické HTML.** Rychlé, dobře se hledá přes Google, nic nestojí, běží na stávajícím
  Cloudflare Pages a vypadá stejně jako dnešní web (`site.css`, `kalibr*.css`).
- **Index jako JSON.** Stejný soubor použije hledání na webu, panel „?“ i budoucí
  AI asistent.

### 2.1 Formát článku

```markdown
---
id: sms-zapnuti                 # stálé id, nemění se při přejmenování
kategorie: sms-a-emaily
nazev: Jak zapnout SMS a kolik stojí
shrnuti: Jedna věta do výsledků hledání.
obrazovky: [settings:service_sms, sms]          # odkud se na článek odkazuje
pruvodci: [sms]                                 # id průvodců z pruvodci.ts
narok: sms                                      # volitelné: zobrazit poznámku „od tarifu…“ z jednoho zdroje
klicova_slova: [esemeska, zpráva, diakritika, limit]
overeno: 2026-12-07                             # kdy byl text naposledy ověřen proti aplikaci
---
## Zapnutí
…
## Proč zprávy chodí bez háčků
…
```

- Každý nadpis `##` je samostatně odkazovatelný (`/napoveda/sms#proc-bez-hacku`) a je
  to i jednotka pro hledání a pro AI asistenta.
- **Tarify se v článcích nepíšou ručně.** `narok:` vloží při buildu větu
  „V ceně tarifů … / doplněk …“ z jednoho zdroje (`src/lib/cenik.ts` /
  `vynucovaniTarifu`). Tím se zabrání chybě z bodu 1.2/1.
- **Cesty v menu se nepíšou ručně.** Zápis `{{nastaveni:service_sms}}` se vyrenderuje
  podle aktuálních názvů sekcí v `Settings.tsx`. CI selže, když klíč neexistuje.

### 2.2 Podoba centra (zachovat vizuální styl Jobi)

- **Úvod** `/napoveda`: velké hledací pole, pod ním karty 17 kategorií (ikona, název,
  3 nejčtenější články), blok „Nejčastější problémy“ a kontakt (Nahlásit chybu,
  e-mail).
- **Kategorie:** seznam článků se shrnutím.
- **Článek:**
  - drobečková navigace, obsah vpravo (na mobilu rozbalovací);
  - na konci „Spustit průvodce v aplikaci“ (hluboký odkaz, viz 4.2), související
    články a „Pomohlo vám to? ano/ne“;
  - hodnocení „ne“ otevře krátké pole, které jde přes `support-report`. Žádná nová
    služba ani cookies, obsah se neukládá k osobě.
- Stará adresa `/napoveda#sms` a ostatní kotvy zůstanou funkční. Na úvodní stránce
  bude malý skript, který starou kotvu přesměruje na nový článek, takže existující
  odkazy z aplikace (desktop 0.8.x) nerozbijeme.

---

## 3. Struktura a obsah kategorií

U každé kategorie: články (název → co pokrývá), odkud se na ně odkazuje (obrazovka
nebo podsekce Nastavení) a související průvodci. Fakta vycházejí z dnešní
`napoveda.html`, průvodců a kódu. U položek s ⚠ text před zveřejněním ověřím
přímo v aplikaci.

### 1. První kroky (`prvni-kroky`) – obsah sladit s onboardingem
- **Co je Jobi a jak je uspořádané**: levé menu, Dnes, Zakázky, Zákazníci, Nastavení, „?“.
- **Založení servisu**: název, zkratka čísel zakázek, údaje firmy; 30denní zkušební verze a co v ní není.
- **Vaše první zakázka za 3 minuty**: odkaz na průvodce `nova-zakazka`.
- **Pozvání kolegů**: krátce, s odkazem do kategorie 10.
- **Ukázková data**: přidání a smazání.
- **Desktopová aplikace, web a mobil**: co kde funguje, JobiDocs pro tisk.
- *Obrazovky:* Dnes, Nastavení → Firma. *Průvodci:* `uvod`, `dnes`, `nova-zakazka`.
- **Podle návrhu onboardingu (PR #59, zatím neschválený)** přibudou články:
  - **Obory a šablony**: výběr oboru, doplnění dalšího oboru s náhledem změn;
  - **Typy zařízení a vlastní pole**;
  - **Ukázková zakázka**.

  Kotvy článku První kroky budou odpovídat id položek checklistu (`zakazka`, `portal`,
  `firma`, `logo`, `nabidka`, `cenik`, `tisk`, `tym`). Navážou se až po schválení
  onboardingu. Dnešní id v `src/lib/onboardingKroky.ts` jsou `firma`, `zkratka`,
  `kontakt`, `jobidocs`, `zakazka` a `tym`.

### 2. Zakázky (`zakazky`)
- **Nová zakázka**: zákazník, zařízení z katalogu nebo ručně, více zařízení v jedné zakázce, fotky telefonem.
- **Detail zakázky a řádek kroků**: co je povinné, jak ho skrýt.
- **Stavy zakázek**: vlastní názvy, barvy, konečné stavy a jejich vliv na sklad.
- **Povinná pole**: proč nechat telefon.
- **Opravy, ceník a hodinová práce**: stopky, sazba, KPI.
- **Kontrola po opravě**: šablony, OK / Chyba / Neověřeno, protokol.
- **Náhradní zařízení**: seznam, kauce, smlouva, vrácení, pobočky a historie (kdo přidal a přesunul).
- **Reklamace**: založení, filtr, dokumenty.
- **Storno a důvod**, **historie změn**, **smazané zakázky a obnova**.
- **Filtry, zkratky a hledání v zakázkách**.
- *Obrazovky:* Zakázky, detail, `orders_*`. *Průvodci:* `zakazky`, `detail-zakazky`, `nova-reklamace`, `detail-reklamace`, `nastaveni-statusy`, `nastaveni-povinna-pole`, `nastaveni-prace`, `nastaveni-kontrola`, `nastaveni-nahradni`.

### 3. Zákazníci (`zakaznici`) – dnes chybí
- **Zákazník a jeho historie**: zakázky, zařízení, komunikace.
- **Firma a IČO** (⚠ ověřit, zda je doplnění z ARES; dnes text říká „ručně“).
- **Duplicitní zákazníci**: jak vznikají a jak je sloučit (⚠ ověřit, zda sloučení existuje).
- **Import zákazníků z CSV**.
- **GDPR**: export, anonymizace a doba uchování (vychází z `GDPR_ANONYMIZACE.md`, jen uživatelská část).
- *Obrazovky:* Zákazníci, `service_gdpr`. *Průvodci:* `zakaznici`, `nastaveni-gdpr`.

### 4. Nastavení servisních procesů (`procesy`)
- **Jak si Jobi přizpůsobit za 15 minut**: pořadí, které doporučujeme. Stavy, povinná pole, dokumenty, automatizace.
- **Moduly**: co jde vypnout, aby menu nebylo přeplněné (`appearance_modules`).
- **Zařízení a katalog**: značky, kategorie, modely, import.
- **Slevy**, **detail zakázky – co se zobrazuje**, **rozhraní a vzhled**.
- *Průvodci:* `zarizeni`, `nastaveni-detail`, `nastaveni-slevy`.

### 5. Cenové nabídky a schvalování (`nabidky`)
- **Sestavení nabídky**: z ceníku nebo ručně, přepis ceny.
- **Jak ji zákazník schválí nebo zamítne a kde to uvidíte**.
- **Přenesení schválené nabídky do oprav**: proč faktura sedí.
- **Když zákazník nereaguje**: upomínka automatizací.

### 6. Automatizace a komunikace (`automatizace`)
- **Co je automatizace**: spouštěč stavem nebo časem, šablona, kanál.
- **Doporučená sada**: přijato, hotovo k vyzvednutí, upomínka po X dnech, žádost o recenzi. Všechno vypnuté, dokud to zákazník nezapne.
- **Šablony zpráv a proměnné**.
- **Proč automatizace neodeslala zprávu**: patří i do Nejčastějších problémů.
- **Týmový chat**, **kontakty**, **pravidelný report e-mailem**.
- *Průvodci:* `nastaveni-automatizace`, `nastaveni-sablony`, `nastaveni-chat`, `nastaveni-report`.

### 7. SMS a e-maily (`sms-a-emaily`)
- **Zapnutí SMS, balíček a limit**: strop, nic se nedoúčtuje.
- **Proč bez háčků** (segmenty).
- **Odpovědi zákazníků a SMS chaty**.
- **Odhlášení zákazníka (STOP)**: zákazník napíše STOP, další SMS mu nechodí a obnoví je START. Nápověda popíše jen chování pro uživatele, ne směrování ani sdílení čísel.
- **E-maily zákazníkům**: odkud odcházejí, odpovědi, co dělat, když skončí ve spamu (⚠ ověřit odesílací adresu).
- *Obrazovky:* `service_sms`, `service_phone_numbers`, SMS chaty. *Průvodce:* `sms`.

### 8. Faktury a pokladna (`faktury-a-pokladna`)
- **Faktura ze zakázky**, **číselné řady, splatnost, DPH, neplátce**.
- **QR platba**, **variabilní symbol a jeho první číslice**.
- **Zálohová faktura a vyúčtování**, **dobropis**.
- **Souhrnná faktura** (průvodce `faktury-souhrnna`).
- **Pokladna**: více pokladen, pohyby, zálohy a doplatky, storno, denní uzávěrka.
- **Více IČO / firem** (`service_firmy`).
- Odkaz na kategorii 15 (účetní integrace).
- *Průvodci:* `faktury`, `faktury-souhrnna`.

### 9. Sklad a náhradní díly (`sklad`)
- **Produkty, nákupní ceny a vazba na model a opravu**.
- **Rezervace vs. odpis**: kdy díl zmizí ze skladu.
- **Minimum, doobjednání a objednávky u dodavatele**.
- **Inventura**.
- **Sklady po pobočkách a přesuny**.
- **Import produktů**.
- **Marže ve statistikách**.
- *Průvodci:* `sklad`, `sklad-objednavky`, `sklad-inventura`, `statistiky`.

### 10. Zaměstnanci a oprávnění (`tym`)
- **Pozvání kolegy a co mu přijde**.
- **Role: owner, administrátor, člen** a jednotlivá práva člena.
- **Přístup jen k některým pobočkám**.
- **PIN a sdílený počítač na příjmu** (⚠ ověřit aktuální chování).
- **Odměny a provize**.
- **KPI techniků**.
- **Když kolega odejde**: odebrání přístupu; jeho jméno v historii zůstává.
- *Průvodci:* `nastaveni-tym`, `nastaveni-odmeny`, `provize`, `nastaveni-profil`.

### 11. Pobočky (`pobocky`)
- **Kdy pobočky potřebujete a co se odděluje**: zakázky, sklad, faktury, IČO, hlavička.
- **Domovská pobočka a přepínání**.
- **Zásilky mezi pobočkami a DPD**.
- **Pobočky v tarifech** (z jednoho zdroje).
- *Průvodci:* `nastaveni-pobocky`, `zasilky`, `zasilky-prevzit`, `zasilky-z-detailu`.

### 12. Dokumenty a JobiDocs (`dokumenty`)
- **Přehled dokumentů**: zakázkový list, diagnostický protokol, záruční list, reklamační doklady, smlouva o zápůjčce, faktury.
- **Úprava šablon dokumentů**.
- **Tisk z prohlížeče vs. JobiDocs**.
- **Instalace a automatický tisk JobiDocs**.
- **Proč netiskne**: patří do Nejčastějších problémů.
- *Průvodci:* `nastaveni-tisk`, `nastaveni-sablony`.

### 13. Zákaznický portál (`portal`)
- **Co zákazník na portálu vidí**: termín, nabídka, QR platba, fotky, podpis převzetí.
- **Jak mu odkaz poslat**.
- **Podpis převzetí do opravy**.
- **Bezpečnost odkazu pro zákazníka**: odkaz znají jen ti, komu ho pošlete. Bez technických podrobností.

### 14. Jobi Web (`jobi-web`) – dnes chybí
- **Co je Jobi Web**: formulář „Pošlete nám zařízení“, ceník na vašem webu, online rezervace.
- **Vložení na web**: zkopírovat kód, WordPress, Webnode a podobně, obecně.
- **Online rezervace a Kalendář**: potvrzení, založení zakázky.
- **Objednávky z webu**.
- **V jakém tarifu** (z jednoho zdroje).
- *Obrazovky:* `service_api` (Jobi Web a API), `orders_rezervace`, Kalendář. *Průvodci:* `nastaveni-rezervace`, `objednavky-z-webu`, `kalendar`.

### 15. API a účetní integrace (`api-a-ucetnictvi`)
- **iDoklad a Fakturoid**: co se odesílá a co ne (zálohy a dobropisy ne), kde vzít API klíč.
- **Veřejné API**: k čemu je, tokeny a jejich odvolání, odkaz na dokumentaci v aplikaci.
- **Webhooky**: jen co to je a kde se zapínají, bez interních detailů.
- *Průvodce:* `nastaveni-api`.

### 16. Předplatné, tarify a doplňky (`predplatne`) – dnes chybí
- **Zkušební období**: 30 dní, co v něm je a co ne.
- **Tarify a co obsahují**: tabulka generovaná z jednoho zdroje, nikdy ručně.
- **Doplňky**: SMS balíčky, pobočka, Jobi Web, účetní integrace, API.
- **Změna tarifu a co se stane s daty po přechodu na nižší tarif** (⚠ ověřit podle `jobi-interni:docs/TARIFY_VYNUCOVANI.md`, jen uživatelský pohled).
- **Fakturace předplatného**: jen obecně. Automatizaci řeší jiná session; text doplním, až bude hotová.
- *Průvodce:* `nastaveni-predplatne`.

### 17. Nejčastější problémy (`problemy`) – dnes chybí
Formát „příznak → příčina → řešení“, každý problém se odkazem na obrazovku.
Seznam doplnit z reálných hlášení z `support-report` (počty bez obsahu) a z
`docs/DESKTOP_ZNAME_PROBLEMY.md`. První návrh:
- Nejde poslat SMS (chybí telefon, vyčerpaný balíček, zákazník poslal STOP, modul vypnutý).
- Automatizace neodeslala zprávu.
- Tisk nefunguje / JobiDocs nevidí tiskárnu.
- Kolega nevidí zakázky (pobočky a práva).
- Pozvánka nepřišla.
- Zapomenuté heslo / přihlášení na novém počítači.
- Díl se neodečetl ze skladu (stav není konečný).
- Faktura nejde odeslat do iDokladu / Fakturoidu.
- Zákazník neumí otevřít portál.
- Aplikace se neaktualizuje (desktop).
- Ztracená data? Smazané zakázky a obnova.
- Na konci vždy „Nahlásit chybu“: přiloží verzi a log.

---

## 4. Hledání a kontextové odkazy

### 4.1 Hledání
- **Na webu:** klientské hledání nad `napoveda-index.json` (nadpis, shrnutí,
  sekce `##`, klíčová slova). Bez externí služby a bez placení. Ladění podle
  dnešní funkce `hledejVPruvodcich`:
  - bez diakritiky a velikosti písmen;
  - shoda v názvu má vyšší váhu než shoda v textu;
  - minimální délka dotazu 2 znaky.
- **Slovník synonym** v repu (`docs/napoveda/_synonyma.yml`), např. esemeska → SMS,
  vyúčtování → faktura, technik → tým, kauce → náhradní zařízení. Dotaz se rozšíří
  o synonyma.
- **V aplikaci:** panel „?“ hledá v průvodcích **i v článcích** a ukáže jeden společný
  seznam. Průvodce se spustí, článek se otevře. Index je přibalený do buildu, takže
  hledání funguje i offline. Velikost odhaduji do 150 kB.
- **Bez výsledku:** nabídne „Nahlásit chybu / Zeptat se“ s předvyplněným dotazem.
  Zaznamená se jen anonymní počet a dotaz bez osobních údajů, aby bylo vidět, co
  chybí (volitelné, viz otázky v kapitole 13).

### 4.2 Kontextové odkazy z obrazovek
- **Panel „?“** už ví stránku a podsekci (`pruvodciProMisto`). Nad průvodce přidat
  „Články k této obrazovce“ z mapy `obrazovky:` z hlavičky článků.
- **Malé „?“ u složitých míst**, jen tam, kde se lidé opravdu ptají. První sada:
  - SMS (limit, diakritika);
  - Fakturace a DPH (neplátce, číselné řady);
  - Automatizace;
  - Povinná pole;
  - Pobočky v Týmu;
  - JobiDocs;
  - Jobi Web (vložení kódu);
  - API tokeny.

  Komponenta `<OdkazNaNapovedu clanek="sms-zapnuti#proc-bez-hacku" />` otevře článek
  v prohlížeči (desktop: `window.open`, jako dnes v `HelpSupportSettings`).
- **Z chybových hlášek:** u známých chyb (vyčerpaný SMS limit, JobiDocs nepřipojený,
  pozvánka) odkaz „Jak to vyřešit“ do kategorie Nejčastější problémy.
- **Z článku zpět do aplikace:** tlačítko „Spustit průvodce“ jako odkaz
  `https://appjobi.com/servis/?pruvodce=sms`. Webová verze ho spustí, desktop ukáže
  tip „otevřete v aplikaci ? → průvodce“. Deep link do desktopu teď neřešit.
- Starší desktopové klienty neřešíme. Jejich odkazy na staré kotvy zachová
  přesměrování z kapitoly 2.2.

---

## 5. Krátké návody a videa

**Princip:** video jen tam, kde text nestačí, tedy u pohybu na obrazovce. Délka
30–90 s, bez zvuku a s titulky, aby šlo pustit i na příjmu. Navrhuji tyto, v pořadí
podle priority:

| # | Návod | Kategorie | Formát |
|---|---|---|---|
| 1 | První zakázka od příjmu po výdej | Zakázky | video 90 s |
| 2 | Cenová nabídka a schválení zákazníkem (pohled servisu i zákazníka) | Nabídky / Portál | video 60 s |
| 3 | Automatizace „hotovo k vyzvednutí“ | Automatizace | video 45 s |
| 4 | Faktura ze zakázky a QR platba | Faktury | video 45 s |
| 5 | Pozvání kolegy a nastavení práv | Tým | video 45 s |
| 6 | Instalace JobiDocs a automatický tisk | Dokumenty | video 60 s |
| 7 | Vložení Jobi Webu / rezervací na web | Jobi Web | video 60 s |
| 8 | Díl ze skladu na zakázku a odpis | Sklad | GIF |
| 9 | Fotky telefonem do zakázky | Zakázky | GIF |
| 10 | Denní uzávěrka pokladny | Pokladna | GIF |
| 11 | Import zákazníků z CSV | Zákazníci | GIF |
| 12 | Náhradní zařízení a smlouva | Zakázky | GIF |

- **Natáčení:** z testovacího servisu s ukázkovými daty, nikdy z reálného zákazníka.
  Repo už má Playwright (`e2e`, `capture/`). Krátké GIFy a screenshoty jde generovat
  skriptem, takže se po změně UI dají přegenerovat.
- **Hosting:** soubory MP4 a WebM přímo na Cloudflare Pages (limit 25 MB na soubor,
  krátká videa ho splní), nebo v existujícím R2 bucketu. Žádná placená videoplatforma
  ani YouTube s cookies třetích stran.
- Hlavičky článku nesou `video:`, takže se videa objeví i v panelu „?“.

---

## 6. Příprava pro AI asistenta (zatím bez placeného API)

**Princip:** asistent odpovídá **jen z ověřených článků** a ke každé odpovědi dá odkaz
na zdroj. Když odpověď v článcích není, řekne to a nabídne podporu.

1. **Znalostní báze** = `napoveda-index.json`, rozdělený po sekcích `##`. Každá sekce
   má `id`, `overeno`, `narok` a `obrazovky`. Stejný soubor jako hledání, takže
   asistent nikdy neví víc ani jinak než nápověda.
2. **Výběr úryvků** = stejné hledání jako v kapitole 4.1 (bez embeddingů, zdarma).
   Do modelu jde nejvýš N nejlepších sekcí a katalog průvodců. Embeddings jsou
   volitelný krok později.
3. **Edge funkce `napoveda-agent`** se jen přepojí:
   - místo ručního popisu funkcí v promptu dostane vybrané sekce;
   - nová pravidla: odpovídej jen z úryvků, vždy uveď `[id článku]`, jinak „Tohle
     v nápovědě nemám“;
   - „opravny elektroniky“ v promptu se nahradí obecným „servisy a opravny“ (dohoda s onboardingem: v etapě E1, ne dřív);
   - dnešní limity (velikost katalogu, akce `spustit_pruvodce` a `otevrit_nastaveni`)
     zůstanou.
4. **Zůstává vypnutý** (`VITE_NAPOVEDA_AGENT`). Teď se nic neplatí ani nezapíná.
   Až se majitel rozhodne, stačí klíč a přepínač.
5. **Do modelu nikdy:** zakázky, zákazníci, telefonní čísla ani obsah zpráv. Platí to
   už dnes a zůstane to. Kontext tvoří jen stránka, role, moduly a hrubá nastavení.
6. **Ověřování kvality předem:** sada asi 40 testovacích otázek s očekávaným článkem
   (`docs/napoveda/_testovaci_otazky.yml`). Už dnes testuje **hledání** (vitest),
   později i asistenta.

---

## 7. Udržování dokumentace v souladu s aplikací

1. **Kontroly v CI** (rychlý skript ve stávajícím jobu „Typecheck, lint a testy“):
   - každý `obrazovky:` klíč existuje v `Settings.tsx` nebo v `NavKey`;
   - každý `pruvodci:` id existuje v `pruvodci.ts`;
   - každá podsekce Nastavení a každý průvodce má aspoň jeden článek (seznam výjimek
     je povolený);
   - interní odkazy a kotvy jsou platné a staré kotvy `/napoveda#…` mají přesměrování;
   - v textu nejsou ručně psané ceny (regex na „Kč“ mimo vygenerované bloky);
   - testovací otázky najdou očekávaný článek mezi prvními třemi výsledky.
2. **`overeno:`** u každého článku. Build vypíše články starší než 6 měsíců jako
   upozornění, ne jako chybu.
3. **Pravidlo pro PR** (doplnit do CLAUDE.md po schválení): změna UI nebo chování
   viditelného zákazníkovi = upravit nebo potvrdit dotčené články a jejich
   `overeno`. Šablona PR dostane řádek „Nápověda: upraveno / netýká se“.
4. **Novinky:** dnešní `novinkaOd` v průvodcích a `novinky.html` zůstávají. Článek
   může mít `novinka:` a objeví se v panelu „?“ mezi novinkami.
5. **Zpětná vazba:** „Pomohlo? ne“ a hledání bez výsledku dávají měsíční seznam
   chybějících článků. Jen počty a dotazy bez osobních údajů.

---

## 8. Co nápověda nezveřejní

Pravidla pro autory (budou i v hlavičce `docs/napoveda/README.md`):

- **Žádná interní architektura:**
  - Supabase, edge funkce, RLS, názvy tabulek, migrace, Cloudflare, R2;
  - názvy nároků (`web_formulare`…);
  - interní dokumenty `docs/*.md` (kromě `docs/napoveda/`).
- **Žádné bezpečnostní mechanismy:** jak se ověřují tokeny, jak funguje izolace,
  limity rychlosti, monitoring, zálohy (jen „data zálohujeme denně“, pokud to majitel
  chce uvést).
- **Žádné provozní detaily SMS:** sdílená čísla, kolize, směrování a dodavatel.
  Uživatel se dozví jen, co vidí: balíček, STOP a odpovědi.
- **Žádné neveřejné obchodní postupy:** individuální ceny, převody od konkurence
  (jen „napište nám“), root owner, interní nástroje majitele.
- Ukázky jen s fiktivními daty (jména, telefony z rozsahu pro ukázky, IČO ukázkové).

---

## 9. Implementační plán

Každá etapa = samostatný PR přes CI. Nasazení webu jen se schválením majitele a přes
session, která nasazování koordinuje.

| Etapa | Obsah | Rozsah | Závislosti |
|---|---|---|---|
| **E0 – Opravy dnešní stránky** | Opravit tarify a cesty z kap. 1.2 přímo v `web/napoveda.html`, doplnit krátký odstavec Jobi Web a odkaz na předplatné. | malý (½ dne) | ověření v aplikaci; tarify podle main |
| **E1 – Zdroj a build** | `docs/napoveda/` + formát + `scripts/napoveda-build`. Generuje statické stránky ve stávajícím stylu, index a přesměrování starých kotev. Převod dnešních 11 kapitol na články **beze změny obsahu**. CI kontroly z kap. 7.1. | střední (2–3 dny) | žádné |
| **E2 – Obsah** | Nové kategorie 3, 14, 16 a 17 a doplnění ostatních podle kap. 3. Každý článek ověřený v aplikaci (testovací servis), `overeno:` vyplněné. | velký (4–6 dní psaní) | E1; kategorie 1 a 16 po dohodě s onboardingem a tarify |
| **E3 – Hledání** | Hledání na webu a v panelu „?“ (články + průvodci), synonyma, testovací otázky ve vitestu. | střední (1–2 dny) | E1 |
| **E4 – Kontextové odkazy** | „Články k této obrazovce“ v panelu „?“, komponenta `OdkazNaNapovedu` na 8 místech, odkazy z vybraných chybových hlášek, `?pruvodce=` ve webové verzi. | malý–střední (1–2 dny) | E1, E3 |
| **E5 – Návody a videa** | Skript pro GIF a screenshoty z Playwrightu, prvních 5 videí z tabulky v kap. 5. | střední | E2; natáčení schvaluje majitel |
| **E6 – Příprava AI** | Rozdělení indexu, nový prompt a výběr úryvků v `napoveda-agent`. Agent **zůstává vypnutý**. Test sady otázek proti hledání. | malý (1 den) | E1, E3 |

Doporučené pořadí: E0 (rychlá oprava chyb, které zákazníky matou) → E1 → E3 → E2 po
kategoriích (nejdřív 17 Nejčastější problémy, 16 Předplatné, 14 Jobi Web,
3 Zákazníci) → E4 → E5/E6.

---

## 10. Koordinace s onboardingem

Rozdělení odsouhlasené se session onboardingu 7. 12. (PR #59, `docs/ONBOARDING_A_OBOROVE_SABLONY.md`, oddíly 5 a 6):

| Téma | Kdo |
|---|---|
| Registrace, výběr oborů, šablony, onboarding checklist, prázdné obrazovky, ukázková data a demo, průvodci prvního spuštění | onboarding |
| Články centra nápovědy, hledání, kontextové „?“ odkazy, videa a návody, příprava AI, proces aktualizace | nápověda |
| Kategorie 1 „První kroky“ | text píše nápověda, kroky a názvy přebírá z návrhu onboardingu |
| Položky checklistu | onboarding; každá položka odkazuje na článek nápovědy (`/napoveda/<id>`) |
| Oborové texty | onboarding dodá terminologii. Nápověda zůstává obecná („zařízení“, „zakázka“), oborové články jen tam, kde se proces liší |
| Průvodci (`pruvodci.ts`) | sdílené. Nové průvodce přidává onboarding, nápověda jen odkazuje na id, ať nevznikají konflikty v souboru |

---

## 11. Testovací scénáře

1. Build vygeneruje všechny články. Staré odkazy `/napoveda#sms`, `#faktury` atd.
   vedou na odpovídající článek.
2. CI selže na neexistujícím klíči obrazovky, id průvodce, rozbité kotvě nebo ručně
   psané ceně.
3. Hledání: `sms limit`, `esemeska`, `faktura neplatce`, `kauce`, `jobidocs netiskne`,
   `pozvanka neprisla` najdou očekávaný článek v top 3 (vitest nad sadou otázek).
4. Panel „?“ na stránce SMS ukáže článek o SMS i průvodce `sms`. Offline (desktop bez
   sítě) hledání v článcích funguje.
5. Odkaz „?“ v Nastavení → SMS otevře článek na správné sekci (desktop i web).
6. Člen bez práv vidí v panelu jen průvodce, na které má právo. Články vidí všechny,
   protože jsou veřejné, a tím nic nevyzradí.
7. Mobil (375 px): úvod, kategorie a článek jsou čitelné, obsah je rozbalovací a
   hledání použitelné.
8. Kontrola obsahu: v `web/napoveda/` se nenajdou slova `supabase`, `RLS`, `edge`,
   `twilio`, `service_role`, `token=` (test v CI).

---

## 12. Rizika a omezení

- **Zastarání textu** je hlavní riziko. Zmírňují ho kontroly v CI, `overeno` a
  pravidlo pro PR. Garanci to ale nedává, chování (ne jen názvy) musí ověřit člověk.
- **Tarify se ještě vyvíjejí** (PR #52, automatizace fakturace v jiné session).
  Kategorii 16 dokončit až po jejich ustálení. Generování z jednoho zdroje omezí
  přepisování.
- **Duplicita s průvodci:** články musí vysvětlovat, ne opisovat kroky průvodců.
- **Desktop vs. web:** kontextové odkazy otevřou prohlížeč, ne okno uvnitř aplikace.
  Je to vědomé zjednodušení.
- **Videa stárnou** s každou změnou UI. Proto jich je málo a GIFy jsou generované
  skriptem.
- **AI asistent** zůstane vypnutý. Jeho kvalita závisí na úplnosti článků, a proto
  jde E6 až po E2.

---

## 13. Ke schválení

1. Architektura „Markdown v repu → statické stránky + index“ (kap. 2) místo ručně
   psaného HTML.
2. Etapa E0: opravit dnes chybné údaje o tarifech a cestách v nastavení hned, jako
   samostatný malý PR.
3. Seznam 17 kategorií a článků (kap. 3), včetně pořadí psaní.
4. Anonymní záznam hledání bez výsledku a hodnocení „Pomohlo?“ (kap. 4.1, 7.5): ano / ne.
5. Videa: hosting na vlastním Cloudflare Pages / R2 a natáčení z testovacího servisu.
6. Doplnit do CLAUDE.md pravidlo „Nápověda: upraveno / netýká se“ u PR.
