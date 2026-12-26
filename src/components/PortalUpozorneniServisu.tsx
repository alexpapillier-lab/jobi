import { useEffect } from "react";
import { showPersistentToast } from "./Toast";
import { systemoveOznameni, oknoMaFokus } from "../lib/chatUpozorneni";
import { kodZakazky, sledujPortalUpozorneni, textProUpozorneni, typBubliny } from "../lib/portalUpozorneni";
import { tr } from "../i18n/preklad";

/**
 * Upozornění v aplikaci na rozhodnutí zákazníka v portálu (schválení /
 * zamítnutí nabídky, podpis převzetí): bublina s „Otevřít zakázku“ a, když
 * okno nemá fokus a oznámení jsou už povolená (chat), i systémové oznámení.
 * Nic nevykresluje; zapojené v AppLayout pro otevřený servis.
 */
export function PortalUpozorneniServisu({ serviceId }: { serviceId: string | null }) {
  useEffect(() => {
    if (!serviceId) return;
    let zije = true;
    const odhlas = sledujPortalUpozorneni(serviceId, async (u) => {
      const z = await kodZakazky(u.ticketId);
      if (!zije || !z) return; // zakázka z cizí pobočky nebo smazaná
      const text = textProUpozorneni(u, z.kod);
      const otevrit = () =>
        window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders", openTicketId: u.ticketId } }));
      showPersistentToast(text, typBubliny(u.udalost), { actionLabel: tr("Otevřít zakázku"), onAction: otevrit });
      if (!oknoMaFokus()) void systemoveOznameni({ titulek: tr("Zákaznický portál"), text, tag: `jobi-portal-${u.eventId}`, onClick: otevrit });
    });
    return () => {
      zije = false;
      odhlas();
    };
  }, [serviceId]);
  return null;
}
