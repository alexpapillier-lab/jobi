# Owner 2.0 – plán nasazení

Stav: **nic z Owner 2.0 není v produkci.** Tento dokument je podklad pro majitele
a koordinační session. Nic z něj se nespouští bez výslovného schválení majitele
v chatu pro konkrétní krok (CLAUDE.md, pravidla 5, 6 a 11).

Větev `admin/kostra`, draft PR [#92](https://github.com/alexpapillier-lab/jobi/pull/92).
Podrobnosti k prvnímu balíčku (agregace, benchmark, rollback) jsou v
[OWNER_NASAZENI_AGREGACI.md](OWNER_NASAZENI_AGREGACI.md), bezpečnost v
[OWNER_2_BEZPECNOST.md](OWNER_2_BEZPECNOST.md).

## 1. Proč se PR #92 nemerguje vcelku

- Workflow `nasazeni-migraci.yml` běží **jen z `main`** a pouští všechny migrace,
  které v `main` čekají.
- Push do `main` zároveň nasadí web (Cloudflare Pages).

Kdyby se #92 sloučil najednou, web s novým adminem i se změnami zákaznické
aplikace by šel ven dřív, než doběhnou migrace, které čte. Proto se #92 rozdělí
na samostatné PR v tomto pořadí:

| Krok | PR (z `admin/kostra`) | Obsah | Po sloučení do `main` |
|---|---|---|---|
| 1 | **Migrace Owner 2.0** | jen `supabase/migrations/202612181300…202612278003` + `supabase/tests/owner_*.sql` + `bootstrap-test.sql` | web se nasadí, ale nic nového nečte → bez dopadu; pak workflow *Nasazení migrací* (nejdřív `nanecisto`, pak `produkce`) |
| 2 | **Edge funkce** | `supabase/functions/kurz-cnb`, `services-list` | workflow *Nasazení funkcí* pro tyto dvě funkce |
| 3 | **Nový admin (Owner 2.0 klient)** | `src/admin/**`, `servisadmin/**`, `docs/**`, odkaz ze starého Owneru (`Settings.tsx`), sdílené `TeamSettings.tsx`/`EntitlementsPanel.tsx`/`PrepravaDpdPanel.tsx`/`OwnerSettings.tsx` | web; ověření read-only (sekce 6) |
| 4 | **Telemetrie v zákaznické aplikaci** | `src/lib/telemetrie.ts`, `App.tsx`, `OnboardingChecklist.tsx`, `web/ochrana-osobnich-udaju.html` | web + nová verze desktop/mobilní aplikace; zásady se zveřejní **ve stejném nasazení** |
| – | *nenasazovat* | `src/lib/featureFlags.ts`, `src/lib/oznameni.ts`, `src/components/OznameniZakaznikum.tsx` | v zákaznické aplikaci nejsou zapojené (test to hlídá); zapojení = samostatné rozhodnutí |

Kroky 1 a 2 jsou nezávislé (funkce nečtou nové tabulky). Krok 3 předpokládá
krok 1; bez něj nový admin ukazuje u dotčených částí „nenasazeno“, nic nespadne.
Krok 4 předpokládá migraci `20261218140000_owner_telemetrie` (bez ní volání
tiše selže a nic se nezapíše).

Starý Owner (Nastavení → Majitel aplikace) zůstává beze změny funkční jako záloha.

## 2. Migrace – pořadí, závislosti, dopad

Pořadí je chronologické podle názvu, nic se nepřeskakuje. Všechny jsou nové
(v produkci ani v `main` nejsou), proto je zatím smíme upravovat přímo.
Poslední migrace v `main`: `20261218120000_sms_dorucenky` (nasazená).

| # | Migrace | Balíček | Vytváří | Dotýká se existujících tabulek | Zámky / doba |
|---|---|---|---|---|---|
| 1 | `20261218130000_owner_agregace` | agregace | 3 funkce (jen čtení, root) | ne | jen `create function`, okamžité |
| 2 | `20261218140000_owner_telemetrie` | telemetrie | `clen_aktivita`, `onboarding_kroky`, RPC `telemetrie_*`, cron `jobi-uklid-telemetrie` (03:40) | trigger `after delete` na `service_memberships` | krátký `SHARE ROW EXCLUSIVE` na `service_memberships` při vytvoření triggeru |
| 3 | `20261219100000_owner_naklady` | finance | `naklady*` (6 tabulek), výchozí kategorie | ne | okamžité |
| 4 | `20261219110000_owner_provize_prijmy` | finance | `provize_prijmy` | ne (vyúčtování provizí se nemění) | okamžité |
| 5 | `20261219120000_owner_ceny_historie` | finance (historie cen) | `platby_ceny` + výchozí snímek | trigger `after insert/update` na `platby_nastaveni` | krátký zámek `platby_nastaveni`; výchozí snímek = 1 řádek na servis |
| 6 | `20261219130000_owner_spotreba` | finance | 2 funkce (jen čtení) | ne | okamžité |
| 7 | `20261220100000_owner_platby_audit` | finance | `platby_audit`, `owner_oprav_platbu` | trigger na `platby` | krátký zámek `platby` |
| 8 | `20261220110000_owner_platby_casti` | finance | `platby_casti`, RPC částečných plateb | trigger `after delete` na `platby` | krátký zámek `platby` |
| 9 | `20261220120000_owner_faktury_rozpis` | finance | `jobi_faktury_rozpis` | trigger `after insert` na `jobi_faktury_polozky`; chyba rozpisu jen `warning`, vystavení faktury neblokuje | krátký zámek `jobi_faktury_polozky` |
| 10 | `20261221100000_owner_audit` | CRM / audit | `owner_audit` (jen zápis, bez truncate) | ne | okamžité |
| 11 | `20261221110000_owner_crm` | CRM | `crm_*` (6 tabulek), RPC | ne | okamžité |
| 12 | `20261221120000_owner_audit_spravy` | CRM / audit | úprava `owner_audit_zapis` | ne | okamžité |
| 13 | `20261222100000_owner_servis_profil` | CRM | `owner_servis_profil` (jen čtení) | ne | okamžité |
| 14 | `20261223100000_owner_provoz` | provoz | chyby (stav), incidenty, feature flags, diagnostika, integrita | ne (`error_log` jen čte) | okamžité |
| 15 | `20261224100000_owner_rust_analytika` | analytika | `rust_*` funkce (jen čtení) | ne | okamžité |
| 16 | `20261224110000_owner_feedback` | analytika | `feedback_*` | ne | okamžité |
| 17 | `20261224120000_owner_oznameni` | analytika | `oznameni*` (bez zveřejnění) | ne | okamžité |
| 18 | `20261226100000_owner_bezpecnost` | bezpečnost | audit změn číselníků nákladů a přijatých provizí, `created_by`, pozastavení členové bez telemetrie/flagů, odebrání EXECUTE z triggerových funkcí a TRUNCATE z 16 finančních tabulek | `revoke truncate` na existujících finančních tabulkách (platby, provize, fakturace) | krátké zámky při `revoke`/`create trigger` |
| 19 | `20261226110000_owner_zkusebni_prodlouzit` | CRM / správa | RPC `owner_zkusebni_prodlouzit` (posune `services.zkusebni_do`, přepočte nároky existující funkcí, audit) | při volání: `services`, `service_entitlements` jednoho servisu | při nasazení okamžité |
| 20 | `20261227800000_owner_vykon` | výkon | výrazový index `error_logs (otisk, created_at desc)`, rychlejší `owner_chyby_*` | **index na produkční `error_logs`** (při vytvoření blokuje zápisy chyb; dnes desítky ms – při velkém nárůstu založit předem `concurrently`, postup v migraci) | podle velikosti `error_logs` |
| 21 | `20261227800100_owner_vykon_rls` | výkon | politiky nových tabulek Owneru: `(select je_root_owner())` – jednou za dotaz, oprávnění beze změny | ne | okamžité |
| 22 | `20261227800200_owner_vykon_rls_provize_polozky` | výkon | totéž pro `provize_polozky` | **produkční tabulka**, `alter policy` | `lock_timeout 3s` – při čekání selže a zopakuje se |
| 23 | `20261227800300_owner_vykon_rls_jobi_faktury` | výkon | totéž pro `jobi_faktury` (root i vlastník/admin servisu, oprávnění beze změny) | **produkční tabulka**, `alter policy` | `lock_timeout 3s` |

Závislosti: 7 → 8 (části plateb zapisují do auditu), 10 → 11 → 12 (CRM zapisuje
do auditu), 2 → 15 (analytika čte telemetrii), 14 → 15 (chyby), 9 a 5 → Ekonomika.
20 předpokládá 14 (funkce chyb), 21 předpokládá všechny tabulky Owneru; 22 a 23 jsou nezávislé (mohou jít i samostatně). 19 předpokládá 10 (audit). 18 předpokládá 3, 4, 10, 2 a 14 (opravuje jejich objekty). Ostatní jsou nezávislé, ale pouští se vcelku a v pořadí.

Ochrana: všechny nové tabulky mají RLS bez politik pro běžné role nebo s
politikou jen pro root ownera; přístup jen přes `security definer` funkce s
kontrolou root ownera (výjimky: `telemetrie_*` – člen servisu jen pro sebe,
`feature_flagy_servisu` – člen jen pro svůj servis). Ověřuje
`supabase/tests/owner_*.sql` v čisté DB (`scripts/test-migrace-na-cisto.sh`).

Na pozor:
- **Jiná session** má rozpracovanou `20261218090000_zakazky_seznam`
  (větev `vykon/strankovani`) se **starším** časem než naše migrace. Pokud půjde
  do `main` až po kroku 1, `db push` ji odmítne jako „mimo pořadí“. Musí se
  přejmenovat na čas po `20261227800300`, nebo nasadit dřív. Koordinuje
  koordinační session.
- PR [#102](https://github.com/alexpapillier-lab/jobi/pull/102) (`20261218125000_bez_truncate`, TRUNCATE plošně jen pro backend) má čas **před** Owner migracemi – nasadit dřív než krok 1, jinak ho přejmenovat.
- Mezi kroky 1 a 3 neměnit názvy Owner migrací.

## 3. Edge funkce

| Funkce | Změna | Zpětně kompatibilní |
|---|---|---|
| `kurz-cnb` | volitelný parametr `datum` (kurz k danému dni, pro náklady v cizí měně) | ano – bez `datum` jako dosud |
| `services-list` | počty členů po dávkách 100 id (u stovek servisů dřív „URI too long“ a všude 0) | ano |

## 4. Ruční konfigurace

- **Cloudflare:** nic není nutné pro funkčnost – data chrání RLS a kontrola root
  ownera v DB. Doporučená druhá vrstva (Access pro `/servisadmin*`, ochrana
  `*.pages.dev` a náhledových nasazení) je popsaná v
  [OWNER_2_BEZPECNOST.md](OWNER_2_BEZPECNOST.md); dělá ji majitel, ne session.
- **pg_cron:** v produkci už běží (používají ho starší migrace). Úloha
  `jobi-uklid-telemetrie` se založí migrací 2.
- **Zásady ochrany osobních údajů:** text schválen majitelem 7. 12. 2026
  beze změn; datum „poslední změna“ na stránce upravit na skutečný den nasazení
  kroku 4.
- Žádné nové secrets, žádné placené služby.

## 5. Postup jednoho kroku (pro koordinační session)

1. Ověřit `pwd`, větev, SHA a rozsah: `git log --oneline origin/main..HEAD`,
   `git diff --stat origin/main...HEAD` – obsahuje jen soubory kroku.
2. CI zelené na skutečném HEAD.
3. Výslovný souhlas majitele v chatu pro konkrétní krok.
4. Merge PR kroku → u kroku 1 workflow *Nasazení migrací* `nanecisto` → kontrola
   seznamu (přesně 23 migrací výše) → `produkce`.
5. Ověření (sekce 6).

## 6. Ověření v produkci (jen čtení)

Po kroku 1 (SQL editor, jen `select`). Po nasazení zkontrolovat, že `error_logs_otisk_cas` existuje (`select indexname from pg_indexes where indexname = 'error_logs_otisk_cas';`). Při změně `_chyba_normalizace`/`_chyba_otisk` v budoucnu: `reindex index concurrently public.error_logs_otisk_cas`.


```sql
select version from supabase_migrations.schema_migrations
 where version between '20261218130000' and '20261227800300' order by 1;   -- 23 řádků
select count(*) from pg_proc where proname like 'owner\_%' or proname like 'crm\_%' or proname like 'rust\_%';
select relname, relrowsecurity from pg_class
 where relname in ('naklady','platby_ceny','platby_audit','platby_casti','jobi_faktury_rozpis','owner_audit',
   'crm_zajemci','crm_zakaznici','owner_incidenty','feature_flagy','feedback_pozadavky','oznameni',
   'clen_aktivita','onboarding_kroky');                                    -- všude true
select jobname, schedule from cron.job where jobname = 'jobi-uklid-telemetrie';
select count(*) from public.platby_ceny where zdroj = 'zavedeni';          -- = počet řádků platby_nastaveni
select count(*) from public.oznameni where zverejneno_at is not null;     -- 0
```

Po kroku 3: `https://appjobi.com/servis/version.json` = SHA sloučeného commitu;
otevřít `https://appjobi.com/servisadmin/` jako root owner → Přehled, Servisy,
detail jednoho servisu, Ekonomika, Provoz – nikde „nenasazeno“, čísla Přehledu
souhlasí se starým Ownerem (MRR, počet servisů, po splatnosti).
Jako běžný uživatel: `/servisadmin/` nesmí ukázat žádná data (hláška o chybějícím
oprávnění).

Po kroku 4: druhý den `select count(*), max(den) from public.clen_aktivita;`
(jen počty, žádná osobní data do reportů).

## 7. Návrat zpět

Migrace se nevracejí („down“ neexistuje); oprava = nová migrace vpřed. Každá
migrace má v hlavičce `ROLLBACK:` s příkazy pro ruční odstranění, kdyby bylo
nutné (jen se souhlasem majitele). Klient: revert PR kroku 3/4 → Cloudflare
nasadí předchozí stav; starý Owner funguje dál bez nových tabulek.
