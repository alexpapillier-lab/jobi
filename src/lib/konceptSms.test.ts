import { beforeEach, describe, expect, it, vi } from "vitest";
import { klicKonceptuSms, nactiKonceptSms, ulozKonceptSms, zahodKonceptySms } from "./konceptSms";

const pamet = new Map<string, string>();
vi.stubGlobal("sessionStorage", {
  getItem: (k: string) => pamet.get(k) ?? null,
  setItem: (k: string, v: string) => void pamet.set(k, v),
  removeItem: (k: string) => void pamet.delete(k),
});

const A = klicKonceptuSms("s1", "+420000000001", "z1");
const TED = 1_000_000_000;

describe("koncept SMS", () => {
  beforeEach(() => pamet.clear());

  it("patří jen svému zákazníkovi, zakázce a servisu", () => {
    ulozKonceptSms(A, "Dobrý den", TED);
    expect(nactiKonceptSms(A, TED)).toBe("Dobrý den");
    expect(nactiKonceptSms(klicKonceptuSms("s1", "+420000000002", "z1"), TED)).toBe("");
    expect(nactiKonceptSms(klicKonceptuSms("s1", "+420000000001", "z2"), TED)).toBe("");
    expect(nactiKonceptSms(klicKonceptuSms("s2", "+420000000001", "z1"), TED)).toBe("");
  });
  it("bez telefonu nebo servisu se nic neuloží", () => {
    expect(klicKonceptuSms("s1", "", "z1")).toBeNull();
    ulozKonceptSms(null, "text", TED);
    expect(pamet.size).toBe(0);
  });
  it("po odeslání, po dni a po odhlášení zmizí", () => {
    ulozKonceptSms(A, "text", TED);
    ulozKonceptSms(A, "", TED);
    expect(pamet.size).toBe(0);
    ulozKonceptSms(A, "text", TED);
    expect(nactiKonceptSms(A, TED + 24 * 3_600_000)).toBe("");
    zahodKonceptySms();
    expect(nactiKonceptSms(A, TED)).toBe("");
  });
  it("poškozený záznam nevadí", () => {
    pamet.set("jobi_koncepty_sms_v1", "{rozbité");
    expect(nactiKonceptSms(A, TED)).toBe("");
    ulozKonceptSms(A, "nový", TED);
    expect(nactiKonceptSms(A, TED)).toBe("nový");
  });
});
