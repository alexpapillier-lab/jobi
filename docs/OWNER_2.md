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

| Ukazatel | Definice | Zdroj |
|---|---|---|
| MRR | součet měsíčních cen servisů s aktivní platbou; bez interních, testovacích a vypnutých; bez provizí | RPC `platby_prehled` + režim z `jobi_faktury_servisy` |
| Přijato za měsíc | platby zapsané za aktuální kalendářní měsíc (skutečná částka) | `platby_prehled` |
| Platící servisy | počet servisů v MRR | tamtéž |
| Obchodní stav | platící / zkušební / bez tarifu / interní / testovací / vypnutý | `services-list`, `entitlements-manage`, `jobi_faktury_servisy` |
| Stav platby | zaplaceno / čeká / k zaplacení / po splatnosti / k ověření | `platby_prehled` (`stavPlatby`) |
| Zakázky za 30 dní, změna proti předchozím 30 | počet **založených** zakázek | tabulka `tickets` (jen `service_id`, `created_at`; bez ukázkových) |
| Poslední zakázka | čas poslední založené zakázky za 60 dní | tamtéž |
| Aktivita 7 / 30 / 90 dní, 13 týdnů | založené zakázky jednoho servisu | `tickets` filtrované na servis (detail) |
| Platby 12 měsíců | zapsané platby po měsících | tabulka `platby` |
| SMS tento měsíc, limit | rezervované segmenty | RPC `jobi_spotreba_prehled` |
| Chyby za 24 h, seskupené podle kódu, verze | hlášení aplikace | edge `error-logs-list` |
| Chybějící fakturační údaje | adresa, IČO, e-mail u platících | `jobi_faktury_servisy` |

Majitel Jobi je skrytým členem každého servisu, proto mu RLS zakázky pouští.
Čte se jen identifikátor servisu a čas, žádný obsah.

## 4. Co chybí a jak to bezpečně doplnit

| Chybí | Dopad | Návrh |
|---|---|---|
| Náklady | provozní výsledek, marže, ziskovost servisu | tabulka `jobi_naklady` (viz 5.1) |
| Dokončené zakázky | aktivita počítá jen založení | agregace podle koncových stavů servisu (viz 5.2) |
| Aktivní uživatelé, poslední přihlášení | „kdo aplikaci otevírá“ | denní agregát bez osobních údajů (5.2) |
| Skutečné používání modulů | rozdíl povoleno × nastaveno × používá | počty z existujících tabulek modulů (5.2) |
| Datum založení servisu | délka vztahu v hlavičce | přidat `created_at` do odpovědi `services-list` |
| Historie změn (tarif, moduly, stav) | časová osa servisu, audit | tabulka `owner_audit` (5.3) |
| Interní poznámky k servisu | CRM | tabulka `owner_poznamky` (5.3) |
| Serverové stránkování seznamu | stovky až tisíce servisů | RPC `owner_servisy_prehled` (5.2) |

Dnes se zakázky za 60 dní čtou jedním dotazem (strop 5 000 řádků; při
překročení rozhraní ukáže „neúplné“). Pro stovky servisů to nahradí agregace.

## 5. Navržené migrace (nenasazené, čekají na samostatné schválení)

Žádná z nich není ve složce `supabase/migrations`.

### 5.1 Náklady
`jobi_naklady(id, datum, obdobi, dodavatel, kategorie, castka, mena, kurz_cnb, castka_czk, opakovani none|mesicne|rocne, service_id null, poznamka, created_by)`.
RLS jen `je_root_owner()`. `service_id` vyplněné = přímý náklad servisu,
prázdné = sdílený. Kategorie: infrastruktura, komunikace a SMS, software,
domény a licence, marketing, vývoj, administrativa, platební poplatky, ostatní.

### 5.2 Agregace aktivity
RPC `owner_servisy_prehled(p_hledat, p_pohled, p_razeni, p_limit, p_offset)`
(security definer, jen root owner) vrátí na servis: zakázky založené
a dokončené za 7/30/90 dní, poslední aktivitu, počet aktivních členů za 30 dní
a počty použití modulů (odeslané SMS, vystavené faktury, skladové pohyby,
rezervace z webu). Jen čísla a časy; žádný obsah zakázek, zpráv ani osobní údaje.
Volitelně denní tabulka `owner_aktivita_denni` plněná cronem, aby se historie
nepočítala pokaždé znovu.

### 5.3 Audit a poznámky
`owner_audit(id, at, kdo, service_id, akce, puvodni jsonb, nove jsonb)` plněná
v `entitlements-manage`, `service-manage` a u zápisu plateb.
`owner_poznamky(id, service_id, at, kdo, text, pripomenout_at)`.

## 6. Roadmapa

| Etapa | Obsah | Potřebuje |
|---|---|---|
| **1 – hotovo** | shell, design, Přehled, Servisy, souhrn detailu | nic |
| **2** | Detail: Tarif a moduly nově (skupiny, úprava na místě), Platby nově (zápis jedním klikem, 12 měsíců u každého servisu) | nic |
| **3** | Ekonomika: náklady, kurzy ČNB, výsledek, ziskovost servisu | migrace 5.1 |
| **4** | Aktivita a adopce: dokončené zakázky, aktivní uživatelé, používání modulů, serverové stránkování | migrace 5.2 |
| **5** | Historie servisu, poznámky, Owner Audit Trail | migrace 5.3 |
| **6** | Provize, Faktury, Provoz nově; zrušení staré záložky Owner | nic |

Rozšíření vize a kam patří:

| Funkce | Lze nad dnešními daty | Etapa |
|---|---|---|
| Saved Views (uložené pohledy, oblíbené) | ano – adresa už stav nese, sloupce se pamatují | 2 |
| Service Comparison | ano, z dat seznamu | 4 |
| Support Center (diagnostika servisu) | částečně – chyby, verze, moduly, integrace | 4–5 |
| Release Center (verze, chyby podle verze) | částečně – verze jsou jen u chyb | 4 |
| SaaS Analytics (ARPA, churn, expansion) | MRR/ARPA ano; churn a pohyby MRR až s historií | 3 + 5 |
| Jobi Live | ne – agregace 5.2 | 4 |
| Product Analytics | ne – agregace 5.2 | 4 |
| Customer Health Score | ne – až bude aktivita, platby a chyby v čase; vždy s vysvětlením | po 4 |
| Onboarding Funnel | částečně – kroky onboardingu existují, chybí agregace | 4 |
| Anomaly Detection | ne – potřebuje denní řady | po 4 |
| Owner Audit Trail | ne – 5.3 | 5 |
| Customer CRM | ne – 5.3 + další pole | 5 |
| Feedback Center | ne – nová evidence | později |
| Customer Announcements | ne – nová evidence + zobrazení v aplikaci | později |
| Data Integrity & Operations | částečně – zálohy a incidenty mají vlastní evidenci | později |
| Feature flags | ne – nesmí obcházet nároky modulů | později |

Zásady pro rozšiřování: nová položka v navigaci až s funkční obrazovkou;
hodnota bez dat je „nedostupné“, nikdy nula; analytika jen agregovaná.

## 7. Vývoj a kontrola

- `npm run dev:admin` → `http://localhost:1440/servisadmin/servisadmin.html`
- Ukázková data jen ve vývoji: `?demo=300` (počet servisů), `?demo=prazdno`,
  `?demo=chyba` před `#`. V produkčním buildu jsou vypnutá.
- Logika je v `src/admin/prehled.ts` a `smerovani.ts` a má testy.
