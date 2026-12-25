/** Výpadek po založení zakázky nesmí vypadat jako „automatický tisk není zapnutý“. */
import { beforeEach, expect, it, vi } from "vitest";

let odpovedi: { data: unknown; error: unknown }[] = [];
vi.mock("./supabaseClient", () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => odpovedi.shift() }) }) }) },
}));
const { nactiKonfiguraciProTisk } = await import("./documentHelpers");

const vypadek = { data: null, error: { message: "Failed to fetch" } };
const zapnuto = { data: { config: { autoPrint: { ticketListOnCreate: true } } }, error: null };
beforeEach(() => { odpovedi = []; });

it("krátký výpadek se zopakuje a tisk proběhne", async () => {
  odpovedi = [vypadek, zapnuto];
  const r = await nactiKonfiguraciProTisk("s", 0);
  expect(r.chyba).toBe(false);
  expect(r.config.autoPrint.ticketListOnCreate).toBe(true);
});

it("trvalý výpadek se pozná, servis bez nastavení chybu nehlásí", async () => {
  odpovedi = [vypadek, vypadek];
  expect(await nactiKonfiguraciProTisk("s", 0)).toEqual({ config: null, chyba: true });
  odpovedi = [{ data: null, error: null }];
  expect(await nactiKonfiguraciProTisk("s", 0)).toEqual({ config: null, chyba: false });
});
