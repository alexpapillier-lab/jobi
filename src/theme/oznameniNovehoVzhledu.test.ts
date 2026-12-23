import { describe, it, expect, vi } from "vitest";

vi.mock("../components/Toast", () => ({ showPersistentToast: vi.fn() }));

const { maSeOznamitNovyVzhled, NOVY_VZHLED_VSEM_OD } = await import("./oznameniNovehoVzhledu");

const STARY_UCET = "2026-06-01T10:00:00Z";
const NOVY_UCET = "2027-01-05T10:00:00Z";

describe("oznámení o novém vzhledu", () => {
  it("dostane ho, kdo nový vzhled dostal bez vlastního přičinění", () => {
    expect(maSeOznamitNovyVzhled(undefined, STARY_UCET)).toBe(true);
    expect(maSeOznamitNovyVzhled({ uiScale: 1 }, STARY_UCET)).toBe(true);
  });

  it("dostane ho i ten, kdo nový vzhled dřív zkusil a vypnul", () => {
    expect(maSeOznamitNovyVzhled({ novyVzhled: false }, STARY_UCET)).toBe(true);
  });

  it("nedostane ho, kdo měl nový vzhled zapnutý už dřív", () => {
    expect(maSeOznamitNovyVzhled({ novyVzhled: true }, STARY_UCET)).toBe(false);
  });

  it("nedostane ho, kdo si vzhled výslovně zvolil", () => {
    expect(maSeOznamitNovyVzhled({ vzhled: "stary", novyVzhled: false }, STARY_UCET)).toBe(false);
    expect(maSeOznamitNovyVzhled({ vzhled: "novy" }, STARY_UCET)).toBe(false);
  });

  it("ukáže se jen jednou – i na dalším zařízení", () => {
    expect(maSeOznamitNovyVzhled({ vzhledOznamen: true }, STARY_UCET)).toBe(false);
  });

  it("nové účty starý vzhled neviděly, oznámení nedostanou", () => {
    expect(maSeOznamitNovyVzhled({}, NOVY_UCET)).toBe(false);
    expect(maSeOznamitNovyVzhled({}, NOVY_VZHLED_VSEM_OD)).toBe(false);
  });

  it("bez známého data založení účtu se nic neukazuje", () => {
    expect(maSeOznamitNovyVzhled({}, undefined)).toBe(false);
    expect(maSeOznamitNovyVzhled({}, "nesmysl")).toBe(false);
  });
});
