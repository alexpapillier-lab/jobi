/**
 * Částka tak, jak ji lidé píšou: „1 250“, „1250,50“, „1.250,50“, „1250,-“,
 * „1 250 Kč“ → text s desetinnou tečkou („1250.5“ zůstane „1250.5“), který
 * bere `Number`. Prázdno = "". Nic jiného než číslo z toho nevyjde.
 */
export function castkaZTextu(text: string): string {
  let t = text.replace(/[^\d.,-]/g, "");
  const minus = t.startsWith("-") ? "-" : "";
  t = t.replace(/-/g, "");
  const oddelovac = Math.max(t.lastIndexOf(","), t.lastIndexOf("."));
  if (oddelovac >= 0) {
    const cela = t.slice(0, oddelovac).replace(/[.,]/g, "");
    const zbytek = t.slice(oddelovac + 1);
    // „1.250“ i „1.250.000“ jsou tisíce; čárka je u nás vždycky desetinná.
    const tisice = !t.includes(",") && /^[1-9]\d{0,2}(\.\d{3})+$/.test(t);
    t = tisice ? cela + zbytek : zbytek ? `${cela || "0"}.${zbytek}` : cela;
  }
  return t ? minus + t : "";
}

/** Hodnota do pole: desetinná čárka, prázdno pro chybějící cenu. */
export function castkaDoPole(hodnota: string | number | null | undefined): string {
  return hodnota == null || (typeof hodnota === "number" && !Number.isFinite(hodnota)) ? "" : String(hodnota).replace(".", ",");
}
