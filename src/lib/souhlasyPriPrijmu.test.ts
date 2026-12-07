import { describe, it, expect } from "vitest";
import { platneSouhlasy, souhlasyPredvyplnit } from "./souhlasyPriPrijmu";

const at = "2026-11-01T10:00:00Z";

describe("dříve udělené souhlasy při příjmu", () => {
  it("výchozí stav: vypnuto", () => {
    expect(souhlasyPredvyplnit(null)).toBe(false);
    expect(souhlasyPredvyplnit({})).toBe(false);
    expect(souhlasyPredvyplnit({ souhlasyPriPrijmuZaskrtnute: "true" })).toBe(false);
    expect(souhlasyPredvyplnit({ souhlasyPriPrijmuZaskrtnute: true })).toBe(true);
  });

  it("nový zákazník bez záznamu: nic", () => {
    expect(platneSouhlasy({ aktualni: {}, historie: [] })).toEqual({});
    expect(platneSouhlasy(null)).toEqual({});
  });

  it("jen platné udělené souhlasy, poslední událost rozhoduje", () => {
    expect(platneSouhlasy({ aktualni: {
      servisni: { udelen: true, at },
      recenze: { udelen: false, at },
      marketing: { udelen: true, at },
    } })).toEqual({ servisni: at, marketing: at });
  });

  it("STOP / odvolané servisní SMS ruší i recenze a marketing", () => {
    expect(platneSouhlasy({ aktualni: {
      servisni: { udelen: false, at, zpusob: "sms_stop" },
      recenze: { udelen: true, at },
      marketing: { udelen: true, at },
    } })).toEqual({});
  });
});
