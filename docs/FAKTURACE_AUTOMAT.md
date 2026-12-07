# Automatická fakturace Jobi

Plně automatické předplatné a fakturace za Jobi: objednávka, faktury, platby,
kredity, upomínky, jednorázové služby, přehledy a export. Stripe zůstává
vypnutý – platí se převodem s QR platbou.

- Migrace: `supabase/migrations/20261214090000_fakturace_automat.sql`
- Test: `supabase/tests/fakturace_automat.sql` (+ regresní `vynucovani_tarifu.sql`, `tarify_doplnky.sql`)
- Edge funkce: `jobi-faktury` (ruční PDF / odeslání, objednávka), `jobi-fakturace-automat` (fronta e-mailů, nová)
- Frontend: `src/lib/fakturyJobi.ts`, Nastavení → Předplatné (`SubscriptionSettings.tsx`),
  Owner → Finance Jobi (`FinanceJobiPanel.tsx`) a Faktury za Jobi (`FakturyJobiPanel.tsx`)

## Obchodní pravidla

### Předplatné

| Situace | Co se stane |
|---|---|
| Servis ve zkušební době **závazně objedná** | První faktura 14 dní před koncem zkušební doby; zbývá-li méně, hned. |
| Bez objednávky | Nevystaví se nic. |
| Vystavení první faktury | Placené nároky **nezapne** (`start_po_uhrade`). |
| Zaplaceno včas (do konce zkušební doby) | Předplatné naváže na zkušební dobu. |
| Zaplaceno pozdě | Předplatné začne dnem úhrady a běží celé období od něj. |
| Další období | Faktura 14 dní předem, splatnost 14 dní; období běží od začátku placeného předplatného (ne po kalendářních měsících). |
| Upgrade / přidání doplňku | Faktura na poměrný doplatek (rozdíl ceníkových cen × zbývající část zaplaceného období). Nový tarif se zapne **po úhradě doplatku**. |
| Downgrade / odebrání doplňku | Od dalšího období (`zmena_dalsi`), bez automatického vracení peněz. |
| Zrušení (samoobsluha) | Ke konci zaplaceného období (`zruseno_k`), lze odvolat. |
| Konec přístupu | Zůstane čtení a export. Nic se automaticky nemaže. |
| Prodloužení aktivního předplatného nezaplaceno | Ochranná lhůta 7 dní po splatnosti (`tolerance_nezaplaceni_dni`), pak jen čtení. |

Ceny a roční sleva 15 % zůstávají (`jobi_predplatne_cena`, `src/lib/cenik.ts`).
Individuální cena se při změně tarifu drží (`_jobi_nova_cena`), dokud servis neplatí přesně ceník.

### Platby

- Potvrzení platby (`jobi_platba_prijmi`): skutečná částka, datum, VS, zdroj. Idempotentní přes `klic`
  (UI posílá UUID; bankovní import použije `bankovni_id`, unikátní v rámci zdroje). Vše jde do auditu.
- Platba se přednostně započte na část faktury za předplatné (`castka_predplatne`), pak na jednorázové položky –
  nezaplacená jednorázová služba tak neblokuje zaplacené předplatné ani na společné faktuře.
- Přeplatek → kredit (`jobi_kredity`), automaticky se odečte z příští faktury předplatného, nebo se vrátí ručně
  (`jobi_kredit_vrat` jen zapíše vrácení, převod dělá majitel v bance).
- Nedoplatek = částečná úhrada, nic neaktivuje.
- Chybný nebo chybějící VS → fronta nespárovaných plateb (Owner → Finance Jobi), přiřazení k faktuře nebo jako kredit.
- Bankovní API: tabulka `jobi_platby_prijate` má `zdroj`, `bankovni_id`, `protiucet`, `zprava`; integrace zatím není.

### Upomínky

- 3 dny před splatností, 1 den po, 5 dní po. Každá nejvýš jednou (unikátní `(faktura, druh)` ve frontě).
- Po výpadku plánovače se starší stupně přeskočí – zákazník nedostane tři upomínky naráz.
- Zaplacená nebo stornovaná faktura upomínku nedostane (kontrola i těsně před odesláním).

### Jednorázové služby

- Owner → Finance Jobi → Jednorázová služba: víc položek (název, popis, cena, množství, jednotka), splatnost, interní poznámka.
- Výchozí je samostatná faktura; volitelně „přidat k příští faktuře předplatného“ (fronta `jobi_jednorazove`).
- Nejdřív Náhled (nic nezapíše), pak Vystavit. Vystavený doklad je neměnný.
- Bez roční slevy, neopakuje se, nepočítá se do MRR/ARR, nemění platnost ani nároky. Jde i servisu bez placeného předplatného.
- Jedna číselná řada faktur `RRRR-NNNN`.

### Režimy servisů (`platby_nastaveni.rezim`)

| Režim | Automat | Poznámka |
|---|---|---|
| `standard` | volitelně | ceník |
| `individualni` | volitelně | individuální cena (MajkaPajka 400 Kč – automat vypnutý) |
| `interni` | nikdy | iSwap Repair Point Praha |
| `testovaci` | nikdy | TEST2, E2E testovací servis |

Migrace nastaví jen tyto čtyři servisy (podle id a názvu). Ostatní zůstávají `standard` s vypnutým automatem –
zapíná se ručně u každého servisu v Owner → Faktury za Jobi po kontrole. Ruční nároky (`zdroj = 'rucne'`) zůstávají.
Standardní servis, který sám závazně objedná, má automat zapnutý (individuální ho nemění – rozhoduje majitel).

### Účetnictví a daně

- Režim neplátce DPH; doklad nese „Nejsem plátce DPH“. Položky mají `dph_rezim = 'neplatce'`.
- `jobi_fakturace.platce_dph` a `dodavatel_dic` připravují budoucí registraci; dokud je `platce_dph = true`, vystavení selže
  (výpočet DPH ještě není hotový).
- Vystavené doklady (faktura i položky) jsou neměnné (triggery). Oprava = storno nezaplacené faktury, nebo
  opravný doklad (`jobi_faktura_dobropis`) s auditem; částka jde do kreditu.
- Audit (`jobi_fakturace_audit`) je append-only.
- Export: Owner → Finance Jobi → Export (CSV faktur a plateb, středník, UTF-8 s BOM).

## Architektura

```
pg_cron "jobi-fakturace" (každou hodinu :35)
  └─ jobi_fakturace_cron()
       ├─ jobi_fakturace_tik()          – jen v režimu „ostry“: vystaví splatné faktury, naplánuje upomínky
       └─ net.http_post → edge jobi-fakturace-automat (tajemství platby_cron_secret)
                            └─ jobi_emaily_prevezmi() → PDF → Resend → jobi_email_vysledek()
```

- Souběh: `pg_advisory_xact_lock(hashtext('jobi_faktury'))` + unikátní index `jobi_faktury_predplatne_od`
  (servis × začátek období) – dvě faktury za stejné období nevzniknou ani při souběhu.
- Fronta e-mailů: převzetí `for update skip locked` se zámkem na 10 min, nejvýš 5 pokusů, Resend s `Idempotency-Key`.
  Chyby vidí majitel ve Finance Jobi.
- Nároky: `_jobi_naroky_prepocitej` je odvozuje z pokrytí zaplacených faktur (`pokryti_od/do`); hodinový cron
  `jobi_naroky_prepocitej_vse` zůstává.
- Režim automatu `jobi_fakturace.automat`: `vypnuto` → `nahled` → `ostry`. Ostrý vyžaduje `udaje_overeny_at`;
  změna údajů dodavatele potvrzení zruší a ostrý režim vypne.

## Spuštění (bez měsíčního ručního schvalování)

1. Ověřit údaje dodavatele (jméno, adresa, IČO, účet) a skutečný daňový režim – **povinné před ostrým provozem**.
   Owner → Faktury za Jobi → Údaje na fakturách, pak Finance Jobi → „Údaje jsou ověřené“.
2. Režim **Náhled**: Finance Jobi → „Náhled dávky na 14 dní“. Projít první dávku (servisy, období, částky, položky).
3. U servisů, které mají jít automaticky, zapnout „automat“ (Faktury za Jobi, sloupec Servis).
4. Přepnout na **Ostrý**. Potvrzovací dialog znovu ukáže první dávku. Od té doby vše běží samo.
5. Majitel jen potvrzuje přijaté platby (dokud není bankovní import) a řeší nespárované platby.

Okamžité zastavení: Finance Jobi → **Vypnuto** (cron dál běží, ale nic nevystaví ani neodešle).

## Nasazení (koordinuje určená session, jen se schválením majitele)

Web se z `main` nasazuje automaticky hned po merge, migrace až ručním workflow – proto má web
feature flag `fakturaceAutomatNasazena()` (`src/lib/fakturyJobi.ts`, zkouší sloupec `jobi_faktury.druh`).
Na staré databázi: Faktury za Jobi a Předplatné fungují postaru, Finance Jobi ukáže „čeká na nasazení databáze“.

1. Merge PR do `main` (CI zelené) → Cloudflare Pages nasadí web; se starou DB běží postaru.
2. Workflow „Nasazení migrací“ z `main` (záloha ≤ 24 h, dry-run, schválení majitele) →
   `20261214090000_fakturace_automat.sql`. Automat je po ní **vypnutý**, MajkaPajka `individualni` bez automatu.
3. Workflow „Nasazení funkcí“: `jobi-faktury` a nová `jobi-fakturace-automat` (`verify_jwt = false`, chrání ji tajemství z Vaultu).
4. Ověření: Owner → Finance Jobi se načte, režim „Vypnuto“, náhled dávky odpovídá očekávání.

Stará edge funkce `jobi-faktury` s novou migrací funguje (`jobi_predplatne_pozadat` zůstává).

Rollback: přepnout automat na **Vypnuto**; web a edge funkce lze vrátit na předchozí verzi. Migraci nevracet –
přidává sloupce a tabulky, vystavené doklady se nesmí měnit.

### Izolace tabulek mimo zápisovou bránu

`jobi_jednorazove`, `jobi_platby_prijate`, `jobi_kredity`, `jobi_fakturace_audit` (a nové `jobi_platby_alokace`,
`jobi_faktury_emaily`, `jobi_faktury_interni`, `jobi_faktury_polozky`): klienti (`anon`, `authenticated`) mají jen
SELECT, RLS jen pro root (položky i majiteli vlastní faktury). Zápis výhradně přes `security definer` funkce s kontrolou
root. Ověřuje scénář 11 testu `fakturace_automat.sql` (insert/update/delete/truncate selžou, cizí servis nic nevidí).

## Testování bez skutečných faktur a e-mailů

- SQL testy běží v transakci na lokální databázi (`psql -f supabase/tests/fakturace_automat.sql`), nic neodesílají.
- Režim **Náhled** v produkci nic nevystaví.
- `JOBI_FAKTURY_EMAIL_PRESMEROVAT=adresa` (secret edge funkce) pošle všechny automatické e-maily jen na tuto adresu
  s předmětem `[TEST → původní adresát]`. Testovací domény (`.test`, `example.com`…) `resendFetch` neodesílá vůbec.
- Interní a testovací servisy nikdy nedostanou automatickou fakturu.
