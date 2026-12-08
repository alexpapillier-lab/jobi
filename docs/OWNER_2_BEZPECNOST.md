# Owner 2.0 – globální bezpečnostní audit (bod 32 zadání)

Stav k 7. 12. 2026, větev `admin/proud-G` (z `admin/kostra`). Vše ověřeno
**lokálně** na čisté databázi z migrací (port 55446) a v kódu. Nic se nespouštělo
proti produkci, nic se neměnilo v Cloudflare.

## 1. Shrnutí

- **Únik dat mezi servisy ani eskalaci oprávnění audit nenašel.** Všech 31 nových
  tabulek Owneru 2.0 má RLS a jediná politika na nich se opírá o
  `je_root_owner()`; jedinou výjimkou je čtení zveřejněných oznámení cílovými
  členy (`oznameni_clen_cte`, jen veřejné sloupce). Všech 56 RPC Owneru odmítne
  ne-roota hned na začátku (SQLSTATE 42501), i se samými NULL argumenty.
- **Opraveno** (migrace `20261226100000_owner_bezpecnost.sql`, kód `src/admin/csv.ts`):
  zápisy bez auditu v Ekonomice, chybějící `created_by`, telemetrie a flagy pro
  pozastavené členy, EXECUTE na triggerových funkcích, TRUNCATE na finančních
  tabulkách a vzorce (CSV injection) v exportech. Podrobně v kap. 4.
- **Nový test** `supabase/tests/owner_bezpecnost.sql` – průřezový, objekty bere
  z katalogu (nová `owner_*`/`rust_*`/`crm_*` funkce nebo tabulka bez ochrany ho
  sama shodí). Prochází v čisté DB spolu se všemi ostatními SQL testy.
- **Na majiteli zůstává** Cloudflare (náhledy a `pages.dev`, kap. 6) – data to
  neohrožuje, jde o statický balíček adminu.

Migrace Owneru 2.0 (20261218130000 … 20261224120000) zatím nejsou v produkci.
Opravy jsou přesto v **samostatné** migraci (ne úpravou původních souborů), aby šly
zkontrolovat a vrátit odděleně a nekolidovaly s ostatními proudy. Při nasazení se
spouští až po všech migracích Owneru 2.0.

## 2. Co bylo prověřeno

| Oblast | Jak |
|---|---|
| 17 migrací Owneru 2.0 | katalog čisté DB: RLS, granty tabulek i sloupců, politiky (USING i WITH CHECK), triggery, `prosecdef`, `proconfig` (search_path), `has_function_privilege` pro anon/authenticated, začátek těla každé funkce |
| Starší finanční tabulky, které Owner čte | `platby*`, `provize_*`, `jobi_fakturace*`, `jobi_kredity`, `jobi_platby_*`, `jobi_jednorazove`, `app_nastaveni`, `sms_owner_audit` – stejné kontroly |
| Edge funkce změněné v Owneru 2.0 | `services-list` (jen dávkování dotazů, autorizace beze změny), `kurz-cnb` (veřejný kurz ČNB, datum validované regexem, žádná data Jobi) |
| Edge funkce volané adminem | `services-list`, `error-logs-list`, `provize-mail`, `entitlements-manage`, `service-manage`, `team-*` – kontrola `ROOT_OWNER_ID`/`je_root_owner()` na serveru (negativní test `supabase/tests/owner_edge_opravneni.sh`) |
| Klient `src/admin` | každý přístup k datům jde přes RLS/RPC/edge s kontrolou na serveru; brána v `AdminApp.tsx` je jen pohodlí (komentář i kód) |
| Feature flags | `src/lib/featureFlags.ts` + SQL `feature_flagy_servisu`/`_flag_zapnuty` |
| Ukázkový režim `?demo=` | kód + produkční build (`npm run build:admin`, `npm run build:web`) |
| Logování a tajemství | `console.*` v `src/admin`, `src/lib/telemetrie.ts`, `featureFlags.ts`, `oznameni.ts`; build na tajné klíče |
| Exporty | CSV z Ekonomiky (náklady), Provozu (chyby), Růstu (report) |

## 3. Matice rolí × objektů (výsledek `owner_bezpecnost.sql`)

Role: **A** nepřihlášený (anon) · **Č** běžný člen servisu · **Ad** admin servisu ·
**V** vlastník servisu · **J** vlastník jiného servisu · **P** pozastavený člen ·
**R** root owner Jobi. „0“ = dotaz projde, ale vrátí 0 řádků (RLS); „✗“ = odmítnuto
(42501); „✓“ = povoleno.

| Objekt | A | Č | Ad | V | J | P | R |
|---|---|---|---|---|---|---|---|
| Agregace a analytika (`owner_aktivita_servisu`, `owner_denni_rada`, `owner_pouziti_funkci`, `rust_*` období/řady/milníky/adopce) | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ |
| Náklady – čtení (`naklady*`, `naklady_audit`) | ✗ | 0 | 0 | 0 | 0 | 0 | ✓ |
| Náklady – zápis (insert / update / delete) | ✗ | ✗ / 0 / ✗ | ✗ / 0 / ✗ | ✗ / 0 / ✗ | ✗ / 0 / ✗ | ✗ / 0 / ✗ | ✓ (delete jen sazby; vše do auditu) |
| Provize (`provize_prijmy`, `provize_*`) | ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | ✓ |
| Ceny a platby (`platby*`, `platby_ceny`, `platby_casti`, `platby_audit`, `owner_oprav_platbu`, `owner_platba_cast*`, `platby_prehled`) | ✗ | ✗ / 0 | ✗ / 0 | ✗ / 0 | ✗ / 0 | ✗ / 0 | ✓ |
| Fakturace Jobi (`jobi_fakturace*`, `jobi_faktury_rozpis`, `jobi_kredity`, `jobi_platby_*`, `jobi_faktury_servisy`, `jobi_spotreba_prehled`) | ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | ✓ |
| Owner Audit Trail (`owner_audit`, `owner_audit_zapis`, `owner_audit_vrat`) | ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | čtení ✓, zápis jen přes RPC, úprava/smazání ✗ i pro roota |
| CRM (`crm_*` tabulky a RPC) | ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | ✓ |
| Provoz (`owner_chyby_*`, `owner_incidenty`, `owner_provoz_audit`, `owner_verze`, `owner_provoz_stav`, `owner_kontroly_integrity`, `owner_diagnostika_servisu`, `owner_sms_doruceni`) | ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | ✓ |
| Feature flags – správa (`feature_flagy*`, `owner_flag_uloz`, `owner_flag_skupina`) | ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | ✓ |
| Feature flags – čtečka `feature_flagy_servisu` | ✗ | vlastní servis | vlastní | vlastní | jen svůj, cizí `{}` | `{}` | ✓ (placený flag bez nároku ani root) |
| Oznámení – správa (`rust_oznameni_*`, `oznameni_prijemci`) | ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | ✓ |
| Oznámení – čtení `oznameni` | ✗ | jen zveřejněné pro svůj servis, bez cílení | totéž | totéž | cizí ne | ne | přes RPC |
| Feedback (`feedback_*`, `rust_feedback_*`) – i „vlastní“ | ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | 0 / ✗ | ✓ |
| Telemetrie – čtení (`clen_aktivita`, `onboarding_kroky`) | ✗ | 0 | 0 | 0 | 0 | 0 | ✓ |
| Telemetrie – zápis (`telemetrie_aktivita`, `telemetrie_onboarding`) | ✗ | jen za sebe do svého servisu | totéž | totéž | do cizího nic | nic | nepočítá se |
| `app_nastaveni`, `sms_owner_audit` | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | jen přes RPC |

Test navíc ověřuje: počty řádků všech 44 tabulek se po pokusech ne-rootů nezměnily;
root vidí ve všech tabulkách s grantem stejný počet řádků jako superuživatel;
v auditu CRM není jméno ani telefon kontaktní osoby.

Výsledky běhů (7. 12. 2026):

| Kontrola | Výsledek |
|---|---|
| `PGPORT_TEST=55446 SQL_TESTY=1 bash scripts/test-migrace-na-cisto.sh` | 315/315 migrací, všech 27 SQL testů + souběhové testy OK (včetně `owner_bezpecnost.sql`) |
| `npx tsc --noEmit -p .` | bez chyb |
| `npx vitest run src/admin src/lib` | 168 souborů, 2 392 testů OK (2 přeskočené beze změny) |
| `npm run build:admin`, `npm run build:web` + hledání v `dist-*` | ukázková data, blokace demo režimu ani `service_role` klíč v buildu nejsou (kap. 5) |

## 4. Nalezené problémy a opravy

| # | Závažnost | Nález | Oprava |
|---|---|---|---|
| 1 | střední | **Zápis bez auditu.** `naklady_kategorie` (i rozpočtové limity), `naklady_dodavatele`, `naklady_pravidelne`, `naklady_sazby` (jdou i smazat) a `provize_prijmy` zapisuje root přímo přes REST; audit měly jen samotné `naklady`. Změna sazby, limitu nebo zrušení přijaté provize nenechala stopu. | Trigger `owner_audit_zmena` → `_owner_audit_tabulky()` zapíše každé INSERT/UPDATE/DELETE do `owner_audit` (entita = tabulka, jen změněná pole, filtr tajemství, `kdo` z JWT, `service_id` kde je). Zobrazí se v Audit Trail Owneru. Test: kap. 6 v `owner_bezpecnost.sql`. |
| 2 | nízká | `created_by` u `naklady`, `naklady_pravidelne`, `provize_prijmy` zůstával prázdný (klient ho neposílá). | `default auth.uid()`. |
| 3 | nízká | `telemetrie_aktivita`/`telemetrie_onboarding` a `feature_flagy_servisu` ověřovaly členství, ne pozastavení – pozastavený člen mohl zapisovat „aktivitu“ servisu a číst zapnuté flagy. | Podmínka `pozastaveno is not true` (stejně jako `_oznameni_pro_clena`). |
| 4 | hygiena | Triggerové `security definer` funkce (`_platby_audit`, `_naklady_audit`, `_jobi_faktury_rozpis`, …) měly EXECUTE pro anon/authenticated. Přímo spustit nejdou. | `revoke all … from public, anon, authenticated`; triggery fungují dál (EXECUTE se ověřuje jen při CREATE TRIGGER). |
| 5 | nízká (obrana do hloubky) | Starší finanční tabulky (`platby`, `platby_nastaveni`, `platby_nahlaseni`, `provize_*`, `jobi_fakturace`) měly pro authenticated **TRUNCATE**, které RLS neomezuje. Přes REST/PostgREST nedosažitelné. | `revoke truncate` na 16 finančních tabulkách Owneru. Test hlídá, že žádná tabulka Owneru TRUNCATE nemá. |
| 6 | střední | **CSV injection v exportech.** Export chyb obsahuje kód a hlášku z klientské aplikace (píše je kdokoli přihlášený), export nákladů a report Růstu názvy servisů (píší vlastníci servisů). Buňka `=HYPERLINK(…)` by se v Excelu po otevření provedla. | `src/admin/csv.ts` – `csvBunka` předřadí apostrof textu začínajícímu `= + - @`, TAB, CR (čísla nechá). Použito ve všech třech exportech. Test `src/admin/csv.test.ts`. |

Rollback opravy 1–5 je v hlavičce migrace; oprava 6 revertem commitu.

## 5. Klient (src/admin, src/lib)

- **Nic nestojí jen na skrytí v UI.** Admin čte tabulky přes REST (RLS `je_root_owner()`),
  volá RPC s kontrolou na začátku a edge funkce s `ROOT_OWNER_ID`. Brána v
  `AdminApp.tsx` jen ušetří cizímu účtu prázdné obrazovky.
- **Feature flags neobchází RLS ani nároky.** `feature_flagy_servisu` vrací jen
  klíče; flag s `vyzaduje_modul` se bez platného nároku nevrátí ani rootovi
  (ověřeno testem), `jeDostupne` v klientu vyžaduje nárok znovu. Čtečka zatím není
  v aplikaci zapojená; chyba = vše vypnuto (fail closed). Názvy flagů typu
  `platby_*`/`rls_*` databáze odmítne (`owner_provoz.sql`).
- **Ukázkový režim** (`jeDemo`, `demoData`, analytika `zdroj.ts`, `vyvojMereni`)
  je za `import.meta.env.DEV`; v produkčním buildu `dist-admin` ani `dist-web` není
  žádný řetězec ukázkových dat („Mobil servis“, „Opravna u nádraží“, `info@example.cz`,
  `demo-dod-`), blokace fetch (`__jobiDemoBlokovano`) ani `get("demo")`.
- **Logování:** jediné `console.*` v adminu je varování demo režimu (jen vývoj).
  `telemetrie.ts` posílá jen id servisu, platformu a verzi; chyby nikam neloguje.
  `reportError` admin nepoužívá. Hlášky chyb čistí databáze (`_provoz_sanitizuj`)
  i Owner; audit odstraňuje klíče vypadající jako tajemství (`_owner_audit_bez_tajemstvi`).
- **Tajemství v buildu:** jen veřejná URL Supabase a anon klíč (stejně jako v
  aplikaci). `service_role` se v `dist` vyskytuje jen jako slovo v regexu sanitizace.

## 6. Cloudflare – alternativní vstupy (postup pro majitele)

Data Owneru chrání **databáze** (RLS, RPC, edge funkce) bez ohledu na to, odkud
kdo přijde – to ověřuje tabulka v kap. 3. Cloudflare Access je druhá vrstva, která
chrání **statický balíček adminu** (kód, ne data). Vstupy, které dnes chrání jen
RLS, jsou proto v pořádku z hlediska dat, ale balíček by z nich šel stáhnout:

| Vstup | Dnes | Po nasazení Owneru 2.0 bez kroků níže |
|---|---|---|
| `appjobi.com/servisadmin/*` | Access „Jobi admin“ | Access |
| `jobi-web.pages.dev/servisadmin/` | 404 (Owner 2.0 není nasazený) | **jen RLS** (balíček ke stažení) |
| náhledy větví `<větev>.jobi-web.pages.dev/servisadmin/` | 404 | **jen RLS** |
| `jobi-eq4.pages.dev` | neznámý starší projekt | zjistit |
| Supabase REST/RPC/edge | RLS / „Jen majitel aplikace“ / `ROOT_OWNER_ID` | beze změny |

**Krok za krokem (vše v Cloudflare dashboardu, po jednom, s ověřením; podmínka
nasazení Owneru 2.0 je krok 1):**

1. **Workers & Pages → `jobi-web` → Settings → General → Access policy → Enable.**
   Cloudflare vytvoří Access aplikaci pro `*.jobi-web.pages.dev` (náhledy).
   V **Zero Trust → Access → Applications** ji otevřete a v *Policies* ponechte jen
   politiku „Majitel Jobi“ (stejnou jako u „Jobi admin“: Include → Emails → vaše
   adresa; přihlášení GitHub + PIN). Ověření bez přihlášení:
   `curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" https://<větev>.jobi-web.pages.dev/servisadmin/`
   → `302` na `appjobi.cloudflareaccess.com`.
2. **Rules → Bulk Redirects → Create Bulk Redirect List** `jobi-pages-dev`:
   Source `jobi-web.pages.dev`, Target `https://appjobi.com`, Status **302**
   (po 14 dnech bez problémů 301), zapnout *Preserve query string*, *Subpath
   matching*, *Preserve path suffix*; **Include subdomains vypnuto** (náhledy řeší
   krok 1).
3. **Bulk Redirects → Create rule** nad seznamem `jobi-pages-dev`, zapnout.
   Ověření: `curl … https://jobi-web.pages.dev/servisadmin/` → `302` na
   `https://appjobi.com/servisadmin/` (a odtud `302` na Access);
   `https://appjobi.com/` a `/servis/` dál `200`.
4. **Workers & Pages → najít projekt s doménou `jobi-eq4.pages.dev`.** Pokud je to
   starý nepoužívaný projekt: smazat. Jinak pro něj zopakovat kroky 1–3.
5. **Zkontrolovat aplikaci „Jobi admin“** (Zero Trust → Access → Applications):
   doména `appjobi.com`, cesta `servisadmin` (kryje i `/servisadmin/*`), jediná
   politika Allow → Include → Emails → vaše adresa, žádné `Everyone`, žádná doména
   ani skupina; Session duration rozumně krátká (např. 24 h). Identity: GitHub +
   One-time PIN.
6. **Nepřidávejte** další e-mail ani skupinu do politiky bez samostatného
   rozhodnutí; druhý e-mail by data stejně neviděl (rozhoduje `ROOT_OWNER_ID`
   v databázi), jen balíček.
7. Volitelná pojistka v kódu (návrh z `OWNER_2.md` 4.5, bod 4, neimplementováno):
   Pages Function `functions/servisadmin/_middleware.ts`, která bez platného
   `Cf-Access-Jwt-Assertion` vrátí 404 na jakémkoli hostu.

**Rollback:** vypnout pravidlo Bulk Redirect (okamžitě, proto nejdřív 302);
Pages → Settings → General → vypnout access policy.

## 7. Zbývající rizika (vědomě ponechaná)

| Riziko | Proč ponecháno / co s tím |
|---|---|
| Audit správy servisu (`narok.*`, `predplatne.*`, `tym.*`, …) zapisuje klient po volání edge funkce (`owner_audit_zapis`, fire-and-forget v `src/admin/servis/api.ts`). Když klient spadne mezi akcí a zápisem, audit chybí. | Edge funkce jsou mimo Owner 2.0 migrace. Doporučení: přesunout zápis auditu do edge funkcí (`entitlements-manage`, `service-manage`, `team-*`) – samostatný úkol. Ne-root zápis neudělá (kontrola na začátku RPC). |
| Root může do `owner_audit` zapsat vlastní záznam typu `servis.*` apod. přes `owner_audit_zapis`. | Root je jediný důvěryhodný uživatel; měnit ani mazat záznamy nemůže nikdo (trigger i bez grantu). |
| TRUNCATE mají anon/authenticated i na části běžných tabulek aplikace (výchozí granty Supabase). | Přes REST nedosažitelné; mimo rozsah Owneru. Doporučení: plošný `revoke truncate … from anon, authenticated` samostatnou migrací po kontrole. |
| `naklady_pravidelne` – posun „další platby“ funkcí `naklady_pripravit_ocekavane` se zapíše do auditu jako změna. | Záměr: je to skutečná změna šablony. |
| Statický balíček adminu na `pages.dev` a náhledech (kap. 6). | Data nechrání Access, ale DB. Kroky 1–4 udělá majitel před nasazením. |

## 8. Co musí udělat majitel ručně

1. Před nasazením Owneru 2.0 provést kroky 1–4 z kap. 6 (Cloudflare) a ověřit `curl`em.
2. Při nasazení spustit migraci `20261226100000_owner_bezpecnost.sql` **po** všech
   migracích Owneru 2.0 (pořadí podle názvu to zajistí) – schválení podle
   `docs/OWNER_2.md` a pravidel nasazení.
3. Po nasazení na produkci zopakovat HTTP kontroly z `OWNER_2.md` 4.2/4.5 a
   `supabase/tests/owner_edge_opravneni.sh` proti lokálnímu stacku.
4. Rozhodnout o plošném odebrání TRUNCATE (kap. 7) a o přesunu auditu správy
   servisu do edge funkcí.
