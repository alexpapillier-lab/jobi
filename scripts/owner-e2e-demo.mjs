#!/usr/bin/env node
/**
 * Prohlížečový smoke test Jobi Owneru (servisadmin) nad ukázkovým režimem – bod 35 zadání.
 *
 * Co dělá:
 *   1. Spustí vývojový server adminu na portu 1459 (vite.config.admin.ts) s NEPLATNOU
 *      adresou Supabase (127.0.0.1:59999) – i kdyby demo něco pustilo ven, nikam to nedojde.
 *   2. V Chromiu (Playwright) projde ?demo=60: všechny obrazovky z navigace, všechny
 *      záložky detailu servisu, ⌘K paletu, otevře a zavře hlavní dialogy. U dvou zápisů
 *      (nový zájemce, přijetí provize) ověří, že demo hlásí „ukázka“ a nic neodešle.
 *      Chyba = chyba v konzoli, pageerror, varování „[demo] zablokován požadavek“, požadavek
 *      na backend, text „nepodařilo se načíst“ na obrazovce nebo prázdná obrazovka.
 *   3. Produkční build adminu (vite build → dist-admin) nesmí obsahovat přepínač dema
 *      (blokaci fetch, ukázková data) a `vite preview` s ?demo=60 demo nezapne.
 *
 * Nic nezapisuje: demo je jen v paměti prohlížeče a backend je nedosažitelný.
 *
 *   node scripts/owner-e2e-demo.mjs              # vše (dev + build + preview)
 *   node scripts/owner-e2e-demo.mjs --bez-buildu # jen demo na vývojovém serveru
 *   node scripts/owner-e2e-demo.mjs --headed     # s viditelným prohlížečem
 *
 * Port 1459 musí být volný (skript si server spouští a zastavuje sám).
 * Výstup: počet kontrol OK / chyba, návratový kód 1 při chybě.
 */
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const KOREN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 1459;
const ZAKLAD = `http://localhost:${PORT}/servisadmin/`;
const BACKEND = "http://127.0.0.1:59999";
const ENV = { ...process.env, VITE_SUPABASE_URL: BACKEND, VITE_SUPABASE_PUBLISHABLE_KEY: "e2e-demo-neplatny-klic", VITE_SUPABASE_ANON_KEY: "e2e-demo-neplatny-klic", BROWSER: "none" };
const arg = new Set(process.argv.slice(2));

let ok = 0;
const chyby = [];
function over(podminka, popis, detail = "") {
  if (podminka) { ok++; console.log(`ok    ${popis}`); }
  else { chyby.push(`${popis}${detail ? ` – ${detail}` : ""}`); console.log(`CHYBA ${popis}${detail ? ` – ${detail}` : ""}`); }
}

const portVolny = () => new Promise((res) => {
  const s = net.createServer().once("error", () => res(false)).once("listening", () => s.close(() => res(true))).listen(PORT, "127.0.0.1");
});
async function server(argumenty) {
  if (!(await portVolny())) throw new Error(`Port ${PORT} je obsazený – zastav běžící server (skript si ho spouští sám).`);
  const p = spawn("npx", ["vite", ...argumenty, "--config", "vite.config.admin.ts", "--port", String(PORT), "--strictPort"], { cwd: KOREN, env: ENV, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let log = "";
  p.stdout.on("data", (d) => { log += d; });
  p.stderr.on("data", (d) => { log += d; });
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(ZAKLAD); if (r.status < 500) return { zastav: () => { try { process.kill(-p.pid, "SIGTERM"); } catch { /* už neběží */ } }, log: () => log }; } catch { /* ještě nenaběhl */ }
    if (p.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  try { process.kill(-p.pid, "SIGTERM"); } catch { /* nic */ }
  throw new Error(`Server nenaběhl:\n${log.slice(-2000)}`);
}

// ── Sledování stránky ──────────────────────────────────────────────────────
function sleduj(stranka) {
  const s = { konzole: [], backend: [] };
  stranka.on("console", (m) => {
    const t = m.text();
    if (m.type() === "error" || (m.type() === "warning" && /\[demo\]|zablokov/i.test(t))) s.konzole.push(`${m.type()}: ${t.slice(0, 240)}`);
  });
  stranka.on("pageerror", (e) => s.konzole.push(`pageerror: ${e.message.slice(0, 240)}`));
  stranka.on("request", (r) => { const u = r.url(); if (u.startsWith(BACKEND) || /\.supabase\.(co|in)\b/.test(u)) s.backend.push(u); });
  return s;
}
const nove = (s, od) => ({ konzole: s.konzole.slice(od.konzole), backend: s.backend.slice(od.backend) });
const stavDo = (s) => ({ konzole: s.konzole.length, backend: s.backend.length });

async function zkontrolujObrazovku(stranka, s, hash, popis) {
  const pred = stavDo(s);
  await stranka.goto(`${ZAKLAD}servisadmin.html?demo=60${hash}`);
  await stranka.waitForLoadState("networkidle").catch(() => {});
  await stranka.waitForTimeout(400);
  const t = await stranka.locator("#root").innerText().catch(() => "");
  const n = nove(s, pred);
  // Panel, který v ukázce záměrně nic nenačítá, hlásí „… se nepodařilo načíst / V ukázkovém režimu nedostupné“ – to chyba není.
  const nalez = /[^\n]*(nepodařilo se načíst|se nepodařilo načíst|TypeError|is not a function|Cannot read prop)[^\n]*(\n[^\n]*)?/i.exec(t)?.[0]?.replace(/\s+/g, " ").slice(0, 200);
  const problem = nalez && !/ukázkovém režimu nedostupné/i.test(nalez) ? nalez : null;
  over(t.trim().length > 200 && !problem && !n.konzole.length && !n.backend.length, `obrazovka ${popis}`,
    [problem && `text „${problem}“`, ...n.konzole, ...n.backend.map((u) => `backend: ${u}`), t.trim().length <= 200 && "prázdná obrazovka"].filter(Boolean).join(" | "));
}

const otevrenyDialog = (stranka) => stranka.locator("dialog[open], [role=dialog][aria-modal=true]");

/** Otevře dialog tlačítkem (u `dalsi` je první tlačítko podzáložka a dialog otevře až druhé), případně zkusí zápis, a zavře ho. */
async function dialog(stranka, s, hash, tlacitko, popis, zapis, dalsi) {
  const pred = stavDo(s);
  await stranka.goto(`${ZAKLAD}servisadmin.html?demo=60#/`);
  await stranka.goto(`${ZAKLAD}servisadmin.html?demo=60${hash}`);
  await stranka.waitForTimeout(700);
  const b = stranka.getByRole("button", { name: tlacitko }).first();
  if (!(await b.count())) { over(false, `dialog ${popis}`, `tlačítko ${tlacitko} nenalezeno`); return; }
  await b.click();
  if (dalsi) {
    const b2 = stranka.getByRole("button", { name: dalsi }).first();
    if (!(await b2.waitFor({ state: "visible", timeout: 3000 }).then(() => true, () => false))) { over(false, `dialog ${popis}`, `tlačítko ${dalsi} nenalezeno`); return; }
    await b2.click();
  }
  const d = otevrenyDialog(stranka).first();
  const otevren = await d.waitFor({ state: "visible", timeout: 3000 }).then(() => true, () => false);
  const nadpis = otevren ? ((await d.locator("h2, [id$=nadpis]").first().textContent().catch(() => "")) || (await d.getAttribute("aria-label")) || "").trim() : "";
  over(otevren, `dialog ${popis}: otevřen${nadpis ? ` („${nadpis.slice(0, 40)}“)` : ""}`);
  if (!otevren) return;
  if (zapis) {
    const zprava = await zapis(stranka, d);
    over(/ukázk|nic se neuložilo/i.test(zprava ?? ""), `dialog ${popis}: zápis v demu jen jako ukázka`, (zprava ?? "bez hlášky").slice(0, 160));
  }
  if (await otevrenyDialog(stranka).count()) await stranka.keyboard.press("Escape");
  if (await otevrenyDialog(stranka).count()) { const z = stranka.getByRole("button", { name: /^(Zavřít|Zrušit|✕)$/ }).first(); if (await z.count()) await z.click(); }
  const zavren = await otevrenyDialog(stranka).first().waitFor({ state: "hidden", timeout: 3000 }).then(() => true, () => false);
  const n = nove(s, pred);
  over(zavren && !n.konzole.length && !n.backend.length, `dialog ${popis}: zavřen bez chyb`, [...n.konzole, ...n.backend.map((u) => `backend: ${u}`), !zavren && "nezavřel se"].filter(Boolean).join(" | "));
}

/** Text, který se po uložení objeví na stránce (hláška, toast). */
async function hlaskaPo(stranka, akce) {
  const pred = await stranka.locator("body").innerText();
  await akce();
  for (let i = 0; i < 20; i++) {
    await stranka.waitForTimeout(150);
    const ted = await stranka.locator("body").innerText();
    const m = /[^\n]*(ukázk|Ukázk|nic se neuložilo)[^\n]*/.exec(ted);
    if (m && !pred.includes(m[0])) return m[0];
  }
  return null;
}

// ── 1. Ukázkový režim na vývojovém serveru ─────────────────────────────────
async function demoDev(prohlizec) {
  console.log("\n=== Ukázkový režim (vývojový server, ?demo=60) ===");
  const srv = await server([]);
  try {
    const stranka = await prohlizec.newPage({ viewport: { width: 1440, height: 900 } });
    const s = sleduj(stranka);
    // První načtení: Vite může po optimalizaci závislostí stránku jednou přenačíst.
    await stranka.goto(`${ZAKLAD}servisadmin.html?demo=60#/`);
    await stranka.waitForSelector("a[href='#/penize/ekonomika']", { timeout: 60000 });
    await stranka.waitForLoadState("networkidle").catch(() => {});
    await stranka.reload();
    await stranka.waitForSelector("a[href='#/penize/ekonomika']", { timeout: 30000 });
    s.konzole.length = 0;
    over(await stranka.evaluate(() => Array.isArray(window.__jobiDemoBlokovano)), "demo zapnuté (blokace backendu aktivní)");

    // Obrazovky z navigace (sekce i podstránky).
    const odkazy = await stranka.evaluate(() => [...new Set([...document.querySelectorAll("a[href^='#/']")].map((a) => a.getAttribute("href")))]
      .filter((h) => /^#\/(prehled|servisy|obchod|analytika|penize|provoz|nastaveni)(\/[a-z]+)?$/.test(h ?? "")));
    over(odkazy.length >= 25, `navigace má všechny obrazovky (${odkazy.length})`);
    for (const h of odkazy) await zkontrolujObrazovku(stranka, s, h, h);

    // Detail servisu: všechny záložky.
    await stranka.goto(`${ZAKLAD}servisadmin.html?demo=60#/servisy`);
    await stranka.waitForTimeout(800);
    const servis = await stranka.evaluate(() => [...document.querySelectorAll("a[href^='#/servisy/']")].map((a) => a.getAttribute("href")).find((h) => /^#\/servisy\/[0-9a-f-]{36}$/.test(h ?? "")));
    over(!!servis, "seznam servisů má odkaz na detail");
    if (servis) for (const z of ["", "/moduly", "/tym", "/analytika", "/diagnostika"]) await zkontrolujObrazovku(stranka, s, servis + z, `detail servisu${z || " /souhrn"}`);

    // ⌘K paleta.
    {
      const pred = stavDo(s);
      await stranka.goto(`${ZAKLAD}servisadmin.html?demo=60#/prehled`);
      await stranka.waitForTimeout(600);
      await stranka.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
      const paleta = stranka.getByRole("dialog", { name: "Rychlý skok" });
      over(await paleta.isVisible().catch(() => false), "⌘K otevře rychlý skok");
      await stranka.keyboard.type("Ekonomika");
      await stranka.waitForTimeout(200);
      await stranka.keyboard.press("Enter");
      await stranka.waitForTimeout(500);
      over(stranka.url().includes("#/penize/ekonomika") && !(await paleta.isVisible().catch(() => false)), "⌘K: Enter přejde na obrazovku a paletu zavře", stranka.url());
      await stranka.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
      const jmeno = await stranka.evaluate(() => document.querySelector(".ow-paleta-polozka span")?.textContent ?? "");
      await stranka.keyboard.type(jmeno.split(" ")[0] || "Servis");
      await stranka.waitForTimeout(200);
      await stranka.keyboard.press("Escape");
      over(!(await paleta.isVisible().catch(() => false)), "⌘K: Escape paletu zavře");
      const n = nove(s, pred);
      over(!n.konzole.length && !n.backend.length, "⌘K bez chyb v konzoli", n.konzole.join(" | "));
    }

    // Hlavní dialogy (otevřít → zavřít; u dvou zkusit zápis).
    const detail = servis ?? "#/servisy";
    await dialog(stranka, s, "#/obchod/zajemci", /^Nový zájemce$/, "Nový zájemce", async (st, d) =>
      hlaskaPo(st, async () => { await d.locator("input").first().fill("E2E ukázkový zájemce"); await d.getByRole("button", { name: /Založit zájemce/ }).click(); }));
    await dialog(stranka, s, detail, /^Nový úkol$/, "Nový úkol (detail servisu)");
    await dialog(stranka, s, "#/obchod/prilezitosti", /^Nová příležitost$/, "Nová příležitost (Obchod)");
    await dialog(stranka, s, detail, /^Zapsat platbu$/, "Zapsat platbu (detail servisu)");
    await dialog(stranka, s, "#/penize/platby", /^Zapsat platbu$/, "Zapsat platbu (Platby)");
    await dialog(stranka, s, "#/penize/ekonomika?z=naklady", /Přidat náklad/, "Přidat náklad");
    await dialog(stranka, s, "#/penize/ekonomika?z=naklady", /^Pravidelné$/, "Pravidelný náklad", null, /Nový pravidelný/);
    await dialog(stranka, s, "#/penize/provize", /^Zapsat přijetí$/, "Zapsat přijetí provize", async (st, d) =>
      hlaskaPo(st, async () => {
        const castka = d.locator("input[type=number], input[inputmode=decimal]").first();
        if (await castka.count()) await castka.fill("100");
        await d.getByRole("button", { name: /Zapsat|Uložit|Doložit/ }).last().click();
      }));

    over(await stranka.evaluate(() => (window.__jobiDemoBlokovano ?? []).length === 0), "žádný pokus o požadavek na backend za celý průchod", (await stranka.evaluate(() => (window.__jobiDemoBlokovano ?? []).join(", "))).slice(0, 300));
    over(s.backend.length === 0, "prohlížeč neodeslal nic na backend", s.backend.slice(0, 5).join(", "));
    await stranka.close();
  } finally { srv.zastav(); await new Promise((r) => setTimeout(r, 800)); }
}

// ── 2. Produkční build: demo není a nejde zapnout ──────────────────────────
async function produkce(prohlizec) {
  console.log("\n=== Produkční build adminu (dist-admin) ===");
  execSync("npx vite build --config vite.config.admin.ts", { cwd: KOREN, env: ENV, stdio: ["ignore", "ignore", "inherit"] });
  const dir = path.join(KOREN, "dist-admin");
  const js = fs.readdirSync(path.join(dir, "static")).filter((f) => f.endsWith(".js")).map((f) => fs.readFileSync(path.join(dir, "static", f), "utf-8")).join("\n");
  over(js.length > 10000, "build adminu vznikl");
  for (const [znacka, popis] of [["__jobiDemoBlokovano", "blokace backendu pro demo"], ["zablokován požadavek na backend", "hláška blokace dema"], ["Servis Novák Brno", "ukázková data servisů"], ["demo-uk-", "ukázkové úkoly CRM"]]) {
    over(!js.includes(znacka), `build neobsahuje ${popis}`, `nalezeno „${znacka}“`);
  }
  const srv = await server(["preview"]);
  try {
    const stranka = await prohlizec.newPage({ viewport: { width: 1440, height: 900 } });
    const s = sleduj(stranka);
    await stranka.goto(`${ZAKLAD}?demo=60#/`);
    await stranka.waitForTimeout(2500);
    const t = await stranka.locator("body").innerText();
    over(await stranka.evaluate(() => window.__jobiDemoBlokovano === undefined), "?demo=60 v produkci nezapne blokaci/demo");
    over(!/Servis Novák Brno|ukázkov/i.test(t), "?demo=60 v produkci neukáže ukázková data", t.slice(0, 160));
    over(!s.konzole.some((k) => k.startsWith("pageerror")), "produkční stránka bez pageerror", s.konzole.join(" | ").slice(0, 300));
    await stranka.close();
  } finally { srv.zastav(); }
}

const prohlizec = await chromium.launch({ headless: !arg.has("--headed") });
try {
  if (!arg.has("--jen-build")) await demoDev(prohlizec);
  if (!arg.has("--bez-buildu")) await produkce(prohlizec);
} catch (e) {
  over(false, "běh testu", e instanceof Error ? e.message : String(e));
} finally {
  await prohlizec.close();
}
console.log(`\n=== Výsledek: ${ok} OK, ${chyby.length} chyb ===`);
if (chyby.length) { for (const c of chyby) console.log(`  - ${c}`); process.exit(1); }
