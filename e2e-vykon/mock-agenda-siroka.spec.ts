import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Agenda s panelem techniků: zařízení nesmí mít pár písmen a „přijato …“ nesmí lézt do čísla zakázky. */
test("agenda na běžném monitoru ukáže název zařízení", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 850 });
  const data = vytvorData(12) as Record<string, Record<string, unknown>[]>;
  data.tickets.forEach((t, i) => Object.assign(t, {
    status: "received", title: "AUDIT iPad univerzální 10,9 palce", expected_completion_at: i < 4 ? new Date(Date.now() + (i + 1) * 3_600_000).toISOString() : null,
  }));
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "calendar" } })));
  const agenda = page.getByRole("button", { name: "Agenda", exact: true }).or(page.getByRole("tab", { name: "Agenda", exact: true })).or(page.getByRole("radio", { name: "Agenda", exact: true }));
  await agenda.first().click();
  await page.locator("[data-agenda-group-toggle]").click();
  await expect(page.locator("[data-agenda-row]").nth(8)).toBeVisible();
  // Užší sloupec vynutíme i bez panelu techniků (ten závisí na datech).
  await page.locator(".kl-hlavni").evaluate((e) => { (e as HTMLElement).style.maxWidth = "800px"; });
  // Každý vzhled má vlastní šířky sloupců.
  for (const vzhled of ["kalibr", "puvodni"]) {
  await page.evaluate((v) => { document.documentElement.dataset.ui = v; }, vzhled);
  await page.screenshot({ path: test.info().outputPath(`agenda-${vzhled}.png`) });
  const spatne = await page.locator("[data-agenda-row]").evaluateAll((radky) => radky.flatMap((r) => {
    const z = r.querySelector<HTMLElement>(".kl-zarizeni")!;
    const cas = r.querySelector<HTMLElement>(".kl-cas")!;
    const akce = r.querySelector<HTMLElement>(".kl-akce")!.getBoundingClientRect(), radek = r.getBoundingClientRect();
    return [...(radek.right - akce.right > 40 ? ["vpravo zůstává prázdno"] : []), ...(z.clientWidth < 300 ? [`zařízení má ${z.clientWidth} px`] : []), ...(cas.scrollWidth > cas.clientWidth + 1 ? ["čas přetéká"] : [])];
  }));
  expect(spatne, vzhled).toEqual([]);
  }
});
