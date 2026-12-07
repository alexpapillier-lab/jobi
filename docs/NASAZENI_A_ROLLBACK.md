# Bezpečné nasazení a rollback Jobi

Platí od 12. 2026. Produkční nasazení koordinuje jedna session (CLAUDE.md, pravidlo 6),
všechno jde přes PR do `main` (ruleset „Ochrana main“, povinné CI).

## Před mergem (automaticky v CI, bez produkčních secrets)

| Kontrola | Job |
|---|---|
| Typecheck, lint, testy, build webu | `Typecheck, lint a testy` |
| Deno typecheck změněných edge funkcí | `Deno typecheck edge funkcí` |
| DB z migrací na čisto, RLS u všech tabulek pro klienty, zápisová brána, SQL testy izolace servisů a souběhů | `Migrace, RLS a izolace servisů` |

Lokálně totéž: `SQL_TESTY=1 bash scripts/test-migrace-na-cisto.sh`.

## Web (appjobi.com/servis, Cloudflare Pages)

- **Nasazení:** merge PR do `main` → Cloudflare Pages postaví a nasadí sám.
- **Ověření:** `https://appjobi.com/servis/version.json?t=<čas>` ukazuje commit z `main`.
- **Rollback (rychlý, bez buildu):** Cloudflare → Workers & Pages → projekt webu →
  Deployments → předchozí úspěšné nasazení → *Rollback to this deployment*.
- **Rollback (trvalý):** revert PR na `main` (`gh pr create` z větve s `git revert`),
  jinak by další merge vrátil rozbitou verzi.
- Web musí fungovat se starší i novější DB (migrace jen přidávají), takže rollback webu
  nevyžaduje rollback DB.

## Edge funkce

- **Nasazení:** Actions → *Nasazení edge funkcí na produkci* → Run workflow z `main`
  (`funkce=a,b`, `potvrzeni=produkce`) → běh čeká v prostředí **produkce** →
  majitel *Review deployments → Approve*.
  ```bash
  gh workflow run nasazeni-funkci.yml --ref main -f funkce=a,b -f potvrzeni=produkce
  ```
- **Ověření:** logy funkce v Supabase → Edge Functions; chyby se zapisují do `error_logs`
  jako `edge.<funkce>.*` a hlídač (alerts-check) je pošle e-mailem.
- **Rollback:** revert změny funkce na `main` přes PR → znovu workflow pro tu funkci.
  Nasazuje se vždy obsah `main`, takže revert na `main` je zároveň záznam o rollbacku.
- **Pořadí s migrací:** funkce, která potřebuje nový sloupec/RPC, se nasazuje až po migraci.
  Funkce psaná pro novou DB musí snést i chybějící RPC (fail closed, ne pád).

## Databázové migrace

- **Nasazení:** Actions → *Nasazení migrací na produkci* z `main`:
  1. `nanecisto=true` (výchozí) → po schválení vypíše `db push --dry-run`.
  2. `nanecisto=false`, `potvrzeni=produkce` → zkontroluje úspěšnou zálohu ne starší
     24 h (jinak nejdřív `gh workflow run backup-db.yml --ref main`) → `db push`.
  ```bash
  gh workflow run backup-db.yml --ref main
  gh workflow run nasazeni-migraci.yml --ref main -f nanecisto=false -f potvrzeni=produkce
  ```
- **Rollback:** migrace se nevracejí („down“ neexistuje). Chyba se opravuje **novou
  migrací vpřed** stejnou cestou. Migrace mají být aditivní (nové sloupce/tabulky s defaulty,
  `create or replace`), aby starší web i funkce dál běžely.
- **Ztráta nebo poškození dat:** obnova ze zálohy – [OBNOVA_ZE_ZALOHY.md](OBNOVA_ZE_ZALOHY.md).
  Záloha každou noc + zkouška obnovy v `backup-db.yml`; selhání zálohy hlásí hlídač (`zaloha.db`).

## Nouzový přístup (lokální CLI)

Dokud nový postup neprojde několika ostrými nasazeními, zůstává lokální přístup
(`npx supabase db push --linked`, `supabase functions deploy`) jako **nouzová** cesta:
jen při výpadku GitHub Actions nebo při incidentu, s předchozí zálohou a záznamem
v incidentním dokumentu. Běžné nasazení lokálně neprobíhá.

## Hlídač provozu (alerts-check, každou hodinu)

E-mail na `ALERT_EMAIL`, stejný druh nejvýš jednou za 6 h (`alert_events`):

| Druh | Zdroj |
|---|---|
| `edge:<funkce>` | `error_logs` s kódem `edge.<funkce>.*` – automations-run, sms-send, invoice-send-email, statuses-init-defaults (od 1. výskytu) |
| `zaloha:db`, `zaloha:storage` | selhaný `backup-db.yml` / `backup-storage.yml` |
| `cron:<úloha>` | selhaný běh pg_cron (platby, nároky, úklid, automatizace…) |
| `pg_net` | volání edge funkce z cronu vrátilo 4xx/5xx nebo vypršelo |
| `sms_zadrzene`, `sms_kapacita:<číslo>` | SMS kolize, zadržené zprávy, plné číslo |
| `pady_aplikace`, `hodne_chyb`, `opakovana_chyba:*` | chyby z aplikace |

Do `error_logs` jde jen kód, obecná věta a technické údaje (HTTP status, kód chyby) –
nikdy text SMS, telefon, e-mail, token ani fakturační údaje (`_shared/chyby.ts`).

## Případ: HTTP 500 ze `statuses-init-defaults` (7. 12. 2026)

- **Příčina:** aplikace při startu bere `activeServiceId` z localStorage dřív, než ho
  ověří proti seznamu servisů uživatele. Uložený servis už neexistoval (pravděpodobně
  smazaný úklidem E2E). Stavy pro něj nebyly → klient zavolal init → root owner prošel
  kontrolou členství → insert spadl na cizím klíči → 500. Pak aplikace přepnula na platný
  servis, proto chyba po obnovení zmizela. Ověřeno: v produkci žádný servis bez stavů,
  žádné nové stavy ani servisy v okně chyby; lokálně insert pro neexistující servis = FK chyba.
- **Souběh:** dva klienti nad novým servisem → druhý insert na unikátním klíči → 500.
  Lokálně 10 souběžných initů → 7 stavů, žádná chyba (po opravě).
- **Oprava:** funkce ověří existenci servisu (404), vkládá s `ON CONFLICT DO NOTHING`,
  chyby zapisuje bez osobních údajů; `StatusesStore` zahodí odpověď pro servis, ze kterého
  se mezitím přepnulo.
