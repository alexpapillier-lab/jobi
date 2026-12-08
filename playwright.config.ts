import { defineConfig, devices } from "@playwright/test";
import { loadEnv } from "vite";

/**
 * E2E testy hlavních cest.
 *
 * Jezdí proti webové verzi (`npm run dev:web`) a proti **lokálnímu Supabase**
 * (`supabase start`) naplněnému `e2e/seed-lokalni.sql` – v CI má každý běh
 * vlastní databázi, viz .github/workflows/e2e.yml a e2e/README.md.
 *
 * Adresu a klíč bere aplikace i testy z `VITE_SUPABASE_URL` /
 * `VITE_SUPABASE_PUBLISHABLE_KEY` (záložně `VITE_SUPABASE_ANON_KEY`). Proměnné z prostředí mají přednost; co v něm
 * není, se doplní z `.env*` stejně, jako to dělá Vite – testy, které volají
 * edge funkce napřímo, tak míří na stejný Supabase jako aplikace.
 *
 * Bez `E2E_PASSWORD` testy spadnou na přihlášení. Nemají tichý fallback:
 * test, který se bez přihlášení tváří, že prošel, je horší než žádný.
 */
for (const [klic, hodnota] of Object.entries(loadEnv("development", process.cwd(), "VITE_"))) {
  if (process.env[klic] === undefined) process.env[klic] = hodnota;
}

const PORT = Number(process.env.E2E_PORT ?? 5190);

export default defineConfig({
  testDir: "./e2e",
  /*
   * Dvě sady sem nepatří a mají vlastní config:
   *  - `servisy.spec.ts` zakládá a MAŽE servisy. Vznikl v době, kdy sada
   *    jezdila proti ostré databázi, a pouští se ručně:
   *    `npm run test:e2e:servisy`.
   *  - `prohlizece.spec.ts` potřebuje statický server portálu, který startuje
   *    jen `playwright.prohlizece.config.ts`.
   *  - `onboarding.spec.ts` navíc **registruje účty**. Pouští se ručně:
   *    `npm run test:e2e:onboarding`.
   */
  // e2e/videa točí videa do nápovědy (playwright.videa.config.ts), nejsou to testy.
  testIgnore: [/servisy\.spec\.ts$/, /prohlizece\.spec\.ts$/, /onboarding\.spec\.ts$/, /[\\/]videa[\\/]/],
  // Jedna zakázka se zakládá a pak se s ní pracuje – paralelně by si testy
  // přepisovaly stav pod rukama.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : [["list"]],
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    locale: "cs-CZ",
    timezoneId: "Europe/Prague",
  },
  projects: [
    {
      name: "chromium",
      // Viewport musí být až tady: `devices` ho nastavuje taky a v projektu
      // přebíjí to, co je v globálním `use`. V malém okně se spodní lišta
      // s tlačítky překrývá s hlavičkou a testy klikají do prázdna.
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 1000 } },
    },
  ],
  webServer: {
    command: `npm run dev:web -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    // CSP v režimu Report-Only i na dev serveru – hlídá ji e2e/csp.spec.ts.
    env: { ...(Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined)) as Record<string, string>), JOBI_CSP_DEV: "1" },
    timeout: 120_000,
  },
});
