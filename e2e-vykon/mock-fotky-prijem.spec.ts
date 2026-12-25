import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/**
 * Fotky z telefonu při příjmu: odkaz patří ke konceptu, takže přežije
 * obnovení stránky, druhé otevření QR ho jen prodlouží a po založení se
 * fotky připojí. Když se připojit nepodaří, uživatel se to dozví.
 */
test("fotky z telefonu přežijí obnovení stránky a připojí se k zakázce", async ({ page }) => {
  await pripojBackend(page, vytvorData(20), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const hlavicky = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" };
  const volani: { fce: string; telo: Record<string, unknown> }[] = [];
  await page.route("**/functions/v1/capture-*", async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 200, headers: hlavicky, body: "ok" });
    const fce = new URL(req.url()).pathname.split("/").pop()!;
    const telo = req.postDataJSON() as Record<string, unknown>;
    volani.push({ fce, telo });
    if (fce === "capture-create-token") {
      const token = (telo.token as string | undefined) ?? "foto-1";
      return route.fulfill({ status: 200, headers: hlavicky, body: JSON.stringify({ token, url: `https://capture.test/?token=${token}` }) });
    }
    if (fce === "capture-list-draft") return route.fulfill({ status: 200, headers: hlavicky, body: JSON.stringify({ ok: true, urls: ["https://jobi-mock.test/a.jpg"] }) });
    return route.fulfill({ status: 500, headers: hlavicky, body: JSON.stringify({ error: "výpadek" }) });
  });
  await page.route("**/rest/v1/tickets*", async (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.fallback();
    const ted = new Date().toISOString();
    return route.fulfill({ status: 201, headers: hlavicky, body: JSON.stringify({ version: 1, deleted_at: null, created_at: ted, updated_at: ted, ...(req.postDataJSON() as object) }) });
  });
  const pocet = (fce: string) => volani.filter((v) => v.fce === fce).length;

  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });

  const prijem = page.locator(".zk-prijem");
  const otevri = async () => { await page.getByRole("button", { name: "Nová zakázka" }).first().click(); await prijem.waitFor(); };
  await otevri();
  await prijem.getByPlaceholder("Jan Novák").fill("Zkušební Zákazník");
  await prijem.getByPlaceholder("+420 777 123 456").fill("+420777000111");
  await prijem.getByPlaceholder("Název nebo typ zařízení…").last().fill("Telefon");
  await prijem.getByPlaceholder("Výměna displeje, výměna baterie, diagnostika").last().fill("Nejde nabíjet");
  const qr = prijem.getByRole("button", { name: "Vyfotit z telefonu (QR)" });
  await qr.dispatchEvent("click"); // v rohu může být přes tlačítko hláška
  await expect.poll(() => pocet("capture-list-draft")).toBeGreaterThan(0);

  await page.reload();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await otevri();
  await expect(prijem.getByAltText("QR fotka 1")).toBeVisible();
  await qr.dispatchEvent("click"); // v rohu může být přes tlačítko hláška
  await expect.poll(() => volani.filter((v) => v.fce === "capture-create-token").map((v) => v.telo.token)).toEqual([undefined, "foto-1"]);
  await page.getByRole("button", { name: /^Zavřít \(1 fotka\)/ }).click();

  await prijem.getByRole("button", { name: /^Vytvořit/ }).click();
  await expect(page.getByText(/fotky z telefonu se k ní nepodařilo připojit/)).toBeVisible();
  expect(volani.filter((v) => v.fce === "capture-claim-draft").map((v) => v.telo.token)).toEqual(["foto-1", "foto-1"]);
});
