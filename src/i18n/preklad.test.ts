import { afterEach, describe, expect, it } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import en from "./en.json";
import { nastavJazykProTest } from "./jazyk";
import { nastavSlovnikProTest, tr, trD, trN, trText } from "./preklad";
import { Tr } from "./Tr";
import { datumText, denMesic, denZkratka, nazevMesice } from "./format";
import { kontrolaKodu, kontrolaSlovniku } from "../../scripts/preklad/kontrola";
import { seberTexty } from "../../scripts/preklad/sber";
import { castNavrhu, jeKod } from "../../scripts/preklad/navrhy";
import { chybyPrekladu, type Heslo } from "../../scripts/preklad/slovnik";
import { prectiOdpoved, rozdel, zkontroluj } from "../../scripts/preklad/soubory";

const anglicky = (s: Record<string, string>) => { nastavJazykProTest("en"); nastavSlovnikProTest(s); };
afterEach(() => { nastavJazykProTest("cs"); nastavSlovnikProTest(null); });

describe("převedené části aplikace", () => {
  it("nemají text napevno, české datum napevno ani překlad mimo funkci", () => expect(kontrolaKodu()).toEqual([]), 30_000);
  it("mají všechny anglické překlady a sedí v nich proměnné", () => expect(kontrolaSlovniku(en)).toEqual([]), 30_000);
});

describe("tr", () => {
  it("česky vrací přesně text z kódu, i když je slovník načtený omylem prázdný", () => {
    expect(tr("Termín změněn na {kdy}", { kdy: "zítra" })).toBe("Termín změněn na zítra");
    nastavSlovnikProTest({ "Dnes": "" });
    expect(tr("Dnes")).toBe("Dnes");
  });
  it("bez překladu ukáže češtinu, i u množného čísla s českými tvary", () => {
    anglicky({});
    expect(tr("Po termínu")).toBe("Po termínu");
    expect([1, 3, 5].map((n) => trN(n, "{n} den", "{n} dny", "{n} dní"))).toEqual(["1 den", "3 dny", "5 dní"]);
  });
  it("rozliší význam a bez něj vezme obecný překlad", () => {
    anglicky({ "Zpět": "Back", "Zpět§vzít zpět": "Undo" });
    expect([tr("Zpět"), tr("Zpět", undefined, "vzít zpět"), tr("Zpět", undefined, "jiný")]).toEqual(["Back", "Undo", "Back"]);
  });
  it("množné číslo anglicky: 1 a zbytek", () => {
    anglicky({ "{n} den|{n} dny|{n} dní": "{n} day|{n} days" });
    expect([0, 1, 2, 5].map((n) => trN(n, "{n} den", "{n} dny", "{n} dní"))).toEqual(["0 days", "1 day", "2 days", "5 days"]);
  });
  it("hodnota se složenou závorkou nebo $& se dosadí doslova", () => {
    expect(tr("Ahoj {kdo}", { kdo: "$& {n}" })).toBe("Ahoj $& {n}");
    expect(tr("Ahoj {kdo}", {})).toBe("Ahoj {kdo}");
  });
  it("konstanta označená trText se přeloží až při zobrazení", () => {
    const popisek = trText("Den");
    anglicky({ "Den": "Day" });
    expect([popisek, trD(popisek)]).toEqual(["Den", "Day"]);
  });
});

describe("<Tr>", () => {
  const html = (t: string, h: Record<string, ReactNode | ((o: ReactNode) => ReactNode)>) => renderToStaticMarkup(createElement(Tr, { t, ...h } as never));
  const b = (o: ReactNode) => createElement("b", null, o);
  it("značku umístí podle překladu a text uteče jako text, ne HTML", () => {
    expect(html("Klikněte na <b>Uložit</b>.", { b })).toBe("Klikněte na <b>Uložit</b>.");
    anglicky({ "Klikněte na <b>Uložit</b>.": "Press <b>Save</b> {x} <script>1</script>" });
    expect(html("Klikněte na <b>Uložit</b>.", { b, x: "<i>" })).toBe("Press <b>Save</b> &lt;i&gt; &lt;script&gt;1&lt;/script&gt;");
  });
});

describe("data", () => {
  const d = new Date(2026, 8, 6);
  it("česky beze změny, anglicky měsíc slovem", () => {
    expect([denMesic(d), denZkratka(0), nazevMesice(11), datumText(d, { day: "numeric", month: "numeric" })]).toEqual(["6. 9.", "Po", "Prosinec", d.toLocaleDateString("cs-CZ", { day: "numeric", month: "numeric" })]);
    nastavJazykProTest("en");
    expect(denZkratka(6)).toBe("Sun");
    expect(nazevMesice(11)).toBe("December");
    for (const s of [denMesic(d), datumText(d, { day: "numeric", month: "numeric" })]) expect(s).toMatch(/^6 Sept?$/);
  });
});

describe("sběr textů", () => {
  const seber = (kod: string) => seberTexty("src/x.tsx", kod, { oblast: "Zkouška" });
  it("vezme celou větu se značkami a proměnnými, ne útržky", () => {
    expect(seber("const A = () => <p>Zbývá <b>{pocet}</b> zakázek</p>;").jednotky.map((j) => j.cs[0])).toEqual(["Zbývá <b>{pocet}</b> zakázek"]);
  });
  it("pozná rozhodování podle českého textu a výjimku s důvodem", () => {
    expect(seber('if (stav === "Vyřízeno") f();').rizika).toHaveLength(1);
    expect(seber('// bez-prekladu: hodnota z databáze\nconst x = <p>Vyřízeno</p>;').jednotky).toHaveLength(0);
  });
  it("klíč je stejný před převodem i po něm", () => {
    const pred = seber("const A = () => <p>Po termínu</p>;").jednotky[0], po = seber('const A = () => <p>{tr("Po termínu")}</p>;').jednotky[0];
    expect(po.cs).toEqual(pred.cs);
    expect(po.druh).toBe("prevedene");
  });
});

describe("překlady od překladatele", () => {
  const heslo = (klic: string, cs: string[], limit?: number): Heslo => ({ id: "k_0123456789", klic, cs, limit, oblast: { id: "a", nazev: "A", skupina: 1 }, kde: ["A"], soubory: ["a"], prevedene: false });
  it.each([
    ["Ahoj {jmeno}", "Hello", "chybí {jmeno}"],
    ["Ahoj {jmeno}", "Hello {name}", "navíc {name}"],
    ["<b>Ano</b>", "Yes", "chybí"],
    ["{n} a|{n} b|{n} c", "{n} a|{n} b|{n} c", "2 tvary"],
    ["Ahoj", " ", "chybí"],
  ])("%s → %s neprojde", (cs, enText, chyba) => expect(chybyPrekladu(cs, enText).join()).toContain(chyba));
  it("proměnné se smí přehodit a jeden kus napsat slovem", () => {
    expect(chybyPrekladu("{a} od {b}", "{b}: {a}")).toEqual([]);
    expect(chybyPrekladu("{n} den|{n} dny|{n} dní", "one day|{n} days")).toEqual([]);
  });
  it("přečte celé řádky, krátký zápis i odpověď zabalenou v textu", () => {
    const cil = [["k_0123456789", "Hi"]];
    for (const t of ['[{"klic":"k_0123456789","cs":"Ahoj","kontext":"","en":"Hi"}]', '{"k_0123456789":"Hi"}', 'Here you go:\n```json\n{"k_0123456789":"Hi"}\n```\nDone.'])
      expect([...prectiOdpoved(t)]).toEqual(cil);
    // Useknutá odpověď: hotové řádky se vezmou, rozdělaný ne.
    expect([...prectiOdpoved('{"k_0123456789":"Hi", "k_1123456789":"Hel')]).toEqual(cil);
    expect([...prectiOdpoved('[{"klic":"k_0123456789","cs":"Ahoj {n}","kontext":"","en":"Hi"},{"klic":"k_1123456789","cs":"Ne')]).toEqual(cil);
    expect([...prectiOdpoved('[{"klic":"k_0123456789","cs":"Ahoj","kontext":"","en":"Hi"},{"klic":"k_1')]).toEqual(cil);
    expect(() => prectiOdpoved('{"k_01')).toThrow(/není platný JSON/);
  });
  it("chybný překlad nepřijme, mezeru na kraji vrátí a dlouhý text nahlásí", () => {
    const h = heslo(" · dnes", [" · dnes"], 7), podle = new Map([[h.id, h]]);
    expect(zkontroluj(new Map([[h.id, "· today"]]), podle)).toMatchObject({ prijate: { " · dnes": " · today" }, chyby: [], podezrele: [expect.stringContaining("delší")] });
    expect(zkontroluj(new Map([[h.id, "· {x}"], ["k_ffffffffff", "?"]]), podle)).toMatchObject({ prijate: {}, chyby: [expect.any(String)], nezname: ["k_ffffffffff"] });
  });
  it("svislítko v obyčejném textu nejsou tvary čísla a první tvar smí být bez proměnné", () => {
    expect(chybyPrekladu("Cena: {a} | Sklad: {b} ks", "Price: {a} | Stock: {b} pcs")).toEqual([]);
    expect(chybyPrekladu("režim (test | now | preview)", "mode (test | now | preview)")).toEqual([]);
    expect(chybyPrekladu("1 strana|{p} strany|{p} stran", "1 page|{p} pages")).toEqual([]);
  });
  it("čistý JSON přečte celý, i když je ``` uvnitř překladu", () => {
    const vstup = { k_0123456789: "```json {} ``` body", k_1123456789: "Second" };
    expect([...prectiOdpoved(JSON.stringify(vstup)).values()]).toEqual(Object.values(vstup));
  });
  it("kód, právní texty, texty zákazníkům a slova pro program se do běžných návrhů nedostanou", () => {
    const h = (cs: string, kde = "Zakázky › Panel: text", id = "zakazky"): Heslo => ({ id: "k_0", klic: cs, cs: [cs], oblast: { id, nazev: "", skupina: 1 }, kde: [kde], soubory: [], prevedene: false });
    expect(jeKod(h("(function(){ document.title = 1 })()"))).toBe(true);
    expect(castNavrhu(h("Uložit zakázku"))).toBe("aplikace");
    expect(castNavrhu(h("Souhlasím se zasíláním SMS"))).toBe("pravni");
    expect(castNavrhu(h("Sazba DPH"))).toBe("pravni");
    expect(castNavrhu(h("Vaše zakázka je hotová", "Server › sms: text", "server"))).toBe("zakaznikum");
    expect(castNavrhu(h("číslo účtu", "Nastavení › SKUPINY: text (keywords)", "nastaveni"))).toBe("strojove");
  });
  it("rozdělení nic neztratí", () => {
    const h = Array.from({ length: 601 }, (_, i) => ({ ...heslo(`t${i}`, [`t${i}`]), id: `k_${i}` }));
    const casti = rozdel(h);
    expect(casti.length).toBeGreaterThan(1);
    expect(casti.flatMap((c) => c.radky.map((r) => r.klic)).sort()).toEqual(h.map((x) => x.id).sort());
  });
});
