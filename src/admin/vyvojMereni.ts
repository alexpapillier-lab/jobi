/**
 * Diagnostika jen pro vývojový server (v produkčním buildu je
 * `import.meta.env.DEV` false a obsah odpadne):
 *  - `?agregace=0` – klient nevolá serverové agregace a jde původní cestou
 *    (čtení v prohlížeči), aby šlo obě cesty změřit na stejných datech;
 *  - `?mereni=1` – obalí fetch a počítá požadavky na Supabase, bajty těl
 *    odpovědí a čas; výsledek v `window.__mereni` (vynulovat `__mereni.nuluj()`).
 */
const parametry = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;

export const bezAgregaci = (): boolean => import.meta.env.DEV && parametry?.get("agregace") === "0";

type Zaznam = { url: string; bajtu: number; ms: number; stav: number };
if (import.meta.env.DEV && parametry?.get("mereni") === "1") {
  const zaznamy: Zaznam[] = [];
  const puvodni = window.fetch.bind(window);
  window.fetch = async (vstup: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof vstup === "string" ? vstup : vstup instanceof URL ? vstup.href : vstup.url;
    const zacatek = performance.now();
    const odpoved = await puvodni(vstup, init);
    if (/\/(rest|functions)\/v1\//.test(url)) {
      odpoved.clone().arrayBuffer().then((b) => zaznamy.push({ url: url.replace(/^.*\/(rest|functions)\/v1\//, "$1/").split("?")[0], bajtu: b.byteLength, ms: performance.now() - zacatek, stav: odpoved.status }), () => {});
    }
    return odpoved;
  };
  (window as unknown as { __mereni: unknown }).__mereni = {
    zaznamy,
    nuluj: () => { zaznamy.length = 0; },
    souhrn: () => ({ pozadavku: zaznamy.length, kB: Math.round(zaznamy.reduce((a, z) => a + z.bajtu, 0) / 1024), nejdelsiMs: Math.round(Math.max(0, ...zaznamy.map((z) => z.ms))), chyb: zaznamy.filter((z) => z.stav >= 400).length }),
  };
}
