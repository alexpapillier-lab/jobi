# Tarify a doplňky (12/2026)

Zdroj pravdy pro ceny: `src/lib/cenik.ts` (aplikace) = `jobi_predplatne_cena` (databáze,
migrace `20261210100000_tarify_doplnky.sql`) = blok `CENIK` ve `web/kalkulacka.js` (web).
Shodu hlídá `src/lib/cenik.test.ts` a `supabase/tests/tarify_doplnky.sql`.

## Tarify

| | Starter | Business | Enterprise |
|---|---|---|---|
| Cena měsíčně | 590 Kč | 1 490 Kč | 2 490 Kč |
| Ročně (sleva 15 %) | 6 018 Kč | 15 198 Kč | 25 398 Kč |
| Pro koho | Pro samostatné techniky | Pro servisní týmy | Pro servisní sítě a pokročilé integrace |
| Uživatelé | 1 | neomezeně | neomezeně |
| Pobočky v ceně | 1 (další nejdou) | 1 | 2 |
| SMS segmentů v ceně | 0 | 300 | 600 |
| Celý servisní systém | ano | ano | ano |
| Týmový chat, odměny, PIN, pokročilá oprávnění | – | ano | ano |
| Více IČO, automatické PDF reporty | – | ano | ano |
| iDoklad a Fakturoid | doplněk | ano | ano |
| Jobi Web | doplněk | ano | ano |
| Další pobočky, sklady po pobočkách, přesuny, DPD na vyžádání | – | ano | ano |
| API a webhooky | – | doplněk | ano |
| Souhrnné statistiky | – | – | ano |

## Doplňky (měsíčně, roční sleva 15 % platí i pro ně)

| Doplněk | Cena | Dokoupí | V ceně |
|---|---|---|---|
| 100 SMS segmentů | **249 Kč** (do 12/2026 199 Kč) | všechny tarify | – |
| Další pobočka | 490 Kč | Business, Enterprise | – |
| Jobi Web | 199 Kč | Starter | Business, Enterprise |
| Účetní integrace | 199 Kč | Starter | Business, Enterprise |
| API a webhooky | 490 Kč | Business | Enterprise |

Dvojí fakturace je vyloučená: trigger `platby_nastaveni_doplnky` ukládá jen doplňky, které
se k tarifu dokupují (v ceně / nedostupné vyřadí), `jobi_predplatne_cena` účtuje jen ty.
Doplněk zdarma (`doplnky_zdarma`) dává nárok, na faktuře 0 Kč.

Scénáře: Starter 590 · +Jobi Web 789 · +účetní 789 · +oba 988 · +100 SMS 839 ·
Business 1 490 · +API 1 980 · Enterprise 2 490 · Enterprise +100 SMS 2 739.

## Nároky (`service_entitlements.module`)

| Nárok | Co odemyká | Kontrola na serveru |
|---|---|---|
| `web_formulare` | formulář „Pošlete nám zařízení“ | `public-order-form` |
| `web_cenik` | ceník oprav na webu | `public-catalog` (stačí jeden z web_cenik / rezervace_ceny / api_catalog) |
| `rezervace_ceny` | výběr opravy s cenou v rezervaci | `public-booking` ignoruje repair_ids bez rezervace_ceny/api_catalog |
| `api_catalog`, `api_inventory` | API, tokeny, zápis, webhooky (beze změny) | api-* funkce |
| `tym` | chat, odměny, PIN, pokročilá oprávnění | triggery `_brana_modulu` (chat_messages, odmeny_*), `stejny_servis_jako`, `team-set-capabilities` |
| `vice_ico` | další firmy (IČO) | trigger na `firmy` |
| `pdf_reporty` | automatické PDF reporty e-mailem | `statistics-report-send` (plánované i ruční odeslání; náhled PDF zůstává všem) |

Brány v databázi platí jen pro přihlášené uživatele (ne service_role, root, vnořené triggery)
a chyba obsahuje „(row-level security)“, takže starý klient ji neopakuje. Frontend jen skrývá.

**Hranice oddělení Jobi Webu a API:** veřejný ceník (`public-catalog`) je stejný JSON, který
widget zobrazuje na webu. Kdo má Jobi Web, může ho technicky číst i napřímo. Oddělení je
obchodní (co servis smí používat, co mu Jobi nastaví a podporuje), ne ochrana dat. Tokeny,
zápis, objednávky přes API, webhooky a sklad (`public-inventory`) zůstávají jen s `api_*`.
Origin/Referer se nepoužívá.

## Zkušební období

30 dní, vše kromě `sms` a `consolidated` (`jobi_zkusebni_moduly()` = `TRIAL_MODULES` v
`service-create`).

## Stávající servisy

Migrace volá `_jobi_prevod_doplnky_2026()`: kdo měl `api_catalog`, dostane `web_*`; kdo měl
`access`, dostane `tym`, `vice_ico`, `pdf_reporty`. Se stejnou platností (`valid_until`),
aktivitou a zdrojem (faktura/stripe → rucne se stejným koncem; produkce nemá žádné faktury).
Nic se nemaže, dočasné nároky zůstávají dočasné, existující řádky se nepřepisují (on conflict
do nothing). Funkce sama ověří, že žádný dříve platný nárok nezmizel.

Uložené ceny (`platby_nastaveni.cena_mesicne`) migrace nemění. Individuální cena (jiná než
ceník, nebo servis bez tarifu) zůstává i při změně tarifu, poboček, SMS a doplňků – v žádosti
servisu (`jobi_predplatne_pozadat`) i v Owner panelu. Přepočet podle ceníku je jen výslovný
(tlačítko „přepočítat“ v Owner → Faktury za Jobi); majitel dostane v e-mailu o žádosti
upozornění. Servis, který platil přesně ceník, se po změně přepočítá podle ceníku.

Limity: nejvýš 50 dalších poboček a 20 balíčků SMS (check `platby_nastaveni_limity_check`,
kontrola v `jobi_predplatne_pozadat`). Výš jen s individuální výjimkou
`platby_nastaveni.vyjimka_limitu` (Owner panel, zapisuje jen root); servis s výjimkou si
dosavadní počet ponechá, sám ho nad limit nezvýší.

Pokročilá oprávnění: přidat oprávnění členovi (RPC `set_member_capabilities` i edge
`team-set-capabilities`) jde jen s nárokem `tym`, odebrat vždy (trigger `_brana_opravneni`).
Odměny: nové i měněné záznamy jen s `tym`.

Srovnání produkce (jen čtení, 7. 12. 2026): 9 servisů, 0 faktur, 1 řádek `platby_nastaveni`
(MajkaPajka, bez tarifu, 400 Kč, zůstává). Přibude 48 nároků, žádný neubude:

| Nárok | trvalé ruční | dočasné ruční | zkušební |
|---|---|---|---|
| tym, vice_ico, pdf_reporty (každý) | 6 | 1 | 2 |
| web_formulare, web_cenik, rezervace_ceny (každý) | 4 | – | 3 |

Dotaz: `docs/tarify_doplnky_dopad.sql` (jen čtení) – zopakovat před a po migraci.

## Nesrovnalosti a návrhy

1. **Business nově dostává Jobi Web** (dřív web funkce jen s API v Enterprise). Odpovídá
   zadání; servisy na Businessu bez API dostanou Jobi Web až s fakturou/nastavením tarifu.
2. **Starý desktopový klient** skrývá nastavení webu podle `api_catalog`. Server funguje
   správně, ale Business/Starter+Web na staré verzi nastavení formuláře neuvidí. Návrh:
   vydat novou verzi aplikace spolu s migrací.
3. ~~Ořez množství~~ – vyřešeno: limity hlídá databáze, výš jen s výjimkou majitele.
4. **Web: Enterprise už neříká „od“** – cena je pevná 2 490 Kč podle zadání.
5. **Stripe** (neaktivní): ceník ve Stripe je při spuštění potřeba založit znovu (SMS 249 Kč,
   doplňky Jobi Web, účetní, API).
6. **Starter a SMS:** web dřív psal „Starter dokupuje 199 Kč“; teď 249 Kč pro všechny tarify.

## Nasazení (až po schválení)

1. Zálohovat: `select * from service_entitlements`, `platby_nastaveni` (export JSON).
2. Spustit `docs/tarify_doplnky_dopad.sql` (jen čtení) → uložit „před“.
3. `supabase db push` (migrace `20261210100000`; před ní musí být `20261209100000`, která už
   v produkci je).
4. Nasadit edge funkce: public-order-form, public-catalog, public-booking,
   statistics-report-send, team-set-capabilities, entitlements-manage, service-create,
   jobi-faktury.
5. Vydat aplikaci (desktop + web), merge do main → Cloudflare Pages nasadí web.
6. Spustit `docs/tarify_doplnky_dopad.sql` → „po“: 48 nových řádků, žádný starý nezměněný.

## Návrat zpět

- Web: revert merge commitu (Cloudflare Pages nasadí předchozí verzi).
- Edge funkce: nasadit předchozí verze z `main`.
- Databáze: nové nároky jsou jen navíc, ponechat je nevadí. Pro úplný návrat:
  `delete from service_entitlements where module in ('web_formulare','web_cenik','rezervace_ceny','tym','vice_ico','pdf_reporty')`,
  drop triggerů `trg_modul_*` a `platby_nastaveni_doplnky`, obnovit původní definice funkcí
  z migrací `20261205120000`, `20261206*`, `20261208100000` (sloupce `doplnky*` mohou zůstat).

## Záznam nasazení 7. 12. 2026

- Záloha před migrací: Supabase fyzická záloha 7. 12. 04:06 + logická záloha dotčených tabulek
  a funkcí (`~/jobi-zalohy/20261207-pred-tarify-doplnky/zaloha.json`, mimo repo; `pg_dump`
  bez Dockeru nešel).
- Kontrola před/po (`docs/tarify_doplnky_kontrola.sql`): 9 servisů, žádný nárok neubyl, žádná
  cena ani existující řádek se nezměnily, přibylo 48 nároků.
- Migrace `20261210100000` aplikovaná; edge funkce public-order-form, public-catalog,
  public-booking, statistics-report-send, team-set-capabilities, entitlements-manage,
  service-create, jobi-faktury nasazené (předtím ověřeno, že produkce = main).
- main `1e698d6` → appjobi.com a /servis/ (version.json ověřen).
- Desktop 0.9.0: verze a poznámky připravené (`docs/RELEASE_NOTES_v0.9.0.md`); build
  a notarizaci spouští majitel (přihlašovací údaje Apple).
