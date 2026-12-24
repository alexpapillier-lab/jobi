import { useEffect, useState } from "react";
import type { Firma } from "../../lib/firmy";
import { nactiVydaneDoklady, textJineFirmy, UDALOST_DOKLAD_VYDAN, zamekFirmy, type VydanyDoklad } from "../../lib/vydaneDoklady";
import { tr } from "../../i18n/preklad";
import { datumText } from "../../i18n/format";

/**
 * Štítky u firmy zakázky (jen servis s víc firmami):
 *   – „Firma zamčená dokladem“: zakázka má vydaný doklad, pravidla firmu samy nemění,
 *   – výstraha, když je poslední vydaný doklad na jinou firmu, než má zakázka teď
 *     (ruční změna po tisku) – je potřeba vytisknout nový zakázkový list.
 */
export function ZamekFirmyStitek({ ticketId, firmaId, firmy, nazevHlavni }: {
  ticketId: string;
  firmaId: string | null | undefined;
  firmy: Firma[];
  nazevHlavni: string;
}) {
  // Doklady i s id zakázky, ke které patří – po přepnutí detailu se staré neukážou.
  const [nactene, setNactene] = useState<{ ticketId: string; doklady: VydanyDoklad[] } | null>(null);
  const doklady = nactene?.ticketId === ticketId ? nactene.doklady : [];

  useEffect(() => {
    let zruseno = false;
    const nacti = () => void nactiVydaneDoklady(ticketId).then((d) => { if (!zruseno) setNactene({ ticketId, doklady: d }); });
    nacti();
    const poTisku = (e: Event) => {
      if ((e as CustomEvent<{ ticketId?: string }>).detail?.ticketId === ticketId) nacti();
    };
    window.addEventListener(UDALOST_DOKLAD_VYDAN, poTisku);
    return () => {
      zruseno = true;
      window.removeEventListener(UDALOST_DOKLAD_VYDAN, poTisku);
    };
  }, [ticketId]);

  const zamek = zamekFirmy(doklady, firmaId);
  if (!zamek.zamceno || !zamek.posledni) return null;
  const nazev = (id: string | null) => (id ? (firmy.find((f) => f.id === id)?.nazev ?? tr("jiná firma")) : (nazevHlavni || tr("hlavní firma")));
  const den = zamek.od ? datumText(new Date(zamek.od), { day: "numeric", month: "numeric", year: "numeric" }) : "";
  const zakladni = { display: "inline-flex", alignItems: "center", padding: "2px 8px", borderRadius: 999, fontSize: 11, fontWeight: 700 } as const;

  if (zamek.jinaFirma) {
    return (
      <span role="alert" data-testid="firma-novy-list" title={textJineFirmy(zamek.posledni, nazev(zamek.posledni.firmaId))}
        style={{ ...zakladni, border: "1px solid var(--danger)", color: "var(--danger-text)" }}>
        {tr("Vytiskněte nový zakázkový list")}
      </span>
    );
  }
  return (
    <span data-testid="firma-zamcena"
      title={tr("Zákazník má od {den} doklad na firmu {firmaId}. Úprava zařízení, zákazníka, pobočky ani způsobu předání už firmu sama nezmění; ručně ji změnit jde.", { den, firmaId: nazev(zamek.posledni.firmaId) })}
      style={{ ...zakladni, border: "1px solid var(--border)", background: "var(--panel-2)", color: "var(--muted)" }}>
      {tr("Firma zamčená dokladem")}
    </span>
  );
}
