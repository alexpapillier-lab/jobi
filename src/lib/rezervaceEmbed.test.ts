import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Formulář na web (embed.js) je JavaScript poskládaný v šabloně `\`…\``
 * uvnitř edge funkce. Zpětné lomítko se v šabloně „spotřebuje“: regex
 * `/[^\s@]/` napsaný v šabloně odejde do prohlížeče jako `/[^s@]/`.
 * Přesně to se stalo v #150 – kontrola e-mailu odmítala každou adresu
 * s písmenem „s“ (…@seznam.cz). Test proto skript opravdu sestaví
 * a spustí, ne jen hledá text ve zdrojáku.
 */
function sestavEmbed(): string {
  const zdroj = readFileSync("supabase/functions/public-booking/index.ts", "utf8");
  const m = zdroj.match(/function embedSkript\(slug: string\): string \{[\s\S]*?\n\}\n/);
  if (!m) throw new Error("embedSkript ve zdrojáku nenalezen");
  const js = m[0].replace("(slug: string): string {", "(slug) {");
  const fake = { env: { get: (k: string) => (k === "SUPABASE_URL" ? "https://ijtvcgolsdsrquqbvjrz.supabase.co" : undefined) } };
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const f = new Function("Deno", "PRODUKCE", `${js}; return embedSkript("e2e-servis");`);
  return f(fake, "https://ijtvcgolsdsrquqbvjrz.supabase.co") as string;
}

describe("embed.js – skutečný výstup", () => {
  const skript = sestavEmbed();

  it("je platný JavaScript", () => {
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    expect(() => new Function(skript)).not.toThrow();
  });

  it("kontrola e-mailu přijme běžné adresy a odmítne nesmysl", () => {
    const m = skript.match(/!(\/\^\[\^[^\n]*?\$\/)\.test\(email\.vstup/);
    expect(m, "regex e-mailu v embed.js").toBeTruthy();
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const re = new Function(`return ${m![1]};`)() as RegExp;
    for (const ok of ["jan.novak@seznam.cz", "servis@email.cz", "a.b@sub.example.com"]) expect(re.test(ok), ok).toBe(true);
    for (const spatne of ["jan novak@seznam.cz", "bez-zavinace.cz", "a@b"]) expect(re.test(spatne), spatne).toBe(false);
  });

  it("v šabloně nezůstalo žádné jednoduché zpětné lomítko v regexu", () => {
    // V hotovém skriptu musí být \s a \. – kdyby šablona lomítko spolkla, zmizí.
    expect(skript).toContain("[^\\s@]");
  });
});
