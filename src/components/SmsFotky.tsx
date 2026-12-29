import { useEffect, useState } from "react";
import { FotoLightbox } from "../pages/Orders/FotoLightbox";
import { velikostNahledu, type SmsFotka } from "../lib/smsFotky";
import { tr } from "../i18n/preklad";

/** Fotky jedné zprávy v SMS chatu; kliknutím se otevřou ve větší velikosti. */
export function SmsFotky({ fotky }: { fotky: SmsFotka[] }) {
  const [otevrena, setOtevrena] = useState<number | null>(null);
  const [rozbite, setRozbite] = useState<string[]>([]);
  const zavri = () => setOtevrena(null);

  useEffect(() => {
    if (otevrena === null) return;
    // Okno zakázky pod tím si Escape nevezme díky data-escape-vlastni.
    const klavesa = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      e.preventDefault();
      zavri();
    };
    window.addEventListener("keydown", klavesa, true);
    return () => window.removeEventListener("keydown", klavesa, true);
  }, [otevrena]);

  const urls = fotky.map((f) => f.url ?? "");
  return (
    <div data-testid="sms-fotky" style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: 6, maxWidth: "75%", marginBottom: 4 }}>
      {fotky.map((f, i) => {
        const rozmer = velikostNahledu(f.sirka, f.vyska);
        const ram = { borderRadius: 14, border: "1px solid var(--border)", background: "var(--panel-2)", maxWidth: "100%" } as const;
        if (!f.url || rozbite.includes(f.url)) {
          return <div key={f.id} role="status" style={{ ...ram, padding: "10px 14px", fontSize: 13, color: "var(--muted)" }}>{tr("Fotku se nepodařilo načíst.")}</div>;
        }
        const url = f.url;
        return (
          <button
            key={f.id}
            type="button"
            onClick={() => setOtevrena(i)}
            aria-label={tr("Zvětšit fotku od zákazníka {n}", { n: i + 1 })}
            style={{ ...ram, padding: 0, overflow: "hidden", cursor: "zoom-in", display: "block" }}
          >
            <img
              src={url}
              alt=""
              width={rozmer.width}
              height={rozmer.height}
              loading="lazy"
              onError={() => setRozbite((r) => [...r, url])}
              style={{ display: "block", maxWidth: "100%", objectFit: "cover" }}
            />
          </button>
        );
      })}
      {otevrena !== null && urls[otevrena] && (
        <>
          <span data-escape-vlastni hidden />
          <FotoLightbox photoLightbox={{ urls, index: otevrena, ticketCode: "sms" }} fotkyLightboxu={urls} onClose={zavri} />
        </>
      )}
    </div>
  );
}
