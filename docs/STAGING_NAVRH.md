# Návrh: samostatné staging prostředí (7. 12. 2026)

Stav: **návrh, nic není založené.** Postup založení, obnovy a anonymizace je
hotový a lokálně ověřený v [STAGING.md](STAGING.md) – tenhle dokument říká,
proč staging teď potřebujeme víc než v září, co v něm chybí a kolik bude stát.
Rozhodnutí o placené infrastruktuře je na majiteli.

## Proč

Dnes jde všechno, co by mělo jít na staging, proti produkci (`ijtvcgolsdsrquqbvjrz`):

| Co | Dnes | Důsledek |
|---|---|---|
| Migrace | `db push --dry-run`, lokální DB z migrací, zkouška v transakci s `rollback` na produkci | dry-run neřekne, co migrace udělá s daty; zkouška na produkci drží zámky |
| E2E testy (každý push, denně 03:30) | „E2E testovaci servis“ v ostré DB | data testů v produkční DB, zátěž produkce, realtime události; do 7. 12. 11 800 zakázek, testy padaly na timeout |
| Výkon nad 10 000+ zakázkami | stejný E2E servis | velký datový vzorek existoval jen díky nepořádku; po úklidu (`e2e_uklid`) zmizí |
| Hlídač provozu (15 min) | E2E servis | v pořádku – hlídat se má právě produkce |

Hlídač provozu na produkci zůstává. Na staging se přesunou migrace,
funkční E2E a výkonnostní test.

## Náklady

Ceny ověřit v Dashboardu → Billing před založením.

| Varianta | Cena | Pro | Proti |
|---|---|---|---|
| **A. Druhý projekt v Pro organizaci** (doporučeno) | ~10 USD/měs. (Micro compute; kredit Pro spotřebuje produkce), při pozastavení 0 | stejné limity a verze jako produkce, PITR/zálohy stejně, žádné uspávání | placené; pozastavený projekt E2E nepustí |
| B. Samostatná Free organizace | 0 USD | zdarma, 500 MB DB stačí (produkce < 0,1 GB) | po týdnu bez provozu se uspí – denní E2E ho ale udrží vzhůru; jiné limity (edge funkce, realtime) než produkce |
| C. Lokální Postgres v CI (jen migrace) | 0 USD | žádná infrastruktura | bez Auth, Storage, edge funkcí a realtime – E2E ani výkon nepokryje |

Doporučení: **B na vyzkoušení** (první obnova, první týden E2E), pak podle
zkušenosti A. Ostatní náklady: Storage skoro nulové (fotky se nekopírují),
GitHub Actions minuty beze změny (E2E už dnes běží), e-mail/SMS 0 (vypnuté).

## Anonymizace dat

Hotové: `scripts/staging/anonymizace.sql`, tabulka pravidel v
[STAGING.md → Co se anonymizuje](STAGING.md). Shrnutí:

- zákazník (jméno, telefon, e-mail, adresa, IČO/DIČ) → `Zákazník N`,
  `+420 999 000 N`, `zakaznik-N@staging.jobi.test` – konzistentně napříč
  kartou, zakázkou, reklamací, fakturou a SMS;
- volné texty (poznámky, komentáře, chat) – zůstanou, e-maily a telefony z nich zmizí;
- obsah SMS pryč; uživatelé → `uzivatel-N@staging.jobi.test` se známým heslem
  (testovací `@jobi.test` zůstávají);
- **závěrečná kontrola**: najde-li skutečný e-mail nebo telefon, celá obnova
  se vrátí a na staging se nedostane nic.

Doplnit před prvním ostrým během:
1. Tabulky přidané po září (tarify: `service_entitlements`, `platby*`,
   `jobi_faktury`, `provize_*`, `sms_rezervace`, `naroky_prevody`,
   `uloziste_spotreba`) projít proti tabulce pravidel – fakturační údaje
   servisů (IČO, adresa, e-mail majitele) jsou osobní údaje.
2. Kontrolu v `anonymizace.sql` rozšířit o automatický seznam sloupců typu
   text/jsonb ve všech tabulkách, ne jen vyjmenovaných – nová tabulka
   s e-mailem pak obnovu zastaví místo tichého úniku.

## Izolace externích integrací

Princip: **staging nemá klíč, kterým by mohl něco poslat ven.** Co chybí,
funkce ohlásí jako chybu konfigurace – to je žádoucí.

| Integrace (secret) | Na stagingu | Pozn. |
|---|---|---|
| Resend (`RESEND_API_KEY`, `RESEND_FROM_*`) | nenastavovat | Auth SMTP taky nenastavovat |
| Twilio (`TWILIO_*`) | nenastavovat | SMS stojí peníze a šly by na vymyšlená čísla |
| Stripe (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`) | jen `sk_test_…`, nebo nic | Stripe se zatím neaktivuje vůbec |
| Anthropic (`ANTHROPIC_API_KEY`) | samostatný klíč s měsíčním limitem, nebo nic | náklady za tokeny |
| Cloudflare Browser Rendering (`CF_*`) | nenastavovat | PDF/screenshoty – volitelné |
| JobiDocs (`JOBIDOCS_API_URL`) | nenastavovat | |
| `ALERT_EMAIL`, `SUPPORT_EMAIL`, `KONTAKT_WEB_EMAIL` | `@staging.jobi.test` | i kdyby se Resend omylem nastavil, nic nedojde |
| iDoklad, webhooky servisů, Stripe ID v datech | anonymizace je maže | |
| Naplánované úlohy (`cron.job`) | obnova je vypne (`STAGING_CRON`) | výjimka: `jobi-e2e-uklid` – na stagingu ho chceme |
| Příchozí webhooky (Twilio status, Stripe) | míří na produkční URL, staging nic nedostane | v Twilio/Stripe žádnou staging URL nezakládat |

K doplnění: kontrolní skript `staging:secrets`, který po nasazení funkcí
vypíše `supabase secrets list --project-ref <STAGING_REF>` a skončí chybou,
když najde `TWILIO_*`, `RESEND_API_KEY` nebo ostrý `sk_live_`.

## Nasazování migrací

Hotové (`scripts/staging/migrace-na-staging.sh`, `npm run staging:migrace`,
workflow `staging-migrace.yml`), pořadí podle [MIGRATIONS_SAFETY.md](MIGRATIONS_SAFETY.md), bod 7:

1. `npm run test:migrace` – DB od nuly ze všech migrací, testy v `supabase/tests`,
   kontrola zápisové brány tarifů.
2. `npm run staging:migrace` – `db push --db-url` na staging (link CLI se
   nepřepíná), nasazení dotčených funkcí, kouřová zkouška.
3. Na stagingu E2E (`E2E_SUPABASE_URL` = staging) a výkonnostní test
   (`npm run test:vykon`, `VYKON_SERVIS` = velký testovací servis).
4. `db push --dry-run` na produkci – seznam souborů musí být stejný jako na stagingu.
5. Produkce: `db push`, funkce, frontend.

Obnova stagingu z produkce (`staging:obnov`) jednou týdně nebo před velkou
migrací, aby schéma i data odpovídaly.

## Data pro výkonnostní test

Po úklidu E2E servisu nemá žádný servis 10 000+ zakázek. Na stagingu:
servis „Výkon 12k“ naplněný jednorázově skriptem (vzor
`scripts/zatez/`, povolená ID v `scripts/zatez/spolecne.mjs`) – 12 000
zakázek, 9 000 zákazníků, historie. `jobi-e2e-uklid` se ho netýká (jiné id).

## Co je potřeba od majitele (až se rozhodne)

1. Vybrat variantu A/B, založit projekt (region jako produkce), heslo DB do
   `.env.staging` a secrets GitHubu – postup v [STAGING.md → Jak staging založit](STAGING.md).
2. `BACKUP_PASSPHRASE` pro první obnovu (má jen majitel).
3. Rozhodnout, zda E2E přesunout na staging úplně, nebo nechat na produkci
   jen hlídač a jeden kouřový test po nasazení.

Odhad práce po založení: první obnova a ověření ~2 h, přepojení E2E
a výkonu ~1 h, doplnění anonymizace a kontroly secrets ~2 h.
