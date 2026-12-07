/**
 * Odezva klienta Owner 2.0 v ukázkovém režimu při 30 / 300 / 1000 servisech (bod 34).
 *
 *   npx vite --config vite.config.admin.ts --port 1457 --strictPort   # jiný terminál
 *   node scripts/owner-vykon/mereni-klient.mjs                         # 30,300,1000 × 5
 *   node scripts/owner-vykon/mereni-klient.mjs --n 1000 --opakovani 3 --profil
 *
 * Ukázkový režim (`?demo=N`, jen dev server) generuje N servisů v prohlížeči a
 * blokuje jakýkoli požadavek na backend – měří se tedy čistě klient: výpočty
 * souhrnů, filtrování, řazení a vykreslení Reactu. Síť a databáze se měří
 * zvlášť (mereni-db.mjs).
 *
 * Časy se berou uvnitř stránky (`performance.now()`): akce (změna hashe,
 * ⌘K, psaní do pole) → čeká se po snímcích (requestAnimationFrame), až je
 * obrazovka „použitelná“ = má nadpis/řádky a nezbývá žádný skelet
 * (`.ow-skel`). Doba načtení stránky je od navigationStart.
 * Dev server = React ve vývojovém režimu (StrictMode, pomalejší) – čísla
 * jsou horní odhad; produkční build je typicky 2–4× rychlejší.
 *
 * --profil: u každé akce zapne CDP profiler a vypíše 8 funkcí z src/ s
 * nejvyšším vlastním časem (hledání O(n²) a zbytečných přepočtů).
 */
import { chromium } from "playwright";

const arg = (jmeno, vychozi) => { const i = process.argv.indexOf(`--${jmeno}`); return i > -1 ? process.argv[i + 1] : vychozi; };
const URL_ZAKLAD = arg("url", "http://localhost:1457/servisadmin/servisadmin.html");
const VELIKOSTI = (arg("n", "30,300,1000")).split(",").map(Number);
const OPAK = Number(arg("opakovani", "5"));
const PROFIL = process.argv.includes("--profil");

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

/** Kód běžící ve stránce: provede akci a počká na použitelný stav. */
const CEKEJ = `
  window.__pouzitelne = (sel, sSkelety) => {
    const p = document.querySelector('.ow-page');
    return !!p && !!p.querySelector(sel) && (sSkelety || !p.querySelector('.ow-skel'));
  };
  window.__mer = (akce, sel, extra, sSkelety) => new Promise((hotovo) => {
    const t0 = performance.now();
    akce();
    const krok = () => {
      if (window.__pouzitelne(sel, sSkelety) && (!extra || extra())) requestAnimationFrame(() => hotovo(performance.now() - t0));
      else if (performance.now() - t0 > 10000) hotovo(NaN);
      else requestAnimationFrame(krok);
    };
    requestAnimationFrame(krok);
  });
  window.__hash = (h) => () => { window.location.hash = h; };
`;

async function zmerVse(page, n, cdp) {
  const vysledek = {};
  const zapis = (k, v) => { (vysledek[k] ??= []).push(v); };

  // 1) Načtení stránky rovnou na Přehled (studený start modulu je v dev serveru zahřátý předchozím během).
  await page.goto(`${URL_ZAKLAD}?demo=${n}#/`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => { const p = document.querySelector(".ow-page"); return !!p && !!p.querySelector(".ow-kpis") && !p.querySelector(".ow-skel"); }, null, { polling: "raf", timeout: 60000 });
  zapis("Přehled – načtení stránky", await page.evaluate(() => performance.now()));
  await page.evaluate(CEKEJ);

  // sSkelety: obrazovka, jejíž části v ukázkovém režimu nemají data (skelet zůstane) – čeká se jen na hlavní obsah.
  const akce = async (nazev, kodAkce, sel, extra = "null", sSkelety = false) => {
    if (PROFIL) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 100 }); await cdp.send("Profiler.start"); }
    const t = await page.evaluate(`window.__mer(${kodAkce}, ${JSON.stringify(sel)}, ${extra}, ${sSkelety})`);
    zapis(nazev, t);
    if (process.env.LADENI) process.stderr.write(`${n} ${nazev}: ${t}\n`);
    if (PROFIL) {
      const { profile } = await cdp.send("Profiler.stop");
      vypisProfil(nazev, n, profile);
    }
  };

  await akce("Seznam servisů", "__hash('#/servisy')", "table.ow-tabulka td.ow-nazev");
  await akce("Filtr pohledu (Pozornost)", "__hash('#/servisy?pohled=pozornost')", "table.ow-tabulka", "() => document.querySelector('.ow-tab[aria-pressed=\"true\"]')?.textContent.startsWith('K pozornosti') ?? false");
  await akce("Řazení (Zakázky 30 d ↓)", "__hash('#/servisy?razeni=zakazky&smer=dolu')", "th[data-sloupec=zakazky][aria-sort=descending]");
  await akce("Hledání v seznamu", "__hash('#/servisy?q=servis%201')", "table.ow-tabulka", "() => /nalezeno/.test(document.querySelector('.ow-lista-pocet')?.textContent ?? '')");
  await akce("Další stránka (100 → 200)", "__hash('#/servisy?strana=2')", "table.ow-tabulka td.ow-nazev");
  // ⌘K: otevření palety a jeden „úhoz“ (nativní setter + input event jako u Reactu).
  await page.evaluate(() => { window.location.hash = "#/servisy"; });
  await page.waitForTimeout(300);
  await akce("⌘K – otevření palety", "() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, ctrlKey: true, bubbles: true }))", "table", "() => !!document.querySelector('.ow-paleta-polozka')");
  await akce("⌘K – hledání „novak“", `() => { const i = document.querySelector('.ow-paleta input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'novak'); i.dispatchEvent(new Event("input", { bubbles: true })); }`, "table", "() => [...document.querySelectorAll('.ow-paleta-polozka')].some((b) => /Novák/.test(b.textContent))");
  await page.keyboard.press("Escape");
  const id = await page.evaluate(() => document.querySelector("table.ow-tabulka td.ow-nazev a")?.getAttribute("href"));
  await akce("Detail servisu (Souhrn)", `__hash(${JSON.stringify(id)})`, "nav.ow-tabs-detail", "() => !!document.querySelector('.ow-page .ow-kpis')", true);
  await akce("Ekonomika", "__hash('#/penize/ekonomika')", "h1");
  await akce("Platby", "__hash('#/penize/platby')", "h1");
  await akce("Využití funkcí (adopce)", "__hash('#/analytika/adopce')", "h1");
  await akce("Onboarding", "__hash('#/analytika/onboarding')", "h1", "null", true);
  await akce("Obchod – zájemci", "__hash('#/obchod/zajemci')", "h1");
  await akce("Zpět na Přehled", "__hash('#/')", ".ow-kpis");
  return vysledek;
}

function vypisProfil(nazev, n, profile) {
  const vlastni = new Map();
  const dt = profile.timeDeltas; const uzly = new Map(profile.nodes.map((u) => [u.id, u]));
  profile.samples.forEach((id, i) => { const u = uzly.get(id); const cf = u.callFrame; if (!/\/src\//.test(cf.url)) return; const k = `${cf.functionName || "(anonymní)"} ${cf.url.replace(/^.*\/src\//, "src/").replace(/\?.*$/, "")}:${cf.lineNumber + 1}`; vlastni.set(k, (vlastni.get(k) ?? 0) + (dt[i] ?? 0) / 1000); });
  const top = [...vlastni.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  console.log(`# profil ${n} · ${nazev}: ${top.map(([k, v]) => `${k} ${v.toFixed(1)} ms`).join(" | ")}`);
}

const prohlizec = await chromium.launch();
const vse = {};
for (const n of VELIKOSTI) {
  for (let o = 0; o < OPAK + 1; o++) {
    const ctx = await prohlizec.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    const chyby = [];
    page.on("pageerror", (e) => chyby.push(String(e)));
    const v = await zmerVse(page, n, cdp);
    if (chyby.length) console.error(`# chyby stránky (${n}):`, chyby.slice(0, 3));
    await ctx.close();
    if (o === 0) continue; // první běh zahřívá dev server (transformace modulů)
    for (const [k, t] of Object.entries(v)) ((vse[k] ??= {})[n] ??= []).push(...t);
  }
}
await prohlizec.close();

const f = (x) => (Number.isFinite(x) ? Math.round(x).toString() : "–");
console.log(`| Akce | ${VELIKOSTI.map((n) => `${n} servisů`).join(" | ")} |`);
console.log(`|---|${VELIKOSTI.map(() => "---:").join("|")}|`);
for (const [k, r] of Object.entries(vse)) console.log(`| ${k} | ${VELIKOSTI.map((n) => (r[n] ? `${f(median(r[n]))} (${f(Math.min(...r[n]))}–${f(Math.max(...r[n]))})` : "–")).join(" | ")} |`);
