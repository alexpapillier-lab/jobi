import { describe, expect, it } from "vitest";
import { cisloZasilky, dopravceTrasy, klicTrasy, muzeJetDomu, nabidkaDoKonceptu, normalizujNastaveniZasilek, normalizujStavyDomu, type ZakazkaZasilky, druhaPobocka, stavZasilkyText, historiePrepravy, historieZasilky, htmlProtokolu, pohybZakazkyVZasilce, jeMimoPobocku, krokyPresunu, mapZasilka, nepreveztePolozky, otevrenyKoncept, popisUmisteni, stitekUmisteni, umisteniZakazky, type Zasilka } from "./zasilky";

const nazev = (id: string) => ({ b: "Brno", p: "Praha" }[id] ?? id);

describe("umístění zakázky", () => {
  it("doma: bez umístění nebo umístění na vlastní pobočce", () => {
    expect(umisteniZakazky({ branchId: "b" })).toEqual({ druh: "doma" });
    expect(umisteniZakazky({ branchId: "b", locationBranchId: "b" })).toEqual({ druh: "doma" });
    expect(stitekUmisteni({ druh: "doma" }, nazev)).toBeNull();
  });

  it("jinde a na cestě", () => {
    expect(umisteniZakazky({ branchId: "b", locationBranchId: "p" })).toEqual({ druh: "jinde", branchId: "p" });
    expect(umisteniZakazky({ branchId: "b", locationBranchId: "p", transitShipmentId: "z1" })).toEqual({ druh: "na_ceste", doBranchId: "p", shipmentId: "z1" });
    // Cesta zpátky domů: location je NULL (cíl = vlastní pobočka), cestuje se k branchId.
    expect(umisteniZakazky({ branchId: "b", locationBranchId: null, transitShipmentId: "z2" })).toEqual({ druh: "na_ceste", doBranchId: "b", shipmentId: "z2" });
    expect(stitekUmisteni({ druh: "jinde", branchId: "p" }, nazev)).toBe("Praha");
    expect(stitekUmisteni({ druh: "na_ceste", doBranchId: "b", shipmentId: "z" }, nazev)).toBe("→ Brno");
    // Se známou pobočkou odeslání: odkud → kam.
    expect(stitekUmisteni({ druh: "na_ceste", doBranchId: "b", shipmentId: "z" }, nazev, (z) => (z === "z" ? "p" : null))).toBe("Praha → Brno");
    expect(stitekUmisteni({ druh: "na_ceste", doBranchId: "b", shipmentId: "jina" }, nazev, (z) => (z === "z" ? "p" : null))).toBe("→ Brno");
    expect(popisUmisteni({ druh: "na_ceste", doBranchId: "p", shipmentId: "z" }, nazev, "Brno")).toBe("Na cestě do pobočky Praha");
    expect(popisUmisteni({ druh: "doma" }, nazev, "Brno")).toBe("Na své pobočce (Brno)");
  });
});

describe("zásilka", () => {
  const radek = {
    id: "z1", service_id: "s", cislo: 7, from_branch_id: "b", to_branch_id: "p", status: "sent", carrier: "PPL", tracking_number: "123",
    note: null, created_by: "u", created_at: "2026-09-16T10:00:00Z", sent_by: "u", sent_at: "2026-09-16T11:00:00Z", received_by: null, received_at: null,
    ticket_shipment_items: [
      { id: "i2", shipment_id: "z1", ticket_id: "t2", added_at: "2026-09-16T10:05:00Z", received_at: null, note: null },
      { id: "i1", shipment_id: "z1", ticket_id: "t1", added_at: "2026-09-16T10:01:00Z", received_at: "2026-09-17T08:00:00Z", note: null },
    ],
  };

  it("mapuje řádek, položky řadí podle přidání a spočítá nepřevzaté", () => {
    const z = mapZasilka(radek);
    expect(z.cislo).toBe(7);
    expect(cisloZasilky(z)).toBe("Z-0007");
    expect(z.polozky.map((p) => p.ticketId)).toEqual(["t1", "t2"]);
    expect(nepreveztePolozky(z).map((p) => p.ticketId)).toEqual(["t2"]);
    expect(nepreveztePolozky({ ...z, status: "draft" })).toEqual([]);
    expect(z.note).toBe("");
  });

  it("otevřený koncept a druhá pobočka", () => {
    const koncept: Zasilka = { ...mapZasilka(radek), id: "k", status: "draft" };
    const zasilky = [mapZasilka(radek), koncept];
    expect(otevrenyKoncept(zasilky, "b", "p")?.id).toBe("k");
    expect(otevrenyKoncept(zasilky, "p", "b")).toBeNull();
    expect(druhaPobocka([{ id: "b" }, { id: "p" }], "b")).toBe("p");
    expect(druhaPobocka([{ id: "b" }, { id: "p" }, { id: "o" }], "b")).toBeNull();
  });

  it("protokol obsahuje pobočky, zakázky a escapuje HTML", () => {
    const html = htmlProtokolu(mapZasilka(radek), {
      nazevPobocky: nazev,
      zakazky: [{ ticketId: "t1", code: "BR26000001", device: "iPhone <13>", customer: "Novák & syn" }],
      servis: "Servis",
    });
    expect(html).toContain("Z-0007");
    expect(html).toContain("Brno");
    expect(html).toContain("Praha");
    expect(html).toContain("BR26000001");
    expect(html).toContain("iPhone &lt;13&gt;");
    expect(html).toContain("Novák &amp; syn");
    expect(html).toContain("PPL");
  });
});

describe("nastavení modulu", () => {
  it("výchozí hodnoty a normalizace", async () => {
    const { normalizujNastaveniZasilek } = await import("./zasilky");
    expect(normalizujNastaveniZasilek(undefined)).toEqual({ postup: true, filtr: true, upozorneniDni: 0, portal: true, stavyDomu: null, dopravceTras: {} });
    expect(normalizujNastaveniZasilek({ zasilky_postup: false, zasilky_filtr: false, zasilky_upozorneni_dni: 3.7, zasilky_portal: false }))
      .toEqual({ postup: false, filtr: false, upozorneniDni: 3, portal: false, stavyDomu: null, dopravceTras: {} });
    expect(normalizujNastaveniZasilek({ zasilky_upozorneni_dni: -5 }).upozorneniDni).toBe(0);
    expect(normalizujNastaveniZasilek({ zasilky_upozorneni_dni: "7" }).upozorneniDni).toBe(0);
  });
});

describe("dniBezZmenyJinde", () => {
  it("hlásí jen zakázky mimo pobočku po limitu", async () => {
    const { dniBezZmenyJinde } = await import("./zasilky");
    const ted = new Date("2026-09-16T12:00:00Z");
    const pred5 = "2026-09-11T10:00:00Z";
    expect(dniBezZmenyJinde({ branchId: "b", locationBranchId: "p", updatedAt: pred5 }, 3, ted)).toBe(5);
    expect(dniBezZmenyJinde({ branchId: "b", locationBranchId: "p", updatedAt: pred5 }, 7, ted)).toBeNull();
    expect(dniBezZmenyJinde({ branchId: "b", updatedAt: pred5 }, 3, ted)).toBeNull(); // doma
    expect(dniBezZmenyJinde({ branchId: "b", locationBranchId: "p", updatedAt: pred5 }, 0, ted)).toBeNull(); // vypnuto
    expect(dniBezZmenyJinde({ branchId: "b", locationBranchId: null, transitShipmentId: "z", updatedAt: pred5 }, 3, ted)).toBe(5); // na cestě zpět
  });
});

describe("krokyPresunu", () => {
  const z = (prepis: Partial<Zasilka> & { polozkaPrevzata?: boolean }): Zasilka => ({
    id: "z", serviceId: "s", cislo: 1, fromBranchId: "b", toBranchId: "p", status: "sent", carrier: "", trackingNumber: "", note: "",
    createdBy: null, createdAt: "2026-09-10T10:00:00Z", sentBy: null, sentAt: "2026-09-10T11:00:00Z", receivedBy: null, receivedAt: null, cancelledAt: null, cancelledBy: null,
    polozky: [{ id: "i", shipmentId: prepis.id ?? "z", ticketId: "t", addedAt: "2026-09-10T10:00:00Z", addedBy: null, receivedAt: prepis.polozkaPrevzata ? "2026-09-11T08:00:00Z" : null, receivedBy: null, note: "" }],
    ...prepis,
  });
  const t = (u: Partial<{ locationBranchId: string | null; transitShipmentId: string | null }> = {}) => ({ id: "t", branchId: "b", ...u });

  it("zakázka opravená doma žádné kroky nemá", () => {
    expect(krokyPresunu(t(), [], nazev, false)).toEqual({ predOpravou: [], poOprave: [] });
  });

  it("stornovaná zásilka se nepočítá – zakázka zůstala doma", () => {
    expect(krokyPresunu(t(), [z({ status: "cancelled", cancelledAt: "2026-09-10T12:00:00Z" })], nazev, false)).toEqual({ predOpravou: [], poOprave: [] });
    expect(nepreveztePolozky(z({ status: "cancelled" }))).toEqual([]);
    expect(stavZasilkyText("cancelled")).toBe("Stornováno");
  });

  it("v konceptu: čeká na odeslání", () => {
    const k = krokyPresunu(t(), [z({ status: "draft", sentAt: null })], nazev, false);
    expect(k.predOpravou[0]).toMatchObject({ id: "odeslano", hotovo: false, poznamka: "V konceptu zásilky Z-0001, čeká na odeslání" });
    expect(k.predOpravou[1]).toMatchObject({ id: "prevzato", hotovo: false });
  });

  it("na cestě → převzato v Praze → opraveno, čeká na zpáteční zásilku", () => {
    const naCeste = krokyPresunu(t({ locationBranchId: "p", transitShipmentId: "z" }), [z({})], nazev, false);
    expect(naCeste.predOpravou[0].hotovo).toBe(true);
    expect(naCeste.predOpravou[1]).toMatchObject({ hotovo: false, poznamka: "Na cestě" });

    const vPraze = krokyPresunu(t({ locationBranchId: "p" }), [z({ polozkaPrevzata: true, status: "received" })], nazev, true);
    expect(vPraze.predOpravou[1].hotovo).toBe(true);
    expect(vPraze.poOprave[0]).toMatchObject({ id: "zpet", label: "Zpět v pobočce Brno", hotovo: false, poznamka: "Opraveno – přidejte do zásilky zpět", akce: true });
  });

  it("zpáteční zásilka: koncept, na cestě, doma", () => {
    const tam = z({ polozkaPrevzata: true, status: "received" });
    const zpetKoncept = z({ id: "y", cislo: 2, fromBranchId: "p", toBranchId: "b", status: "draft", createdAt: "2026-09-12T10:00:00Z", sentAt: null });
    expect(krokyPresunu(t({ locationBranchId: "p" }), [tam, zpetKoncept], nazev, true).poOprave[0]).toMatchObject({ hotovo: false, poznamka: "V konceptu zpáteční zásilky Z-0002", akce: false });
    const zpetSent = { ...zpetKoncept, status: "sent" as const };
    expect(krokyPresunu(t({ locationBranchId: null, transitShipmentId: "y" }), [tam, zpetSent], nazev, true).poOprave[0]).toMatchObject({ hotovo: false, poznamka: "Na cestě zpět" });
    const zpetDoma = { ...zpetSent, status: "received" as const, polozky: [{ ...zpetSent.polozky[0], receivedAt: "2026-09-13T08:00:00Z" }] };
    expect(krokyPresunu(t(), [tam, zpetDoma], nazev, true).poOprave[0]).toMatchObject({ hotovo: true });
  });
});

describe("zakázka mimo pobočku", () => {
  it("doma a fyzicky na aktivní pobočce není mimo", () => {
    expect(jeMimoPobocku({ branchId: "b" }, "b")).toBe(false);
    expect(jeMimoPobocku({ branchId: "b", locationBranchId: "p" }, "p")).toBe(false);
  });

  it("odeslaná jinam nebo fyzicky jinde je mimo", () => {
    expect(jeMimoPobocku({ branchId: "b", locationBranchId: "p" }, "b")).toBe(true);
  });

  it("v zásilce je mimo pro odesílatele i příjemce, dokud nepřijde", () => {
    const t = { branchId: "b", locationBranchId: "p", transitShipmentId: "z1" };
    expect(jeMimoPobocku(t, "b")).toBe(true);
    expect(jeMimoPobocku(t, "p")).toBe(true);
    expect(jeMimoPobocku({ branchId: "b", locationBranchId: null, transitShipmentId: "z2" }, "b")).toBe(true);
  });

  it("bez aktivní pobočky nebo bez pobočky zakázky se nic neskrývá", () => {
    expect(jeMimoPobocku({ branchId: "b", transitShipmentId: "z" }, null)).toBe(false);
    expect(jeMimoPobocku({ transitShipmentId: "z" }, "b")).toBe(false);
  });
});

describe("historie zásilky", () => {
  const polozka = (id: string, receivedAt: string | null, receivedBy: string | null) => ({ id, shipmentId: "z", ticketId: id, addedAt: "2026-09-10T10:00:00Z", addedBy: "u1", receivedAt, receivedBy, note: "" });
  const zas = (prepis: Partial<Zasilka>): Zasilka => ({
    id: "z", serviceId: "s", cislo: 1, fromBranchId: "b", toBranchId: "p", status: "sent", carrier: "", trackingNumber: "", note: "",
    createdBy: "u1", createdAt: "2026-09-10T10:00:00Z", sentBy: "u2", sentAt: "2026-09-10T11:00:00Z", receivedBy: null, receivedAt: null, cancelledAt: null, cancelledBy: null,
    polozky: [], ...prepis,
  });
  const kod = (id: string) => `K-${id}`;

  it("založení, přidání zakázek a odeslání s autory, od nejstaršího", () => {
    const h = historieZasilky(zas({ polozky: [polozka("a", null, null), polozka("b", null, null)] }), kod);
    expect(h).toEqual([
      { kdy: "2026-09-10T10:00:00Z", text: "Zásilka založena", kdo: "u1" },
      { kdy: "2026-09-10T10:00:00Z", text: "Přidáno: K-a, K-b", kdo: "u1" },
      { kdy: "2026-09-10T11:00:00Z", text: "Odeslána (2 zakázky)", kdo: "u2" },
    ]);
  });

  it("převzetí po dávkách; poslední dávka označí zásilku za kompletní", () => {
    const h = historieZasilky(
      zas({
        status: "received", receivedAt: "2026-09-12T09:00:00Z", receivedBy: "u4",
        polozky: [polozka("a", "2026-09-11T08:00:00Z", "u3"), polozka("b", "2026-09-12T09:00:00Z", "u4"), polozka("c", "2026-09-12T09:00:00Z", "u4")],
      }),
      kod,
    );
    expect(h.slice(3)).toEqual([
      { kdy: "2026-09-11T08:00:00Z", text: "Převzato: K-a", kdo: "u3" },
      { kdy: "2026-09-12T09:00:00Z", text: "Převzato: K-b, K-c – zásilka kompletní", kdo: "u4" },
    ]);
  });

  it("přidání v různých minutách nebo od různých lidí je zvlášť", () => {
    const h = historieZasilky(
      zas({ polozky: [{ ...polozka("a", null, null), addedAt: "2026-09-10T10:00:10Z" }, { ...polozka("b", null, null), addedAt: "2026-09-10T10:00:50Z" }, { ...polozka("c", null, null), addedAt: "2026-09-10T10:05:00Z", addedBy: "u9" }] }),
      kod,
    );
    expect(h.filter((u) => u.text.startsWith("Přidáno"))).toEqual([
      { kdy: "2026-09-10T10:00:10Z", text: "Přidáno: K-a, K-b", kdo: "u1" },
      { kdy: "2026-09-10T10:05:00Z", text: "Přidáno: K-c", kdo: "u9" },
    ]);
  });

  it("dílčí převzetí bez uloženého autora ho nevymýšlí", () => {
    const h = historieZasilky(zas({ polozky: [polozka("a", "2026-09-11T08:00:00Z", null)] }), kod);
    expect(h[3]).toEqual({ kdy: "2026-09-11T08:00:00Z", text: "Převzato: K-a", kdo: null });
  });

  it("zásilka bez zakázek, storno a DPD", () => {
    const h = historieZasilky(
      zas({ status: "received", receivedAt: "2026-09-11T08:00:00Z", receivedBy: "u4" }),
      kod,
      { createdAt: "2026-09-10T11:30:00Z", createdBy: "u7", cancelledAt: null, deliveredAt: "2026-09-11T07:00:00Z" },
    );
    expect(h.find((u) => u.text === "Přeprava DPD objednána")?.kdo).toBe("u7");
    expect(h.map((u) => u.text)).toEqual(["Zásilka založena", "Odeslána bez zakázek", "Přeprava DPD objednána", "DPD: balík doručen", "Zásilka převzata"]);
    const p = historieZasilky(zas({}), kod, null, { createdAt: "2026-09-10T11:10:00Z", createdBy: "u8", cancelledAt: "2026-09-10T11:20:00Z", cancelledBy: "u8", deliveredAt: null });
    expect(p.map((u) => u.text)).toEqual(["Zásilka založena", "Odeslána bez zakázek", "Přeprava PPL založena (štítek)", "Přeprava PPL zrušena"]);
    const s = historieZasilky(zas({ status: "cancelled", cancelledAt: "2026-09-10T12:00:00Z", cancelledBy: "u5" }), kod);
    expect(s[s.length - 1]).toEqual({ kdy: "2026-09-10T12:00:00Z", text: "Zásilka stornována", kdo: "u5" });
  });
});

describe("pohyb zakázky v zásilce", () => {
  const polozka = (id: string, v: { receivedAt?: string | null; receivedBy?: string | null } = {}) =>
    ({ id, shipmentId: "z", ticketId: id, addedAt: "2026-09-10T10:00:00Z", addedBy: "u1", receivedAt: v.receivedAt ?? null, receivedBy: v.receivedBy ?? null, note: "" });
  const zas = (prepis: Partial<Zasilka>): Zasilka => ({
    id: "z", serviceId: "s", cislo: 1, fromBranchId: "b", toBranchId: "p", status: "sent", carrier: "", trackingNumber: "", note: "",
    createdBy: "u1", createdAt: "2026-09-10T09:00:00Z", sentBy: "u2", sentAt: "2026-09-10T11:00:00Z", receivedBy: null, receivedAt: null, cancelledAt: null, cancelledBy: null,
    polozky: [], ...prepis,
  });

  it("přidání, odeslání a převzetí s autory, jen pro danou zakázku", () => {
    const z = zas({ status: "received", receivedAt: "2026-09-12T09:00:00Z", receivedBy: "u4", polozky: [polozka("a", { receivedAt: "2026-09-11T08:00:00Z", receivedBy: "u3" }), polozka("b", { receivedAt: "2026-09-12T09:00:00Z" })] });
    expect(pohybZakazkyVZasilce(z, "a").map((e) => [e.text, e.kdo])).toEqual([["Přidána do zásilky", "u1"], ["Odeslána", "u2"], ["Převzata", "u3"]]);
    // Bez autora na položce, ale převzaté společně s celou zásilkou → autor zásilky.
    expect(pohybZakazkyVZasilce(z, "b").at(-1)).toEqual({ kdy: "2026-09-12T09:00:00Z", text: "Převzata", kdo: "u4" });
    expect(pohybZakazkyVZasilce(z, "x")).toEqual([]);
  });

  it("storno zásilky", () => {
    const z = zas({ status: "cancelled", cancelledAt: "2026-09-10T12:00:00Z", cancelledBy: "u5", polozky: [polozka("a")] });
    expect(pohybZakazkyVZasilce(z, "a").at(-1)).toEqual({ kdy: "2026-09-10T12:00:00Z", text: "Zásilka stornována", kdo: "u5" });
  });
});

describe("přeprava v historii zakázky", () => {
  const polozka = { id: "i", shipmentId: "z", ticketId: "t", addedAt: "2026-11-10T09:00:00Z", addedBy: "u1", receivedAt: "2026-11-11T10:00:00Z", receivedBy: "u3", note: "" };
  const z: Zasilka = {
    id: "z", serviceId: "s", cislo: 12, fromBranchId: "b", toBranchId: "p", status: "received", carrier: "DPD", trackingNumber: "", note: "",
    createdBy: "u1", createdAt: "2026-11-10T08:00:00Z", sentBy: "u2", sentAt: "2026-11-10T15:00:00Z", receivedBy: "u3", receivedAt: "2026-11-11T10:00:00Z", cancelledAt: null, cancelledBy: null,
    polozky: [polozka],
  };
  const dpd = {
    id: "d", shipmentId: "z", mode: "courier" as const, status: "delivered", statusText: "Doručeno", pickupDate: "2026-11-10", parcelNumbers: ["1234"],
    createdAt: "2026-11-10T14:00:00Z", createdBy: "u2", cancelledAt: null, cancelledBy: null, deliveredAt: "2026-11-11T09:30:00Z", trackingAt: "2026-11-11T09:45:00Z",
  };

  it("pohyb v zásilce a DPD od nejnovějšího, s trasou a autorem", () => {
    const h = historiePrepravy("t", [z], [dpd], nazev);
    expect(h.map((x) => x.titulek)).toEqual(["Převzata na pobočce Praha", "DPD: doručeno", "Odeslána v zásilce", "DPD: objednán kurýr na 10. 11.", "Přidána do zásilky"]);
    expect(h[0]).toMatchObject({ popis: "Z-0012 · Brno → Praha", kdo: "u3" });
    expect(h.find((x) => x.titulek.startsWith("DPD: objednán"))).toMatchObject({ popis: "Z-0012 · Brno → Praha · balík 1234", kdo: "u2" });
  });

  it("na cestě: poslední stav ze sledování; zrušená objednávka", () => {
    const naCeste = { ...dpd, status: "in_transit", statusText: "Na depu Brno", deliveredAt: null };
    expect(historiePrepravy("t", [z], [naCeste], nazev).find((x) => x.titulek === "DPD: poslední stav ze sledování")?.popis).toBe("Na depu Brno · balík 1234");
    const zrusena = { ...dpd, mode: "label" as const, status: "cancelled", deliveredAt: null, cancelledAt: "2026-11-10T14:30:00Z", cancelledBy: "u4" };
    const h = historiePrepravy("t", [z], [zrusena], nazev);
    expect(h.find((x) => x.titulek === "DPD: přeprava zrušena")).toMatchObject({ kdo: "u4" });
    expect(h.some((x) => x.titulek === "DPD: vytvořen štítek")).toBe(true);
    expect(h.some((x) => x.titulek.includes("sledování"))).toBe(false);
  });

  it("PPL: štítek, doručení a storno; odmítnutý pokus se nepíše", () => {
    const ppl = {
      id: "p1", shipmentId: z.id, status: "delivered", statusText: "Delivered", shipmentNumbers: ["40990000001"],
      createdAt: "2026-11-10T09:00:00Z", createdBy: "u5", cancelledAt: null, cancelledBy: null, deliveredAt: "2026-11-11T12:00:00Z", trackingAt: "2026-11-11T12:05:00Z",
    };
    const h = historiePrepravy("t", [z], [], nazev, [ppl, { ...ppl, id: "p0", status: "error", shipmentNumbers: [], deliveredAt: null }]);
    expect(h.filter((x) => x.titulek.startsWith("PPL")).map((x) => x.titulek)).toEqual(["PPL: doručeno", "PPL: vytvořen štítek"]);
    expect(h.find((x) => x.titulek === "PPL: vytvořen štítek")).toMatchObject({ popis: "Z-0012 · Brno → Praha · zásilka 40990000001", kdo: "u5" });
    const zrusena = historiePrepravy("t", [z], [], nazev, [{ ...ppl, status: "cancelled", deliveredAt: null, cancelledAt: "2026-11-10T10:00:00Z", cancelledBy: "u6" }]);
    expect(zrusena.find((x) => x.titulek === "PPL: zásilka stornována")).toMatchObject({ kdo: "u6" });
    expect(historiePrepravy("t", [z], [], nazev, [{ ...ppl, status: "in_transit", deliveredAt: null }]).find((x) => x.titulek === "PPL: poslední stav ze sledování")?.popis)
      .toBe("Delivered · zásilka 40990000001");
  });

  it("zakázka, která v zásilce není, nemá v historii žádný pohyb", () => {
    expect(historiePrepravy("jina", [z], [], nazev)).toEqual([]);
  });
});

describe("nabídka „můžou jet domů“", () => {
  const zak = (id: string, branchId: string | null, status: string | null, extra: Partial<ZakazkaZasilky> = {}): ZakazkaZasilky => ({
    id, code: `TST-${id}`, title: "Testovací zařízení", customerName: "Jan Testovací", serial: `SN-${id}`,
    status, branchId, locationBranchId: "p", transitShipmentId: null, ...extra,
  });
  const jeHotova = (s: string) => s === "hotovo";
  const zaklad = { vZasilce: [] as string[], cilovaPobockaId: "b", hledat: "", iHotove: false, jeHotova };
  const kandidati = [
    zak("1", "b", "k_otestovani"),
    zak("2", "b", "napsat_zakaznik"),
    zak("3", "b", "ceka_na_zakaznika"),
    zak("4", "b", "hotovo"),
    zak("5", "p", "prijato"),
    zak("6", "p", "hotovo"),
  ];
  const ids = (l: ZakazkaZasilky[]) => l.map((t) => t.id);

  it("bez vybraných stavů nabízí domů všechny zakázky cílové pobočky (původní chování), hotové napřed", () => {
    const n = nabidkaDoKonceptu(kandidati, { ...zaklad, stavyDomu: null });
    expect(ids(n.domu)).toEqual(["4", "1", "2", "3"]);
    expect(ids(n.ostatni)).toEqual(["5"]);
  });

  it("s vybranými stavy jedou domů jen zakázky v nich, ostatní zůstanou k ručnímu přidání", () => {
    const n = nabidkaDoKonceptu(kandidati, { ...zaklad, stavyDomu: ["k_otestovani", "hotovo"] });
    expect(ids(n.domu)).toEqual(["4", "1"]);
    expect(ids(n.ostatni)).toEqual(["2", "3", "5"]);
  });

  it("hotová zakázka cílové pobočky mimo vybrané stavy se mezi ostatními ukáže jen s „I hotové“", () => {
    const n = nabidkaDoKonceptu(kandidati, { ...zaklad, stavyDomu: ["k_otestovani"] });
    expect(ids(n.domu)).toEqual(["1"]);
    expect(ids(n.ostatni)).not.toContain("4");
    const vse = nabidkaDoKonceptu(kandidati, { ...zaklad, iHotove: true, stavyDomu: ["k_otestovani"] });
    expect(ids(vse.ostatni)).toEqual(["2", "3", "4", "5", "6"]);
  });

  it("vynechá zakázky už v zásilce, na cestě a nevyhovující hledání", () => {
    const l = [...kandidati, zak("7", "b", "k_otestovani", { transitShipmentId: "z9" })];
    const n = nabidkaDoKonceptu(l, { ...zaklad, vZasilce: ["1"], stavyDomu: ["k_otestovani"] });
    expect(ids(n.domu)).toEqual([]);
    const h = nabidkaDoKonceptu(l, { ...zaklad, hledat: "sn-2", stavyDomu: null });
    expect(ids(h.domu)).toEqual(["2"]);
    expect(ids(h.ostatni)).toEqual([]);
  });

  it("muzeJetDomu a normalizace stavů z configu", () => {
    expect(muzeJetDomu({ branchId: "b", status: "k_otestovani" }, "b", ["k_otestovani"])).toBe(true);
    expect(muzeJetDomu({ branchId: "b", status: null }, "b", ["k_otestovani"])).toBe(false);
    expect(muzeJetDomu({ branchId: "p", status: "k_otestovani" }, "b", null)).toBe(false);
    expect(muzeJetDomu({ branchId: null, status: "k_otestovani" }, "b", null)).toBe(false);
    expect(normalizujStavyDomu(undefined)).toBeNull();
    expect(normalizujStavyDomu([])).toBeNull();
    expect(normalizujStavyDomu("k_otestovani")).toBeNull();
    expect(normalizujStavyDomu(["a", "a", "", 3, "b"])).toEqual(["a", "b"]);
    expect(normalizujNastaveniZasilek({ zasilky_stavy_domu: ["k_otestovani"] }).stavyDomu).toEqual(["k_otestovani"]);
  });

  it("výchozí dopravce podle trasy: jen platné trasy a hodnoty, směr se rozlišuje", () => {
    const n = normalizujNastaveniZasilek({ zasilky_dopravce_tras: { "h>b": "ppl", "b>h": "dpd", "h>o": "gls", spatne: "ppl" } });
    expect(n.dopravceTras).toEqual({ "h>b": "ppl", "b>h": "dpd" });
    expect(dopravceTrasy(n, "h", "b")).toBe("ppl");
    expect(dopravceTrasy(n, "b", "h")).toBe("dpd");
    expect(dopravceTrasy(n, "h", "o")).toBeNull();
    expect(normalizujNastaveniZasilek({ zasilky_dopravce_tras: ["ppl"] }).dopravceTras).toEqual({});
    expect(klicTrasy("h", "b")).toBe("h>b");
  });
});
