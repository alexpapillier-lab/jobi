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

## 1c. Stav třetí etapy – finanční centrum (lokálně, migrace nespuštěné)

| Obrazovka / část | Stav | Poznámka |
|---|---|---|
| Serverové agregace | **migrace připravená, nespuštěná** | `20261218130000_owner_agregace.sql`: `owner_aktivita_servisu`, `owner_denni_rada`, `owner_pouziti_funkci`; klient je volá a při chybě se vrátí ke čtení v prohlížeči (dnes na produkci fallback) |
| Minimální telemetrie | **migrace připravená, nespuštěná** | `20261218140000_owner_telemetrie.sql`: poslední den aktivity člena (platforma, verze), časy kroků onboardingu; zápis nejvýš 1× denně, úklid po 400 dnech; žádné kliky ani obsah |
| Peníze → **Platby** | **nové** | jeden logický záznam „povinnost servisu za měsíc“; Přehled (5 KPI, období měsíc/rok/vlastní, rychlé pohledy), Roční historie (servis × měsíc), Pohledávky (stáří, morálka, ruční upomínka), Původní evidence beze změny |
| **Zapsat platbu** | **nové** | jeden sdílený formulář z Přehledu, seznamu, detailu, Plateb i Faktur; datum přijetí, skutečná částka, poznámka; ochrana proti dvojkliku, opakování po chybě sítě bez duplicity |
| Peníze → **Faktury** | **nové** | Přehled faktur (rok, KPI, pohledy, platby k faktuře, vazba na servis a historii) + Správa a vystavení = původní panel beze změny |
| Peníze → **Ekonomika** | rozšířeno | zdroje příjmů zvlášť (faktury po položkách, evidence, jednorázové, provize mimo tržby Jobi) |
| Přehled → **K vyřízení** | přepracováno | skupiny podle typu s počtem, závažností a finančním dopadem, kritické rozbalené |
| Detail servisu | upraveno | hlavička profilu (stav, tarif, platba, délka vztahu, poslední zakázka), akce jako tlačítka, předchozí/další v rámci filtru (‹ › nebo J/K) |
| Grafy | přepracováno | osa s jednotkou, tooltip s hodnotou a datem (i klávesnicí), srovnání s předchozím obdobím, dny/týdny/měsíce, šrafa = neúplné období, chybějící data se nekreslí |
| Telefon | upraveno | spodní navigace v 375 px, zalamování hlaviček, tabulky v posuvném obalu |

Nic z toho nemění ceny, tarify, nároky ani fakturaci. Automatická fakturace
i upomínky zůstávají vypnuté, nic se neodesílá automaticky.

### 1c.1 Metodika finančního centra

- **Povinnost** = měsíční platba z `platby_nastaveni`, nebo faktura Jobi → servis,
  která měsíc kryje (faktura má přednost; roční faktura má povinnost jen v prvním měsíci,
  jednorázová faktura je samostatná povinnost). Interní a testovací servisy: bez povinnosti.
- **Začátek** povinností = nejdřív z objednání, první platby a první faktury; bez
  známého začátku jsou minulé měsíce „nedostupná data“, ne dluh. `zruseno_k` povinnosti ukončí.
- **Stavy** jsou oddělené: platba (zaplaceno / částečně / k ověření / po splatnosti /
  čeká na splatnost), faktura (vystavená / odeslaná / zaplacená / stornovaná) a nárok na
  moduly (řídí databáze podle pravidel tarifu). Přehled žádný z nich ručně nemění.
- **Po splatnosti**: měsíční platba víc než 3 dny po dni platby (stejná tolerance jako dosud),
  faktura den po splatnosti.
- **Nahlášení servisu „Zaplaceno“** je jen „k ověření“, nikdy přijaté peníze.
- **Akruál vs. peněžní tok**: „Očekáváno“ a míra inkasa patří k období povinnosti,
  „Přijato v období“ k datu přijetí. Úhrada faktury se zrcadlí do `platby` řádkem
  „Faktura …“ – ten se jako příjem nepočítá (žádný dvojí příjem). Použití kreditu není příjem.
- **Zdroje dat**: `platby_nastaveni`, `platby`, `platby_nahlaseni`, `jobi_faktury`,
  `jobi_faktury_polozky`, `jobi_platby_prijate`, `jobi_platby_alokace`, `jobi_kredity`,
  `jobi_jednorazove`, `provize_vyuctovani` (vše jen čtení přes RLS „jen majitel Jobi“).

### 1c.2 Ochrana proti duplicitám při zápisu platby

| Cesta | Ochrana |
|---|---|
| Povinnost z faktury | RPC `jobi_platba_prijmi` s idempotentním `klic` (vznikne při otevření formuláře, při opakování se nemění) – stejný klíč = stejná platba; částečná úhrada i přeplatek → kredit, audit v `jobi_fakturace_audit` |
| Měsíc bez faktury | INSERT do `platby` s unikátem (`service_id`, `obdobi`); kolize 23505 = „už zapsáno“, ne chyba |
| Dvojklik | synchronní zámek (`useRef`) – druhé kliknutí se neodešle |
| Chyba sítě | formulář zůstane otevřený se stejným klíčem, „Zkusit znovu“ je bezpečné |
| Částečně zaplacený měsíc bez faktury | formulář zápis odmítne a pošle do Původní evidence (jeden záznam na měsíc) – žádné tiché přepsání |

### 1c.3 Testy etapy 3

- Jednotkové testy Owneru: 59 (finance, faktury, zdroje příjmů, seskupení grafu,
  centrum úkolů, analytika); celá sada projektu prošla (2 640+ testů).
- SQL testy na lokální databázi s rollbackem: `supabase/tests/owner_agregace.sql`
  (oprávnění: vlastník, zaměstnanec, anon odmítnuti; security definer + pevný search_path;
  bez ukázkových a smazaných; pražský den přes přechod času; nula vs. chybějící),
  `supabase/tests/owner_telemetrie.sql` (15 kontrol: členství, root se nezapisuje,
  1× denně, zápis jen přes RPC, mazání s členstvím, úklid).
- Zápis plateb na lokální databázi: běžná platba (1 řádek s autorem), výpadek sítě →
  opakování (stále 1 řádek), faktura 500 + 700 → zaplaceno, 210 Kč do kreditu, 2 záznamy auditu,
  „Přijato v období“ 2 190 Kč bez zrcadlového řádku.
- Scénáře ověřené v ukázce a na lokálních datech: běžná, k ověření, po splatnosti,
  opakovaný zápis, jiná částka (částečně / přeplatek), platba v jiném měsíci, faktura,
  kredit, interní/testovací servis (bez povinnosti), výpadek backendu (chybové stavy
  s „Zkusit znovu“), oddělení ukázky (ukázkový režim neposílá nic na ostrý backend).

## 1d. Stav čtvrté etapy – Ekonomika a finanční model (lokálně, migrace nespuštěné)

| Obrazovka / část | Stav | Poznámka |
|---|---|---|
| Peníze → Ekonomika → **Přehled** | **nové** | přepínač pohledu Peněžní / Manažerský (nikdy se nesčítají), období měsíc/čtvrtletí/rok/vlastní se srovnáním, KPI s rozpadem a zdroji, vodopád výsledku, trend nákladů, upozornění (neúplné náklady, cizí měna bez kurzu, odhady nad sdílenými náklady), **Provize k doložení** |
| Ekonomika → **Náklady** | **nové** | evidence (CZK/USD/EUR; kurz z výpisu, ČNB k datu, ruční), stav očekávaný / k úhradě / uhrazený / storno, přímý náklad servisu vs. sdílený, roční licence rozpočítaná do měsíců, **pravidelné náklady** (šablony, příprava očekávaných položek, potvrzení skutečnosti), rozpočty kategorií, export CSV, audit každé změny |
| Ekonomika → **Ziskovost servisů** | **nové** | po servisech: tarif / moduly / individuální úprava, jednorázové, provize, přímé doložené + odhad ze spotřeby (≈), příspěvek, sdílený podíl, výsledek, marže; ztrátové servisy, využití SMS kvóty; interní zvlášť |
| Detail servisu → **Ekonomika servisu** | **nové** | souhrn téhož výpočtu pro jeden servis, proklik do Ziskovosti |
| Ekonomika → **SaaS analytika** | **nové** | MRR/ARR z historie cen, pohyby MRR (nové / rozšíření / snížení / odchod), ARPA, bod zvratu; **Hypotetický scénář** v odděleném rámečku s šrafou a štítkem „Hypotéza – nejsou to skutečná čísla“ |
| Platby → **Zapsat platbu** | rozšířeno | částečná ruční platba po částech (měsíc „částečně“, uzavře se po dosažení ceny nebo výslovně s důvodem), seznam částí se zrušením, **Opravit nebo zrušit zapsanou platbu** s povinným důvodem; řádek Plateb „Opravit“ |

Každé důležité číslo je tlačítko na zdrojové položky (náklady, faktury, platby,
vyúčtování); metodika je v informačních bublinách (na telefonu jako spodní panel).

### 1d.1 Metodika Ekonomiky

- **Peněžní pohled**: přijaté peníze v období (bez interních a testovacích servisů,
  bez zrcadlových řádků „Faktura …“) a uhrazené náklady podle data úhrady.
- **Manažerský pohled**: předepsané předplatné uplynulých měsíců období a náklady
  podle období (roční licence 1/12 měsíčně, je-li rozpočítaná; jinak celá do prvního
  měsíce). Budoucí měsíce se nepočítají.
- **Očekávané položky** (připravené z šablon) nejsou v nákladech ani ve výsledku,
  jen ve výhledu a v úkolech. Storno se nepočítá nikde.
- **Cizí měna**: částka v Kč se ukládá při zápisu (výpis / ČNB k datu / ruční kurz);
  historie nikdy nezávisí na dnešním kurzu. Bez přepočtu = „neúplné“, ne nula.
- **Provize**: příjem jen s doloženým přijetím (`provize_prijmy`). Značka
  `vyplaceno_at` ani provize přijatá fakturou Jobi (už je v příjmech faktur) se
  nepočítají – jedna transakce jen jednou. Interní provize zvlášť, do růstových KPI ne.
- **Ziskovost**: příspěvek = příjmy − přímé doložené − odhad přímých ze spotřeby
  (SMS segmenty, čísla, úložiště × sazby platné k datu). Sdílený fond = sdílené
  doložené náklady − odhady (odhady jsou z velké části uvnitř sdílených faktur,
  např. Twilio) → rovným dílem mezi platící servisy. Odhady nad sdílenými = fond 0
  a varování. Bez platících servisů zůstane fond nepřiřazený.
- **SaaS**: MRR jen ze snímků cen (`platby_ceny`); měsíce před začátkem historie
  „nevíme“, nikdy dnešní cenou.
- **Bez nákladů** se výsledek ani marže nepočítají („Chybí náklady“).
- Nejde o účetní ani daňový výsledek.

### 1d.2 Finanční datový model (migrace etapy 4, nespuštěné)

| Migrace | Co | Zásada |
|---|---|---|
| `20261219100000_owner_naklady` | `naklady`, `naklady_kategorie`, `naklady_dodavatele`, `naklady_pravidelne`, `naklady_audit`, RPC `naklady_pripravit_ocekavane` | jen root (RLS), mazání zakázané (storno s důvodem), oprava uhrazeného jen s důvodem, idempotentní `klic` |
| `20261219110000_owner_provize_prijmy` | `provize_prijmy` (částečná přijetí, zrušení s důvodem) | provize, sazby ani `vyplaceno_at` se nemění |
| `20261219120000_owner_ceny_historie` | `platby_ceny` + trigger na `platby_nastaveni` | jen snímky dopředu, žádný dopočet minulosti |
| `20261219130000_owner_spotreba` | RPC `owner_spotreba_servisu` (jen počty) | text SMS funkci neopouští |
| `20261220100000_owner_platby_audit` | `platby_audit` (trigger na `platby`), RPC `owner_oprav_platbu` | zachytí i Původní evidenci; zrcadlo faktury se neopravuje |
| `20261220110000_owner_platby_casti` | `platby_casti`, RPC `owner_platba_cast`, `owner_platba_cast_zrus` | význam `platby` („měsíc zaplacen“) se nemění; řádek vznikne až uzavřením |
| `20261220120000_owner_faktury_rozpis` | `jobi_faktury_rozpis` (tarif / pobočky / SMS / doplněk / úprava) | interní, faktura zákazníka beze změny; chyba rozpisu fakturaci nezastaví; bez backfillu |

Každá migrace má rollback v hlavičce. Ceny, tarify, nároky ani historická data
se nemění. Automatická fakturace i upomínky zůstávají vypnuté. Konflikty s migracemi
jiných sessions: žádné (přehled a pořadí v [OWNER_NASAZENI_AGREGACI.md](OWNER_NASAZENI_AGREGACI.md), kap. 7).

### 1d.3 Testy a QA etapy 4 (7. 12. 2026)

- **Jednotkové**: `src/admin/ekonomika/ekonomika.test.ts` (29: období a přechod roku,
  cash vs. manažersky, roční licence, zaokrouhlení bez ztrát, očekávané a storno,
  jedna transakce jednou, cizí měna bez přepočtu, historické kurzy, pravidelné náklady
  bez zdvojení, provize – faktura / značka / interní, přijato vs. předepsáno, sazby
  k datu, přímé vs. sdílené, ztrátový servis, individuální cena, odhady nad sdílenými,
  historie cen a pohyby MRR, scénář, CSV) a `src/admin/finance/finance.test.ts`
  (21, včetně částí platby).
- **SQL na čisté DB** (`SQL_TESTY=1 scripts/test-migrace-na-cisto.sh`): 305 migrací,
  18 SQL testů včetně `owner_naklady`, `owner_provize_ceny`, `owner_spotreba`,
  `owner_platby_opravy` (47 kontrol), souběh, RLS – `exit=0`.
- **Integrační přes REST** (`supabase/tests/owner_ekonomika_integrace.sh`, lokální
  stack, tokeny root / vlastník / anon): 48 kontrol prošlo.
- **Edge oprávnění** (`supabase/tests/owner_edge_opravneni.sh`): 20 kontrol prošlo.

| Scénář | Kde ověřeno | Výsledek |
|---|---|---|
| Přidání nákladu (Kč), opakování se stejným klíčem | REST + UI | 201, druhý pokus 409, jeden řádek, audit „vytvoren“ |
| Potvrzení pravidelného (Twilio, variabilní USD) | REST + UI | 1 očekávaná položka, opakovaná příprava nic nezdvojí, potvrzení 158,40 USD kurzem ČNB, audit, další platba +1 měsíc |
| Náklad v USD a EUR | REST + jednotkové | USD kurzem ČNB k datu, EUR z výpisu; bez kurzu odmítnuto (400) / „neúplné“ |
| Roční licence | REST + jednotkové | cash celá v měsíci úhrady, manažersky 1/12 |
| Ztrátový servis | jednotkové + ukázka | záporný výsledek, upozornění, řazení |
| Servis s vysokým SMS | jednotkové + ukázka | odhad ze segmentů × sazba (≈), využití kvóty |
| Změna tarifu v půlce období | jednotkové (MRR ze snímků) | rozšíření/snížení v měsíci změny, minulé měsíce starou cenou |
| Přijetí provize | REST + UI | částečné 300 + 300 = 600, zrušení jen s důvodem, `vyplaceno_at` beze změny |
| Částečná platba | REST + UI (lokální DB) | 400 → „částečně“, doplatek 590 → zaplaceno 990, jeden řádek `platby` |
| Oprava chybné platby | REST + UI (lokální DB) | 9 900 → 990 jen s důvodem, audit před/po |
| Neoprávněné volání | REST + SQL + edge | vlastník 403 / RLS prázdné, anon 401, žádný cizí řádek |
| Izolace ukázky | prohlížeč | ukázka neposílá nic na ostrý backend (blokace ve `fetch`), zápisy v ukázce jen v paměti |

Vizuální kontrola desktop (1440 px) i telefon (375 px) v ukázce a na lokální DB;
snímky v [docs/owner2/](owner2/).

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
| Přeprava DPD na servis | Detail → Tým a integrace → Přeprava DPD (nový dialog, klíč jako heslo); všechny Nastavení → Přeprava DPD | nové + původní |
| Ruční výjimka nároku (přednost před nezaplacením) | Detail → Předplatné a moduly → dialog modulu (zdroj „ruční výjimka“) | nové, stejná pravidla |
| Zkušební období – zobrazení, konec, signál | Detail → Profil, Přehled (úkol), Zdraví | nové |
| Zkušební období – prodloužení | Detail → „Prodloužit zkušební“: posune konec zkoušky servisu, zdroj zůstává zkušební (RPC `owner_zkusebni_prodlouzit`, s důvodem do auditu) | nové (rozhodnutí majitele 8. 12. 2026) |
| Lhůta funkčnosti po splatnosti (tolerance) | Peníze → Faktury (původní panel) | původní |
| Kontrola chybějících fakturačních údajů | Detail → Profil (upozornění) + Faktury | nové + původní |
| Jednorázové služby, chyby e-mailů, audit fakturace, export pro účetnictví | Nastavení → Fakturace a automat | původní |
| Nespárované platby → faktura / kredit | Nastavení → Fakturace a automat | původní (nová obrazovka nevznikla) |
| Provize: hledání podle čísla zakázky, import z Google tabulky, sdílení se členy | Peníze → Provize → Původní panel | původní |
| Zadržené SMS (zobrazení s auditem, přiřazení, odložení) | Provoz → SMS infrastruktura | nové (vše z původního panelu) |
| GDPR export a trvalé smazání servisu | Detail → Profil → Správa servisu / Nebezpečné akce | původní akce, nové místo |
| Pobočky člena, domovská pobočka, přidělování technika | Detail → Tým a integrace → Původní panel (záloha) | původní (nastavení servisu, ne Owner) |

Podrobné matice po panelech: [proud-B](owner2/proud-B.md) (servis, moduly, tým, DPD),
[proud-C](owner2/proud-C.md) (chyby, SMS, spotřeba), [proud-F](owner2/proud-F.md)
(finance, faktury, provize). Každý původní panel zůstává dostupný jako záloha
(„Původní panel“) a starý Owner v Nastavení funguje beze změny.

**Návrhy na odstranění:** žádná původní funkce se neodstraňuje. Kandidáti po
ověření v provozu (jen návrh, bez souhlasu majitele se nemaže): import provizí
z Google tabulky (pravděpodobně jen jednorázový převod – ověřit), starý Owner jako celek po
3 měsících bez použití.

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
nechrání, statický balíček adminu by tam byl ke stažení (data zůstávají chráněná
podle 4.1 a 4.2).

#### 4.4 Návrh: ochrana alternativních adres (etapa 3, nic neprovedeno)

Stav 7. 12. 2026 (curl): `jobi-web.pages.dev/` 200, `jobi-web.pages.dev/servis/` 200,
`jobi-web.pages.dev/servisadmin/` 404, `jobi-eq4.pages.dev/` 200. V repozitáři na
`pages.dev` nic neodkazuje (CI, uptime, e2e ani přesměrování Supabase Auth).

Co říká dokumentace Cloudflare (Pages → Preview deployments, Known issues,
Redirect to custom domain, Access → Application paths):

- Náhledy (`<hash>.<projekt>.pages.dev`, aliasy větví) chrání podporovaný
  přepínač **Workers & Pages → projekt → Settings → General → Enable access policy**.
  Vytvoří Access aplikaci na `*.<projekt>.pages.dev`; produkční `<projekt>.pages.dev`
  ani vlastní doménu nechrání.
- Produkční `<projekt>.pages.dev` jde do Access jen obejitím z „Known issues“
  (smazat `*` v Subdomain vygenerované aplikace) – chránil by se celý host včetně
  běžné aplikace `/servis/`. Ruční přidání hostu `pages.dev` do vlastní aplikace
  dokumentace nepopisuje (Domain musí být aktivní zóna účtu), kombinace
  „wildcard subdoména + cesta“ (`*.x.pages.dev/servisadmin`) není zdokumentovaná.
- Oficiální cesta pro produkční `pages.dev` je **Bulk Redirect na vlastní doménu**.

**Doporučená konfigurace (běžná aplikace na appjobi.com se nemění):**

| # | Kde | Nastavení | Dopad |
|---|---|---|---|
| 1 | Workers & Pages → `jobi-web` → Settings → General | **Enable access policy**; v vytvořené aplikaci ponechat jen politiku „Majitel Jobi“ (stejná jako u „Jobi admin“) | Náhledy větví jen po přihlášení majitele. Nikdo jiný je nepoužívá. |
| 2 | Bulk Redirects → nový seznam `jobi-pages-dev` | Source `jobi-web.pages.dev`, Target `https://appjobi.com`, **302** (prvních 14 dní, pak 301), Preserve query string, Subpath matching, Preserve path suffix; **Include subdomains vypnuto** (náhledy řeší bod 1) | `jobi-web.pages.dev/servisadmin` → `appjobi.com/servisadmin` (za Access). `…/servis/` → `appjobi.com/servis/` – stejná aplikace; kdo by ji používal přes pages.dev, přihlásí se jednou znovu (jiný origin = jiné localStorage). |
| 3 | Bulk Redirects → pravidlo | Pravidlo nad seznamem `jobi-pages-dev`, zapnuté | – |
| 4 | `jobi-eq4.pages.dev` | Nejdřív zjistit, který projekt to je (Workers & Pages). Pokud je to starý projekt bez použití: smazat ho; jinak body 1–3 i pro něj | Majitel rozhodne |

Pořadí: 1 → ověřit → 2+3 → ověřit → 4. Nic z toho nemění DNS, `appjobi.com`,
politiku „Jobi admin“ ani přihlášení přes GitHub / PIN.

**Ověření po změně** (bez přihlášení, `curl -s -o /dev/null -w "%{http_code} %{redirect_url}"`):
`jobi-web.pages.dev/servisadmin/` → 302 na `appjobi.com/servisadmin/` → 302 Access;
`jobi-web.pages.dev/servis/` → 302 na `appjobi.com/servis/`; náhled větve → 302 na
`appjobi.cloudflareaccess.com`; `appjobi.com/` a `appjobi.com/servis/` → 200 beze změny.

**Rollback:** vypnout pravidlo Bulk Redirect (okamžitě; proto nejdřív 302, ne 301,
které si prohlížeče pamatují); Pages → Settings → General → vypnout access policy.

**Volitelná pojistka v kódu (návrh, neimplementováno):** Pages Function
`functions/servisadmin/_middleware.ts`, která bez platného `Cf-Access-Jwt-Assertion`
(ověřeného proti `https://appjobi.cloudflareaccess.com/cdn-cgi/access/certs` a AUD
aplikace „Jobi admin“) vrátí 404 na jakémkoli hostu. Chrání admin i při chybě
v konfiguraci výše; vyžaduje AUD tag jako proměnnou prostředí projektu a změnu
sestavení `build:site` (adresář `functions`). Spotřeba: jen požadavky na `/servisadmin`.

Poznámka: `appjobi.com/servisadmin.html` dnes vrací 404 (dříve 302 na Access) –
Owner na produkci není; po nasazení ověřit, že Access kryje i `.html` variantu.

#### 4.5 Vstupní body Owneru – úplný přehled a přesný návrh Access (etapa 4, nic neprovedeno)

**Ověřeno 7. 12. 2026 večer** (`curl`, bez přihlášení, jen GET):

| Adresa | Kód | Chráněno |
|---|---|---|
| `appjobi.com/servisadmin`, `/servisadmin/`, `/servisadmin/servisadmin.html`, `/servisadmin/assets/` | 302 → `appjobi.cloudflareaccess.com` | Access „Jobi admin“ |
| varianty cesty: `/SERVISADMIN/`, `//servisadmin/`, `/servisadmin/%2e%2e/servisadmin/` | 302 → Access | Access (cesta se normalizuje) |
| `appjobi.com/servisadmin.html` | 404 | soubor neexistuje – build ho přejmenuje na `/servisadmin/index.html` (`vite.config.admin.ts`), takže `.html` mimo cestu nevznikne |
| `www.appjobi.com/servisadmin/` | 522 | host nesměruje na Pages (nic se nevydá) |
| `jobi-web.pages.dev/servisadmin/` | 404 | **dnes jen proto, že Owner 2.0 není nasazený** – po nasazení by byl bez Access |
| `jobi-web.pages.dev/`, `/servis/` | 200 | bez Access (veřejný web, aplikace má vlastní přihlášení) |
| `jobi-eq4.pages.dev/`, `/servisadmin/` | 200 / 404 | neznámý starší projekt – zjistit (4.4, bod 4) |
| náhledy větví `<větev>.jobi-web.pages.dev` | 200 (po nasazení i `/servisadmin/`) | bez Access |
| Supabase REST/RPC/edge (data Owneru) | 401 / 403 | **nezávislé na Access**: RLS `je_root_owner()`, RPC „Jen majitel aplikace“, edge `ROOT_OWNER_ID` (4.1, 4.2, `owner_edge_opravneni.sh`) |

Access chrání jen **statický balíček** adminu (kód, ne data). Únik balíčku by
neprozradil data ani tajemství (v buildu je jen veřejná URL Supabase a anon klíč,
stejné jako v běžné aplikaci). Přesto se balíček nemá dát stáhnout mimo Access.

**Přesný návrh (pořadí, každý krok s ověřením, vše až po schválení majitele):**

1. **Před nasazením Owneru 2.0** (podmínka nasazení): 4.4 bod 1 – Pages →
   `jobi-web` → Settings → General → *Enable access policy* (náhledy), v vytvořené
   aplikaci jen politika „Majitel Jobi“.
2. 4.4 body 2–3 – Bulk Redirect `jobi-web.pages.dev` → `https://appjobi.com`
   (302, zachovat cestu a query, bez subdomén).
3. 4.4 bod 4 – rozhodnout o `jobi-eq4.pages.dev`.
4. **Pojistka v kódu** (doporučuji, nezávislá na konfiguraci): Pages Function
   `functions/servisadmin/_middleware.ts` – bez hlavičky `Cf-Access-Jwt-Assertion`
   s podpisem z `https://appjobi.cloudflareaccess.com/cdn-cgi/access/certs`, správným
   `aud` (proměnná prostředí `ACCESS_AUD_ADMIN`, není tajná) a `exp` vrátí 404 na
   **jakémkoli** hostu. Platí pro `pages.dev`, náhledy i chybu v pravidlech Access.
   Spotřeba: jen požadavky na `/servisadmin/*` (desítky denně). Vyžaduje: `functions/`
   v kořeni projektu Pages (dnes neexistuje) a test na náhledu.
5. **Alternativní e-mail majitele** (pokud by majitel chtěl druhou adresu pro
   přihlášení): přidat ji do politiky „Majitel Jobi“ jako další `Include → Emails`,
   **ne** jako doménu ani skupinu; jednorázový PIN zůstává jako záloha. Je to změna
   přístupových oprávnění → jen se samostatným schválením. Doporučení: nepřidávat
   (PIN na stávající adresu už zálohu tvoří) a `ROOT_OWNER_ID` v databázi se tím
   nemění – data by druhý e-mail stejně neviděl bez přihlášení do Supabase jako root.

**Ověření po každém kroku** – tabulka výše znovu (`curl -s -o /dev/null -w "%{http_code} %{redirect_url}"`):
po 1 náhled → 302 Access; po 2 `jobi-web.pages.dev/servisadmin/` → 302 `appjobi.com/servisadmin/`
→ 302 Access; po 4 `jobi-web.pages.dev/servisadmin/` i náhled bez přihlášení → 404.
`appjobi.com/` a `/servis/` vždy 200 beze změny.

**Rollback**: vypnout pravidlo Bulk Redirect; vypnout access policy projektu;
middleware odstranit revertem (nasazuje se s webem).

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

### 5.1 Po serverové agregaci (lokální databáze, 7. 12. 2026)

Měřeno na lokálním Supabase se spuštěnými migracemi 6.1/telemetrie, vývojový server
(StrictMode = každý požadavek 2×; čísla níže jsou jedinečné požadavky):

| Obrazovka | Před (produkce, prohlížeč) | Po (lokálně, agregace) |
|---|---|---|
| Start + Přehled | 11 požadavků, aktivita = stránkované čtení zakázek (~200 kB) | 7 požadavků, aktivita = 1× `owner_aktivita_servisu` |
| Detail – Souhrn | ~26 | 10 (řada aktivity z `owner_denni_rada` místo čtení zakázek) |
| Využití funkcí 30 dní | 34 požadavků, 932 kB | 1× `owner_pouziti_funkci` + společná data (velikost nezávisí na počtu událostí) |

Přenesené bajty lokálně změřit nejde (jiný původ bez `Timing-Allow-Origin`, malá
testovací data) a lokálně neběží edge funkce (seznam servisů vrací 503), takže
Analytika a Využití funkcí se lokálně nedají projít celé. **Skutečné porovnání
je potřeba udělat po schváleném spuštění migrace na produkci** – klient do té doby
běží přes fallback se stejnými čísly jako v tabulce výše. Plán dotazu (EXPLAIN, lokálně)
na zakázkách používá existující index `idx_tickets_service_created_id (service_id, created_at desc)`;
na historii index `ticket_history_owner_servis_cas (service_id, created_at)`, který přidává migrace 6.1.

### 5.2 Benchmark agregací se zátěžovými daty (lokálně, 7. 12. 2026)

Úplná metodika, prostředí a jednotlivé dotazy jsou v
[OWNER_NASAZENI_AGREGACI.md](OWNER_NASAZENI_AGREGACI.md), kap. 2.3. Shrnutí
(302 servisů, 350 000 zakázek, 350 000 záznamů historie; před = `?agregace=0`):

| Obrazovka | Před | Po |
|---|---|---|
| Přehled | 52 požadavků / 6 487 kB / ~1 s | 14 / 776 kB / ~0,16 s |
| Detail – Souhrn | 97 / 4 030 kB / ~15 s | 26 / 142 kB / ~0,5 s |
| Analytika 30 dní | 80 / 2 798 kB / ~14,5 s | 20 / 3 kB / ~0,5 s |
| Využití funkcí | 40 / 2 083 kB / ~1 s | 9 / 83 kB / ~0,5 s |

Databáze: `owner_aktivita_servisu(30)` 35–48 ms, `owner_denni_rada` 60 dní 18–21 ms
a 730 dní 45–83 ms, `owner_pouziti_funkci` 27–45 ms.

## 6. Navržené migrace (nenasazené, čekají na samostatné schválení)

Migrace 6.1 (`20261218130000_owner_agregace.sql`) a telemetrie (`20261218140000_owner_telemetrie.sql`,
nahrazuje řádek „Platforma a verze“ a „Časy kroků onboardingu“ v 6.4) jsou ve složce
`supabase/migrations` v samostatných commitech, **nespuštěné** – rollback je v hlavičce
každé z nich. V etapě 4 přibyly migrace nákladů (6.2), provizí, historie cen, spotřeby
a finančního modelu (6.5) – přehled v 1d.2. 6.3 a 6.4 (mimo telemetrii) v migracích nejsou.
**Balíček k nasazení agregací** (commity, testy, benchmark, dopad, rollback, ověření,
pořadí všech nespuštěných migrací): [OWNER_NASAZENI_AGREGACI.md](OWNER_NASAZENI_AGREGACI.md).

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

### 6.2 Náklady (etapa 4: migrace `20261219100000_owner_naklady.sql`, nespuštěná)

Původní návrh níže; skutečný model (kategorie, dodavatelé, pravidelné, stavy, audit) v 1d.2.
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

### 6.5 Finance – návrhy změn datového modelu (etapa 3; v etapě 4 provedeno jako migrace)

Stav etapy 4: auditovaná oprava → `20261220100000_owner_platby_audit` (audit triggerem
na `platby`, ne samostatná tabulka oprav); částečné platby → `20261220110000_owner_platby_casti`
(**unikát `platby` zůstal** – části jsou zvlášť, aby se nezměnil význam „zaplaceno“ v aplikaci);
historie cen → `20261219120000_owner_ceny_historie`; doplňky na faktuře →
`20261220120000_owner_faktury_rozpis` (samostatná tabulka rozpisu místo sloupce, faktura
zákazníka beze změny); provize → `20261219110000_owner_provize_prijmy` (příjem jen doložený,
mimo MRR). Původní návrh:

| Návrh | Proč | Tvar | Rollback |
|---|---|---|---|
| **Auditovaná oprava platby** | dnes se ruční platba opravuje přepsáním v Původní evidenci; chybí kdo/kdy/proč | `platby_opravy(id, platba_service_id, obdobi, puvodni jsonb, nove jsonb, duvod text not null, kdo, at)` + RPC `owner_oprav_platbu` (jen root, zapíše opravu i nový stav v jedné transakci); mazání nahradit stornem | drop RPC + tabulky; data v `platby` zůstávají |
| **Částečné ruční platby** | evidence má jeden řádek na měsíc → doplatek bez faktury nejde zapsat | povolit více řádků: unikát (`service_id`, `obdobi`) nahradit idempotentním `klic`; součet řádků = uhrazeno | vrátit unikát (jen pokud v měsíci zůstal 1 řádek) |
| **Historie cen** | změna ceny přepíše `cena_mesicne` → staré měsíce se počítají novou cenou | `platby_ceny(service_id, od date, cena)`; povinnost bere cenu platnou v daném měsíci | drop tabulky, výpočet se vrátí k aktuální ceně |
| **Doplňky na faktuře zvlášť** | Ekonomika nerozliší tarif a moduly (oboje je položka „předplatné“) | `jobi_faktury_polozky.doplnek text null` (kód z `cenik.ts`) plněný při vystavení | drop sloupce |
| **Provize jako zdroj příjmu** | dnes vedené mimo tržby Jobi | rozhodnutí majitele: jsou provize příjmem Jobi (pak řádek v tržbách), nebo osobním příjmem majitele z interního servisu (pak zůstává zvlášť jako teď) | – |

**Směr provizí (ověřeno čtením produkce 7. 12.)**: `provize_*` počítá procento z cen
zakázek servisu (sazba 7,5 %), které servis vyplácí majiteli aplikace. Za 12 měsíců
42 vyúčtování, ~270 tis. Kč, vše označené jako vyplacené – **všechno z interního
servisu**; jediný platící servis má sazbu 5 % nastavenou, ale zatím žádnou položku.
Proto je Ekonomika ukazuje odděleně a nepočítá je do MRR ani tržeb.

## 7. Roadmapa

| Etapa | Obsah | Stav |
|---|---|---|
| 1 | shell, design, Přehled, Servisy, souhrn detailu | hotovo (PR #92, koncept) |
| 2 | Service Intelligence: analytika servisu, využití funkcí, zdraví, Live, onboarding | hotovo, v PR #92 (koncept) |
| 3 | finanční centrum (Platby, Faktury, roční historie, pohledávky, zápis platby), K vyřízení po skupinách, grafy, profil detailu; migrace agregací a telemetrie připravené | **hotovo lokálně**, migrace nespuštěné |
| 4 | Ekonomika (Přehled, Náklady, Ziskovost, SaaS, ekonomika servisu), doložené provize, finanční model (audit oprav, částečné platby, rozpis faktury), balíček nasazení agregací, návrh Access a zásad telemetrie | **hotovo lokálně**, migrace nespuštěné |
| 5 | spuštění agregací (balíček), historie cen, ochrana pages.dev (4.4/4.5), telemetrie po schválení zásad (9), měření na produkci | čeká na schválení |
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
- **Ochrana `*.pages.dev`** – konkrétní návrh v 4.4 (Access na náhledy + Bulk Redirect produkčního pages.dev), čeká na schválení.

### 7.2 Nedokončené ve třetí etapě (přesně; stav po etapě 4 v 7.3)

- **Migrace agregací a telemetrie** – připravené a otestované lokálně, na produkci nespuštěné (čeká na schválení koordinační session a majitele).
- **Telemetrie v aplikaci** – klient zapisuje jen po spuštění migrace; do té doby volání tiše selže (bez dopadu na aplikaci). Doplnit zmínku do zásad zpracování osobních údajů (verze aplikace, platforma, den poslední aktivity člena).
- **Výkon po agregaci na produkci** – změřit po spuštění (5.1).
- **Hromadné upomínky** – jen ruční upomínka jednomu servisu (text + kopírovat / e-mail z vlastního klienta). Hromadné odeslání s náhledem příjemců záměrně není, automatické upomínky vypnuté.
- **Částečná ruční platba, auditovaná oprava, historie cen, doplňky na faktuře** – návrhy 6.5, bez migrace.
- **Provize v Ekonomice** – čeká na rozhodnutí majitele (6.5).
- **Hromadné akce faktur** – zůstávají v původním panelu (potvrzení s výčtem faktur a příjemců); nový přehled je jen čte.
- **Scénáře QA bez reálných dat**: zkušební období a provizní servis jsou ověřené jen v ukázce (na produkci žádný servis ve zkušebním období a žádná provizní položka platícího servisu); neoprávněný uživatel ověřený SQL testy (RPC odmítnou), ne v prohlížeči.
- **Ochrana `*.pages.dev`** – návrh 4.4, v Cloudflare nic nezměněno.

### 7.3 Nedokončené ve čtvrté etapě (přesně)

- **Migrace etapy 4** (`20261219*`, `20261220*`) – otestované na čisté DB a lokálně,
  na produkci nespuštěné. Do té doby Ekonomika na produkci ukáže „Na tomto serveru ještě
  není …“ (žádná nula, žádný pád); zápis platby po částech spadne zpět na dnešní chování.
- **Rozpis faktur zpětně** – záměrně bez backfillu; starší faktury mají složení odhadem
  z dnešního nastavení (označeno „≈“ / „odhadem“).
- **Historie cen** začíná dnem spuštění migrace; MRR a pohyby za dřívější měsíce jsou
  „nevíme“. Proto doporučení spustit ji samostatně co nejdřív (balíček, kap. 7).
- **Sazby spotřeby** (Kč za SMS segment, číslo, GB) – zadává majitel v Náklady → Sazby;
  bez nich je odhad přímých nákladů „chybí sazba“.
- **CAC** – jen z nákladů v kategorii marketing; LTV je hrubý odhad (ARPA × marže ÷ odchod);
  oba v bublině označené jako orientační.
- **Kurzy ČNB** – existující edge funkce `kurz-cnb` umí v této větvi historický kurz
  k datu (`b386e51`); na produkci běží starší verze (jen dnešní kurz) → nasadit
  spolu s Ekonomikou, do té doby kurz z výpisu nebo ruční.
- **Upomínky a fakturace** – beze změny, automatika vypnutá; částečná platba nikoho
  neupomíná ani nefakturuje.
- **Telemetrie** – návrh zásad (9) čeká na schválení majitele; klient v aplikaci
  (`src/lib/telemetrie.ts`) bez spuštěné migrace nic neodešle (RPC neexistuje, chyba
  se tiše ignoruje), do `localStorage` si ukládá jen den posledního pokusu.
- **Cloudflare** – nic nezměněno (4.4, 4.5).
- **Snímky** jsou z ukázky; lokální DB ověřila zápisy (1d.3), ale ne vzhled se skutečnými
  produkčními čísly.

## 8. Vývoj a kontrola

- `npm run dev:admin` → `http://localhost:1440/servisadmin/servisadmin.html`
- Ukázková data jen ve vývoji: `?demo=300` (počet servisů), `?demo=prazdno`,
  `?demo=chyba` před `#`. V produkčním buildu jsou vypnutá.
- Logika je v `src/admin/prehled.ts` a `smerovani.ts` a má testy.

## 9. Telemetrie – rozsah a návrh doplnění zásad (k odsouhlasení, nic nezveřejněno)

Migrace `20261218140000_owner_telemetrie.sql` (nespuštěná) a klient `src/lib/telemetrie.ts`.

**Rozsah (přesně a nic víc):**

| Údaj | Kde | Podoba | Kdy se zapíše |
|---|---|---|---|
| den poslední aktivity člena servisu | `clen_aktivita.den` | datum (pražský den), bez času | při otevření aplikace, nejvýš 1× denně |
| platforma | `clen_aktivita.platforma` | `web` / `macos` / `windows` / `ios` / `android` / `unknown` | totéž |
| verze aplikace | `clen_aktivita.verze` | text ≤ 32 znaků | totéž, nebo při změně verze |
| splnění kroku „První kroky“ | `onboarding_kroky` | servis + krok + čas prvního splnění | jednou, nikdy se nepřepisuje |

Neukládá se: historie dnů, kliky, stránky, obsah, IP adresa, user agent, identifikátor
zařízení, poloha. Jeden řádek na člena a servis (přepisuje se). Root owner se
nezapisuje. Číst smí jen majitel Jobi (RLS `je_root_owner()`), zapisovat jen přihlášený
člen sám za sebe přes RPC.

**Retence:** `clen_aktivita` se smaže s členstvím (trigger) i s účtem (FK) a řádky
starší 400 dní maže denní úklid; `onboarding_kroky` se smaže se servisem.

**Role a právní základ:** Jobi je u těchto údajů **správce** (jde o provoz a rozvoj
vlastní služby, ne o data zákazníků servisu). Základ: **oprávněný zájem** (čl. 6 odst. 1
písm. f GDPR) na zajištění funkčnosti, podpory starších verzí a zlepšování onboardingu.
Údaje jsou minimální a pseudonymní, ukládají se do stávající databáze (Supabase, EU)
– nový zpracovatel nevzniká. Bez souhlasu, protože se do zařízení neukládá nic
k sledování (jen den posledního zápisu v `localStorage`, nutný k omezení na 1× denně –
technicky nezbytné). Doporučení: posoudit balanční test (krátký záznam v interní
dokumentaci), nic víc není potřeba.

**Návrh textu do `web/ochrana-osobnich-udaju.html`** – nový řádek tabulky „Co zpracováváme“:

> Údaj: Den posledního použití aplikace, platforma a verze aplikace; kdy servis splnil
> kroky úvodního nastavení · Proč: podpora verzí aplikace, řešení potíží a zlepšování
> úvodního nastavení · Právní základ: oprávněný zájem · Jak dlouho: po dobu členství
> v servisu, nejdéle 400 dní od posledního použití

a doplnění odstavce „Cookies a měření“ za větu o prohlížeči:

> Aplikace si jednou denně poznamená, že jste ji použili, spolu s platformou a verzí
> aplikace. Neukládáme, co v aplikaci děláte, ani IP adresu či identifikátor zařízení.

Zásady jsou zákaznická stránka → změna jde do stejného PR jako spuštění telemetrie
a s datem účinnosti; nápověda se netýká. **Nic z toho není zveřejněno.**

**Rollback:** (1) vypnout zápis v aplikaci (odstranit volání `zaznamenejAktivitu` /
`zaznamenejOnboarding`, release), (2) migrace vpřed s textem z hlavičky
(`drop function telemetrie_*`, `drop table clen_aktivita, onboarding_kroky`) –
data se smažou, (3) vrátit text zásad s datem změny.

**Pořadí nasazení:** schválení textu zásad majitelem → migrace (koordinační session)
→ zveřejnění zásad → release aplikace s klientem. Bez kroku 1 se migrace telemetrie
nespouští (balíček agregací ji výslovně vynechává).
