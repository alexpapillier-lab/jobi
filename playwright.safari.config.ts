import { defineConfig, devices } from "@playwright/test";

/** Proklikání aplikace v Safari nad falešnými daty – viz e2e-safari/proklikani.spec.ts. */
const PORT = 5199;

export default defineConfig({
  testDir: "./e2e-safari",
  fullyParallel: true,
  workers: process.env.CI ? 3 : 4,
  retries: 0,
  timeout: 120_000,
  reporter: [["list"]],
  use: {
    ...devices[process.env.PROHLIZEC === "chromium" ? "Desktop Chrome" : "Desktop Safari"],
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: "cs-CZ",
    timezoneId: "Europe/Prague",
    screenshot: "only-on-failure",
  },
  webServer: {
    command:
      "VITE_SUPABASE_URL=http://jobi-mock.test VITE_SUPABASE_PUBLISHABLE_KEY=mock-anon VITE_SUPABASE_ANON_KEY=mock-anon " +
      "npx vite build --config vite.config.web.ts --outDir dist-web-safari --emptyOutDir --logLevel error && " +
      `python3 -m http.server ${PORT} --bind 127.0.0.1 --directory dist-web-safari`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
  },
});
