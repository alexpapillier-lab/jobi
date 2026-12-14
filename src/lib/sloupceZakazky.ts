/**
 * Které sloupce tabulky `tickets` se kdy čtou.
 *
 * Seznam zakázek ukazuje osm údajů, ale dřív si tahal všech sedmatřicet
 * sloupců – včetně diagnostiky, fotek, kontrolních seznamů a zápůjček.
 * U servisu s 4 800 zakázkami to bylo 6,6 MB JSONu při každém otevření
 * stránky (docs/ZATEZ.md, oddíl 5). Na mobilním připojení v dílně je to
 * ta nejdelší část čekání.
 *
 * Proto jsou sady dvě:
 *   - `SLOUPCE_SEZNAMU` – co potřebují karty, hledání, filtry, počty
 *     u záložek a pobočkový filtr. Nic víc.
 *   - `SLOUPCE_DETAILU` – celý řádek. Dotahuje se **po jedné zakázce**
 *     při otevření detailu a používá se všude, kde se ze zakázky tiskne,
 *     fakturuje, zakládá reklamace nebo ukládá.
 *
 * Sady se nesmí rozejít: uložení zakázky posílá do databáze *celý* řádek
 * složený z toho, co má aplikace v paměti. Kdyby se detail otevřel nad
 * neúplným řádkem, zápis by přepsal chybějící sloupce prázdnem. Proto se
 * detail vykreslí až nad plným řádkem – a `jePlnyRadekZakazky` je to
 * jediné místo, kde se pozná, který je který.
 */

/**
 * Sloupce pro seznam zakázek.
 *
 * `service_id` v sadě schválně není: seznam se načítá vždy pro jeden servis,
 * takže se doplní z proměnné (uuid dokola v každém řádku dělal 5 % přenosu).
 * `notes` slouží jako popis závady i jako text na kartě, `performed_repairs`
 * se sleva­mi je tam kvůli ceně na kartě, `external_id` kvůli hledání a
 * `branch_id` kvůli filtru poboček.
 */
export const SLOUPCE_SEZNAMU = [
  "id",
  "code",
  "title",
  "status",
  "notes",
  "customer_name",
  "customer_phone",
  "device_serial",
  "external_id",
  "performed_repairs",
  "discount_type",
  "discount_value",
  "created_at",
  "version",
  "branch_id",
  // Firma (IČO) zakázky – migrace 20261203190000; null = hlavní firma.
  "firma_id",
  "assigned_to",
  // Zásilky mezi pobočkami: kde zakázka fyzicky je a jestli právě cestuje;
  // updated_at kvůli upozornění „leží jinde X dní bez změny“.
  "location_branch_id",
  "transit_shipment_id",
  "updated_at",
  // Štítek „po termínu / termín dnes“ na kartě a záložka Termíny.
  "expected_completion_at",
  // Ukázková zakázka z Prvních kroků (migrace 20261214100000): štítek a pruh v detailu.
  "ukazka",
  // Typ zařízení a necitlivé hodnoty vlastních polí pro hledání (migrace 20261215100000).
  "device_type",
  "device_fields_hledani",
  // Kdy zakázka přešla do aktuálního stavu – štítek „V tomto stavu N dní“ (migrace 20261230100000).
  "status_changed_at",
  // Další filtry seznamu (dalsiFiltry.ts, migrace 20270124110000): převzetí, odevzdání, B2B a záruka.
  "customer_id",
  "customer_company",
  "handoff_method",
  "handback_method",
  // Filtr Záruka (záruční / pozáruční oprava).
  "warranty_claim",
  // Štítek „Vrátit náhradní zařízení“ u zakázky připravené k převzetí.
  "loaner",
].join(",");

/**
 * Všechny sloupce, které umí detail zobrazit, vytisknout a uložit.
 *
 * Používá ji dotažení otevřené zakázky, znovunačtení po konfliktu i `select`
 * za uložením. Dřív to byly tři různé seznamy a každý o něco kratší: po
 * uložení detailu tak z paměti mizela kontrola po opravě, zápůjčka a pobočka.
 */
export const SLOUPCE_DETAILU = [
  "id",
  "service_id",
  "code",
  "title",
  "status",
  "notes",
  "customer_id",
  "customer_name",
  "customer_phone",
  "customer_email",
  "customer_address_street",
  "customer_address_city",
  "customer_address_zip",
  "customer_company",
  "customer_ico",
  "customer_info",
  "device_serial",
  "device_passcode",
  "device_condition",
  "device_accessories",
  "device_note",
  // Typ zařízení a vlastní pole (migrace 20261215100000).
  "device_type",
  "device_fields",
  "device_fields_hledani",
  // Záruka a Find My z příjmu – detail je ukazuje a tisk je bere z řádku.
  "warranty_claim",
  "purchase_date",
  "purchase_proof",
  "find_my_off",
  // Záruka na provedenou opravu – plní databáze při vydání (migrace 20260927150000).
  "warranty_until",
  "external_id",
  "handoff_method",
  "handback_method",
  "estimated_price",
  "performed_repairs",
  "test_checklist",
  "loaner",
  "diagnostic_text",
  "diagnostic_photos",
  "diagnostic_photos_before",
  "discount_type",
  "discount_value",
  "expected_completion_at",
  "created_at",
  "updated_at",
  "version",
  "branch_id",
  // Firma (IČO) zakázky – migrace 20261203190000; null = hlavní firma.
  "firma_id",
  // Ručně vybraná firma / pravidlo, které ji určilo – migrace 20270115100000.
  "firma_rucne",
  "firma_pravidlo_id",
  "assigned_to",
  "location_branch_id",
  "transit_shipment_id",
  // Ukázková zakázka z Prvních kroků (migrace 20261214100000): štítek a pruh v detailu.
  "ukazka",
  // Kdy zakázka přešla do aktuálního stavu (plní databáze, zápis klienta se ignoruje).
  "status_changed_at",
].join(",");

/**
 * Sloupce, které jsou jen v detailní sadě – podle nich se pozná, odkud řádek
 * přišel.
 *
 * Ptáme se na přítomnost klíče, ne na jeho hodnotu: prázdná diagnostika je
 * u většiny zakázek normální stav, kdežto **chybějící klíč** znamená, že se
 * ten sloupec vůbec nečetl. Kontrolují se dva pro případ, že by někdo do
 * seznamu jeden z nich přidal.
 */
const ZNAKY_PLNEHO_RADKU = ["diagnostic_text", "device_condition"] as const;

/** Má řádek z databáze všechny sloupce detailu, nebo je to jen řádek seznamu? */
export function jePlnyRadekZakazky(radek: unknown): boolean {
  if (!radek || typeof radek !== "object") return false;
  return ZNAKY_PLNEHO_RADKU.every((k) => Object.prototype.hasOwnProperty.call(radek, k));
}
