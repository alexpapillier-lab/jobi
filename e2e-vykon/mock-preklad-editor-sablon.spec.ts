import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import { SERVIS, type Tabulky } from "./mock/backend";
import { den, klik, krokBezHlasek, prohlidka, zakladniData } from "./mock/preklad";

/**
 * Překlad: editor šablon dokumentů (docs/PREKLAD.md). Překládá se ovládání;
 * co se tiskne zákazníkovi, zůstává česky – hlídá to kontrola uloženého obsahu.
 */
const hlavicky = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
// Složka jobidocs není ES modul a Node 20 v CI ji neumí importovat, ukázky se proto čtou z textu souboru.
const UKAZKY = [...readFileSync("jobidocs/core/variables.ts", "utf8").matchAll(/ sample: ("(?:[^"\\]|\\.)*")/g)].map((m) => JSON.parse(m[1]) as string);
if (UKAZKY.length < 50) throw new Error("Ukázky údajů se v jobidocs/core/variables.ts nenašly.");
/** Texty dokladu, které editor cituje nebo ukazuje jako hodnotu. */
const Z_DOKLADU = [
  "Fotodokumentace", "Zakázkový list", "Stav zakázky sledujte online – načtěte QR kód.", "Strana 1 / 2", "Zákazník", "Zařízení", "Zakázka", "Předáním zařízení do servisu zák…",
  "Zákazník – předání do opravy", "Za servis převzal", "Zákazník – vyzvednutí z opravy", "Nadpis", "Štítek", "Záruka", "Provedené opravy", "Platební údaje", "Podpis zákazníka", "Razítko a podpis technika",
  ...UKAZKY,
];

function data(): Tabulky {
  const d = zakladniData();
  d.service_document_settings = [{ id: "sablony", service_id: SERVIS, config: {}, version: 3, updated_at: den(-1, 9) }];
  return d;
}

prohlidka("editor-sablon", { data, nejmene: 1, vlastni: Z_DOKLADU, prevedeno: ".jd-web, [data-hlasky]" }, async (s) => {
  const { page, prejdi, zarizeni, vzhled } = s;
  // Na telefonu se editor nenabízí a oba vzhledy ho mají stejný.
  if (zarizeni === "telefon") { await prejdi("settings", { subsection: "documents_sablony" }); return s.krok("nastaveni"); }
  const cizi: string[] = [];
  const zapis = krokBezHlasek(s);
  const krok = async (jmeno: string) => {
    await zapis(jmeno);
    if (await page.locator("html").getAttribute("lang") === "cs") return;
    // Ovládání uvnitř dokumentu: popisky tlačítek a šedé nápovědy.
    for (const t of await page.frameLocator(".cv-frame").locator("body").evaluateAll(([b]) => !b ? [] : [
      ...[...b.querySelectorAll("[title]")].map((e) => e.getAttribute("title")!),
      ...[...b.querySelectorAll(".ph, .ph-box, .ph-note, .ph-title, .var, .qr .muted, .etb button")].map((e) => e.textContent!),
      ...(b.textContent!.match(/⟨[^⟩]*⟩/g) ?? []),
      ...[...b.querySelectorAll(".slot.empty")].map((e) => getComputedStyle(e, "::after").content),
    ])) if (/[ěščřžýáíéúůťďň]|prvek|Nadpis/i.test(t)) cizi.push(`${jmeno}: ${t}`);
  };
  const vyber = async (i: number, hodnota: string) => { await page.locator(".ed-toolbar select").nth(i).selectOption(hodnota); };
  const zavriDialog = () => page.keyboard.press("Escape");
  const uloz = () => klik(page.locator("[data-tour=sablony-ulozit]"));

  let vypadek = true;
  const ulozene: string[] = [];
  await page.route(/\/rest\/v1\/service_document_settings\?/, (r) => {
    if (r.request().method() !== "GET") ulozene.push(r.request().postData() ?? "");
    return vypadek ? r.fulfill({ status: 503, headers: hlavicky, contentType: "application/json", body: '{"message":"HTTP 503"}' }) : r.fallback();
  });
  await prejdi("settings", { subsection: "documents_sablony" });
  await page.locator("[data-tour=settings-sablony-otevrit]").click();
  await page.locator(".jd-web-zprava b").waitFor(); await krok("nenacteno");
  vypadek = false;
  await page.locator(".jd-web-zprava button").click();
  await page.frameLocator(".cv-frame").locator("[data-block]").first().waitFor(); await krok("dokument");
  if (vzhled === "stary") return;

  await vyber(0, "placeholders"); await krok("nazvy-poli");
  await vyber(0, "long"); await krok("dlouha");
  await vyber(0, "short");
  // Každý druh bloku: přidání, panel vlastností a lišta v dokumentu.
  await page.locator(".ol-add").click(); await krok("pridat-blok");
  const bloku = await page.locator(".ab-item").count();
  for (let i = 0; i < bloku; i++) {
    if (i) await page.locator(".ol-add").click();
    await page.locator(".ab-item").nth(i).click(); await krok(`blok-${i}`);
    if (i === 0) {
      await page.locator(".fr-value .vp-root button").first().click(); await krok("vyber-udaje");
      await page.locator(".vp-search").fill("qqq"); await krok("vyber-nic");
      await page.locator(".in-title").click();
    }
    if (i === 5) { await page.locator(".ed-pane .in-actions button").first().click(); await krok("do-sloupce"); await zavriDialog(); }
  }
  // Každý prvek hlavičky a spodku stránky.
  await page.locator(".ol-slot .icon-btn").nth(3).click(); await krok("pridat-prvek");
  const prvku = await page.locator(".ab-item").count();
  for (let i = 0; i < prvku; i++) {
    if (i) await page.locator(".ol-slot .icon-btn").nth(3).click();
    await page.locator(".ab-item").nth(i).click(); await krok(`prvek-${i}`);
    if (i === 5) { await page.locator(".in-row select").nth(1).selectOption("portal"); await krok("qr-portal"); }
  }
  await page.locator(".ol-slot").first().click(); await krok("misto");
  // Psaní přímo v dokumentu a vložení údaje.
  const ram = page.frameLocator(".cv-frame");
  await ram.locator(".doc-kind[data-edit]").first().dblclick(); await krok("psani");
  await ram.locator(".etb.edit button").first().dispatchEvent("click"); await krok("vlozit-udaj");
  await page.locator(".dlg .vp-item").nth(1).click(); await krok("udaj-vlozen");
  await page.locator(".ed-pane-head").first().click();
  await page.locator(".jd-web .ed-toolbar button.ui-btn-ghost").last().click(); await krok("vychozi-dotaz"); await zavriDialog();

  vypadek = true; await uloz(); await krok("ulozeni-selhalo"); vypadek = false;
  s.data.service_document_settings[0].version = 9; await uloz(); await krok("konflikt");
  await page.locator(".dlg .ui-btn-danger").click(); await krok("ulozeno");
  const obsah = ulozene.at(-1) ?? "";
  for (const t of ["Provedené opravy", "Podpis zákazníka", "Razítko a podpis technika"]) expect(obsah).toContain(t);
  expect(obsah).not.toMatch(/Customer|signature"?:|Completed repairs/);

  await page.locator("[data-tour=sablony-zalozka-znacka]").click(); await krok("znacka");
  await page.locator(".br-help summary").click();
  await page.locator(".jd-web input[type=file]").first().setInputFiles({ name: "logo.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
  await page.locator(".br-grid").evaluate((e) => e.scrollIntoView()); await krok("znacka-dole");
  await page.locator(".jd-web .swatch").nth(3).click();
  // Rozpracovaná verze se zálohuje po 800 ms; po návratu ji editor nabídne.
  await page.waitForFunction(() => Object.keys(localStorage).some((k) => k.startsWith("jobidocs:draft:")));
  await page.locator("[data-tour=sablony-zavrit]").click(); await krok("zavrit");
  await page.locator(".dlg .ui-btn-ghost").click();
  await page.locator("[data-tour=settings-sablony-otevrit]").click();
  await page.locator(".draft-banner").waitFor(); await krok("znovu");
  expect.soft([...new Set(cizi)], "čeština v ovládání dokumentu").toEqual([]);
});
