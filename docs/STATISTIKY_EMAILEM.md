# Report statistik e-mailem

Od 15. 9. 2026 si majitel nebo správce servisu může v **Nastavení → Komunikace
→ Report statistik** zapnout, že mu jednou za měsíc (1. den v měsíci) nebo
jednou za týden (pondělí) přijde e-mailem PDF se statistikami servisu za
právě skončené období.

## Co je v reportu

Od 10. 12. 2026 má e-mail i PDF stejnou strukturu a stejná čísla jako
stránka Statistiky za stejné období:

- **4 hlavní čísla** – Tržby, Zisk, Marže, Přijato zakázek – se změnou proti
  minulému období (peníze v %, marže v p. b.); pod nimi průměrná zakázka,
  náklady, reklamace a průměrná doba.
- **Co se změnilo** – tytéž věty jako na stránce (`_shared/statistikyPostrehy.ts`).
- **Rozpracované zakázky** podle stavů, včetně „déle než 7 dní“ a nejdéle
  stojících zakázek (bez ohledu na období).
- **Tržby a zisk po měsících** (6 měsíců; v e-mailu HTML pruhy, v PDF sloupce).
- **Pobočky vedle sebe** – jen u servisu s více pobočkami.
- **Kde se ztrácí marže**, **žebříčky oprav a zařízení** (podle zisku),
  **díly**, **doba opravy** (medián), **členové týmu** (součet = tržby a zisk).
- Jen v PDF navíc: **hodnotní a pravidelní zákazníci**, poznámka „Jak se počítá“.
- Tlačítko **Otevřít Statistiky** – odkaz
  `https://appjobi.com/servis/?statistiky=2026-11&servis=<id>` (týden
  `2026-W45`). Aplikace přepne servis (jen pokud v něm uživatel je), otevře
  Statistiky a nastaví období (`src/pages/Statistics/odkaz.ts`). Práva se
  kontrolují jako vždy – odkaz nic neodemyká.

**DPH** se přepočítává stejným kódem jako na stránce
(`_shared/statistikyDph.ts`, stránka ho používá přes `src/pages/Statistics/dph.ts`):
neplátce beze změny; plátce bez DPH s popiskem „bez DPH“; zisk a marže vždy
ze základu bez DPH (dřív byl zisk u cen vč. DPH nadsazený o daň).

**Porovnání:** uzavřené období s celým předchozím; „Poslat teď“ za běžící
období se stejně dlouhým úsekem minulého (1.–10. 12. s 1.–10. 11.), jako stránka.

Čísla jsou z týchž databázových funkcí jako stránka Statistiky
(`statistiky_prehled`, `statistiky_podrobnosti`, `statistiky_clenove`).
Žebříčky zákazníků počítá edge funkce sama ze zakázek (obrat = konečná cena
po slevě, storno = 0 Kč).

**Vzhled e-mailu:** jeden sloupec do 600 px, rozložení tabulkami, inline
styly, žádný JS ani obrázky kromě loga; tmavý režim přes `prefers-color-scheme`
(Apple Mail) a barvy, které snesou automatické převrácení (Gmail).

## Kde co je

| Část | Soubor |
|---|---|
| Nastavení v aplikaci | `src/pages/Settings/StatistikyReportSection.tsx` |
| Uložené nastavení | `service_settings.config.statistiky_report` (`zapnuto`, `frekvence`, `emaily`, `hodina`) |
| Období, termíny, žebříčky | `supabase/functions/_shared/statistikyReport.ts` (testy `src/lib/statistikyReport.test.ts`) |
| Obsah e-mailu a PDF, DPH | `supabase/functions/_shared/statistikyEmail.ts`, `statistikyDph.ts`, `statistikyPostrehy.ts` (testy `src/lib/statistikyEmail.test.ts`, smyšlená data `statistikyEmail.ukazka.ts`) |
| Odkaz do aplikace | `src/pages/Statistics/odkaz.ts` |
| Edge funkce | `supabase/functions/statistics-report-send/index.ts` |
| Kreslení PDF | `supabase/functions/statistics-report-send/pdf.ts` (pdf-lib, písmo Liberation Sans přibalené k funkci) |
| Záznamy o odeslání | tabulka `statistiky_report_odeslani` |
| Cron | `public.statistiky_report_tick()` každou hodinu (`jobi-statistiky-report`, minuta 20) |

Migrace: `20260915100000_opravneni_statistiky.sql` (právo „vidět statistiky“
a otevření funkcí pro `service_role`) a `20260915110000_statistiky_report_email.sql`
(tabulka, tajemství ve Vaultu, tik, cron).

## Jak to běží

1. `pg_cron` každou hodinu zavolá `statistiky_report_tick()`, ten přes
   `pg_net` edge funkci `statistics-report-send` s tajemstvím
   `statistiky_report_cron_secret` z Vaultu (migrace ho založí sama).
2. Funkce projde servisy se `zapnuto = true`. U každého se podívá, jestli je
   1. v měsíci (resp. pondělí) a hodina v Praze ≥ nastavená hodina, a jestli
   za to období (`klic` „2026-08“ / „2026-W36“) ještě nic neodešlo.
3. Sestaví PDF, pošle přes Resend všem příjemcům a zapíše řádek do
   `statistiky_report_odeslani`. Neúspěch se zapíše taky (`ok = false`) a
   další hodina to zkusí znovu; úspěšné odeslání se podle klíče už neopakuje.

Ruční volání z aplikace (token majitele/správce):

```json
{ "service_id": "…", "mode": "preview" | "test" | "now", "obdobi": "predchozi" | "aktualni" }
```

- `preview` vrátí `{ pdf_base64, filename }` – v Nastavení „Stáhnout ukázku PDF“,
- `test` pošle report jen na e-mail volajícího,
- `now` pošle nastaveným příjemcům hned (mimo plán).

## Nasazení

```bash
npm run db:migrate
npx supabase functions deploy statistics-report-send
```

Funkce potřebuje `RESEND_API_KEY` (a volitelně `RESEND_FROM_EMAIL`) – stejné
secrets jako faktury a hlídač. `verify_jwt = false` je v `config.toml`
schválně: cron JWT nemá, přístup ověřuje funkce sama (tajemství, nebo token
a role owner/admin).

Zkouška plánovaného běhu bez odeslání (s tajemstvím z Vaultu):

```bash
SECRET=$(npx supabase db query --linked -c "select decrypted_secret from vault.decrypted_secrets where name='statistiky_report_cron_secret'" | tail -1)
curl -s -X POST "$VITE_SUPABASE_URL/functions/v1/statistics-report-send" \
  -H "Content-Type: application/json" \
  -d "{\"secret\":\"$SECRET\",\"mode\":\"scheduled\",\"dryRun\":true}"
```

Odpověď vypíše, kterým servisům by report odešel (`sent`), které se
přeskočily a proč (`skipped`) a případné chyby.

## Právo „vidět statistiky“

Zároveň přibylo právo člena `can_view_statistics` (Nastavení → Tým →
Povolení). Po jeho **odebrání** (`false`) člen stránku Statistiky v navigaci
nevidí a databázové funkce mu čísla nevydají. Chybějící klíč znamená
povoleno – statistiky dřív viděl každý a aktualizace aplikace před migrací
nesmí nikomu stránku sebrat. Stávajícím členům migrace klíč zapíše
výslovně, noví ho dostávají výchozím nastavením pozvánky.

Dialog práv v Týmu si z databáze čte `povolene_capability()` a právo, které
databáze ještě nezná, neposílá (ukáže ho šedě s vysvětlením). Bez toho by
klient s novým právem po jediném neznámém klíči neuložil vůbec nic.
