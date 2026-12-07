# Onboarding a oborové šablony – návrh a implementační plán

Stav: návrh (7. 12. 2026), nic není implementováno. Větev `onboarding/obory-navrh`.

## 1. Audit současného stavu

### Registrace a první spuštění

1. **Registrace** (`src/components/Login.tsx`, `/servis/?registrace=1`): e-mail, heslo,
   nepovinný kód pozvánky. Nic o servisu.
2. **Založte si servis** (`src/components/FirstServiceSetup.tsx`): jediné pole – název.
   Volá `zalozServis()` → edge `service-create`: založí `services`, členství owner,
   zkušební nároky na 30 dní, `config.companyData.name`. Klient dopíše zkratku.
3. **První načtení stavů** (`StatusesStore`): když servis nemá stavy, zavolá
   `statuses-init-defaults` → 7 obecných stavů (Přijato, Diagnostika, Oprava, Testování,
   Připraveno, Dokončeno, Zrušeno).
4. **Průvodci a checklist** (`pruvodci.ts`, `onboardingKroky.ts`, `OnboardingChecklist`)
   + tlačítko **ukázková data** (`demoData.ts`) – vždy „Ukázka (Apple)“, iPhony a opravy
   displeje.

### Co je dnes laděné na elektroniku

| Místo | Dnes | Problém pro jiné obory |
|---|---|---|
| Ukázková data | Apple, iPhone, displej, baterie | cykloservis vidí mobily |
| Kontrola po opravě (`kontrolniSeznamy.ts`) | Telefon a tablet, Notebook, Obecná | nic pro kolo, pračku, kočárek |
| Příjem zakázky (`NovaZakazkaZarizeni.tsx`) | „IMEI / SN“, „Heslo / kód“, „Výměna displeje, výměna baterie“, „Nabíječka, pouzdro“ | natvrdo v kódu |
| Diagnostika (`DetailDiagnostika.tsx`) | volný text | bez osnovy |
| Stav zařízení, příslušenství (`config.deviceOptions`) | prázdné seznamy | nový servis začíná od nuly |
| Stavy zakázek | 7 obecných | chybí „Čeká na díl“, „Čeká na schválení“ |
| Katalog (`device_brands → device_categories → device_models`, `repairs.price` povinná) | prázdný | ceník se nedá rozumně předvyplnit bez vymyšlených cen |

Co je **univerzální** a nemění se: zakázky, zákazníci, sklad, fakturace, pokladna,
dokumenty, SMS/e-maily, portál, tým.

## 2. Návrh

### Výběr oboru

Krok „Založte si servis“ dostane pod název volbu oboru (6 dlaždic, povinná, výchozí nic):

- Servis elektroniky (`elektronika`)
- Servis domácích spotřebičů (`spotrebice`)
- Cykloservis (`kola`)
- Servis kočárků (`kocarky`)
- Servis nářadí a zahradní techniky (`naradi`)
- Ostatní servisy (`ostatni`)

Text pod volbou: „Podle oboru přednastavíme stavy, kontroly a nabídky při příjmu. Vše
půjde změnit v Nastavení.“ Volba je v kroku servisu, ne v registraci účtu – pozvaný
technik obor nevybírá a jeden účet může mít víc servisů. Web může předvyplnit obor
odkazem `/servis/?registrace=1&obor=kola` (z oborových stránek).

### Uložení

- `services.obor text null` s checkem na 6 hodnot. **Existující servisy mají `null`** a
  chovají se přesně jako dnes.
- `service_settings.config.oborSablona = { obor, verze, zalozeno }` – záznam, co se
  přednastavilo (pro podporu a pozdější doplnění).

### Co se přednastaví (oborová šablona)

Šablony v jednom verzovaném souboru `supabase/functions/_shared/obory.ts` (čte ho
edge funkce i klient, testuje vitest). Zakládá je **jen `service-create` při založení
nového servisu** (service role, ve stejném požadavku). Na existující servisy nic nesahá.

| Oblast | Kam se zapíše | Obsah |
|---|---|---|
| Stavy zakázek | `service_statuses` (místo `statuses-init-defaults`) | obecné klíče `received/diagnosis/repair/ready/completed/cancelled` (na nich stojí odměny, statistiky, ukázková data) + oborové, např. `waiting_part` „Čeká na díl“, `waiting_approval` „Čeká na schválení ceny“ |
| Typy oprav (nabídka při příjmu) | `config.typyOprav: string[]` | našeptávač v poli „Požadovaná oprava“; **bez cen** |
| Stav zařízení, příslušenství | `config.deviceOptions` (už existuje) | např. kolo: „odřený rám“, „prasklý plášť“ / „brašna“, „zámek“, „cyklopočítač“ |
| Popisky příjmu | `config.prijemPole` (nové) | kolo: „Výrobní číslo rámu“, bez „Heslo / kód“; spotřebiče: „Výrobní číslo / typové číslo“ |
| Kontrola po opravě | `config.kontrolniSeznamy` (už existuje) | oborové šablony s klíčovými slovy |
| Osnova diagnostiky | `config.diagnostikaOsnova` (nové) | předvyplněný text v diagnostickém protokolu, např. kolo: „Brzdy / Řazení / Kola a ložiska / Pohon / Rám a vidlice“ |
| Ukázková data | `demoData.ts` podle oboru | kolo: „Ukázka (Trek)“, „Seřízení řazení“…; ceny jen u ukázky, smažou se tlačítkem jako dnes |
| Kategorie zařízení | `device_brands/categories` | **nepředvyplňovat** (viz níže) |

Proč ne ceník a kategorie: katalog je hierarchie značka → kategorie → model a oprava
vyžaduje cenu. Předvyplnění by znamenalo vymyslet ceny a značky, které servis nemá –
zákazník by je musel mazat. Typy oprav jako návrhy (`config.typyOprav`) dají rychlý
start bez falešných cen; ceník si servis postaví z nich nebo importem CSV (Migrace).

### Návrh obsahu šablon (k připomínkování)

| Obor | Oborové stavy navíc | Typy oprav (výběr) | Kontrola po opravě |
|---|---|---|---|
| Elektronika | Čeká na díl, Čeká na schválení | výměna displeje, baterie, konektoru, čištění po vodě, diagnostika, záloha dat | dnešní Telefon/tablet, Notebook |
| Spotřebiče | Čeká na díl, Čeká na schválení, Objednán výjezd | diagnostika, výměna čerpadla, topného tělesa, ložisek, těsnění, čištění | těsnost, ohřev, odčerpání, hlučnost, elektrická bezpečnost |
| Kola | Čeká na díl, Čeká na schválení | servisní prohlídka, seřízení řazení/brzd, výměna řetězu, plášť/duše, centrování kola, servis vidlice, e-kolo diagnostika | brzdy, řazení, utažení, kola a ložiska, světla, (e-kolo) baterie a motor |
| Kočárky | Čeká na díl | výměna kola, ložisek, opravy brzdy, rámu, potahu, čištění | brzda, zámky skládání, kola, popruhy a přezky, korba |
| Nářadí a zahrada | Čeká na díl, Čeká na schválení | servis sekačky, broušení nože, výměna oleje/svíčky/filtru, karburátor, akumulátor, řetěz pily | start a chod, bezpečnostní prvky, nože/řetěz, únik oleje, elektrická bezpečnost |
| Ostatní | – | jen „Diagnostika“, „Oprava“ | Obecná kontrola (jako dnes) |

Obsah je návrh – před implementací ho majitel (případně spřátelené servisy) potvrdí.
Nevymýšlíme reference ani ceny.

### Úpravy a pozdější změna oboru

- Všechno přednastavené jsou běžná data a nastavení – upravují se na stávajících
  obrazovkách (Stavy, Kontrolní seznamy, Zařízení a příjem).
- Nastavení → Základní údaje: pole „Obor“ + tlačítko „Doplnit šablonu oboru“, které
  jen **přidá chybějící** položky (stavy podle klíče, seznamy bez duplicit), nic nemaže
  ani nepřepisuje. RPC jen pro owner/admin, idempotentní.

## 3. Bezpečnost a existující servisy

- Žádná migrace dat: `obor` je `null`, `config` se nemění, `statuses-init-defaults` zůstává
  pro servisy bez oboru.
- Klient: bez `config.prijemPole` / `typyOprav` / `diagnostikaOsnova` platí dnešní texty.
- Šablonu zakládá jen `service-create` pro servis, který právě vznikl; „Doplnit šablonu“
  je jen additivní a jen pro owner/admin.
- Chyba při zakládání šablony servis neruší (jako dnes `companyData`): servis vznikne
  s obecnými stavy, chyba se zaloguje a majitel může šablonu doplnit.

## 4. Implementační plán

**F1 – výběr oboru a základ (≈1–1,5 dne)**
1. Migrace: `services.obor` (check, null), RPC `jobi_obor_doplnit(service_id)` (owner/admin, additivní).
2. `_shared/obory.ts`: typy, 6 šablon, verze; vitest (unikátní klíče stavů, každý obor má
   `received` + koncový stav, žádné ceny, popisky neprázdné).
3. `service-create`: parametr `obor` (validace, výchozí `ostatni`), zápis stavů a configu.
4. `FirstServiceSetup`: volba oboru, `?obor=` z odkazu; `zalozServis(nazev, obor)`.
5. SQL test: založení nového servisu s oborem, idempotence doplnění, cizí servis beze změny.

**F2 – příjem a diagnostika podle configu (≈1 den)**
6. `NovaZakazkaZarizeni`: popisky/viditelnost z `config.prijemPole`, našeptávač `typyOprav`.
7. `DetailDiagnostika`: předvyplnění osnovy u prázdného protokolu.
8. `kontrolniSeznamy`: oborové šablony (výchozí zůstávají).
9. `demoData`: ukázka podle oboru (stopa a mazání beze změny).

**F3 – dokončení (≈0,5 dne)**
10. Nastavení → Obor + „Doplnit šablonu oboru“.
11. `onboardingKroky`: krok „Doplňte ceny k typům oprav / importujte ceník“.
12. Web: oborové odkazy na registraci s `?obor=`.
13. E2E: registrace s oborem Cykloservis → první zakázka bez nastavování.

Nasazení: migrace → edge `service-create` → web; vše přes PR, produkci koordinuje
určená session. Rollback: `obor` a nové config klíče se ignorují, `service-create`
z předchozí verze.

## 5. Otázky na majitele

1. Potvrdit obsah šablon (tabulka výše) – případně doplnit od reálných servisů.
2. Typy oprav bez cen (návrh), nebo i orientační ceny jako ukázku?
3. Má být obor povinný, nebo s možností „vybrat později“ (= Ostatní)?
4. Má „Doplnit šablonu oboru“ jít i existujícím servisům (dobrovolně), nebo jen novým?
