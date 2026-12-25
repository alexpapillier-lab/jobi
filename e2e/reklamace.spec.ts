import { test, expect, type Page, type Browser } from "@playwright/test";
import { prihlasSe, rozbalSekci, testovaciJmeno, zalozZakazku, vidZakazku, vyplnReklamaci, zavriDetail, SERVIS } from "./pomocnici";

/**
 * Reklamace: kód přiděluje databáze (funkce dalsi_cislo_reklamace) a je
 * unikátní. Dřív si ho počítal klient jako „nejvyšší + 1“, takže dvě
 * reklamace založené naráz dostaly stejný kód. Teď by druhou z nich odmítl
 * unikátní index – test proto zakládá obě ve stejnou chvíli a chce vidět obě.
 *
 * Od 6. 10. je „+ Nová reklamace“ plný příjem (okno jako Nová zakázka):
 * popis reklamované závady je povinný a po vytvoření se rovnou otevře detail
 * reklamace. Zakázky a reklamace z testů se nemažou (viz e2e/README.md,
 * Data po testech); rozepsaný koncept žije jen v localStorage kontextu.
 */

async function druhyClovek(browser: Browser): Promise<Page> {
  const kontext = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "cs-CZ" });
  const page = await kontext.newPage();
  await prihlasSe(page, "technik");
  return page;
}

/** Založí reklamaci bez zakázky a počká na její detail (otevře se sám). */
async function zalozReklamaci(page: Page, zakaznik: string, zarizeni: string) {
  await page.getByRole("button", { name: /^(\+ )?Nová reklamace$/ }).click();
  await page.getByRole("button", { name: "Reklamace bez propojení na zakázku" }).click();
  await vyplnReklamaci(page, { zakaznik, zarizeni });
  await page.getByRole("button", { name: "Vytvořit reklamaci" }).click();
  await expect(page.getByText(zakaznik).first()).toBeVisible({ timeout: 30_000 });
}

test("dvě reklamace založené naráz dostanou různé kódy", async ({ page, browser }) => {
  await prihlasSe(page, "owner");
  const technik = await druhyClovek(browser);
  try {
    const jmenoA = testovaciJmeno("Reklamace A");
    const jmenoB = testovaciJmeno("Reklamace B");
    await Promise.all([
      zalozReklamaci(page, jmenoA, "Telefon A (reklamace)"),
      zalozReklamaci(technik, jmenoB, "Telefon B (reklamace)"),
    ]);
    // Obě existují – kdyby se kód srazil, druhá by se nezaložila.
    await expect(page.getByText(jmenoB).first()).toBeVisible({ timeout: 30_000 });
    await expect(technik.getByText(jmenoA).first()).toBeVisible({ timeout: 30_000 });
    // A mají kód ve tvaru R + rok + šest číslic.
    // Bez kotev: v novém vzhledu je kód v záhlaví spolu s tlačítkem kopírování.
    await expect(page.getByText(/\bR\d{8}\b/).first()).toBeVisible();
  } finally {
    await technik.context().close();
  }
});

test("reklamace i její řešení jsou po přenačtení v databázi", async ({ page }) => {
  test.setTimeout(150_000);
  await prihlasSe(page, "owner");
  const jmeno = testovaciJmeno("Reklamace trvanlivost");
  await zalozReklamaci(page, jmeno, "Tablet (reklamace)");

  await page.reload();
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });
  await page.getByRole("button", { name: /^Reklamace/ }).first().click();
  await expect(page.getByText(jmeno).first()).toBeVisible({ timeout: 30_000 });
});

test("neuložená reklamace zůstane ve formuláři, nezmizí", async ({ page }) => {
  test.setTimeout(150_000);
  await prihlasSe(page, "owner");
  const jmeno = testovaciJmeno("Reklamace bez zápisu");

  /* Shodí se jen zakládání reklamací. Vyplněný formulář nesmí zmizet –
     zákazník stojí u pultu a údaje by se musely vyplňovat znovu. */
  await page.route(/\/rest\/v1\/warranty_claims/, (route) =>
    route.request().method() === "GET" ? route.continue() : route.abort("failed"),
  );

  await page.getByRole("button", { name: /^(\+ )?Nová reklamace$/ }).click();
  await page.getByRole("button", { name: "Reklamace bez propojení na zakázku" }).click();
  await vyplnReklamaci(page, { zakaznik: jmeno, zarizeni: "Tablet (bez zápisu)" });
  await page.getByRole("button", { name: "Vytvořit reklamaci" }).click();

  await expect(page.getByText(/Chyba při vytváření reklamace/).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByPlaceholder("Jméno zákazníka")).toHaveValue(jmeno);
  await expect(page.getByPlaceholder("Co zákazník reklamuje – projevy závady, od kdy se objevuje")).not.toHaveValue("");

  await page.unroute(/\/rest\/v1\/warranty_claims/);
  await page.getByRole("button", { name: "Vytvořit reklamaci" }).click();
  await expect(page.getByText(jmeno).first()).toBeVisible({ timeout: 30_000 });
});

test("diagnostika psaná v reklamaci se uloží do napojené zakázky", async ({ page }) => {
  test.setTimeout(180_000);
  await prihlasSe(page, "owner");

  const zakaznik = testovaciJmeno("Reklamace diagnostika");
  const kod = await zalozZakazku(page, { zakaznik, zarizeni: "Notebook (reklamace)" });

  // Reklamace navázaná na zakázku – jen tam se diagnostika napojené zakázky ukazuje.
  await page.getByRole("button", { name: /^(\+ )?Nová reklamace$/ }).click();
  await page.getByPlaceholder("Vyhledat zakázku (kód, zákazník, SN, telefon…)").fill(kod);
  // Jen v okně reklamace – v seznamu za ním je tlačítkem i řádek zakázky.
  await page.getByRole("dialog", { name: "Nová reklamace" }).getByRole("button", { name: new RegExp(kod) }).first().click();
  // Zákazník a zařízení se převezmou ze zakázky; popis závady je povinný.
  await expect(page.getByPlaceholder("např. iPhone 13, notebook")).toHaveValue("Notebook (reklamace)", { timeout: 30_000 });
  await vyplnReklamaci(page, { popis: "Po opravě nejde nabíjet" });
  await page.getByRole("button", { name: "Vytvořit reklamaci" }).click();

  /* Po založení se rovnou otevře detail nové reklamace (jako u zakázky) –
     do seznamu se nejde. Dřív se reklamace hledala v seznamu podle jména
     zákazníka, protože „první R…“ klidně patřilo reklamaci z minulého běhu. */

  // Detail reklamace ukazuje diagnostiku zakázky; dřív se odtud neukládala vůbec.
  // Zakázka se k reklamaci dotahuje celá, což chvíli trvá.
  const protokol = page.getByPlaceholder("Zadejte výsledky diagnostiky zařízení...");
  await expect(protokol).toBeVisible({ timeout: 30_000 });
  const text = `Naměřeno v reklamaci ${Date.now().toString(36)}`;
  await protokol.fill(text);
  await page.waitForTimeout(2000);

  // Až v zakázce po přenačtení je jisté, že to skončilo v databázi.
  await page.reload();
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });
  await vidZakazku(page, kod).first().click();
  // Karta Diagnostika je v detailu sbalená a textové pole se vykreslí až po rozbalení.
  await rozbalSekci(page, "Diagnostika");
  await expect(page.getByPlaceholder("Zadejte výsledky diagnostiky zařízení...").first()).toHaveValue(text, { timeout: 30_000 });
});

test("reklamace, která není reklamací, se převede na zakázku – jednou a s odkazy oběma směry", async ({ page }) => {
  test.setTimeout(240_000);
  await prihlasSe(page, "owner");

  const zakaznik = testovaciJmeno("Reklamace převod");
  const kod = await zalozZakazku(page, { zakaznik, zarizeni: "Telefon (převod reklamace)" });

  await page.getByRole("button", { name: /^(\+ )?Nová reklamace$/ }).click();
  await page.getByPlaceholder("Vyhledat zakázku (kód, zákazník, SN, telefon…)").fill(kod);
  // Jen v okně reklamace – v seznamu za ním je tlačítkem i řádek zakázky.
  await page.getByRole("dialog", { name: "Nová reklamace" }).getByRole("button", { name: new RegExp(kod) }).first().click();
  await expect(page.getByPlaceholder("např. iPhone 13, notebook")).toHaveValue("Telefon (převod reklamace)", { timeout: 30_000 });
  const popis = `Zákazník polil telefon ${Date.now().toString(36)}`;
  await vyplnReklamaci(page, { popis });
  await page.getByRole("button", { name: "Vytvořit reklamaci" }).click();

  // Detail reklamace se otevře sám. Číslo R… se čte z hlavičky detailu (řádek se
  // stavem), ne ze seznamu za ním – tam jsou reklamace z minulých běhů.
  const prevest = page.locator('[data-tour="reklamace-prevest"]:visible');
  await expect(prevest).toBeVisible({ timeout: 30_000 });
  const radekCisla = page.locator('[data-tour="reklamace-stav"]:visible').first().locator("xpath=..");
  const kodReklamace = ((await radekCisla.innerText()).match(/R\d{8}/) ?? [])[0] ?? "";
  expect(kodReklamace).toMatch(/^R\d{8}$/);

  // Komentář napsaný v reklamaci (jde na zdrojovou zakázku) se má při převodu přenést.
  const komentar = `Volat paní Novákové ${Date.now().toString(36)}`;
  await page.getByPlaceholder("Napište interní komentář k zakázce…").fill(komentar);
  await page.getByRole("button", { name: "Přidat komentář" }).click();
  await expect(page.getByText(komentar).first()).toBeVisible({ timeout: 20_000 });

  await prevest.click();
  await expect(page.getByText("Není to reklamace – založit zakázku?")).toBeVisible();
  await page.getByRole("button", { name: "Založit zakázku" }).click();

  // Otevře se nová zakázka s jiným číslem, převzatým popisem a odkazem na reklamaci.
  const podnadpis = page.getByText(new RegExp(`^${zakaznik} · `)).first();
  await expect(podnadpis).toBeVisible({ timeout: 30_000 });
  const hlavicka = podnadpis.locator("xpath=..");
  await expect(hlavicka).toContainText(new RegExp(`${SERVIS.zkratka}\\d{6,}`), { timeout: 15_000 });
  const novyKod = ((await hlavicka.innerText()).match(new RegExp(`${SERVIS.zkratka}\\d{6,}`)) ?? [])[0];
  expect(novyKod).toBeTruthy();
  expect(novyKod).not.toBe(kod);
  await expect(page.getByText(popis).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Vzniklo z reklamace").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(`[Z reklamace ${kodReklamace}] ${komentar}`).first()).toBeVisible({ timeout: 30_000 });

  // Zpět do reklamace: je uzavřená, odkazuje na zakázku a podruhé převést nejde.
  await page.getByRole("button", { name: kodReklamace, exact: true }).first().click();
  await expect(page.getByText(`Převedeno na zakázku ${novyKod}`).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-tour="reklamace-prevest"]:visible')).toHaveCount(0);

  // Po přenačtení drží odkaz databáze, ne paměť okna.
  await page.reload();
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });
  await vidZakazku(page, novyKod!).first().click();
  await expect(page.getByText("Vzniklo z reklamace").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: kodReklamace, exact: true }).first()).toBeVisible();
});

/**
 * Tisk ve webové verzi jde přes skrytý iframe (src/lib/webPrint.ts). Tiskový
 * dialog v testu nemá kdo potvrdit, takže se odchytí HTML, které by se
 * vytisklo (stejně jako v onboarding.spec.ts).
 */
async function zachytavejTisk(page: Page) {
  await page.addInitScript(() => {
    const puvodni = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "srcdoc");
    if (!puvodni?.set) return;
    Object.defineProperty(HTMLIFrameElement.prototype, "srcdoc", {
      configurable: true,
      get() { return puvodni.get?.call(this); },
      set(v: string) {
        (window as unknown as { __tisk?: string }).__tisk = v;
        this.addEventListener("load", () => {
          try { (this as HTMLIFrameElement).contentWindow!.print = () => {}; } catch { /* jiný původ */ }
        }, { once: true });
        puvodni.set!.call(this, v);
      },
    });
  });
}

async function vytiskniZDetailuReklamace(page: Page, dokument: string): Promise<string> {
  await page.evaluate(() => { delete (window as unknown as { __tisk?: string }).__tisk; });
  await page.locator('[data-tour="reklamace-tisk"]:visible').getByRole("button").click();
  const radek = page.getByRole("menu").getByText(dokument, { exact: true }).locator("xpath=ancestor::div[1]");
  await radek.getByRole("button", { name: "Tisk" }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __tisk?: string }).__tisk ?? ""), { timeout: 45_000 })
    .not.toBe("");
  const html = await page.evaluate(() => (window as unknown as { __tisk?: string }).__tisk ?? "");
  return html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
}

/** Po přenačtení stránky otevře reklamaci podle jména zákazníka. */
async function otevriReklamaciPoReloadu(page: Page, zakaznik: string) {
  await page.reload();
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });
  await page.getByRole("button", { name: /^Reklamace/ }).first().click();
  await page.getByText(zakaznik).first().click();
  await expect(page.locator('[data-tour="reklamace-tisk"]:visible')).toBeVisible({ timeout: 30_000 });
}

test("provedený zákrok u reklamace se uloží sám a vytiskne se na výdejce reklamace", async ({ page }) => {
  /*
   * Hlášení ze servisu 15. 10. 2026: „nefunguje přidávání oprav do
   * reklamaček a vytisknutí výdejky reklamace, respektive se tam neuloží ta
   * provedená oprava“. Zákrok se dřív uložil jen tlačítkem „Uložit zákroky“
   * – kdo detail zavřel (jako u zakázky, kde se opravy ukládají samy), o
   * zákrok přišel bez varování. A výdejka reklamace v nabídce tisku vůbec
   * nebyla, jen Přijetí reklamace, které zákroky netiskne.
   */
  test.setTimeout(240_000);
  await zachytavejTisk(page);
  await prihlasSe(page, "owner");
  const zakaznik = testovaciJmeno("Reklamace zákrok");
  await zalozReklamaci(page, zakaznik, "Telefon (zákrok)");

  const zakrok = `Výměna konektoru ${Date.now().toString(36)}`;
  await page.getByRole("button", { name: /Přidat zákrok/ }).click();
  await page.getByPlaceholder("Název zákroku / opravy").last().fill(zakrok);
  await page.getByPlaceholder("0 = zdarma").last().fill("490");

  // Bez „Uložit zákroky“ – rovnou zavřít detail.
  await zavriDetail(page);
  await otevriReklamaciPoReloadu(page, zakaznik);
  await expect(page.getByPlaceholder("Název zákroku / opravy").first()).toHaveValue(zakrok, { timeout: 30_000 });

  // Výdejka reklamace se zákrokem a cenou.
  const vydejka = await vytiskniZDetailuReklamace(page, "Výdejka reklamace");
  expect(vydejka).toContain(zakaznik);
  expect(vydejka).toContain(zakrok);
  expect(vydejka).toMatch(/490/);
  expect(vydejka, "Na výdejce je „undefined“ nebo „NaN“.").not.toMatch(/undefined|\bnull\b|NaN/);

  /*
   * Režim Upravit: „Uložit“ v hlavičce dřív posílal zákroky z chvíle, kdy se
   * úpravy otevřely – zákrok přidaný mezitím tím přepsal zpátky.
   */
  const druhy = `Kalibrace ${Date.now().toString(36)}`;
  await page.getByRole("button", { name: "Upravit", exact: true }).click();
  await page.getByRole("button", { name: /Přidat zákrok/ }).click();
  await page.getByPlaceholder("Název zákroku / opravy").last().fill(druhy);
  await page.waitForTimeout(2500);
  await page.getByRole("button", { name: "Uložit", exact: true }).click();
  await expect(page.getByRole("button", { name: "Upravit", exact: true })).toBeVisible({ timeout: 15_000 });
  await otevriReklamaciPoReloadu(page, zakaznik);
  await expect(page.getByPlaceholder("Název zákroku / opravy").first()).toHaveValue(zakrok, { timeout: 30_000 });
  await expect(page.getByPlaceholder("Název zákroku / opravy").nth(1)).toHaveValue(druhy);
});

test("zákrok u reklamace jde přidat z ceníku – s cenou 0, kterou jde přepsat", async ({ page }) => {
  /*
   * „Ať jde u reklamací přidávat i opravy z ceníku, asi normálně s cenou 0“
   * (majitel, 15. 10. 2026). Výběr je stejný jako u zakázky (párování podle
   * názvu zařízení), jen se oprava u reklamace zákazníkovi neúčtuje.
   *
   * Model s opravou se nevybírá podle jména – ceník testovacího servisu
   * mění i jiné testy. Vezme se první model, který nějakou opravu má.
   */
  test.setTimeout(180_000);
  const relace: { url?: string; apikey?: string; token?: string } = {};
  page.on("request", (r) => {
    if (!r.url().includes("/rest/v1/")) return;
    const h = r.headers();
    if (h["apikey"]) relace.apikey = h["apikey"];
    if (h["authorization"]?.startsWith("Bearer ")) relace.token = h["authorization"].slice(7);
    relace.url = new URL(r.url()).origin;
  });
  await prihlasSe(page, "owner");
  await expect.poll(() => (relace.token && relace.token !== relace.apikey ? "ok" : ""), { timeout: 30_000 }).toBe("ok");
  const cti = async <T,>(cesta: string): Promise<T[]> => {
    const o = await page.request.get(`${relace.url}/rest/v1/${cesta}`, { headers: { apikey: relace.apikey!, Authorization: `Bearer ${relace.token}` } });
    expect(o.status(), await o.text()).toBeLessThan(300);
    return (await o.json()) as T[];
  };
  const modely = await cti<{ id: string; name: string }>(`device_models?select=id,name&service_id=eq.${SERVIS.id}&order=name`);
  const opravy = await cti<{ name: string; model_ids: string[] | null }>(`repairs?select=name,model_ids&service_id=eq.${SERVIS.id}&order=name`);
  const model = modely.find((m) => m.name.trim().length >= 3 && opravy.some((o) => o.name.trim() && (o.model_ids ?? []).includes(m.id)));
  expect(model, "Testovací servis nemá v ceníku žádný model s opravou.").toBeTruthy();
  const nazevOpravy = opravy.find((o) => o.name.trim() && (o.model_ids ?? []).includes(model!.id))!.name;

  const zakaznik = testovaciJmeno("Reklamace z ceníku");
  await zalozReklamaci(page, zakaznik, model!.name);

  await page.locator("[data-zakrok-z-ceniku]:visible").getByRole("button").click();
  await page.getByRole("listbox").getByText(nazevOpravy, { exact: true }).first().click();
  const nazvy = page.getByPlaceholder("Název zákroku / opravy");
  await expect(nazvy.last()).toHaveValue(nazevOpravy);
  await expect(page.getByPlaceholder("0 = zdarma").last()).toHaveValue("0");

  // Ruční zákrok vedle toho dál jde a cena z ceníku se dá přepsat (neuznaná reklamace).
  await page.getByRole("button", { name: /Přidat zákrok/ }).click();
  await nazvy.last().fill("Ruční zákrok");
  await page.getByPlaceholder("0 = zdarma").first().fill("350");

  await zavriDetail(page);
  await otevriReklamaciPoReloadu(page, zakaznik);
  await expect(nazvy.first()).toHaveValue(nazevOpravy, { timeout: 30_000 });
  await expect(page.getByPlaceholder("0 = zdarma").first()).toHaveValue("350");
  await expect(nazvy.nth(1)).toHaveValue("Ruční zákrok");
});

test("reklamace se vytiskne rovnou z karty v seznamu, bez dotazu na neexistující zakázku", async ({ page }) => {
  /*
   * Karta reklamace dřív dostala tiskové tlačítko zakázky: id reklamace šlo
   * do dotažení zakázky, server vrátil PGRST116 a nabídka tisku se vůbec
   * neotevřela. Na to denně narážel průzkumník (pruzkumnik.spec.ts).
   */
  test.setTimeout(150_000);
  await zachytavejTisk(page);
  const chyby: string[] = [];
  page.on("console", (m) => { if (m.type() === "error" && /re-fetching ticket/.test(m.text())) chyby.push(m.text()); });
  await prihlasSe(page, "owner");
  const zakaznik = testovaciJmeno("Reklamace tisk");
  await zalozReklamaci(page, zakaznik, "Telefon (tisk ze seznamu)");
  await zavriDetail(page);

  await page.getByRole("button", { name: /^Reklamace/ }).first().click();
  const tisk = page.getByTitle("Tisk a export dokumentů");
  const karta = page.locator("div", { hasText: zakaznik }).filter({ has: tisk }).last();
  await karta.getByTitle("Tisk a export dokumentů").click();
  const nabidka = page.getByRole("menu");
  // Reklamace má svoje doklady, ne zakázkový a záruční list.
  await expect(nabidka.getByText("Výdejka reklamace", { exact: true })).toBeVisible();
  await expect(nabidka.getByText("Zakázkový list")).toHaveCount(0);
  await page.evaluate(() => { delete (window as unknown as { __tisk?: string }).__tisk; });
  await nabidka.getByText("Přijetí reklamace", { exact: true }).locator("xpath=ancestor::div[1]").getByRole("button", { name: "Tisk" }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __tisk?: string }).__tisk ?? ""), { timeout: 45_000 })
    .toContain(zakaznik);
  // Klik v nabídce neotevřel detail reklamace.
  await expect(page.locator('[data-tour="reklamace-tisk"]:visible')).toHaveCount(0);
  expect(chyby).toEqual([]);
});
