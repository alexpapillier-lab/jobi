import { useEffect, useState } from "react";
import { showToast } from "../../components/Toast";
import { reportError } from "../../lib/reportError";
import { nactiSouhrnnouMesicne, ulozSouhrnnouMesicne } from "../../lib/automatickaFaktura";
import { useActiveRole } from "../../hooks/useActiveRole";
import type { CustomerRecord } from "./CustomerList";
import { tr } from "../../i18n/preklad";

/**
 * Přepínač „Souhrnná faktura za měsíc“ v detailu zákazníka.
 *
 * Zakázky takového zákazníka nedostávají automatickou fakturu jednotlivě;
 * prvního dne v měsíci se mu připraví koncept souhrnné faktury za minulý
 * měsíc (edge funkce faktury-automaticky). Ukládá se hned, stejně jako
 * „Neposílat žádosti o recenzi“. Bez migrace 20270122100000 se neukáže.
 */
export function SouhrnnaFakturaMesicne({
  customer,
  activeServiceId,
  onVersion,
}: {
  customer: CustomerRecord;
  activeServiceId: string | null;
  /** Uložení zvedne verzi řádku – bez ní by pak okno Upravit hlásilo souběžnou úpravu. */
  onVersion: (version: number) => void;
}) {
  const { hasCapability } = useActiveRole(activeServiceId);
  const smiUpravit = hasCapability("can_manage_customers");
  // Hodnota patří konkrétnímu zákazníkovi – po přepnutí na jiného se neukáže cizí.
  const [nacteno, setNacteno] = useState<{ id: string; hodnota: boolean | null } | null>(null);
  const [ukladam, setUkladam] = useState(false);
  const hodnota = nacteno?.id === customer.id ? nacteno.hodnota : null;
  const setHodnota = (v: boolean) => setNacteno({ id: customer.id, hodnota: v });

  useEffect(() => {
    let zruseno = false;
    const id = customer.id;
    void nactiSouhrnnouMesicne(id).then((v) => { if (!zruseno) setNacteno({ id, hodnota: v }); });
    return () => { zruseno = true; };
  }, [customer.id]);

  if (hodnota === null) return null;

  const prepni = async (dalsi: boolean) => {
    if (!activeServiceId) return;
    setUkladam(true);
    setHodnota(dalsi);
    const res = await ulozSouhrnnouMesicne(customer.id, activeServiceId, dalsi);
    setUkladam(false);
    if (!res.ok) {
      setHodnota(!dalsi);
      reportError({ code: "customers.monthly_invoice_failed", error: res.error, userMessage: tr("Změnu se nepodařilo uložit"), source: "Customers.SouhrnnaFakturaMesicne", serviceId: activeServiceId });
      return;
    }
    if (res.version != null) onVersion(res.version);
    showToast(dalsi ? tr("Zákazník dostane souhrnnou fakturu za měsíc") : tr("Souhrnná faktura za měsíc vypnuta"), "success");
  };

  return (
    <label
      title={smiUpravit ? undefined : tr("Nemáte oprávnění upravovat zákazníky")}
      style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 10, alignItems: "center", padding: "10px 0 2px", fontSize: 13, color: "var(--text)", cursor: smiUpravit ? "pointer" : "not-allowed", opacity: smiUpravit ? 1 : 0.6 }}
    >
      <span>
        <b>{tr("Souhrnná faktura za měsíc")}</b>
        <span style={{ display: "block", color: "var(--muted)", fontSize: 12 }}>{tr("Místo faktury za každou zakázku jeden koncept za minulý měsíc")}</span>
      </span>
      <input
        type="checkbox"
        checked={hodnota}
        disabled={!smiUpravit || ukladam}
        onChange={(e) => void prepni(e.target.checked)}
        style={{ width: 20, height: 20, accentColor: "var(--accent)" }}
      />
    </label>
  );
}
