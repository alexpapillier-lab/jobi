# Balíček k nasazení: serverové agregace Owneru

Pro **koordinační session**. Nic z toho není nasazené ani spuštěné na produkci.
Nasazení jen po výslovném schválení majitele v chatu koordinační session
(CLAUDE.md, pravidla 5, 6 a 11).

Agregace jsou **nezávislé na Ekonomice i telemetrii**. Do produkce s nimi nesmí
odejít nic z rozpracovaného Owneru 2.0 (Ekonomika, finanční migrace etapy 4,
telemetrie, nový klient `/servisadmin`).

## 1. Co se nasazuje

| Část | Commit v `admin/kostra` | Commit ve větvi k nasazení | Soubory |
|---|---|---|---|
| Migrace agregací | `c9ae94c` | `d3c82a1` (cherry-pick `-x`) | `supabase/migrations/20261218130000_owner_agregace.sql`, `supabase/tests/owner_agregace.sql` |
| Test na čisté DB | `f0147cf` (jen tento soubor) | `8f85f58` | `supabase/tests/owner_agregace.sql`: `auth.users` bez `aud`/`role` |
| Oprava edge funkce `services-list` | `3269bf5` | `8f8a22b` (cherry-pick `-x`) | `supabase/functions/services-list/index.ts`: čtení po dávkách, u stovek servisů jinak 414 „URI too long“ |

**Připravená větev:** `nasazeni/owner-agregace`, lokálně, z `origin/main` (`1fd255b`, stav
v čase přípravy). Obsahuje jen tři commity výše:

```
git log --oneline origin/main..nasazeni/owner-agregace
8f85f58 SQL test agregací běží i na čisté databázi (auth.users bez aud/role)
8f8a22b services-list: čtení po dávkách – u stovek servisů „URI too long“
d3c82a1 Owner: serverové agregace aktivity a využití funkcí (migrace, nespuštěná)

git diff --stat origin/main...nasazeni/owner-agregace
 supabase/functions/services-list/index.ts          |  45 +++-
 .../migrations/20261218130000_owner_agregace.sql   | 285 +++++++++++++++++++++
 supabase/tests/owner_agregace.sql                  | 131 ++++++++++
```

**Co se NEnasazuje (zůstává v `admin/kostra`):**

- klient `31d6a61`, tedy čtení agregací v novém Owneru. Owner 2.0 na produkci není
  a na funkce se dnes neptá nikdo;
- telemetrie `20261218140000_owner_telemetrie.sql` (`a80898a`): čeká na schválení
  doplnění zásad (OWNER_2.md, 9);
- Ekonomika a finance etapy 4 (`20261219*`, `20261220*`).

### Závislosti

- **Migrace** potřebuje jen existující objekty: `tickets`, `ticket_history`,
  `ticket_portal_events`, `je_root_owner()`, `root_owner_id()` a tabulky, které čte
  `owner_pouziti_funkci`. Všechny jsou na `main`. Na žádné jiné nespuštěné migraci
  nezávisí.
- **`services-list`** nezávisí na migraci, jde nasadit samostatně a v libovolném pořadí.
  Mění jen způsob čtení (dávky po 100 id místo jednoho `in.(…)`), oprávnění ani výstup
  se nemění. Dnes s 9 servisy chybu neprojevuje; je to pojistka pro růst.
- **Starý panel Owner** v aplikaci funkce nevolá a migrace ho nijak neovlivní.

## 2. Testy

### 2.1 SQL testy (lokálně, 7. 12. 2026)

| Běh | Výsledek |
|---|---|
| `SQL_TESTY=1 bash scripts/test-migrace-na-cisto.sh` ve větvi `nasazeni/owner-agregace` (čistá DB z migrací `main` + agregace) | 297/297 migrací, zápisová brána OK, RLS OK, 13 SQL testů OK (včetně `owner_agregace.sql`), souběh OK, porovnání RLS 144 kontrol totožných; `exit=0` |
| Totéž v `admin/kostra` (všechny migrace včetně Ekonomiky) | 305/305 migrací, zápisová brána OK, RLS OK, 18 SQL testů OK, souběh OK, porovnání RLS 144 kontrol totožných; `exit=0` |
| `supabase/tests/owner_agregace.sql` (lokální Supabase, 302 servisů, 350 000 zakázek) | 30 kontrol prošlo |

Co `owner_agregace.sql` ověřuje:

- **oprávnění:** vlastník servisu, zaměstnanec i anon dostanou odmítnutí; všechny tři
  funkce jsou `security definer`, mají pevný `search_path=public` a anon nemá `execute`;
- **metodika:** ukázkové a smazané zakázky se nepočítají; předchozí období je
  30 kalendářních dní; servis bez zakázek vrací skutečné nuly a `null` pro poslední
  zakázku;
- **hranice dnů:** pražský den přes přechod na zimní čas (00:30 i 23:59 patří
  k 25. 10.);
- **aktivní členové:** majitel Jobi se nezapočítá; člen se nepočítá dvakrát;
- **součty:** součet denní řady se rovná počtu za období;
- **vstupy:** neplatné období odmítnuto.

### 2.2 Bezpečnost

- **SQL (výše):** vlastník, zaměstnanec a anon odmítnuti, `security definer`, pevný
  `search_path`, `revoke … from public, anon`.
- **Edge funkce** (`supabase/tests/owner_edge_opravneni.sh`, lokální stack, 7. 12. 2026):
  20 kontrol prošlo.
  - Vlastník a zaměstnanec dostanou 403 u chyb, nároků, přejmenování servisu a cizí
    faktury (odeslání i PDF).
  - `services-list` vrací vlastníkovi jen jeho 1 servis (200).
  - Bez přihlášení 401; root 200.
  - Nároky a servisy po testu beze změny.
- **Funkce vracejí jen** id servisu, počty a časy. Žádné texty, jména zákazníků ani
  telefony.

### 2.3 Benchmark

**Prostředí:**

- Apple M4, 16 GB, macOS;
- PostgreSQL 17.6 (aarch64) v lokálním Supabase CLI;
- Node 24.12, Vite 7.3.6, vývojový server.

**Data:** zátěžová sada 302 servisů, 350 008 zakázek (188 MB), 350 012 záznamů
historie (91 MB).

**Metodika:**

- **Klient.** Obrazovky se otevírají v prohlížeči proti lokální DB.
  - `?agregace=0` vynutí původní čtení z prohlížeče (stav před migrací), bez
    parametru se čtou agregace.
  - `?mereni=1` zapne `window.__mereni` (`src/admin/vyvojMereni.ts`): počítá
    požadavky, bajty těl odpovědí a čas do utichnutí sítě.
  - Vývojový server je ve StrictMode, takže se načítání připojí dvakrát. Čísla
    jsou z jednoho otevření obrazovky po načtení shellu.
- **Databáze.** `\timing` v `psql` jako root (JWT claims v transakci, `rollback`),
  3 opakované běhy po zahřátí.

**Klient (před → po):**

| Obrazovka | Před (`?agregace=0`) | Po (agregace) |
|---|---|---|
| Přehled | 52 požadavků / 6 487 kB / ~1 s | 14 / 776 kB / ~0,16 s |
| Detail servisu – Souhrn | 97 / 4 030 kB / ~15 s | 26 / 142 kB / ~0,5 s |
| Analytika servisu 30 dní | 80 / 2 798 kB / ~14,5 s | 20 / 3 kB / ~0,5 s |
| Využití funkcí 30 dní | 40 / 2 083 kB / ~1 s | 9 / 83 kB / ~0,5 s |

**Databáze (jednotlivé dotazy, 3 běhy, 7. 12. 2026 večer):**

| Dotaz | Čas |
|---|---|
| `owner_aktivita_servisu(30)`: 302 servisů, 350 000 zakázek | 35–48 ms |
| `owner_denni_rada`, servis s 50 000 zakázkami, 60 dní | 18–21 ms |
| `owner_denni_rada`, totéž, 730 dní | 55–83 ms |
| `owner_pouziti_funkci`, globálně 30 dní | 34–45 ms |
| `owner_pouziti_funkci`, globálně 90 dní | 33–41 ms |

Dřívější měření téhož dne na nevytíženém stroji: aktivita 36–48 ms, denní řada
60 dní 20 ms a 730 dní 45 ms, využití 27–29 ms.

**Produkce** má o dva řády méně dat (9 servisů, ~5 000 zakázek, ~20 000 záznamů
historie): čekejte jednotky ms. Ověřit po nasazení (bod 5).

## 3. Dopad na databázi

- **Objekty:**
  - 3 funkce, které jen čtou (`stable`, `security definer`):
    - `owner_aktivita_servisu(int)`
    - `owner_denni_rada(uuid, timestamptz, timestamptz, timestamptz)`
    - `owner_pouziti_funkci(timestamptz, uuid)`
  - 3 indexy:
    - `tickets_owner_dokoncene (service_id, completed_at) where deleted_at is null and completed_at is not null`
    - `ticket_history_owner_servis_cas (service_id, created_at)`
    - `ticket_portal_events_owner_servis_cas (service_id, created_at)`
- **Žádná změna** tabulek, sloupců, dat, RLS, triggerů ani existujících funkcí.
- **Zámky:** indexy se zakládají běžným `create index` v transakci migrace (ne
  `concurrently`).
  - Na dobu stavby drží zámek `SHARE`: čtení jde, zápisy čekají.
  - Při ~5 000 zakázkách a ~20 000 záznamech historie jde o desítky ms.
  - Pokud by tabulky do nasazení výrazně narostly (stovky tisíc řádků), založit
    indexy předem ručně jako `create index concurrently if not exists …` se stejnými
    názvy. Migrace je pak přeskočí díky `if not exists`.
- **Místo:** indexy řádově stovky kB.
- **Zápis do `tickets` a `ticket_history`:** každý zápis udržuje o jeden index víc,
  zanedbatelné.
- **Spotřeba:** dotazy běží jen při otevření obrazovky nového Owneru, ne
  v běžné aplikaci. Placená infrastruktura žádná.

## 4. Postup nasazení (koordinační session)

1. Majitel v chatu koordinační session výslovně schválí: „migrace
   `20261218130000_owner_agregace` a funkce `services-list`“.
2. PR z `nasazeni/owner-agregace` do `main`.
   - Předtím ověřit `git log --oneline origin/main..HEAD`: jen tři commity výše.
   - CI musí být zelené, včetně čisté DB s `SQL_TESTY=1`.
   - Do popisu napsat „Nápověda: netýká se“ (zákazník nic nevidí).
3. Merge do `main` (jen s CI zeleným, bez cizích rozpracovaných změn na `main`).
4. Záloha: `gh workflow run backup-db.yml --ref main`, počkat na úspěch.
5. Nanečisto: `gh workflow run nasazeni-migraci.yml --ref main` (výchozí
   `nanecisto=true`). V logu `db push --dry-run` musí být **jen**
   `20261218130000_owner_agregace.sql` (a případně jiné migrace už schválené
   v témže schválení).
6. Ostře: `gh workflow run nasazeni-migraci.yml --ref main -f nanecisto=false -f potvrzeni=produkce`.
   Schválení prostředí `produkce` provede jen koordinační session (pravidlo 11).
7. Funkce: `gh workflow run nasazeni-funkci.yml --ref main -f funkce=services-list -f potvrzeni=produkce`.
8. Ověřit (bod 5).

## 5. Ověření na produkci (jen čtení)

**SQL, jen `select`:**

```sql
select proname, prosecdef, proconfig, has_function_privilege('anon', oid, 'execute') as anon
  from pg_proc where proname in ('owner_aktivita_servisu','owner_denni_rada','owner_pouziti_funkci');
-- čekám 3 řádky, prosecdef = true, proconfig = {search_path=public}, anon = false

select indexname from pg_indexes
 where indexname in ('tickets_owner_dokoncene','ticket_history_owner_servis_cas','ticket_portal_events_owner_servis_cas');
-- čekám 3 řádky
```

**Výsledek a výkon jako root** (v transakci s `rollback`, nic nezapisuje):

```sql
begin;
select set_config('request.jwt.claims', json_build_object('sub', public.root_owner_id(), 'role','authenticated')::text, true);
set local role authenticated;
explain analyze select * from public.owner_aktivita_servisu(30);              -- čekám < 100 ms
explain analyze select * from public.owner_pouziti_funkci(now() - interval '30 days');
select service_id, zalozene, dokoncene from public.owner_aktivita_servisu(30);
rollback;
```

`zalozene` za 30 dní porovnat s počtem v Supabase (zakázky bez `ukazka` a
`deleted_at`, od pražské půlnoci před 29 dny). U všech 9 servisů se musí shodovat.

**Odmítnutí zvenku** (jen veřejný anon klíč):

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST "$SUPABASE_URL/rest/v1/rpc/owner_aktivita_servisu" -H "apikey: $ANON" -H "Content-Type: application/json" -d '{"p_dni":30}'
```

Čekám 401 (permission denied). Totéž pro `owner_pouziti_funkci` a `owner_denni_rada`.

**`services-list`:**

- bez přihlášení 401;
- starý panel Owner (root) dál ukazuje všech 9 servisů;
- aplikace servisu se načte jako dřív;
- v `error_logs` žádné `edge.services-list.*`.

## 6. Rollback

**Migrace:** forward migrace (down neexistuje), text je v hlavičce souboru:

```sql
drop function if exists public.owner_aktivita_servisu(integer);
drop function if exists public.owner_denni_rada(uuid, timestamptz, timestamptz, timestamptz);
drop function if exists public.owner_pouziti_funkci(timestamptz, uuid);
drop index if exists public.tickets_owner_dokoncene;
drop index if exists public.ticket_history_owner_servis_cas;
drop index if exists public.ticket_portal_events_owner_servis_cas;
```

- Dat se netýká.
- Nový Owner (až bude nasazený) se bez funkcí sám vrátí ke čtení z prohlížeče
  (`src/admin/analytika/zdroj.ts`, chyba PGRST202 vede na fallback).

**`services-list`:**

1. Revert commitu na `main` přes PR.
2. Znovu `nasazeni-funkci.yml -f funkce=services-list`.

## 7. Všechny nespuštěné migrace a doporučené pořadí

Stav 7. 12. 2026:

- Poslední migrace na `origin/main` je `20261217100000_pripominky_servisu`.
- Jiné sessions mají navíc jen `20261218090000_zakazky_seznam` (větev `vykon/strankovani`).
- Žádná kolize jmen, tabulek ani funkcí s migracemi Owneru.

| # | Migrace | Větev | Obsah | Závisí na | Stav / doporučení |
|---|---|---|---|---|---|
| – | `20261218090000_zakazky_seznam` | `vykon/strankovani` (jiná session) | stránkovaný seznam zakázek | – | mimo Owner. Pokud se nasadí **až po** agregacích, `db push` ji uvidí jako starší než poslední spuštěnou → v nanečisto ověřit, že ji workflow zahrne (jinak `--include-all`); nejjednodušší je nasadit ji dřív nebo spolu |
| 1 | `20261218130000_owner_agregace` | `nasazeni/owner-agregace` | 3 RPC jen pro čtení, 3 indexy | – | **připraveno k nasazení** (tento dokument) |
| 2 | `20261218140000_owner_telemetrie` | `admin/kostra` | `clen_aktivita`, `onboarding_kroky`, zápis z aplikace | 1 ne; potřebuje schválené zásady (OWNER_2.md, 9) a klient aplikace | čeká na schválení zásad a majitele |
| 3 | `20261219100000_owner_naklady` | `admin/kostra` | evidence nákladů, audit, pravidelné náklady | – | s Ekonomikou (etapa 4) |
| 4 | `20261219110000_owner_provize_prijmy` | `admin/kostra` | doložený příjem provize | `jobi_faktury` (main) | s Ekonomikou |
| 5 | `20261219120000_owner_ceny_historie` | `admin/kostra` | snímky cen předplatného (trigger na `platby_nastaveni`) | – | s Ekonomikou; historie začíná dnem spuštění, takže **čím dřív, tím víc historie** – kandidát na samostatné dřívější nasazení |
| 6 | `20261219130000_owner_spotreba` | `admin/kostra` | počty SMS/úložiště/zakázek pro ziskovost (jen čtení) | – | s Ekonomikou |
| 7 | `20261220100000_owner_platby_audit` | `admin/kostra` | audit každé změny `platby` + RPC opravy s důvodem | – | s finančním centrem; trigger na `platby` = dotýká se běžného zápisu plateb (fakturace) – nasadit s ověřením zápisu platby |
| 8 | `20261220110000_owner_platby_casti` | `admin/kostra` | částečné ruční platby | 7 | spolu se 7 |
| 9 | `20261220120000_owner_faktury_rozpis` | `admin/kostra` | rozpis předplatného na faktuře (interní) | 7 ne; `jobi_faktury_polozky` | trigger při vystavení faktury, chyby polyká – nasadit s ověřením vystavení faktury (nanečisto, bez odeslání) |

**Doporučené pořadí:**

1. Agregace (1) + `services-list`, samostatně, teď.
2. Historie cen (5) samostatně, co nejdřív, aby začala sbírat historii. Je
   aditivní, jen trigger na `platby_nastaveni`, který chyby nešíří.
3. Telemetrie (2) po schválení zásad.
4. Ekonomika a finance etapy 4 (3, 4, 6, 7, 8, 9) jedním schválením spolu
   s klientem `/servisadmin`, po akceptaci etapy 4 majitelem.

Každý krok je samostatné schválení majitele a samostatný běh workflow.
