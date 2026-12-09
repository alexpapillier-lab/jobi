/**
 * Ostatní služby, které můžou přerušit provoz Jobi – denní kontrola ve workflow
 * supabase-kvoty.yml. Bez nových tajemství: certifikáty a doména jsou veřejné,
 * GitHub se čte přes GITHUB_TOKEN běhu, termíny zadává majitel do proměnné
 * repozitáře JOBI_TERMINY (není tajná, ale nepatří do veřejného kódu).
 *
 * Každá kontrola vrací položku { klic, nazev, hodnota, stav, detail }; stav
 * pozor/problem se v databázi zapíše jako `kvota.<klic>` do error_logs → e-mail.
 * Čisté funkce (stavDnu, stavBuildu, nactiTerminy) testuje src/admin/provoz/kvoty.test.ts.
 */
import tls from "node:tls";

const DEN = 86_400_000;

/** Kolik dní zbývá do expirace → stav. */
export function stavDnu(dni, { pozor = 30, problem = 7 } = {}) {
  if (dni === null || !Number.isFinite(dni)) return "nezname";
  return dni <= problem ? "problem" : dni <= pozor ? "pozor" : "ok";
}

export const dniDo = (iso, ted = new Date()) => Math.floor((new Date(iso).getTime() - ted.getTime()) / DEN);

/**
 * Buildy Cloudflare Pages za kalendářní měsíc. Limit je na celý účet (všechny
 * Pages projekty), tady se počítá jen jobi – proto pozor už od 60 % projekce.
 */
export function stavBuildu(pocet, limit, ted = new Date()) {
  const zacatek = Date.UTC(ted.getUTCFullYear(), ted.getUTCMonth(), 1);
  const konec = Date.UTC(ted.getUTCFullYear(), ted.getUTCMonth() + 1, 1);
  const podil = Math.max(1 / 31, (ted.getTime() - zacatek) / (konec - zacatek));
  const projekce = Math.round(pocet / podil);
  return { projekce, stav: projekce >= limit ? "problem" : projekce >= 0.6 * limit ? "pozor" : "ok" };
}

/**
 * Které větve Cloudflare Pages staví (Branch control → preview). Proměnná repozitáře
 * PAGES_NAHLEDOVE_VETVE: vzory oddělené čárkou, vyloučení s „!“ – stejně jako v Cloudflare,
 * např. „nastaveni-redesign, !snimky/*, !todo/*, !dependabot/*“. `*` = cokoli včetně „/“.
 * Bez proměnné se počítá jen produkční větev main.
 */
export function pravidlaVetvi(text) {
  const vzory = (text ?? "").split(/[,\n]/).map((v) => v.trim()).filter(Boolean);
  const naRegex = (v) => new RegExp(`^${v.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
  return {
    zahrnout: vzory.filter((v) => !v.startsWith("!")).map(naRegex),
    vyloucit: vzory.filter((v) => v.startsWith("!")).map((v) => naRegex(v.slice(1).trim())),
  };
}

/** Postaví Cloudflare Pages build pro push do téhle větve? main vždy (produkce). */
export function stavimeVetev(vetev, pravidla) {
  if (vetev === "main") return true;
  return pravidla.zahrnout.some((r) => r.test(vetev)) && !pravidla.vyloucit.some((r) => r.test(vetev));
}

/** Limit buildů z proměnné PAGES_BUILDY_LIMIT; prázdná/neplatná = výchozí 500 (tarif Free). */
export function limitBuildu(hodnota) {
  const n = Number(typeof hodnota === "string" ? hodnota.trim() : hodnota);
  return Number.isInteger(n) && n > 0 ? { limit: n, vychozi: false } : { limit: 500, vychozi: true };
}

/** JOBI_TERMINY = [{"nazev": "…", "datum": "2027-06-06", "pozor": 30}] – neplatné položky se přeskočí. */
export function nactiTerminy(text) {
  if (!text?.trim()) return [];
  let pole;
  try { pole = JSON.parse(text); } catch { throw new Error("Proměnná JOBI_TERMINY není platný JSON."); }
  if (!Array.isArray(pole)) throw new Error("Proměnná JOBI_TERMINY má být pole.");
  return pole.filter((t) => t && typeof t.nazev === "string" && !Number.isNaN(new Date(t.datum).getTime()));
}

export const klicZ = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 50);

function certifikat(host) {
  return new Promise((ok, chyba) => {
    const s = tls.connect({ host, port: 443, servername: host, timeout: 10_000 }, () => {
      const c = s.getPeerCertificate();
      s.end();
      c?.valid_to ? ok(new Date(c.valid_to).toISOString()) : chyba(new Error("bez certifikátu"));
    });
    s.on("timeout", () => { s.destroy(); chyba(new Error("timeout")); });
    s.on("error", chyba);
  });
}

async function json(url, headers = {}) {
  const r = await fetch(url, { headers: { Accept: "application/json", ...headers }, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

const chybna = (klic, nazev, e) => ({ klic, nazev, hodnota: "nezjištěno", stav: "nezname", detail: e instanceof Error ? e.message : String(e) });

/**
 * @param {{ hosty: string[], domena: string, repo: string, githubToken?: string, terminy?: string, pagesLimit?: number | string | null, nahledoveVetve?: string, ted?: Date }} o
 */
export async function zkontrolujSluzby(o) {
  const ted = o.ted ?? new Date();
  const vysledek = [];

  // Certifikáty: Cloudflare a Supabase je obnovují samy; varování znamená, že obnova vázne.
  for (const host of o.hosty) {
    const klic = `tls_${klicZ(host)}`, nazev = `Certifikát ${host}`;
    try {
      const doo = await certifikat(host);
      const dni = dniDo(doo, ted);
      vysledek.push({ klic, nazev, hodnota: `platí ${dni} dní (do ${doo.slice(0, 10)})`, stav: stavDnu(dni, { pozor: 14, problem: 5 }), detail: "obnovuje se automaticky; méně než 14 dní = obnova vázne" });
    } catch (e) { vysledek.push(chybna(klic, nazev, e)); }
  }

  // Doména (.com → RDAP Verisign, bez klíče).
  {
    const klic = `domena_${klicZ(o.domena)}`, nazev = `Doména ${o.domena}`;
    try {
      const d = await json(`https://rdap.verisign.com/com/v1/domain/${encodeURIComponent(o.domena)}`);
      const exp = d.events?.find((e) => e.eventAction === "expiration")?.eventDate;
      if (!exp) throw new Error("RDAP bez data expirace");
      const dni = dniDo(exp, ted);
      vysledek.push({ klic, nazev, hodnota: `registrace do ${exp.slice(0, 10)} (${dni} dní)`, stav: stavDnu(dni, { pozor: 30, problem: 10 }), detail: "ověř zapnuté automatické prodloužení u registrátora" });
    } catch (e) { vysledek.push(chybna(klic, nazev, e)); }
  }

  // Ruční termíny (Apple client secret, tokeny s expirací, předplatná…).
  try {
    for (const t of nactiTerminy(o.terminy)) {
      const dni = dniDo(t.datum, ted);
      vysledek.push({ klic: `termin_${klicZ(t.nazev)}`, nazev: t.nazev, hodnota: `${new Date(t.datum).toISOString().slice(0, 10)} (${dni} dní)`, stav: stavDnu(dni, { pozor: Number(t.pozor) || 30, problem: 7 }), detail: t.poznamka ? String(t.poznamka) : "" });
    }
  } catch (e) { vysledek.push(chybna("terminy", "Termíny (JOBI_TERMINY)", e)); }

  if (o.githubToken) {
    const gh = (cesta) => json(`https://api.github.com/repos/${o.repo}/${cesta}`, { Authorization: `Bearer ${o.githubToken}`, "X-GitHub-Api-Version": "2022-11-28" });

    // Plánované workflow se na veřejném repu samy vypnou po 60 dnech bez commitu.
    try {
      const w = await gh("actions/workflows?per_page=100");
      const vypnute = (w.workflows ?? []).filter((x) => x.state !== "active").map((x) => `${x.path.split("/").pop()} (${x.state})`);
      vysledek.push({ klic: "github_workflow", nazev: "GitHub Actions – workflow", hodnota: vypnute.length ? `vypnuto: ${vypnute.join(", ")}` : `aktivních ${w.workflows?.length ?? 0}`, stav: vypnute.length ? "problem" : "ok", detail: vypnute.length ? "zálohy, hlídač nebo uptime nemusí běžet – zapnout v Actions" : "" });
    } catch (e) { vysledek.push(chybna("github_workflow", "GitHub Actions – workflow", e)); }
    try {
      const c = await gh("commits/main");
      const dni = Math.floor((ted.getTime() - new Date(c.commit.committer.date).getTime()) / DEN);
      vysledek.push({ klic: "github_neaktivita", nazev: "GitHub – poslední commit na main", hodnota: `před ${dni} dny`, stav: dni >= 55 ? "problem" : dni >= 45 ? "pozor" : "ok", detail: "po 60 dnech bez commitu GitHub vypne plánované workflow (zálohy, hlídač, uptime)" });
    } catch (e) { vysledek.push(chybna("github_neaktivita", "GitHub – poslední commit na main", e)); }

    // Buildy Cloudflare Pages: push do main = produkční build, push do větve, kterou pouští
    // Branch control (PAGES_NAHLEDOVE_VETVE) = náhledový build. Počítá se z běhů ci.yml (push).
    try {
      const od = new Date(Date.UTC(ted.getUTCFullYear(), ted.getUTCMonth(), 1)).toISOString().slice(0, 10);
      const pravidla = pravidlaVetvi(o.nahledoveVetve);
      let pocet;
      if (!pravidla.zahrnout.length) {
        pocet = (await gh(`actions/workflows/ci.yml/runs?event=push&branch=main&created=%3E%3D${od}&per_page=1`)).total_count ?? 0;
      } else {
        pocet = 0;
        for (let strana = 1; strana <= 20; strana++) {
          const r = await gh(`actions/workflows/ci.yml/runs?event=push&created=%3E%3D${od}&per_page=100&page=${strana}`);
          const behy = r.workflow_runs ?? [];
          pocet += behy.filter((b) => stavimeVetev(b.head_branch ?? "", pravidla)).length;
          if (behy.length < 100) break;
        }
      }
      const { limit, vychozi } = limitBuildu(o.pagesLimit);
      const { projekce, stav } = stavBuildu(pocet, limit, ted);
      const koho = pravidla.zahrnout.length ? "main a náhledové větve z PAGES_NAHLEDOVE_VETVE" : "jen main (PAGES_NAHLEDOVE_VETVE není nastavená)";
      vysledek.push({ klic: "cloudflare_pages_buildy", nazev: "Cloudflare Pages – buildy za měsíc", hodnota: `${pocet} buildů (projekce ${projekce} / ${limit}${vychozi ? ", výchozí limit" : ""})`, stav, detail: `${vychozi ? "Proměnná PAGES_BUILDY_LIMIT není nastavená, počítá se s 500 (tarif Free). " : ""}Odhad z pushů do repa jobi – ${koho}; limit je na celý účet včetně ostatních Pages projektů. Po vyčerpání se nenasadí ani oprava produkce.` });
    } catch (e) { vysledek.push(chybna("cloudflare_pages_buildy", "Cloudflare Pages – buildy za měsíc", e)); }
  }

  return vysledek;
}
