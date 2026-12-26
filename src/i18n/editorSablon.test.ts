import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { VARIABLES, type BlockType, type SlotItemType } from "../../jobidocs/core/index";
import { NAZVY_POLI, TEXTY_NAHLEDU, popisekJadra } from "../../jobidocs/src/editor/prekladDokumentu";
import { BLOCK_TYPE_LABELS, SLOT_ITEM_LABELS, createBlock, createSlotItem, fieldRowFromVariable, novyRadek } from "../../jobidocs/src/editor/templateOps";
import en from "./en.json";
import { nastavJazykProTest } from "./jazyk";
import { nastavSlovnikProTest } from "./preklad";

const anglicky = () => { nastavJazykProTest("en"); nastavSlovnikProTest(en as Record<string, string>); };
afterEach(() => { nastavJazykProTest("cs"); nastavSlovnikProTest(null); });

describe("editor šablon anglicky", () => {
  it("nové bloky, prvky a řádky mají na dokladu stejný obsah jako v češtině", () => {
    const obsah = () => JSON.stringify([...(Object.keys(BLOCK_TYPE_LABELS) as BlockType[]).map(createBlock), ...(Object.keys(SLOT_ITEM_LABELS) as SlotItemType[]).map(createSlotItem), ...VARIABLES.map((v) => fieldRowFromVariable(v.key)), novyRadek()],
      (klic, hodnota) => (klic === "id" ? undefined : hodnota));
    const cesky = obsah();
    anglicky();
    expect(popisekJadra("Zákazník")).toBe("Customer");
    expect(obsah()).toBe(cesky);
  });

  it("texty náhledu odpovídají tomu, co jádro v editoru opravdu píše", () => {
    const jadro = readFileSync("jobidocs/core/render.ts", "utf8");
    const chybi = [...TEXTY_NAHLEDU, ...NAZVY_POLI].filter((t) => !jadro.includes(t));
    expect(chybi).toEqual([]);
  });

  it("název pole najde člověk anglicky u každé proměnné", () => {
    anglicky();
    for (const v of VARIABLES) for (const t of [v.label, v.group]) expect(popisekJadra(t), t).not.toMatch(/[ěščřžýáíéúůťďň]/i);
  });
});
