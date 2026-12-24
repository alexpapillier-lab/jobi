import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Funkce nesmí zůstat jen v jednom vzhledu.
 *
 * Vzhledy se mají lišit podobou, ne tím, co jde udělat. Tenhle test drží
 * seznam souborů, kde už funkce na vzhledu záviset nesmí, a hlídá, že styly
 * sdílených prvků nejsou zamčené pod `html[data-ui="kalibr"]`.
 *
 * Když sem přibude další sjednocená oblast, připište ji do seznamu.
 */
const src = join(__dirname, "..");
const cti = (cesta: string) => readFileSync(join(src, cesta), "utf-8");

describe("funkce jsou v původním i novém vzhledu", () => {
  it.each([
    ["pages/Orders.tsx", "šipky předchozí / další zakázka"],
    ["pages/Invoices.tsx", "šipky předchozí / další doklad"],
    ["layout/prepinacServisu.ts", "přepínač servisu jen při více servisech"],
  ])("%s se neptá na vzhled (%s)", (soubor) => {
    expect(cti(soubor)).not.toMatch(/useNovyVzhled|novyVzhled\b/);
  });

  it("šipky a pořadí mají styly společné, ne jen pro nový vzhled", () => {
    const spolecne = cti("styles/theme.css");
    for (const trida of [".zaz-panel__tl {", ".zaz-panel__poradi {", ".zak-okno__poradi {", ".zk-karta:focus-visible {"]) {
      expect(spolecne, trida).toContain(`\n${trida}`);
    }
    const kalibr = readdirSync(join(src, "styles")).filter((f) => f.startsWith("kalibr")).map((f) => cti(`styles/${f}`)).join("\n");
    expect(kalibr).not.toMatch(/html\[data-ui="kalibr"\] \.zaz-panel__tl\s*\{/);
    expect(kalibr).not.toMatch(/html\[data-ui="kalibr"\] \.zak-okno__poradi\s*\{/);
  });

  it("hledání ⌘K / Ctrl+K je v obou vzhledech", () => {
    const lista = cti("layout/Sidebar.tsx");
    expect(lista).not.toMatch(/novyVzhled\s*\?\s*\(\s*<PaletaPrikazu/);
    expect(lista).toContain("data-hledat-v-liste");
    expect(cti("styles/theme.css")).toContain("\n.app-paleta {");
    const kalibr = readdirSync(join(src, "styles")).filter((f) => f.startsWith("kalibr")).map((f) => cti(`styles/${f}`)).join("\n");
    expect(kalibr).not.toMatch(/html\[data-ui="kalibr"\] \.app-paleta\b/);
  });

  it("hlášky mají v obou vzhledech stejná pravidla (nejvýš tři, chyba nezmizí, Esc)", () => {
    const toast = cti("components/Toast.tsx");
    for (const pravidlo of ["rozdelHlasky(", "dobaHlasky(", "useEscZavreHlasku("]) expect(toast, pravidlo).toContain(pravidlo);
    expect(cti("components/HlaskyNove.tsx")).toContain("useEscZavreHlasku(videt");
  });

  it("kalendář po dnech (přetažení termínu, seskupení podle technika) jde zapnout i v původním vzhledu", () => {
    const kalendar = cti("pages/Calendar.tsx");
    expect(kalendar).toContain("data-osa-po-dnech");
    expect(kalendar).toMatch(/poDnechOsa = novyVzhled \|\| \(osaPoDnechVolba/);
    expect(kalendar).toMatch(/poDnechOsa && ukazatTechniky/);
    expect(kalendar).toMatch(/poDnechOsa \? osaPoDnech : <Timeline/);
    const osa = cti("pages/Calendar/osa.css");
    expect(osa).toContain(".kl .osa-karta");
    expect(osa).not.toContain("data-ui");
  });

  it("šipky předchozí / další jsou u Zákazníků i Skladu v obou vzhledech", () => {
    for (const soubor of ["pages/Customers.tsx", "pages/Inventory.tsx"]) {
      const zdroj = cti(soubor);
      expect(zdroj, soubor).toContain("<PanelZaznamu");
      expect(zdroj, soubor).toContain("<RadekSipek");
    }
    expect(cti("styles/theme.css")).toContain("\n.zaz-sipky {");
  });

  it.each([
    ["App.tsx", "centrum oznámení"],
    ["components/chat/ChatPlovouci.tsx", "Nová zpráva v chatu"],
  ])("%s se neptá na vzhled (%s)", (soubor) => {
    expect(cti(soubor)).not.toMatch(/useNovyVzhled/);
  });

  it("Oznámení jdou otevřít z lišty i z nabídky Více v obou vzhledech a průvodce jde odložit", () => {
    const lista = cti("layout/Sidebar.tsx");
    expect(lista).toContain("<ZvonekOznameni");
    expect(lista).toContain("<PolozkaOznameni");
    expect(cti("layout/BottomNav.tsx")).not.toMatch(/novyVzhled && \(\s*<button\s+type="button"\s+data-oznameni-tlacitko/);
    expect(cti("components/AppTourOverlay.tsx")).toContain("data-pruvodce-pozdeji");
    const spolecne = cti("styles/theme.css");
    for (const trida of [".oz {", ".chat-nova__okno"]) expect(spolecne, trida).toContain(trida);
    const kalibr = readdirSync(join(src, "styles")).filter((f) => f.startsWith("kalibr")).map((f) => cti(`styles/${f}`)).join("\n");
    expect(kalibr).not.toMatch(/\.oz__|\.chat-nova/);
  });

  it("kroky příjmu zakázky jsou v obou vzhledech", () => {
    const prijem = cti("pages/Orders/NovaZakazkaPanel.tsx");
    expect(prijem).toContain("const kroky = krokyPrijmu(newDraft, errors);");
    expect(prijem).toMatch(/\{novyVzhled && pruhKroku\}/);
    expect(prijem).toMatch(/\{!novyVzhled && !isNarrow && pruhKroku\}/);
    const spolecne = cti("styles/theme.css");
    for (const trida of ["\n.zk-krok {", "\n.zk-kroky--vradku {"]) expect(spolecne, trida).toContain(trida);
    const kalibr = readdirSync(join(src, "styles")).filter((f) => f.startsWith("kalibr")).map((f) => cti(`styles/${f}`)).join("\n");
    expect(kalibr).not.toMatch(/\.zk-krok[\w-]*\s*\{/);
  });

  it("karty zakázek původního vzhledu jdou otevřít z klávesnice jako řádek tabulky", () => {
    for (const soubor of ["TicketCardList", "TicketCardCompact", "TicketCardCompactExtra", "TicketCardGrid", "ClaimCard", "TabulkaZakazek"]) {
      const zdroj = cti(`components/tickets/${soubor}.tsx`);
      expect(zdroj, soubor).toContain("tabIndex={0}");
      expect(zdroj, soubor).toMatch(/e\.key === "Enter"/);
    }
  });
});
