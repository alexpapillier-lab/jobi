import { defineConfig, devices } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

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

/**
 * Falešná kamera pro záznam focení z telefonu: Chromium místo kamery přehrává
 * smyčku z fotky e2e/videa/fotky/iphone-13.jpg (s jemným pohybem jako z ruky).
 * Stránka capture/ tak skutečně vyfotí snímek z kamery a odešle ho do zakázky.
 */
function falesnaKamera(): string[] {
  const fotka = resolve("e2e/videa/fotky/iphone-13.jpg");
  const smycka = resolve("test-results/kamera/iphone-13.mjpeg");
  try {
    if (!existsSync(smycka)) {
      mkdirSync(resolve("test-results/kamera"), { recursive: true });
      execFileSync("ffmpeg", [
        "-loglevel", "error", "-y", "-loop", "1", "-i", fotka, "-t", "4", "-r", "15",
        "-vf", "scale=1000:-1,crop=720:1280:140+8*sin(2*PI*t/4):(ih-1280)/2+10*sin(2*PI*t/4+1.3),format=yuvj420p",
        "-q:v", "4", "-f", "mjpeg", smycka,
      ]);
    }
    return ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${smycka}`];
  } catch {
    return [];
  }
}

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
    launchOptions: { args: falesnaKamera() },
    screenshot: "only-on-failure",
  },
  webServer: {
    command: `npm run dev:web -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
