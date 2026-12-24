import { defineConfig } from "@playwright/test";
import zaklad from "./playwright.vykon-mock.config";

/**
 * Chování aplikace nad falešným backendem (e2e-vykon/mock-*.spec.ts) bez
 * měření rychlosti. Běží u každého pull requestu – bez hesel a bez produkce.
 *
 * Dokud se tyhle testy pouštěly jen ručně, potichu zastaraly (24. 12. 2026).
 *
 *   npm run test:mock
 *   npm run test:mock -- mock-dvojklik
 */
export default defineConfig({
  ...zaklad,
  // Měření patří do výkonnostní sady: na sdíleném stroji by časy jen kolísaly.
  testIgnore: /mock-(seznam|plynulost|nacteni|kalendar)\.spec\.ts/,
  timeout: 90_000,
  workers: 3,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: { ...zaklad.use, trace: "retain-on-failure" },
});
