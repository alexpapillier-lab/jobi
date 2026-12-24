import { companyCacheBelongsTo } from "./companyData";
import { STORAGE_KEYS } from "../constants/storageKeys";
import { zahodKonceptySms } from "./konceptSms";
import { zahodKonceptyChatu } from "./konceptChatu";

// Keys that are not in STORAGE_KEYS but are used in the app
const ADDITIONAL_KEYS = {
  NEW_ORDER_DRAFT: "jobsheet_new_order_draft_v1",
  NEW_CLAIM_DRAFT: "jobi_nova_reklamace_koncept_v1",
  CUSTOMERS: "jobsheet_customers_v1",
  COMMENTS: "jobsheet_ticket_comments_v1",
  TICKETS: "jobsheet_tickets_v1",
  STATUSES: "jobsheet_statuses_v1",
  PENDING_INVITE_TOKEN: "jobsheet_pending_invite_token",
  THEME: "jobsheet_theme",
  INVENTORY_DISPLAY_MODE: "jobsheet_inventory_display_mode",
} as const;

/**
 * Clear all business data and drafts from localStorage on sign out.
 * Keeps UI preferences (theme, UI settings, display modes).
 */
/** Remove all localStorage keys whose key starts with the given prefix. */
function clearKeysByPrefix(prefix: string): void {
  const toRemove: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key != null && key.startsWith(prefix)) toRemove.push(key);
  }
  toRemove.forEach((k) => localStorage.removeItem(k));
}

export function clearOnSignOut(): void {
  zahodKonceptySms();
  zahodKonceptyChatu();
  try {
    // Business data and service-scoped data
    localStorage.removeItem(STORAGE_KEYS.COMPANY);
    clearKeysByPrefix(`${STORAGE_KEYS.COMPANY}__`);
    localStorage.removeItem(STORAGE_KEYS.DOCUMENTS_CONFIG);
    localStorage.removeItem(STORAGE_KEYS.ACTIVE_SERVICE_ID);
    // Per-service devices and inventory (keys like jobsheet_devices_v1_<id>, jobsheet_inventory_v1_<id>)
    clearKeysByPrefix(`${STORAGE_KEYS.DEVICES}_`);
    clearKeysByPrefix(`${STORAGE_KEYS.INVENTORY}_`);
    // Legacy single-key (no longer used after per-service migration)
    localStorage.removeItem(STORAGE_KEYS.INVENTORY);
    localStorage.removeItem(STORAGE_KEYS.DEVICES);
    
    // Additional business data
    localStorage.removeItem(ADDITIONAL_KEYS.CUSTOMERS);
    localStorage.removeItem(ADDITIONAL_KEYS.TICKETS);
    localStorage.removeItem(ADDITIONAL_KEYS.COMMENTS);
    // I koncepty odložené při přepnutí servisu (klíč__<id servisu>).
    clearKeysByPrefix(ADDITIONAL_KEYS.NEW_ORDER_DRAFT);
    clearKeysByPrefix(ADDITIONAL_KEYS.NEW_CLAIM_DRAFT);
    localStorage.removeItem(ADDITIONAL_KEYS.STATUSES);
    localStorage.removeItem(ADDITIONAL_KEYS.PENDING_INVITE_TOKEN);
    
    // UI preferences are kept:
    // - STORAGE_KEYS.UI_SETTINGS
    // - ADDITIONAL_KEYS.THEME
    // - ADDITIONAL_KEYS.INVENTORY_DISPLAY_MODE
  } catch (err) {
    console.error("[storageInvalidation] Error clearing on sign out:", err);
  }
}

/**
 * Clear service-scoped data from localStorage when activeServiceId changes.
 * Only clears if the service ID actually changed (not null -> null or same -> same).
 * 
 * @param prevServiceId Previous service ID (can be null)
 * @param nextServiceId Next service ID (can be null)
 */
export function clearOnServiceChange(prevServiceId: string | null, nextServiceId: string | null): void {
  // Only clear if service actually changed (both non-null and different)
  if (!prevServiceId || !nextServiceId || prevServiceId === nextServiceId) {
    return;
  }
  
  try {
    // Firemní údaje: dřív se tu jen smazaly. Jenže do 4. 9. 2026 žily jen
    // v localStorage (DB je dostala až s service_settings.config.companyData),
    // takže přepnutí servisu je nenávratně zahodilo – tak zmizely údaje
    // jiného servisu. Teď se odloží pod klíč předchozího servisu a při
    // návratu k němu se vrátí; Nastavení je při načtení pošle do DB, pokud
    // tam ještě nejsou.
    //
    // Společná kopie se odkládá jen tehdy, když opravdu patří předchozímu
    // servisu – mohlo ji přepsat druhé okno. Sama se tu nemaže: druhé okno
    // na ní může stát, a tohle okno si bere kopii svého servisu.
    const company = localStorage.getItem(STORAGE_KEYS.COMPANY);
    if (company && companyCacheBelongsTo(prevServiceId)) localStorage.setItem(`${STORAGE_KEYS.COMPANY}__${prevServiceId}`, company);
    localStorage.removeItem(STORAGE_KEYS.DOCUMENTS_CONFIG);
    // DEVICES and INVENTORY are now per-service; do not clear on service change

    // Additional service-scoped data
    localStorage.removeItem(ADDITIONAL_KEYS.CUSTOMERS);
    localStorage.removeItem(ADDITIONAL_KEYS.TICKETS);
    localStorage.removeItem(ADDITIONAL_KEYS.COMMENTS);
    localStorage.removeItem(ADDITIONAL_KEYS.NEW_ORDER_DRAFT);
    localStorage.removeItem(ADDITIONAL_KEYS.NEW_CLAIM_DRAFT);
    localStorage.removeItem(ADDITIONAL_KEYS.STATUSES);
    
    // Note: ACTIVE_SERVICE_ID is updated (not cleared) in App.tsx
    // UI preferences are kept:
    // - STORAGE_KEYS.UI_SETTINGS
    // - ADDITIONAL_KEYS.THEME
    // - ADDITIONAL_KEYS.INVENTORY_DISPLAY_MODE
  } catch (err) {
    console.error("[storageInvalidation] Error clearing on service change:", err);
  }
}

