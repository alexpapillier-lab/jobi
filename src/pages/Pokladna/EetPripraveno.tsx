import { pripravenoNaOstry, TEXT_PRIPRAVENO, type EetNastaveni } from "../../lib/eet";

/**
 * Klidná informace pro obsluhu: firma má ostrý certifikát, ale ostrá evidence
 * ještě není zapnutá. Platby se zapisují jako vždy, finanční správě se zatím
 * nic neposílá – není co řešit. Nic neodesílá, jen ukazuje.
 */
export function EetPripraveno({ nastaveni }: { nastaveni: readonly EetNastaveni[] }) {
  const evidujici = nastaveni.filter((n) => n.rezim === "jobi");
  const pripravene = evidujici.filter(pripravenoNaOstry);
  if (!pripravene.length) return null;
  const vsechny = pripravene.length === evidujici.length;
  return (
    <div role="status" data-testid="eet-pripraveno" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "8px 14px", borderRadius: 14, border: "1px solid var(--border)", background: "var(--panel-2)", fontSize: 13, color: "var(--muted)" }}>
      <span style={{ minWidth: 0 }}>
        <strong style={{ color: "var(--text)" }}>EET:</strong>{" "}
        {vsechny ? TEXT_PRIPRAVENO : `${TEXT_PRIPRAVENO.replace(/\.$/, "")} (u ${pripravene.length} z ${evidujici.length} firem).`}{" "}
        Platby zapisujte jako obvykle.
      </span>
    </div>
  );
}
