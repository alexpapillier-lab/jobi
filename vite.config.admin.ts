import { defineConfig, mergeConfig } from "vite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import baseConfig from "./vite.config";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const stub = (name: string) => path.resolve(__dirname, "web-stubs", name);

/**
 * Build Jobi adminu (appjobi.com/servisadmin) – samostatná malá aplikace pro
 * majitele Jobi. Sdílí zdrojáky i přihlášení s webovou verzí (stejná doména),
 * ale má vlastní vstup (servisadmin.html → src/admin/main.tsx), takže se do
 * aplikace servisů nedostane ani řádek adminu.
 *
 *   npm run dev:admin     – vývojový server na portu 1440 (/servisadmin.html)
 *   npm run build:admin   – produkční build do dist-admin/
 *
 * Do společného výstupu ho skládá scripts/build-site.sh.
 */
const BASE = "/servisadmin/";

const dokonceni = () => ({
  name: "servisadmin-vystup",
  writeBundle() {
    const outDir = path.resolve(__dirname, "dist-admin");
    // Pages servíruje složku přes index.html.
    fs.renameSync(path.join(outDir, "servisadmin.html"), path.join(outDir, "index.html"));
    const prefix = BASE.replace(/\/$/, "");
    fs.writeFileSync(
      path.join(outDir, "_headers"),
      [
        "# Cloudflare Pages – Jobi admin",
        "",
        // Stejné pravidlo jako u /servis: bez „immutable“, viz vite.config.web.ts.
        `${prefix}/static/*`,
        "  Cache-Control: public, max-age=0, must-revalidate",
        "",
        `${prefix}/*`,
        "  Cache-Control: no-cache",
        "  X-Frame-Options: DENY",
        "  X-Content-Type-Options: nosniff",
        "  Referrer-Policy: no-referrer",
        "  X-Robots-Tag: noindex, nofollow, noarchive",
        "",
      ].join("\n"),
      "utf-8",
    );
  },
});

export default mergeConfig(
  baseConfig,
  defineConfig({
    plugins: [dokonceni()],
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
    base: BASE,
    build: {
      outDir: "dist-admin",
      emptyOutDir: true,
      assetsDir: "static",
      rollupOptions: { input: path.resolve(__dirname, "servisadmin.html") },
    },
    server: { port: 1440, strictPort: false, hmr: undefined, open: false },
    clearScreen: true,
  }),
);
