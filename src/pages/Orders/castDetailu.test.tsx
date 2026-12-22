import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CastDetailuProvider, VCastiDetailu, useCastDetailu, type CastDetailu } from "./castDetailu";

function Karty() {
  const v = useCastDetailu();
  return (
    <>
      {v("postup") && <i>postup</i>}
      {v("hlavni") && <i>opravy</i>}
      {v("bok") && <i>zakaznik</i>}
      <VCastiDetailu cast="postup"><i>hlaska</i></VCastiDetailu>
    </>
  );
}

const vykresli = (cast?: CastDetailu) =>
  renderToStaticMarkup(cast ? <CastDetailuProvider value={cast}><Karty /></CastDetailuProvider> : <Karty />);

describe("části detailu zakázky", () => {
  it("bez kontextu (starý vzhled, úzká obrazovka) se kreslí všechno jako dřív", () => {
    expect(vykresli()).toBe("<i>postup</i><i>opravy</i><i>zakaznik</i><i>hlaska</i>");
  });

  it("každá část vykreslí jen své karty", () => {
    expect(vykresli("postup")).toBe("<i>postup</i><i>hlaska</i>");
    expect(vykresli("hlavni")).toBe("<i>opravy</i>");
    expect(vykresli("bok")).toBe("<i>zakaznik</i>");
  });

  it("tři části dohromady dají každou kartu právě jednou", () => {
    const vse = (["postup", "hlavni", "bok"] as const).map(vykresli).join("");
    for (const karta of ["postup", "opravy", "zakaznik", "hlaska"]) expect(vse.split(`<i>${karta}</i>`).length - 1, karta).toBe(1);
  });
});
