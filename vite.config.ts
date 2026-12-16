/// <reference types="vitest" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { buildId } from "./vite.buildId";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const logosDir = path.join(__dirname, "logos");
const logosPngDir = path.join(logosDir, "logos png");

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig({
  // Otisk buildu pro kontrolu nové verze webu (src/lib/aktualizaceWebu.ts).
  define: { __JOBI_BUILD__: JSON.stringify(buildId()) },
  resolve: {
    // Editor šablon se bere z jobidocs/src (Nastavení → Šablony dokumentů ve
    // webu). JobiDocs má vlastní node_modules; bez tohohle by se jeho import
    // Reactu vyřešil na druhou kopii a hooky by spadly („Invalid hook call“).
    dedupe: ["react", "react-dom", "@supabase/supabase-js"],
  },
  plugins: [
    react(),
    {
      name: "logos-png",
      configureServer(server) {
        server.middlewares.use("/logos", (req, res, next) => {
          const url = req.url?.split("?")[0] ?? "";
          const name = url.replace(/^\//, "").replace(/[^a-z0-9.-]/gi, "");
          if (!name.endsWith(".png")) {
            next();
            return;
          }
          // Barvy loga: z logos png; jdlogo a tray-icon: přímo z logos/
          let file = path.join(logosPngDir, name);
          if (!fs.existsSync(file) && (name === "jdlogo.png" || name === "tray-icon.png"))
            file = path.join(logosDir, name);
          if (!file.startsWith(logosDir) || path.relative(logosDir, file).startsWith("..")) {
            next();
            return;
          }
          fs.readFile(file, (err, data) => {
            if (err) {
              next();
              return;
            }
            res.setHeader("Content-Type", "image/png");
            res.end(data);
          });
        });
      },
      writeBundle(outputOptions, _bundle) {
        // outputOptions.dir je skutečný výstup TÉHLE konkrétní buildy –
        // desktop staví do dist/, web (vite.config.web.ts) do dist-web/.
        // Natvrdo "dist" tu dřív znamenalo, že webový build tahle loga
        // do svého výstupu vůbec nedostal (logos/ v dist-web zůstala
        // jen se dvěma SVG z public/, žádné PNG).
        const outDir = outputOptions.dir ? path.resolve(outputOptions.dir) : path.join(__dirname, "dist");
        const destDir = path.join(outDir, "logos");
        if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
        if (fs.existsSync(logosPngDir)) {
          for (const f of fs.readdirSync(logosPngDir)) {
            if (f.endsWith(".png"))
              fs.copyFileSync(path.join(logosPngDir, f), path.join(destDir, f));
          }
        }
        for (const name of ["jdlogo.png", "tray-icon.png"]) {
          const src = path.join(logosDir, name);
          if (fs.existsSync(src)) fs.copyFileSync(src, path.join(destDir, name));
        }
      },
    },
  ],


  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
  test: {
    globals: true,
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}", "jobidocs/core/**/*.test.ts", "scripts/migrace-zl/**/*.test.ts", "scripts/*.test.ts", "video/src/logika/**/*.test.ts"],
  },
});
