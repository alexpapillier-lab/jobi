import { beforeEach, describe, expect, it, vi } from "vitest";
import { bezCizichSouhlasu, defaultDraft, konceptJinehoZakaznika, konceptSeZakaznikem, vymenKonceptPriPrepnuti, type ZakaznikDoKonceptu } from "./koncept";
import { clearOnSignOut } from "../../lib/storageInvalidation";

const zakaznik = (id: string, name: string, phone: string): ZakaznikDoKonceptu => ({
  id, name, phone, email: null, company: null, ico: null, address_street: null, address_city: null, address_zip: null, note: null,
});
const A = zakaznik("a", "Zákazník A", "111");
const B = zakaznik("b", "Zákazník B", "222");
const seZarizenim = (d: ReturnType<typeof defaultDraft>) => ({ ...d, devices: [{ ...d.devices[0], deviceLabel: "Mobil" }] });

describe("nová zakázka z karty zákazníka", () => {
  it("po otevření u A a pak u B nese všechny údaje B, ne jen vazbu", () => {
    const poA = konceptSeZakaznikem(defaultDraft(), { ...A, company: "Firma A", ico: "12345679" });
    const poB = konceptSeZakaznikem(poA, B);
    expect(poB).toMatchObject({ customerId: "b", customerName: "Zákazník B", customerPhone: "222", company: "", ico: "" });
  });

  it("u téhož zákazníka zůstane, co už je přepsané", () => {
    const d = { ...konceptSeZakaznikem(defaultDraft(), A), customerPhone: "999", customerEmail: "" };
    expect(konceptSeZakaznikem(d, { ...A, email: "a@example.test" })).toMatchObject({ customerPhone: "999", customerEmail: "a@example.test" });
  });

  it("ptá se jen u rozepsané práce pro někoho jiného", () => {
    const jenA = konceptSeZakaznikem(defaultDraft(), A);
    expect(konceptJinehoZakaznika(jenA, B)).toBe(false);
    expect(konceptJinehoZakaznika(seZarizenim(jenA), B)).toBe(true);
    expect(konceptJinehoZakaznika(seZarizenim(jenA), A)).toBe(false);
    expect(konceptJinehoZakaznika(seZarizenim(defaultDraft()), B)).toBe(false);
    expect(konceptJinehoZakaznika(seZarizenim({ ...defaultDraft(), customerName: "Někdo" }), B)).toBe(true);
  });

  it("souhlas se SMS nepřejde na zákazníka s jiným číslem", () => {
    const d = { ...defaultDraft(), customerPhone: "+420 777 000 111", smsSouhlasy: { servisni: "znění" }, smsSouhlasyPredvyplneno: true };
    expect(bezCizichSouhlasu(d, "777000222")).toMatchObject({ smsSouhlasy: undefined, smsSouhlasyPredvyplneno: undefined });
    expect(bezCizichSouhlasu(d, "+420777000111").smsSouhlasy).toEqual({ servisni: "znění" });
    expect(bezCizichSouhlasu({ ...d, customerPhone: "" }, "777000222").smsSouhlasy).toEqual({ servisni: "znění" });
    expect(konceptSeZakaznikem(d, { ...B, phone: "+420777000222" }).smsSouhlasy).toBeUndefined();
  });
});

describe("přepnutí servisu s rozepsanou zakázkou", () => {
  const data = new Map<string, string>();
  beforeEach(() => {
    data.clear();
    vi.stubGlobal("localStorage", {
      get length() { return data.size; },
      key: (i: number) => [...data.keys()][i] ?? null,
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    });
  });

  it("odloží koncept ke svému servisu a po návratu ho vrátí", () => {
    const rozepsany = seZarizenim(konceptSeZakaznikem(defaultDraft(), A));
    const vDruhem = vymenKonceptPriPrepnuti("s1", "s2", rozepsany);
    expect(vDruhem).toEqual(defaultDraft());
    expect(vymenKonceptPriPrepnuti("s2", "s1", vDruhem)).toMatchObject({ customerId: "a", customerName: "Zákazník A" });
  });

  it("odhlášení odložené koncepty smaže", () => {
    vymenKonceptPriPrepnuti("s1", "s2", seZarizenim(konceptSeZakaznikem(defaultDraft(), A)));
    data.set("jobi_nova_reklamace_koncept_v1", "{}");
    data.set("jobi_nova_reklamace_koncept_v1__s1", "{}");
    expect(data.size).toBe(3);
    clearOnSignOut();
    expect([...data.keys()]).toEqual([]);
  });
});
