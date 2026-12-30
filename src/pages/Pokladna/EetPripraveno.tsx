import { useEffect, useState } from "react";
import { casZapnuti, nactiOstreOdesilaniEet, naplanovanaOstra, ostraBezCertifikatu, pripravenoNaOstry, TEXT_ODESILANI_NEPOVOLENO, TEXT_OSTRA_BEZ_CERTIFIKATU, TEXT_PRIPRAVENO, type EetNastaveni } from "../../lib/eet";

/**
 * Klidná informace pro obsluhu: firma má ostrý certifikát, ale ostrá evidence
 * ještě neběží (čeká na zapnutí, nebo je naplánovaná), případně už běží, ale
 * odesílání ještě není v Jobi povolené. Platby se zapisují jako vždy – není
 * co řešit. Nic neodesílá, jen ukazuje.
 */
export function EetPripraveno({ serviceId, nastaveni }: { serviceId: string | null; nastaveni: readonly EetNastaveni[] }) {
  const evidujici = nastaveni.filter((n) => n.rezim === "jobi");
  const pripravene = evidujici.filter(pripravenoNaOstry);
  const ostre = evidujici.some((n) => n.prostredi === "produkce");
  const [povoleno, setPovoleno] = useState<boolean | null>(null);
  useEffect(() => {
    if (!serviceId || !ostre) return;
    let zruseno = false;
    void nactiOstreOdesilaniEet(serviceId).then((v) => { if (!zruseno) setPovoleno(v); });
    return () => { zruseno = true; };
  }, [serviceId, ostre]);

  const ceka = ostre && povoleno === false;
  // Ostrá evidence běží, ale certifikát firmy chybí (smazaný nebo nahrazený testovacím): říct to hned, ne až u odeslání.
  const bezCertifikatu = evidujici.some(ostraBezCertifikatu);
  if (!pripravene.length && !ceka && !bezCertifikatu) return null;
  const planovane = pripravene.filter(naplanovanaOstra);
  const casy = [...new Set(planovane.map((n) => n.ostryOd as string))];
  const kolik = pripravene.length === evidujici.length ? "" : ` (u ${pripravene.length} z ${evidujici.length} firem)`;
  const text = !pripravene.length ? null
    : planovane.length === pripravene.length && casy.length === 1
      ? `Ostrá evidence se zapne ${casZapnuti(casy[0])}${kolik}. Do té doby se nic neposílá.`
      : `${TEXT_PRIPRAVENO.replace(/\.$/, "")}${kolik}.`;
  return (
    <div role="status" data-testid="eet-pripraveno" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "8px 14px", borderRadius: 14, border: "1px solid var(--border)", background: "var(--panel-2)", fontSize: 13, color: "var(--muted)" }}>
      <span style={{ minWidth: 0 }}>
        <strong style={{ color: "var(--text)" }}>EET:</strong>{" "}
        {bezCertifikatu ? <strong data-testid="eet-chybi-certifikat" style={{ color: "var(--danger-text, #dc2626)" }}>{TEXT_OSTRA_BEZ_CERTIFIKATU} </strong> : null}{text ? `${text} ` : ""}{ceka ? `${TEXT_ODESILANI_NEPOVOLENO} ` : ""}Platby zapisujte jako obvykle.
      </span>
    </div>
  );
}
