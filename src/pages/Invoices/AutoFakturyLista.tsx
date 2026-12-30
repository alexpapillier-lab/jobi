import { useEffect, useState } from "react";
import { Button } from "../../components/ui";
import { nactiChyby, type ChybaSouhrnu, type VysledekAutoFaktury } from "../../lib/automatickaFaktura";
import { zobrazCislo } from "../../lib/invoiceNumbering";
import type { Invoice } from "./types";

/**
 * Lišta nad seznamem faktur: automaticky připravené koncepty čekající
 * na kontrolu a automatické faktury, které se nepodařilo vytvořit.
 * Když není co ukázat (nebo server nemá migraci), nevykreslí nic.
 */
export function AutoFakturyLista({
  activeServiceId,
  invoices,
  obnova,
  onOpen,
  onOpenTicket,
}: {
  activeServiceId: string | null;
  invoices: Invoice[];
  /** Změna = znovu načíst chyby (např. po načtení faktur). */
  obnova: number;
  onOpen: (inv: Invoice) => void;
  onOpenTicket?: (ticketId: string) => void;
}) {
  const [chyby, setChyby] = useState<{ zakazky: VysledekAutoFaktury[]; souhrny: ChybaSouhrnu[] }>({ zakazky: [], souhrny: [] });

  useEffect(() => {
    if (!activeServiceId) return;
    let zruseno = false;
    void nactiChyby(activeServiceId).then((c) => { if (!zruseno) setChyby(c); });
    return () => { zruseno = true; };
  }, [activeServiceId, obnova]);

  const koncepty = invoices.filter((i) => i.zdroj === "auto" && i.status === "draft");
  if (koncepty.length === 0 && chyby.zakazky.length === 0 && chyby.souhrny.length === 0) return null;

  return (
    <div data-auto-faktury style={{ display: "grid", gap: 8, margin: "0 0 var(--space-3)" }}>
      {koncepty.length > 0 && (
        <div style={{ padding: "10px 14px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--panel-2, var(--panel))", fontSize: 13 }}>
          <b>{koncepty.length === 1 ? "1 automaticky připravený koncept" : `${koncepty.length} automaticky připravené koncepty`} čeká na kontrolu.</b>{" "}
          Otevřete ho, zkontrolujte a vystavte.
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
            {koncepty.slice(0, 8).map((k) => (
              <Button key={k.id} size="sm" variant="soft" onClick={() => onOpen(k)}>
                {zobrazCislo(k.number) || "Koncept"} · {k.customer_name || "bez odběratele"}
              </Button>
            ))}
          </div>
        </div>
      )}
      {(chyby.zakazky.length > 0 || chyby.souhrny.length > 0) && (
        <div role="alert" style={{ padding: "10px 14px", borderRadius: 10, border: "1px solid var(--danger, #b91c1c)", color: "var(--text)", fontSize: 13 }}>
          <b style={{ color: "var(--danger-text, #b91c1c)" }}>Automatickou fakturu se nepodařilo vytvořit</b>
          <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
            {chyby.zakazky.slice(0, 8).map((c) => (
              <li key={c.ticket_id}>
                {c.zprava ?? "Neznámá chyba"}{" "}
                {onOpenTicket && (
                  <button type="button" onClick={() => onOpenTicket(c.ticket_id)}
                    style={{ background: "none", border: 0, padding: 0, color: "var(--accent-pismo, var(--accent))", fontWeight: 700, cursor: "pointer", fontSize: 13 }}>
                    Otevřít zakázku
                  </button>
                )}
              </li>
            ))}
            {chyby.souhrny.slice(0, 8).map((c) => (
              <li key={c.id}>Souhrnná faktura za {c.mesic}: {c.zprava ?? "neznámá chyba"}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
