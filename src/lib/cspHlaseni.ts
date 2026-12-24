/**
 * Porušení CSP (Content-Security-Policy) do přehledu chyb. Politika webu
 * zatím jen hlásí (Report-Only) a hlášení končila v konzolích prohlížečů –
 * nedalo se poznat, jestli by její vynucení někomu něco rozbilo.
 *
 * Událost `securitypolicyviolation` přijde i pro Report-Only. Zapisuje se jen
 * direktiva a zdroj bez cesty (v adrese fotky může být podepsaný odkaz),
 * každá dvojice jednou za otevření aplikace.
 */
type Poruseni = Pick<SecurityPolicyViolationEvent, "effectiveDirective" | "blockedURI" | "sourceFile" | "disposition">;

const ROZSIRENI = /^(chrome|moz|safari-web|safari|webkit-masked-url)(-extension)?:/i;

/** „connect-src ← https://example.com“, null = nezapisovat (rozšíření prohlížeče). */
export function popisPoruseniCsp(e: Poruseni): string | null {
  const co = e.blockedURI || "";
  if (ROZSIRENI.test(co) || /-extension$/i.test(co) || ROZSIRENI.test(e.sourceFile || "")) return null;
  let zdroj = co;
  if (/^[a-z][a-z0-9+.-]*:/i.test(co)) {
    try {
      const u = new URL(co);
      zdroj = u.host ? `${u.protocol}//${u.host}` : u.protocol;
    } catch {
      zdroj = "neplatná adresa";
    }
  }
  return `${e.effectiveDirective || "?"} ← ${zdroj.slice(0, 120) || "?"}`;
}

export function zapniHlaseniCsp(
  dokument: Pick<Document, "addEventListener"> = document,
  zapis: (popis: string, vynuceno: boolean) => void = zapisDoPrehledu,
): void {
  const ohlasene = new Set<string>();
  dokument.addEventListener("securitypolicyviolation", (e) => {
    const popis = popisPoruseniCsp(e);
    if (!popis || ohlasene.has(popis) || ohlasene.size >= 20) return;
    ohlasene.add(popis);
    zapis(popis, e.disposition === "enforce");
  });
}

function zapisDoPrehledu(popis: string, vynuceno: boolean): void {
  void import("./errorLog")
    .then(({ logError }) => logError({ code: "ui.csp", error: popis, source: window.location.pathname.slice(0, 80), context: { vynuceno } }))
    .catch(() => undefined);
}
