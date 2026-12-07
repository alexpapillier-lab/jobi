# Bezpečnost migrací – ochrana dat testovacích uživatelů

Aby budoucí změny schématu **nepoškodily zakázky** (a další data), které mezitím vytvoří testovací uživatelé, dodržuj u Supabase migrací tato pravidla.

## Pravidla

### 1. Nové sloupce

- Přidávej sloupce jako **nullable** (`column type NULL`) nebo s **DEFAULT**.
- Vyhni se: `ALTER TABLE ... ADD COLUMN x text NOT NULL` bez DEFAULT (selže, pokud už v tabulce jsou řádky a DB to nedovolí).

```sql
-- OK
ALTER TABLE public.tickets ADD COLUMN IF NOT EXISTS new_field text;
ALTER TABLE public.tickets ADD COLUMN IF NOT EXISTS flag boolean DEFAULT false;

-- Rizikové (závisí na verzi a stavu tabulky)
-- ALTER TABLE public.tickets ADD COLUMN x text NOT NULL;
```

### 2. Mazání sloupců / tabulek

- Nejdřív v **kódu** přestaň sloupec/tabulku používat a nasaď tuto verzi.
- Až potom přidej migraci, která sloupec/tabulku **dropne**.
- Před dropem ověř, že žádný běžící kód na něj neodkazuje.

### 3. Změny typů sloupců

- Raději: přidej **nový sloupec** (správný typ), přenášej data (backfill), přepni aplikaci na nový sloupec, pak starý sloupec odstraň v další migraci.
- Přímé `ALTER COLUMN ... TYPE` na velkých tabulkách může být zamykající a riskantní.

### 4. Indexy a constrainty

- **Přidávání** indexů a FK je obvykle bezpečné (CREATE INDEX CONCURRENTLY na větších tabulkách, pokud Postgres podporuje).
- **Mazání** constraintů jen po ověření, že je kód nepoužívá.

### 5. RLS a policy

- Používej `DROP POLICY IF EXISTS` před `CREATE POLICY`, aby opakované spuštění migrace nepadalo (viz např. `20260208110000_create_profiles.sql`).
- **Každá nová tabulka s odkazem na zakázku** (`ticket_id`) dostane kromě členství
  v servisu i restriktivní politiku „jen k viditelným zakázkám“:
  `exists (select 1 from public.tickets t where t.id = <tabulka>.ticket_id)`.
  Členství v servisu nestačí – od 6. 9. existuje omezení člena na pobočku
  (`capabilities.branch_only`, funkce `pobocka_povolena`) a přes vedlejší tabulku
  (historie, komentáře, úseky práce) by šlo přečíst obsah cizí pobočky. Stejně
  tak každá nová funkce `security definer`, která bere `ticket_id`, musí zavolat
  `pobocka_povolena(service_id, branch_id)`.
  Platí to i pro funkce, které zakázku jen **přesouvají** (mění `location_branch_id`):
  místo zařízení rozhoduje o viditelnosti, takže přesun je taky zpřístupnění
  (4. kolo auditu 27. 9. – zásilky).
- **Každá nová tabulka se `service_id`** patří do hradby přístupu (restriktivní
  politiky `<tabulka>_jen_zapnuty_servis` a `_jen_s_pristupem_*`, vzor
  `20260912130000_hradba_levneji_a_uplne.sql`) a nedostane granty pro `anon`.
- **Každá nová tabulka se `service_id` potřebuje i zápisovou bránu tarifů**
  (od 7. 12. 2026, `20261208110000_tarify_doplneni.sql`). Brána se automaticky
  nepřidává – bez ní by šlo do nové tabulky zapisovat i v servisu, který je jen
  pro čtení (konec předplatného, nad limitem, pozastavený člen). Do migrace:
  ```sql
  drop trigger if exists trg_brana_zapisu on public.<tabulka>;
  create trigger trg_brana_zapisu
    before insert or update or delete on public.<tabulka>
    for each row execute function public._brana_zapisu();
  ```
  Výjimka jen pro tabulky, které píše výhradně server nebo majitel aplikace
  (fakturace, nároky, provize, logy – pole `vynechat` v
  `20261208110000_tarify_doplneni.sql`; novou výjimku zdůvodni v komentáři
  své migrace). Kontrola:
  `select c.relname from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'service_id'
  where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not exists
  (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'trg_brana_zapisu');`
  – výsledek smí obsahovat jen výjimky (7. 12. 2026: api_idempotency, api_read_hits,
  chat_reads, error_logs, jobi_faktury, napoveda_dotazy, naroky_prevody, platby,
  platby_nahlaseni, platby_nastaveni, provize_*, service_billing,
  service_entitlements, sms_rezervace, statistiky_report_odeslani, uloziste_spotreba).
  **Hlídá se automaticky:** seznam výjimek je v `supabase/tests/brana_zapisu_vyjimky.txt`
  (jedna tabulka na řádek, s důvodem); `src/lib/branaZapisu.test.ts` (vitest, CI)
  projde migrace po `20261208110000` a selže, když nová tabulka se `service_id`
  nemá trigger ani výjimku; `npm run test:migrace` totéž ověří nad databází
  postavenou ze všech migrací. Novou výjimku přidej do souboru i s důvodem.
- Po každé migraci s politikou spusť `scripts/rls-probe.sql` (3. kolo = člen omezený
  na pobočku) a přidej sondu pro novou tabulku.

### 6. Před nasazením

- Migraci nejdřív **otestuj** (lokálně nebo na kopii DB): `supabase db push` nebo aplikace migrací na testovací projekt.
- Zkontroluj, že stávající data zůstávají v pořádku a aplikace po migraci běží.

### 7. Staging před produkcí – vždycky

**Migrace → staging → kouřová zkouška → produkce.** Žádná migrace ani edge
funkce nejde na produkci, dokud neprošla stagingem (kopie produkce bez
osobních údajů, [STAGING.md](STAGING.md)). `supabase db push --dry-run` proti
produkci řekne jen, *které* soubory se pustí – ne co udělají s daty, která
v produkci jsou.

```bash
npm run test:migrace                                   # projde od nuly?
npm run staging:obnov                                  # u rizikové migrace: staging = dnešní produkce
npm run staging:migrace -- --funkce zmenene --sonda    # na staging + sonda oprávnění
npm run dev:web:staging                                # proklikat, čeho se změna týká
npx supabase db push --dry-run                         # stejné migrace jako na stagingu?
npm run db:migrate                                     # teprve teď produkce
```

- Migraci, která na stagingu neprošla, **neopravuj novou migrací navrch**, dokud
  není na produkci: uprav soubor, obnov staging z produkce a zkus znovu.
  Staging má pak stejnou historii migrací jako produkce a `db push` na něm
  ukazuje přesně to, co se pustí do ostré databáze.
- Na staging se nelinkuje (`supabase link`): link v `supabase/.temp` je
  v gitu a patří produkci. Skripty používají `--db-url` / `--project-ref`.

---

Shrnutí: **přidávej, neměň a nemazej bez přípravy, a vždycky nejdřív na staging** – tak budoucí změny nepoškodí zakázky vytvořené testovacími uživateli.
