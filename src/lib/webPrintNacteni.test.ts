/**
 * Tisk z webové verze a načtení šablon servisu.
 *
 * „Nepodařilo se načíst“ a „servis nemá vlastní šablony“ se nesmí splést.
 * Dřív obojí skončilo u výchozích šablon: při výpadku spojení vyjel doklad
 * bez loga a vlastních textů a nikdo se to nedozvěděl.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const nactiConfigDokumentu = vi.fn();
vi.mock("./documentSettings", () => ({ nactiConfigDokumentu: (...a: unknown[]) => nactiConfigDokumentu(...a) }));

import { CHYBA_NACTENI_SABLON, buildDocumentHtmlForWeb, loadDocumentsForWeb, zapomenSablonyProWeb } from "./webPrint";
import { defaultDocuments } from "../../jobidocs/core/index";

describe("šablony pro tisk z webu", () => {
  beforeEach(() => {
    nactiConfigDokumentu.mockReset();
    zapomenSablonyProWeb("s1");
  });

  it("chyba načtení tisk zastaví a nezůstane v paměti", async () => {
    nactiConfigDokumentu.mockResolvedValueOnce({ stav: "chyba" });
    await expect(loadDocumentsForWeb("s1")).rejects.toThrow(CHYBA_NACTENI_SABLON);
    await expect(buildDocumentHtmlForWeb("zakazkovy_list", "s1", { number: "Z-1", service: {} })).rejects.toThrow();

    // Další pokus čte znovu – chyba se neuložila do 15s paměti.
    const vlastni = defaultDocuments();
    vlastni.theme = { ...vlastni.theme, accent: "#123456" };
    nactiConfigDokumentu.mockResolvedValue({ stav: "ok", config: { v2: vlastni }, version: 3 });
    expect((await loadDocumentsForWeb("s1")).theme.accent).toBe("#123456");
  });

  it("servis bez uloženého nastavení tiskne výchozí šablonou", async () => {
    nactiConfigDokumentu.mockResolvedValue({ stav: "prazdno" });
    const html = await buildDocumentHtmlForWeb("zakazkovy_list", "s1", { number: "Z-1", service: { name: "Můj servis" } });
    expect(html).toContain("Z-1");
  });
});
