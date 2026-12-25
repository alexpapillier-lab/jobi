import { test, expect, type Page } from "@playwright/test";
import { nahodnyTelefon, prihlasSe, rozbalSekci, SERVIS, testovaciJmeno, vidZakazku, zalozZakazku } from "./pomocnici";

/**
 * Peníze: cenová nabídka pro zákazníka a faktura ze zakázky.
 *
 * Obojí končí u zákazníka, takže tichá chyba tady stojí víc než kdekoli jinde
 * v aplikaci.
 */
test.describe.configure({ mode: "serial" });

/** Otevřené okno se zákazníkem. Stejně pojmenovaná pole má i nová zakázka, která zůstává v DOM. */
const formular = (page: Page) => page.locator('[data-upravy-zakaznika="otevreno"]');

const zakaznik = testovaciJmeno("Faktura");
let kod = "";

test("na zakázce jde sestavit cenová nabídka z položek", async ({ page }) => {
  await prihlasSe(page);
  // Detail se po vytvoření otevře sám a rovnou v něm nabídku sestavíme.
  kod = await zalozZakazku(page, { zakaznik, zarizeni: "MacBook (faktura)", popis: "Nejde nabíjet", nechatOtevrene: true });

  await rozbalSekci(page, "Zákaznický portál");
  await expect(page.getByText("Cenová nabídka").first()).toBeVisible({ timeout: 20_000 });
  await page.getByPlaceholder("Vlastní položka").fill("Výměna baterie");
  await page.getByPlaceholder("Kč", { exact: true }).fill("1490");
  await page.locator("#detail-portal").getByRole("button", { name: "Přidat", exact: true }).click();
  await page.getByPlaceholder("Vlastní položka").fill("Práce technika");
  await page.getByPlaceholder("Kč", { exact: true }).fill("300");
  await page.locator("#detail-portal").getByRole("button", { name: "Přidat", exact: true }).click();

  // Součet se dopočítá z položek – to je celý smysl rozpisu.
  // Formát je stejný jako na dokladu a v portálu – „1 790,00 Kč“, ne „1 790 Kč“.
  await expect(page.getByText("1 790,00 Kč").first()).toBeVisible();

  await page.getByRole("button", { name: "Poslat ke schválení" }).click();
  await expect(page.getByText(/Čeká na schválení/).first()).toBeVisible({ timeout: 20_000 });
});

test("ze zakázky jde vystavit faktura", async ({ page }) => {
  await prihlasSe(page);
  await vidZakazku(page, kod).first().click();
  await page.getByRole("button", { name: /Vystavit fakturu/ }).first().click();

  // Otevře se editor faktury s předvyplněným odběratelem. Číslo z řady se
  // přidělí až při vystavení – koncept (i uložený) by jinak v řadě nechal díru.
  await expect(page.getByText("Nová faktura")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("číslo se přidělí při vystavení").first()).toBeVisible();

  // Prázdnou fakturu vystavovat nebudeme – doplníme položku a vystavíme.
  await page.getByPlaceholder("Název položky").first().fill("Oprava (E2E)");
  await page.locator('input[type="number"]').nth(1).fill("1000");
  // Buňka v editoru faktury – getByText by našel i skrytou cenu na kartě zakázky v seznamu za oknem.
  await expect(page.getByRole("cell", { name: "1 000,00 Kč" }).first()).toBeVisible({ timeout: 10_000 });

  await page.getByRole("button", { name: "Vystavit", exact: true }).click();
  // Po vystavení má faktura číslo z řady. Hlášení mizí po pár vteřinách a na
  // pomalém CI ho test nestihl – číslo se proto čte z detailu nebo seznamu,
  // kam se po vystavení přejde.
  const cislo = page.locator('[data-tour="page-invoices"]').getByText(/FV\d{4}-\d{4}/).first();
  await expect(cislo).toBeVisible({ timeout: 30_000 });
  const cisloText = ((await cislo.textContent()) ?? "").match(/FV\d{4}-\d{4}/)?.[0] ?? "";
  expect(cisloText).toMatch(/^FV\d{4}-\d{4}$/);
});

test("zaplacení se ptá na způsob platby a faktura je v denní uzávěrce", async ({ page }) => {
  await prihlasSe(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "invoices" } })));
  await expect(page.getByRole("button", { name: "Uzávěrka" })).toBeVisible({ timeout: 30_000 });

  // Poslední vystavená faktura (z předchozího testu) – otevřít detail a označit zaplacenou hotově.
  // Filtr má v názvu i počet („K úhradě 22“).
  await page.getByRole("button", { name: /^K úhradě/ }).first().click();
  // Jen na stránce Faktury – karty zakázek za ní nesou štítek „Vyfakturováno v FV…“.
  const prvni = page.locator('[data-tour="page-invoices"]').getByText(/^FV\d{4}-\d{4}$/).first();
  await expect(prvni).toBeVisible({ timeout: 20_000 });
  const cislo = (await prvni.textContent())!.trim();
  await prvni.click();
  await page.getByRole("button", { name: "Označit zaplacenou" }).click();
  const dotaz = page.getByRole("dialog", { name: new RegExp(`Jak zákazník zaplatil ${cislo}`) });
  await expect(dotaz).toBeVisible();
  await dotaz.getByRole("button", { name: "Hotově" }).click();
  await expect(page.getByText("Stav změněn na: Zaplaceno").first()).toBeVisible({ timeout: 20_000 });

  // Detail je panel přes seznam – zavřít, jinak klik na Uzávěrku skončí na kulise.
  // Křížek se hledá v detailu: „poslední Zavřít na stránce“ je i křížek trvalé hlášky.
  await page.getByRole("dialog", { name: new RegExp(cislo) }).getByRole("button", { name: "Zavřít", exact: true }).click();
  // Uzávěrka dnešního dne ji má v řádku Hotově.
  await page.getByRole("button", { name: "Uzávěrka" }).click();
  const uzaverka = page.getByRole("dialog", { name: "Denní uzávěrka" });
  await expect(uzaverka).toBeVisible();
  await expect(uzaverka).toContainText(cislo);
  await expect(uzaverka.locator("tfoot")).toContainText("Hotově");

  /* Omylem zaznamenaná úhrada jde vrátit: doklad je znovu k úhradě
     a v historii zůstane, kdo ji vrátil. */
  await uzaverka.getByRole("button", { name: "Zavřít" }).click();
  // Zaplacená faktura už ve filtru „K úhradě“ není – přepnout na všechny.
  await page.locator('[data-tour="page-invoices"]').getByRole("button", { name: /^Vše/ }).first().click();
  await page.locator('[data-tour="page-invoices"]').getByText(cislo, { exact: true }).first().click();
  await page.getByRole("button", { name: /Další akce|Více akcí|Více/ }).first().click();
  await page.getByText("Vrátit úhradu", { exact: true }).first().click();
  await page.getByRole("button", { name: "Vrátit úhradu" }).last().click();
  await expect(page.getByText(`Úhrada ${cislo} vrácena`).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Úhrada vrácena \(zapsaná na/).first()).toBeVisible({ timeout: 20_000 });
});


test("faktura je po přenačtení pořád v databázi", async ({ page }) => {
  test.setTimeout(120_000);
  await prihlasSe(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "invoices" } })));
  await expect(page.getByRole("button", { name: "Uzávěrka" })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: /^K úhradě/ }).first().click();
  // Jen na stránce Faktury – karty zakázek za ní nesou štítek „Vyfakturováno v FV…“.
  const prvni = page.locator('[data-tour="page-invoices"]').getByText(/^FV\d{4}-\d{4}$/).first();
  await expect(prvni).toBeVisible({ timeout: 20_000 });
  const cislo = (await prvni.textContent())!.trim();

  await page.reload();
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });
  /* Hned po přenačtení se událost o přechodu občas ztratí – posluchač ještě
     nemusí být připojený. Proto se posílá, dokud se stránka neotevře. */
  const uzaverka = page.getByRole("button", { name: "Uzávěrka" });
  await expect
    .poll(async () => {
      await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "invoices" } })));
      return uzaverka.isVisible().catch(() => false);
    }, { timeout: 45_000, message: "Stránka Faktury se neotevřela." })
    .toBe(true);
  await expect(page.locator('[data-tour="page-invoices"]').getByText(cislo, { exact: true }).first()).toBeVisible({ timeout: 20_000 });
});

test("faktura, která se neuloží, zůstane rozepsaná v editoru", async ({ page }) => {
  test.setTimeout(150_000);
  await prihlasSe(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "invoices" } })));
  const novaFaktura = page.getByRole("button", { name: "Nová faktura" });
  await expect(novaFaktura).toBeVisible({ timeout: 30_000 });
  await novaFaktura.click();
  await expect(page.getByText("Nová faktura").first()).toBeVisible({ timeout: 30_000 });

  const polozka = `Nepovedený zápis ${Date.now().toString(36)}`;
  await page.getByPlaceholder("Název položky").first().fill(polozka);
  await page.locator('input[type="number"]').nth(1).fill("777");

  /* Shodí se jen zápisy faktur. Rozepsaná faktura nesmí zmizet – účetní
     doklad, který se ztratí mezi kliknutím a chybou, je to nejhorší, co
     může aplikace udělat. */
  await page.route(/\/rest\/v1\/invoices/, (route) =>
    route.request().method() === "GET" ? route.continue() : route.abort("failed"),
  );
  await page.getByRole("button", { name: "Uložit koncept" }).first().click();

  // Chyba se ukáže a rozepsaná položka zůstane na obrazovce.
  await expect(page.getByText(/nepodařilo uložit/i).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByPlaceholder("Název položky").first()).toHaveValue(polozka);

  // Po obnovení spojení jde uložit znovu, bez opisování.
  await page.unroute(/\/rest\/v1\/invoices/);
  await page.getByRole("button", { name: "Uložit koncept" }).first().click();
  await expect(page.getByText("Koncept uložen").first()).toBeVisible({ timeout: 30_000 });

  /* Úklid: koncepty z testů nemají v servisu zůstat. V testovacím servisu
     žádné jiné koncepty nejsou, tak se smažou všechny. Koncept nemá číslo
     z řady, v seznamu je místo něj „Koncept“. */
  await page.getByRole("button", { name: /^Koncepty/ }).first().click();
  for (let i = 0; i < 10; i++) {
    const radek = page.locator('[data-tour="page-invoices"]').getByText(/^Koncept$|^Bez čísla$/).first();
    if ((await radek.count()) === 0) break;
    await radek.click();
    const nabidka = page.getByRole("button", { name: /Další akce|Více akcí|Více/ }).first();
    if ((await nabidka.count()) === 0) break;
    await nabidka.click();
    await page.getByText("Smazat koncept").first().click();
    const potvrzeni = page.getByRole("button", { name: /^Smazat/ }).last();
    if (await potvrzeni.isVisible().catch(() => false)) await potvrzeni.click();
    await expect(page.getByText("Koncept smazán").first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(800);
  }
});

test("e-mail s fakturou: text skládá server, jiná adresa se musí potvrdit", async ({ page }) => {
  test.setTimeout(120_000);
  await prihlasSe(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "invoices" } })));
  await expect(page.getByRole("button", { name: "Uzávěrka" })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: /^K úhradě/ }).first().click();
  await page.locator('[data-tour="page-invoices"]').getByText(/^FV\d{4}-\d{4}$/).first().click();

  // Bez PDF se aplikace zeptá, jestli poslat bez přílohy – tady ano.
  page.on("dialog", (d) => void d.accept());
  let poslano: Record<string, unknown> | null = null;
  await page.route("**/functions/v1/invoice-send-email", async (route) => {
    poslano = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, email_sent: true, priloha: true }) });
  });

  await page.getByRole("button", { name: /^(Odeslat e-mailem|Odeslat znovu)$/ }).first().click();
  const okno = page.getByRole("dialog", { name: "Odeslat fakturu e-mailem" });
  await expect(okno).toBeVisible({ timeout: 20_000 });
  // Předmět ani text se nedají přepsat – je jen náhled šablony.
  await expect(okno.getByTestId("faktura-nahled-mailu")).toContainText("v příloze zasíláme fakturu");
  await expect(okno.locator("textarea")).toHaveCount(0);

  await okno.locator('input[type="email"]').fill("ucetni-e2e@example.com");
  const odeslat = okno.getByRole("button", { name: "Odeslat", exact: true });
  await expect(odeslat).toBeDisabled();
  await okno.getByTestId("faktura-jina-adresa").locator('input[type="checkbox"]').check();
  await expect(odeslat).toBeEnabled();
  await odeslat.click();

  await expect.poll(() => poslano, { timeout: 60_000 }).not.toBeNull();
  expect(poslano!.recipient).toBe("ucetni-e2e@example.com");
  expect(poslano!.jina_adresa).toBe(true);
  expect(poslano).not.toHaveProperty("subject");
  expect(poslano).not.toHaveProperty("body");
});

test("faktura ze zakázky firmy: odběratel je firma a DIČ se vezme z karty", async ({ page }) => {
  test.setTimeout(120_000);
  const osoba = testovaciJmeno("Kontaktní Osoba");
  const firma = `Zkušební firma ${osoba.split(" ").pop()} s.r.o.`;
  await prihlasSe(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "customers" } })));
  await page.locator("[data-novy-zakaznik]:visible").click({ timeout: 30_000 });
  await formular(page).getByLabel("Jméno a příjmení").fill(osoba);
  await formular(page).getByLabel("Telefon").fill(nahodnyTelefon());
  await formular(page).getByLabel("IČO", { exact: true }).fill("12345679");
  await formular(page).getByLabel("DIČ", { exact: true }).fill("CZ12345679");
  await formular(page).getByLabel("Firma", { exact: true }).fill(firma);
  await page.getByRole("button", { name: "Založit zákazníka" }).click();
  const karta = page.locator("[data-karta-zakaznika]:visible").first();
  await expect(karta.getByRole("heading", { name: osoba })).toBeVisible({ timeout: 20_000 });

  await karta.getByRole("button", { name: "+ Nová zakázka" }).click();
  // Známý zákazník se ukáže jako karta, ne jako políčko se jménem.
  await expect(page.getByTitle("Vybrat jiného zákazníka nebo zadat nového")).toBeVisible({ timeout: 20_000 });
  await page.getByPlaceholder("Název nebo typ zařízení…").first().fill("MacBook (firma)");
  await page.getByPlaceholder("Výměna displeje, výměna baterie, diagnostika").first().fill("Zakázka z automatického testu");
  await page.getByRole("button", { name: "Vytvořit zakázku" }).click();
  await page.getByRole("button", { name: /Vystavit fakturu/ }).first().click({ timeout: 30_000 });

  await expect(page.getByText("Nová faktura")).toBeVisible({ timeout: 30_000 });
  // Vyplněného odběratele editor ukazuje jako souhrn, ne jako políčka.
  const editor = page.locator('[data-tour="page-invoices"]');
  await expect(editor.getByText(/IČO 12345679 · DIČ CZ12345679/)).toBeVisible({ timeout: 20_000 });
  await expect(editor.getByText(firma).first()).toBeVisible();
});

test("víc faktur jde označit zaplacené najednou", async ({ page }) => {
  test.setTimeout(120_000);
  const zachyt = { url: "", apikey: "", auth: "" };
  page.on("request", (r) => {
    const h = r.headers();
    if (!r.url().includes("/rest/v1/") || !h["apikey"] || !h["authorization"]) return;
    Object.assign(zachyt, { url: new URL(r.url()).origin, apikey: h["apikey"], auth: h["authorization"] });
  });
  await prihlasSe(page);
  const hlavicky = { apikey: zachyt.apikey, Authorization: zachyt.auth, "Content-Type": "application/json", Prefer: "return=representation" };

  // Dvě vystavené faktury jednoho odběratele rovnou do databáze.
  const odberatel = testovaciJmeno("Hromadná úhrada");
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const o = await page.request.post(`${zachyt.url}/rest/v1/invoices`, {
      headers: hlavicky,
      data: { service_id: SERVIS.id, number: `KONCEPT-e2e-${Date.now()}-${i}`, status: "draft", customer_name: odberatel, issue_date: "2026-12-01", due_date: "2026-12-15", subtotal: 100, total: 100 },
    });
    expect(o.status(), await o.text()).toBeLessThan(300);
    const id = ((await o.json()) as { id: string }[])[0].id;
    ids.push(id);
    // Bez položky databáze doklad vystavit nedovolí.
    const p = await page.request.post(`${zachyt.url}/rest/v1/invoice_items`, { headers: hlavicky, data: { invoice_id: id, name: "Oprava", qty: 1, unit_price: 100, line_total: 100 } });
    expect(p.status(), await p.text()).toBeLessThan(300);
    const v = await page.request.patch(`${zachyt.url}/rest/v1/invoices?id=eq.${id}`, { headers: hlavicky, data: { status: "issued" } });
    expect(v.status(), await v.text()).toBeLessThan(300);
  }

  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "invoices" } })));
  const stranka = page.locator('[data-tour="page-invoices"]');
  await stranka.getByPlaceholder("Číslo, odběratel, IČO, VS nebo částka").fill(odberatel);
  await stranka.getByTestId("faktury-vybrat").click({ timeout: 30_000 });
  const potvrdit = stranka.getByRole("button", { name: "Označit zaplacené", exact: true });
  await expect(potvrdit).toBeDisabled();
  await stranka.getByRole("button", { name: "Vybrat všechny (2)" }).click();
  await potvrdit.click();
  await page.getByRole("dialog", { name: /Jak zákazníci zaplatili/ }).getByRole("button", { name: "Převodem" }).click();
  await expect(page.getByText("Zaplaceno: 2 faktury").first()).toBeVisible({ timeout: 20_000 });
  // Výběr po uložení skončí a v databázi jsou obě zaplacené převodem.
  await expect(potvrdit).toHaveCount(0);
  const po = await page.request.get(`${zachyt.url}/rest/v1/invoices?id=in.(${ids.join(",")})&select=status,payment_method`, { headers: hlavicky });
  expect(await po.json()).toEqual([{ status: "paid", payment_method: "transfer" }, { status: "paid", payment_method: "transfer" }]);
});
