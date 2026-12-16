import { continueRender, delayRender, staticFile } from "remotion";

/** Barvy a písmo značky Jobi – stejné tokeny jako web (web/kalibr.css). */
export const BARVY = {
  papir: "#FFFFFF",
  plocha: "#F3F5F2",
  plocha2: "#E8EBE7",
  inkoust: "#111412",
  text2: "#3D423E",
  text3: "#666C67",
  znacka: "#2ec8ff",
  znackaText: "#00698F",
  znackaJemna: "#E6F8FF",
};

export const PISMO = '"IBM Plex Sans", "Helvetica Neue", Arial, sans-serif';

let nacteno = false;
/** Načte IBM Plex Sans (SIL OFL 1.1, video/public/fonts) dřív, než se začne renderovat. */
export function nactiPismo() {
  if (nacteno || typeof document === "undefined") return;
  nacteno = true;
  const h = delayRender("Písmo IBM Plex Sans");
  const soubory = ["ibm-plex-sans-var-latin.woff2", "ibm-plex-sans-var-latin-ext.woff2"];
  Promise.all(
    soubory.map((s) => new FontFace("IBM Plex Sans", `url(${staticFile(`fonts/${s}`)}) format("woff2")`, { weight: "100 700", stretch: "75% 100%" }).load()),
  )
    .then((f) => f.forEach((x) => document.fonts.add(x)))
    .finally(() => continueRender(h));
}
