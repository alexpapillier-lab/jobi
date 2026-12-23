import { useEffect, useState } from "react";
import { nactiNeevidovanoEet, nazevPoplatnika, pocetPlateb, type EetNeevidovano as Radek } from "../../lib/eet";
import { kc } from "./format";

/**
 * Varování: platby firmy (nebo pobočky s vlastním IČO), která nemá EET
 * nastavenou, se neevidují – i když jiná firma servisu v jobi eviduje.
 * Dřív se takové platby přeskočily potichu. Nic neodesílá, jen ukazuje.
 */
export function EetNeevidovano({ serviceId, verze, firmy, pobocky }: {
  serviceId: string;
  /** Změní se po každé platbě – varování se načte znovu. */
  verze: number;
  firmy: ReadonlyArray<{ id: string; nazev: string }>;
  pobocky: ReadonlyArray<{ id: string; name: string; companyName?: string }>;
}) {
  const [stav, setStav] = useState<{ serviceId: string; radky: Radek[] }>({ serviceId, radky: [] });
  useEffect(() => {
    let zruseno = false;
    void nactiNeevidovanoEet(serviceId).then((radky) => { if (!zruseno) setStav({ serviceId, radky }); });
    return () => { zruseno = true; };
  }, [serviceId, verze]);

  const radky = stav.serviceId === serviceId ? stav.radky : [];
  if (!radky.length) return null;
  return (
    <div role="alert" data-testid="eet-neevidovano" style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", padding: "10px 14px", borderRadius: 14, border: "1px solid var(--danger, #dc2626)", background: "var(--danger-soft, transparent)" }}>
      <span style={{ flex: 1, minWidth: 220, fontSize: 14 }}>
        <strong>EET: některé platby se neevidují.</strong>{" "}
        {radky.map((r, i) => (
          <span key={`${r.firmaId ?? ""}|${r.branchId ?? ""}`}>
            {i > 0 ? "; " : ""}{nazevPoplatnika(r, firmy, pobocky)} – {pocetPlateb(r.pocet)} za {kc(r.castka)}
          </span>
        ))}
        . Tato firma nemá EET nastavenou, takže její tržby jobi neodesílá. Správce servisu jí EET nastaví v Nastavení → EET, nebo tam zvolí „Jiný systém“, když firma eviduje jinde.
      </span>
    </div>
  );
}
