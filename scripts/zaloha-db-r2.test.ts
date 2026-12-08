// Kontrola souboru s veřejnými klíči age pro zálohu DB
// (scripts/zaloha-db-r2.sh prijemci, krok „Kontrola secrets a šifrování“
// v .github/workflows/backup-db.yml).
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const skript = fileURLToPath(new URL("./zaloha-db-r2.sh", import.meta.url));
const skutecnySoubor = fileURLToPath(new URL("../.github/zaloha-db-prijemci.txt", import.meta.url));
const adresar = mkdtempSync(join(tmpdir(), "prijemci-"));
afterAll(() => rmSync(adresar, { recursive: true, force: true }));

// Vymyšlené hodnoty ve správném tvaru, žádné skutečné klíče.
const VEREJNY = "age1" + "q".repeat(58);
const SOUKROMY = "AGE-SECRET-KEY-1" + "Q".repeat(58);

function prijemci(obsah: string | null) {
  let soubor = skutecnySoubor;
  if (obsah !== null) {
    soubor = join(adresar, `p-${Math.random().toString(36).slice(2)}.txt`);
    writeFileSync(soubor, obsah);
  }
  // Bez GITHUB_ACTIONS: v CI by chyba() psala ::error:: na stdout místo stderr.
  const env = { ...process.env };
  delete env.GITHUB_ACTIONS;
  const r = spawnSync("bash", [skript, "prijemci", soubor], { encoding: "utf8", env });
  return { kod: r.status, vystup: r.stdout.trim(), chyba: r.stderr + r.stdout };
}

describe("zaloha-db-r2.sh prijemci", () => {
  it("soubor v repu: bez klíče, ale není to poplach (běh 48046580867)", () => {
    expect(prijemci(null)).toMatchObject({ kod: 3, vystup: "0" });
  });

  it("zmínka o soukromém klíči v komentáři nevadí", () => {
    expect(prijemci(`# nikdy sem nedávej ${SOUKROMY}\n  # ani AGE-SECRET-KEY-\n`)).toMatchObject({ kod: 3 });
  });

  it("veřejné klíče se počítají, komentáře a prázdné řádky ne", () => {
    expect(prijemci(`# hlavní\n${VEREJNY}\n\n  ${VEREJNY}  \n# ${VEREJNY}\n`)).toMatchObject({ kod: 0, vystup: "2" });
  });

  it("soukromý klíč mimo komentář shodí běh", () => {
    const r = prijemci(`${VEREJNY}\n${SOUKROMY}\n`);
    expect(r.kod).toBe(2);
    expect(r.chyba).toContain("SOUKROMÝ");
  });

  it("soukromý klíč za veřejným na stejném řádku taky", () => {
    expect(prijemci(`${VEREJNY} ${SOUKROMY.toLowerCase()}\n`).kod).toBe(2);
  });
});
