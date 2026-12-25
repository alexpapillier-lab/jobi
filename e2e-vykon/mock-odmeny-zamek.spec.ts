import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

const JA = "00000000-0000-4000-8000-0000000000a1";

/** Vyplacený měsíc: částky drží, řádky nejdou měnit a stránka řekne proč. */
test("Odměny: vyplacený měsíc je uzavřený", async ({ page }) => {
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  data.service_entitlements.push({ ...data.service_entitlements[0], module: "tym" });
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });

  const d = new Date();
  const mesic = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  const cas = d.toISOString();
  const radek = { zakaznik: "Zkušební zákazník", zarizeni: "Telefon", cena: 300, pravidloId: "p1", pravidlo: "Sklo", komu: "pridal", userId: JA, jmeno: "Kolega", vydanoAt: cas, zapocteno: cas, nabidnuto: true };
  const cors = { "access-control-allow-origin": "*", "content-type": "application/json" };
  await page.route("**/rest/v1/rpc/odmeny_prehled", (route) => route.fulfill({
    status: 200,
    headers: cors,
    body: JSON.stringify({
      zapnuto: true, admin: true, pravidla: [],
      radky: [
        { ...radek, ticketId: "t1", kod: "Z-1", polozkaId: "o1", oprava: "Ochranné sklo", castka: 50, uzavreno: true, doplatek: false },
        { ...radek, ticketId: "t2", kod: "Z-2", polozkaId: "o2", oprava: "Sklo po výplatě", castka: 80, uzavreno: false, doplatek: true },
      ],
      rucni: [{ id: "r1", userId: JA, jmeno: "Kolega", pravidlo: "Sklo", castka: 150, obdobi: mesic, stav: "schvaleno", createdAt: cas, uzavreno: true }],
      lide: [{ userId: JA, jmeno: "Kolega", pocet: 3, castka: 280, pocetRucnich: 1, doplatek: 80, doplatekPocet: 1, doplatekRucnich: 0 }],
      mesice: [{ mesic, userId: JA, jmeno: "Kolega", pocet: 3, castka: 280, doplatek: 80, doplatekPocet: 1 }],
    }),
  }));
  await page.route("**/rest/v1/odmeny_vyplaty*", (route) => route.fulfill({
    status: 200,
    headers: cors,
    body: JSON.stringify([{ user_id: JA, obdobi: mesic, castka: 200, vyplaceno_at: cas, odepsano: 0, pokladna_pohyb_id: null }]),
  }));

  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "odmeny" } })));

  const vyplaceni = page.locator('[data-tour="odmeny-vyplaceni"]');
  await expect(vyplaceni.getByTestId("vyplaceni-uzavreno")).toContainText("měsíc je uzavřený");
  // Co přibylo po výplatě, je převod, ne součást vyplaceného měsíce.
  await expect(vyplaceni.getByTestId("vyplaceni-prevod")).toContainText("+80");

  await vyplaceni.getByRole("button", { name: /Kolega/ }).click();
  await expect(vyplaceni.getByRole("button", { name: /Kolega/ })).toContainText("2 odměny");
  await expect(vyplaceni.getByTestId("rozpis-uzavreno")).toContainText("zrušte vyplacení tlačítkem Zpět");

  const uzavreny = vyplaceni.getByRole("row", { name: /Z-1/ });
  await expect(uzavreny).toContainText("vyplaceno, uzavřeno");
  await expect(uzavreny.getByRole("button", { name: "Vyřadit" })).toHaveCount(0);
  await expect(uzavreny.getByRole("combobox")).toHaveCount(0);

  const doplatek = vyplaceni.getByRole("row", { name: /Z-2/ });
  await expect(doplatek).toContainText("přibylo po výplatě, převede se");
  await expect(doplatek.getByRole("button", { name: "Vyřadit" })).toBeVisible();

  await expect(vyplaceni.getByRole("button", { name: "Smazat", exact: true })).toHaveCount(0);

  let dotaz = "";
  page.once("dialog", (x) => { dotaz = x.message(); void x.dismiss(); });
  await vyplaceni.getByRole("button", { name: "Zpět", exact: true }).click();
  expect(dotaz).toContain("Odměny se odemknou a spočítají podle dnešních pravidel.");
});
