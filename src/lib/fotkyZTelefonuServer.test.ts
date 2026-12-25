import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

/** Funkce běží v Deno, chování v databázi testuje supabase/tests/fotky_z_telefonu.sql – tady jen zapojení. */
const zdroj = (p: string) => readFileSync(join(__dirname, "..", "..", p), "utf8");

it("uložení příjmu odkaz z QR kódu nemaže, nahrávání z telefonu doběhne do zakázky", () => {
  const prevzeti = zdroj("supabase/functions/capture-claim-draft/index.ts");
  expect(prevzeti).toContain('rpc("capture_prevezmi_fotky"');
  expect(prevzeti).not.toMatch(/from\("capture_tokens"\)\.delete/);
  const nahrani = zdroj("supabase/functions/capture-upload/index.ts");
  expect(nahrani).toContain('const odkazPrijmu = ticketId === "draft";');
  expect(nahrani).toContain('rpc("capture_pridej_fotku"');
  // Mimo zámek odkazu se fotka zapisovat nesmí.
  expect(nahrani).not.toMatch(/draft_capture_photos"\)\.insert|rpc\("pridej_fotku_zakazky"/);
});

it("stránka v telefonu posílá u rozepsaného příjmu ticket=draft", () => {
  expect(zdroj("supabase/functions/capture-create-token/index.ts")).toContain('const ticketParam = isDraft ? "draft" : ticketId;');
  expect(zdroj("capture/capture.js")).toContain("body: JSON.stringify({ ticketId, token, image: base64, scope: scope })");
});
