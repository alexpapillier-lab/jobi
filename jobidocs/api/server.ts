/**
 * Lokální API JobiDocs (127.0.0.1:3847).
 *
 * Tisk, export a náhled jdou přes jádro (core/): šablona servisu + data
 * → HTML → PDF v Chromiu → tiskárna / soubor. Editor i Jobi používají
 * stejnou cestu, takže neexistuje „jiný“ tisk než ten, co je vidět v náhledu.
 *
 * v1 endpointy zůstávají kvůli starším verzím Jobi; jejich `variables` se
 * převedou na DocumentData adaptérem.
 */
import Fastify, { type FastifyReply } from "fastify";
import cors from "@fastify/cors";
import path from "path";
import fs from "fs/promises";
import { listPrinters } from "./printers.js";
import { getSettings, ocisteneKopie, pocetKopii, putSettings, setSettingsPath, type ServiceSettings } from "./settings.js";
import { setProfilesPath } from "./profiles.js";
import { setDocumentsConfigPath } from "./documentsConfig.js";
import { printPdf } from "./print.js";
import { loadDocuments, saveDocuments, type SupabaseAuth } from "./documentsStore.js";
import { loadRecent } from "./recent.js";
import { HistorieTisku } from "./printHistory.js";
import { cisloUlohy, platneCisloUlohy, stavTiskoveUlohy, type SpusteniPrikazu } from "./printJob.js";
import {
  DOC_TYPES,
  renderDocument,
  sampleData,
  serviceFromCompanyData,
  templateFor,
  variablesToDocumentData,
  normalizeDocuments,
  type DocType,
  type DocumentData,
  type DocumentsV2,
  type SampleKind,
} from "../core/index.js";

const PORT = 3847;
const HOST = "127.0.0.1";

/**
 * Kdo smí na místní API JobiDocs.
 *
 * Server poslouchá na 127.0.0.1, jenže to před prohlížečem nechrání: každá
 * stránka, kterou má uživatel otevřenou, umí poslat POST na localhost. Bez
 * téhle kontroly by cizí web mohl podstrčit vlastní Supabase kontext nebo
 * nechat JobiDocs zapsat PDF kamkoli na disk. Prohlížeč u takového požadavku
 * vždycky pošle hlavičku `Origin`, takže stačí odmítnout všechny cizí původy;
 * Jobi (Tauri webview i vývojový server) a volání bez prohlížeče projdou.
 */
export function povolenyPuvod(origin: string | undefined): boolean {
  if (!origin) return true; // nativní klient nebo curl – prohlížeč Origin vždy pošle
  if (origin.startsWith("tauri://") || origin.startsWith("jobi://")) return true;
  try {
    const u = new URL(origin);
    // Windows verze Tauri hlásí `http://tauri.localhost`, macOS `tauri://localhost`.
    return (
      u.hostname === "localhost" ||
      u.hostname.endsWith(".localhost") ||
      u.hostname === "127.0.0.1" ||
      u.hostname === "[::1]" ||
      u.hostname === "::1"
    );
  } catch {
    return false;
  }
}

/**
 * Původ `null` posílá naše okno z `file://` – ale i cizí stránka
 * ze sandboxovaného iframu. Takový požadavek se pouští jen s klíčem okna.
 */
export function puvodPotrebujeKlic(origin: string | undefined): boolean {
  return origin === "null" || (typeof origin === "string" && origin.startsWith("file://"));
}

/**
 * Kam se smí exportovat PDF.
 *
 * `target_path` chodí zvenčí a `fs.writeFile` by ho poslechl doslova – včetně
 * cesty do systémových složek nebo do složky, ze které se něco spouští.
 * Povolený je domovský adresář uživatele (tam Jobi ukládá do Stažených) a
 * dočasná složka (tam píšou testy), vždy jen soubor `.pdf`.
 */
export function bezpecnaCestaExportu(target: string): boolean {
  if (!path.isAbsolute(target)) return false;
  const cil = path.resolve(target);
  if (!cil.toLowerCase().endsWith(".pdf")) return false;
  // Zakázané jsou systémové složky, ne všechno kromě domovské: uživatel si
  // v nativním dialogu běžně vybere externí disk, síťový svazek nebo na
  // Windows jiný oddíl, a takový export musí projít.
  const zakazane = [
    "/System", "/Library", "/usr", "/bin", "/sbin", "/etc", "/var/db", "/Applications",
    "C:\\Windows", "C:\\Program Files", "C:\\Program Files (x86)",
  ];
  const porovnani = process.platform === "win32" ? cil.toLowerCase() : cil;
  return !zakazane.some((d) => {
    const koren = process.platform === "win32" ? d.toLowerCase() : d;
    return porovnani === koren || porovnani.startsWith(koren + path.sep);
  });
}

const CHYBA_CESTY = "target_path musí být .pdf mimo systémové složky";

const PDF_TIMEOUT_MS = 60000;

type ActivityEntry = { ts: string; action: "print" | "export"; status: "ok" | "error" | "pending"; detail?: string };
const activityLog: ActivityEntry[] = [];
const MAX_ACTIVITY = 50;

type ServiceEntry = { service_id: string; service_name: string; role: string };
type Rec = Record<string, unknown>;
type JobiDocsLogoColors = { background: string; jInner: string; foreground: string };

const jobiContext: {
  services: ServiceEntry[];
  activeServiceId: string | null;
  documentsConfig?: Rec | null;
  companyData?: Rec | null;
  jobidocsLogo?: JobiDocsLogoColors | null;
  canManageDocuments?: boolean;
} = {
  services: [],
  activeServiceId: null,
  documentsConfig: null,
  companyData: null,
  jobidocsLogo: null,
  canManageDocuments: true,
};

/** Přihlášení z Jobi – jen pro zápis/čtení šablon v Supabase. Nikdy se nevrací v GET /v1/context. */
let supabaseAuth: SupabaseAuth | null = null;

/**
 * Zapíše řádek do přehledu aktivit. Výsledek (ok / error) PŘEPÍŠE nejstarší
 * rozpracovaný řádek téže akce – dřív k němu přibyl druhý řádek a „zpracovává
 * se…“ v přehledu zůstalo viset navždy.
 */
function pushActivity(action: "print" | "export", status: "ok" | "error" | "pending", detail?: string): ActivityEntry {
  if (status !== "pending") {
    for (let i = activityLog.length - 1; i >= 0; i--) {
      const e = activityLog[i];
      if (e.action === action && e.status === "pending") {
        e.status = status;
        e.detail = detail;
        e.ts = new Date().toISOString();
        return e;
      }
    }
  }
  const entry: ActivityEntry = { ts: new Date().toISOString(), action, status, detail };
  activityLog.unshift(entry);
  if (activityLog.length > MAX_ACTIVITY) activityLog.pop();
  return entry;
}

/** Rozpracovaný řádek aktivity patřící k požadavku – uzavře ho onResponse. */
const aktivitaPozadavku = new WeakMap<object, ActivityEntry>();

type PrinterInfo = { name: string; status: string; available: boolean };

export type StartOptions = {
  htmlToPdf?: (html: string) => Promise<Buffer>;
  /**
   * Jednorázový klíč, kterým se hlásí okno JobiDocs.
   *
   * Okno se v zabalené aplikaci načítá z `file://`, takže posílá `Origin: null`
   * – a to samé posílá **libovolná stránka ze sandboxovaného iframu**. Kontrola
   * původu proto sama o sobě nestačí: pro požadavky bez našeho původu se
   * vyžaduje tenhle klíč, který hlavní proces předá jen svému oknu.
   */
  klicOkna?: string;
  /** Nativní tisk pro platformy bez CUPS (Windows). Bez něj se použije lp. */
  printPdfNative?: (pdf: Buffer, printerName?: string, copies?: number) => Promise<string>;
  /** Náhrada systémových příkazů (lpstat) v testech. */
  spustPrikaz?: SpusteniPrikazu;
  listPrintersNative?: () => Promise<PrinterInfo[]>;
  appVersion?: string;
};

function isDocType(v: unknown): v is DocType {
  return typeof v === "string" && (DOC_TYPES as string[]).includes(v);
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([
    p.finally(() => clearTimeout(t)),
    new Promise<never>((_, reject) => {
      t = setTimeout(() => reject(new Error(label)), ms);
    }),
  ]);
}

/**
 * Hlavičkový papír pod každou stranu obsahu.
 *
 * Když se nepodaří načíst, dokument se vytiskne bez něj – zastavit kvůli
 * tomu tisk by servisu bránilo v práci. Nesmí to ale proběhnout mlčky:
 * papír bez hlavičky vypadá jako platný doklad, takže důvod jde přes `warn`
 * do logu i do Aktivit, kde ho uživatel uvidí.
 */
async function mergeLetterhead(content: Buffer, letterheadUrl: string | undefined, warn: (msg: string) => void): Promise<Buffer> {
  if (!letterheadUrl || !letterheadUrl.trim()) return content;
  let letterhead: Buffer | null = null;
  try {
    if (letterheadUrl.startsWith("data:application/pdf;base64,")) {
      letterhead = Buffer.from(letterheadUrl.replace(/^data:application\/pdf;base64,/, ""), "base64");
    } else if (/^https?:\/\//.test(letterheadUrl)) {
      const res = await fetch(letterheadUrl);
      if (!res.ok) {
        warn(`Hlavičkový papír se nepodařilo stáhnout (HTTP ${res.status}); dokument je bez něj.`);
        return content;
      }
      letterhead = Buffer.from(await res.arrayBuffer());
    } else {
      warn("Hlavičkový papír má neznámý formát odkazu; dokument je bez něj.");
      return content;
    }
    if (!letterhead) return content;
    const { PDFDocument } = await import("pdf-lib");
    const lh = await PDFDocument.load(letterhead);
    const doc = await PDFDocument.load(content);
    if (lh.getPageCount() === 0 || doc.getPageCount() === 0) {
      warn("Hlavičkový papír neobsahuje žádnou stranu; dokument je bez něj.");
      return content;
    }
    return await drawOver(lh, doc);
  } catch (err) {
    warn(`Hlavičkový papír se nepodařilo použít: ${err instanceof Error ? err.message : String(err)}`);
    return content;
  }
}

type PdfDoc = Awaited<ReturnType<typeof import("pdf-lib").PDFDocument.create>>;

async function drawOver(lh: PdfDoc, doc: PdfDoc): Promise<Buffer> {
  const { PDFDocument } = await import("pdf-lib");
  const out = await PDFDocument.create();
  const embedded = await out.embedPdf(doc, doc.getPageIndices());
  for (let i = 0; i < doc.getPageCount(); i++) {
    const [bg] = await out.copyPages(lh, [Math.min(i, lh.getPageCount() - 1)]);
    const page = out.addPage(bg);
    const emb = embedded[i];
    if (emb) page.drawPage(emb, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
  }
  return Buffer.from(await out.save());
}

function normalizeData(raw: unknown): DocumentData {
  const d = (raw && typeof raw === "object" ? raw : {}) as Partial<DocumentData>;
  return { ...d, service: { ...(d.service ?? {}) } };
}

export async function startApiServer(port: number = PORT, userDataPath?: string, options?: StartOptions) {
  const htmlToPdf = options?.htmlToPdf;
  const printPdfFn = options?.printPdfNative ?? printPdf;
  const listPrintersFn = options?.listPrintersNative ?? listPrinters;
  const appVersion = options?.appVersion ?? "dev";
  const fastify = Fastify({ logger: true, bodyLimit: 50 * 1024 * 1024 });

  const klicOkna = options?.klicOkna ?? "";

  fastify.addHook("onRequest", async (request, reply) => {
    const p = request.url?.split("?")[0] ?? "";
    const origin = request.headers.origin;
    const klic = request.headers["x-jobi-klic"];
    const klicSedi = !!klicOkna && typeof klic === "string" && klic === klicOkna;
    // Origin `null` (naše okno z file://, ale i cizí sandboxovaný iframe)
    // projde jen s klíčem okna. Bez klíče (vývoj, testy) se chová jako dřív.
    const puvodOk = puvodPotrebujeKlic(origin) && klicOkna
      ? klicSedi
      : povolenyPuvod(origin) || klicSedi;
    if (!puvodOk) {
      reply.status(403).send({ error: "JobiDocs přijímá požadavky jen z aplikace Jobi." });
      return reply;
    }
    if (request.method !== "POST") return;
    if (p === "/v1/print" || p === "/v1/print-document" || p === "/v2/print") aktivitaPozadavku.set(request, pushActivity("print", "pending", "zpracovává se…"));
    else if (p === "/v1/export" || p === "/v1/export-document" || p === "/v2/export") aktivitaPozadavku.set(request, pushActivity("export", "pending", "zpracovává se…"));
  });

  // Požadavek, který skončil dřív, než zapsal výsledek (neplatný vstup,
  // přerušené spojení), nesmí nechat v přehledu „zpracovává se…“.
  const uzavriAktivitu = (request: object, statusCode: number) => {
    const e = aktivitaPozadavku.get(request);
    if (!e || e.status !== "pending") return;
    e.status = statusCode < 400 ? "ok" : "error";
    e.detail = statusCode < 400 ? undefined : `požadavek odmítnut (${statusCode})`;
  };
  fastify.addHook("onResponse", async (request, reply) => uzavriAktivitu(request, reply.statusCode));
  fastify.addHook("onRequestAbort", async (request) => uzavriAktivitu(request, 499));

  // Stejná hranice i pro CORS: cizí stránka nesmí odpověď ani přečíst.
  await fastify.register(cors, {
    origin: (origin, cb) => cb(null, povolenyPuvod(origin ?? undefined)),
    allowedHeaders: ["content-type", "x-jobi-klic"],
  });

  const baseDir = userDataPath || path.join(process.cwd(), ".jobidocs-data");
  setSettingsPath(baseDir);
  setProfilesPath(baseDir);
  setDocumentsConfigPath(baseDir);

  // Poslední kontext z Jobi přežije restart JobiDocs. Jobi ho posílá z webview,
  // které macOS na pozadí uspává, takže po restartu by JobiDocs mohl dlouho
  // čekat na první PUT.
  //
  // Přihlášení (přístupový token) se na disk NEUKLÁDÁ – dřív leželo v tomhle
  // souboru v čitelné podobě. Jobi ho pošle znovu do pár vteřin po startu;
  // do té doby se šablony berou z uloženého kontextu. Soubor ze starší verze,
  // který token ještě obsahuje, se při startu přepíše bez něj.
  const contextPath = path.join(baseDir, "last-context.json");
  const zapisKontext = () =>
    fs.mkdir(baseDir, { recursive: true })
      .then(() => fs.writeFile(contextPath, JSON.stringify({ context: jobiContext, savedAt: new Date().toISOString() }), { encoding: "utf-8", mode: 0o600 }))
      .then(() => fs.chmod(contextPath, 0o600).catch(() => {}));
  try {
    const raw = JSON.parse(await fs.readFile(contextPath, "utf-8")) as { context?: typeof jobiContext; auth?: unknown; savedAt?: string };
    if (raw?.context && Array.isArray(raw.context.services)) {
      Object.assign(jobiContext, raw.context);
      fastify.log.info("[context] obnoven z disku (%s)", raw.savedAt ?? "?");
    }
    if (raw && "auth" in raw) await zapisKontext().catch((e) => fastify.log.warn({ err: e }, "[context] přepsání starého souboru selhalo"));
  } catch {
    // první spuštění nebo poškozený soubor – počkáme na Jobi
  }
  let contextSaveTimer: ReturnType<typeof setTimeout> | null = null;
  function persistContext() {
    if (contextSaveTimer) clearTimeout(contextSaveTimer);
    contextSaveTimer = setTimeout(() => {
      zapisKontext().catch((e) => fastify.log.warn({ err: e }, "[context] uložení selhalo"));
    }, 1000);
  }

  // -------------------------------------------------------------------------
  // Společná cesta: šablona + data → HTML → PDF
  // -------------------------------------------------------------------------

  type RenderRequest = {
    serviceId: string;
    docType: DocType;
    data?: DocumentData;
    sample?: SampleKind;
    /** Neuložený návrh z editoru – náhled má odpovídat tomu, co uživatel právě vidí. */
    documents?: DocumentsV2;
    mode?: "print" | "editor";
    showPlaceholders?: boolean;
  };

  async function resolveDocuments(serviceId: string, override?: DocumentsV2) {
    if (override) return { documents: normalizeDocuments(override), source: "draft" as const };
    const loaded = await loadDocuments(serviceId, supabaseAuth, kontextSablon(serviceId));
    return { documents: loaded.documents, source: loaded.source };
  }

  // Šablony a údaje firmy v kontextu patří servisu, který je v Jobi právě
  // aktivní. Jako záloha se smějí použít jen pro něj – jinému servisu by se
  // jinak vytiskl doklad s cizí šablonou, logem a údaji firmy.
  function kontextSablon(serviceId: string): Rec | null {
    return serviceId === jobiContext.activeServiceId ? jobiContext.documentsConfig ?? null : null;
  }
  function kontextFirmy(serviceId: string) {
    return serviceFromCompanyData(serviceId === jobiContext.activeServiceId ? jobiContext.companyData : null);
  }

  /** Varování, které samo o sobě tisk nezastaví, ale uživatel o něm musí vědět. */
  function warnUser(action: "print" | "export", msg: string) {
    fastify.log.warn(msg);
    pushActivity(action, "error", msg);
  }

  function buildHtmlFrom(documents: DocumentsV2, req: RenderRequest): string {
    const template = templateFor(documents, req.docType);
    const contextService = kontextFirmy(req.serviceId);
    let data: DocumentData;
    if (req.sample) {
      data = sampleData(req.docType, req.sample, contextService);
    } else {
      data = normalizeData(req.data);
      data.service = { ...contextService, ...Object.fromEntries(Object.entries(data.service).filter(([, v]) => v != null && v !== "")) };
    }
    return renderDocument({ template, data, brand: documents.brand, theme: documents.theme, options: { mode: req.mode ?? "print", showPlaceholders: req.showPlaceholders } });
  }

  async function buildHtml(req: RenderRequest): Promise<string> {
    const { documents } = await resolveDocuments(req.serviceId, req.documents);
    return buildHtmlFrom(documents, req);
  }

  /**
   * Šablona se načítá jen jednou. Dřív se `resolveDocuments` volalo tady
   * i uvnitř `buildHtml`, takže každý tisk sahal do Supabase dvakrát – a mezi
   * oběma čteními se šablona mohla změnit, takže hlavičkový papír patřil
   * k jiné verzi než obsah.
   */
  async function buildPdf(req: RenderRequest, action: "print" | "export" = "print"): Promise<Buffer> {
    if (!htmlToPdf) throw Object.assign(new Error("PDF rendering requires JobiDocs (Electron)"), { statusCode: 503 });
    const { documents } = await resolveDocuments(req.serviceId, req.documents);
    const html = buildHtmlFrom(documents, { ...req, mode: "print", showPlaceholders: false });
    const pdf = await withTimeout(htmlToPdf(html), PDF_TIMEOUT_MS, "PDF render timeout");
    return mergeLetterhead(pdf, documents.brand.letterheadPdfUrl, (m) => warnUser(action, m));
  }

  /**
   * `copies` z požadavku má přednost; jinak platí, co si servis na tomhle
   * počítači nastavil pro daný typ dokladu (Tiskárna → Počet kopií).
   */
  async function printBuffer(serviceId: string, pdf: Buffer, explicitPrinter?: string, docType?: string, explicitCopies?: unknown): Promise<{ printer: string; jobId: string; copies: number }> {
    const nastaveni = await getSettings(serviceId);
    const printer = explicitPrinter || nastaveni.preferred_printer_name;
    const copies = explicitCopies != null ? pocetKopii(explicitCopies) : pocetKopii(docType ? nastaveni.copies?.[docType] : undefined);
    const jobId = copies > 1 ? await printPdfFn(pdf, printer, copies) : await printPdfFn(pdf, printer);
    return { printer: printer ?? "default", jobId, copies };
  }

  function sendError(reply: FastifyReply, err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = (err as { statusCode?: number })?.statusCode ?? (msg === "PDF render timeout" ? 504 : 500);
    fastify.log.error(err);
    // Typ odpovědi se musí přepnout zpátky na JSON.
    //
    // Cesty /v2/pdf a /v1/render-pdf si nastaví `application/pdf` (a /v2/html
    // `text/html`) ještě předtím, než se dokument sestaví. Když sestavení
    // selže, Fastify pod tímhle typem odmítne poslat objekt s chybou
    // (FST_ERR_REP_INVALID_PAYLOAD_TYPE) a odpověď nahradí vlastní hláškou
    // s kódem 500. Skutečný důvod se tak k Jobi vůbec nedostal: místo
    // „PDF rendering requires JobiDocs“ s kódem 503, ze kterého Jobi skládá
    // radu „spusťte JobiDocs“, uživatel viděl „Attempted to send payload of
    // invalid type 'object'“.
    return reply.type("application/json; charset=utf-8").status(status).send({ error: msg || "Failed" });
  }

  // -------------------------------------------------------------------------
  // Základ
  // -------------------------------------------------------------------------

  fastify.get("/v1/health", async () => ({ ok: true, app: "jobidocs", version: appVersion, api: 2 }));
  fastify.get("/v1/activity", async () => ({ entries: [...activityLog] }));
  fastify.get("/v1/context", async () => jobiContext);

  fastify.put<{
    Body: {
      services?: ServiceEntry[];
      activeServiceId?: string | null;
      documentsConfig?: Rec | null;
      companyData?: Rec | null;
      jobidocsLogo?: JobiDocsLogoColors | null;
      canManageDocuments?: boolean;
      supabaseUrl?: string;
      supabaseAnonKey?: string;
      supabaseAccessToken?: string | null;
    };
  }>("/v1/context", async (req) => {
    const body = req.body || {};
    if (Array.isArray(body.services)) jobiContext.services = body.services;
    if (body.activeServiceId !== undefined) jobiContext.activeServiceId = body.activeServiceId ?? null;
    if (body.documentsConfig !== undefined) jobiContext.documentsConfig = body.documentsConfig ?? null;
    if (body.companyData !== undefined) jobiContext.companyData = body.companyData ?? null;
    if (body.jobidocsLogo !== undefined) jobiContext.jobidocsLogo = body.jobidocsLogo ?? null;
    if (body.canManageDocuments !== undefined) jobiContext.canManageDocuments = body.canManageDocuments;
    if (typeof body.supabaseUrl === "string" && typeof body.supabaseAnonKey === "string" && body.supabaseUrl && body.supabaseAnonKey) {
      supabaseAuth = { supabaseUrl: body.supabaseUrl, supabaseAnonKey: body.supabaseAnonKey, supabaseAccessToken: body.supabaseAccessToken ?? null };
    } else if (body.supabaseUrl !== undefined || body.supabaseAnonKey !== undefined) {
      supabaseAuth = null;
    }
    persistContext();
    return jobiContext;
  });

  fastify.get("/v1/printers", async () => ({ printers: await listPrintersFn() }));

  fastify.get<{ Querystring: { service_id: string } }>("/v1/settings", async (req, reply) => {
    const serviceId = req.query?.service_id;
    if (!serviceId) return reply.status(400).send({ error: "service_id required" });
    return getSettings(serviceId);
  });

  fastify.put<{ Querystring: { service_id: string }; Body: { preferred_printer_name?: string; copies?: unknown } }>("/v1/settings", async (req, reply) => {
    const serviceId = req.query?.service_id;
    if (!serviceId) return reply.status(400).send({ error: "service_id required" });
    // Mění se jen to, co v požadavku je: uložení kopií nesmí smazat tiskárnu
    // a naopak. Starší okno JobiDocs posílá jen tiskárnu.
    const telo = (req.body ?? {}) as Record<string, unknown>;
    const zmena: Partial<ServiceSettings> = {};
    if ("preferred_printer_name" in telo) zmena.preferred_printer_name = typeof telo.preferred_printer_name === "string" ? telo.preferred_printer_name : undefined;
    if ("copies" in telo) zmena.copies = ocisteneKopie(telo.copies);
    return putSettings(serviceId, zmena);
  });

  // Starší Jobi si přes /v1/profiles doplňovalo šablonu pro tisk z prohlížeče. Už není co doplňovat.
  fastify.get("/v1/profiles", async () => ({ profile_json: null, version: 0 }));

  // -------------------------------------------------------------------------
  // v2: šablony
  // -------------------------------------------------------------------------

  fastify.get<{ Querystring: { service_id: string } }>("/v2/documents", async (req, reply) => {
    const serviceId = req.query?.service_id;
    if (!serviceId) return reply.status(400).send({ error: "service_id required" });
    const loaded = await loadDocuments(serviceId, supabaseAuth, kontextSablon(serviceId));
    return { ...loaded, canManage: jobiContext.canManageDocuments !== false, online: !!supabaseAuth?.supabaseAccessToken };
  });

  fastify.put<{ Querystring: { service_id: string }; Body: { documents: DocumentsV2; ifVersion?: number } }>("/v2/documents", async (req, reply) => {
    const serviceId = req.query?.service_id;
    if (!serviceId) return reply.status(400).send({ error: "service_id required" });
    if (jobiContext.canManageDocuments === false) return reply.status(403).send({ error: "Nemáte oprávnění měnit nastavení dokumentů." });
    const docs = req.body?.documents;
    if (!docs || typeof docs !== "object") return reply.status(400).send({ error: "documents required" });
    const result = await saveDocuments(serviceId, docs, req.body?.ifVersion, supabaseAuth);
    if (!result.ok && "conflict" in result && result.conflict) return reply.status(409).send({ error: "Šablonu mezitím změnil někdo jiný.", version: result.version, updated_at: result.updated_at });
    if (!result.ok) return reply.status(500).send({ error: (result as { error: string }).error });
    return result;
  });

  // Poslední skutečné zakázky / reklamace / faktury pro náhled v editoru.
  fastify.get<{ Querystring: { service_id: string; doc_type: string } }>("/v2/recent", async (req, reply) => {
    const serviceId = req.query?.service_id;
    if (!serviceId) return reply.status(400).send({ error: "service_id required" });
    if (!isDocType(req.query?.doc_type)) return reply.status(400).send({ error: "doc_type invalid" });
    if (!supabaseAuth?.supabaseAccessToken) return { items: [], online: false };
    const items = await loadRecent(serviceId, req.query.doc_type, kontextFirmy(serviceId), supabaseAuth);
    return { items, online: true };
  });

  // -------------------------------------------------------------------------
  // v2: náhled, PDF, tisk, export
  // -------------------------------------------------------------------------

  type V2Body = {
    service_id?: string;
    doc_type?: string;
    data?: DocumentData;
    sample?: SampleKind;
    documents?: DocumentsV2;
    mode?: "print" | "editor";
    show_placeholders?: boolean;
    printer?: string;
    /** Počet kopií (1–10). Bez něj platí nastavení servisu pro typ dokladu. */
    copies?: number;
    target_path?: string;
  };

  function parseV2(body: V2Body | undefined, reply: FastifyReply): RenderRequest | null {
    const serviceId = body?.service_id || jobiContext.activeServiceId || "";
    if (!serviceId) {
      reply.status(400).send({ error: "service_id required" });
      return null;
    }
    if (!isDocType(body?.doc_type)) {
      reply.status(400).send({ error: `doc_type must be one of ${DOC_TYPES.join(", ")}` });
      return null;
    }
    return {
      serviceId,
      docType: body!.doc_type as DocType,
      data: body?.data,
      sample: body?.sample,
      documents: body?.documents,
      mode: body?.mode,
      showPlaceholders: body?.show_placeholders,
    };
  }

  fastify.post<{ Body: V2Body }>("/v2/html", async (req, reply) => {
    const r = parseV2(req.body, reply);
    if (!r) return;
    try {
      return reply.type("text/html; charset=utf-8").send(await buildHtml(r));
    } catch (err) {
      return sendError(reply, err);
    }
  });

  fastify.post<{ Body: V2Body }>("/v2/pdf", async (req, reply) => {
    const r = parseV2(req.body, reply);
    if (!r) return;
    try {
      return reply.type("application/pdf").send(await buildPdf(r));
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // Naposledy tištěné doklady (jen v paměti) a jejich opakování.
  const historieTisku = new HistorieTisku();
  const cisloDokladu = (r: RenderRequest): string | undefined => {
    const n = (r.data as { number?: unknown } | undefined)?.number;
    return typeof n === "string" && n.trim() ? n.trim().slice(0, 60) : undefined;
  };

  fastify.get<{ Querystring: { service_id?: string } }>("/v2/print-history", async (req, reply) => {
    const serviceId = req.query?.service_id || jobiContext.activeServiceId || "";
    if (!serviceId) return reply.status(400).send({ error: "service_id required" });
    return { entries: historieTisku.seznam(serviceId) };
  });

  fastify.post<{ Body: { id?: string; service_id?: string } }>("/v2/reprint", async (req, reply) => {
    const serviceId = req.body?.service_id || jobiContext.activeServiceId || "";
    const id = req.body?.id;
    if (!serviceId || typeof id !== "string") return reply.status(400).send({ error: "id and service_id required" });
    const z = historieTisku.najdi(id, serviceId);
    if (!z) return reply.status(404).send({ error: "Tenhle tisk už v paměti není – vytiskněte doklad znovu z jobi." });
    try {
      // Stejná tiskárna a počet kopií jako napoprvé, ne dnešní nastavení.
      const jobId = z.copies > 1 ? await printPdfFn(z.pdf, z.printer === "default" ? undefined : z.printer, z.copies) : await printPdfFn(z.pdf, z.printer === "default" ? undefined : z.printer);
      historieTisku.oznac(id, true);
      pushActivity("print", "ok", [z.printer, jobId ? `(${jobId})` : "", "znovu"].filter(Boolean).join(" "));
      return { ok: true, status: "queued", job: cisloUlohy(jobId) ?? undefined, printer: z.printer, copies: z.copies };
    } catch (err) {
      const duvod = err instanceof Error ? err.message : String(err);
      historieTisku.oznac(id, false, duvod);
      pushActivity("print", "error", duvod);
      return sendError(reply, err);
    }
  });

  fastify.post<{ Body: V2Body }>("/v2/print", async (req, reply) => {
    const r = parseV2(req.body, reply);
    if (!r) return;
    let pdfKTisku: Buffer | null = null;
    try {
      const pdf = await buildPdf(r);
      pdfKTisku = pdf;
      const { printer, jobId, copies } = await printBuffer(
        r.serviceId,
        pdf,
        req.body?.printer,
        req.body?.doc_type,
        // Zkušební tisk z editoru (posílá rozpracované šablony) je vždy jedna kopie.
        req.body?.copies ?? (req.body?.documents ? 1 : undefined),
      );
      pushActivity("print", "ok", [printer, jobId ? `(${jobId})` : "", copies > 1 ? `${copies}×` : ""].filter(Boolean).join(" "));
      // Zkušební tisk z editoru (rozpracované šablony, ukázková data) se neeviduje.
      if (r.data && !r.documents) historieTisku.pridej({ serviceId: r.serviceId, docType: r.docType, number: cisloDokladu(r), printer, copies, ok: true }, pdf);
      // `job` je číslo úlohy pro dotaz na /v2/print-job; `job_id` zůstává
      // kvůli starším verzím Jobi (celý řádek z příkazu lp).
      return { ok: true, status: "queued", job_id: jobId || undefined, job: cisloUlohy(jobId) ?? undefined, printer, copies };
    } catch (err) {
      pushActivity("print", "error", err instanceof Error ? err.message : String(err));
      // Doklad, který se vykreslil, ale nevytiskl (tiskárna vypnutá, bez
      // papíru), jde po odstranění závady vytisknout znovu rovnou odsud.
      if (pdfKTisku && r.data && !r.documents) {
        const nastaveni = await getSettings(r.serviceId).catch(() => ({}) as ServiceSettings);
        historieTisku.pridej({ serviceId: r.serviceId, docType: r.docType, number: cisloDokladu(r), printer: req.body?.printer || nastaveni.preferred_printer_name || "default", copies: req.body?.copies != null ? pocetKopii(req.body.copies) : pocetKopii(nastaveni.copies?.[r.docType]), ok: false, error: err instanceof Error ? err.message : String(err) }, pdfKTisku);
      }
      return sendError(reply, err);
    }
  });

  // Co se s úlohou stalo po zařazení do fronty: vytištěno, čeká, stojí.
  fastify.get<{ Querystring: { job?: string } }>("/v2/print-job", async (req, reply) => {
    const job = req.query?.job;
    if (!platneCisloUlohy(job)) return reply.status(400).send({ error: "job invalid" });
    return stavTiskoveUlohy(job, options?.spustPrikaz);
  });

  fastify.post<{ Body: V2Body }>("/v2/export", async (req, reply) => {
    const r = parseV2(req.body, reply);
    if (!r) return;
    const target = req.body?.target_path;
    if (!target || typeof target !== "string") return reply.status(400).send({ error: "target_path required" });
    if (!bezpecnaCestaExportu(target)) return reply.status(400).send({ error: CHYBA_CESTY });
    try {
      const pdf = await buildPdf(r, "export");
      await fs.writeFile(target, pdf);
      pushActivity("export", "ok", target);
      return { ok: true, path: target };
    } catch (err) {
      pushActivity("export", "error", err instanceof Error ? err.message : String(err));
      return sendError(reply, err);
    }
  });

  // -------------------------------------------------------------------------
  // v1: kompatibilita se starším Jobi
  // -------------------------------------------------------------------------

  type PrintDocumentBody = {
    doc_type: string;
    service_id: string;
    company_data: Rec;
    sections?: Partial<Record<string, string>>;
    repair_date?: string;
    variables?: Record<string, string>;
    target_path?: string;
  };

  function parseV1(body: PrintDocumentBody | undefined, reply: FastifyReply): RenderRequest | null {
    if (!body?.doc_type || !body.service_id) {
      reply.status(400).send({ error: "doc_type and service_id required" });
      return null;
    }
    if (!isDocType(body.doc_type)) {
      reply.status(400).send({ error: `doc_type must be one of ${DOC_TYPES.join(", ")}` });
      return null;
    }
    const data = variablesToDocumentData(body.variables, body.company_data, body.doc_type);
    if (body.doc_type === "zarucni_list" && body.repair_date && !data.dates?.completed) {
      data.dates = { ...(data.dates ?? {}), completed: body.repair_date };
    }
    return { serviceId: body.service_id, docType: body.doc_type, data };
  }

  fastify.post<{ Body: PrintDocumentBody }>("/v1/print-document", async (req, reply) => {
    const r = parseV1(req.body, reply);
    if (!r) return;
    try {
      const pdf = await buildPdf(r);
      const { printer, jobId } = await printBuffer(r.serviceId, pdf);
      pushActivity("print", "ok", [printer, jobId ? `(${jobId})` : ""].filter(Boolean).join(" "));
      return { ok: true, status: "queued", job_id: jobId || undefined };
    } catch (err) {
      pushActivity("print", "error", err instanceof Error ? err.message : String(err));
      return sendError(reply, err);
    }
  });

  fastify.post<{ Body: PrintDocumentBody }>("/v1/export-document", async (req, reply) => {
    const r = parseV1(req.body, reply);
    if (!r) return;
    const target = req.body?.target_path;
    if (!target || typeof target !== "string") return reply.status(400).send({ error: "target_path required" });
    if (!bezpecnaCestaExportu(target)) return reply.status(400).send({ error: CHYBA_CESTY });
    try {
      const pdf = await buildPdf(r, "export");
      await fs.writeFile(target, pdf);
      pushActivity("export", "ok", target);
      return { ok: true, path: target };
    } catch (err) {
      pushActivity("export", "error", err instanceof Error ? err.message : String(err));
      return sendError(reply, err);
    }
  });

  fastify.post<{ Body: PrintDocumentBody }>("/v1/render-pdf", async (req, reply) => {
    const r = parseV1(req.body, reply);
    if (!r) return;
    try {
      return reply.type("application/pdf").send(await buildPdf(r));
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // Surové HTML → PDF (base64). Používá se pro věci mimo šablony.
  fastify.post<{ Body: { html: string; letterhead_pdf_url?: string } }>("/v1/render", async (req, reply) => {
    if (!htmlToPdf) return reply.status(503).send({ error: "PDF rendering requires JobiDocs (Electron)" });
    const { html, letterhead_pdf_url } = req.body || {};
    if (!html || typeof html !== "string") return reply.status(400).send({ error: "html required" });
    try {
      let pdf = await withTimeout(htmlToPdf(html), PDF_TIMEOUT_MS, "PDF render timeout");
      pdf = await mergeLetterhead(pdf, letterhead_pdf_url, (m) => warnUser("export", m));
      return { pdf_base64: pdf.toString("base64") };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  fastify.post<{ Body: { html: string; printer?: string; service_id?: string } }>("/v1/print", async (req, reply) => {
    if (!htmlToPdf) return reply.status(503).send({ error: "PDF rendering requires JobiDocs (Electron)" });
    const { html, printer: explicitPrinter, service_id } = req.body || {};
    if (!html || typeof html !== "string") return reply.status(400).send({ error: "html required" });
    try {
      const pdf = await withTimeout(htmlToPdf(html), PDF_TIMEOUT_MS, "PDF render timeout");
      const { printer, jobId } = await printBuffer(service_id ?? "", pdf, explicitPrinter);
      pushActivity("print", "ok", [printer, jobId ? `(${jobId})` : ""].filter(Boolean).join(" "));
      return { ok: true, status: "queued", job_id: jobId || undefined };
    } catch (err) {
      pushActivity("print", "error", err instanceof Error ? err.message : String(err));
      return sendError(reply, err);
    }
  });

  fastify.post<{ Body: { html: string; target_path: string; letterhead_pdf_url?: string } }>("/v1/export", async (req, reply) => {
    if (!htmlToPdf) return reply.status(503).send({ error: "PDF rendering requires JobiDocs (Electron)" });
    const { html, target_path, letterhead_pdf_url } = req.body || {};
    if (!html || typeof html !== "string") return reply.status(400).send({ error: "html required" });
    if (!target_path || typeof target_path !== "string") return reply.status(400).send({ error: "target_path required" });
    if (!bezpecnaCestaExportu(target_path)) return reply.status(400).send({ error: CHYBA_CESTY });
    try {
      let pdf = await withTimeout(htmlToPdf(html), PDF_TIMEOUT_MS, "PDF render timeout");
      pdf = await mergeLetterhead(pdf, letterhead_pdf_url, (m) => warnUser("export", m));
      await fs.writeFile(target_path, pdf);
      pushActivity("export", "ok", target_path);
      return { ok: true, path: target_path };
    } catch (err) {
      pushActivity("export", "error", err instanceof Error ? err.message : String(err));
      return sendError(reply, err);
    }
  });

  try {
    await fastify.listen({ port, host: HOST });
    return { fastify, port };
  } catch (err) {
    fastify.log.error(err);
    throw err;
  }
}
