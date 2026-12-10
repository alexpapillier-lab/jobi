import { test, expect, type Page } from "@playwright/test";
import { funkce, prihlasSe, testovaciJmeno } from "./pomocnici";

/**
 * API na faktury (`/v1/invoices`, edge funkce api-invoices) – celá cesta:
 * token se vydá v aplikaci, faktura vznikne přes API a servis ji vidí
 * v aplikaci s označením „přes API“.
 *
 * Jednotkově je ověřená validace a výpočty (src/lib/fakturyApi.test.ts),
 * číslování, vazby na servis a webhooky v SQL (supabase/tests/api_faktury.sql).
 * Tady jde o to, že to drží pohromadě přes skutečnou edge funkci a UI.
 *
 * Výhradně v E2E testovacím servisu. Faktury z testu se stornují (koncept →
 * vystavit → storno), zaplacená faktura nevzniká, protože jít stornovat nejde.
 * PDF se zkouší jen tolerantně: bez Cloudflare (lokální Supabase v CI) vrací 503.
 */

/** Cesta veřejného API → edge funkce (výřez `MAPA` z jobi-api-worker.js). */
const CESTY_API: Record<string, string> = {
  invoices: "api-invoices",
  "invoices/status": "api-invoices/status",
  "invoices/pdf": "api-invoices/pdf",
  "invoices/html": "api-invoices/html",
};

function api(cesta: string): string {
  const verejne = process.env.E2E_API_URL?.trim().replace(/\/+$/, "");
  if (verejne) return `${verejne}/${cesta}`;
  const [jmeno, dotaz] = cesta.split("?", 2);
  const cil = CESTY_API[jmeno];
  if (!cil) throw new Error(`Neznámá cesta veřejného API: ${jmeno}`);
  return funkce(cil) + (dotaz ? `?${dotaz}` : "");
}

const PREDPONA = "E2E faktury API";
let token = "";
let nazevTokenu = "";
let cisloFaktury = "";
let externi = "";

async function otevriApi(page: Page): Promise<boolean> {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings" } })));
  const hledani = page.getByPlaceholder("Hledat v nastavení…");
  await expect(hledani).toBeVisible({ timeout: 20_000 });
  await hledani.fill("token");
  const sekce = page.getByRole("button", { name: /› Jobi Web a API$/ }).first();
  const nic = page.getByText("Nic nenalezeno");
  await expect(sekce.or(nic).first()).toBeVisible({ timeout: 20_000 });
  if (!(await sekce.isVisible())) await sekce.waitFor({ state: "visible", timeout: 10_000 }).catch(() => {});
  if (!(await sekce.isVisible())) {
    await hledani.fill("");
    return false;
  }
  await sekce.click();
  await hledani.fill("");
  // Klíče, faktury a zápis jsou na záložce Napojení programů (bez API záložka není).
  const napojeni = page.locator(`[data-tour="api-zalozka-napojeni"]`);
  const vypnuto = page.getByText("Jobi Web ani API nejsou pro tenhle servis zapnuté");
  await expect(napojeni.or(vypnuto).first()).toBeVisible({ timeout: 20_000 }).catch(() => {});
  if (await napojeni.isVisible()) await napojeni.click();
  return true;
}

/** Odvolá tokeny z dřívějších běhů – servis má strop 10 tokenů. */
async function uklidStareTokeny(page: Page): Promise<void> {
  for (let i = 0; i < 12; i++) {
    const radek = page
      .locator("[data-token-radek]")
      .filter({ hasText: new RegExp(`^${PREDPONA}`) })
      .filter({ has: page.getByRole("button", { name: "Odvolat" }) });
    if (!(await radek.isVisible().catch(() => false))) return;
    await radek.getByRole("button", { name: "Odvolat" }).click();
    await expect(page.getByText("Token odvolán")).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(400);
  }
}

test.describe.configure({ mode: "serial" });

test("Nastavení: faktury přes API a token s rozsahem pro faktury", async ({ page }) => {
  test.setTimeout(150_000);
  await prihlasSe(page);
  const sekce = await otevriApi(page);
  const fakturyApi = page.getByText("Faktury přes API", { exact: true });
  // Sekce se ukáže až po načtení nároků servisu (API + Fakturace).
  if (sekce) await fakturyApi.waitFor({ state: "visible", timeout: 20_000 }).catch(() => {});
  test.skip(!sekce || !(await fakturyApi.isVisible().catch(() => false)), "Servis nemá API a Fakturaci.");

  // Výchozí stav faktury z API – volba se načte ze service_settings.
  await expect(page.getByRole("radio", { name: /Uložit jako koncept/ })).toBeEnabled({ timeout: 20_000 });
  await expect(page.getByRole("radio", { name: /Rovnou vystavit/ })).toBeVisible();

  await uklidStareTokeny(page);
  const nazev = testovaciJmeno(PREDPONA);
  nazevTokenu = nazev;
  await page.getByPlaceholder("K čemu token je (např. web, pokladna)…").fill(nazev);
  await page.getByRole("checkbox", { name: /Vystavovat faktury a měnit jejich stav/ }).check();
  await page.getByRole("button", { name: /Vytvořit token/ }).click();
  await expect(page.getByText("Token vytvořen. Uložte si ho teď.")).toBeVisible({ timeout: 20_000 });
  token = (await page.locator("pre").filter({ hasText: /^jobi_/ }).first().innerText()).trim();
  expect(token).toMatch(/^jobi_[0-9a-f]{64}$/);
  await page.getByRole("button", { name: "Mám ho uložený" }).click();
  await expect(page.locator("[data-token-radek]").filter({ hasText: nazev })).toContainText("invoices:write");
});

test("API: koncept, idempotence, duplicita, vystavení, HTML a PDF", async ({ request }) => {
  test.skip(!token, "Token se nepodařilo vytvořit.");
  test.setTimeout(120_000);
  const auth = { Authorization: `Bearer ${token}` };
  externi = testovaciJmeno("E2E-ESHOP").replace(/\s+/g, "-").slice(0, 90);
  const telo = {
    external_id: externi,
    status: "draft",
    customer: { name: "E2E Zákazník API", email: "e2e-faktura@example.cz" },
    items: [{ name: "E2E oprava přes API", qty: 1, unit_price: 1000 }],
  };
  const vystav = (klic: string | null, data: unknown) =>
    request.post(api("invoices"), {
      headers: { ...auth, "Content-Type": "application/json", ...(klic ? { "Idempotency-Key": klic } : {}) },
      data,
      failOnStatusCode: false,
    });

  // Bez Idempotency-Key se faktura nevystaví – číslo z řady se nesmí spálit dvakrát.
  expect((await vystav(null, telo)).status()).toBe(400);

  const klic = `e2e-faktura-${Date.now()}`;
  const prvni = await vystav(klic, telo);
  expect(prvni.status()).toBe(201);
  const faktura = (await prvni.json()).invoice;
  expect(faktura.status).toBe("draft");
  expect(faktura.source).toBe("api");
  expect(faktura.external_id).toBe(externi);
  expect(faktura.number).toMatch(/^FV[A-Z]?\d{4}-\d{4}$/);
  expect(faktura.items).toHaveLength(1);
  cisloFaktury = faktura.number;

  const opakovani = await vystav(klic, telo);
  expect(opakovani.status()).toBe(201);
  expect(opakovani.headers()["idempotency-replayed"]).toBe("true");
  expect((await opakovani.json()).invoice.id).toBe(faktura.id);

  // Jiný klíč, stejná objednávka e-shopu → druhá faktura nevznikne.
  const duplicita = await vystav(`${klic}-2`, telo);
  expect(duplicita.status()).toBe(409);
  expect((await duplicita.json()).invoice.number).toBe(cisloFaktury);

  // Čtení podle external_id.
  const detail = await request.get(api(`invoices?external_id=${encodeURIComponent(externi)}`), { headers: auth, failOnStatusCode: false });
  expect(detail.status()).toBe(200);
  expect((await detail.json()).invoice.number).toBe(cisloFaktury);

  const stav = (action: string) =>
    request.post(api("invoices/status"), {
      headers: { ...auth, "Content-Type": "application/json" },
      data: { external_id: externi, action },
      failOnStatusCode: false,
    });
  // Koncept nejde označit jako zaplacený.
  expect((await stav("paid")).status()).toBe(409);
  const vystaveno = await stav("issue");
  expect(vystaveno.status()).toBe(200);
  expect((await vystaveno.json()).invoice.status).toBe("issued");

  // HTML dokladu nese číslo faktury.
  const html = await request.get(api(`invoices/html?number=${encodeURIComponent(cisloFaktury)}`), { headers: auth, failOnStatusCode: false });
  expect(html.status()).toBe(200);
  expect(await html.text()).toContain(cisloFaktury);

  // PDF: 200 tam, kde je Cloudflare Browser Rendering, jinak 503 s radou použít /html.
  const pdf = await request.get(api(`invoices/pdf?number=${encodeURIComponent(cisloFaktury)}`), { headers: auth, failOnStatusCode: false });
  expect([200, 503]).toContain(pdf.status());
  if (pdf.status() === 200) expect(pdf.headers()["content-type"]).toContain("application/pdf");

});

test("aplikace: faktura z API je v seznamu a v detailu je „přes API“", async ({ page }) => {
  test.skip(!cisloFaktury, "Faktura přes API nevznikla.");
  test.setTimeout(120_000);
  await prihlasSe(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "invoices" } })));
  const stranka = page.locator('[data-tour="page-invoices"]');
  await expect(stranka).toBeVisible({ timeout: 30_000 });
  await stranka.getByText(cisloFaktury, { exact: true }).first().click();
  await expect(page.getByText(`přes API · ${externi}`)).toBeVisible({ timeout: 20_000 });
});

test("storno přes API a odvolání tokenu", async ({ page, request }) => {
  test.skip(!token, "Token nevznikl.");
  test.setTimeout(120_000);
  if (externi) {
    const stav = () =>
      request.post(api("invoices/status"), {
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        data: { external_id: externi, action: "cancel" },
        failOnStatusCode: false,
      });
    const storno = await stav();
    expect(storno.status()).toBe(200);
    expect((await storno.json()).result).toBe("updated");
    // Opakované storno nic nemění – jde ho bezpečně poslat znovu.
    expect((await (await stav()).json()).result).toBe("unchanged");
  }
  await prihlasSe(page);
  expect(await otevriApi(page), "sekce Jobi Web a API").toBe(true);
  const radek = page
    .locator("[data-token-radek]")
    .filter({ hasText: nazevTokenu })
    .filter({ has: page.getByRole("button", { name: "Odvolat" }) });
  await expect(radek).toBeVisible({ timeout: 20_000 });
  await radek.getByRole("button", { name: "Odvolat" }).click();
  await expect(page.getByText("Token odvolán")).toBeVisible({ timeout: 20_000 });
  const po = await request.get(api("invoices?limit=1"), { headers: { Authorization: `Bearer ${token}` }, failOnStatusCode: false });
  expect(po.status()).toBe(401);
  token = "";
});
