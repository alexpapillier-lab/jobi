# E2E testy

Projdou hlavní cestu servisu v prohlížeči: přihlásit se, založit zakázku,
najít ji v seznamu a přidat provedenou opravu. Doplňují unit testy, které
hlídají výpočty, ale o rozbité obrazovce nic nevědí.

Kromě toho hlídají to nejdůležitější: **že se nic neztratí mezi aplikací
a databází**. Několik testů proto shodí síť přesně mezi kliknutím a zápisem
a hodnotu pak ověřuje až po přenačtení stránky – to, co je jen na obrazovce,
takový test neuspokojí.

| Soubor | Co hlídá |
| --- | --- |
| `zakazka.spec.ts` | příjem, opravy, kontrola po opravě, zápůjčka, stopky, storno |
| `spolehlivost.spec.ts` | fronta neuložených změn, výpadek sítě, komentáře |
| `nahradni-vraceni.spec.ts` | náhradní zařízení se při vydání označí jako vrácené (jen se zapnutým nastavením) |
| `vypadky.spec.ts` | výpadek u zákazníka, reklamace, nabídky, kontroly, termínu a objednávky dílů; zavření okna, přepnutí servisu, odhlášení, souběžná úprava |
| `sklad.spec.ts` | produkty, počty kusů, odchod ze stránky před zápisem |
| `listy-mobil.spec.ts` | na 390 px: lišta Skladu „Příjem zboží / Nový díl“ a lepivý pruh karty zákazníka zmizí po odchodu na jinou stránku a nic po nich nebere dotyky |
| `cenik.spec.ts` | ceník oprav a opakování neúspěšného zápisu |
| `embedy.spec.ts` | ceník a formulář objednávky na webu servisu (statická stránka, API podvržené): výběr modelu, hledání, Objednat → předvyplněný formulář, kontrola polí, světlý/tmavý web |
| `objednavky-dilu.spec.ts` | objednávka u dodavatele od návrhu po naskladnění |
| `faktura-a-nabidka.spec.ts` | nabídka, faktura, uzávěrka, rozepsaný doklad |
| `pokladna-eet.spec.ts` | okno platby se zapnutou EET (Playground): platbu, kterou mezitím předběhlo jiné zařízení, nezapíše; skutečný čas platby po výpadku jde do pohybu i tržby EET |
| `automaticka-faktura.spec.ts` | automatická faktura: zapnutí v Nastavení, koncept po vydání zakázky, druhé vydání druhou fakturu nevytvoří; po sobě vypne |
| `portal.spec.ts` | zákazník schválí nabídku přes odkaz appjobi.com/z (stránka z `web/z/`, viz `portalZRepozitare`) |
| `sms-souhlasy-prijem.spec.ts` | souhlasy se SMS při příjmu: předem jen servisní (nastavení), odškrtnutý se neuloží, „Zákazník souhlasí se vším“ |
| `statistiky.spec.ts` | čísla odpovídají tomu, co se stalo |
| `statistiky-prehled.spec.ts` | dlaždice Přijato / Rozpracováno / Tržby a poznámka „podle data vydání“ přežijí přepnutí období |
| `statistiky-mobil.spec.ts` | Statistiky na počítači i na 390 px: šipky období, porovnání, záložky, export CSV, nic nepřetéká; plátce DPH vidí tržby bez DPH, přepínač s DPH a zisk se nemění |
| `statistiky-clenove.spec.ts` | Statistiky P2 na počítači i na 390 px: záložka Členové (opravil a tržba bez DPH přiděleného člena), karta Díly s marží ze základu, Doba opravy a heatmapa ze serveru, nic nepřetéká |
| `statistiky-odkaz.spec.ts` | Odkaz „Otevřít Statistiky“ z e-mailového reportu (`?statistiky=RRRR-MM&servis=…`) otevře Statistiky na minulém měsíci a parametry z adresy zmizí |
| `odmeny.spec.ts` | pravidlo odměn v Nastavení, přepínač Odměny v navigaci, zaměstnanec měsíce; po sobě uklidí |
| `pruvodci.spec.ts` | otazník → Průvodce a nápověda → Spustit, Další, Hotovo, Přeskočit průvodce |
| `kalendar.spec.ts` | slíbený termín dokončení |
| `soubezna-prace.spec.ts` | dva lidé naráz, práva technika |
| `obnova-dat.spec.ts` | otevřené Zakázky se obnoví samy i po výpadku realtime, návratu na kartu a otevření detailu |
| `servisy.spec.ts` | založení servisu, zkratka v číslech zakázek, pozvánky, smazání servisu |
| `onboarding.spec.ts` | první hodina nového zákazníka: registrace, servis, První kroky, zakázka, faktura, tisk, portál |
| `prohlizece.spec.ts` | hlavní cesty v Safari a Firefoxu, portál v mobilním Safari |
| `zakaznici*.spec.ts`, `hledani`, `nastaveni`, `reklamace`, `rezervace`, `prihlaseni` | zbytek |

## Kde testy běží

Proti **lokálnímu Supabase**, ne proti produkci. CI (`.github/workflows/e2e.yml`)
si v každém běhu postaví vlastní stack v Dockeru:

1. `supabase start` – Postgres, Auth, REST, Realtime, Storage; aplikuje
   všechny migrace ze `supabase/migrations`.
2. `e2e/seed-lokalni.sql` – účty `e2e@jobi.test` a `e2e-technik@jobi.test`,
   „E2E testovaci servis“ (`882beee7-…`, zkratka E2E) a všechno, s čím testy
   počítají (viz níž).
3. `supabase functions serve` – edge funkce z repozitáře.
4. `VITE_SUPABASE_URL` / `VITE_SUPABASE_PUBLISHABLE_KEY` z `supabase status`; hesla
   účtů se generují při každém běhu (`openssl rand`).

Job nemá žádné produkční secrets. Každý běh má vlastní databázi, takže si
běhy nepřekážejí a data po sobě nemusí uklízet – po běhu runner zmizí i s ní.

### Souběžné části

Sada jede ve **4 souběžných částech** (joby „E2E část i/4“), každá na vlastním
runneru s vlastním lokálním Supabase. Výsledek hlásí souhrnný job pod
původním názvem **„Hlavní cesty v prohlížeči“** – projde, jen když prošly
všechny části. Záznamy ze spadlých testů jsou v artefaktech
`playwright-vysledky-cast-<i>`.

Soubory rozděluje `e2e/shardy.mjs` podle naměřené délky v
`e2e/shardy-vahy.json` (sekundy na soubor), ne `--shard=i/N`: Playwright
dělí podle počtu testů a části pak vycházely 2 / 7 / 11 / 11 min. Soubor se
nikdy nedělí (úklidové testy a `serial` bloky spoléhají na pořadí v něm) a
uvnitř části jedou soubory abecedně. Nový soubor bez váhy dostane medián;
váhy stačí občas obnovit z časů v logu běhu. Přehled rozdělení:

```bash
node e2e/shardy.mjs --prehled 4
```

Testy nesmí počítat s daty z **jiného** souboru – ten může jet v jiné části
s jinou databází.

Do 12/2026 sada jezdila proti ostrému Supabase ve vlastním servisu. Plný
běh (~200 testů, ~50 min) ale zatěžoval produkci natolik, že skuteční
uživatelé dostávali 503 a „Kontrola připojení k cloudu…“ a testy samy
narážely na `Failed to fetch` a limity portálu.

## Spuštění místně

```bash
supabase start -x studio,imgproxy,vector,logflare,supavisor,postgres-meta,mailpit
export E2E_PASSWORD="$(openssl rand -base64 24)" E2E_PASSWORD_TECHNIK="$(openssl rand -base64 24)"
psql "$(supabase status -o env | sed -n 's/^DB_URL="\(.*\)"/\1/p')" -v ON_ERROR_STOP=1 \
  -v heslo_majitel="$E2E_PASSWORD" -v heslo_technik="$E2E_PASSWORD_TECHNIK" -f e2e/seed-lokalni.sql
echo "ROOT_OWNER_ID=$(psql "$(supabase status -o env | sed -n 's/^DB_URL="\(.*\)"/\1/p')" -At -c 'select public.root_owner_id()')" > /tmp/funkce.env
supabase functions serve --no-verify-jwt --env-file /tmp/funkce.env &
eval "$(supabase status -o env | sed -n 's/^API_URL=/export VITE_SUPABASE_URL=/p; s/^PUBLISHABLE_KEY=/export VITE_SUPABASE_PUBLISHABLE_KEY=/p')"
export VITE_ROOT_OWNER_ID="$(psql "$(supabase status -o env | sed -n 's/^DB_URL="\(.*\)"/\1/p')" -At -c 'select public.root_owner_id()')"
npm run test:e2e
```

Seed jde jen do čerstvé databáze (pojistka odmítne databázi, která už
servisy má); znovu od nuly: `supabase db reset` a seed znovu. Proměnné
z prostředí mají přednost před `.env.local` – kdo tam má ostrý Supabase,
musí je exportovat, jinak by aplikace jela proti produkci.

Vývojový server si Playwright spustí sám (`npm run dev:web` na portu 5190).
Pro krokování a prohlížení snímků slouží `npm run test:e2e:ui`.

## Safari a Firefox

Hlavní sada schválně jede jen v Chromiu – běží v CI po každém pushi a tři
prohlížeče by ji ztrojnásobily. Malá sada pro ostatní prohlížeče má vlastní
config a pouští se zvlášť:

```bash
E2E_PASSWORD='…' npm run test:e2e:prohlizece
```

## První hodina nového zákazníka

`onboarding.spec.ts` jde cestou, kterou projde každý, kdo si Jobi zkusí:
registrace → založení servisu → karta „První kroky“ → první zakázka → faktura
→ tisk ve webové větvi → odkaz pro zákazníka. Ostatní sady jezdí v servisu,
který má za sebou měsíce provozu, takže o prázdném servisu nevědí nic.

```bash
E2E_ONBOARDING_PASSWORD="$(openssl rand -base64 24)" npm run test:e2e:onboarding
```

Heslo se generuje při běhu a v repozitáři není. Sada **zakládá účet a servisy
v ostré databázi**; servisy si na konci smaže (`service-delete-own`, pojistka
na název „E2E onboarding“), účet smazat nejde – aplikace na to rozhraní nemá –
a zůstane v Auth. Adresy jsou vždy na `@jobi.test`, takže žádný e-mail
neodejde. Proto má sada vlastní config a v CI neběží.

Projdou v ní jen cesty, bez kterých se nedá pracovat: přihlášení, seznam
a založení zakázky, hledání, faktura, tisk dokladu ve webové větvi
(`src/lib/webPrint.ts`) a zákaznický portál. Portál se navíc otevírá v
**mobilním Safari** (`devices["iPhone 14"]`) – zákazník ho na iPhonu jinak
otevřít nemůže, WKWebView i Chrome pro iOS jedou na WebKitu.

Na co si tu dát pozor:

- **Netestuje se vývojový server, ale hotový build** (`vite build` do
  `dist-web-prohlizece/`, pak statický server). Za prvé se tím testuje to, co
  zákazník opravdu dostane – Vite ve vývoji posílá zdrojáky jak jsou (esnext),
  build je přepisuje kvůli Safari 14. Za druhé vývojový server po každé úpravě
  souboru přenačte stránku a rozjetý test tím spadne uprostřed.
- **Portál běží ze statického serveru nad `web/`** (port 5762), ne z
  appjobi.com. Jinak by se opravy v `web/z/` daly ověřit až po nasazení.
- **Testy hlídají i konzoli.** Neodchycená chyba stránky nebo `console.error`
  test shodí – přesně takhle se v Safari a Firefoxu projeví většina rozdílů.
  Výjimky (např. cookie `__cf_bm`, kterou Firefox odmítá Cloudflare) jsou
  v `hlidejChyby` vyjmenované i s důvodem.
- **Podpis v portálu se testuje pixely na canvasu**, ne tím, že tam pole je.
  Prázdné podpisové pole vypadá stejně jako rozbité.

## Testovací účet a data (`e2e/seed-lokalni.sql`)

Seed odpovídá tomu, jak testovací servis vypadal v produkci 7. 12. 2026
(zjištěno čtecími dotazy), včetně stejných id:

- **`e2e@jobi.test`** (`3e2e0000-1111-…`) – vlastník testovacího servisu
  a „Servis Novák“ (druhý servis, na test přepnutí servisu ve `vypadky.spec.ts`).
- **`e2e-technik@jobi.test`** (`3e2e0000-2222-…`) – člen s právy na zakázky,
  stavy, zákazníky, tisk a pokladnu, domovská pobočka hlavní. Bez něj by nešlo
  ověřit, že se změny mezi lidmi propisují a že práva platí i v rozhraní.
- **Majitel aplikace** – lokální účet s id z `app_nastaveni.root_owner_id`
  (zakládají ho migrace), bez známého hesla. Trigger ho přidá do každého
  servisu jako skrytého admina; CI jeho id předá aplikaci (`VITE_ROOT_OWNER_ID`)
  i edge funkcím (`ROOT_OWNER_ID`).
- **Servis `TEST2`**, do kterého e2e účet nepatří (`naroky.spec.ts`).
- Pobočky „Hlavní pobočka“, „Brno – E2E“ (BE), „Ostrava – E2E“ (OE).
- Nároky **trvalé**, ne zkušební: accounting, branches, api_catalog,
  api_inventory, invoices, access, web_formulare, web_cenik, rezervace_ceny,
  tym, vice_ico, pdf_reporty. Modul `sms` schválně chybí (`naroky.spec.ts`).
- Zkratka `E2E` v `service_settings.config` na dvou místech (`abbreviation`
  i `companyData.abbreviation`), protože generátor čísel čte to první
  a nastavení aplikace píše obě.
- Výchozí statusy (Přijato … Dokončeno, Zrušeno), řada faktur FV.
- Ceník (značky Apple QA, Testovací značka QA, Značka AUDIT a jejich modely
  a opravy), sklad „Displej AUDIT“ a „Baterie AUDIT“ s dodavatelem.
- Fixtura **`FIXTURE zakazka bez cisla`** (`hledani.spec.ts`).

Když test začne počítat s něčím dalším, patří to do seedu, ne do ručního
zásahu v databázi.

## Data v produkčním testovacím servisu

Servis „E2E testovaci servis“ v produkci zůstává – jezdí v něm syntetický
hlídač (`scripts/hlidac/`) a ručně pouštěné sady (`servisy`, `onboarding`,
`prohlizece`). Úklid tam dál dělá `public.e2e_uklid()` (pg_cron
`jobi-e2e-uklid`, 02:20 UTC) – maže zakázky, zákazníky, reklamace, faktury
atd. starší než 24 hodin, nesahá na nic, co začíná `FIXTURE`, a pracuje jen
se servisem `882beee7-…`. Ručně: `select public.e2e_uklid(interval '2 hours');`.
Hesla produkčních testovacích účtů jsou v GitHub secrets `E2E_PASSWORD`
a `E2E_PASSWORD_TECHNIK`; CI je od přechodu na lokální Supabase nepoužívá.

## Výkonnostní test (oddělený)

Výkon seznamu zakázek se měří zvlášť, ne v téhle sadě: `npm run test:vykon`
(`playwright.vykon.config.ts`, složka `e2e-vykon/`, workflow „Výkon aplikace“
– ručně a v pondělí 05:10 UTC). Rozpočty jsou v `e2e-vykon/rozpocty.ts`,
výsledky a metodika v `docs/ZATEZ.md`. Funkční E2E testy tak nezávisí na
tom, kolik dat v servisu zrovna je.

V produkčním testovacím servisu jezdí i **syntetický hlídač** (`scripts/hlidac/`, každých
15 minut); v lokální databázi CI není. Zakládá zakázky s číslem `HLIDAC-…`, hned je dává do koše a denní
úloha `jobi-uklid-hlidace` je odtud po dvou dnech maže. Kdyby test počítal
zakázky v seznamu, musí s ním počítat – živá zakázka hlídače v seznamu
existuje jen pár sekund, ale právě v tu chvíli může běžet i test.
Podrobnosti: `jobi-interni:docs/HLIDAC_PROVOZU.md`.

## Na co si dát pozor

- **Testy nejsou paralelní.** Pracují se stejnou zakázkou a společným servisem
  (v rámci jednoho běhu – různé běhy CI mají každý svou databázi).
- **Napovídač zařízení leží přes tlačítko Vytvořit zakázku.** Zavře se
  vyplněním dalšího pole; Escape zavře celé okno, ne jen napovídač.
- **Okno je široké 1440×1000.** V menším se spodní lišta překrývá s obsahem.
- **Osobní předvolby se ukládají k účtu** (`user_preferences`), ne jen do
  prohlížeče. Test, který předvolbu přepne a spadne, ji nechá přepnutou pro
  všechny další běhy – proto si `zakazka.spec.ts` asistenta postupu na začátku
  vždy zapne. Hledání v Nastavení jde přes klíčová slova podsekcí v
  `Settings.tsx`, nový přepínač tam musí mít slovo, jinak ho hledání nenajde.
- **Escape zavře celý detail zakázky.** Rozbalenou nabídku (např. hledání
  produktu) skryjte smazáním textu, ne Escapem.
- **Přihlášení pevně volí testovací servis** (`SERVIS.id` v `pomocnici.ts`): účet
  e2e@jobi.test je i v ukázkovém servisu pro snímky na web a aplikace by jinak
  vzala první servis ze seznamu.
- **Online rezervace:** testovací servis má `public_slug = e2e-servis` a v
  `service_settings.config.rezervace` zapnuté rezervace; `rezervace.spec.ts`
  volá edge funkci `public-booking` napřímo (bez přihlášení – proto
  `functions serve --no-verify-jwt`). Funkce pouští 10 rezervací za
  hodinu z jedné adresy – při mnoha místních bězích za sebou vrátí 429;
  počítadlo vynuluje `delete from rate_hits where kanal = 'booking'`.
- **Stopky na zakázce:** testovací servis má `config.cas_na_oprave = true`; test
  v `zakazka.spec.ts` úsek spustí a zastaví.
- **Náhradní zařízení:** v `service_settings.config.nahradniZarizeni` testovacího
  servisu je položka „iPhone SE náhradní (E2E)“ se sériovým číslem E2E-SN-001 a
  kaucí 2 000 – test zápůjčky ji vybírá ze seznamu.
- **Testovací servis potřebuje produkty ve skladu** („Displej AUDIT“) – test
  výběru dílů u opravy je hledá (jsou v seedu). „Displej AUDIT“ má nastaveného dodavatele, protože
  bez něj by nešlo objednávat díly.
- **Číslo zakázky je v DOM vícekrát.** Vykresluje se ve dvou rozvrženích
  a schované stránky zůstávají připojené, takže `getByText` padá na
  „resolved to 2 elements“. Používejte `vidZakazku(page, kod)` z pomocníků.
- **Výpadek sítě se dělá `page.route`, ne `context.setOffline`.** Shodí se
  jen zápisy do jedné tabulky, zbytek aplikace zůstane použitelný a test
  trefí přesně ten okamžik, kdy uložení neprojde. Vzor musí být regulární
  výraz (`/\/rest\/v1\/tickets/`); glob s hvězdičkou se o dotazovací část
  URL rozbije.
- **Placeholder „Výměna displeje, výměna baterie, diagnostika“ patří oknu
  Nová zakázka, ne detailu.** Okno příjmu zůstává připojené v DOM i zavřené,
  takže se do něj text opravdu zapíše – a protože se rozpracovaný příjem
  ukládá do localStorage, najde ho tam test i po přenačtení. Zakázka přitom
  zůstane nezměněná. V otevřeném detailu se pole jmenuje
  `input[placeholder="Popis požadované opravy"]` a bere se s `:visible`.
- **Sklad a ceník se ukládají s odkladem.** Že je změna v databázi, se pozná
  podle toho, že z `localStorage` zmizel klíč `jobi_sklad_neulozeno_v1`
  (u ceníku `jobi_zarizeni_neulozeno_v1`). Bez téhle kontroly test projde
  i nad hodnotou, která je jen na obrazovce.
- **Přepínač servisů je jen v rozbalené postranní liště.** Ve sbalené v DOM
  vůbec není; rozbalí se najetím myší (`hover` na „Hlavní navigace“) a teprve
  pak se objeví `[aria-label^="Servis: "]`. Jednotlivé servisy v nabídce mají
  `data-servis="<id>"` – podle názvu se trefit nedá, servisů bývá víc
  s podobným jménem a spletený klik by test odvedl do cizích dat.
- **`servisy.spec.ts` potřebuje nasazenou edge funkci `service-delete-own`.**
  Bez ní vrátí mazání 404 a servis po testu zůstane:
  `npx supabase functions deploy service-delete-own`.
- **`servisy.spec.ts` si zakládá vlastní servis.** Jako jediný nepracuje
  v testovacím servisu: v prvním testu si servis založí, v posledním ho smaže
  a `test.afterAll` po sobě uklidí i po pádu uprostřed. Mazání má pojistku –
  smaže jen servis, jehož název začíná na „E2E servisy“, a nikdy testovací
  servis. Uklidit se musí vždycky: **jeden účet smí mít nejvýš tři vlastní
  servisy** (`MAX_SERVICES` v edge funkci `service-create`) a e2e@jobi.test už
  dva má, takže jeden zapomenutý zbytek zablokuje všechny další běhy.
  Pozvánky chodí jen na adresy `@jobi.test`; Resend je neodešle, ale pozvánka
  v databázi vznikne a test ji po sobě zase smaže.
- **`onboarding.spec.ts` zakládá dva servisy na jeden běh** – jeden z aplikace
  a druhý voláním `service-create` napřímo (simuluje zakládání přerušené
  uprostřed). Účet je pokaždé nový, takže se do limitu tří vejdou, ale
  `test.afterAll` je stejně maže oba; bez toho by opakovaný běh na tomtéž účtu
  narazil.
  Druhý servis navíc narazí na limit **jeden servis za 10 minut na účet**
  (`service-create`, `_shared/limitUzivatele.ts`); test na 429 počká, takže
  celá sada může trvat o několik minut déle.
- **Tiskový dialog se v testu nepotvrdí.** Webový tisk skládá HTML a vloží ho
  do skrytého iframu (`srcdoc`) – test si podchytí zápis do té vlastnosti,
  takže vidí, co by se vytisklo, a `print()` v iframu vypne. Bez toho by se
  test zastavil na dialogu prohlížeče.
- **Adresu Supabase a klíče si `servisy.spec.ts` odposlechne z požadavků**,
  které aplikace sama dělá (`page.on("request")`). Anon klíč se do balíčku
  zapéká při buildu a na `window` není, takže jinak by test nemohl ověřit, že
  servis opravdu zmizel ze seznamu, ani po sobě uklidit.
- **Testy po sobě uklízejí, co je nastavením servisu.** Náhradní zařízení,
  opravy v ceníku, produkty a koncepty faktur se na konci mažou – jinak by
  testovací servis po pár týdnech vypadal jako smetiště.

## Ukázkový servis pro snímky na web

Kromě testovacího servisu má účet `e2e@jobi.test` ještě „Servis Novák"
(`72de5c11-6c2d-486a-9a44-dd0a9060cf97`) s vymyšlenými, ale věrohodnými
daty. Slouží jen k fotografování obrazovek pro appjobi.com:

```bash
E2E_PASSWORD='…' node scripts/snimky-pro-web.mjs
```

Skript se přihlásí, podstrčí aktivní servis přes `localStorage` a uloží
sedm snímků do `web/img/`. Pak je zmenšete (`sips -Z 1600`, `pngquant`).
Nároky servisu jsou trvalé – zkušební období by jinak po měsíci skončilo
a snímky by ukazovaly zamykací obrazovku.

Hesla testovacích účtů jsou jen v GitHub secrets. Když je potřeba spustit
něco místně a heslo není k dispozici, nastaví se nové podle postupu výš
a secret se přepíše – nic jiného na starém hesle nezávisí.

## Pojistky v datech testovacího servisu

- **`FIXTURE zakazka bez cisla`** – zakázka bez `code` v E2E servisu. Nemazat:
  drží ji test „zakázka bez čísla nesundá hledání“ (`hledani.spec.ts`). Zakázka
  bez čísla vzniká importem nebo veřejným API a filtr hledání na ní kdysi
  shodil celou stránku Zakázky.
- **Noční úklid (`e2e_uklid`, cron 02:20 UTC)** maže jen data starší než 24 h
  (ručně nejméně 6 h) a nesahá na nic, co začíná `FIXTURE` (zakázky podle
  názvu nebo jména zákazníka, zákazníci podle jména). Když v servisu za
  posledních 15 minut vznikla zakázka (běží E2E), úklid se přeskočí. Novou
  trvalou fixturu proto pojmenujte `FIXTURE …`.
