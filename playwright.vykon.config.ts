import { defineConfig, devices } from "@playwright/test";

/**
 * Výkonnostní testy – oddělené od funkčních E2E.
 *
 * Funkční sada (`playwright.config.ts`, složka `e2e/`) hlídá, že věci fungují,
 * a běží po každém pushi. Tahle sada měří, **jak rychle** se aplikace načte
 * nad velkým servisem, a pouští se zvlášť:
 *
 *   E2E_PASSWORD='…' npm run test:vykon
 *   GitHub → Actions → „Výkon aplikace“ (ručně nebo jednou týdně)
 *
 * Proč zvlášť: časy závisí na množství dat v servisu, na síti runneru a na
 * vytížení Supabase. Ve funkční sadě by z nich byly náhodné pády („test
 * timeout“) a zakrývaly by skutečné chyby. Tady mají vlastní rozpočty
 * (`e2e-vykon/rozpocty.ts`) a výsledky se zapisují do přílohy běhu.
 *
 * Měří se na **produkčním balíku**, ne na dev serveru (React v dev režimu
 * a nezabalené moduly by čísla zkreslily) – stejně jako `scripts/zatez/appka.mjs`.
 */
const PORT = Number(process.env.VYKON_PORT ?? 5196);

export default defineConfig({
  testDir: "./e2e-vykon",
  // mock-*.spec.ts patří k playwright.vykon-mock.config.ts (falešný backend).
  testIgnore: /mock-.*\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  // Výkonnostní test se neopakuje: druhý pokus by měřil teplou cache a
  // zamaskoval by pomalý první průchod.
  retries: 0,
  reporter: process.env.CI ? [["github"], ["list"]] : [["list"]],
  // Jeden test projde několik obrazovek po sobě a každou měří s vlastním
  // rozpočtem; celkový strop je jen pojistka proti zaseknutí.
  timeout: 10 * 60_000,
  expect: { timeout: 120_000 },
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    locale: "cs-CZ",
    timezoneId: "Europe/Prague",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 1000 } } }],
  webServer: {
    command: `npx vite build --config vite.config.web.ts --outDir dist-web-vykon --emptyOutDir --logLevel warn && python3 -m http.server ${PORT} --bind 127.0.0.1 --directory dist-web-vykon`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
  },
});
