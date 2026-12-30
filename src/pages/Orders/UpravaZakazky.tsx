/**
 * Formulář „Upravit zakázku“ v detailu: zákazník (s dohledáním podle telefonu
 * a nabídkou změny zákazníka), zařízení, záruka, převzetí, termín.
 * Vyneseno z Orders.tsx beze změny obsahu; editedTicket drží kontejner.
 */
import { zeptejSe } from "../../lib/potvrzeni";
import { UpozorneniIco } from "../../components/UpozorneniIco";
import { PoleCastky } from "../../components/ui/PoleCastky";
import type React from "react";
import { SectionHeading } from "../../components/SectionHeading";
import { DateTimePicker } from "../../components/DateTimePicker";
import { DeviceIcon, UserIcon } from "../../components/icons";
import { DeviceAutocomplete, HandoffMethodSelect } from "../../components/orders";
import { supabase } from "../../lib/supabaseClient";
import { devLog } from "../../lib/devLog";
import { normalizePhone } from "../../lib/phone";
import { sjednotMoznosti, type DeviceOptions } from "../../lib/deviceOptions";
import type { TypZarizeni } from "../../../supabase/functions/_shared/obory";
import { FormularPoliZarizeni, VyberTypuZarizeni } from "../../components/PoleZarizeni";
import { getHandoffOptions } from "../../lib/handoffOptions";
import { chybiPodkladZaruky } from "../../lib/zarizeniHistorie";
import { BARVA_SEKCE, stylSekce } from "../../lib/sekceDetailu";
import type { ModelWithHierarchy, ShodaZakaznika, TicketEx } from "./typy";
import { card, fieldLabel, fieldMuted, baseFieldInput, baseFieldTextArea } from "./styly";
import { showToast } from "../../components/Toast";
import { tr } from "../../i18n/preklad";

type Props = {
  detailedTicket: TicketEx;
  editedTicket: Partial<TicketEx>;
  setEditedTicket: React.Dispatch<React.SetStateAction<Partial<TicketEx>>>;
  activeServiceId: string | null;
  /** Telefon je povinný (customerPhoneRequired). */
  customerPhoneRequired: boolean;
  lookupCustomerEdit: (phone?: string, name?: string) => Promise<void>;
  matchedCustomerEdit: ShodaZakaznika | null;
  setMatchedCustomerEdit: React.Dispatch<React.SetStateAction<ShodaZakaznika | null>>;
  modelsWithHierarchy: ModelWithHierarchy[];
  typyZarizeni?: TypZarizeni[];
  moznostiZarizeni?: DeviceOptions;
};

export function UpravaZakazky({
  detailedTicket,
  editedTicket,
  setEditedTicket,
  activeServiceId,
  customerPhoneRequired,
  lookupCustomerEdit,
  matchedCustomerEdit,
  setMatchedCustomerEdit,
  modelsWithHierarchy,
  typyZarizeni = [],
  moznostiZarizeni,
}: Props) {
  // Typ a pole: rozepsané ve formuláři, jinak ze zakázky.
  const typId = editedTicket.deviceType !== undefined ? editedTicket.deviceType : detailedTicket.deviceType;
  const hodnotyPoli = editedTicket.deviceFields ?? detailedTicket.deviceFields ?? {};
  const typ = typyZarizeni.find((t) => t.id === typId);
  const nabidka = sjednotMoznosti({ deviceConditions: typ?.stavPriPrijmu, deviceAccessories: typ?.prislusenstvi }, moznostiZarizeni);
  return (
    <div style={{ marginTop: 20 }}>
      <div style={{ fontWeight: 950, fontSize: 16, color: "var(--text)", marginBottom: 16 }}>{tr("Upravit zakázku")}</div>

      <div style={{ display: "grid", gap: 16 }}>
        <div style={{ ...card, ...stylSekce("zakaznik") }}>
          <SectionHeading icon={<UserIcon size={16} />} barva={BARVA_SEKCE.zakaznik}>{tr("Zákazník")}</SectionHeading>
          <div style={{ display: "grid", gap: 12 }}>
            <div>
              <div style={fieldLabel}>{tr("Jméno *")}</div>
              <input aria-label={tr("Jméno *")}
                type="text"
                value={editedTicket.customerName || ""}
                onChange={(e) => setEditedTicket((p) => ({ ...p, customerName: e.target.value }))}
                onBlur={async () => {
                  const phone = editedTicket.customerPhone?.trim();
                  const name = editedTicket.customerName?.trim();
                  if (phone && name) {
                    await lookupCustomerEdit(phone, name);
                  }
                }}
                style={baseFieldInput}
                placeholder={tr("Jméno zákazníka")}
              />
            </div>
            <div>
              <div style={fieldLabel}>{tr("Telefon")}{customerPhoneRequired ? " *" : ""}</div>
              <input aria-label={tr("Telefon")}
                type="text"
                value={editedTicket.customerPhone || ""}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/\D/g, "");
                  setEditedTicket((p) => ({ ...p, customerPhone: cleaned }));
                  // Clear matched customer when phone changes
                  if (matchedCustomerEdit) setMatchedCustomerEdit(null);
                  
                  // Trigger lookup if phone is valid (without waiting for blur)
                  if (cleaned.trim()) {
                    const phoneNorm = normalizePhone(cleaned);
                    if (phoneNorm) {
                      const name = editedTicket.customerName?.trim();
                      lookupCustomerEdit(cleaned, name);
                    }
                  }
                }}
                onKeyDown={async (e) => {
                  if (e.key === "Enter") {
                    const phone = editedTicket.customerPhone?.trim();
                    const name = editedTicket.customerName?.trim();
                    if (phone) {
                      await lookupCustomerEdit(phone, name);
                    }
                  }
                }}
                onBlur={async () => {
                  const phone = editedTicket.customerPhone?.trim();
                  const name = editedTicket.customerName?.trim();
                  if (phone) {
                    await lookupCustomerEdit(phone, name);
                  } else {
                    setMatchedCustomerEdit(null);
                  }
                }}
                style={baseFieldInput}
                placeholder={tr("(+420) xxx xxx xxx")}
              />
              
              {/* Customer match panel for Edit */}
              {matchedCustomerEdit && (
                <div
                  style={{
                    marginTop: 12,
                    padding: 12,
                    background: "var(--accent-light)",
                    borderRadius: 8,
                    border: "1px solid var(--accent)",
                  }}
                >
                  <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text)", marginBottom: 8 }}>
                    {tr("Chcete změnit zákazníka této zakázky?")}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 10 }}>
                    <div><strong>{tr("Jméno:")}</strong> {matchedCustomerEdit.name}</div>
                    {matchedCustomerEdit.phone && <div><strong>{tr("Telefon:")}</strong> {matchedCustomerEdit.phone}</div>}
                    {matchedCustomerEdit.email && <div><strong>{tr("E-mail:")}</strong> {matchedCustomerEdit.email}</div>}
                    {matchedCustomerEdit.company && <div><strong>{tr("Firma:")}</strong> {matchedCustomerEdit.company}</div>}
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      onClick={async () => {
                        // Load full customer data for prefill
                        if (!supabase || !activeServiceId) return;
                        const { data, error } = await (supabase
                          .from("customers") as any)
                          .select("id,name,phone,email,company,ico,address_street,address_city,address_zip,note")
                          .eq("id", matchedCustomerEdit.id)
                          .eq("service_id", activeServiceId)
                          .single();
                        
                        if (error || !data) {
                          showToast(tr("Zákazníka se nepodařilo načíst. Zkuste to prosím znovu."), "error");
                          return;
                        }
                        if (data) {
                          // Audit: Log customer data loaded from DB
                          devLog("[EditTicket] Customer data loaded from DB:", {
                            id: data.id,
                            name: data.name,
                            phone: data.phone,
                            email: data.email,
                            address_street: data.address_street,
                            address_city: data.address_city,
                            address_zip: data.address_zip,
                            company: data.company,
                            ico: data.ico,
                            note: data.note,
                          });
                          
                          // User explicitly confirmed change - update all customer snapshot fields
                          const updatedFields = {
                            customerId: data.id,
                            customerName: data.name || "",
                            customerPhone: data.phone || "",
                            customerEmail: data.email || "",
                            customerAddressStreet: data.address_street || "",
                            customerAddressCity: data.address_city || "",
                            customerAddressZip: data.address_zip || "",
                            customerCompany: data.company || "",
                            customerIco: data.ico || "",
                            customerInfo: data.note || "",
                          };
                          
                          // Audit: Log what we're setting to editedTicket
                          devLog("[EditTicket] Setting to editedTicket:", updatedFields);
                          
                          setEditedTicket((prev) => ({
                            ...prev,
                            ...updatedFields,
                          }));
                        }
                        setMatchedCustomerEdit(null);
                      }}
                      style={{
                        padding: "6px 12px",
                        borderRadius: 6,
                        border: "none",
                        background: "var(--accent)",
                        color: "var(--accent-fg)",
                        fontWeight: 600,
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      {tr("Změnit zákazníka")}
                    </button>
                    <button
                      onClick={() => setMatchedCustomerEdit(null)}
                      style={{
                        padding: "6px 12px",
                        borderRadius: 6,
                        border: "1px solid var(--border)",
                        background: "transparent",
                        color: "var(--text)",
                        fontWeight: 500,
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      {tr("Ne, ponechat")}
                    </button>
                  </div>
                </div>
              )}
            </div>
            <div>
              <div style={fieldLabel}>{tr("E-mail")}</div>
              <input aria-label={tr("E-mail")}
                type="email"
                value={editedTicket.customerEmail || ""}
                onChange={(e) => setEditedTicket((p) => ({ ...p, customerEmail: e.target.value }))}
                style={baseFieldInput}
                placeholder={tr("email@example.com")}
              />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))", gap: 12 }}>
              <div>
                <div style={fieldLabel}>{tr("Ulice")}</div>
                <input aria-label={tr("Ulice")}
                  type="text"
                  value={editedTicket.customerAddressStreet || ""}
                  onChange={(e) => setEditedTicket((p) => ({ ...p, customerAddressStreet: e.target.value }))}
                  style={baseFieldInput}
                  placeholder={tr("Ulice a číslo")}
                />
              </div>
              <div>
                <div style={fieldLabel}>{tr("Město")}</div>
                <input aria-label={tr("Město")}
                  type="text"
                  value={editedTicket.customerAddressCity || ""}
                  onChange={(e) => setEditedTicket((p) => ({ ...p, customerAddressCity: e.target.value }))}
                  style={baseFieldInput}
                  placeholder={tr("Město")}
                />
              </div>
            </div>
            <div>
              <div style={fieldLabel}>{tr("PSČ")}</div>
              <input aria-label={tr("PSČ")}
                type="text"
                value={editedTicket.customerAddressZip || ""}
                onChange={(e) => setEditedTicket((p) => ({ ...p, customerAddressZip: e.target.value.replace(/\D/g, "") }))}
                style={baseFieldInput}
                placeholder="123 45"
              />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))", gap: 12 }}>
              <div>
                <div style={fieldLabel}>{tr("Firma")}</div>
                <input aria-label={tr("Firma")}
                  type="text"
                  value={editedTicket.customerCompany || ""}
                  onChange={(e) => setEditedTicket((p) => ({ ...p, customerCompany: e.target.value }))}
                  style={baseFieldInput}
                  placeholder={tr("Název firmy")}
                />
              </div>
              <div>
                <div style={fieldLabel}>{tr("IČO")}</div>
                <input aria-label={tr("IČO")}
                  type="text"
                  value={editedTicket.customerIco || ""}
                  onChange={(e) => setEditedTicket((p) => ({ ...p, customerIco: e.target.value.replace(/\D/g, "") }))}
                  style={baseFieldInput}
                  placeholder="12345678"
                />
                <UpozorneniIco ico={editedTicket.customerIco} />
              </div>
            </div>
            <div>
              <div style={fieldLabel}>{tr("Poznámka o zákazníkovi")}</div>
              <textarea aria-label={tr("Poznámka o zákazníkovi")}
                value={editedTicket.customerInfo || ""}
                onChange={(e) => setEditedTicket((p) => ({ ...p, customerInfo: e.target.value }))}
                style={baseFieldTextArea}
                placeholder={tr("Dodatečné informace o zákazníkovi...")}
              />
            </div>
          </div>
        </div>

        <div style={{ ...card, ...stylSekce("zarizeni") }}>
          <SectionHeading icon={<DeviceIcon size={16} />} barva={BARVA_SEKCE.zarizeni}>{tr("Zařízení", undefined, "jedno")}</SectionHeading>
          <div style={{ display: "grid", gap: 12 }}>
            <div>
              <div style={fieldLabel}>{tr("Zařízení *")}</div>
              <DeviceAutocomplete aria-label={tr("Zařízení *")}
                value={editedTicket.deviceLabel || ""}
                onChange={(value) => setEditedTicket((p) => ({ ...p, deviceLabel: value }))}
                models={modelsWithHierarchy}
                error={undefined}
              />
            </div>
            {typyZarizeni.some((t) => !t.archivovano || t.id === typId) && (
              <div>
                <div style={fieldLabel}>{tr("Typ zařízení")}</div>
                <VyberTypuZarizeni
                  typy={typyZarizeni}
                  hodnota={typId}
                  onZmena={async (novy) => {
                    if (novy !== typId && Object.keys(hodnotyPoli).length > 0
                      && !await zeptejSe(tr("Změnou typu se smažou vyplněné údaje zařízení. Pokračovat?"))) return;
                    setEditedTicket((p) => ({ ...p, deviceType: novy, deviceFields: {} }));
                  }}
                />
                <FormularPoliZarizeni
                  typ={typ}
                  hodnoty={hodnotyPoli}
                  idPrefix="edit-pole"
                  onZmena={(h) => setEditedTicket((p) => ({ ...p, deviceFields: h }))}
                />
              </div>
            )}
            <div>
              <div style={fieldLabel}>{typ?.serioveCislo ?? tr("Sériové číslo / IMEI")}</div>
              <input aria-label={typ?.serioveCislo ?? tr("Sériové číslo / IMEI")}
                type="text"
                value={editedTicket.serialOrImei || ""}
                onChange={(e) => setEditedTicket((p) => ({ ...p, serialOrImei: e.target.value }))}
                style={baseFieldInput}
                placeholder={tr("SN123456789")}
              />
            </div>
            <div>
              <div style={fieldLabel}>{tr("Záruka")}</div>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer", minHeight: 36 }}>
                <input
                  type="checkbox"
                  checked={editedTicket.warrantyClaim === true}
                  onChange={(e) => setEditedTicket((p) => ({ ...p, warrantyClaim: e.target.checked }))}
                />
                {tr("Záruční oprava")}
              </label>
            </div>
            {editedTicket.warrantyClaim === true && (
              <>
                <div>
                  <div style={fieldLabel}>{tr("Datum nákupu")}</div>
                  <input
                    type="date"
                    aria-label={tr("Datum nákupu")}
                    value={editedTicket.purchaseDate || ""}
                    max={new Date().toISOString().slice(0, 10)}
                    onChange={(e) => setEditedTicket((p) => ({ ...p, purchaseDate: e.target.value }))}
                    style={baseFieldInput}
                  />
                </div>
                <div>
                  <div style={fieldLabel}>{tr("Doklad o koupi")}</div>
                  <input aria-label={tr("Doklad o koupi")}
                    type="text"
                    value={editedTicket.purchaseProof || ""}
                    onChange={(e) => setEditedTicket((p) => ({ ...p, purchaseProof: e.target.value }))}
                    style={baseFieldInput}
                    placeholder={tr("Číslo účtenky, faktura")}
                  />
                  {chybiPodkladZaruky(editedTicket) && <div style={fieldMuted}>{tr("U záruční opravy vyplňte datum nákupu nebo doklad o koupi.")}</div>}
                </div>
              </>
            )}
            <div>
              <div style={fieldLabel}>{tr("Záruka na opravu do")}</div>
              {/* Doplní se samo při vydání (datum vydání + nejdelší záruka
                  z provedených oprav); tady jde přepsat nebo smazat. */}
              <input
                type="date"
                value={(editedTicket.warrantyUntil !== undefined ? editedTicket.warrantyUntil : detailedTicket.warrantyUntil) || ""}
                onChange={(e) => setEditedTicket((p) => ({ ...p, warrantyUntil: e.target.value || null }))}
                style={baseFieldInput}
                aria-label={tr("Záruka na provedenou opravu platí do")}
              />
              <div style={fieldMuted}>{tr("Vyplní se samo při vydání zakázky podle záruky oprav. Datum, které tu zadáte před vydáním, zůstane.")}</div>
            </div>
            <div>
              <div style={fieldLabel}>{tr("Požadovaná oprava *")}</div>
              <input aria-label={tr("Požadovaná oprava *")}
                type="text"
                value={editedTicket.requestedRepair || ""}
                onChange={(e) => setEditedTicket((p) => ({ ...p, requestedRepair: e.target.value }))}
                style={baseFieldInput}
                placeholder={tr("Popis požadované opravy")}
              />
            </div>
            <div>
              <div style={fieldLabel}>{tr("Předpokládaná cena")}</div>
              <PoleCastky aria-label={tr("Předpokládaná cena")} nezaporna
                value={editedTicket.estimatedPrice ?? ""}
                onChange={(e) => {
                  const n = e.target.value.trim() === "" ? undefined : Number(e.target.value);
                  if (n === undefined || Number.isFinite(n)) setEditedTicket((p) => ({ ...p, estimatedPrice: n }));
                }}
                style={baseFieldInput}
                placeholder="2 500"
              />
              <div style={fieldMuted}>{tr("V Kč. Cena, se kterou zákazník při příjmu souhlasil – tiskne se na zakázkový list.")}</div>
            </div>
            <div>
              <div style={fieldLabel}>{tr("Heslo/kód zařízení")}</div>
              <input aria-label={tr("Heslo/kód zařízení")}
                type="text"
                value={editedTicket.devicePasscode || ""}
                onChange={(e) => setEditedTicket((p) => ({ ...p, devicePasscode: e.target.value }))}
                style={baseFieldInput}
                placeholder={tr("Heslo nebo kód")}
              />
            </div>
            <div>
              <div style={fieldLabel}>{tr("Popis stavu zařízení")}</div>
              <input aria-label={tr("Popis stavu zařízení")}
                list="edit-device-condition-list"
                value={editedTicket.deviceCondition || ""}
                onChange={(e) => setEditedTicket((p) => ({ ...p, deviceCondition: e.target.value }))}
                style={baseFieldInput}
                placeholder={tr("Vyberte nebo napište vlastní...")}
              />
              <datalist id="edit-device-condition-list">
                {nabidka.deviceConditions.map((c, i) => (
                  <option key={i} value={c} />
                ))}
              </datalist>
            </div>
            <div>
              <div style={fieldLabel}>{tr("Příslušenství")}</div>
              <input aria-label={tr("Příslušenství")}
                list="edit-device-accessories-list"
                value={editedTicket.deviceAccessories || ""}
                onChange={(e) => setEditedTicket((p) => ({ ...p, deviceAccessories: e.target.value }))}
                style={baseFieldInput}
                placeholder={tr("Vyberte nebo napište vlastní...")}
              />
              <datalist id="edit-device-accessories-list">
                {nabidka.deviceAccessories.map((a, i) => (
                  <option key={i} value={a} />
                ))}
              </datalist>
            </div>
            <div>
              <div style={fieldLabel}>{tr("Poznámka k zařízení")}</div>
              <textarea aria-label={tr("Poznámka k zařízení")}
                value={editedTicket.deviceNote || ""}
                onChange={(e) => setEditedTicket((p) => ({ ...p, deviceNote: e.target.value }))}
                style={baseFieldTextArea}
                placeholder={tr("Dodatečné poznámky k zařízení...")}
              />
            </div>
            <div>
              <div style={fieldLabel}>{tr("Způsob převzetí")}</div>
              <HandoffMethodSelect aria-label={tr("Způsob převzetí")}
                options={getHandoffOptions().receiveMethods}
                value={editedTicket.handoffMethod || ""}
                onChange={(v) => setEditedTicket((p) => ({ ...p, handoffMethod: v }))}
                extraOption={editedTicket.handoffMethod || undefined}
                triggerStyle={baseFieldInput}
              />
            </div>
            <div>
              <div style={fieldLabel}>{tr("Způsob předání")}</div>
              <HandoffMethodSelect aria-label={tr("Způsob předání")}
                options={getHandoffOptions().returnMethods}
                value={editedTicket.handbackMethod || ""}
                onChange={(v) => setEditedTicket((p) => ({ ...p, handbackMethod: v }))}
                extraOption={editedTicket.handbackMethod || undefined}
                triggerStyle={baseFieldInput}
              />
            </div>
            <div>
              <div style={fieldLabel}>{tr("Externí ID")}</div>
              <input aria-label={tr("Externí ID")}
                type="text"
                value={editedTicket.externalId || ""}
                onChange={(e) => setEditedTicket((p) => ({ ...p, externalId: e.target.value }))}
                style={baseFieldInput}
                placeholder={tr("Externí identifikátor")}
              />
            </div>
            <div>
              <div style={fieldLabel}>{tr("Předpokládané datum/čas dokončení")}</div>
              <DateTimePicker aria-label={tr("Předpokládané datum/čas dokončení")}
                value={
                  (editedTicket as any).expectedCompletionAt ?? (detailedTicket as any).expected_completion_at ?? null
                }
                onChange={(v) =>
                  setEditedTicket((p) => ({
                    ...p,
                    expectedCompletionAt: v,
                  } as any))
                }
                inputStyle={baseFieldInput}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
