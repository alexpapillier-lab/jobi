import { expect, test } from "@playwright/test";
import { pripojBackend, posliZmenu, vytvorData } from "./mock/backend";

/** Zpráva od kolegy se neoznačí za přečtenou, když je v panelu jen seznam konverzací. */
test("chat na seznamu konverzací zprávu nepřečte, otevřené vlákno ano", async ({ page }) => {
  const data = vytvorData(3) as Record<string, Record<string, unknown>[]>;
  data.service_entitlements.push({ ...data.service_entitlements[0], module: "tym" });
  const service_id = data.services[0].id;
  const zprava = (n: number, text: string) => ({
    id: `99999999-0000-4000-8000-00000000001${n}`, service_id, branch_id: null, recipient_id: null, sender_id: "99999999-0000-4000-8000-000000000009",
    text, mentions: [], attachments: [], pinned: false, created_at: new Date().toISOString(), edited_at: null, deleted_at: null,
  });
  data.chat_messages = [zprava(1, "Ahoj")];
  data.chat_reactions = [];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  let precteno = 0;
  page.on("request", (r) => { if (r.method() === "POST" && r.url().includes("/rpc/chat_precteno")) precteno += 1; });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobi:chat-otevrit", { detail: {} })));
  const chat = page.locator("[data-chat-panel]");
  await expect(chat.getByText("Ahoj").last()).toBeVisible();
  await page.bringToFront();
  await page.waitForTimeout(400);
  let pred = precteno;
  posliZmenu(data as never, "chat_messages", zprava(2, "Vidím to"));
  await expect.poll(() => precteno).toBeGreaterThan(pred);

  await chat.getByRole("button", { name: "Zpět na konverzace" }).click();
  await page.waitForTimeout(400);
  pred = precteno;
  posliZmenu(data as never, "chat_messages", zprava(3, "Zákazník čeká u pultu"));
  await page.waitForTimeout(1_000);
  expect(precteno).toBe(pred);
});
