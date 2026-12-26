import { defineConfig, loadEnv, mergeConfig } from "vite";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import baseConfig from "./vite.config";
import { buildId } from "./vite.buildId";
import { JOBIDOCS_INLINE_SKRIPTY } from "./jobidocs/core/render";
import { CSP_HLAVICKA_PRODUKCE, inlineSkripty, sestavCspServis } from "./src/lib/cspServis";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const stub = (name: string) => path.resolve(__dirname, "web-stubs", name);

/**
 * Podcesta, na které aplikace poběží.
 *
 * Prázdné = běží v kořeni domény (samostatný Pages projekt, dev server).
 * "/servis/" = pověšená do podsložky vedle marketingového webu.
 * Nastavuje se přes JOBI_WEB_BASE, viz scripts/build-site.sh.
 */
// @ts-expect-error process je nodejs global
const WEB_BASE: string = process.env.JOBI_WEB_BASE || "/";

/**
 * Build webové verze Jobi.
 *
 * Dědí ze základního vite.config.ts (kvůli pluginu na loga a nastavení Reactu)
 * a jen podstrčí stuby místo @tauri-apps/* balíčků, aby se Tauri kód do web
 * buildu vůbec nedostal. Desktopový build se tím nemění – ten dál používá
 * vite.config.ts beze změny.
 *
 * Spuštění:
 *   npm run dev:web     – vývojový server na portu 1430
 *   npm run build:web   – produkční build do dist-web/
 */
/**
 * Zapíše do výstupu hlavičky pro Cloudflare Pages.
 *
 * Assety mají v názvu hash, takže se dají kešovat natrvalo. index.html se
 * musí revalidovat vždy, jinak by prohlížeč kombinoval nové HTML se starými
 * assety – přesně to se stalo na marketingovém webu (viz web/_headers).
 */
const sha256 = (text: string) => `sha256-${createHash("sha256").update(text, "utf8").digest("base64")}`;

const cloudflareHeaders = () => ({
  name: "cloudflare-headers",
  writeBundle(vystup: { dir?: string }) {
    // Skutečný výstup téhle buildy. Natvrdo „dist-web“ shodilo každý build
    // s jiným --outDir (výkonnostní testy staví do dist-web-mock) na chybějícím
    // dist-web/index.html – workflow „Výkon aplikace“ kvůli tomu od 14. 12. neběžel.
    const outDir = vystup.dir ? path.resolve(vystup.dir) : path.resolve(__dirname, "dist-web");
    const prefix = WEB_BASE === "/" ? "" : WEB_BASE.replace(/\/$/, "");
    // CSP (audit S1). Hashe se počítají z toho, co se opravdu nasadí:
    // inline skripty ve výsledném index.html + skripty dokladů JobiDocs.
    const indexHtml = fs.readFileSync(path.join(outDir, "index.html"), "utf-8");
    // @ts-expect-error process je nodejs global
    const env = { ...loadEnv("production", __dirname, "VITE_"), ...process.env } as Record<string, string | undefined>;
    const csp = sestavCspServis({
      supabaseUrl: env.VITE_SUPABASE_URL,
      hasheSkriptu: [...inlineSkripty(indexHtml), ...JOBIDOCS_INLINE_SKRIPTY].map(sha256),
    });
    const content = [
      "# Cloudflare Pages – webová verze Jobi",
      "",
      // Assety se NESMÍ kešovat natrvalo: chybějící soubor (stará záložka,
      // právě probíhající nasazení) Pages nevrátí jako 404, ale jako HTML
      // s kódem 200. S „immutable“ si ho prohlížeč uložil na rok pod adresou
      // skriptu a appka u něj zůstala prázdná bílá (2. 12. 2026). Revalidace
      // stojí jen odpověď 304 a chybnou odpověď sama opraví.
      `${prefix}/static/*`,
      "  Cache-Control: public, max-age=0, must-revalidate",
      "",
      // Staré adresy: otevřené záložky ze starší verze si o ně ještě říkají.
      `${prefix}/assets/*`,
      "  Cache-Control: public, max-age=0, must-revalidate",
      "",
      `${prefix}/index.html`,
      "  Cache-Control: public, max-age=0, must-revalidate",
      "",
      // Otisk buildu se musí číst vždy čerstvý, jinak by běžící aplikace
      // novou verzi nepoznala (src/lib/aktualizaceWebu.ts).
      `${prefix}/version.json`,
      "  Cache-Control: no-store",
      // Otisk buildu je veřejný a stavová stránka (web/status.html) ho čte
      // i mimo appjobi.com – otevřená jako soubor nebo z jiné domény by bez
      // CORS hlavičky hlásila „neodpovídá“ kvůli sobě, ne kvůli výpadku.
      "  Access-Control-Allow-Origin: *",
      "",
      `${prefix}/*`,
      "  X-Frame-Options: SAMEORIGIN",
      // Vynucená CSP (src/lib/cspServis.ts). Návrat k pouhému hlášení:
      // CSP_HLAVICKA_PRODUKCE = "Content-Security-Policy-Report-Only".
      `  ${CSP_HLAVICKA_PRODUKCE}: ${csp}`,
      "  X-Content-Type-Options: nosniff",
      "  Referrer-Policy: strict-origin-when-cross-origin",
      // Webová verze je záložní nástroj pro servisy, ne veřejný produkt.
      // Vyhledávače ji nemají indexovat ani chodit po odkazech z ní.
      "  X-Robots-Tag: noindex, nofollow, noarchive",
      "",
    ].join("\n");
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, "_headers"), content, "utf-8");
    // Otisk nasazené verze – běžící aplikace ho porovnává se svým a po
    // vydání se v klidné chvíli sama obnoví.
    fs.writeFileSync(path.join(outDir, "version.json"), JSON.stringify({ build: buildId(), at: new Date().toISOString() }), "utf-8");

    // robots.txt platí JEN v kořeni domény – v podsložce by ho roboti
    // ignorovali. Při nasazení vedle marketingového webu ho proto skládá
    // scripts/build-site.sh do kořene společného výstupu.
    if (WEB_BASE !== "/") return;
    fs.writeFileSync(
      path.join(outDir, "robots.txt"),
      ["# Webová verze Jobi – neveřejná, jen pro servisy.", "User-agent: *", "Disallow: /", ""].join("\n"),
      "utf-8"
    );
  },
});

/**
 * Stejná CSP i na vývojovém serveru, ale jen Report-Only (inline preambule
 * React Refresh by vynucenou politiku neprošla) – jen na vyžádání
 * (`JOBI_CSP_DEV=1`, zapíná ji playwright.config.ts pro E2E). Vývojáři by
 * jinak konzoli zaplavila hlášení o inline preambuli React Refresh.
 * Hlavička musí jít od serveru: dokument podvržený v testu přes route.fulfill
 * Chrome bere jako „veřejný“ a zablokuje mu požadavky na 127.0.0.1.
 */
// @ts-expect-error process je nodejs global
const cspDev: Record<string, string> | undefined = process.env.JOBI_CSP_DEV === "1"
  ? {
      "Content-Security-Policy-Report-Only": sestavCspServis({
        // @ts-expect-error process je nodejs global
        supabaseUrl: process.env.VITE_SUPABASE_URL ?? loadEnv("development", __dirname, "VITE_").VITE_SUPABASE_URL,
        hasheSkriptu: JOBIDOCS_INLINE_SKRIPTY.map(sha256),
        dev: true,
      }),
    }
  : undefined;

export default mergeConfig(
  baseConfig,
  defineConfig({
    plugins: [cloudflareHeaders()],
    resolve: {
      alias: {
        "@tauri-apps/api/core": stub("tauri-core.ts"),
        "@tauri-apps/api/app": stub("tauri-app.ts"),
        "@tauri-apps/api/webview": stub("tauri-webview.ts"),
        "@tauri-apps/api/path": stub("tauri-path.ts"),
        "@tauri-apps/api/event": stub("tauri-event.ts"),
        "@tauri-apps/plugin-dialog": stub("tauri-dialog.ts"),
        "@tauri-apps/plugin-opener": stub("tauri-opener.ts"),
        "@tauri-apps/plugin-http": stub("tauri-http.ts"),
        "@tauri-apps/plugin-updater": stub("tauri-updater.ts"),
        "@tauri-apps/plugin-process": stub("tauri-process.ts"),
        "@tauri-apps/plugin-notification": stub("tauri-notification.ts"),
      },
    },
    base: WEB_BASE,
    build: {
      outDir: "dist-web",
      emptyOutDir: true,
      // Dřív „assets“. Nový název = každý soubor má novou adresu, takže se
      // obejde i to, co si prohlížeče uložily špatně (viz hlavičky výše).
      assetsDir: "static",
    },
    // Jiný port než desktop (1420), ať se dají spustit vedle sebe.
    server: {
      port: 1430,
      strictPort: false,
      // Desktopový config tu má host z TAURI_DEV_HOST a pevný port – pro web nechceme.
      hmr: undefined,
      headers: cspDev,
    },
    clearScreen: true,
  })
);
