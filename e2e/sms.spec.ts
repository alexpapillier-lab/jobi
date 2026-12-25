import { test, expect, type Page, type Route } from "@playwright/test";
import { prihlasSe, SERVIS } from "./pomocnici";

/**
 * SMS chaty v aplikaci: co uživatel uvidí, když je balíček vyčerpaný.
 *
 * ODSUD NEODEJDE ANI JEDNA SMS. Twilio číslo je dnes neplatné a odesílání
 * stojí peníze, takže se edge funkce `sms-send` v těchhle testech nikdy
 * nezavolá doopravdy – `page.route` ji zachytí a odpoví místo ní. Pojistka
 * `zakazSit` navíc shodí test, kdyby se cokoli pokusilo sáhnout přímo na
 * api.twilio.com nebo api.resend.com.
 *
 * Testovací servis SMS zřízené nemá (číslo se kupuje a platí měsíčně), takže
 * se předstírá i telefonní číslo a nárok na modul – jinak by se obrazovka
 * SMS chatů vůbec nevykreslila. Data v databázi se přitom nemění: všechno
 * jsou odpovědi podstrčené v prohlížeči.
 *
 * Co se tu ověřuje doopravdy: že se hláška ze serveru dostane k uživateli
 * celá (ne jako „Chyba 402“) a že rozepsaný text zůstane v políčku, aby se
 * dal poslat znovu po přechodu na vyšší tarif.
 */

const CISLO_SERVISU = "+420700000000";
const KONVERZACE = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const TELEFON = "+420777123456";
const HLASKA_VYCERPANO =
  "Balíček SMS je vyčerpaný (300 z 300 za tento měsíc). Další zprávy půjdou odeslat po přechodu na vyšší tarif nebo od příštího měsíce.";

/** Odpoví jako PostgREST: `.maybeSingle()` chce objekt, běžný select pole. */
async function odpovez(route: Route, radky: unknown[]): Promise<void> {
  const accept = route.request().headers()["accept"] ?? "";
  const jeden = accept.includes("pgrst.object");
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(jeden ? radky[0] ?? null : radky),
  });
}

/** Cokoli jiného než čtení (PATCH read_at, doplnění jména) jen odkývne. */
async function prazdneOk(route: Route): Promise<void> {
  await route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" });
}

/**
 * Tvrdá pojistka: kdyby se cokoli pokusilo obejít mock a jít rovnou
 * k poskytovateli, test spadne místo toho, aby poslal zprávu.
 */
async function zakazSit(page: Page, poruseni: string[]): Promise<void> {
  for (const vzor of ["**://api.twilio.com/**", "**://api.resend.com/**"]) {
    await page.route(vzor, async (route) => {
      poruseni.push(route.request().url());
      await route.abort();
    });
  }
}

/**
 * Předstírá zřízené SMS: telefonní číslo servisu, nárok na modul a jednu
 * konverzaci. Nároky se berou skutečné a jen se k nim přidá `sms` – kdyby
 * se podstrčily celé, přišel by servis v aplikaci o zbytek modulů.
 */
async function predstirejSms(page: Page): Promise<void> {
  await page.route(/\/rest\/v1\/service_phone_numbers/, (route) =>
    odpovez(route, [{ id: "e2e-sms", service_id: SERVIS.id, twilio_number: CISLO_SERVISU, active: true }]),
  );

  await page.route(/\/rest\/v1\/service_entitlements/, async (route) => {
    const odpoved = await route.fetch();
    let telo: unknown;
    try {
      telo = await odpoved.json();
    } catch {
      telo = [];
    }
    const radky = Array.isArray(telo) ? [...telo] : [];
    if (!radky.some((r) => (r as { module?: string }).module === "sms")) {
      radky.push({ module: "sms", active: true, valid_until: null, quota: 300 });
    }
    await route.fulfill({ response: odpoved, body: JSON.stringify(radky) });
  });

  await page.route(/\/rest\/v1\/sms_conversations/, async (route) => {
    if (route.request().method() !== "GET") return prazdneOk(route);
    await odpovez(route, [
      {
        id: KONVERZACE,
        service_id: SERVIS.id,
        customer_phone: TELEFON,
        customer_name: "E2E Vyčerpaný balíček",
        ticket_id: null,
        updated_at: new Date().toISOString(),
        archived: false,
      },
    ]);
  });

  // Seznam SMS chatů jde jedním RPC (migrace 20270108100000_sms_prehled).
  await page.route(/\/rest\/v1\/rpc\/sms_prehled/, async (route) => {
    const archiv = (route.request().postDataJSON() as { p_archiv?: boolean } | null)?.p_archiv === true;
    await odpovez(route, archiv ? [] : [
      {
        id: KONVERZACE,
        customer_phone: TELEFON,
        customer_name: "E2E Vyčerpaný balíček",
        ticket_id: null,
        updated_at: new Date().toISOString(),
        archived: false,
        zobrazene_jmeno: "E2E Vyčerpaný balíček",
        customer_id: null,
        ticket_code: null,
        ticket_status: null,
        ticket_zarizeni: null,
        posledni_text: "Dobry den, je uz zakazka hotova?",
        posledni_smer: "inbound",
        posledni_at: new Date(Date.now() - 3_600_000).toISOString(),
        posledni_stav: null,
        posledni_chyba: null,
        neprectene: 0,
      },
    ]);
  });

  await page.route(/\/rest\/v1\/sms_messages/, async (route) => {
    if (route.request().method() !== "GET") return prazdneOk(route);
    await odpovez(route, [
      {
        id: "11111111-1111-1111-1111-111111111111",
        conversation_id: KONVERZACE,
        direction: "inbound",
        body: "Dobry den, je uz zakazka hotova?",
        sent_at: new Date(Date.now() - 3_600_000).toISOString(),
        read_at: new Date().toISOString(),
        status: null,
      },
    ]);
  });
}

/**
 * Otevře SMS chaty a vybere předstíranou konverzaci.
 *
 * Na lištu se nejdřív najede myší: sbalená lišta se při najetí rozbalí a
 * tlačítka se přitom posunou. Klik bez najetí dopadne do místa, kde tlačítko
 * bylo před rozbalením, a nic se nestane.
 */
async function otevriChat(page: Page): Promise<void> {
  await page.locator('[aria-label="Hlavní navigace"]').first().hover();
  const polozka = page.getByRole("button", { name: "SMS chaty" }).first();
  await expect(polozka).toBeVisible();
  await page.waitForTimeout(700); // dokud lišta neustálí šířku
  await polozka.click();
  // Myš pryč z lišty, ať se zase sbalí – rozbalená leží přes seznam
  // konverzací a klik do něj by dopadl na ni.
  await page.mouse.move(900, 500);
  await page.waitForTimeout(700);
  await expect(page.getByText("E2E Vyčerpaný balíček").first()).toBeVisible();
  await page.getByText("E2E Vyčerpaný balíček").first().click();
  await expect(page.getByPlaceholder("Napište zprávu…")).toBeVisible();
}

test.describe("SMS chaty", () => {
  test("vyčerpaný balíček: uživatel uvidí celou hlášku a text mu zůstane", async ({ page }) => {
    const poruseni: string[] = [];
    await zakazSit(page, poruseni);
    await predstirejSms(page);

    // Odeslání se nikam neposílá – edge funkce odpoví přesně tím, co vrací
    // sms-send při vyčerpaném balíčku (402 + quota_exceeded).
    const pokusy: string[] = [];
    await page.route("**/functions/v1/sms-send", async (route) => {
      pokusy.push(route.request().postData() ?? "");
      await route.fulfill({
        status: 402,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ error: HLASKA_VYCERPANO, quota_exceeded: true, used: 300, limit: 300 }),
      });
    });

    await prihlasSe(page);
    await otevriChat(page);

    const policko = page.getByPlaceholder("Napište zprávu…");
    await policko.fill("Vaše zakázka je hotová, můžete si ji vyzvednout.");
    await page.getByRole("button", { name: "Odeslat" }).click();

    // Hláška o vyčerpaném balíčku musí dojít celá: uživatel z ní pozná, že
    // nemá klikat znovu, ale připlatit si nebo počkat na nový měsíc.
    await expect(page.getByText(/Balíček SMS je vyčerpaný/)).toBeVisible();
    await expect(page.getByText(/vyšší tarif/)).toBeVisible();

    // Rozepsaný text se vrátí do políčka – jinak by ho uživatel psal znovu.
    await expect(policko).toHaveValue("Vaše zakázka je hotová, můžete si ji vyzvednout.");

    /* A neodeslaná zpráva nesmí zůstat viset v chatu jako odeslaná – jinak
       by si servis myslel, že zákazník ví. Hledá se bublina (div); samotný
       text najde `getByText` i v políčku, kam se právě vrátil. */
    const bublina = page.getByText("Vaše zakázka je hotová, můžete si ji vyzvednout.", { exact: true }).and(page.locator("div"));
    await expect(bublina).toHaveCount(0);

    expect(pokusy, "aplikace poslala právě jeden požadavek na sms-send").toHaveLength(1);
    expect(poruseni, "nic nesmí jít přímo k poskytovateli").toEqual([]);
  });

  test("chyba poskytovatele se ukáže i s podrobností, ne jako holý kód", async ({ page }) => {
    const poruseni: string[] = [];
    await zakazSit(page, poruseni);
    await predstirejSms(page);

    await page.route("**/functions/v1/sms-send", (route) =>
      route.fulfill({
        status: 502,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ error: "Operátor zprávu odmítl (kód 30003). Zkontrolujte číslo zákazníka nebo mu zavolejte.", code: 30003 }),
      }),
    );

    await prihlasSe(page);
    await otevriChat(page);

    await page.getByPlaceholder("Napište zprávu…").fill("Zkouška");
    await page.getByRole("button", { name: "Odeslat" }).click();

    await expect(page.getByText(/Operátor zprávu odmítl \(kód 30003\)/)).toBeVisible();
    expect(poruseni).toEqual([]);
  });

  test("pojistka platformy (vypínač nebo strop): uživatel uvidí srozumitelnou hlášku a text mu zůstane", async ({ page }) => {
    const poruseni: string[] = [];
    await zakazSit(page, poruseni);
    await predstirejSms(page);

    // sms-send, když SMS zastaví pojistka (migrace 20261229100000): 429 + code „pojistka“.
    await page.route("**/functions/v1/sms-send", (route) =>
      route.fulfill({
        status: 429,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ error: "Odesílání SMS je v jobi dočasně pozastavené. Zkuste to prosím později.", code: "pojistka", duvod: "vypnuto" }),
      }),
    );

    await prihlasSe(page);
    await otevriChat(page);

    const pole = page.getByPlaceholder("Napište zprávu…");
    await pole.fill("Zkouška pojistky");
    await page.getByRole("button", { name: "Odeslat" }).click();

    await expect(page.getByText(/dočasně pozastavené/)).toBeVisible();
    await expect(pole).toHaveValue("Zkouška pojistky");
    expect(poruseni).toEqual([]);
  });

  test("zpráva, která projde, se ukáže v chatu", async ({ page }) => {
    const poruseni: string[] = [];
    await zakazSit(page, poruseni);
    await predstirejSms(page);

    await page.route("**/functions/v1/sms-send", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({
          message_id: "22222222-2222-2222-2222-222222222222",
          conversation_id: KONVERZACE,
          twilio_sid: "SM_e2e_test",
        }),
      }),
    );

    await prihlasSe(page);
    await otevriChat(page);

    const policko = page.getByPlaceholder("Napište zprávu…");
    await policko.fill("Zakazka je hotova, muzete si ji vyzvednout.");
    await page.getByRole("button", { name: "Odeslat" }).click();

    await expect(page.getByText("Zakazka je hotova, muzete si ji vyzvednout.")).toBeVisible();
    // Políčko se vyprázdní, ať se stejná zpráva neodešle dvakrát.
    await expect(policko).toHaveValue("");
    expect(poruseni).toEqual([]);
  });
  test("seznam: náhled poslední zprávy, hledání, záložka Nepřečtené a archivace v hlavičce", async ({ page }) => {
    const poruseni: string[] = [];
    await zakazSit(page, poruseni);
    await predstirejSms(page);
    const zaklad = {
      customer_name: null, ticket_id: null, updated_at: new Date().toISOString(), archived: false, customer_id: null,
      ticket_status: null, ticket_zarizeni: null, posledni_stav: null, posledni_chyba: null,
    };
    // Registrováno později → má přednost před výchozím mockem z predstirejSms.
    await page.route(/\/rest\/v1\/rpc\/sms_prehled/, async (route) => {
      const archiv = (route.request().postDataJSON() as { p_archiv?: boolean } | null)?.p_archiv === true;
      await odpovez(route, archiv ? [] : [
        { ...zaklad, id: KONVERZACE, customer_phone: TELEFON, zobrazene_jmeno: "E2E Vyčerpaný balíček", ticket_code: "E2E-77",
          posledni_text: "Muzu si to vyzvednout dnes?", posledni_smer: "inbound", posledni_at: new Date().toISOString(), neprectene: 2 },
        { ...zaklad, id: "aaaaaaaa-bbbb-cccc-dddd-ffffffffffff", customer_phone: "+420777123457", zobrazene_jmeno: "E2E Přečtený zákazník", ticket_code: null,
          posledni_text: "Oprava je hotova", posledni_smer: "outbound", posledni_at: new Date(Date.now() - 86_400_000 * 3).toISOString(),
          posledni_stav: "undelivered", posledni_chyba: "30003", neprectene: 0 },
      ]);
    });

    await prihlasSe(page);
    await page.locator('[aria-label="Hlavní navigace"]').first().hover();
    await page.waitForTimeout(700);
    await page.getByRole("button", { name: "SMS chaty" }).first().click();
    await page.mouse.move(900, 500);
    await page.waitForTimeout(700);

    const radky = page.getByTestId("sms-konverzace");
    await expect(radky).toHaveCount(2);
    await expect(radky.first()).toContainText("Muzu si to vyzvednout dnes?");
    await expect(radky.first()).toContainText("E2E-77");
    await expect(radky.nth(1)).toContainText("Vy: Oprava je hotova");
    await expect(radky.nth(1).getByTestId("sms-seznam-nedoruceno")).toBeVisible();
    // Archivovat už není u řádku (šlo omylem kliknout), jen v hlavičce chatu.
    await expect(page.getByTestId("sms-archivovat")).toHaveCount(0);

    // Hledání podle kódu zakázky i telefonu.
    await page.getByTestId("sms-hledat").fill("e2e-77");
    await expect(radky).toHaveCount(1);
    await page.getByTestId("sms-hledat").fill("777 123 457");
    await expect(radky).toHaveCount(1);
    await expect(radky.first()).toContainText("E2E Přečtený zákazník");
    await page.getByTestId("sms-hledat").fill("nikdo takovy");
    await expect(page.getByText("Nic nenalezeno")).toBeVisible();
    await page.getByRole("button", { name: "Zrušit hledání" }).click();

    // Záložka Nepřečtené ukáže jen konverzaci s odznakem.
    await page.getByRole("button", { name: /Nepřečtené/ }).click();
    await expect(radky).toHaveCount(1);
    await expect(radky.first()).toContainText("E2E Vyčerpaný balíček");

    await radky.first().click();
    await expect(page.getByTestId("sms-chat-jmeno")).toHaveText("E2E Vyčerpaný balíček");
    await expect(page.getByTestId("sms-archivovat")).toBeVisible();
    expect(poruseni).toEqual([]);
  });
  test("nová SMS na číslo otevře nový chat a upozorní na chybějící souhlas", async ({ page }) => {
    const poruseni: string[] = [];
    await zakazSit(page, poruseni);
    await predstirejSms(page);
    // Testovací telefon nemá v evidenci žádný souhlas – stav jako z databáze.
    await page.route(/\/rest\/v1\/rpc\/sms_souhlasy_stav/, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ aktualni: {}, historie: [] }) }));
    // Nové číslo zatím žádné zprávy nemá (výchozí mock vrací zprávu zákazníka).
    await page.route(/\/rest\/v1\/sms_messages/, (route) => (route.request().method() === "GET" ? odpovez(route, []) : prazdneOk(route)));
    await page.route(/\/rest\/v1\/rpc\/sms_zbyva/, (route) =>
      // Funkce vrací jsonb → PostgREST pošle rovnou objekt, ne pole.
      route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ aktivni: true, limit: 300, spotrebovano: 100, zbyva: 200 }) }));

    await prihlasSe(page);
    await page.locator('[aria-label="Hlavní navigace"]').first().hover();
    await page.waitForTimeout(700);
    await page.getByRole("button", { name: "SMS chaty" }).first().click();
    await page.mouse.move(900, 500);
    await page.waitForTimeout(700);

    await page.getByTestId("sms-nova").click();
    await page.getByTestId("sms-nova-hledat").fill("777 123 999");
    await page.getByTestId("sms-nova-cislo").click();
    await expect(page.getByTestId("sms-chat-jmeno")).toHaveText("777 123 999");
    await expect(page.getByText("Nový chat – napište první zprávu")).toBeVisible();
    await expect(page.getByTestId("sms-souhlas-upozorneni")).toContainText("nemá zaznamenaný souhlas");
    await page.getByPlaceholder("Napište zprávu…").fill("Dobry den");
    await expect(page.getByTestId("sms-zbyva")).toContainText("zbývá 200 z 300 SMS");
    expect(poruseni).toEqual([]);
  });
});
