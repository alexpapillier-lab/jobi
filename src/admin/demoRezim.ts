/**
 * Ukázkový režim Owneru (jen vývojový server, `?demo=…` před `#`).
 *
 * Musí být úplně oddělený od ostrých dat: žádná obrazovka nesmí ukázat
 * zákaznická data ani nic změnit. Proto tenhle modul jako první věc
 * v main.tsx přepne `fetch` a `WebSocket` tak, že jakýkoli požadavek na
 * Supabase skončí chybou – i kdyby se ostrý panel omylem vykreslil.
 * V produkčním buildu je `import.meta.env.DEV` false a celé tělo odpadne.
 */
export function jeDemo(): boolean {
  return import.meta.env.DEV && typeof window !== "undefined" && !!new URLSearchParams(window.location.search).get("demo");
}

declare global {
  interface Window { __jobiDemoBlokovano?: string[] }
}

if (import.meta.env.DEV && jeDemo()) {
  const backend = String(import.meta.env.VITE_SUPABASE_URL ?? "").replace(/\/$/, "");
  const zakazane = (url: string) => (!!backend && url.startsWith(backend)) || /\.supabase\.(co|in)\b/.test(url);
  window.__jobiDemoBlokovano = [];
  const puvodniFetch = window.fetch.bind(window);
  window.fetch = (vstup: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof vstup === "string" ? vstup : vstup instanceof URL ? vstup.href : vstup.url;
    if (zakazane(url)) {
      window.__jobiDemoBlokovano!.push(url);
      console.warn("[demo] zablokován požadavek na backend:", url);
      return Promise.reject(new TypeError("Ukázkový režim: požadavky na ostrý backend jsou zablokované."));
    }
    return puvodniFetch(vstup, init);
  };
  const PuvodniWS = window.WebSocket;
  window.WebSocket = class extends PuvodniWS {
    constructor(url: string | URL, protokoly?: string | string[]) {
      if (zakazane(String(url))) { window.__jobiDemoBlokovano!.push(String(url)); throw new Error("Ukázkový režim: realtime na ostrý backend je zablokovaný."); }
      super(url, protokoly);
    }
  } as typeof WebSocket;
}
