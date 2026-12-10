import { test, expect } from "@playwright/test";
import { prihlasSe, SERVIS } from "./pomocnici";

/**
 * Odkaz „Otevřít Statistiky“ z e-mailového reportu:
 * /?statistiky=RRRR-MM&servis=<id> otevře Statistiky na minulém měsíci
 * a parametry z adresy zmizí (obnovení stránky už období nenastaví).
 */

const MESICE = ["Leden", "Únor", "Březen", "Duben", "Květen", "Červen", "Červenec", "Srpen", "Září", "Říjen", "Listopad", "Prosinec"];

test("odkaz z e-mailu otevře Statistiky na stejném období", async ({ page }) => {
  await prihlasSe(page);
  const ted = new Date();
  const minuly = new Date(ted.getFullYear(), ted.getMonth() - 1, 1);
  const klic = `${minuly.getFullYear()}-${String(minuly.getMonth() + 1).padStart(2, "0")}`;

  await page.goto(`/?statistiky=${klic}&servis=${SERVIS.id}`);
  await expect(page.getByText("Přijato zakázek", { exact: true }).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(`${MESICE[minuly.getMonth()]} ${minuly.getFullYear()}`, { exact: true }).first()).toBeVisible();
  await expect.poll(() => new URL(page.url()).searchParams.get("statistiky")).toBeNull();
});
