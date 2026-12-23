import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RadekReklamace, RadekZakazky, TabulkaZakazek } from "./TabulkaZakazek";
import type { TicketCardData } from "./types";
import type { ZvyrazneniStavu } from "../../lib/zvyrazneniStavu";

const zakazka: TicketCardData = {
  id: "1",
  code: "Z26000044",
  customerName: "Tomáš Král",
  deviceLabel: "MacBook Air M2",
  issueShort: "Nefunguje klávesnice",
  requestedRepair: "Výměna klávesnice",
  createdAt: "2026-12-18T10:00:00Z",
  status: "oprava",
  performedRepairs: [{ name: "Výměna klávesnice", price: 5900 }],
  technik: "Emil",
};

const radek = (zvyrazneni: ZvyrazneniStavu, meta = { bg: "#2563eb", label: "V opravě", isFinal: false }, sms = 0) =>
  renderToStaticMarkup(
    <RadekZakazky ticket={zakazka} meta={meta} zvyrazneni={zvyrazneni} onClick={() => {}} statusPicker={<button>stav</button>} printButton={<button>tisk</button>} smsNeprectene={sms} />,
  );

describe("řádek zakázky v tabulce nového vzhledu", () => {
  it("ukáže číslo, zařízení, závadu, zákazníka, štítek technika a cenu", () => {
    const html = radek("jemne");
    for (const text of ["Z26000044", "18. 12. 2026", "MacBook Air M2", "Výměna klávesnice", "Tomáš Král", "Emil", "5\u00a0900"]) {
      expect(html, text).toContain(text);
    }
  });

  it("bez zvýraznění nechá řádek neutrální a barvu stavu dá jen do proužku", () => {
    const html = radek("zadne");
    expect(html).toContain("--zk-stav:#2563eb");
    expect(html.slice(0, html.indexOf(">"))).not.toContain("background:");
    expect(html).not.toContain("data-plna");
  });

  it("jemné zvýraznění obarví řádek průhlednou barvou stavu", () => {
    expect(radek("jemne")).toContain("background:#2563eb1F");
  });

  it("plné zvýraznění vyplní řádek barvou stavu a přebarví písmo, aby šlo číst", () => {
    const tmavy = radek("plne");
    expect(tmavy).toContain("data-plna");
    expect(tmavy).toContain("background:#2563eb");
    expect(tmavy).toContain("--text:#FFFFFF");
    const svetly = radek("plne", { bg: "#fde047", label: "Čeká", isFinal: false });
    expect(svetly).toContain("--text:#10171A");
  });

  it("plné zvýraznění drží barvu i u dokončené zakázky, výrazné ji ztlumí", () => {
    const hotovo = { bg: "#16a34a", label: "Hotovo", isFinal: true };
    expect(radek("plne", hotovo)).toContain("background:#16a34a;");
    expect(radek("vyrazne", hotovo)).toContain("background:#16a34a55");
  });

  it("ovládání v plně obarveném řádku dostane zpět barvy motivu", () => {
    expect(radek("plne")).toContain("--text:var(--text-puvodni)");
    expect(radek("jemne")).not.toContain("--text-puvodni");
  });

  it("nepřečtené SMS ukáže odznakem za číslem", () => {
    expect(radek("jemne", undefined, 3)).toMatch(/zk-odznak-sms[^>]*>3</);
    expect(radek("jemne")).not.toContain("zk-odznak-sms");
  });
});

describe("řádek reklamace a tabulka", () => {
  it("reklamace má odznak a nemá cenu", () => {
    const html = renderToStaticMarkup(
      <RadekReklamace claim={{ code: "R26000003", device_label: "iPhone 13", customer_name: "Jana Nová", notes: "Displej znovu bliká" }} meta={null} zvyrazneni="plne" onClick={() => {}} statusPicker={null} />,
    );
    expect(html).toContain("zk-odznak-reklamace");
    expect(html).toContain("Displej znovu bliká");
    expect(html).toMatch(/zk-radek__cena"[^>]*><\/span>/);
  });

  it("tabulka má hlavičku sloupců a kompaktní režim značku", () => {
    const html = renderToStaticMarkup(<TabulkaZakazek husty><div /></TabulkaZakazek>);
    expect(html).toContain("data-husty");
    for (const text of ["Číslo", "Zařízení a závada", "Zákazník", "Cena", "Stav"]) expect(html).toContain(text);
    expect(renderToStaticMarkup(<TabulkaZakazek><div /></TabulkaZakazek>)).not.toContain("data-husty");
  });
});

describe("hustota tabulky – pořadí výšek řádku", () => {
  it("každé zobrazení má svou hustotu", async () => {
    const { hustotaTabulky } = await import("./TabulkaZakazek");
    expect(hustotaTabulky("list")).toBe(false);
    expect(hustotaTabulky("compact")).toBe(true);
    expect(hustotaTabulky("compact-extra")).toBe("extra");
  });

  it("„Kompaktní extra“ se pozná v HTML a nemá sloupec závady v hlavičce", () => {
    const html = renderToStaticMarkup(<TabulkaZakazek husty="extra"><div /></TabulkaZakazek>);
    expect(html).toContain('data-husty="extra"');
    expect(html).not.toContain("Zařízení a závada");
  });

  it("v novém vzhledu je i „Kompaktní extra“ tabulka, ne karta", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const seznam = readFileSync(join(__dirname, "../../pages/Orders/SeznamZakazek.tsx"), "utf-8");
    expect(seznam).toMatch(/const tabulka = novyVzhled && \([^)]*"compact-extra"/);
  });

  it("nejnižší řádek má extra kompaktní, pak kompaktní, pak seznam", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const css = readFileSync(join(__dirname, "../../styles/kalibr-zakazky.css"), "utf-8").replace(/\/\*[\s\S]*?\*\//g, "");
    // První pravidlo s přesně tímhle selektorem, které výšku určuje.
    const vyska = (selektor: string) => {
      const hledany = `html[data-ui="kalibr"] ${selektor}`;
      for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
        if (!m[1].split(",").some((x) => x.trim() === hledany)) continue;
        const v = /min-height:\s*(\d+)px/.exec(m[2])?.[1];
        if (v) return Number(v);
      }
      throw new Error(`Pravidlo s min-height pro ${selektor} v kalibr-zakazky.css není.`);
    };
    const seznam = vyska(".zk-tabulka .zk-radek");
    const kompaktni = vyska(".zk-tabulka[data-husty] .zk-radek");
    const extra = vyska('.zk-tabulka[data-husty="extra"] .zk-radek');
    expect(extra).toBeLessThan(kompaktni);
    expect(kompaktni).toBeLessThan(seznam);
    // Bez data a popisu závady, jinak by se na úzké šířce řádek zalomil výš než kompaktní.
    expect(css).toMatch(/\[data-husty="extra"\] \.zk-radek__datum,\s*html\[data-ui="kalibr"\] \.zk-tabulka\[data-husty="extra"\] \.zk-radek__zavada\s*\{\s*display:\s*none/);
  });
});
