# Návrh doplnění zásad ochrany osobních údajů – provozní telemetrie Jobi

**Stav:** text kap. 5 **schválil majitel v chatu 7. 12. 2026 beze změn** (rozsah, právní základ, 400 dní). Text je zapracovaný ve `web/ochrana-osobnich-udaju.html` (verze 1.2) ve větvi `admin/kostra`; zveřejní se až nasazením webu. Nic není zveřejněné a telemetrie na
produkci neběží. Migrace `20261218140000_owner_telemetrie.sql` je nespuštěná. Klient
`src/lib/telemetrie.ts` bez ní nic neodešle.

Tento dokument jde číst samostatně. Technické podrobnosti jsou v `docs/OWNER_2.md`,
kap. 9.

## 1. Co se má sbírat a proč

Účel je jediný: provoz a zlepšování služby Jobi.

- **Podpora verzí:** kdo ještě používá starou verzi aplikace a na jaké platformě.
- **Řešení potíží:** kdy byl člen servisu naposledy aktivní, když volá, že mu něco
  nefunguje.
- **Úvodní nastavení:** kdy servis dokončil kroky „První kroky“, abychom věděli, kde
  noví zákazníci uvíznou.

| Údaj | Podoba | Vazba na osobu | Kdy se zapíše |
|---|---|---|---|
| Den posledního použití aplikace | datum (pražský den), bez času | člen servisu (ID účtu) | při otevření aplikace, nejvýš 1× denně |
| Platforma | web / macOS / Windows / iOS / Android / neznámá | člen servisu | totéž |
| Verze aplikace | např. `1.14.2` | člen servisu | totéž, nebo při změně verze |
| Splnění kroku úvodního nastavení | servis + krok + čas prvního splnění | servis (ne osoba) | jednou, nikdy se nepřepisuje |

**Posouzení:** záznam o členovi servisu je spojený s jeho účtem, a je to tedy
**osobní údaj**. Tak s ním zacházíme, i když je minimální.

**Co se nesbírá:**

- kliknutí a navštívené obrazovky;
- obsah zakázek a zpráv;
- texty SMS;
- IP adresa, user agent a identifikátor zařízení;
- poloha;
- historie dnů. Ukládá se jen poslední den a starší hodnota se přepíše.

## 2. Právní základ a role

- **Správce:** Jobi (provozovatel), protože jde o provoz vlastní služby, ne o data,
  která servis vede o svých zákaznících.
- **Právní základ:** oprávněný zájem, čl. 6 odst. 1 písm. f GDPR. Jde o zajištění
  funkčnosti, podpory a zlepšování služby.
- **Balanční test (shrnutí):**
  - údaje jsou minimální a nevypovídají o chování v aplikaci;
  - uživatel je rozumně očekává (běžná provozní data služby SaaS);
  - zásah do soukromí je nízký;
  - existuje snadná námitka a výmaz.

  Doporučuji uložit tento odstavec jako interní záznam o posouzení.
- **Souhlas není potřeba.** Do zařízení se ukládá jen den posledního zápisu
  (`localStorage`), aby se zápis neopakoval. Je to technicky nezbytné a nejde
  o sledování.
- **Zpracovatelé:** žádný nový. Data leží ve stávající databázi Supabase (EU).

## 3. Doba uchování a výmaz

Mechanismy jsou už v migraci:

| Situace | Co se stane |
|---|---|
| Člen opustí servis | jeho záznam pro ten servis se smaže okamžitě (trigger na `service_memberships`) |
| Uživatel zruší účet | všechny jeho záznamy se smažou (vazba na `auth.users`, `on delete cascade`) |
| Servis se smaže | záznamy členů i kroky úvodního nastavení se smažou (`on delete cascade`) |
| Člen aplikaci 400 dní nepoužije | záznam smaže denní úklid `telemetrie_uklid()` (pg_cron 03:40) |
| Námitka nebo žádost o výmaz | majitel Jobi smaže záznamy člena (`delete from clen_aktivita where user_id = …`) a do 30 dní odpoví |

**Ověřit před spuštěním:** v produkčním projektu musí být zapnutý `pg_cron`. Bez něj
migrace úklid nenaplánuje (podmínka `if exists pg_extension pg_cron`). Pak by bylo
nutné ruční spouštění nebo naplánování v GitHub Actions.

## 4. Kdo má přístup

- **Číst:** jen majitel Jobi (RLS `je_root_owner()`), v administraci Owner (Release
  Center, Live, Onboarding).
- **Zapisovat:** jen přihlášený člen sám za sebe a jen do servisu, jehož je členem
  (funkce `security definer` kontroluje členství). Root owner se nezapisuje.
- **Ostatní:** vlastník servisu, zaměstnanci, ostatní servisy a nepřihlášení nevidí
  nic (ověřeno SQL testem `supabase/tests/owner_telemetrie.sql`).

## 5. Navržený text na `appjobi.com/ochrana-osobnich-udaju`

**Nový řádek v tabulce „Co zpracováváme“:**

| Údaj | Proč | Právní základ | Jak dlouho |
|---|---|---|---|
| Den posledního použití aplikace, platforma a verze aplikace; kdy servis splnil kroky úvodního nastavení | podpora verzí aplikace, řešení potíží a zlepšování úvodního nastavení | oprávněný zájem | po dobu členství v servisu, nejdéle 400 dní od posledního použití |

**Doplnění odstavce „Cookies a měření“** (za větu o tom, co aplikace ukládá do
prohlížeče):

> Aplikace si jednou denně poznamená, že jste ji použili, spolu s platformou
> a verzí aplikace. Neukládáme, co v aplikaci děláte, ani vaši IP adresu či
> identifikátor zařízení.

**Do odstavce „Vaše práva“** není potřeba nic přidávat. Námitka proti zpracování
z oprávněného zájmu už tam je.

**Datum účinnosti:** den zveřejnění. Stránka je statická (`web/ochrana-osobnich-udaju.html`).
Změna jde do stejného PR jako zapnutí telemetrie v aplikaci.

## 6. Pořadí a rollback

**Pořadí:**

1. Majitel schválí text v kap. 5 (případně upraví).
2. Koordinační session spustí migraci telemetrie a ověří `pg_cron`
   (`select jobname from cron.job where jobname = 'jobi-uklid-telemetrie'`).
3. Zveřejnit zásady.
4. Vydat release aplikace s klientem (`zaznamenejAktivitu`, `zaznamenejOnboarding`).

**Rollback:**

1. Release aplikace bez volání telemetrie. Zápisy ustanou.
2. Migrace vpřed s textem z hlavičky (`drop function telemetrie_*`,
   `drop table clen_aktivita, onboarding_kroky`, `cron.unschedule`). Data se smažou.
3. Vrátit text zásad s datem změny.

## 7. Co majitel rozhoduje

- [x] Souhlas s rozsahem v kap. 1, případně jeho zúžení (např. bez verze).
- [x] Souhlas s právním základem (oprávněný zájem) a s 400 dny uchování.
- [x] Schválení textu (7. 12. 2026, beze změn) v kap. 5.
- [ ] Teprve potom: spuštění migrace (koordinační session) a vydání klienta. Datum „poslední změna“ na stránce (8. 12. 2026) upravit na skutečný den zveřejnění, pokud se liší.
