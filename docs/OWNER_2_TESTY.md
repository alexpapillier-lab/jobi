# Owner 2.0 – testy (bod 35: kompletní automatizované a integrační testování)

Stav k 8. 12. 2026, větev `admin/proud-J` (z `admin/kostra`). Vše lokálně – žádná produkce,
žádné edge funkce, žádné skutečné e-maily, SMS ani odeslané faktury.

## Co se testuje kde

| Vrstva | Soubor | Co pokrývá |
|---|---|---|
| SQL integrační průchod | `supabase/tests/owner_tok.sql` | Jeden souvislý scénář majitele Jobi, kroky 1–19 (níže), 336 kontrol |
| SQL testy oblastí | `supabase/tests/owner_*.sql` | CRM, audit, platby a opravy, provize a ceny, náklady, provoz, analytika, feedback, oznámení, profil, spotřeba, telemetrie |
| Klient – výpočty | `src/admin/ekonomika/tok.test.ts` | Ekonomika po krocích 6–11 (stejná data jako SQL tok): cizí měna, částečná platba, oprava, provize – bez dvojího započtení |
| Klient – demo | `src/admin/demoZapisy.test.ts` | V ukázkovém režimu žádný zápis (platby, náklady, provize, CRM) nesáhne na Supabase |
| Klient – ostatní | `src/admin/**/*.test.ts` | Finance, Ekonomika, CRM, analytika, přehled, směrování (17 souborů, 249 testů) |
| Prohlížeč (E2E smoke) | `scripts/owner-e2e-demo.mjs` | Ukázkový režim: všechny obrazovky, záložky detailu servisu, ⌘K, hlavní dialogy, blokace zápisu, produkční build bez dema |
| Edge / REST (negativní) | `supabase/tests/owner_edge_opravneni.sh`, `owner_ekonomika_integrace.sh` | Potřebují běžící lokální stack (`scripts/owner-lokalne.sh`) – v tomto běhu **nespuštěno** (sdílený lokální Supabase se nesmí měnit) |

## Jak spustit

```bash
# SQL: všechny migrace na čisté DB + všechny supabase/tests (vč. owner_tok.sql)
PGPORT_TEST=55448 SQL_TESTY=1 bash scripts/test-migrace-na-cisto.sh

# Jen průchod proti vlastní lokální DB (vše v transakci s ROLLBACK)
PGOPTIONS="-c request.jwt.claim.role=service_role" psql -d <lokalni_db> -f supabase/tests/owner_tok.sql

# Klient
npx tsc --noEmit -p .
npx vitest run                    # vše
npx vitest run src/admin          # jen Owner

# Prohlížeč (port 1459 musí být volný – skript si dev server i preview spouští sám)
node scripts/owner-e2e-demo.mjs               # demo + produkční build + preview
node scripts/owner-e2e-demo.mjs --bez-buildu  # jen demo na dev serveru
node scripts/owner-e2e-demo.mjs --headed      # s viditelným prohlížečem

# Lint (srovnání s main)
npx eslint src --max-warnings=99999 -f json -o /tmp/lint.json
```

E2E pouští Vite s `VITE_SUPABASE_URL=http://127.0.0.1:59999` (neexistující backend), takže ani
chyba v demu by nic nikam neodeslala. Za chybu se počítá: chyba v konzoli, `pageerror`,
varování `[demo] zablokován požadavek`, jakýkoli požadavek na backend, text „nepodařilo se
načíst“ (kromě panelů, které záměrně hlásí „V ukázkovém režimu nedostupné“) a prázdná obrazovka.

## Výsledky (8. 12. 2026)

| Kontrola | Výsledek |
|---|---|
| `npx tsc --noEmit -p .` | OK, 0 chyb |
| `npx vitest run` | 203 souborů OK (1 přeskočen), **2 878 testů OK**, 6 přeskočeno |
| z toho `src/admin` | 17 souborů, **249 testů OK** (nové: `tok.test.ts` 10, `demoZapisy.test.ts` 5) |
| Migrace na čisté DB | **314/314** migrací OK, zápisová brána OK, RLS OK, kouřová zkouška OK |
| SQL testy na čisté DB | **27/27** `*.sql` OK (vč. `owner_tok.sql`), `soubeh_kvot.sh`, `soubeh_sms.sh`, 3× `rls_*` OK |
| `owner_tok.sql` | **336 kontrol OK** |
| E2E demo (`owner-e2e-demo.mjs`) | **74 OK, 0 chyb** (34 obrazovek, 5 záložek detailu, ⌘K, 8 dialogů, 2 pokusy o zápis, build + preview) |
| Produkční build adminu (`vite build --config vite.config.admin.ts`) | OK; neobsahuje blokaci dema, ukázková data ani ukázkové úkoly; `?demo=60` v `vite preview` demo nezapne |
| Produkční build aplikace (`vite build`) | OK; `dist/` neobsahuje nic z dema adminu |
| Edge / REST testy | nespuštěno (vyžadují lokální stack, který je sdílený) |

### Lint – srovnání s main

Stejný příkaz `npx eslint src --max-warnings=99999 -f json` na této větvi a na `origin/main`
(68defa7, dočasný worktree, pak odstraněn):

| | chyby | varování | `src/admin` chyby | `src/admin` varování |
|---|---|---|---|---|
| `origin/main` | 0 | 818 | – (adresář na main není) | – |
| `admin/proud-J` – před opravou | 0 | 819 | 0 | 0 |
| `admin/proud-J` – po opravě | **0** | **818** | **0** | **0** |

Jediné nové varování mimo `src/admin` přidala kostra Owneru: `export const MODULE_LABELS`
z komponenty `src/pages/Settings/EntitlementsPanel.tsx` (`react-refresh/only-export-components`).
Opraveno přesunem konstanty do `src/pages/Settings/moduleLabels.ts` (importy v adminu upraveny).
Vysvětlení dřívějšího „2 vs. 837 varování“ je v `docs/OWNER_2_PROGRESS.md` (sekce Lint).

## 19 kroků průchodu

Sloupec „SQL“ = krok v `owner_tok.sql` (všechny kroky běží jako root přes JWT, kromě zápisů,
které v produkci dělá edge funkce – ty jdou jako `service_role`, stejně jako edge).

| # | Krok | Výsledek | SQL (`owner_tok.sql`) | Klient / E2E | Poznámka |
|---|---|---|---|---|---|
| 1 | Vytvoření zájemce | OK | `crm_zajemce_uloz` + kontakt, idempotence, fáze | E2E: dialog Nový zájemce + zápis v demu; `crm.test.ts` | |
| 2 | Založení testovacího servisu | OK (DB část) | insert `services` + členství (vlastník, admin, člen), skrytý root z triggeru | – | Edge `invite_create` se nevolá (posílá e-maily) |
| 3 | Propojení s CRM | OK | `crm_zajemce_propojit`, CRM profil převzal zdroj, nároky beze změny | – | |
| 4 | Nastavení tarifu | OK | `platby_nastaveni` přes RLS (jako `ulozPredplatne`), `owner_audit_zapis('predplatne.*')`, historie cen | – | |
| 5 | Aktivace a konfigurace modulu | OK (DB část) | nárok jako `entitlements-manage` (service_role), audit `narok.grant` bez tajemství (i vnořených), `owner_flag_skupina`, `ma_modul` u člena | – | Samotná edge funkce: jen negativně v `owner_edge_opravneni.sh` |
| 6 | Evidence platby | OK | insert `platby` jako root, `owner_oprav_platbu` s důvodem, `platby_audit` | `tok.test.ts`, `finance.test.ts`; E2E dialog Zapsat platbu ×2; `demoZapisy.test.ts` | |
| 7 | Částečná platba a oprava | OK | `owner_platba_cast` ×3, `owner_platba_cast_zrus`, uzavření měsíce, žádná otevřená část | `tok.test.ts` (peníze po částech, jen jednou) | |
| 8 | Testovací faktura bez odeslání | OK | `jobi_faktura_vystav` (jen DB), rozpis z triggeru `jobi_faktury_rozpis` = částka, druhá faktura za měsíc odmítnuta, `odeslano_at` prázdné | `tok.test.ts` (nezaplacená faktura není příjem) | Odeslání/PDF (edge `jobi-faktury`) záměrně ne |
| 9 | Evidence přijaté provize | OK | ruční položka → `provize_vyuctuj` → `provize_prijmy` (účet, zrušený, fakturou), idempotentní klíč | `tok.test.ts`, `ekonomika.test.ts`; E2E dialog Zapsat přijetí + zápis v demu | |
| 10 | Náklad v cizí měně | OK | EUR s Kč a zdrojem kurzu, cizí měna bez kurzu odmítnuta, `naklady_audit` | `tok.test.ts` (bez Kč = neúplné, ne nula); E2E dialog Přidat náklad | |
| 11 | Potvrzení pravidelného nákladu | OK | `naklady_pravidelne` → `naklady_pripravit_ocekavane` → potvrzení z výpisu, audit, idempotence | `tok.test.ts` (očekávaný ≠ evidovaný, po potvrzení jednou); E2E dialog Nový pravidelný náklad | |
| 12 | Kontrola ekonomiky servisu | OK | podklady, ze kterých počítá klient: platby vs. části, provize mimo fakturu, náklady v Kč, složení, historie cen, jednorázové položky, `owner_spotreba_servisu` | `tok.test.ts`: Ekonomika (peněžně/manažersky) a Ekonomika servisu za 3 měsíce = `sestavZiskovost`; E2E detail servisu / Profil | Výpočet je v klientu, SQL ověřuje vstupy |
| 13 | Poznámka a úkol | OK | `crm_poznamka_uloz` (text mimo audit), `crm_ukol_uloz` + dokončení | E2E dialog Nový úkol; `demoZapisy.test.ts` | |
| 14 | Obchodní příležitost | OK | `crm_prilezitost_uloz`, cena beze změny, prohra bez důvodu odmítnuta | E2E dialog Nová příležitost | |
| 15 | Diagnostický report | OK (data) | `owner_diagnostika_servisu`: servis, předplatné, moduly, členové bez skrytého roota, změny, bez tajemství | E2E: v demu „nedostupné“ (po opravě níže) | Markdown report se skládá v klientu (`provoz/report.ts`) – bez samostatného testu v tomto proudu |
| 16 | Testovací incident | OK | `owner_incident_uloz` založení/vyřešení, idempotence, check konce, `owner_provoz_audit`, incident v diagnostice | – | |
| 17 | Auditní historie | OK | `owner_audit` má kroky 1, 3, 4, 5, 13, 14 s autorem, bez tajemství a osobních údajů; `platby_audit`, `naklady_audit`, `owner_provoz_audit`; audit nejde upravit/smazat | – | |
| 18 | Export dat | **částečně** | `jobi_fakturace_export` (export faktur, jen root) | `csvNakladu` v `ekonomika.test.ts` | **Nepokryto:** export servisu je edge funkce `service-manage` (`action: export`) – žádná SQL/RPC verze; automaticky ji netestuje nic (ani negativně v `owner_edge_opravneni.sh`) |
| 19 | Negativní bezpečnostní scénáře | OK | vlastník, admin, běžný člen, cizí uživatel × 28 akcí kroků 1–18 → 42501/RLS; × 22 tabulek → nečte; anon totéž; otisk všech dat Owneru beze změny | `demoZapisy.test.ts`; edge/REST negativně v `owner_edge_opravneni.sh` (nespuštěno) | Podle návrhu: vlastník/admin vidí **vlastní** fakturu od Jobi; nárok svého servisu vidí každý člen |

## Nalezené chyby a opravy

1. **Demo: záložka Diagnostika v detailu servisu volala backend** (`owner_diagnostika_servisu`,
   `owner_chyby_skupiny`). Blokace dema požadavky zastavila, ale obrazovka ukázala „Diagnostiku se
   nepodařilo načíst – TypeError…“. Oprava: `src/admin/obrazovky/DetailServisu.tsx` – v ukázce
   „V ukázkovém režimu nedostupné“ jako sousední záložky Předplatné a Tým (bez změny vzhledu).
2. **Lint: nové varování z kostry** (`MODULE_LABELS` exportované z komponenty) – přesun do
   `src/pages/Settings/moduleLabels.ts`. Lint je zase přesně na úrovni main (0 / 818).
3. **Nestabilní test `owner_rust_analytika.sql` kolem půlnoci** (padal 0:00–~2:00): porovnával
   výsledek `rust_tydenni_rady` (poslední týden, `is distinct from` root) s počtem dnů přes celou
   historii s `<>` (vynechá záznamy triggeru bez autora, které jsou z „dnešního“ dne). Funkce
   je v pořádku; test teď počítá stejně jako ona. Migrace beze změny.
4. V migracích Owner 2.0 se při průchodu **žádná chyba nenašla** – nic se neopravovalo.

## Poznámky pro další proudy

- **Testovací prostředí a `auth.role()`:** `test-migrace-na-cisto.sh` pouští testy s
  `PGOPTIONS=-c request.jwt.claim.role=service_role` a bootstrapový `auth.role()` dává
  `request.jwt.claim.role` přednost před `request.jwt.claims`. Pomocná funkce, která nastaví jen
  `request.jwt.claims` (vzor `testy.jako` v ostatních `owner_*.sql`), tak u funkcí s výjimkou
  pro `service_role` (např. `jobi_faktura_vystav`) nechá „klienta“ projít jako backend – negativní
  test by byl falešně zelený. `owner_tok.sql` proto nastavuje obě podoby (`claims` i
  `claim.role`/`claim.sub`). Doporučení pro `owner_bezpecnost.sql`: totéž.
- `anon` má na `service_entitlements` právo UPDATE (zápis zastaví až politika `no_write`);
  starší tabulka mimo Owner, bez dopadu, jen pro úplnost.
- Panely, které v ukázce záměrně nic nenačítají (Využití funkcí, Onboarding), hlásí
  „… se nepodařilo načíst“ + „V ukázkovém režimu nedostupné“ – nadpis zní jako chyba.
- Nespuštěno v tomto proudu: `owner_edge_opravneni.sh`, `owner_ekonomika_integrace.sh` (REST
  a edge proti lokálnímu stacku) a build webu (`vite.config.web.ts`).
