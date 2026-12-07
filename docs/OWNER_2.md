# Jobi Owner 2.0

Řídicí centrum Jobi na `appjobi.com/servisadmin`. Tenhle dokument drží na
jednom místě: co je hotové, odkud se berou data, co chybí a v jakém pořadí
se bude pokračovat. Stará záložka Owner (Nastavení → Owner) běží souběžně,
dokud majitel nový Owner nepotvrdí.

## 1. Stav první etapy

| Obrazovka | Stav | Poznámka |
|---|---|---|
| Shell, navigace, ⌘K, adresy | **nové** | `src/admin/AdminApp.tsx`, `smerovani.ts`, `Paleta.tsx` |
| Designový systém | **nové** | `src/admin/admin.css` (prefix `ow-`), `ui.tsx`, `format.ts` |
| Přehled | **nové** | 4 ukazatele s definicí, K vyřízení, aktivita zákazníků |
| Servisy | **nové** | tabulka, pohledy, řazení, hledání, sloupce, boční náhled |
| Detail servisu – Souhrn | **nové** | KPI, aktivita 13 týdnů, platby 12 měsíců, moduly, chyby |
| Detail – Tarif a moduly / Integrace / Tým a správa | původní panel | beze změny funkcí |
| Peníze – Platby, Faktury, Provize | původní panel | beze změny funkcí |
| Peníze – Ekonomika | **nové, jen příjmy** | náklady se neevidují → výsledek „Chybí náklady“ |
| Provoz – Chyby, SMS, Spotřeba | původní panel | beze změny funkcí |
| Nastavení – Fakturace a automat, Moduly hromadně, DPD | původní panel | beze změny funkcí |

Etapa nemění databázi ani edge funkce a nic nezapisuje nad rámec toho, co
dělají původní panely.

## 1b. Stav druhé etapy – Service Intelligence (lokálně, nenasazeno)

| Obrazovka | Stav | Poznámka |
|---|---|---|
| Detail → **Aktivita a analytika** | **nové** | přepínač 7/30/90/365 dní, 6 ukazatelů, graf s výběrem metriky, definice ke každému číslu, zdraví a doporučené kroky, využití funkcí, životní cyklus, platformy |
| Detail → Souhrn | upraveno | aktivita 13 týdnů ze stejného zdroje jako analytika, box „Doporučené kroky“, u modulů stav používání |
| Analytika → **Využití funkcí** | **nové** | matice 18 funkcí (nárok / zapnuto / používá / zapnuto-nepoužívá / nedokončené / použití), číslo → seznam servisů |
| Analytika → **Jobi Live** | **nové** | události 1 h / 24 h / 7 dní, filtr servisu a typu, bez osobních údajů, obnova po minutě jen při otevřené a viditelné kartě |
| Analytika → **Onboarding** | **nové** | dnešní stav v krocích + seznam nedokončených nastavení (historická konverze se z dat zjistit nedá) |
| Servisy | upraveno | sloupec „Pozornost“ a pohled „K pozornosti“ (signály ze seznamu) |
| Ukázkový režim | upraveno | jediný poskytovatel dat, síťové požadavky na ostrý backend zablokované, původní panely v ukázce vypnuté s vysvětlením |

Etapa nemění databázi, edge funkce, ceny, nároky ani fakturaci a nic nezapisuje.

## 2. Matice zachování funkcí

Každá funkce staré záložky Owner a kde je v novém Owneru.

| Funkce | Kde je teď | Jak |
|---|---|---|
| Seznam servisů, hledání, počet členů, aktivní/neaktivní | Servisy | nové |
| Založení servisu + pozvánka majitele | Servisy → Nový servis (`#/servisy/novy`), i z ⌘K | původní okno |
| Přejmenování, deaktivace/aktivace, smazání | Detail → Tým a správa | původní |
| Export dat servisu (GDPR) | Detail → Tým a správa | původní |
| Tým: členové, role, pozvánky | Detail → Tým a správa | původní |
| Moduly: zapnutí, platnost, poznámka, limit, zdroj nároku | Detail → Tarif a moduly; hromadně Nastavení → Moduly hromadně | původní |
| Využití poboček a členů, napojené integrace | tamtéž | původní |
| Měsíční cena, den platby, poznámka | Peníze → Platby | původní |
| Stav platby za měsíc, zápis a zrušení platby, listování měsíci | Peníze → Platby | původní |
| Nahlášené „Zaplaceno“ k ověření | Přehled (úkol) + Peníze → Platby | nové + původní |
| Účet pro platby, ruční připomínka | Peníze → Platby | původní |
| Fakturační údaje, režim fakturace, tarif servisu | Peníze → Faktury | původní |
| Vystavení faktury (jednotlivě, hromadně), e-mail s PDF a QR | Peníze → Faktury | původní |
| Stav faktury, storno, dobropis, tolerance nezaplacení | Peníze → Faktury | původní |
| Převod ručních nároků na fakturaci a zpět | Peníze → Faktury | původní |
| MRR/ARR, přijaté platby, dluhy, kredity | Přehled, Ekonomika; podrobně Nastavení → Fakturace a automat | nové + původní |
| Vypínač automatu fakturace (vypnuto / náhled / ostrý) | Nastavení → Fakturace a automat | původní |
| Nespárované platby, jednorázové služby, chyby e-mailů, audit, export | Nastavení → Fakturace a automat | původní |
| Provize: nastavení, čekající, vyúčtování, ruční položky, import, e-mail | Peníze → Provize | původní |
| Chyby ze všech servisů, filtry, verze | Provoz → Chyby; souhrn v Přehledu a detailu | původní + nové |
| SMS čísla, kapacita, kolize, zadržené zprávy (s auditem zobrazení) | Provoz → SMS infrastruktura; úkol v Přehledu | původní + nové |
| Spotřeba úložiště a SMS | Provoz → Spotřeba; SMS i v detailu servisu | původní + nové |
| Přeprava DPD na servis | Detail → Integrace; všechny Nastavení → Přeprava DPD | původní |

## 3. Ukazatele se skutečným zdrojem dat

Pravidla pro všechna čísla: každé má definici (v nápovědě u čísla), zdroj,
období a úplnost. **Nula** = data jsou a nic se nestalo. **„–“ / nedostupné**
= data chybí nebo nejsou úplná – nikdy se nevydávají za nulu. Dny se počítají
v pražském čase (včetně přechodu na letní/zimní čas). Poslední založená
zakázka se nikdy nenazývá „poslední přihlášení“.

### 3.1 Přehled a seznam

| Ukazatel | Definice | Zdroj |
|---|---|---|
| MRR | součet měsíčních cen servisů s aktivní platbou; bez interních, testovacích a vypnutých; bez provizí | RPC `platby_prehled` + režim z `jobi_faktury_servisy` |
| Přijato za měsíc | platby zapsané za aktuální kalendářní měsíc | `platby_prehled` |
| Platící servisy | počet servisů v MRR | tamtéž |
| Obchodní stav | platící / zkušební / bez tarifu / interní / testovací / vypnutý | `services-list`, `entitlements-manage`, `jobi_faktury_servisy` |
| Stav platby | zaplaceno / čeká / k zaplacení / po splatnosti / k ověření | `platby_prehled` |
| Zakázky 30 dní a změna proti předchozím 30 | založené zakázky bez ukázkových a smazaných | `tickets.created_at`, 60 dní, stránkované čtení po 1 000 řádcích s rozpočtem 20 000 |
| Poslední zakázka | poslední založená zakázka za 60 dní | tamtéž |
| Chyby 24 h | hlášení aplikace | edge `error-logs-list` |
| Pozornost | nejhorší signál zdraví ze seznamu (3.4) | výpočet v prohlížeči |

**Úplnost:** PostgREST vrací nejvýš 1 000 řádků na dotaz – dřívější `limit(5000)`
tak tiše vracel 1 000. Nově se čte po stránkách; když se nevejde do rozpočtu,
čísla aktivity se **nezobrazí** („nutná serverová agregace“) místo
zkreslených hodnot.

### 3.2 Detail → Aktivita a analytika

| Ukazatel | Definice | Zdroj | Období |
|---|---|---|---|
| Poslední doložená aktivita | nejnovější z: úkon v historii zakázek (ne majitel Jobi), založená/dokončená zakázka, použití funkce | `ticket_history`, `tickets`, tabulky funkcí | celá historie |
| Aktivní dny | dny (Praha) s aspoň jedním úkonem v historii zakázek, bez úkonů majitele Jobi | `ticket_history.created_at` | zvolené |
| Založené / dokončené | počet zakázek s časem založení / dokončení v období | `tickets.created_at` / `completed_at` | zvolené + předchozí stejně dlouhé |
| Aktivní členové | různí autoři úkonů v historii zakázek (bez majitele Jobi) | `ticket_history.changed_by` | zvolené |
| Týden / měsíc | posledních 7 (30) dní proti předchozím 7 (30) | `tickets` | 7 a 30 dní |
| Graf | denní řada (u 365 dní týdenní) – založené, dokončené nebo úkony | tamtéž | zvolené |
| Platformy, verze | platformy z hlášení chyb; **verze se v hlášeních neplní → „neevidováno“** | edge `error-logs-list` | 30 dní |

### 3.3 Využití funkcí (Product Adoption)

Každá funkce má **vlastní jednotku** a vlastní definici použití; mezi sebou se
nesčítají ani nepřevádějí na procenta.

| Funkce | Nárok | Zapnuto / nastaveno | Doložené použití (jednotka) |
|---|---|---|---|
| Zakázky | základ | – | `tickets.created_at` (zakázka), navíc dokončené |
| Zákaznický portál | základ | – | `ticket_portal_events` typ `opened` (otevření), navíc schválení, podpisy |
| SMS | `sms` | číslo servisu, automatizace | `sms_messages` odchozí přes `sms_conversations` (odeslaná SMS) |
| Recenze | základ | – | `zadosti_o_recenzi.odeslano_at` |
| Sklad | základ | aspoň 1 produkt | `inventory_reservations` (rezervace dílu), navíc objednávky |
| Pobočky | `branches` | aspoň 2 pobočky | `ticket_shipments` (přesun) |
| Reklamace | základ | – | `warranty_claims` |
| Týmové funkce | `tym` | – | `ticket_work_sessions.started_at` (měření času); **týmový chat se záměrně neměří** (RLS ho majiteli neukazuje celý) |
| Automatizace | základ | pravidla | `automation_runs.ran_at` |
| PDF doklady | základ | – | `ticket_documents.updated_at` |
| Automatické PDF reporty | `pdf_reporty` | nastavený report | `statistiky_report_odeslani` ok |
| Přeprava DPD | základ | nastavení DPD | `ticket_shipment_dpd` mimo testovací |
| Online rezervace | základ | zapnuto v nastavení | `bookings` |
| Jobi Web – formulář | `web_formulare` | – | `web_objednavky` |
| Veřejné API | `api_catalog` nebo `api_inventory` | aspoň 1 token | `api_read_hits.minuta` (minuta s voláním, ne počet volání) |
| Faktury | `invoices` | IČO | `invoices` kind invoice mimo koncepty a smazané |
| Napojení na účetnictví | `accounting` | integrace | `invoices.exported_at` |
| Pokladna | základ | zapnuto v nastavení | `pokladna_pohyby` |

Stavy: **používá** (doložené použití v období) · **bez nároku** · **vypnuto** ·
**nedokončené nastavení** · **bez použití v období** · **nevíme** (data se
nenačetla nebo nejsou úplná – nikdy se nevydává za nepoužívání).

### 3.4 Zdraví servisu – signály místo skóre

Skóre 0–100 záměrně **není**: při dnešní historii (jednotky servisů, data od
2025, žádné časy přihlášení) by předstíralo přesnost. Místo něj sada
objektivních signálů; každý má pravidlo, důvod s čísly a případně krok.
Celkový stav = nejhorší signál (Vyžaduje pozornost / Sledovat / Bez varovných signálů).
Interní a testovací servisy se nehodnotí.

| Signál | Pravidlo | Váha |
|---|---|---|
| Platba po splatnosti | aktivní měsíční platba, po dni splatnosti chybí zápis | problém |
| Platba k ověření | servis nahlásil zaplacení, platba není zapsaná | pozor |
| Končí zkušební období | do 7 dní (po konci = problém) | pozor |
| Pokles aktivity (seznam) | < ½ zakázek proti předchozím 30 dnům, předtím aspoň 4 | pozor |
| Neobvyklý pokles (detail) | poslední **2 týdny** pod ½ průměru týdnů 3–13 zpět; jen servis s ≥ 8 týdny historie a obvykle ≥ 3 zakázkami týdně (jeden týden dovolené nespustí) | pozor |
| Platí, ale nezakládá zakázky | platící bez zakázky za 30 dní | pozor |
| Hodně chyb | ≥ 5 za 24 h (≥ 20 = problém) | pozor |
| Nedokončené základní nastavení | povinné kroky „První kroky“ chybí týden po založení | pozor |
| Nedokončené nastavení funkce | zaplaceno/zapnuto, chybí konfigurace | info |
| Chyba účetní integrace | poslední přenos skončil chybou | pozor |
| Limit SMS | ≥ 80 % měsíčního limitu (≥ 100 % problém) | pozor |
| Plný limit členů | dosažen limit tarifu | info |
| Chybí fakturační údaje | platící bez kompletních údajů | info |
| Krátká historie | servis < 56 dní – trend se nehodnotí | info |

Velikost servisu: aktivita se porovnává jen s jeho vlastní historií.
Víkendy a svátky: týdenní srovnání (celé týdny) je neutralizuje; sezónnost se
při 13 týdnech historie spolehlivě odhadnout nedá – to je důvod, proč skóre není.

### 3.5 Doporučené kroky
Jen ze signálů, které mají akci (odkaz do Owneru: platby, tarif a moduly,
integrace, chyby…). Nic se nespouští automaticky, nic se neposílá zákazníkům.
Když signál není, box se nezobrazí – žádná výplň.

### 3.6 Jobi Live
Typy: založená a dokončená zakázka, vystavená faktura, odeslaná SMS, nový člen,
aktivovaný modul, nový servis, objednávka z webu, schválená nabídka v portálu,
opakovaná chyba (≥ 3 stejného kódu). Jen servis, typ a čas. Načte se při
otevření a pak po minutě **jen při otevřené a viditelné kartě**; žádné realtime
kanály. Zobrazuje skutečný čas aktualizace. Dokončení onboardingu nemá v datech
čas → zatím se neukazuje. Okno nad rozpočet (3 000 událostí na typ) se označí
„neúplné“.

### 3.7 Onboarding a životní cyklus
Kroky (stejné jako karta **První kroky** v aplikaci, `src/lib/onboardingKroky.ts`):
založení → základní nastavení (údaje firmy, zkratka, kontakt) → první zakázka →
první dokončená → další moduly *(volitelné)* → placený tarif *(volitelné)* →
pravidelné používání (≥ 8 dní se založenou zakázkou za 30 dní).
Globální trychtýř ukazuje **jen dnešní stav**: časy splnění kroků se neukládají,
historickou konverzi proto nelze doložit (návrh sběru v 5.4).

### 3.8 Oprávnění root ownera (RLS)
Majitel Jobi je skrytým členem každého servisu, proto mu RLS pustí většinu
tabulek. Ověřené výjimky: týmový chat (jen část – proto se neměří), `branches`
(část → počty poboček z edge `entitlements-manage`), `service_settings`
(chybí 1 servis → krok „nedostupné“), `error_logs` (jen přes edge
`error-logs-list`). Čte se jen identifikátor servisu a čas, žádný obsah.

## 4. Bezpečnost – výsledky testů (7. 12. 2026)

Testováno skutečným voláním, ne čtením kódu. Databáze: simulace rolí v
transakci s `rollback` (`set role anon` / `authenticated` s JWT skutečného
vlastníka servisu a skutečného zaměstnance, kteří nejsou root). HTTP: `curl`
na produkční Supabase jen s veřejným anon klíčem.

### 4.1 Databáze (RLS a RPC)

| Kontrola | Nepřihlášený | Vlastník servisu | Zaměstnanec |
|---|---|---|---|
| `platby_prehled`, `jobi_faktury_servisy`, `jobi_spotreba_prehled` | odmítnuto (bez práva spustit) | odmítnuto „Jen majitel aplikace.“ | odmítnuto |
| `sms_owner_prehled` | odmítnuto | odmítnuto „Jen pro majitele aplikace.“ | odmítnuto |
| `je_root_owner()` | odmítnuto | `false` | `false` |
| cizí zakázky, historie, nároky, chyby | 0 řádků | 0 | 0 |
| cizí platby, `jobi_faktury` | odmítnuto | 0 | 0 |
| `app_nastaveni`, `sms_owner_audit` | odmítnuto | odmítnuto | odmítnuto |

Root owner (kontrola opačným směrem) data vidí – shoda s čísly v aplikaci.

### 4.2 HTTP zvenku

| Volání | Výsledek |
|---|---|
| REST bez klíče | 401 |
| REST s anon klíčem: `tickets`, `ticket_history`, `services`, `service_entitlements`, `error_logs`, `sms_messages`, `service_settings` | 200 a **prázdný výsledek** (RLS) |
| REST s anon klíčem: `platby`, `jobi_faktury`, `app_nastaveni` | 401 permission denied |
| RPC `platby_prehled`, `sms_owner_prehled`, `jobi_faktury_servisy`, `jobi_spotreba_prehled`, `je_root_owner` | 401 permission denied |
| Edge `services-list`, `entitlements-manage`, `error-logs-list`, `jobi-faktury`, `service-manage` bez přihlášení | 401 |
| Edge funkce s přihlášeným ne-rootem | kontrola `ROOT_OWNER_ID` na serveru (403) – ověřeno v kódu funkcí, ne voláním (nepoužívám cizí přihlášení); `services-list` vrací jen vlastní členství |

### 4.3 Adresy

| Adresa | Výsledek |
|---|---|
| `appjobi.com/servisadmin/` i přímo `…/servisadmin.html` | 302 na přihlášení Cloudflare Access |
| `www.appjobi.com/servisadmin/` | 522 (host nesměruje na web) |
| `jobi-web.pages.dev/servisadmin/…`, náhledové adresy větví (`<větev>.jobi-web.pages.dev`), `jobi-eq4.pages.dev` | 404 – nový Owner **zatím není nasazený** nikde |

**Riziko po nasazení:** `jobi-web.pages.dev` a náhledové adresy větví Access
nechrání, statický balíček adminu by tam byl ke stažení. Data zůstanou
chráněná (4.1, 4.2), ale doporučuji před nasazením přidat do **stávající**
Access aplikace „Jobi admin“ i cesty `jobi-web.pages.dev/servisadmin` a
`*.jobi-web.pages.dev/servisadmin` (týká se jen admin cesty, běžné aplikace
Jobi se nedotkne). Změna Cloudflare čeká na schválení – nic jsem neměnil.

Ukázkový režim: existuje jen ve vývojovém serveru (`import.meta.env.DEV`),
v produkčním buildu není (ověřeno v `dist`). V ukázce se požadavky na ostrý
backend zablokují už ve `fetch`/`WebSocket` – při průchodu všemi obrazovkami
jen 2 zablokované pokusy (ověření přihlášení), žádný skutečný požadavek.

## 5. Výkon – měření (7. 12. 2026, ostrá data, vývojový server)

Měřeno na produkčních datech (9 servisů, ~5 000 zakázek, ~20 000 záznamů
historie) dočasným měřákem `fetch` (velikost těl odpovědí). Vývojový server
React StrictMode připojuje komponenty dvakrát – načítání Přehledu se proto
ve vývoji čte 2× (produkce 1×); analytika už souběžné stejné načtení sdílí.

| Krok | Požadavků | Přenos | Hotovo za |
|---|---|---|---|
| Start + Přehled | 22 (11 v produkci) | 396 kB (~200 kB) | 2,1 s |
| Servisy (po Přehledu) | 0 | 0 | okamžitě |
| Detail servisu – Souhrn (90 dní) | 53 | 123 kB | 0,6 s |
| → Aktivita a analytika 30 dní | 50 | 55 kB | 0,6 s |
| → přepnutí na 7 dní | 50 | 31 kB | 0,5 s |
| → zpět na 30 dní (cache 5 min) | 0 | 0 | okamžitě |
| Přepnutí na jiný servis | 59 | 6 kB | 0,4 s |
| Využití funkcí 30 dní | 34 | **932 kB** | 1,5 s |
| Využití funkcí 90 dní | 35 | **1 043 kB** | 1,4 s |
| Jobi Live 24 h | 20 | 163 kB | 0,8 s |
| Onboarding | 1 | 3 kB | 0,1 s |

Ukázka 300 servisů: přepnutí pohledu/řazení seznamu ~60–70 ms, seznam
vykresluje po stránkách.

Závěry: analytika se čte **jen na obrazovce, která ji potřebuje** (Přehled ani
seznam ji nenačítají). Počet požadavků detailu (~50) je dán dvěma dotazy na
funkci (počet + poslední výskyt) – malé odpovědi, paralelně. **Využití funkcí
roste s počtem řádků** (čtou se všechny události období) – při stovkách
servisů nebo dlouhé historii narazí na rozpočet a ukáže „nutná serverová
agregace“. Řešení je 6.1.

## 6. Navržené migrace (nenasazené, čekají na samostatné schválení)

Žádná z nich není ve složce `supabase/migrations` a nic z toho se nespustilo.

### 6.1 Serverová agregace aktivity a využití (doporučeno jako první)

**Porovnání variant**

| Varianta | Pro | Proti | Verdikt |
|---|---|---|---|
| A. Agregační RPC nad stávajícími tabulkami | žádná druhá evidence, vždy aktuální (smazání a pozdní změny se projeví hned), bez backfillu, pražské dny v SQL | počítá při každém otevření (s indexy ms až desítky ms) | **zvoleno** |
| B. Indexované dotazy z prohlížeče (dnes) | bez migrace | přenos roste s počtem řádků (1 MB už teď), stovky servisů nezvládne | ponechat jako zálohu |
| C. Denní souhrnná tabulka (cron) | rychlé čtení dlouhé historie | druhá evidence, backfill, přepočet při smazání/pozdní změně, časové pásmo zapečené při zápisu | ne teď |
| D. Inkrementální souhrny (triggery) | vždy čerstvé | zátěž zápisu horkých tabulek (`tickets`), složitost, riziko pro běžnou aplikaci | ne |

**Návrh A** – tři funkce, `security definer`, `stable`, `set search_path = public`,
první řádek `if not je_root_owner() then raise exception 'Jen majitel aplikace.'`,
`revoke execute … from public, anon; grant execute … to authenticated`.
Vrací jen identifikátory, počty a časy.

1. `owner_aktivita_servisu(p_od timestamptz, p_do timestamptz)` → na servis:
   založené, dokončené, aktivní dny, poslední založená a dokončená, počet
   aktivních členů (z `ticket_history.changed_by`, bez root ownera).
   Nahradí čtení zakázek v Přehledu a seznamu.
2. `owner_denni_rada(p_service_id uuid, p_od timestamptz, p_do timestamptz)` →
   `(den date, zalozene, dokoncene, ukony, lide)`, den = `(cas at time zone 'Europe/Prague')::date`.
   Nahradí stránkované čtení v detailu.
3. `owner_pouziti_funkci(p_od timestamptz, p_service_id uuid default null)` →
   `(service_id, funkce text, pocet bigint, posledni timestamptz)` jako
   `union all` 18 `group by` (definice přesně podle tabulky 3.3, včetně filtrů).
   Nahradí Využití funkcí (1 požadavek místo ~35, jednotky kB místo 1 MB)
   i ~36 požadavků v detailu.

Indexy (volitelné, `create index concurrently`, samostatně): `tickets
(service_id, completed_at) where deleted_at is null`, `ticket_history
(service_id, created_at)`, `ticket_portal_events (service_id, created_at)`.
Ostatní tabulky indexy `(service_id, čas)` mají nebo jsou malé.

- **Rozsah:** 1 migrace (~150 řádků SQL), klient ~150 řádků (zdroj `ostry`
  zkusí RPC, při 404 spadne na dnešní čtení), testy. Odhad 1 den.
- **Dopad na produkci:** jen `create function` – žádná změna tabulek, žádné
  zámky, žádná nová data. Běžná aplikace se nemění. Bez placené infrastruktury;
  dotazy běží jen při otevření obrazovky Owneru.
- **Testovací scénáře:** root dostane data; vlastník, zaměstnanec, anon
  odmítnuti (stejný skript simulace rolí jako 4.1); čísla se shodují s dnešním
  výpočtem pro 3 servisy × 7/30/90/365 dní; dny kolem přechodu času; ukázkové
  a smazané zakázky vyloučené; smazaná zakázka zmizí při dalším načtení;
  pozdě dokončená zakázka se počítá ke dni dokončení; prázdné období vrací 0,
  neexistující servis prázdný výsledek; `explain analyze` pod 100 ms na produkci.
- **Rollback:** `drop function owner_aktivita_servisu, owner_denni_rada,
  owner_pouziti_funkci;` – klient se sám vrátí ke čtení z prohlížeče.

### 6.2 Náklady
`jobi_naklady(id, datum, obdobi, dodavatel, kategorie, castka, mena, kurz_cnb, castka_czk, opakovani none|mesicne|rocne, service_id null, poznamka, created_by)`.
RLS jen `je_root_owner()`. `service_id` vyplněné = přímý náklad servisu,
prázdné = sdílený.

### 6.3 Audit a poznámky
`owner_audit(id, at, kdo, service_id, akce, puvodni jsonb, nove jsonb)` plněná
v `entitlements-manage`, `service-manage` a u zápisu plateb.
`owner_poznamky(id, service_id, at, kdo, text, pripomenout_at)`.

### 6.4 Sběr dat, která dnes chybí (návrh)

| Chybí | Návrh | Migrace? |
|---|---|---|
| Verze aplikace | hlášení chyb neplní `error_logs.app_version` – doplnit v reportéru chyb aplikace | ne (změna aplikace, koordinovat se session aplikace) |
| Platforma a verze i bez chyb | při startu aplikace zapsat platformu a verzi do členství nejvýš 1× denně (`service_memberships.naposledy_at`, `platforma`, `verze`) | ano – 3 sloupce |
| Časy kroků onboardingu | karta První kroky při splnění kroku zapíše čas do `service_settings.config.onboarding` (`{krok: čas}`) | ne (jsonb) – koordinovat se session onboardingu |
| Historický trychtýř | z bodu výše; zpětně jen první zakázka a první dokončená (z `tickets`) | ne |

## 7. Roadmapa

| Etapa | Obsah | Stav |
|---|---|---|
| 1 | shell, design, Přehled, Servisy, souhrn detailu | hotovo (PR #92, koncept) |
| 2 | Service Intelligence: analytika servisu, využití funkcí, zdraví, Live, onboarding | **hotovo lokálně**, nepushnuto (zákaz pushování) |
| 3 | **Platby nově**: kompaktní tabulka, pohledy Čeká / K ověření / Po splatnosti / Zaplaceno, zápis jedním klikem s potvrzením, pás 12 měsíců, úprava v bočním panelu; Tarif a moduly nově | další na řadě |
| 4 | serverová agregace 6.1 (po schválení), sběr 6.4 | čeká na schválení |
| 5 | Ekonomika: náklady, kurzy ČNB, ziskovost | migrace 6.2 |
| 6 | Historie servisu, poznámky, Owner Audit Trail | migrace 6.3 |
| 7 | Provize, Faktury, Provoz nově; zrušení staré záložky Owner | po akceptaci |

Zásady: nová položka v navigaci až s funkční obrazovkou; hodnota bez dat je
„nedostupné“, nikdy nula; analytika jen agregovaná, bez obsahu a osobních údajů.

### 7.1 Nedokončené ve druhé etapě (přesně)

- **Verze aplikace** – nesbírají se (`error_logs.app_version` prázdné) → „neevidováno“ (6.4).
- **Čas dokončení onboardingu** – neukládá se → chybí v Live i v historickém trychtýři (6.4).
- **Historická konverze onboardingu** – jen dnešní stav.
- **Poslední přihlášení / aktivní uživatelé aplikace** – nesbírá se; „aktivní členové“ = autoři úkonů v zakázkách.
- **Týmový chat** – záměrně se neměří (RLS root ownera ho nevidí celý).
- **Globální čísla nad rozpočet čtení** (stovky servisů, dlouhá historie) – zobrazí „nutná serverová agregace“ do schválení 6.1.
- **Health score 0–100** – záměrně není (3.4).
- **Doporučení „přejít na novou verzi“** – bez sběru verzí nejde.
- **Ochrana `*.pages.dev` přes Access** – doporučeno, čeká na schválení (4.3).

## 8. Vývoj a kontrola

- `npm run dev:admin` → `http://localhost:1440/servisadmin/servisadmin.html`
- Ukázková data jen ve vývoji: `?demo=300` (počet servisů), `?demo=prazdno`,
  `?demo=chyba` před `#`. V produkčním buildu jsou vypnutá.
- Logika je v `src/admin/prehled.ts` a `smerovani.ts` a má testy.
