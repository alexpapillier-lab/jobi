import { useRef, useState } from "react";
import { supabase } from "../../../lib/supabaseClient";
import { ulozNaPozdeji, jeTrvalaChyba, primyZapis } from "../../../lib/frontaZapisu";
import { showToast } from "../../../components/Toast";
import { normalizePhone } from "../../../lib/phone";
import { vlozJednou, type PametPokusu } from "../../../lib/vlozJednou";
import { type CustomerRecord } from "../CustomerList";
import { tr } from "../../../i18n/preklad";

export type EditDraft = {
  name: string;
  phone: string;
  email: string;
  addressStreet: string;
  addressCity: string;
  addressZip: string;
  company: string;
  ico: string;
  dic: string;
  info: string;
};

function computeCustomerIdFromDraft(d: EditDraft) {
  const phoneDigits = d.phone.trim().replace(/[^\d]/g, "");
  if (phoneDigits) return `tel:${phoneDigits}`;
  const email = d.email.trim().toLowerCase();
  if (email) return `mail:${email}`;
  const name = d.name.trim().toLowerCase();
  const city = d.addressCity.trim().toLowerCase();
  if (name || city) return `name:${name}|city:${city}`;
  return "";
}

function mapSupabaseCustomerToCustomerRecord(supabaseCustomer: any): CustomerRecord {
  return {
    id: supabaseCustomer.id || "",
    name: supabaseCustomer.name || "",
    phone: supabaseCustomer.phone || undefined,
    email: supabaseCustomer.email || undefined,
    addressStreet: supabaseCustomer.address_street || undefined,
    addressCity: supabaseCustomer.address_city || undefined,
    addressZip: supabaseCustomer.address_zip || undefined,
    company: supabaseCustomer.company || undefined,
    ico: supabaseCustomer.ico || undefined,
    dic: supabaseCustomer.dic || undefined,
    info: supabaseCustomer.note || undefined,
    ticketIds: [],
    createdAt: supabaseCustomer.created_at || new Date().toISOString(),
    updatedAt: supabaseCustomer.updated_at || new Date().toISOString(),
    version: typeof supabaseCustomer.version === "number" ? supabaseCustomer.version : undefined,
  };
}

type UseCustomerActionsParams = {
  activeServiceId: string | null;
  onSave: (updatedCustomer: CustomerRecord, finalCustomerId: string) => void;
  /** Telefon už má jiný zákazník – okno nabídne jeho kartu místo holé chyby. */
  onKolize?: (existujici: { id: string; name: string }) => void;
};

const SLOUPCE_KARTY = "id,service_id,name,phone,email,company,ico,dic,address_street,address_city,address_zip,note,created_at,updated_at,version";

function sloupceKarty(d: EditDraft): Record<string, string | null> {
  return {
    name: d.name.trim() || null,
    phone: d.phone.trim() || null,
    email: d.email.trim() || null,
    address_street: d.addressStreet.trim() || null,
    address_city: d.addressCity.trim() || null,
    address_zip: d.addressZip.trim() || null,
    company: d.company.trim() || null,
    ico: d.ico.trim() || null,
    dic: d.dic.trim() || null,
    note: d.info.trim() || null,
  };
}

/** Sloupce, které člověk ve formuláři opravdu změnil. S telefonem jde i jeho porovnávací tvar. */
export function zmenyZakaznika(d: EditDraft, zaklad: EditDraft): Record<string, string | null> {
  const drive = sloupceKarty(zaklad);
  const zmeny = Object.fromEntries(Object.entries(sloupceKarty(d)).filter(([k, v]) => v !== drive[k]));
  if ("phone" in zmeny) zmeny.phone_norm = normalizePhone(d.phone.trim()) ?? null;
  return zmeny;
}

export function useCustomerActions({ activeServiceId, onSave, onKolize }: UseCustomerActionsParams) {
  const [isSaving, setIsSaving] = useState(false);

  /** Kdo už tenhle telefon má? Unikátní index (servis + phone_norm) nepustí druhou kartu. */
  const ohlasKolizi = async (telefon: string) => {
    const norm = normalizePhone(telefon);
    if (supabase && activeServiceId && norm) {
      const { data } = await (supabase.from("customers") as any)
        .select("id,name").eq("service_id", activeServiceId).eq("phone_norm", norm).maybeSingle();
      if (data?.id && onKolize) {
        onKolize({ id: data.id, name: data.name || "" });
        return;
      }
    }
    showToast(tr("Zákazník s tímto telefonním číslem už existuje"), "error");
  };

  /**
   * Nový zákazník z formuláře (bez zakázky). Zakládat smí každý člen – stejně
   * jako při příjmu zakázky (RLS insert = členství); tlačítko ale aplikace
   * ukazuje jen se správou zákazníků. Vrací id nové karty, nebo null.
   */
  const pokusyRef = useRef<PametPokusu>(new Map());
  const createCustomer = async (d: EditDraft): Promise<string | null> => {
    if (!supabase || !activeServiceId) return null;
    setIsSaving(true);
    try {
      const telefon = d.phone.trim();
      const radek = {
        service_id: activeServiceId,
        name: d.name.trim(),
        phone: telefon || null,
        phone_norm: normalizePhone(telefon) ?? null,
        email: d.email.trim() || null,
        company: d.company.trim() || null,
        ico: d.ico.trim() || null,
        dic: d.dic.trim() || null,
        address_street: d.addressStreet.trim() || null,
        address_city: d.addressCity.trim() || null,
        address_zip: d.addressZip.trim() || null,
        note: d.info.trim() || null,
      };
      const { data, error } = await vlozJednou<any>(supabase, "customers", radek, { pamet: pokusyRef.current, podpis: JSON.stringify(radek), sloupce: SLOUPCE_KARTY });
      if (error) {
        if (error.code === "23505") {
          await ohlasKolizi(telefon);
          return null;
        }
        showToast(tr("Zákazníka se nepodařilo založit: {chyba}", { chyba: error.message || tr("neznámá chyba") }), "error");
        return null;
      }
      const novy = mapSupabaseCustomerToCustomerRecord(data);
      onSave(novy, novy.id);
      showToast(tr("Zákazník založen"), "success");
      return novy.id;
    } finally {
      setIsSaving(false);
    }
  };

  /**
   * `zaklad` = hodnoty, se kterými se formulář otevřel. Ukládají se jen pole,
   * která se od nich liší: kartu mezitím mohl upravit kolega a živé obnovení
   * posune i `version`, takže zámek verze by celý starý formulář pustil.
   */
  const saveEdit = async (customer: CustomerRecord, editDraft: EditDraft, zaklad: EditDraft) => {
    if (!customer || !supabase || !activeServiceId) return;
    setIsSaving(true);

    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const changedBy = sessionData?.session?.user?.id || null;

      // Load original customer record from DB for accurate diff
      const { data: originalData, error: fetchError } = await (supabase.from("customers") as any)
        .select("name,phone,email,address_street,address_city,address_zip,company,ico,dic,note,phone_norm,version")
        .eq("id", customer.id)
        .eq("service_id", activeServiceId)
        .single();

      if (fetchError) {
        console.error("[Customers] Error fetching original customer for history:", fetchError);
        // Continue with update even if fetch fails
      }

      // Prepare payload for Supabase update
      const newPhone = editDraft.phone.trim();
      const payload = zmenyZakaznika(editDraft, zaklad);
      if (Object.keys(payload).length === 0) return true; // Nic se nezměnilo – není co ukládat.

      // Build diff for history (only changed fields)
      const diff: Record<string, { old: any; new: any }> = {};
      const original = originalData || {
        name: customer.name || null,
        phone: customer.phone || null,
        email: customer.email || null,
        address_street: customer.addressStreet || null,
        address_city: customer.addressCity || null,
        address_zip: customer.addressZip || null,
        company: customer.company || null,
        ico: customer.ico || null,
        dic: customer.dic || null,
        note: customer.info || null,
      };

      // Compare each field
      const fieldMap: Record<string, { oldKey: string; newKey: string }> = {
        name: { oldKey: "name", newKey: "name" },
        phone: { oldKey: "phone", newKey: "phone" },
        email: { oldKey: "email", newKey: "email" },
        address_street: { oldKey: "address_street", newKey: "address_street" },
        address_city: { oldKey: "address_city", newKey: "address_city" },
        address_zip: { oldKey: "address_zip", newKey: "address_zip" },
        company: { oldKey: "company", newKey: "company" },
        ico: { oldKey: "ico", newKey: "ico" },
        dic: { oldKey: "dic", newKey: "dic" },
        note: { oldKey: "note", newKey: "note" },
      };

      for (const [dbField, keys] of Object.entries(fieldMap)) {
        if (!(dbField in payload)) continue;
        const oldValue = original[keys.oldKey] || null;
        const newValue = payload[dbField] || null;

        // Normalize for comparison (treat empty strings as null)
        const normalizedOld = oldValue === "" ? null : oldValue;
        const normalizedNew = newValue === "" ? null : newValue;

        if (normalizedOld !== normalizedNew) {
          diff[dbField] = { old: normalizedOld, new: normalizedNew };
        }
      }

      // Get expected version for optimistic locking
      const expectedVersion = customer.version;

      // Build update query with optimistic locking
      let updateQuery = (supabase.from("customers") as any)
        .update(payload)
        .eq("id", customer.id)
        .eq("service_id", activeServiceId);

      // Add version check for optimistic locking (if version is available)
      if (expectedVersion !== undefined) {
        updateQuery = updateQuery.eq("version", expectedVersion);
      }

      // maybeSingle(): při konfliktu verze se neaktualizuje žádný řádek a
      // single() by na to odpověděl chybou PGRST116 – uživatel by viděl
      // obecné „Chyba při ukládání“ místo hlášky o souběžné úpravě níže.
      const zapsano = primyZapis("customers", customer.id);
      const { data, error } = await updateQuery
        .select("id,name,phone,email,address_street,address_city,address_zip,company,ico,dic,note,created_at,updated_at,version")
        .maybeSingle();
      if (!error && data) zapsano(payload);

      if (error) {
        console.error("[Customers] Error updating customer:", error);

        // Handle unique constraint violation (duplicate phone_norm)
        if (error.code === "23505") {
          await ohlasKolizi(newPhone);
          return false; // Don't close modal
        }

        /*
         * Spojení, ne chyba dat. Zákazník se do téhle chvíle ukládal na jeden
         * pokus: technik dopsal adresu, vypadla wifi a po zavření okna byly
         * údaje pryč. Fronta drží cílový stav řádku a dopíše ho sama.
         * Kontrola verze se do fronty nepředává – opakovaný zápis by s ní
         * neprošel už nikdy. Cizí mezikrok tak sice přepíše, ale je vidět
         * v historii zákazníka; ztracená práce vidět není nikde.
         */
        if (!jeTrvalaChyba(error)) {
          ulozNaPozdeji({
            klic: `customers:${customer.id}:detail`,
            tabulka: "customers",
            id: customer.id,
            data: payload,
            popis: tr("Zákazník · {jmeno}", { jmeno: editDraft.name.trim() || customer.name || "detail" }),
            serviceId: activeServiceId,
            chyba: error,
          });
          showToast(tr("Spojení vypadlo – změny zákazníka se uloží samy, jakmile bude připojení. Neztratí se."), "info");
          // Na obrazovce ať je hned to, co člověk zadal; do databáze to dojde z fronty.
          const nowIso = new Date().toISOString();
          onSave(
            {
              ...customer,
              name: editDraft.name.trim(),
              phone: editDraft.phone.trim() || undefined,
              email: editDraft.email.trim() || undefined,
              addressStreet: editDraft.addressStreet.trim() || undefined,
              addressCity: editDraft.addressCity.trim() || undefined,
              addressZip: editDraft.addressZip.trim() || undefined,
              company: editDraft.company.trim() || undefined,
              ico: editDraft.ico.trim() || undefined,
              dic: editDraft.dic.trim() || undefined,
              info: editDraft.info.trim() || undefined,
              updatedAt: nowIso,
            },
            customer.id,
          );
          return true; // Okno se zavře – změna není ztracená, jen čeká ve frontě.
        }

        showToast(tr("Chyba při ukládání zákazníka: {chyba}", { chyba: error.message || tr("Neznámá chyba") }), "error");
        return false; // Don't close modal on error
      }

      // Detect conflict: no error but no data returned (0 rows updated due to version mismatch)
      if (!data && expectedVersion !== undefined) {
        console.warn("[Customers] CONFLICT DETECTED - no data returned, version mismatch likely");
        showToast(tr("Zákazníka mezitím upravil někdo jiný. Vaše rozepsané údaje jsem nechal v okně – zkontrolujte je a uložte znovu."), "error");

        // Re-fetch the customer from DB
        try {
          const { data: refreshedData, error: refetchError } = await (supabase.from("customers") as any)
            .select("id,service_id,name,phone,email,company,ico,dic,address_street,address_city,address_zip,note,created_at,updated_at,version")
            .eq("id", customer.id)
            .eq("service_id", activeServiceId)
            .single();

          if (refetchError) {
            console.error("[Customers] Error re-fetching customer after conflict:", refetchError);
            return false; // Don't close modal
          }

          if (refreshedData) {
            const refreshedCustomer = mapSupabaseCustomerToCustomerRecord(refreshedData);

            // Load ticket IDs for refreshed customer
            const { data: ticketsData } = await (supabase.from("tickets") as any)
              .select("id")
              .eq("service_id", activeServiceId)
              .eq("customer_id", refreshedCustomer.id)
              .is("deleted_at", null);

            if (ticketsData) {
              refreshedCustomer.ticketIds = ticketsData.map((t: any) => t.id);
            }

            /* Do seznamu jde nová verze z databáze (kvůli `version`, jinak by
               další uložení narazilo na stejný konflikt donekonečna).
               Rozepsaný formulář se ale NEPŘEPISUJE: dřív se do něj dosadila
               serverová verze, takže druhý člověk přišel o všechno, co právě
               napsal – a hláška mu přitom tvrdila, ať to zkontroluje a uloží
               znovu. Nebylo co. Zůstane, co napsal; po druhém uložení jeho
               změna projde a co přepsala, je vidět v historii zákazníka. */
            onSave(refreshedCustomer, refreshedCustomer.id);
          }
        } catch (refetchErr) {
          console.error("[Customers] Exception re-fetching customer after conflict:", refetchErr);
        }

        return false; // Don't close modal on conflict
      }

      if (!data) {
        console.error("[Customers] update returned no data (and no version check was used)");
        showToast(tr("Chyba: server nevrátil data"), "error");
        return false; // Don't close modal
      }

      // Historie až po úspěšné změně: dřív se zapisovala předem, takže po
      // odmítnutém uložení (duplicitní telefon, konflikt verze) zůstal
      // v historii záznam o změně, která se nikdy neprovedla.
      if (Object.keys(diff).length > 0) {
        const { error: historyError } = await (supabase.from("customer_history") as any).insert({
          customer_id: customer.id,
          service_id: activeServiceId,
          changed_by: changedBy,
          change_type: "update",
          diff: diff,
        });

        if (historyError) {
          console.error("[Customers] Error inserting customer history:", historyError);
          // Údaje jsou uložené; chybí jen záznam v historii.
        }
      }

      // Update successful - build updatedCustomer and call onSave
      const nowIso = new Date().toISOString();
      const nextId = computeCustomerIdFromDraft(editDraft) || customer.id;

      // Build updatedCustomer from DB response
      const updatedCustomer: CustomerRecord = {
        id: data.id || nextId,
        name: data.name || "",
        phone: data.phone || undefined,
        email: data.email || undefined,
        addressStreet: data.address_street || undefined,
        addressCity: data.address_city || undefined,
        addressZip: data.address_zip || undefined,
        company: data.company || undefined,
        ico: data.ico || undefined,
        dic: data.dic || undefined,
        info: data.note || undefined,
        ticketIds: customer.ticketIds || [],
        createdAt: data.created_at || customer.createdAt,
        updatedAt: data.updated_at || nowIso,
        version: typeof data.version === "number" ? data.version : undefined,
      };

      const finalCustomerId = data.id || nextId || customer.id;
      onSave(updatedCustomer, finalCustomerId);
      showToast(tr("Uloženo"), "success");
      return true; // Success - close modal
    } finally {
      setIsSaving(false);
    }
  };

  return {
    saveEdit,
    createCustomer,
    isSaving,
  };
}

