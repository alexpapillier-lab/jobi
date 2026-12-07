# Owner 2.0 – proud D: obchodní růst a produktová analytika (etapa 7, body 19–25)

Větev `admin/proud-d-rust`. Kód v `src/admin/rust/`, rozšíření existujících obrazovek
Využití funkcí a Onboarding, tři migrace `20261224100000`–`20261224120000`.
Nic se nenasadilo, nic se nezveřejnilo, žádný e-mail ani SMS.

Nápověda: netýká se (Owner admin je interní nástroj majitele Jobi; zákaznická
komponenta oznámení zatím není zapojená).

## Co je hotové a otestované

| Bod | Obrazovka (adresa) | Soubory | Testy |
|---|---|---|---|
| 19 Customer Health | Analytika → Zdraví zákazníků (`#/analytika/zdravi`) | `Zdravi.tsx`, `zdraviData.ts`, `model.ts` (`hodnotAktivitu`, `zdraviServisu`, `prehledZdravi`) | `rust.test.ts` (aktivita, signály, přehled) |
| 20 Porovnání servisů | Analytika → Porovnání servisů (`#/analytika/porovnani?s=id,id`) | `Porovnani.tsx`, `model.ts` (`sestavPorovnani`, `skupinyPodleVelikosti`) | `rust.test.ts` |
| 21 Adopce | Analytika → Využití funkcí, pod maticí: trychtýř, vývoj 13 měsíců, poprvé/naposledy, „Kam investovat“ | `AdopceRozsireni.tsx`, `model.ts` (`trychtyrFunkci`, `kamInvestovat`) | `rust.test.ts` |
| 22 Onboarding a konverze | Analytika → Onboarding, pod dnešním stavem: kohorty, rozložení fází, zdroje (CRM), CAC/LTV | `Konverze.tsx`, `model.ts` (`kohorty`, `casFaze`, `cacLtv`) | `rust.test.ts` |
| 23 Feedback Center | Analytika → Feedback Center (`#/analytika/feedback`, roadmapa `?pohled=roadmapa`) | `Feedback.tsx`, migrace `20261224110000` | `rust.test.ts`, `supabase/tests/owner_rust_feedback.sql` |
| 24 Oznámení | Analytika → Oznámení (`#/analytika/oznameni`) | `Oznameni.tsx`, migrace `20261224120000`, nezapojené `src/lib/oznameni.ts` + `src/components/OznameniZakaznikum.tsx` | `rust.test.ts`, `src/lib/oznameni.test.ts`, `supabase/tests/owner_rust_oznameni.sql` |
| 25 Měsíční report | Analytika → Měsíční report (`#/analytika/report?k=2026-11`) | `Report.tsx`, `model.ts` (`sestavReport`, `reportCsv`, `reportMarkdown`) | `rust.test.ts` |

Ověřeno: `npx vitest run` (vše zelené, 38 testů proudu D + 5 testů oznámení),
`npx tsc --noEmit -p .`, `npm run lint` (0 chyb, v souborech proudu D 0 varování),
`npm run build:admin`, čistá DB `PGPORT_TEST=55444 SQL_TESTY=1 bash scripts/test-migrace-na-cisto.sh`
(včetně `owner_rust_analytika.sql`, `owner_rust_feedback.sql`, `owner_rust_oznameni.sql`).
Vizuálně na lokálních zátěžových datech (302 servisů, 350 000 zakázek) při 1440 a 375 px:
Zdraví, Porovnání, Využití funkcí, Onboarding, Feedback (založení požadavku a zdroje),
Oznámení (koncept a přesný seznam příjemců – **nezveřejněno**), Report. Testovací záznamy
jsem z lokální DB smazal.

V ukázkovém režimu (`demo`) jsou nové obrazovky vypnuté s vysvětlením – počítají ze
serverových agregací, které ukázková data nemají.

## Metodiky

### Zdraví zákazníka (19)

Žádné skóre. Zdraví = seznam signálů, každý s **pravidlem** a **důvodem v číslech**;
bez signálu není servis nikdy „rizikový“. Základ jsou signály Přehledu/Servisů
(`signalySeznamu`: platby, zkušební období, chyby 24 h, limity), k nim:

- **Aktivita proti vlastní historii** (`rust_tydenni_rady`, 70 týdnů po 7 pražských dnech):
  obvyklý týden = průměr týdnů 3–14 zpět (jen týdny, kdy servis existoval).
  - nový zákazník (< 8 týdnů) → trend se nehodnotí, jen poznámka;
  - malý provoz (obvykle < 1 zakázka týdně) → trend se nehodnotí;
  - neobvyklý pokles = poslední 2 týdny pod polovinou obvyklého (jen při obvykle ≥ 3);
  - sezónnost: s ≥ 66 týdny historie se porovná stejné období loni – pokud tehdy proběhl
    podobný pokles, je signál jen „info“ (Pokles aktivity – loni podobně);
  - přestal zakládat = 3 týdny bez zakázky (u platícího s obvykle ≥ 3 týdně „problém“);
  - méně pracovních dní = aktivní dny posledních 4 týdnů pod polovinou týdnů 5–16 zpět.
  Hrubé „pokles proti předchozím 30 dnům“ ze seznamu se nahrazuje tímto hodnocením.
- **Přestal používat funkci**: aspoň 5 použití během ≥ 4 týdnů a pak 30–180 dní nic
  (zaplacená funkce = pozor, jinak info). Zdroj `rust_pouziti_obdobi` za celou historii.
- **Onboarding**: povinné kroky „První kroky“ nehotové týden po založení (stejná pravidla
  jako karta v aplikaci, `lib/onboardingKroky`).
- **Technika**: 15+ hlášení chyb za 7 dní; nevyřešená chyba nahlášená ve Feedback Center
  (po 14 dnech pozor).
- **Požadavky z CRM (proud A)**: volitelný vstup `crm` (`VstupCrm`); dokud není propojen,
  obrazovka říká „Bez signálů z: otevřené požadavky z CRM“.

„Vyžaduje pozornost“ = obchodní servis s aspoň jedním signálem pozor/problém, řazeno
problém → počet varovných signálů → MRR. Komponenta `Zdravi` má slot `akceCrm`
(servis, signály) → tlačítko na založení úkolu v CRM zapojí hlavní session.

### Porovnání servisů (20)

Všechny vybrané servisy (max 6, v adrese `s`) za **stejné období** (měsíc/čtvrtletí/rok/vlastní,
stejná volba jako Ekonomika, nejvýš 24 měsíců, pražské hranice měsíců):

- aktivita `rust_aktivita_obdobi` – definice shodná s `owner_denni_rada` (SQL test to hlídá);
- používané funkce `rust_pouziti_obdobi` – míry shodné s `owner_pouziti_funkci` (SQL test);
- SMS a úložiště z `owner_spotreba_servisu` (jako Ziskovost);
- příjmy, přímé náklady, příspěvek a marže **přímo** z `useZiskovost`/`sestavZiskovost`
  Ekonomiky – žádná druhá metodika;
- skupiny podobné velikosti podle zakázek za 30 dní (malé < 20, střední 20–99, velké 100+);
  medián jen z obchodních servisů, peníze jen ze servisů s příjmem.

Omezení srovnatelnosti u každého servisu: založen během období, interní/testovací,
bez příjmu (nula není ztráta), chybějící sazby, neúplná evidence nákladů; nahoře
varování na různé velikosti, různé tarify a běžící období. Nedostupná data jsou „–“, nikdy 0.

### Adopce (21)

Jednotkou je vždy **počet servisů** – jednotky použití (SMS, rezervace…) se nesčítají.
Trychtýř: oprávněné (doložený nárok; u základu všechny) → aktivované (jen kde se zapíná)
→ nakonfigurované (jen kde je krok nastavení) → používané (doložené použití v období
z matice). „Aktivace → použití“ je jediné procento (servisy / servisy). Vývoj = kolik
servisů funkci v měsíci použilo (`rust_adopce_mesicne`, 13 měsíců, rozběhnutý měsíc
šrafovaný). Poprvé/naposledy a „nově za 90 dní“ z celé historie. Proklik vede na seznam
servisů matice (filtr Používá / Zapnuto, nepoužívá).

„Kam investovat“ (pravidla, každé s důvodem): zapnuto ale nepoužíváno (≥ 3 zapnuly,
používá < ½), nízká adopce (< 20 % oprávněných), klesá (poslední celý měsíc < 80 %
měsíce o 3 dříve), roste (+2 a +20 %), stabilní; < 5 oprávněných = málo dat.

### Onboarding a konverze (22)

Dnešní stav zůstal (stávající obrazovka). Nově **historická konverze jen z doložených
časů** (`rust_milniky_servisu`), nikdy z dnešního stavu:

| Fáze | Zdroj času |
|---|---|
| registrace | `auth.users.created_at` vlastníka servisu |
| založení servisu | `services.created_at` |
| základní konfigurace | telemetrie První kroky – **neměřeno**, dokud telemetrie (proud po schválení) neběží |
| první zakázka / první dokončená | `min(created_at)` / `min(completed_at)` zakázek (bez ukázkových a smazaných) – ze zakázek nic dalšího |
| pravidelné používání | první den, kdy měl servis za 30 dní ≥ 8 dní se zakázkou |
| placený tarif | první zapsaná platba nebo první cena v historii cen |
| ukončení | `platby_nastaveni.zruseno_k` (jen pokud už nastalo) |

Kohorty podle měsíce založení (posledních 12): kolik servisů fázi dosáhlo celkem a do
30 dní, medián dní k první zakázce, mladé kohorty označené „běží“. Zdroje získání čtou
volitelný vstup CRM (`zdrojeZiskani`) – bez něj vysvětlení. **CAC/LTV** jen při
6 celých měsících historie MRR, ≥ 3 nových platících, ≥ 1 odchodu a evidovaných nákladech
kategorie Marketing; vstupy stejné jako Ekonomika → SaaS analytika (CAC = marketing
6 měsíců / noví platící; LTV = ARPA × (1 − variabilní náklady/ARPA) / průměrný churn).
Jinak se zobrazí, co chybí.

### Feedback Center (23)

Typy: nová funkce, chyba, UX problém, obchodní požadavek, individuální integrace,
podnět k cenám. Požadavek: název, popis, priorita, stav, datum přijetí, interní poznámka,
odkaz na GitHub issue/PR (validovaný), roadmapa (Teď / Další / Později). **Zdroje** =
kdo to chtěl (servis nebo jméno zájemce), kanál, datum, poznámka; zrušení zdroje jen
s důvodem. **Sloučení** podobných: požadavek dostane `sloucen_do` + důvod, zdroje
zůstávají u původního záznamu, sloučení jde vrátit (bez cyklů, cíl nesmí být sloučený).
Počet nezávislých zákazníků = různé servisy + různá jména napříč stromem sloučených,
bez zrušených zdrojů. Roadmapa = otevřené hlavní požadavky podle sloupce + hotové.
Otevřené chyby od servisů se propisují do Zdraví.

### Oznámení (24)

Koncept → náhled → přesný seznam příjemců → **výslovné zveřejnění** (opsat počet
příjemců; server navíc chce potvrzení `ZVEŘEJNIT` a shodný počet, jinak chyba 40001)
→ stažení s důvodem. Cílení: všichni (aktivní mimo testovací), vybrané servisy, interní
servisy, uživatelé modulu (aktivní platný nárok). **Beta testeři a platforma nejsou
podporované** – v datech není beta skupina a platformu zná jen neschválená telemetrie
(v UI vysvětleno). Příjemci se při zveřejnění zmrazí do `oznameni_prijemci`.
Období zobrazení nejvýš 180 dní, odkaz jen https.

Zobrazení v aplikaci: `src/lib/oznameni.ts` (čtení přes RLS, výběr aktuálních, zavření
v localStorage) a `src/components/OznameniZakaznikum.tsx` – **nikde nevykreslené**
(test `oznameni.test.ts` hlídá, že komponentu nikdo neimportuje; při zapojení se ten
test smaže vědomě). Člen vidí přes RLS jen zveřejněná oznámení v období, jejichž
zmrazení příjemci obsahují jeho servis (pozastavení členové ne), a jen veřejné sloupce.
Pozn.: aplikace čte oznámení jen pro otevřený servis (RPC `oznameni_pro_servis`, rozhodnutí majitele 8. 12. 2026) – člen více servisů vidí oznámení servisu A jen v servisu A.

### Měsíční report (25)

Jeden měsíc (výchozí poslední celý; `k=YYYY-MM`) ze **stejných zdrojů**: zákazníci ze
souhrnů Přehledu, MRR a jeho změny `pohybyMrr` (historie cen – před jejím začátkem
„neúplné“, nedopočítává se), peníze `spocitejObdobi` Ekonomiky (přijaté příjmy, uhrazené
a evidované náklady, předběžný provozní výsledek peněžně i manažersky, pohledávky,
provize), aktivita a adopce proti předchozímu měsíci, chyby (top kódy), pozornost ze
Zdraví (stav k dnešku), příležitosti jen jako signály z dat (konec zkušebního období,
limity) – evidované příležitosti dodá CRM. Neúplná data jsou označená, nahoře
upozornění (běžící měsíc, neúplná evidence nákladů, výsledek ≠ účetní zisk).
Tisk přes `window.print()` s tiskovým CSS (bez navigace), export CSV (středník, UTF-8
s BOM pro Excel) a Markdown – jen stažení souboru, nic se neodesílá.

## Migrace

| Migrace | Účel | Oprávnění | Rollback | Testy |
|---|---|---|---|---|
| `20261224100000_owner_rust_analytika.sql` | jen čtecí agregace `rust_tydenni_rady`, `rust_aktivita_obdobi`, `rust_pouziti_obdobi`, `rust_adopce_mesicne`, `rust_milniky_servisu`, `rust_chyby_obdobi` (+ interní `_rust_udalosti_funkci`) | security definer, `je_root_owner()`, revoke public/anon, grant authenticated; interní funkce nejde volat vůbec; limity období (≤ 800 dní, ≤ 110 týdnů) | v hlavičce: `drop function` všech funkcí | `owner_rust_analytika.sql` – shoda s `owner_pouziti_funkci`/`owner_denni_rada`, milníky, odmítnutí ne-roota a anon |
| `20261224110000_owner_feedback.sql` | `feedback_pozadavky`, `feedback_zdroje`, `feedback_audit` + RPC `rust_feedback_uloz/zdroj/zdroj_zrus/sloucit/rozdelit` | RLS čtení jen root, žádné přímé zápisy, zápisy jen RPC s `klic` (idempotence), audit triggerem | v hlavičce: drop funkcí a tabulek | `owner_rust_feedback.sql` – CRUD, idempotence, sloučení bez cyklů, rozdělení, audit, odmítnutí člena/anon |
| `20261224120000_owner_oznameni.sql` | `oznameni`, `oznameni_prijemci` + RPC `rust_oznameni_seznam/uloz/prijemci/zverejnit/stahnout`, ochranné triggery | root přes RPC; **výjimka**: člen čte přes RLS jen zveřejněná oznámení pro své servisy a jen veřejné sloupce (column grant); trigger brání zveřejnění bez RPC (session proměnná), úpravě po zveřejnění a vložení mimo koncept | v hlavičce: drop funkcí, triggerů a tabulek | `owner_rust_oznameni.sql` – koncept, náhled příjemců, odmítnutí bez potvrzení / se změněným počtem, zmrazení, RLS člena a cizího servisu, skryté sloupce cílení, stažení, cílení podle modulu |

`supabase/tests/brana_zapisu_vyjimky.txt`: přidány `feedback_zdroje` a `oznameni_prijemci`
(zapisují jen security definer RPC majitele, ne přihlášený uživatel servisu).
Všechny tři migrace jsou nasazené na **lokální** sdílené DB (`psql -f`), produkce ne.

## Co chybí / otevřené

- **CRM (proud A)**: otevřené požadavky, zdroje získání a příležitosti jsou připravené
  jako volitelný vstup (`VstupCrm`) – zapojí hlavní session, stejně jako `akceCrm`
  (úkol v CRM ze Zdraví).
- **Telemetrie První kroky**: konfigurace v konverzi je „neměřeno“, dokud telemetrie
  neběží (funkce ji čte dynamicky, až tabulka existuje).
- **Zobrazení oznámení v aplikaci** je připravené, ale nezapojené (samostatné schválení).
  Před zapojením rozhodnout, zda oznámení vázat na aktivní servis člena.
- Cílení beta/platforma – až budou data (feature flags, schválená telemetrie).
- Zátěžová data jsou založená dnes, takže lokálně je většina servisů „nový zákazník“
  a historie MRR prázdná – metodiky jsou pokryté unit testy.
- Řádek D v `docs/OWNER_2_PROGRESS.md` aktualizuje hlavní session při slučování.

## Rozhodnutí

- Žádný výpočet z řádků v prohlížeči jako záloha agregací – bez migrace obrazovka řekne,
  že na serveru chybí agregace (čísla by jinak byla tiše neúplná).
- Metodiky agregací se nesmějí rozejít s existujícími (`owner_pouziti_funkci`,
  `owner_denni_rada`) – hlídá SQL test.
- Sdílené soubory jen aditivně: `smerovani.ts` (5 podstránek Analytiky), `AdminApp.tsx`
  (importy, větve, vypnutí v demu), `obrazovky/Adopce.tsx` a `obrazovky/Onboarding.tsx`
  (jedna komponenta navíc, text hlavičky Onboardingu), `analytika/signaly.ts` (oblast
  „pozadavky“). `admin.css` ani `data.ts` beze změny – styly v `rust/rust.css` (`ow-rs-`).
- Oznámení: zveřejnění je dvojitě chráněné (UI opsání počtu + server potvrzení a shoda
  počtu); příjemci zmrazení, aby pozdější změna servisů neměnila, kdo oznámení viděl.
