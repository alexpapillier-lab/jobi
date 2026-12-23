/**
 * Webový editor šablon nad databází v paměti – jen pro testy.
 *
 * Vykreslí tentýž editor, jaký se otevírá z Nastavení → Šablony dokumentů
 * (ObsahEditoru + úložiště z lib/sablonyDokumentuWeb), ale místo Supabase má
 * pod sebou jeden řádek v paměti. Testy tak projdou celou cestu od kliknutí
 * po uložení bez přihlášení a bez sítě, a jdou pustit i tam, kde žádný
 * backend není. Do produkčního buildu se soubor nedostane (Vite staví jen
 * `index.html` v kořeni).
 *
 * Adresa: /e2e/dokumenty/editor.html
 *   ?cteni=1  – uživatel bez oprávnění Dokumenty
 *
 * Pro testy: window.__db.radek (uložený řádek nebo null), window.__db.zapisOdjinud()
 * (někdo jiný mezitím uložil), window.__db.zavreno (počet zavření editoru).
 */
import "../../src/index.css";
import { createRoot } from "react-dom/client";
import { DocumentsStorageContext } from "../../jobidocs/src/storage/context";
import { ObsahEditoru } from "../../src/pages/Settings/EditorSablonWeb";
import { vytvorWeboveUloziste, type DotazDb, type KlientSablon, type VysledekDb } from "../../src/lib/sablonyDokumentuWeb";

const SERVIS = "00000000-0000-4000-8000-00000000e2e0";
type Radek = { service_id: string; config: Record<string, unknown>; version: number; updated_at: string };
const kopie = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

const db = {
  radek: null as Radek | null,
  zavreno: 0,
  tisku: 0,
  hlasky: [] as string[],
  zapisOdjinud() {
    const ted = new Date().toISOString();
    db.radek = db.radek ? { ...db.radek, version: db.radek.version + 1, updated_at: ted } : { service_id: SERVIS, config: {}, version: 1, updated_at: ted };
  },
};
(window as unknown as { __db: typeof db }).__db = db;

function dotaz(op: "select" | "update" | "insert", data?: Record<string, unknown>): DotazDb {
  const filtry: [string, unknown][] = [];
  let vratit = op === "select";
  const proved = (): VysledekDb => {
    const sedi = (r: Radek | null): r is Radek => !!r && filtry.every(([k, v]) => (r as unknown as Record<string, unknown>)[k] === v);
    if (op === "select") return { data: sedi(db.radek) ? [kopie(db.radek)] : [], error: null };
    if (op === "update") {
      if (!sedi(db.radek)) return { data: vratit ? [] : null, error: null };
      db.radek = { ...db.radek, ...kopie(data!), version: db.radek.version + 1, updated_at: new Date().toISOString() } as Radek;
      return { data: vratit ? [kopie(db.radek)] : null, error: null };
    }
    if (db.radek) return { data: null, error: { message: "duplicate key value", code: "23505" } };
    db.radek = { service_id: String(data!.service_id), config: kopie(data!.config as Record<string, unknown>), version: 1, updated_at: new Date().toISOString() };
    return { data: vratit ? [kopie(db.radek)] : null, error: null };
  };
  const q: DotazDb = {
    select() {
      vratit = true;
      return q;
    },
    eq(k: string, v: unknown) {
      filtry.push([k, v]);
      return q;
    },
    maybeSingle: () => Promise.resolve(proved()).then((r) => ({ data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error })),
    then<A = VysledekDb, B = never>(ok?: ((v: VysledekDb) => A | PromiseLike<A>) | null, chyba?: ((e: unknown) => B | PromiseLike<B>) | null) {
      return Promise.resolve(proved()).then(ok, chyba);
    },
  };
  return q;
}

const klient: KlientSablon = {
  from: () => ({ select: () => dotaz("select"), update: (z) => dotaz("update", z), insert: (r) => dotaz("insert", r) }),
  storage: { from: () => ({ upload: async () => ({ error: null }), getPublicUrl: (cesta) => ({ data: { publicUrl: `https://example.cz/${cesta}` } }) }) },
};

const smiMenit = !new URLSearchParams(location.search).has("cteni");
const FIRMA = { name: "Ukázkový servis Praha", ico: "12345678", addressStreet: "Ukázková 12", addressCity: "Praha 1", addressZip: "110 00" };

const uloziste = vytvorWeboveUloziste({
  klient,
  services: [{ service_id: SERVIS, service_name: "Ukázkový servis Praha", role: "" }],
  activeServiceId: SERVIS,
  companyData: () => FIRMA,
  canManage: smiMenit,
  tiskHtml: async () => {
    db.tisku += 1;
  },
  stahnout: () => {},
  hlaska: (text) => {
    db.hlasky.push(text);
  },
});

createRoot(document.getElementById("root")!).render(
  <DocumentsStorageContext.Provider value={uloziste}>
    <ObsahEditoru
      serviceId={SERVIS}
      serviceName="Ukázkový servis Praha"
      canManage={smiMenit}
      onClose={() => {
        db.zavreno += 1;
      }}
    />
  </DocumentsStorageContext.Provider>,
);
