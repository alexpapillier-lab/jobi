import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { mapFirma } from "../../lib/firmy";
import { mapPokladna } from "../../lib/pokladna";
import { VyberFirmyPokladny } from "./PokladnaSettingsSection";

const beta = mapFirma({ id: "f-beta", service_id: "s1", nazev: "Firma Beta", kod: "B" });
const betaArchiv = { ...beta, archivovana: true };
const pokladna = (navic: Record<string, unknown> = {}) => mapPokladna({ id: "p1", service_id: "s1", nazev: "Pokladna", ...navic });
const html = (p: ReturnType<typeof pokladna>, firmy: (typeof beta)[], nazevHlavni = "Firma Alfa") =>
  renderToStaticMarkup(<VyberFirmyPokladny pokladna={p} firmy={firmy} nazevHlavni={nazevHlavni} onZmena={() => {}} />);

describe("výběr firmy pokladny", () => {
  it("servis bez dalších firem ho nevidí, ani když má jen archivovanou", () => {
    expect(html(pokladna(), [])).toBe("");
    expect(html(pokladna(), [betaArchiv])).toBe("");
  });

  it("nabídne všechny firmy, hlavní firmu jménem a další firmy", () => {
    const h = html(pokladna(), [beta]);
    expect(h).toContain('<option value="vsechny" selected="">Všechny firmy</option>');
    expect(h).toContain('<option value="hlavni">Firma Alfa</option>');
    expect(h).toContain('<option value="f-beta">Firma Beta</option>');
    expect(html(pokladna(), [beta], "")).toContain(">Hlavní firma</option>");
  });

  it("přiřazená firma je vidět i po archivaci a dokud se firmy nenačtou", () => {
    const p = pokladna({ firma_rezim: "firma", firma_id: "f-beta" });
    expect(html(p, [betaArchiv])).toContain('<option value="f-beta" selected="">Firma Beta (archivovaná)</option>');
    expect(html(p, [])).toContain('<option value="f-beta" selected="">Jiná firma</option>');
  });

  it("režim hlavní firmy jde změnit i v servisu, kterému další firmy nezbyly", () => {
    expect(html(pokladna({ firma_rezim: "hlavni" }), [])).toContain('<option value="hlavni" selected="">Firma Alfa</option>');
  });
});
