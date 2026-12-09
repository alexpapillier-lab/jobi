// Endpoint R2 podle jurisdikce (scripts/zaloha-storage-spolecne.sh, r2_endpoint).
// Bucket s jurisdikcí EU je dostupný jen přes <účet>.eu.r2.cloudflarestorage.com.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const spolecne = fileURLToPath(new URL("./zaloha-storage-spolecne.sh", import.meta.url));

function bash(skript: string, env: Record<string, string> = {}) {
  const prostredi: NodeJS.ProcessEnv = { ...process.env, ...env };
  delete prostredi.GITHUB_ACTIONS;
  const r = spawnSync("bash", ["-c", `. "${spolecne}"; ${skript}`], { encoding: "utf8", env: prostredi });
  return { kod: r.status, vystup: r.stdout.trim(), chyba: r.stderr + r.stdout };
}

describe("r2_endpoint", () => {
  it.each([
    ["", "https://ucet.r2.cloudflarestorage.com"],
    ["default", "https://ucet.r2.cloudflarestorage.com"],
    ["eu", "https://ucet.eu.r2.cloudflarestorage.com"],
    ["fedramp", "https://ucet.fedramp.r2.cloudflarestorage.com"],
  ])("jurisdikce '%s'", (jurisdikce, ocekavano) => {
    expect(bash(`r2_endpoint ucet "${jurisdikce}"`)).toMatchObject({ kod: 0, vystup: ocekavano });
  });

  it("neznámou jurisdikci odmítne", () => {
    const r = bash("r2_endpoint ucet EU");
    expect(r.kod).not.toBe(0);
    expect(r.chyba).toContain("Neznámá jurisdikce");
  });

  it("nastav_r2 bere R2_JURISDICTION", () => {
    const env = { R2_ACCOUNT_ID: "ucet", R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s" };
    expect(bash('nastav_r2; echo "$RCLONE_CONFIG_R2_ENDPOINT"', { ...env, R2_JURISDICTION: "eu" }).vystup).toBe(
      "https://ucet.eu.r2.cloudflarestorage.com",
    );
    expect(bash('nastav_r2; echo "$RCLONE_CONFIG_R2_ENDPOINT"', env).vystup).toBe(
      "https://ucet.r2.cloudflarestorage.com",
    );
    expect(bash("nastav_r2", { ...env, R2_JURISDICTION: "mars" }).kod).not.toBe(0);
  });
});
