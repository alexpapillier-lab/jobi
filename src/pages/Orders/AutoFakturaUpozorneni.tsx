import { useState } from "react";
import { Button } from "../../components/ui";
import type { AutoFakturaDetailu } from "./hooks/useAutomatickaFaktura";

/**
 * Upozornění v hlavičce detailu zakázky na výsledek automatické faktury:
 * - chyba → červeně, proč, a „Zkusit znovu“,
 * - koncept ke kontrole → odkaz na fakturu,
 * - zpracovává se → tlumeně.
 * Vystavená faktura a přeskočení (souhrnná faktura, už vyfakturováno…)
 * se tu neukazují – jsou v historii zakázky a tlačítko „Přejít na fakturu“.
 */
export function AutoFakturaUpozorneni({
  ticketId,
  autoFaktura,
  onOpenInvoice,
  onZkusitZnovu,
}: {
  ticketId: string;
  autoFaktura: AutoFakturaDetailu;
  onOpenInvoice?: (invoiceId: string) => void;
  onZkusitZnovu?: (ticketId: string) => Promise<void>;
}) {
  const [zkousi, setZkousi] = useState(false);
  const v = autoFaktura.vysledek;
  const styl = { marginTop: 6, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" as const, fontSize: 13 };

  if (v.stav === "chyba") {
    return (
      <div role="alert" data-auto-faktura="chyba" style={{ ...styl, color: "var(--danger-text, #b91c1c)" }}>
        <span><b>Automatická faktura se nevytvořila.</b> {v.zprava ?? ""}</span>
        {onZkusitZnovu && (
          <Button size="sm" variant="soft" disabled={zkousi}
            onClick={async () => { setZkousi(true); try { await onZkusitZnovu(ticketId); } finally { setZkousi(false); } }}>
            {zkousi ? "Zkouším…" : "Zkusit znovu"}
          </Button>
        )}
      </div>
    );
  }
  if (v.stav === "hotovo" && autoFaktura.stavFaktury === "draft" && v.invoice_id) {
    const id = v.invoice_id;
    return (
      <div data-auto-faktura="koncept" style={{ ...styl, color: "var(--muted)" }}>
        <span>Automaticky připraven koncept faktury{v.cislo ? ` ${v.cislo}` : ""}{v.zprava ? ` – ${v.zprava}` : ""}.</span>
        {onOpenInvoice && (
          <button type="button" onClick={() => onOpenInvoice(id)}
            style={{ background: "none", border: 0, padding: 0, color: "var(--accent-citelny, var(--accent))", fontWeight: 700, cursor: "pointer", fontSize: 13 }}>
            Zkontrolovat
          </button>
        )}
      </div>
    );
  }
  if (v.stav === "ceka" || v.stav === "zpracovava") {
    return <div data-auto-faktura="ceka" style={{ ...styl, color: "var(--muted)" }}>Automatická faktura se připravuje…</div>;
  }
  return null;
}
