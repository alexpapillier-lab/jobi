import { expect, test, type Page } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

async function prihlas(page: Page) {
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
}

/** Tři zakázky po 1 000 Kč se slevou 10 %, pokladna zapnutá, první zakázka otevřená. */
async function otevriZakazku(page: Page) {
  const data = vytvorData(3) as Record<string, Record<string, unknown>[]>;
  const servis = data.services[0].id;
  data.service_settings = [{ service_id: servis, config: { pokladna: true } }];
  data.pokladny = [{ id: "99999999-0000-4000-8000-000000000001", service_id: servis, branch_id: null, nazev: "Hlavní", pocatecni_stav: 0, poradi: 0, archivovana_at: null }];
  data.invoices = [];
  for (const t of data.tickets) {
    Object.assign(t, { status: "received", ukazka: false, deleted_at: null, discount_type: "percentage", discount_value: 10, performed_repairs: [{ id: "r1", name: "Výměna displeje", type: "manual", price: 1000 }] });
  }
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.route("**/rest/v1/tickets*", async (route) => {
    const req = route.request();
    if (req.method() !== "PATCH") return route.fallback();
    const id = /^eq\.(.+)$/.exec(new URL(req.url()).searchParams.get("id") ?? "")?.[1];
    await new Promise((r) => setTimeout(r, 300));
    const radek = data.tickets.find((t) => t.id === id);
    if (radek) Object.assign(radek, req.postDataJSON());
    return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: JSON.stringify(radek ? [radek] : []) });
  });
  await prihlas(page);
  await page.locator('[data-tour="orders-list"]').getByText(String(data.tickets[0].code)).first().click();
  await expect(page.getByRole("button", { name: /^Zaplatit 900/ })).toBeVisible();
  return data;
}

/** Sleva se ukládá se zpožděním; okno platby otevřené hned po změně nesmí chtít starou cenu. */
test("po změně slevy chce okno platby hned novou částku", async ({ page }) => {
  await otevriZakazku(page);
  await page.getByPlaceholder("%", { exact: true }).fill("20");
  await page.getByRole("button", { name: /^Zaplatit/ }).click();
  const okno = page.getByRole("dialog").filter({ hasText: "K zaplacení" });
  await expect(okno).toBeVisible();
  // Hned, ne až po opravě na pozadí.
  expect((await okno.innerText()).replace(/\s/g, " ")).toMatch(/K zaplacení\s*800/);
});

/**
 * Okno je otevřené a zakázka se na pozadí načte znovu (třeba po uložení slevy).
 * Platba musí nést „zaplaceno dosud“ z otevření okna: jen tak server pozná,
 * že mezitím zaplatilo jiné zařízení, a nezapíše platbu podruhé.
 */
test("načtení na pozadí nezmění, s čím se okno platby otevřelo", async ({ page }) => {
  const data = await otevriZakazku(page);
  let nacteniPlateb = 0;
  page.on("request", (r) => { if (r.method() === "GET" && r.url().includes("/rest/v1/pokladna_pohyby")) nacteniPlateb++; });
  const zapisy: Record<string, unknown>[] = [];
  await page.route("**/rest/v1/rpc/pokladna_zaplatit", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    zapisy.push(route.request().postDataJSON());
    return route.fulfill({ status: 409, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: JSON.stringify({ code: "PT409", message: "Zakázku mezitím zaplatil někdo jiný (zaplaceno je teď 50,00 Kč). Zkontrolujte částku a zaplaťte znovu.", details: null, hint: null }) });
  });
  await page.getByPlaceholder("%", { exact: true }).fill("20");
  await page.getByRole("button", { name: /^Zaplatit/ }).click();
  const okno = page.getByRole("dialog").filter({ hasText: "K zaplacení" });
  await expect(okno).toBeVisible();
  const predtim = nacteniPlateb;
  // Jiné zařízení mezitím zapíše 50 Kč.
  data.pokladna_pohyby = [{ id: "99999999-0000-4000-8000-000000000002", service_id: data.services[0].id, pokladna_id: data.pokladny[0].id, ticket_id: data.tickets[0].id, invoice_id: null, smer: "prijem", druh: "zakazka", puvodni_druh: null, castka: 50, zpusob: "cash", storno_id: null, created_at: new Date().toISOString() }];
  await expect.poll(() => nacteniPlateb, { message: "zakázka se na pozadí načetla znovu" }).toBeGreaterThan(predtim);
  await page.waitForTimeout(500);
  await okno.getByRole("button", { name: /^Zaplaceno/ }).click();
  await expect(page.getByText(/Zakázku mezitím zaplatil někdo jiný/).first()).toBeVisible();
  await expect(okno).toBeHidden();
  expect(zapisy.map((z) => z.p_zaplaceno_dosud)).toEqual([0]);
});

/** Servis s více firmami: obsluha musí vidět, čí terminál vzít, a u firmy bez EET se zeptat. */
test("okno platby ukáže firmu a její terminál", async ({ page }) => {
  let firma: Record<string, unknown> | null = { nazev: "Druhá opravna s.r.o.", kod: "DO", eet: true };
  const dotazy: Record<string, unknown>[] = [];
  await otevriZakazku(page);
  await page.route("**/rest/v1/rpc/platba_firma", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    dotazy.push(route.request().postDataJSON());
    return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: JSON.stringify(firma) });
  });
  await page.route("**/rest/v1/eet_nastaveni*", (route) => route.request().method() === "GET"
    ? route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: JSON.stringify([{ id: "e1", firma_id: null, branch_id: null, rezim: "jobi", prostredi: "produkce" }]) })
    : route.fallback());
  const okno = page.getByRole("dialog").filter({ hasText: "K zaplacení" });
  const stitek = okno.locator("[data-firma-platby]");
  await page.getByRole("button", { name: /^Zaplatit/ }).click();
  await expect(stitek).toContainText("Platba jde pod firmu");
  await expect(stitek).toContainText("Druhá opravna s.r.o. (DO)");
  await okno.getByRole("button", { name: "Kartou" }).click();
  await expect(stitek).toContainText("Použijte terminál firmy");
  if (process.env.SNIMEK) await page.screenshot({ path: process.env.SNIMEK });
  expect(dotazy[0].p_ticket_id).toBeTruthy();
  await okno.getByRole("button", { name: "Zrušit" }).click();
  // Jediná firma: nic navíc.
  firma = null;
  await page.getByRole("button", { name: /^Zaplatit/ }).click();
  await expect(okno).toBeVisible();
  await page.waitForTimeout(300);
  await expect(stitek).toHaveCount(0);
});

test("hotovost: menší částka neprojde, po zaplacení zůstane vidět, kolik vrátit", async ({ page }) => {
  await otevriZakazku(page);
  const zapisy: Record<string, unknown>[] = [];
  await page.route("**/rest/v1/rpc/pokladna_zaplatit", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    zapisy.push(route.request().postDataJSON());
    return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: JSON.stringify({ id: "88888888-0000-4000-8000-000000000001" }) });
  });
  await page.getByRole("button", { name: /^Zaplatit/ }).click();
  const okno = page.getByRole("dialog").filter({ hasText: "K zaplacení" });
  await okno.getByPlaceholder("nepovinné").fill("500");
  await okno.getByRole("button", { name: /^Zaplaceno/ }).click();
  await expect(okno).toContainText("Doplaťte rozdíl");
  expect(zapisy).toHaveLength(0);
  await okno.getByPlaceholder("nepovinné").fill("1000");
  await okno.getByRole("button", { name: /^Zaplaceno/ }).click();
  await expect(okno).toBeHidden();
  expect(zapisy).toHaveLength(1);
  const vratit = page.getByText(/Vrátit zákazníkovi 100/);
  await expect(vratit).toBeVisible();
  await page.waitForTimeout(3500);
  await expect(vratit).toBeVisible();
  await page.getByRole("button", { name: "Vráceno", exact: true }).click();
  await expect(vratit).toHaveCount(0);
});

test("platba kartou ukáže variabilní symbol vystavené faktury, jinak poradí", async ({ page }) => {
  const data = await otevriZakazku(page);
  data.faktury_auto_nastaveni = [{ service_id: data.services[0].id, zapnuto: true, stav_key: "issued", rezim: "vystavit", platne_od: null, tisk_po_zaplaceni: true }];
  const okno = page.getByRole("dialog").filter({ hasText: "K zaplacení" });
  const symbol = okno.locator("[data-vs-terminal]");
  await page.getByRole("button", { name: /^Zaplatit/ }).click();
  await expect(okno).toBeVisible();
  await expect(symbol).toHaveCount(0);
  await okno.getByRole("button", { name: "Kartou" }).click();
  await expect(symbol).toContainText("Vystavit fakturu a ukázat variabilní symbol");
  await okno.getByRole("button", { name: "Zrušit" }).click();

  const id = "aaaa1111-0000-4000-8000-0000000000ab";
  data.invoices = [{ id, service_id: data.services[0].id, ticket_id: data.tickets[0].id, branch_id: null, kind: "invoice", status: "issued", number: "FV2027-0123", variable_symbol: "120270123", total: 900, customer_name: "Zkušební Zákazník", deleted_at: null }];
  data.invoice_tickets = [{ invoice_id: id, ticket_id: data.tickets[0].id, service_id: data.services[0].id, aktivni: true }];
  await page.getByRole("button", { name: /^Zaplatit/ }).click();
  await okno.getByRole("button", { name: "Kartou" }).click();
  await expect(symbol).toContainText("120270123");
  await expect(symbol).toContainText("Faktura FV2027-0123");
  if (process.env.SNIMEK_VS) await okno.screenshot({ path: process.env.SNIMEK_VS });
  await okno.getByRole("button", { name: "Hotově" }).click();
  await expect(symbol).toHaveCount(0);
});

/**
 * Po zaplacení se vystavená automatická faktura rovnou vytiskne; koncept,
 * vypnutá volba ani záloha netisknou. Tisk ve webu = print() skrytého rámu.
 */
for (const p of [
  { nazev: "vystavená faktura se vytiskne", rezim: "vystavit", tisk: true, stavFaktury: "paid", tisku: 1 },
  { nazev: "koncept se netiskne", rezim: "vystavit", tisk: true, stavFaktury: "draft", tisku: 0 },
  { nazev: "vypnutá volba netiskne", rezim: "vystavit", tisk: false, stavFaktury: "paid", tisku: 0 },
]) {
  test(`po zaplacení: ${p.nazev}`, async ({ page }) => {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" };
    await page.addInitScript(() => {
      const w = window as unknown as { __tisky: string[] };
      w.__tisky = [];
      const puvodni = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow")!;
      Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
        configurable: true,
        get(this: HTMLIFrameElement) {
          const win = puvodni.get!.call(this) as Window | null;
          if (win && this.title === "Tiskový náhled") win.print = () => { w.__tisky.push(win.document.body.innerText); };
          return win;
        },
      });
    });
    const data = await otevriZakazku(page);
    const zakazka = data.tickets[0];
    const fakturaId = "aaaa1111-0000-4000-8000-0000000000aa";
    data.faktury_auto_nastaveni = [{ service_id: data.services[0].id, zapnuto: true, stav_key: "issued", rezim: p.rezim, platne_od: null, tisk_po_zaplaceni: p.tisk }];
    data.invoices = [{ id: fakturaId, service_id: data.services[0].id, ticket_id: zakazka.id, branch_id: null, firma_id: null, kind: "invoice", status: p.stavFaktury, number: "FV2027-0001", variable_symbol: "120270001", issue_date: "2027-01-04", due_date: "2027-01-18", currency: "CZK", subtotal: 900, vat_amount: 0, total: 900, rounding: 0, supplier_name: "Zkušební servis", customer_name: "Zkušební Zákazník", paid_at: "2027-01-04T10:00:00Z", payment_method: "cash", deleted_at: null, related_invoice_id: null }];
    data.invoice_items = [{ id: "p1", invoice_id: fakturaId, sort_order: 0, name: "Výměna displeje", qty: 1, unit: "ks", unit_price: 900, vat_rate: 0, line_total: 900 }];
    const volani: Record<string, unknown>[] = [];
    await page.route("**/functions/v1/faktury-automaticky", async (route) => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 200, headers: cors });
      volani.push(route.request().postDataJSON());
      return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ ok: true, vysledek: { stav: "hotovo", duvod: p.stavFaktury === "draft" ? "koncept" : null, zprava: null, invoice_id: fakturaId, cislo: "FV2027-0001" } }) });
    });
    await page.route("**/rest/v1/rpc/pokladna_zaplatit", (route) => route.request().method() === "POST"
      ? route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ id: "99999999-0000-4000-8000-000000000003", service_id: data.services[0].id, pokladna_id: data.pokladny[0].id, ticket_id: zakazka.id, smer: "prijem", druh: "zakazka", castka: 900, zpusob: "cash", created_at: new Date().toISOString() }) })
      : route.fallback());
    await page.route("**/rest/v1/rpc/change_ticket_status", (route) => route.request().method() === "POST"
      ? route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ ...zakazka, status: "issued" }) })
      : route.fallback());
    // Nastavení se čte při návratu do okna – teď už je v datech.
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.waitForTimeout(500);
    await page.getByRole("button", { name: /^Zaplatit/ }).click();
    await page.getByRole("dialog").filter({ hasText: "K zaplacení" }).getByRole("button", { name: /^Zaplaceno/ }).click();
    await expect.poll(() => volani.length).toBeGreaterThan(0);
    const tisky = () => page.evaluate(() => (window as unknown as { __tisky: string[] }).__tisky);
    if (p.tisku) {
      await expect.poll(async () => (await tisky()).length, { timeout: 10_000 }).toBe(p.tisku);
      const text = (await tisky())[0];
      expect(text).toContain("FV2027-0001");
      expect(text).toContain("Výměna displeje");
      expect(text).toContain("Uhrazeno");
    } else {
      if (p.stavFaktury === "draft") await expect(page.getByText(/Faktura je zatím koncept/).first()).toBeVisible();
      await page.waitForTimeout(1500);
    }
    // Ani po chvíli se nic nevytiskne podruhé.
    await page.waitForTimeout(500);
    expect(await tisky()).toHaveLength(p.tisku);
  });
}

/** Moduly se po obnovení teprve načítají; dočasné „nemáte“ nesmí uživatele odhodit na Zakázky. */
test("obnovení na novou verzi vrátí uživatele na Faktury", async ({ page }) => {
  await pripojBackend(page, vytvorData(3), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await prihlas(page);
  await page.route("**/rest/v1/service_entitlements*", async (route) => { await new Promise((r) => setTimeout(r, 800)); await route.fallback(); });
  await page.evaluate(() => sessionStorage.setItem("jobi:po-obnove", JSON.stringify({ stranka: "invoices", at: Date.now() })));
  await page.reload();
  await expect(page.getByRole("button", { name: /Nová faktura/ }).first()).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(1500);
  await expect(page.getByRole("button", { name: /Nová faktura/ }).first()).toBeVisible();
});

/** Faktura přímo z okna platby: až na klepnutí, bez změny stavu, tisk po zaplacení právě jednou. */
async function pripravVystaveni(page: Page, v: { storno?: boolean; stary?: boolean; rpc?: Record<string, unknown> | null; vysledek?: Record<string, unknown>; zpozdeni?: number; cenaFaktury?: number }) {
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" };
  if (v.stary) await page.addInitScript(() => localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ app: { vzhled: "stary", novyVzhled: false } })));
  await page.addInitScript(() => {
    const w = window as unknown as { __tisky: string[] };
    w.__tisky = [];
    const puvodni = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow")!;
    Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
      configurable: true,
      get(this: HTMLIFrameElement) {
        const win = puvodni.get!.call(this) as Window | null;
        if (win && this.title === "Tiskový náhled") win.print = () => { w.__tisky.push(win.document.body.innerText); };
        return win;
      },
    });
  });
  const data = await otevriZakazku(page);
  expect(await page.evaluate(() => document.documentElement.getAttribute("data-ui"))).toBe(v.stary ? null : "kalibr");
  const servis = data.services[0].id as string;
  const zakazka = data.tickets[0];
  const id = "aaaa1111-0000-4000-8000-0000000000ac";
  Object.assign(data.services[0], { vat_payer: false, prices_include_vat: true });
  data.faktury_auto_nastaveni = [{ service_id: servis, zapnuto: true, stav_key: "issued", rezim: "vystavit", platne_od: null, tisk_po_zaplaceni: true }];
  if (v.storno) {
    const stara = "aaaa1111-0000-4000-8000-0000000000ab";
    data.invoices = [{ id: stara, service_id: servis, ticket_id: zakazka.id, branch_id: null, firma_id: null, kind: "invoice", status: "cancelled", number: "FV2027-0100", variable_symbol: "120270100", total: 900, currency: "CZK", deleted_at: null }];
    data.faktury_auto_zakazky = [{ ticket_id: zakazka.id, service_id: servis, stav: "hotovo", duvod: "vystaveno", zprava: null, invoice_id: stara, cislo: "FV2027-0100" }];
  }
  const pocty = { rpc: 0, fce: 0 };
  const platby: Record<string, unknown>[] = [];
  const stavy: unknown[] = [];
  await page.route("**/rest/v1/rpc/faktura_auto_pred_platbou", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    pocty.rpc++;
    if (v.rpc === null) return route.fulfill({ status: 404, headers: cors, body: JSON.stringify({ code: "PGRST202", message: "Could not find the function" }) });
    return route.fulfill({ status: 200, headers: cors, body: JSON.stringify(v.rpc ?? { stav: "ceka" }) });
  });
  await page.route("**/functions/v1/faktury-automaticky", async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 200, headers: cors });
    pocty.fce++;
    if (v.zpozdeni) await new Promise((r) => setTimeout(r, v.zpozdeni));
    if (!v.vysledek && !(data.invoices ?? []).some((i) => i.status !== "cancelled")) {
      const total = v.cenaFaktury ?? 900;
      data.invoices = [{ id, service_id: servis, ticket_id: zakazka.id, branch_id: null, firma_id: null, kind: "invoice", zdroj: "auto", status: "issued", number: "FV2027-0123", variable_symbol: "120270123", issue_date: "2027-01-04", due_date: "2027-01-18", currency: "CZK", subtotal: total, vat_amount: 0, total, rounding: 0, supplier_name: "Zkušební servis", customer_name: "Zkušební Zákazník", deleted_at: null, related_invoice_id: null }];
      data.invoice_items = [{ id: "p1", invoice_id: id, sort_order: 0, name: "Výměna displeje", qty: 1, unit: "ks", unit_price: total, vat_rate: 0, line_total: total }];
      data.invoice_tickets = [{ invoice_id: id, ticket_id: zakazka.id, service_id: servis, aktivni: true }];
      if (v.storno) data.faktury_auto_zakazky = [{ ticket_id: zakazka.id, service_id: servis, stav: "hotovo", duvod: "vystaveno", zprava: null, invoice_id: id, cislo: "FV2027-0123" }];
    }
    return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ ok: true, vysledek: v.vysledek ?? { stav: "hotovo", duvod: "vystaveno", zprava: null, invoice_id: id, cislo: "FV2027-0123" } }) });
  });
  await page.route("**/rest/v1/rpc/pokladna_zaplatit", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    platby.push(route.request().postDataJSON());
    const platna = data.invoices?.find((i) => i.status !== "cancelled");
    if (platna) Object.assign(platna, { status: "paid", paid_at: "2027-01-04T10:00:00Z", payment_method: "card" });
    return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ id: "99999999-0000-4000-8000-000000000003", service_id: servis, pokladna_id: data.pokladny[0].id, ticket_id: zakazka.id, smer: "prijem", druh: "faktura", castka: 900, zpusob: "card", created_at: new Date().toISOString() }) });
  });
  await page.route("**/rest/v1/rpc/change_ticket_status", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    stavy.push(route.request().postDataJSON());
    return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ ...zakazka, status: "issued" }) });
  });
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: /^Zaplatit/ }).click();
  const okno = page.getByRole("dialog").filter({ hasText: "K zaplacení" });
  await okno.getByRole("button", { name: "Kartou" }).click();
  const tisky = () => page.evaluate(() => (window as unknown as { __tisky: string[] }).__tisky);
  return { okno, symbol: okno.locator("[data-vs-terminal]"), tlacitko: okno.getByRole("button", { name: /Vystavit fakturu a ukázat/ }), pocty, platby, stavy, tisky };
}

// Oba vzhledy: starý používá část servisů dál.
for (const [vzhled, stary] of [["nový vzhled", false], ["starý vzhled", true]] as const) {
  test(`${vzhled}: faktura z okna platby: dvojklik vystaví jednu, po zaplacení se vytiskne jednou`, async ({ page }) => {
    const t = await pripravVystaveni(page, { stary, zpozdeni: 700 });
    await expect(t.tlacitko).toBeVisible();
    await page.waitForTimeout(400);
    expect(t.pocty.rpc, "samotná volba Kartou nic nevystaví").toBe(0);
    if (process.env.SNIMKY) await t.okno.screenshot({ path: `${process.env.SNIMKY}/${stary ? "stary" : "novy"}-1-nabidka.png` });
    await t.tlacitko.dblclick();
    await expect(t.okno.getByRole("button", { name: "Vystavuji fakturu…" })).toBeDisabled();
    await expect(t.okno.getByRole("button", { name: /^Zaplaceno/ })).toBeDisabled();
    await expect(t.symbol).toContainText("120270123");
    if (process.env.SNIMKY) await t.okno.screenshot({ path: `${process.env.SNIMKY}/${stary ? "stary" : "novy"}-2-symbol.png` });
    expect(t.pocty).toEqual({ rpc: 1, fce: 1 });
    expect(t.stavy, "stav zakázky se vystavením nemění").toHaveLength(0);
    expect(await t.tisky(), "před zaplacením se netiskne").toHaveLength(0);
    await t.okno.getByRole("button", { name: /^Zaplaceno/ }).click();
    await expect.poll(async () => (await t.tisky()).length, { timeout: 10_000 }).toBe(1);
    expect((await t.tisky())[0]).toContain("FV2027-0123");
    expect(t.platby).toHaveLength(1);
    expect(t.platby[0]).toMatchObject({ p_druh: "faktura", p_invoice_id: "aaaa1111-0000-4000-8000-0000000000ac", p_zpusob: "card", p_castka: 900, p_zaplaceno_dosud: 0 });
    expect(t.stavy).toHaveLength(1);
    await page.waitForTimeout(1500);
    expect(await t.tisky()).toHaveLength(1);
    await expect(page.getByText(/Automaticky vytvořena faktura/)).toHaveCount(0);
  });

  test(`${vzhled}: po stornu se při platbě hotově vystaví a vytiskne nová faktura`, async ({ page }) => {
    const t = await pripravVystaveni(page, { stary, storno: true });
    await t.okno.getByRole("button", { name: "Hotově" }).click();
    expect(t.pocty.rpc, "před zaplacením se nic nevystaví").toBe(0);
    await t.okno.getByRole("button", { name: /^Zaplaceno/ }).click();
    await expect.poll(async () => (await t.tisky()).length, { timeout: 10_000 }).toBe(1);
    expect((await t.tisky())[0]).toContain("FV2027-0123");
    expect(t.platby).toHaveLength(1);
    expect(t.platby[0]).toMatchObject({ p_druh: "zakazka", p_zpusob: "cash" });
    expect(t.pocty.rpc).toBe(1);
    expect(t.stavy).toHaveLength(1);
  });

  test(`${vzhled}: když se po stornu nová faktura nevystaví, platba platí a důvod je vidět`, async ({ page }) => {
    const t = await pripravVystaveni(page, { stary, storno: true, rpc: { stav: "preskoceno", duvod: "neuplne", zprava: "Faktura se nevystavila: v Nastavení chybí údaje firmy." } });
    await t.okno.getByRole("button", { name: "Hotově" }).click();
    await t.okno.getByRole("button", { name: /^Zaplaceno/ }).click();
    await expect(page.getByText(/nová faktura po stornu se nevystavila.*chybí údaje firmy/)).toBeVisible();
    expect(t.platby).toHaveLength(1);
    await expect.poll(() => t.stavy.length).toBe(1);
  });

  test(`${vzhled}: běžná platba hotově si o fakturu navíc neříká`, async ({ page }) => {
    const t = await pripravVystaveni(page, { stary });
    await t.okno.getByRole("button", { name: "Hotově" }).click();
    await t.okno.getByRole("button", { name: /^Zaplaceno/ }).click();
    await expect.poll(() => t.stavy.length).toBe(1);
    await expect.poll(async () => (await t.tisky()).length, { timeout: 10_000 }).toBe(1);
    expect(t.pocty.rpc).toBe(0);
  });

  test(`${vzhled}: faktura z okna platby: důvod nevystavení je vidět a platit jde dál`, async ({ page }) => {
    const t = await pripravVystaveni(page, { stary, vysledek: { stav: "preskoceno", duvod: "neuplne", zprava: "Faktura se nevystavila: u zakázky chybí jméno zákazníka.", invoice_id: null, cislo: null } });
    await t.tlacitko.click();
    await expect(t.okno.getByRole("alert").filter({ hasText: "chybí jméno zákazníka" })).toBeVisible();
    if (process.env.SNIMKY) await t.okno.screenshot({ path: `${process.env.SNIMKY}/${stary ? "stary" : "novy"}-3-duvod.png` });
    await expect(t.okno.getByRole("button", { name: /^Zaplaceno/ })).toBeEnabled();
  });

  test(`${vzhled}: faktura z okna platby: server bez migrace poradí přepnout stav`, async ({ page }) => {
    const t = await pripravVystaveni(page, { stary, rpc: null });
    await t.tlacitko.click();
    await expect(t.symbol).toContainText("zakázku nejdřív přepněte na");
    await expect(t.tlacitko).toHaveCount(0);
    expect(t.pocty.fce).toBe(0);
  });

  test(`${vzhled}: faktura z okna platby: zavřené okno se samo neotevře a faktura se ohlásí`, async ({ page }) => {
    const t = await pripravVystaveni(page, { stary, zpozdeni: 900 });
    await t.tlacitko.click();
    await t.okno.getByRole("button", { name: "Zrušit" }).click();
    await expect(page.getByText(/Faktura FV2027-0123 je vystavená, zakázka zatím není zaplacená/).first()).toBeVisible();
    await expect(t.okno).toHaveCount(0);
    await page.getByRole("button", { name: /^Zaplatit/ }).click();
    await t.okno.getByRole("button", { name: "Kartou" }).click();
    await expect(t.symbol).toContainText("120270123");
    expect(t.pocty.rpc).toBe(1);
  });

  test(`${vzhled}: okno platby upozorní, že se cena od vystavení faktury změnila`, async ({ page }) => {
    const t = await pripravVystaveni(page, { stary, cenaFaktury: 700 });
    await t.tlacitko.click();
    await expect(t.okno.locator("[data-zmena-ceny]")).toContainText("faktura FV2027-0123");
    if (process.env.SNIMKY) await t.okno.screenshot({ path: `${process.env.SNIMKY}/${stary ? "stary" : "novy"}-4-zmena-ceny.png` });
  });
}
