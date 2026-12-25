import { test, expect } from "@playwright/test";
import { funkce, portalZRepozitare, prihlasSe, SUPABASE_URL, testovaciJmeno, zavriDetail } from "./pomocnici";
import { jePracovniDenCz } from "../supabase/functions/_shared/svatky";

/**
 * Online rezervace z webu: formulář na webu servisu volá veřejnou edge
 * funkci, rezervace přistane v Kalendáři a jedním kliknutím z ní vznikne
 * zakázka s předvyplněnými údaji. Testovací servis má slug `e2e-servis`
 * a rezervace zapnuté (viz e2e/README.md).
 */
const FUNKCE = funkce("public-booking");

test("rezervace z webu se objeví v Kalendáři a jde z ní založit zakázka", async ({ page, request }) => {
  const zakaznik = testovaciJmeno("Rezervace");
  // Oprava z veřejného ceníku – jméno a cena se ověřují na serveru.
  const cenik = await (await request.get(`${funkce("public-catalog")}?service=e2e-servis`)).json();
  /* Bere se první oprava, která má aspoň jeden model – konkrétní název se
     v testovacím servisu mění (jiné sady si opravy přejmenovávají) a test na
     tom padal, přestože rezervace fungovaly. */
  const oprava = cenik.repairs.find(
    (r: { model_ids?: string[] }) => Array.isArray(r.model_ids) && r.model_ids.some((id) => cenik.models.some((m: { id: string }) => m.id === id)),
  );
  expect(oprava, "Veřejný ceník nemá žádnou opravu s modelem – bez ní se rezervace otestovat nedá.").toBeTruthy();
  const model = cenik.models.find((m: { id: string }) => oprava.model_ids.includes(m.id));
  /* Termín nejbližší všední den v 10:30: server odmítá termíny víc než
     hodinu v minulosti (400 „Termín je v minulosti“), takže napevno zapsané
     datum test po jeho uplynutí položí, i když rezervace fungují. */
  const termin = new Date(Date.now() + 24 * 60 * 60 * 1000);
  /* Pracovní den, ne jen všední: ve státní svátek má servis zavřeno a server
     rezervaci správně odmítne (400). Test 23. 12. bral 24. 12. a padal. */
  while (!jePracovniDenCz(termin.toISOString().slice(0, 10))) termin.setUTCDate(termin.getUTCDate() + 1);
  /* 10:30 pražského času v ten den – posun se bere z kalendáře, ne napevno.
     Napevno zapsané „+02:00“ od přechodu na zimní čas (25. 10.) posílalo
     9:30 a test denně padal, přestože rezervace fungovaly. Aplikace termín
     ukazuje v Europe/Prague (timezoneId v playwright.config.ts). */
  const posun = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Prague", timeZoneName: "longOffset" })
    .formatToParts(new Date(`${termin.toISOString().slice(0, 10)}T10:30:00Z`))
    .find((p) => p.type === "timeZoneName")!.value.replace("GMT", "");
  const preferredAt = `${termin.toISOString().slice(0, 10)}T10:30:00${posun}`;
  const terminPopisek = `${termin.getUTCDate()}. ${termin.getUTCMonth() + 1}. 10:30`;
  const odpoved = await request.post(FUNKCE, {
    data: { service: "e2e-servis", name: zakaznik, phone: "+420777555333", email: "rezervace@example.com", device: "iPad Air (rezervace)", repair: "Prasklé sklo", repair_id: oprava.id, model_id: model.id, preferred_at: preferredAt, note: "Přijdu v poledne" },
  });
  /* Veřejné rezervace mají strop 10 za hodinu z jedné adresy – při mnoha
     bězích za sebou se vyčerpá. Není to chyba aplikace, ale test by na tom
     padal, takže se v tom případě přeskočí a řekne proč. Počítadlo vynuluje
     `delete from rate_hits where kanal = 'booking'`. */
  test.skip(odpoved.status() === 429, "Vyčerpaný hodinový limit veřejných rezervací (10/hod z adresy).");
  expect(odpoved.status()).toBe(201);

  await prihlasSe(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "calendar" } })));
  const panel = page.getByRole("region", { name: "Rezervace z webu" });
  await expect(panel).toBeVisible({ timeout: 30_000 });
  const radek = panel.locator("li", { hasText: zakaznik });
  await expect(radek).toBeVisible({ timeout: 20_000 });
  await expect(radek).toContainText(`iPad Air (rezervace) (${model.name}) · ${oprava.name} · cca ${Number(oprava.price).toLocaleString("cs-CZ")} Kč`);
  await expect(radek).toContainText("Nová");
  await expect(radek).toContainText(terminPopisek);

  // Založit zakázku → formulář příjmu s údaji z rezervace.
  await radek.getByRole("button", { name: "Založit zakázku" }).click();
  await expect(page.getByPlaceholder("Jan Novák")).toHaveValue(zakaznik, { timeout: 20_000 });
  await expect(page.getByPlaceholder("Název nebo typ zařízení…").first()).toHaveValue(model.name);
  await expect(page.getByPlaceholder("Výměna displeje, výměna baterie, diagnostika").first()).toHaveValue(oprava.name);
  // Oprava z ceníku je předvybraná – do zakázky půjde jako plánovaná oprava.
  await expect(page.getByRole("button", { name: new RegExp(`^${oprava.name}`), pressed: true }).first()).toBeVisible();

  const bezPrirazeni = page.getByRole("button", { name: /Ne, pokračovat bez přiřazení/ });
  if (await bezPrirazeni.isVisible().catch(() => false)) await bezPrirazeni.click();
  await page.getByRole("button", { name: "Vytvořit zakázku" }).click();
  await expect(page.getByText(new RegExp(`^${zakaznik} · `)).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Provedené opravy").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("#detail-opravy").getByText(oprava.name).first()).toBeVisible();

  // Rezervace je označená jako převedená a vede na zakázku.
  // Detail zakázky se musí zavřít, jinak leží přes kalendář a klik do
  // filtru dopadne na ztmavení.
  await zavriDetail(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "calendar" } })));
  await expect(page.getByRole("region", { name: "Rezervace z webu" })).toBeVisible({ timeout: 30_000 });
  const hotova = page.getByRole("region", { name: "Rezervace z webu" }).locator("li", { hasText: zakaznik });
  /* „Vyřízené" je rozbalovátko, takže se na něj kliká jednou – opakovaný klik
     v cyklu by ho zase zavřel. Když se seznam nestihne překreslit, zkusí se
     rozbalení ještě jednou. */
  const vyrizene = page.getByRole("button", { name: /Vyřízené/ });
  await expect(vyrizene).toBeVisible({ timeout: 20_000 });
  await vyrizene.click();
  if (!(await hotova.first().isVisible({ timeout: 15_000 }).catch(() => false))) {
    await vyrizene.click();
  }
  await expect(hotova.first()).toContainText("Zakázka založena", { timeout: 20_000 });
  // Seznam se po přepnutí filtru překresluje, proto počkat, ne číst hned.
  await expect(hotova.first().getByRole("button", { name: "Otevřít zakázku" })).toBeVisible({ timeout: 30_000 });
});

test("rezervaci na zavřený den nebo mimo otevírací dobu server odmítne", async ({ request }) => {
  // Testovací servis má otevřeno Po–Pá 9:00–17:00 (e2e/seed-lokalni.sql).
  const nedele = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  while (nedele.getUTCDay() !== 0) nedele.setUTCDate(nedele.getUTCDate() + 1);
  const den = nedele.toISOString().slice(0, 10);
  const zaklad = { service: "e2e-servis", name: testovaciJmeno("Zavřeno"), phone: "+420777555333", device: "iPhone" };

  const vNedeli = await request.post(FUNKCE, { data: { ...zaklad, preferred_at: `${den}T09:00:00Z` } });
  test.skip(vNedeli.status() === 429, "Vyčerpaný hodinový limit veřejných rezervací (10/hod z adresy).");
  expect(vNedeli.status()).toBe(400);
  expect((await vNedeli.json()).error).toMatch(/zavřeno/);

  // Pondělí 20:00 pražského času (19:00 UTC v zimě, 18:00 v létě) – obojí je po zavírací době.
  const pondeli = new Date(nedele.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const vecer = await request.post(FUNKCE, { data: { ...zaklad, preferred_at: `${pondeli}T19:00:00Z` } });
  test.skip(vecer.status() === 429, "Vyčerpaný hodinový limit veřejných rezervací (10/hod z adresy).");
  expect(vecer.status()).toBe(400);
  expect((await vecer.json()).error).toMatch(/otevírací době/);
});

test("potvrzení a zrušení rezervace – servis vidí, co zákazník dostal", async ({ page, request }) => {
  const zakaznik = testovaciJmeno("Oznámení");
  // Bez termínu – nezávisí na dni v týdnu ani na svátcích.
  const odpoved = await request.post(FUNKCE, {
    data: { service: "e2e-servis", name: zakaznik, phone: "+420777555334", email: "oznameni@example.com", device: "Pixel 7 (oznámení)" },
  });
  test.skip(odpoved.status() === 429, "Vyčerpaný hodinový limit veřejných rezervací (10/hod z adresy).");
  expect(odpoved.status()).toBe(201);

  await prihlasSe(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "calendar" } })));
  const panel = page.getByRole("region", { name: "Rezervace z webu" });
  const radek = panel.locator("li", { hasText: zakaznik });
  await expect(radek).toBeVisible({ timeout: 30_000 });

  // Potvrdit → dialog s e-mailem zaškrtnutým (zákazník e-mail vyplnil).
  await radek.getByRole("button", { name: "Potvrdit" }).click();
  const dialog = page.getByRole("dialog", { name: "Potvrdit rezervaci" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: /Poslat e-mail/ })).toBeChecked();
  await dialog.getByRole("button", { name: "Potvrdit", exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(radek).toContainText("Potvrzená", { timeout: 20_000 });
  /* Lokálně ani v CI není klíč Resend – e-mail neodejde a servis to u
     rezervace vidí. V produkci tu stojí „Zákazník dostal potvrzení e-mailem“. */
  await expect(radek.locator("[data-oznameni]")).toContainText(/potvrzení|E-mail neodešel/, { timeout: 20_000 });

  // Zrušit s vypnutým oznámením → nic se neposílá.
  await radek.getByRole("button", { name: "Zrušit" }).click();
  const zrusit = page.getByRole("dialog", { name: "Zrušit rezervaci" });
  await zrusit.getByRole("checkbox", { name: /Poslat e-mail/ }).uncheck();
  await zrusit.getByRole("button", { name: "Zrušit rezervaci" }).click();
  await expect(page.getByText("Rezervace zrušená. Zákazníkovi jsme nic neposílali.")).toBeVisible({ timeout: 20_000 });
  await expect(panel.locator("li", { hasText: zakaznik })).toHaveCount(0);
});

test("státní svátek a vlastní zavřené dny server odmítne a formulář je zná", async ({ request }) => {
  // Nejbližší pevný státní svátek ve všední den, aspoň zítra a do roka (server dál dopředu nebere).
  const rok = new Date().getUTCFullYear();
  const pevne = ["01-01", "05-01", "05-08", "07-05", "07-06", "09-28", "10-28", "11-17", "12-24", "12-25", "12-26"];
  const svatek = [rok, rok + 1]
    .flatMap((r) => pevne.map((d) => `${r}-${d}`))
    .find((d) => {
      const t = new Date(`${d}T12:00:00Z`);
      return t.getTime() > Date.now() + 36 * 60 * 60 * 1000 && t.getUTCDay() !== 0 && t.getUTCDay() !== 6;
    })!;
  const nastaveni = await (await request.get(`${FUNKCE}?service=e2e-servis`)).json();
  expect(Array.isArray(nastaveni.zavreno)).toBe(true);
  const vSvatek = await request.post(FUNKCE, {
    data: { service: "e2e-servis", name: testovaciJmeno("Svátek"), phone: "+420777555335", device: "iPhone", preferred_at: `${svatek}T09:00:00Z` },
  });
  test.skip(vSvatek.status() === 429, "Vyčerpaný hodinový limit veřejných rezervací (10/hod z adresy).");
  expect(vSvatek.status()).toBe(400);
  expect((await vSvatek.json()).error).toMatch(/státní svátek/);
});

test("zákazník si přes odkaz z e-mailu změní termín – servis to vidí v Kalendáři", async ({ page, context, request }) => {
  const zakaznik = testovaciJmeno("Změna");
  // Pondělí aspoň za týden, kdy servis nemá zavřeno v pondělí ani v úterý (svátky, dovolená).
  const zavreno: string[] = (await (await request.get(`${FUNKCE}?service=e2e-servis`)).json()).zavreno ?? [];
  const pondeli = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const plus = (d: Date, n: number) => new Date(d.getTime() + n * 24 * 60 * 60 * 1000);
  while (pondeli.getUTCDay() !== 1 || zavreno.includes(iso(pondeli)) || zavreno.includes(iso(plus(pondeli, 1)))) pondeli.setUTCDate(pondeli.getUTCDate() + 1);
  const den = pondeli.toISOString().slice(0, 10);
  const posun = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Prague", timeZoneName: "longOffset" })
    .formatToParts(new Date(`${den}T10:00:00Z`)).find((p) => p.type === "timeZoneName")!.value.replace("GMT", "");
  const odpoved = await request.post(FUNKCE, {
    data: { service: "e2e-servis", name: zakaznik, phone: "+420777555336", email: "zmena@example.com", device: "iPad (změna)", preferred_at: `${den}T10:00:00${posun}` },
  });
  test.skip(odpoved.status() === 429, "Vyčerpaný hodinový limit veřejných rezervací (10/hod z adresy).");
  expect(odpoved.status()).toBe(201);

  // Token z odkazu: člen servisu ho přes RLS přečte (zákazník ho dostane e-mailem).
  await prihlasSe(page);
  const pristup = await page.evaluate(() => {
    const klic = Object.keys(localStorage).find((k) => k.includes("auth-token"));
    return klic ? JSON.parse(localStorage.getItem(klic) as string)?.access_token : null;
  });
  const apikey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";
  const radky = await (await request.get(`${SUPABASE_URL}/rest/v1/bookings?select=zmena_token&customer_name=eq.${encodeURIComponent(zakaznik)}`, {
    headers: { apikey, Authorization: `Bearer ${pristup}` },
  })).json();
  const token = radky?.[0]?.zmena_token;
  expect(token, "rezervace má mít token pro odkaz zákazníka").toBeTruthy();

  // Zákazník: stránka z repozitáře na adrese z e-mailu.
  await portalZRepozitare(context);
  const zakaznikovo = await context.newPage();
  await zakaznikovo.goto(`https://appjobi.com/rezervace/?t=${token}`);
  await expect(zakaznikovo.getByRole("heading", { name: "Vaše rezervace čeká na potvrzení" })).toBeVisible({ timeout: 20_000 });
  await zakaznikovo.getByRole("button", { name: "Změnit termín" }).click();
  // Úterý po původním pondělí, 14:00.
  const utery = iso(plus(pondeli, 1));
  await zakaznikovo.getByLabel("Nový den").fill(utery);
  await zakaznikovo.getByLabel("Čas").selectOption("14:00");
  await zakaznikovo.getByRole("button", { name: "Poslat nový termín" }).click();
  await expect(zakaznikovo.getByRole("heading", { name: "Nový termín jsme předali servisu" })).toBeVisible({ timeout: 20_000 });
  await zakaznikovo.close();

  // Servis: rezervace má nový termín a je vidět, že ho změnil zákazník.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "calendar" } })));
  const radek = page.getByRole("region", { name: "Rezervace z webu" }).locator("li", { hasText: zakaznik });
  await expect(radek.locator("[data-zmena-zakaznika]")).toContainText("Zákazník sám přesunul termín", { timeout: 30_000 });
  await expect(radek).toContainText("Nová");
});

test("„Kdykoliv během otevírací doby“: servis vidí den a „kdykoliv“, ne čas otevření", async ({ page, request }) => {
  const zakaznik = testovaciJmeno("Kdykoliv");
  const zavreno: string[] = (await (await request.get(`${FUNKCE}?service=e2e-servis`)).json()).zavreno ?? [];
  const den = new Date(Date.now() + 24 * 60 * 60 * 1000);
  while (!jePracovniDenCz(den.toISOString().slice(0, 10)) || zavreno.includes(den.toISOString().slice(0, 10))) den.setUTCDate(den.getUTCDate() + 1);
  // 9:00 UTC = 10:00 nebo 11:00 v Praze, vždy v otevírací době.
  const odpoved = await request.post(FUNKCE, {
    data: { service: "e2e-servis", name: zakaznik, phone: "+420777555337", device: "iPad (kdykoliv)", preferred_at: `${den.toISOString().slice(0, 10)}T09:00:00Z`, preferred_any_time: true },
  });
  test.skip(odpoved.status() === 429, "Vyčerpaný hodinový limit veřejných rezervací (10/hod z adresy).");
  expect(odpoved.status()).toBe(201);

  await prihlasSe(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "calendar" } })));
  const radek = page.getByRole("region", { name: "Rezervace z webu" }).locator("li", { hasText: zakaznik });
  await expect(radek).toContainText(`${den.getUTCDate()}. ${den.getUTCMonth() + 1}. kdykoliv`, { timeout: 30_000 });
  await expect(radek).not.toContainText(/1[01]:00/);
});
