# Vynucování tarifů – implementační plán a stav (7. 12. 2026)

Navazuje na `jobi-plan-audit.md`. Ceny, rozdělení funkcí ani marketingový web se nemění.
Větev `tarify/vynucovani`, **nic není nasazené ani pushnuté**.

## Hlavní záruka: existujícím servisům se nic nemění

Ověřeno čtením produkce (7. 12. 2026, jen SELECT):

| Servis | Přístup | Členů (limit) | Poboček (limit) | Po nasazení |
|---|---|---|---|---|
| TEST2 | ruční | 6 (∞) | 3 (3) | beze změny |
| iSwap Repair Point Praha | ruční | 9 (∞) | 2 (∞) | beze změny |
| MajkaPajka | ruční | 1 (∞) | 1 (1) | beze změny |
| E2E testovací servis | ruční | 2 (∞) | 3 (∞) | beze změny |
| Servis Novák, Zkušební servis Novák | ruční | 1 | 1 | beze změny |
| Servis kol | zkušební do 5. 1. 2027 | 1 | 1 | beze změny |
| Druhý zkušební servis, iSwap Repair Point | **zkušební prošlo** | 1 | 1 | v aplikaci zamčené už dnes; nově je zamkne i SMS/API/e-mail přes edge funkce |

Proč se nic nezmění:
- Všechny dnešní nároky dostanou zdroj `rucne` (kromě zkušebních) a ruční platná výjimka má vždy přednost – přepočet z faktur ani Stripe na ni nesáhne.
- Na produkci zatím nejsou žádné faktury Jobi, takže přepočet nemá z čeho počítat. Spouští se jen při vystavení a změně stavu faktury.
- Nové sloupce `pozastaveno` / `pozastavena` mají výchozí `false`.
- Migrace má pojistku: když by po ní byl kterýkoli servis nad limitem, celá se zruší (raise exception).
- Nic se nemaže. Jediné mazání: řádek `members` z faktury nebo zkušební doby u tarifu bez limitu členů (bez řádku = bez omezení). Na produkci žádný takový řádek není.

## P0 – co je hotové (v kódu, otestované lokálně)

1. **Starter a nižší tarify nepustí víc aktivních členů ani poboček, než je zaplaceno.**
   - Nad limitem je servis jen pro čtení (RLS přes `servisy_kde_smim_pracovat`). Vlastník nebo správce vybere, kdo a které pobočky zůstanou aktivní (`servis_vyber_aktivni`).
   - Obrazovka výběru: `src/components/NadLimitem.tsx`.
   - Pozastavený člen nevidí data servisu; pozastavená pobočka nepřijme novou zakázku, reklamaci, fakturu ani přesun.
   - Opětovné zapnutí nad limit nejde. Pozvánka do plného servisu nejde.
2. **Historická data se nemažou.** Pozastavení je vratné. Výchozí pobočku pozastavit nejde, vlastník musí zůstat aktivní.
3. **Edge funkce po konci předplatného nic placeného neudělají.**
   - `_shared/pristup.ts` volá `servis_zamceni_duvod`. Kontroluje se, že servis je zapnutý, má platný `access` a je v limitu. U funkcí s přihlášeným uživatelem se navíc kontroluje, že člen není pozastavený.
   - Při chybě se nepouští dál (fail closed, 503).
   - Zapojeno v 16 funkcích:
     - **SMS:** sms-send, sms-provision
     - **Faktury a účetnictví:** invoice-send-email, invoice-export
     - **API:** api-write, api-orders, api-tokens-manage (vytvoření tokenu), api-webhooks
     - **Veřejné formuláře a výpisy:** public-order-form, public-catalog, public-inventory, public-booking
     - **Ostatní:** statistics-report-send, zasilka-dpd (nová objednávka), capture-upload, automations-run
4. **Automatizace se pozastaví, pravidla zůstanou.**
   - Plánovač servis bez předplatného přeskočí bez záznamu.
   - Naplánované akce se uzavřou jako `skipped` s důvodem, aby po obnovení neodešly pozdě.
   - Okamžité spuštění vrátí `pozastaveno`.
5. **Souhrnné statistiky za více servisů** server pustí jen tehdy, když aspoň jeden z vybraných servisů má `consolidated`. Je to stejné pravidlo jako v rozhraní; uživatel iSwap s více servisy dál funguje.
6. **Přesuny mezi pobočkami.** Novou zásilku server založí jen s modulem Pobočky. Rozdělané zásilky jde dokončit.
7. **Nároky z faktur se odvozují, ne jen přidávají** (`jobi_naroky_prepocitej`).
   - Tarif a kvóty určuje nejnovější nestornovaná faktura.
   - Nezaplacená faktura platí do splatnosti + tolerance (výchozí **7 dní**, nastavitelné 0–60 v `jobi_fakturace`).
   - Zaplacená faktura platí po celé období.
   - Stornovaná faktura nedává nic.
   - Přechod na nižší tarif ukončí vyšší moduly začátkem nového období.
   - Zkušební období se objednávkou nezkracuje; po stornu faktury se vrací.
   - Ruční výjimky zůstávají.

## P1

8. **Nároky bez konce platnosti / SMS bez stropu – k individuální kontrole** (nic se automaticky neruší):

   | Servis | Bez konce platnosti | SMS bez stropu |
   |---|---|---|
   | TEST2 | access, accounting, api_inventory, branches (3), invoices, sms | ano |
   | iSwap Repair Point Praha | access, api_catalog, api_inventory, branches (∞), consolidated, invoices, motiv_zl, sms | ano |
   | MajkaPajka | access, accounting, api_catalog, invoices, motiv_zl | (sms vypnuté) |
   | E2E testovací servis | access, accounting, api_catalog, api_inventory, branches, invoices | – |
   | Servis Novák (demo) | access, accounting, api_catalog, api_inventory, branches, consolidated, invoices, sms | ano |
   | Zkušební servis Novák | access, branches | – |

   Doporučení: rozhodnout u každého servisu, jestli jde o trvalou výjimku (nechat `rucne`), nebo má přejít na fakturu. Změny dělat jen ručně přes Owner → Nároky, každou zvlášť.
9. **Ruční limit členů v Owner panelu.** Modul `members` je teď v entitlements-manage i v EntitlementsPanel s kvótou a počtem aktivních členů. Když nový limit pustí servis pod současný stav, panel upozorní, že servis je teď jen pro čtení.
10. **Přehled standardních, zakoupených a výjimečných nároků.**
    - Základ je hotový: sloupec `zdroj` (rucne / zkusebni / faktura / stripe) a tooltip v Owner panelu.
    - Návrh dál: v Owner → Nároky barevně odlišit zdroj, ukázat „platí do“ a pro fakturu odkaz na číslo faktury. Filtr „výjimky bez konce platnosti“ (= seznam z bodu 8).
11. **Měření SMS, e-mailů a úložiště.**
    - **SMS:** strop se kontroluje čtením odeslaných zpráv za měsíc (`zkontrolujBalicek`). Je stránkovaný a fail closed, ale **bez rezervace**: dvě souběžná odeslání (aplikace + automatizace) mohou strop přetáhnout o pár segmentů.
      - Návrh: RPC `sms_rezervuj(service, segmenty)` s `pg_advisory_xact_lock` a čítačem `sms_spotreba(service, mesic, segmenty)`. Rezervace před odesláním; když Twilio selže, vrátí se.
      - **Zatím neimplementováno**, čekám na tvé OK.
    - **E-maily:** jen limity proti zneužití (počítadla událostí), bez tarifního stropu – tarif žádný nedefinuje.
    - **Úložiště:** bez měření na servis. Dnes: MajkaPajka 201 MB, TEST2 19 MB, iSwap 7,5 MB, E2E 0,5 MB.
      - Návrh: denní výpočet do tabulky a varování v Owner panelu. Strop až po rozhodnutí o ceně.
12. **Faktury vs. Stripe (Stripe se neaktivuje).** Opraveno:
    - Stripe webhook přepisoval ruční nároky a úklid vypínal všechno s `valid_until`, tedy i zkušební a fakturové nároky. Teď ruční výjimky přeskočí, píše `zdroj = stripe` a uklízí jen své.
    - Rozdíl, který zůstává: Stripe nezná toleranci nezaplacení (řídí se stavem `past_due`/`unpaid`). Faktury mají 7 dní. Před případným spuštěním Stripe sjednotit.

## P2 – jen návrh (neimplementováno)

- **Web formuláře, vložený ceník a rozšířené rezervace odděleně od veřejného API:**
  - Nové moduly `web_formulare` (public-order-form), `web_cenik` (public-embed / catalog pro web) a `rezervace_ceny` (public-booking s cenami). Mohou být v Business.
  - `api_catalog` / `api_inventory` (tokeny, api-write, api-orders) a webhooky zůstanou Enterprise.
  - Přechod: všem servisům s `api_catalog` nové moduly přidat se stejnou platností, aby nikdo nic neztratil.
- **Pokročilé týmové funkce, více IČO a automatické PDF reporty:**
  - Moduly `tym_pokrocily` (oprávnění po pobočkách a schopnostech), `vice_ico` (firmy / pravidla firem) a `pdf_reporty` (statistics-report-send v plánovaném režimu).
  - Ke každému serverová kontrola ve stejném místě jako dnes `has_entitlement`.
  - Stávající servisy dostanou moduly jako `rucne`.

## Testy

- `supabase/tests/vynucovani_tarifu.sql` – 56 kontrol proti lokální DB se všemi 218 migracemi:
  - stávající servis beze změny;
  - přechod na Starter (jen čtení, výběr, pozastavený člen, pobočka, pozvánka, opětovné zapnutí);
  - zamčení edge funkcí;
  - consolidated;
  - přesuny;
  - faktury (nezaplacená, zaplacená, storno, přechod Business → Starter a storno zpět, objednávka ve zkušebním období);
  - práva.
- `src/lib/vynucovaniTarifu.test.ts` – helper předplatného, všech 16 funkcí ho volá, automatizace, nároky a Stripe, pravidla výběru.
- `npx tsc --noEmit -p .` čisté. `npx vitest run src`: 2248 prošlo.
- `deno check` u upravených funkcí: žádné nové chyby oproti původnímu stavu (staré typové chyby v public-booking a statistics-report-send zůstávají).

## Pořadí nasazení (čeká na schválení)

1. `supabase db push` – migrace `20261208100000_vynucovani_tarifu.sql`. Má pojistku proti servisu nad limitem.
2. Nasadit edge funkce (helper volá RPC z migrace; bez migrace by fail closed zamkl placené funkce, proto až po ní):
   - sms-send, sms-provision, automations-run
   - invoice-send-email, invoice-export
   - api-write, api-orders, api-tokens-manage, api-webhooks
   - public-order-form, public-catalog, public-inventory, public-booking
   - statistics-report-send, zasilka-dpd, capture-upload
   - service-create, entitlements-manage, billing-webhook
3. Push větve → web aplikace (obrazovka výběru, pobočky, Owner panel).
4. Ověření: Owner → Nároky ukáže u všech servisů zdroj `ruční`. Zkouška SMS a API u iSwap Praha musí projít. Prošlé zkušební servisy dostanou 403.

Rollback: funkce lze vrátit předchozí verzí. Migrace jen přidává sloupce a funkce; staré chování lze vrátit novou migrací (žádná data se nemažou).
