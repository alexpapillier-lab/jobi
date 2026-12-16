import { defineConfig, devices } from "@playwright/test";

/**
 * Videa do nápovědy (appjobi.com/napoveda) – E5 v docs/CENTRUM_NAPOVEDY.md.
 *
 * Nejsou to testy, ale natáčení: každý scénář v e2e/videa projde jednu
 * cestu pomalu, jako by klikal člověk, a Playwright ji nahraje. Točí se
 * v ukázkovém servisu „Servis Novák“ s vymyšlenými daty (stejný, ze kterého
 * jsou snímky na web – scripts/snimky-pro-web.mjs), nikdy v ostrém servisu.
 * Co scénář založí, po natočení zase smaže (mimo záznam).
 *
 * Spouští se ručně workflow „Videa do nápovědy“, které videa převede na MP4
 * a WebM a nahraje jako artefakt. Do webu se pak commitují do
 * web/napoveda/videa/ (viz docs/napoveda/README.md).
 */
const PORT = Number(process.env.E2E_PORT ?? 5191);

export default defineConfig({
  testDir: "./e2e/videa",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  timeout: 600_000,
  expect: { timeout: 30_000 },
  outputDir: "test-results/videa",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: `http://localhost:${PORT}`,
    locale: "cs-CZ",
    timezoneId: "Europe/Prague",
    viewport: { width: 1280, height: 800 },
    // Zaseknutý krok spadne hned, ne až po limitu celého natáčení.
    actionTimeout: 20_000,
    screenshot: "only-on-failure",
  },
  webServer: {
    command: `npm run dev:web -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
