import { defineConfig, devices } from "@playwright/test";

/**
 * Výkon klienta nad falešným backendem (e2e-vykon/mock/backend.ts):
 * stejná data v každém běhu, 100 / 1 000 / 10 000 / 50 000 zakázek,
 * žádná síť a žádná produkce. `npm run test:vykon:mock`.
 * Proti skutečnému Supabase měří `playwright.vykon.config.ts`.
 */
// Jiný port = měření jiného (už běžícího) sestavení vedle sebe, třeba před/po.
const PORT = Number(process.env.VYKON_MOCK_PORT ?? 5198);

export default defineConfig({
  testDir: "./e2e-vykon",
  testMatch: /mock-.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 15 * 60_000,
  reporter: [["list"], ["json", { outputFile: "test-results/vykon-mock.json" }]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "off",
    ...devices["Desktop Chrome"],
    viewport: { width: 1440, height: 1000 },
    launchOptions: process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {},
  },
  webServer: {
    command:
      `VITE_SUPABASE_URL=http://jobi-mock.test VITE_SUPABASE_PUBLISHABLE_KEY=mock-anon VITE_SUPABASE_ANON_KEY=mock-anon ` +
      `npx vite build --config vite.config.web.ts --outDir dist-web-mock --emptyOutDir --logLevel error${process.env.VYKON_PROFIL === "1" ? " --minify false" : ""} && ` +
      `python3 -m http.server ${PORT} --bind 127.0.0.1 --directory dist-web-mock`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
  },
});
