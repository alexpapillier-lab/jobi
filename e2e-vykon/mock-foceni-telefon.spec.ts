import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

/** Stránka pro focení z telefonu (capture.appjobi.com) – soubory z repa, kamera náhradní. */
const ADRESA = "http://foceni.test/?ticket=t1&token=x1&c=TEST1";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

async function otevri(page: Page, kamera: boolean, bezZoomu = false) {
  await page.addInitScript(({ kamera, bezZoomu }) => {
    const devices = { getUserMedia: async () => {
      if (!kamera) throw new DOMException("odmítnuto", "NotAllowedError");
      const c = document.createElement("canvas"); c.width = 320; c.height = 240;
      const g = c.getContext("2d")!; setInterval(() => { g.fillStyle = "#39f"; g.fillRect(0, 0, 320, 240); }, 40);
      const st = c.captureStream(25);
      if (bezZoomu) Object.defineProperty(st.getVideoTracks()[0], "getCapabilities", { value: undefined });
      return st;
    } };
    Object.defineProperty(navigator, "mediaDevices", { value: devices, configurable: true });
  }, { kamera, bezZoomu });
  await page.route("http://foceni.test/**", (r) => r.request().url().includes("capture.js")
    ? r.fulfill({ contentType: "text/javascript", body: readFileSync("capture/capture.js", "utf8") })
    : r.fulfill({ contentType: "text/html; charset=utf-8", body: readFileSync("capture/index.html", "utf8") }));
  await page.goto(ADRESA);
}

test("výpadek při odeslání: česká hláška, fotka zůstane a jde poslat znovu; pak další fotka", async ({ page }) => {
  let pokus = 0;
  await page.route("**/functions/v1/capture-upload", (r) => (++pokus === 1 ? r.abort() : r.fulfill({ json: { ok: true }, headers: { "access-control-allow-origin": "*" } })));
  await otevri(page, true, true);
  await page.locator("#shutterBtn").click();
  await page.locator("#uploadBtn").click();
  await expect(page.locator("#errorMessage")).toContainText("Zkontrolujte připojení k internetu");
  await page.locator("#retryBtn").click();
  await page.locator("#uploadBtn").click();
  await expect(page.locator("#screen-success")).toBeVisible();
  await page.locator("#anotherBtn").click();
  await expect(page.locator("#shutterBtn")).toBeVisible();
});

test("bez kamery: poškozený obrázek dostane hlášku, po „Znovu“ není mrtvá spoušť", async ({ page }) => {
  await otevri(page, false);
  await expect(page.locator("#galleryBtn")).toBeVisible();
  await page.locator("#fileInput").setInputFiles({ name: "a.jpg", mimeType: "image/jpeg", buffer: Buffer.from("neni obrazek") });
  await expect(page.locator("#errorMessage")).toContainText("nepodařilo otevřít");
  await page.locator("#retryBtn").click();
  await page.locator("#fileInput").setInputFiles({ name: "b.png", mimeType: "image/png", buffer: PNG });
  await page.locator("#retakeBtn").click();
  await expect(page.locator("#galleryBtn")).toBeVisible();
  await expect(page.locator("#shutterBtn")).toBeHidden();
});
