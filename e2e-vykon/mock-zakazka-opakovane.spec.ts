import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/**
 * Příjem dvou zařízení, při kterém vypadává spojení. První zakázka se uloží,
 * ale odpověď se ztratí; druhá se napoprvé neuloží vůbec. Ať člověk klikne
 * na Vytvořit kolikrát chce, vzniknou právě dvě.
 */
test("opakované Vytvořit po výpadku nezaloží zakázku dvakrát", async ({ page }) => {
  await pripojBackend(page, vytvorData(20), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const ulozene = new Map<string, Record<string, unknown>>();
  let pokus = 0;
  const hlavicky = { "access-control-allow-origin": "*", "content-type": "application/json" };
  await page.route("**/rest/v1/tickets*", async (route) => {
    const req = route.request();
    if (req.method() === "GET") {
      const id = /^eq\.(.+)$/.exec(new URL(req.url()).searchParams.get("id") ?? "")?.[1];
      const radek = id ? ulozene.get(id) : undefined;
      if (!radek) return route.fallback();
      const jeden = (req.headers()["accept"] ?? "").includes("vnd.pgrst.object");
      return route.fulfill({ status: 200, headers: hlavicky, body: JSON.stringify(jeden ? radek : [radek]) });
    }
    if (req.method() !== "POST") return route.fallback();
    pokus += 1;
    const telo = req.postDataJSON() as Record<string, unknown>;
    if (pokus === 3) return route.abort("failed"); // druhé zařízení: neuloženo
    const id = String(telo.id ?? crypto.randomUUID());
    if (ulozene.has(id)) {
      return route.fulfill({ status: 409, headers: hlavicky, body: JSON.stringify({ code: "23505", message: 'duplicate key value violates unique constraint "tickets_pkey"' }) });
    }
    const ted = new Date().toISOString();
    ulozene.set(id, { version: 1, deleted_at: null, created_at: ted, updated_at: ted, ...telo, id });
    if (pokus === 1) return route.abort("failed"); // první zařízení: uloženo, odpověď se ztratila
    return route.fulfill({ status: 201, headers: hlavicky, body: JSON.stringify(ulozene.get(id)) });
  });

  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "Nová zakázka" }).first().click();

  const prijem = page.locator(".zk-prijem");
  await prijem.getByPlaceholder("Jan Novák").fill("Zkušební Zákazník");
  await prijem.getByPlaceholder("+420 777 123 456").fill("+420777000111");
  for (const [i, nazev] of ["První telefon", "Druhý telefon"].entries()) {
    if (i > 0) await prijem.getByRole("button", { name: /Přidat (další )?zařízení/ }).first().click();
    await prijem.getByPlaceholder("Název nebo typ zařízení…").last().fill(nazev);
    await prijem.getByPlaceholder("Výměna displeje, výměna baterie, diagnostika").last().fill("Nejde nabíjet");
  }

  const vytvorit = prijem.getByRole("button", { name: /^Vytvořit/ });
  for (const ceka of [1, 3, 4]) {
    await vytvorit.click();
    await expect.poll(() => pokus, { timeout: 15_000 }).toBeGreaterThanOrEqual(ceka);
    if (ceka < 4) await expect(vytvorit).toBeEnabled();
  }
  await expect.poll(() => [...ulozene.values()].map((z) => z.title).sort()).toEqual(["Druhý telefon", "První telefon"]);
  await expect(prijem.getByPlaceholder("Jan Novák")).toHaveValue("");
});
