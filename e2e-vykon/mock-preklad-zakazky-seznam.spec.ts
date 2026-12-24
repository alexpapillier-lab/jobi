import { POBOCKA, SERVIS, UZIVATEL, type Tabulky } from "./mock/backend";
import { den, prohlidka, zakladniData } from "./mock/preklad";

/** Překlad seznamu zakázek: záložky, filtry, všechna zobrazení, štítky a nabídky na kartě (docs/PREKLAD.md). */
const BRNO = "bbbbbbbb-0000-4000-8000-000000000002";
function priprav(): Tabulky {
  const data = zakladniData();
  data.branches.push({ id: BRNO, service_id: SERVIS, name: "Brno", is_default: false, active: true, created_at: "2025-02-01T00:00:00Z" });
  data.service_settings = [{ id: SERVIS, service_id: SERVIS, config: {
    onboarding_hidden: true, zasilky: true, zasilky_upozorneni_dni: 1, orders_show_claims_in_list: true,
    dni_ve_stavu: { stavy: ["received", "in_progress"], dni: 2, dni_podle_stavu: { received: 2, in_progress: 5 } },
  } }];
  const [a, b, c, d, e] = data.tickets;
  Object.assign(a, { status: "received", status_changed_at: den(-3, 9), location_branch_id: BRNO, updated_at: den(-4, 9) });
  Object.assign(b, { status: "in_progress", status_changed_at: den(-9, 9), transit_shipment_id: "99999999-0000-4000-8000-000000000001", location_branch_id: BRNO, handoff_method: "Poštou" });
  Object.assign(c, { status: "done", loaner: { nazev: "Pixel 6a", vydano: den(-3, 9) }, handback_method: "Osobně", device_condition: null });
  Object.assign(d, { branch_id: BRNO, discount_type: "percentage", discount_value: 10 });
  Object.assign(e, { warranty_claim: true, created_at: den(-40, 9) });
  // Přijaté dnes a včera kvůli časové ose.
  Object.assign(a, { created_at: den(0, 8) });
  Object.assign(b, { created_at: den(-1, 8) });
  data.warranty_claims[0].status = "received";
  Object.assign(data.warranty_claims[1], { status: "prevedeno_na_zakazku", converted_ticket_id: d.id, converted_at: den(-1, 9) });
  data.sms_conversations = [{ id: "88888888-0000-4000-8000-000000000001", service_id: SERVIS, ticket_id: a.id, customer_phone: a.customer_phone, created_at: den(-1, 9) }];
  data.sms_messages = [0, 1].map((i) => ({ id: `88888888-0000-4000-8000-00000000001${i}`, service_id: SERVIS, conversation_id: "88888888-0000-4000-8000-000000000001", direction: "inbound", read_at: null, body: "Kdy to bude?", created_at: den(-1, 9 + i) }));
  data.profiles[0].user_id = UZIVATEL;
  void POBOCKA;
  return data;
}

// Horní lišta aplikace a pobočky patří do menu, detail do další části.
const SEZNAM = '[data-tour="orders-list"],[data-tour="orders-groups"],[data-tour="orders-status-filter"],[data-tour="orders-dalsi-filtry"],[data-tour="orders-dlouho-ve-stavu"],[data-tour="orders-claims-subfilter"],[data-tour="orders-new-btn"],[data-tour="orders-new-claim-btn"],.zk-hlava,[data-quick-print-menu],[role="menu"],[role="listbox"]';
const VSECHNY_FILTRY = ["prevzeti", "odevzdani", "stari", "cekaNaDil", "technik", "typZarizeni", "zaruka", "faktura", "firma", "b2b"];

prohlidka("zakazky-seznam", { data: priprav, prevedeno: SEZNAM, nejmene: 20 }, async ({ page, zarizeni, krok, zkus }) => {
  const nastav = async (orders: Record<string, unknown>) => {
    await page.evaluate((o) => {
      const s = JSON.parse(localStorage.getItem("jobsheet_ui_settings_v1") ?? "{}");
      localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ ...s, orders: { ...s.orders, ...o } }));
      window.dispatchEvent(new CustomEvent("jobsheet:ui-updated"));
    }, orders);
    await page.waitForTimeout(400);
  };
  const zalozka = async (i: number) => { await page.locator('[data-tour="orders-groups"] button').nth(i).click(); await page.waitForTimeout(150); };
  const pocetZalozek = await page.locator('[data-tour="orders-groups"] button').count();
  const zavri = async () => { await page.keyboard.press("Escape"); await page.mouse.click(3, 3); await page.waitForTimeout(150); };

  await nastav({ displayMode: "list", pageSize: 25, dalsiFiltry: VSECHNY_FILTRY });
  await page.waitForTimeout(800);
  await krok("seznam");
  for (let i = 0; i < pocetZalozek; i++) { await zalozka(i); await krok(`zalozka-${i}`); }
  // Reklamace jsou poslední: jejich vlastní přepínač.
  for (const i of [1, 2]) { await page.locator('[data-tour="orders-claims-subfilter"] button').nth(i).click(); await krok(`reklamace-${i}`); }
  await zkus('[data-tour="orders-list"] [aria-haspopup="menu"]');
  await krok("tisk-reklamace");
  await zavri();
  await zalozka(0);

  // Filtry.
  await page.locator('[data-tour="orders-status-filter"] button').first().click();
  await krok("filtr-stav");
  await page.locator('[data-tour="orders-status-filter"] [role="option"]').nth(1).click();
  await krok("filtr-stav-vybrany");
  await page.locator('[data-tour="orders-status-filter"] button').nth(1).click();
  await zkus('[data-tour="orders-dlouho-ve-stavu"]');
  await krok("dlouho-ve-stavu");
  await zkus('[data-tour="orders-dlouho-ve-stavu"]');
  if (zarizeni === "telefon") await zkus('[data-tour="orders-dalsi-filtry"] button');
  await krok("dalsi-filtry");
  await page.locator('[data-filtr="stari"]').selectOption("30");
  await krok("dalsi-filtry-vybrano");
  await page.locator('[data-tour="orders-dalsi-filtry"] button').last().click();
  await page.locator('[data-tour="orders-search"]').fill("qqqqq");
  await krok("nic-nenalezeno");
  await zalozka(pocetZalozek - 1);
  await krok("nic-nenalezeno-reklamace");
  await page.locator('[data-tour="orders-search"]').fill("");
  await zalozka(0);

  // Nabídky na kartě.
  await zkus('[data-tour="orders-list"] .zk-stav-volba');
  await krok("volba-stavu");
  await zavri();
  await page.locator("[data-quick-print-trigger-id]").filter({ visible: true }).first().click();
  await page.locator("[data-quick-print-menu]").waitFor();
  await krok("tisk");
  await zavri();
  await page.locator('[data-tour="orders-list"] .zk-strankovani').scrollIntoViewIfNeeded();
  await krok("strankovani");
  await page.evaluate(() => window.scrollTo(0, 0));

  // Zobrazení.
  for (const displayMode of ["grid", "compact", "compact-extra", "timeline", "status-grouped"]) {
    await nastav({ displayMode });
    await krok(`zobrazeni-${displayMode}`);
    await zalozka(pocetZalozek - 1);
    await krok(`zobrazeni-${displayMode}-reklamace`);
    await zalozka(1);
    await krok(`zobrazeni-${displayMode}-aktivni`);
    await zalozka(0);
  }
  await nastav({ displayMode: "status-grouped", rucniPoradi: true });
  await krok("rucni-poradi");
  await nastav({ displayMode: "list", rucniPoradi: false, zvyrazneniStavu: "plne" });
  await krok("plna-vypln");
});
