import { describe, it, expect, beforeEach, vi } from "vitest";

/**
 * Fronta neuložených změn je poslední pojistka proti ztrátě dat, takže se
 * testuje i to, co „se nemůže stát": dvojí odeslání, novější stav během
 * odesílání, chyba, kterou opakování nespraví.
 */

/** Zápisy, které „databáze" dostala. */
const zapsano: Array<{ tabulka: string; data: unknown; id: string }> = [];
/** Co má další zápis vrátit; `null` = úspěch. */
let dalsiChyba: unknown = null;
/** Kolik řádků „databáze" po zápisu vrátí. Nula = zápis nesedl na žádný řádek. */
let dotcenychRadku = 1;
/** Je někdo přihlášený? Odhlášený klient nesmí frontu spálit proti anonymovi. */
let prihlasen = true;
let kdo = "u1";
/** Řádek, jak je teď v databázi (pro spojení seznamů). */
let radekVDb: Record<string, unknown> | null = null;

vi.mock("./supabaseClient", () => ({
  supabase: {
    auth: {
      async getSession() {
        return { data: { session: prihlasen ? { user: { id: kdo } } : null } };
      },
    },
    from(tabulka: string) {
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: radekVDb, error: null }) }) }),
        update(data: unknown) {
          return {
            eq(_sloupec: string, id: string) {
              return {
                // `.select("id")` je důkaz, že zápis opravdu na řádek sedl –
                // PostgREST na neúspěšný `update` odpoví bez chyby.
                async select(_sloupce: string) {
                  if (dalsiChyba) return { data: null, error: dalsiChyba };
                  if (dotcenychRadku === 0) return { data: [], error: null };
                  zapsano.push({ tabulka, data, id });
                  return { data: [{ id }], error: null };
                },
              };
            },
          };
        },
      };
    },
  },
}));

vi.mock("./errorLog", () => ({ logError: async () => {} }));

const { ulozNaPozdeji, primyZapis, odesliFrontu, neulozeneZmeny, vycistiFrontu, naFrontu, jeTrvalaChyba, nahlasCekani, zahodZmenu, ciziZmena, zapamatujZaklad } = await import("./frontaZapisu");

function pametovyStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
}

beforeEach(() => {
  (globalThis as any).localStorage = pametovyStorage();
  zapsano.length = 0;
  dalsiChyba = null;
  dotcenychRadku = 1;
  prihlasen = true;
  kdo = "u1";
  radekVDb = null;
  vycistiFrontu();
});

const polozka = (klic: string, data: Record<string, unknown>) => ({
  klic,
  tabulka: "tickets",
  id: "t1",
  data,
  popis: "Zakázka · T1",
  serviceId: "s1",
});

describe("fronta neuložených změn", () => {
  it("zařazený zápis přežije a odešle se", async () => {
    ulozNaPozdeji(polozka("tickets:t1:detail", { title: "Ahoj" }));
    expect(neulozeneZmeny()).toHaveLength(1);

    const r = await odesliFrontu();
    expect(r.odeslano).toBe(1);
    expect(r.zbyva).toBe(0);
    expect(zapsano).toEqual([{ tabulka: "tickets", id: "t1", data: { title: "Ahoj" } }]);
    expect(neulozeneZmeny()).toHaveLength(0);
  });

  it("stejný klíč se nehromadí – ve frontě je poslední stav", () => {
    ulozNaPozdeji(polozka("tickets:t1:detail", { title: "První" }));
    ulozNaPozdeji(polozka("tickets:t1:detail", { title: "Druhý" }));
    const f = neulozeneZmeny();
    expect(f).toHaveLength(1);
    expect(f[0].data).toEqual({ title: "Druhý" });
  });

  it("dvě úpravy různých polí bez spojení se spojí, první se neztratí", () => {
    ulozNaPozdeji(polozka("customers:t1:detail", { note: "VIP", email: "a" }));
    ulozNaPozdeji(polozka("customers:t1:detail", { address_city: "Brno", email: "b" }));
    expect(neulozeneZmeny().map((p) => p.data)).toEqual([{ note: "VIP", email: "b", address_city: "Brno" }]);
  });

  it("novější přímý zápis odebere stejné sloupce ze starších čekajících změn", () => {
    ulozNaPozdeji(polozka("tickets:t1:detail", { status: "stary", notes: "zůstane" }));
    ulozNaPozdeji(polozka("tickets:t1:status", { status: "stary" }));
    ulozNaPozdeji({ ...polozka("tickets:t2:status", { status: "jiná zakázka" }), id: "t2" });
    primyZapis("tickets", "t1")({ status: "novy" });
    expect(neulozeneZmeny().map((p) => [p.klic, p.data])).toEqual([
      ["tickets:t1:detail", { notes: "zůstane" }],
      ["tickets:t2:status", { status: "jiná zakázka" }],
    ]);
  });

  it("co se do fronty dostalo až během přímého zápisu, zůstává", () => {
    ulozNaPozdeji(polozka("tickets:t1:status", { status: "první" }));
    const zapsano = primyZapis("tickets", "t1");
    ulozNaPozdeji(polozka("tickets:t1:status", { status: "nejnovější" }));
    zapsano({ status: "druhý" });
    expect(neulozeneZmeny().map((p) => p.data)).toEqual([{ status: "nejnovější" }]);
  });

  it("různé klíče se odešlou obě", async () => {
    ulozNaPozdeji(polozka("tickets:t1:detail", { title: "A" }));
    ulozNaPozdeji(polozka("tickets:t1:loaner", { loaner: { nazev: "iPhone SE" } }));
    const r = await odesliFrontu();
    expect(r.odeslano).toBe(2);
    expect(zapsano).toHaveLength(2);
  });

  it("při výpadku sítě položka zůstane a zkusí se znovu", async () => {
    ulozNaPozdeji(polozka("tickets:t1:detail", { title: "Neztratit" }));
    dalsiChyba = new Error("Failed to fetch");
    const prvni = await odesliFrontu();
    expect(prvni.odeslano).toBe(0);
    expect(neulozeneZmeny()[0].pokusy).toBe(1);

    // Po neúspěchu se čeká, ať fronta nemlátí do sítě a baterie; ruční
    // „Zkusit hned“ čekání přeskočí.
    dalsiChyba = null;
    expect((await odesliFrontu()).odeslano).toBe(0);
    const druhy = await odesliFrontu(true);
    expect(druhy.odeslano).toBe(1);
    expect(zapsano[0].data).toEqual({ title: "Neztratit" });
  });

  it("odstup mezi pokusy roste, ať se nezkouší donekonečna každou chvíli", async () => {
    ulozNaPozdeji(polozka("tickets:t1:detail", { title: "X" }));
    dalsiChyba = new Error("Failed to fetch");
    await odesliFrontu();
    const dalsi = neulozeneZmeny()[0].dalsiPokusOd ?? 0;
    expect(dalsi).toBeGreaterThan(Date.now());
  });

  it("zaseknutou položku fronta sama nezkouší, ruční pokus ano", async () => {
    ulozNaPozdeji(polozka("tickets:t1:detail", { title: "Bez práva" }));
    dalsiChyba = { code: "42501", message: "row-level security" };
    await odesliFrontu();
    expect(neulozeneZmeny()[0].zaseknuto).toBe(true);

    dalsiChyba = null;
    expect((await odesliFrontu()).odeslano).toBe(0);
    expect((await odesliFrontu(true)).odeslano).toBe(1);
  });

  it("chyba oprávnění se neopakuje donekonečna, ale položka nezmizí", async () => {
    ulozNaPozdeji(polozka("tickets:t1:detail", { title: "Bez práva" }));
    dalsiChyba = { code: "42501", message: "new row violates row-level security policy" };
    await odesliFrontu();
    const f = neulozeneZmeny();
    expect(f).toHaveLength(1);
    expect(f[0].zaseknuto).toBe(true);
  });

  it("jeTrvalaChyba rozezná síť od oprávnění", () => {
    expect(jeTrvalaChyba(new Error("Failed to fetch"))).toBe(false);
    expect(jeTrvalaChyba(new TypeError("Load failed"))).toBe(false);
    expect(jeTrvalaChyba({ code: "42501", message: "x" })).toBe(true);
    expect(jeTrvalaChyba({ code: "23503", message: "violates foreign key" })).toBe(true);
  });

  it("posluchač dostane každou změnu fronty", async () => {
    const stavy: number[] = [];
    const odhlas = naFrontu((p) => stavy.push(p.length));
    ulozNaPozdeji(polozka("tickets:t1:detail", { title: "X" }));
    await odesliFrontu();
    odhlas();
    expect(stavy[0]).toBe(0);
    expect(stavy).toContain(1);
    expect(stavy[stavy.length - 1]).toBe(0);
  });

  it("fronta přežije restart aplikace – čte se z localStorage", async () => {
    ulozNaPozdeji(polozka("tickets:t1:detail", { title: "Po restartu" }));
    const ulozene = (globalThis as any).localStorage.getItem("jobi_neulozene_zmeny_v1");
    expect(ulozene).toContain("Po restartu");

    // Nový běh aplikace: modul si stav načte ze storage, nic v paměti nemá.
    vi.resetModules();
    const znovu = await import("./frontaZapisu");
    expect(znovu.neulozeneZmeny()).toHaveLength(1);
  });

  it("čekání mimo frontu je vidět, ale neodesílá se jako řádek", async () => {
    nahlasCekani("sklad", "Sklad · neuložené změny", new Error("Failed to fetch"));
    expect(neulozeneZmeny()).toHaveLength(1);
    expect(neulozeneZmeny()[0].popis).toBe("Sklad · neuložené změny");

    // Fronta má co odeslat jen z localStorage – sklad si opakování řídí sám.
    const r = await odesliFrontu();
    expect(r.odeslano).toBe(0);
    expect(zapsano).toHaveLength(0);
    expect(neulozeneZmeny()).toHaveLength(1);

    nahlasCekani("sklad", null);
    expect(neulozeneZmeny()).toHaveLength(0);
  });

  it("posluchač vidí i čekání mimo frontu", () => {
    const stavy: number[] = [];
    const odhlas = naFrontu((p) => stavy.push(p.length));
    nahlasCekani("sklad", "Sklad · neuložené změny");
    ulozNaPozdeji(polozka("tickets:t1:detail", { title: "X" }));
    odhlas();
    expect(stavy).toEqual([0, 1, 2]);
  });

  it("zápis, který nesedl na žádný řádek, se NEsmaže jako uložený", async () => {
    /* Přesně tahle situace mazala data potichu: odhlášený uživatel (nebo
       zakázka, kterou mezitím někdo smazal) → RLS nepustí nic, PostgREST
       vrátí 204 bez chyby a fronta si to vyložila jako „uloženo". */
    ulozNaPozdeji(polozka("tickets:t1:detail", { title: "Nikdy nezapsáno" }));
    dotcenychRadku = 0;
    const r = await odesliFrontu();
    expect(r.odeslano).toBe(0);
    expect(zapsano).toHaveLength(0);
    const f = neulozeneZmeny();
    expect(f).toHaveLength(1);
    // Opakování tomu nepomůže, ale uživatel to musí vidět.
    expect(f[0].zaseknuto).toBe(true);
  });

  it("bez přihlášení se fronta neodesílá a nic se nespálí", async () => {
    ulozNaPozdeji(polozka("tickets:t1:detail", { title: "Po odhlášení" }));
    prihlasen = false;
    const r = await odesliFrontu(true);
    expect(r.odeslano).toBe(0);
    expect(zapsano).toHaveLength(0);
    expect(neulozeneZmeny()).toHaveLength(1);
    // Po přihlášení zpátky se dopíše sama.
    prihlasen = true;
    expect((await odesliFrontu(true)).odeslano).toBe(1);
    expect(zapsano[0].data).toEqual({ title: "Po odhlášení" });
  });

  it("rozbitý obsah v localStorage frontu neshodí", () => {
    (globalThis as any).localStorage.setItem("jobi_neulozene_zmeny_v1", "{tohle není JSON");
    expect(neulozeneZmeny()).toEqual([]);
    ulozNaPozdeji(polozka("tickets:t1:detail", { title: "Nová" }));
    expect(neulozeneZmeny()).toHaveLength(1);
  });

  it("změnu odcházejícího neodešle ten, kdo se přihlásil po něm", async () => {
    await odesliFrontu(); // zjistí přihlášeného
    ulozNaPozdeji(polozka("tickets:t1:detail", { title: "Od Adama" }));
    kdo = "u2";
    const r = await odesliFrontu(true);
    expect(zapsano).toHaveLength(0);
    expect(r).toMatchObject({ odeslano: 0, zbyva: 1, cekaNaSpojeni: 0 });
    expect(ciziZmena(neulozeneZmeny()[0])).toBe(true);
    // Jeho vlastní změna téhož řádku se s cizí nesmí spojit.
    ulozNaPozdeji(polozka("tickets:t1:detail", { notes: "Od Báry" }));
    expect((await odesliFrontu()).odeslano).toBe(1);
    expect(zapsano[0].data).toEqual({ notes: "Od Báry" });
    kdo = "u1";
    expect((await odesliFrontu()).odeslano).toBe(1);
    expect(zapsano[1].data).toEqual({ title: "Od Adama" });
  });

  it("opravu, kterou kolega přidal během výpadku, fronta nesmaže", async () => {
    const [a, b, c] = [{ id: "a", name: "Displej" }, { id: "b", name: "Kolegova baterie" }, { id: "c", name: "Můj konektor" }];
    zapamatujZaklad("tickets", "t1", "performed_repairs", [a], true);
    ulozNaPozdeji(polozka("tickets:t1:performed_repairs", { performed_repairs: [a, c] }));
    radekVDb = { performed_repairs: [a, b] };
    await odesliFrontu();
    expect((zapsano[0].data as { performed_repairs: { id: string }[] }).performed_repairs.map((x) => x.id).sort()).toEqual(["a", "b", "c"]);
  });

  it("dlouhý výpadek sítě změnu nezasekne; zaseknutou jde zahodit a přepnutí účtu neblokuje", async () => {
    ulozNaPozdeji(polozka("tickets:t1:detail", { title: "X" }));
    dalsiChyba = new Error("Failed to fetch");
    for (let i = 0; i < 20; i++) await odesliFrontu(true);
    expect(neulozeneZmeny()[0].zaseknuto).toBe(false);
    expect((await odesliFrontu(true)).cekaNaSpojeni).toBe(1);
    dalsiChyba = { code: "42501", message: "x" };
    expect((await odesliFrontu(true)).cekaNaSpojeni).toBe(0);
    zahodZmenu(neulozeneZmeny()[0]);
    expect(neulozeneZmeny()).toEqual([]);
  });
});
