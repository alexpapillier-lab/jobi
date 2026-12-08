import { beforeEach, describe, expect, it, vi } from "vitest";

const pamet = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => pamet.get(k) ?? null,
  setItem: (k: string, v: string) => void pamet.set(k, v),
  clear: () => pamet.clear(),
});

const volani: { nazev: string; args: Record<string, unknown> }[] = [];
vi.mock("./supabaseClient", () => ({
  supabase: { rpc: (nazev: string, args: Record<string, unknown>) => { volani.push({ nazev, args }); return Promise.resolve({ data: null, error: null }); } },
}));

import { zaznamenejAktivitu, zaznamenejOnboarding } from "./telemetrie";

describe("telemetrie pro Owner", () => {
  beforeEach(() => { volani.length = 0; localStorage.clear(); vi.useRealTimers(); });

  it("aktivita nejvýš jednou za den a servis", () => {
    zaznamenejAktivitu("s1");
    zaznamenejAktivitu("s1");
    zaznamenejAktivitu("s2");
    expect(volani.map((v) => v.args.p_service_id)).toEqual(["s1", "s2"]);
    expect(Object.keys(volani[0].args).sort()).toEqual(["p_platforma", "p_service_id", "p_verze"]);
  });

  it("další pražský den se zapíše znovu", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-07T22:30:00Z")); // Praha 23:30
    zaznamenejAktivitu("s1");
    vi.setSystemTime(new Date("2026-12-07T23:30:00Z")); // Praha 0:30 dalšího dne
    zaznamenejAktivitu("s1");
    expect(volani).toHaveLength(2);
  });

  it("onboarding posílá jen nově splněné kroky", () => {
    zaznamenejOnboarding("s1", ["firma"]);
    zaznamenejOnboarding("s1", ["firma", "zkratka"]);
    zaznamenejOnboarding("s1", ["firma", "zkratka"]);
    expect(volani.map((v) => v.args.p_kroky)).toEqual([["firma"], ["zkratka"]]);
  });
});
