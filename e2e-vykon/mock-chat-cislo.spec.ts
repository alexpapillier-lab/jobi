import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Číslo zakázky napsané rukou (bez našeptávače) jde v chatu rozkliknout. */
test("číslo zakázky v chatu otevře zakázku", async ({ page }) => {
  const data = vytvorData(3) as Record<string, Record<string, unknown>[]>;
  data.service_entitlements.push({ ...data.service_entitlements[0], module: "tym" });
  const t = data.tickets[1];
  Object.assign(t, { code: "IRP26000050", deleted_at: null, ukazka: false });
  const zprava = (id: string, text: string, created_at: string) => ({
    id, service_id: t.service_id, branch_id: null, recipient_id: null, sender_id: "99999999-0000-4000-8000-000000000009",
    text, mentions: [], attachments: [], pinned: false, created_at, edited_at: null, deleted_at: null,
  });
  data.chat_messages = [
    zprava("99999999-0000-4000-8000-000000000011", "Mrkni na IRP26000050, prosím", "2026-12-01T09:00:00Z"),
    zprava("99999999-0000-4000-8000-000000000012", "a IRP26009999", "2026-12-01T09:01:00Z"),
  ];
  data.chat_reactions = [];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.locator('button[aria-label*="hat"]').last().click();
  const chat = page.locator("[data-chat-panel]");
  await chat.getByRole("button", { name: "IRP26009999" }).click();
  await expect(page.getByText("Zakázka IRP26009999 v servisu není.")).toBeVisible();
  await chat.getByRole("button", { name: "IRP26000050" }).click();
  await expect(page.locator('[data-tour="detail-upravit"]')).toBeVisible();
});
