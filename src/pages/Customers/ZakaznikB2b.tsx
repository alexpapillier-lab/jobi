import { useEffect, useState } from "react";
import { showToast } from "../../components/Toast";
import { reportError } from "../../lib/reportError";
import { supabase } from "../../lib/supabaseClient";
import { useActiveRole } from "../../hooks/useActiveRole";
import { zakaznikJeB2b } from "../../../supabase/functions/_shared/kategorieZarizeni";
import type { CustomerRecord } from "./CustomerList";
import { tr } from "../../i18n/preklad";

/**
 * Příznak „B2B zákazník“ v detailu zákazníka (migrace 20270115100000).
 *
 * Používají ho pravidla přiřazení firmy (Nastavení → Firmy, podmínka „Jen
 * B2B zákazník“). Za B2B se bere i zákazník s „B2B“ ve jméně nebo firmě –
 * pak je přepínač zapnutý a vysvětlí proč. Ukládá se hned jako souhlasy.
 * Dokud migrace na serveru není, sloupec chybí a přepínač se neukáže.
 */
export function ZakaznikB2b({ customer, activeServiceId, onVersion }: {
  customer: CustomerRecord;
  activeServiceId: string | null;
  onVersion: (version: number) => void;
}) {
  const { hasCapability } = useActiveRole(activeServiceId);
  const smiUpravit = hasCapability("can_manage_customers");
  const [nacteno, setNacteno] = useState<{ id: string; hodnota: boolean | null } | null>(null);
  const [ukladam, setUkladam] = useState(false);
  const hodnota = nacteno?.id === customer.id ? nacteno.hodnota : null;

  useEffect(() => {
    let zruseno = false;
    const id = customer.id;
    if (!supabase) return;
    void (supabase.from("customers") as any).select("b2b").eq("id", id).maybeSingle().then(({ data, error }: { data: { b2b?: boolean } | null; error: unknown }) => {
      if (!zruseno) setNacteno({ id, hodnota: error || !data ? null : data.b2b === true });
    });
    return () => { zruseno = true; };
  }, [customer.id]);

  if (hodnota === null) return null;
  const podleJmena = zakaznikJeB2b(false, customer.name, customer.company);

  const prepni = async (dalsi: boolean) => {
    if (!activeServiceId || !supabase) return;
    setUkladam(true);
    setNacteno({ id: customer.id, hodnota: dalsi });
    const { data, error } = await (supabase.from("customers") as any)
      .update({ b2b: dalsi }).eq("id", customer.id).eq("service_id", activeServiceId).select("version").maybeSingle();
    setUkladam(false);
    if (error || !data) {
      setNacteno({ id: customer.id, hodnota: !dalsi });
      reportError({ code: "customers.b2b_failed", error: error ?? new Error(tr("Zákazníka nelze upravit")), userMessage: tr("Změnu se nepodařilo uložit"), source: "Customers.ZakaznikB2b", serviceId: activeServiceId });
      return;
    }
    if (typeof data.version === "number") onVersion(data.version);
    showToast(dalsi ? tr("Zákazník je označený jako B2B") : tr("Označení B2B zrušeno"), "success");
  };

  return (
    <label
      title={smiUpravit ? undefined : tr("Nemáte oprávnění upravovat zákazníky")}
      style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 10, alignItems: "center", padding: "10px 0 2px", fontSize: 13, color: "var(--text)", cursor: smiUpravit ? "pointer" : "not-allowed", opacity: smiUpravit ? 1 : 0.6 }}
    >
      <span>
        <b>{tr("B2B zákazník")}</b>
        <span style={{ display: "block", color: "var(--muted)", fontSize: 12 }}>
          {podleJmena && !hodnota ? `${tr("Za B2B se bere už podle „B2B“ ve jméně nebo firmě.")} ` : ""}{tr("Pro pravidla přiřazení firmy v Nastavení → Firmy")}
        </span>
      </span>
      <input
        type="checkbox"
        aria-label={tr("B2B zákazník")}
        checked={hodnota || podleJmena}
        disabled={!smiUpravit || ukladam || (podleJmena && !hodnota)}
        onChange={(e) => void prepni(e.target.checked)}
        style={{ width: 20, height: 20, accentColor: "var(--accent)" }}
      />
    </label>
  );
}
