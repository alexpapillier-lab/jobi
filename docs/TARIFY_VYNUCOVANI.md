# Vynucování tarifů – implementační plán a stav (7. 12. 2026)

Navazuje na `jobi-plan-audit.md`. Ceny, rozdělení funkcí ani marketingový web se nemění.
Větev `tarify/vynucovani`, **nic není nasazené ani pushnuté** (kolo 1 + kolo 2).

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
    - **SMS:** atomická rezervace kvóty – viz kolo 2, bod 1.
    - **E-maily:** jen limity proti zneužití (počítadla událostí), bez tarifního stropu – tarif žádný nedefinuje.
    - **Úložiště:** denní měření po servisech a přehled v Owner panelu – viz kolo 2, bod 11. Bez limitu.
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

## Kolo 2 (doplnění před nasazením) – migrace `20261208110000_tarify_doplneni.sql`

1. **Atomická rezervace SMS kvóty** (`sms_rezervace`, `sms_rezervuj`, `sms_rezervace_dokonci`, `_shared/sms.ts`).
   - Rezervace pod zámkem servisu (`pg_advisory_xact_lock`) před voláním Twilia; souběžná odeslání strop nepřetáhnou (ověřeno 12 paralelními spojeními).
   - Idempotence: klíč požadavku (`idempotency_key` z aplikace, portálu a automatizací; starší klienti dostanou náhodný). Opakování se stejným klíčem: odesláno → vrátí původní zprávu, probíhá/nejisté → 409, nic se neodešle znovu.
   - Twilio 4xx (jisté odmítnutí) → rezervace se uvolní. Timeout 15 s, výpadek sítě, 5xx, 408 → stav „nejisté“: zůstává započítaná a znovu se neposílá (aplikace dostane 504 `uncertain`).
   - Rezervace, kterou nikdo nedokončil (pád funkce), po 10 minutách přejde na „odesláno“ (zpráva je v chatu) nebo „nejisté“; nikdy se sama neuvolní.
   - Zprávy odeslané před nasazením (bez rezervace) se do měsíční spotřeby počítají dál.
2. **Převod trvalého ručního přístupu na fakturaci** – Owner → Faktury za Jobi: u servisu s předplatným a trvalým ručním přístupem je upozornění „trvalý ruční přístup – nezávisí na platbě“ a tlačítko **Převést na fakturaci** (`jobi_prevest_na_fakturaci`).
   - Převádí se jen `access` (ostatní individuální podmínky zůstávají ruční). Jen root, jen ručně, nikdy automaticky.
   - Odmítne se, když servis nemá fakturu za začaté období, nebo když je faktura po splatnosti + toleranci (servis by se okamžitě zamkl).
   - Původní řádky se ukládají (`naroky_prevody`) a jdou vrátit tlačítkem **Vrátit ruční přístup**.
3. **Vypršení bez další události.** Konec platnosti je uložený v nároku (`valid_until`) a porovnává se s `now()` – nezaplacená faktura přestane platit sama. Hodinový přepočet (`jobi-naroky-prepocet`, pg_cron) uplatní faktury vystavené dopředu až začátkem jejich období a konec zkušební doby. Testováno: faktura dopředu, překryv období (odmítnut), změna tarifu, storno, zaplacení po splatnosti, změna tolerance.
4. **Tolerance 7 dní, nastavitelná 0–60** (Owner → Faktury za Jobi → Údaje pro faktury). Změna se hned přepočítá u všech servisů.
5. **Nad limitem jen čtení.** Aktivní členové čtou data i soubory, nic nemění; aplikace ukazuje lištu „jen pro čtení“ a vlastník z ní otevře výběr aktivních. Pozastavený člen nevidí nic (data, soubory, historie, chat, realtime).
6. **Veřejný ceník a sklad** fungují i nad limitem členů/poboček, pokud servis má platný přístup a modul (`servis_zamceni_duvod(…, p_bez_limitu => true)`). Objednávky, rezervace a zápisy z portálu nad limitem stojí.
7. **Portál zákazníka:** čtení zakázky beze změny; zápisy (schválení, podpis, zpráva…) jen s platným předplatným. Další edge funkce s kontrolou: capture-create-token, capture-claim-draft, public-webhook-ping, team-set-capabilities, team-update-role, invite_create (+ pozastavený člen: invite-delete, team-remove-member).
   - **SECURITY DEFINER RPC** (38 funkcí obcházelo RLS) řeší jednotná zápisová brána: trigger `trg_brana_zapisu` na všech tabulkách se `service_id` (kromě fakturace Jobi, nároků a interních tabulek). Platí pro přihlášené uživatele (ne root, ne edge funkce).
   - Žádné RPC volatelné anonymně nezapisuje.
8. **Pozastavení přes REST/RPC/úložiště/realtime:** brána a restriktivní politiky na podřízených tabulkách (zprávy SMS, reakce chatu, položky zásilek a objednávek skladu), čtecí politiky na historii, automatizacích, DPD, recenzích, pozvánkách…; úložiště (`storage.objects`) pro fotky, dokumenty a přílohy chatu. Realtime používá jen `postgres_changes`, tedy RLS.
9. **Souběh kvót:** členové, pozvánky a pobočky pod zámkem servisu (`kvota_clenu`, `kvota_pobocek`). Test `supabase/tests/soubeh_kvot.sh`: 12 souběžných vložení nepřetáhne limit.
10. **Rollback:** `supabase/rollback/20261208_tarify_rollback.sql` (generátor `scripts/rollback-tarify-generuj.py`). Vrací 11 změněných funkcí, 2 triggery, maže 33 nových funkcí, 34 politik, 70 triggerů a 2 cron úlohy. Tabulky, sloupce a data nechává. Lokálně ověřeno: po rollbacku je katalog shodný se stavem před migrací, opětovné nasazení dá přesně nasazený stav.
11. **Spotřeba:** `uloziste_spotreba` (denně 2:40, `jobi-uloziste-spotreba`) a Owner → **Spotřeba servisů** (úložiště, nárůst za 30 dní, SMS tento měsíc / strop). Žádné limity úložiště ani e-mailů.
12. **Starší klienti** (desktop i web bez aktualizace):
    - Žádná RPC nezmizela ani nezměnila podpis, práva funkcí beze změny.
    - Zápis do zamčeného servisu skončí chybou 42501 s textem „… (row-level security)“ – podle něj ji starší fronta zápisů i chatu bere jako trvalou a neopakuje donekonečna.
    - SMS bez klíče idempotence: rezervace atomická dál. Rozdíl: po timeoutu (504) může uživatel ve starém klientu kliknout znovu – to je nový požadavek a odešle se (jako dnes).
    - Existujících servisů se netýká nic z toho (všechny v limitu, platný přístup) – ověřeno čtením produkce 7. 12.

## Testy

- `supabase/tests/vynucovani_tarifu.sql` – 120 kontrol (scénáře 1–12) proti lokální DB se všemi 219 migracemi.
- `supabase/tests/soubeh_kvot.sh` – souběh SMS, členů a poboček.
- `src/lib/vynucovaniTarifu.test.ts`, `src/lib/sms.test.ts` – helper předplatného, rezervace SMS, klasifikace odpovědí Twilia, kontrola ve všech edge funkcích.
- `npx tsc --noEmit -p .` čisté; `npx vitest run src`: 2269 prošlo.
- `deno check` u všech upravených funkcí: žádné nové chyby oproti původnímu stavu.

## Zbývající rizika

- **Nová tabulka se `service_id`** v budoucí migraci bránu automaticky nedostane – při přidání tabulky zavolat stejný `create trigger trg_brana_zapisu`. Postup a kontrolní dotaz jsou v [MIGRATIONS_SAFETY.md](MIGRATIONS_SAFETY.md) (bod 5).
- **Duplicitní SMS ze starého klienta:** desktop/web bez aktualizace neposílá klíč idempotence. Když Twilio neodpoví včas (aplikace dostane 504 „nejisté“) a uživatel klikne znovu, je to nový požadavek a SMS může odejít dvakrát – stejně jako před nasazením. Nová verze klienta posílá klíč a duplicitu nedovolí. Zmizí s rozšířením aktualizace; serverem to vynutit nejde, aniž by se starým klientům rozbilo odesílání.
- **Nejisté SMS** (timeout Twilia) se počítají do stropu, i když možná neodešly – na stranu servisu nanejvýš pár segmentů.
- **Výkon brány:** jeden dotaz na oprávnění na příkaz (cache v rámci příkazu). U hromadných importů zanedbatelné, sledovat po nasazení.
- **Podpisy z portálu** (`signatures/…`) se k servisu nepřiřazují – v přehledu úložiště jako „mimo servisy“.
- Stripe dál bez tolerance (beze změny, Stripe neaktivní).

## Nasazení 7. 12. 2026 (proběhlo)

- Záloha `zaloha-db-20261207` (běh 47756273177, zkouška obnovy a porovnání s ostrou DB prošly).
- Staging projekt zatím neexistuje (STAGING.md) – místo něj generálka obou migrací přímo na produkci v jedné transakci ukončené výjimkou (nic se neuložilo): nároky beze změny, zamčené jen 2 prošlé zkušební servisy, zápisy vlastníků a členů aktivních servisů prošly, root a service_role prošly, faktura → zaplaceno odemkne, storno zamkne, přepočet nic nemění.
- `db push` obou migrací, 29 edge funkcí, main `56e6cf7` (web).
- Po nasazení: 54/54 nároků beze změny, stejné ověření jako generálka, veřejný ceník a sklad odpovídají jako dřív.

## Pořadí nasazení (archiv – schválený plán)

0. **Záloha těsně před migrací.** Denní fyzická záloha Supabase (poslední 6. 12. 03:06, PITR vypnutý) a denní logická záloha v GitHubu (6. 12., 11 MB) existují. Před migrací navíc spustit ručně workflow „Záloha databáze“ (`gh workflow run backup-db.yml`) a počkat na úspěch, případně `scripts/backup-db.sh` (potřebuje heslo DB – spouští majitel).
1. `supabase db push` – migrace `20261208100000_vynucovani_tarifu.sql` a `20261208110000_tarify_doplneni.sql` (každá v transakci; první má pojistku proti servisu nad limitem).
2. Hned ověřit (jen čtení): všech 9 servisů `servis_zamceni_duvod` = null kromě 2 prošlých zkušebních; cron úlohy `jobi-naroky-prepocet` a `jobi-uloziste-spotreba` existují.
3. Nasadit edge funkce (změnil se `_shared`, proto všechny, které ho importují):
   api-orders, api-tokens-manage, api-webhooks, api-write, automations-run, capture-claim-draft, capture-create-token, capture-upload, invite-delete, invite_create, invoice-export, invoice-send-email, portal-ticket, public-booking, public-catalog, public-inventory, public-order-form, public-webhook-ping, sms-incoming, sms-provision, sms-send, statistics-report-send, team-remove-member, team-set-capabilities, team-update-role, zasilka-dpd, service-create, entitlements-manage, billing-webhook.
4. Push větve → web (lišta „jen pro čtení“, Owner: spotřeba, převod, tolerance). Desktop se aktualizuje běžným vydáním; starší verze fungují (bod 12).
5. Ověření: Owner → Nároky u všech servisů zdroj `ruční`; SMS a API u iSwap Praha projdou; prošlé zkušební servisy dostanou 403; Owner → Spotřeba se naplní po prvním nočním měření (nebo ručně `select uloziste_spotreba_zaznamenej()` jako service_role).

## Rollback

1. Edge funkce: znovu nasadit verze z `main` (commit b4b96d4) – nové volají RPC, které rollback odstraní.
2. Web: revert merge commitu a push.
3. DB: `supabase db query --linked -f supabase/rollback/20261208_tarify_rollback.sql` (jedna transakce, lock_timeout 10 s). Data, sloupce a tabulky zůstávají, ruční nároky se nemění.
4. Krajní případ (poškozená data): obnova ze zálohy z kroku 0 podle `docs/OBNOVA_ZE_ZALOHY.md`.
