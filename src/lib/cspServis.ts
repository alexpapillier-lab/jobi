/**
 * Content-Security-Policy webové verze (`/servis`).
 *
 * Sdílí ji build (vite.config.web.ts → `_headers` pro Cloudflare Pages) a E2E
 * test (e2e/csp.spec.ts), aby test hlídal přesně tu politiku, která se nasadí.
 *
 * Na Cloudflare Pages jde jako vynucená `Content-Security-Policy`
 * (CSP_HLAVICKA_PRODUKCE). Vývojový server (E2E) ji posílá jen jako
 * Report-Only: Vite tam vkládá inline preambuli React Refresh, kterou by
 * vynucená politika zablokovala – E2E proto porušení hlídá v konzoli
 * (e2e/csp.spec.ts). Návrat k pouhému hlášení = vrátit konstantu na
 * `Content-Security-Policy-Report-Only`.
 *
 * Co web načítá a proč je to povolené:
 *  - skripty: jen vlastní soubory + inline skripty podle hashe (záchranný
 *    skript v index.html, měřicí skript a skript editoru šablon JobiDocs,
 *    které běží v iframu se `srcdoc` a dědí politiku stránky),
 *  - styly: vlastní + inline (React nastavuje `style` atributy, šablony
 *    dokladů mají `<style>`), písmo Inter z Google Fonts pro doklady,
 *  - spojení: Supabase (REST, Auth, Storage, edge funkce, Realtime přes wss)
 *    a veřejné API api.appjobi.com (zkouška ceníku v Nastavení → API),
 *  - obrázky: vlastní, data:/blob: (QR, náhledy fotek) a jakékoli https –
 *    avatar v profilu i logo a razítko v šabloně dokladu můžou být odkaz na
 *    cizí web. Obrázek token nevynese o nic snáz než navigace, kterou CSP
 *    stejně neomezuje; podstatné je connect-src a script-src,
 *  - rámy: vlastní a blob: (náhled faktury), `srcdoc` politika nepočítá,
 *  - nic jiného: žádné pluginy, `<base>`, odesílání formulářů jinam ani
 *    vkládání /servis do cizích stránek.
 *
 * Stripe se dnes nevolá (předplatné jde fakturou); přesměrování na platební
 * bránu je navigace, kterou CSP neomezuje. Přihlášení přes Apple je taky
 * navigace (Supabase → Apple → zpět), takže nic dalšího nepotřebuje.
 */

export const VEREJNE_API_ORIGIN = "https://api.appjobi.com";

/** Název hlavičky v `_headers` pro Cloudflare Pages: politika se vynucuje. */
export const CSP_HLAVICKA_PRODUKCE = "Content-Security-Policy";

export type CspVolby = {
  /** VITE_SUPABASE_URL z buildu. Bez něj se povolí jakýkoli projekt *.supabase.co. */
  supabaseUrl?: string | null;
  /** Hashe povolených inline skriptů ve tvaru `sha256-…` (bez uvozovek). */
  hasheSkriptu: readonly string[];
  /** Vývojový server Vite: navíc websocket pro HMR. */
  dev?: boolean;
};

function origin(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export function sestavCspServis(v: CspVolby): string {
  const supa = origin(v.supabaseUrl) ?? "https://*.supabase.co";
  const supaWs = supa.replace(/^http/, "ws");
  const hashe = [...new Set(v.hasheSkriptu)].map((h) => `'${h}'`);

  const direktivy: Array<[string, string[]]> = [
    ["default-src", ["'self'"]],
    ["script-src", ["'self'", ...hashe]],
    ["style-src", ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"]],
    ["font-src", ["'self'", "data:", "https://fonts.gstatic.com"]],
    ["img-src", ["'self'", "data:", "blob:", "https:"]],
    ["media-src", ["'self'", "blob:", supa]],
    ["connect-src", ["'self'", supa, supaWs, VEREJNE_API_ORIGIN, ...(v.dev ? ["ws:", "wss:"] : [])]],
    ["frame-src", ["'self'", "blob:"]],
    ["worker-src", ["'self'", "blob:"]],
    ["manifest-src", ["'self'"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'none'"]],
    ["form-action", ["'self'"]],
    ["frame-ancestors", ["'self'"]],
  ];
  return direktivy.map(([k, hodnoty]) => `${k} ${hodnoty.join(" ")}`).join("; ");
}

/** Inline `<script>` bez `src` v HTML (jen obsah). */
export function inlineSkripty(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(m[1])) continue;
    if (m[2].length === 0) continue;
    out.push(m[2]);
  }
  return out;
}
