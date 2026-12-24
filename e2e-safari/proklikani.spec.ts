import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "../e2e-vykon/mock/backend";

/**
 * Náhodné proklikání celé aplikace v Safari (WebKit) – hledá pády.
 *
 * Na iPhonu je Safari jediná možnost, hlavní sada ale jede jen v Chromiu.
 * Tady se na každé stránce půl minuty kliká a píše naslepo; projde to, když
 * nic nevyhodí nezachycenou chybu a neobjeví se obrazovka „Došlo k chybě aplikace“.
 * Data jsou falešná (e2e-vykon/mock), k žádnému serveru se nepřipojuje.
 *
 * Hlídá i nekonečné překreslování (stránka v klidu pořád mění DOM): nespadne,
 * jen vybíjí telefon a některá tlačítka přestanou fungovat.
 *
 * Pořadí kliknutí určuje SEED – stejné číslo zopakuje stejný průchod.
 * VADNE=1 navíc po přihlášení každou čtvrtou odpověď serveru rozbije nebo
 * zdrží: aplikace smí hlásit chyby, ale nesmí spadnout.
 */
const STRANKY = ["orders", "customers", "inventory", "invoices", "calendar", "statistics", "settings", "devices", "dnes"];
const VYNECHAT = /odhlásit|stáhnout|tisk|export/i;
const SEED = Number(process.env.SEED ?? 1);
const VTERIN = Number(process.env.VTERIN ?? 30);
const PSANI = ["12", "Novák", "-5", "", "ě'%", "1e9"];

test.describe.configure({ mode: "parallel" });

for (const [vzhled, sirka] of [["novy", 390], ["stary", 390], ["novy", 1280]] as const) {
  for (const [i, stranka] of STRANKY.entries()) {
    test(`${vzhled} ${sirka} px – ${stranka}`, async ({ page }) => {
      let stav = SEED * 104_729 + i * 7_919 + sirka;
      const nahodne = () => (stav = (stav * 48_271) % 2_147_483_647) / 2_147_483_647;
      const kroky: string[] = [];
      const pady: string[] = [];
      page.on("pageerror", (e) => pady.push(`${e.message} (po: ${kroky.slice(-3).join(" > ")})\n${(e.stack ?? "").split("\n").slice(0, 3).join("\n")}`));
      // Pád zachycený obrazovkou „Došlo k chybě aplikace“ se jako pageerror nehlásí.
      page.on("console", (m) => { if (m.text().includes("[ErrorBoundary]")) pady.push(`${m.text().slice(0, 600)} (po: ${kroky.slice(-3).join(" > ")})`); });
      page.on("dialog", (d) => void d.dismiss());

      await page.setViewportSize({ width: sirka, height: 800 });
      await page.addInitScript((v) => {
        localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ app: { vzhled: v, dnesVNavigaci: true } }));
        window.print = () => {};
        window.open = () => null;
      }, vzhled);
      await pripojBackend(page, vytvorData(60), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
      await page.goto("/");
      await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
      await page.locator('input[type="password"]').first().fill("x");
      await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
      await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
      if (process.env.VADNE === "1") {
        await page.route(/jobi-mock\.test\/(rest|functions)/, async (route) => {
          const r = route.request().method() === "OPTIONS" ? 1 : nahodne();
          const headers = { "access-control-allow-origin": "*" };
          if (r < 0.08) return route.abort("connectionreset");
          if (r < 0.16) return route.fulfill({ status: 500, headers, contentType: "application/json", body: '{"message":"chyba serveru","code":"XX000"}' });
          if (r < 0.25) await new Promise((hotovo) => setTimeout(hotovo, 3000));
          return route.fallback();
        });
      }
      const otevri = () => page.evaluate((p) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: p } })), stranka);
      await otevri();
      await page.waitForTimeout(800);

      const konec = Date.now() + VTERIN * 1000;
      while (Date.now() < konec) {
        const krok = await page
          .evaluate(({ r, vynechat, psani }) => {
            const ne = new RegExp(vynechat, "i");
            const prvky = [...document.querySelectorAll<HTMLElement>('button,[role="button"],[role="tab"],[role="menuitem"],select,summary,textarea,input:not([type]),input[type="text"],input[type="number"],input[type="checkbox"]')].filter((e) => {
              const b = e.getBoundingClientRect();
              if (b.width < 4 || b.height < 4 || b.bottom < 0 || b.top > innerHeight || (e as HTMLButtonElement).disabled || e.closest("nav,aside")) return false;
              const nahore = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, b.x + b.width / 2)), Math.min(innerHeight - 1, Math.max(0, b.y + b.height / 2)));
              return !!nahore && (e.contains(nahore) || nahore.contains(e)) && !ne.test(`${e.textContent} ${e.getAttribute("aria-label")}`);
            });
            const e = prvky[Math.floor(r * prvky.length)];
            if (!e) return null;
            const jmeno = (e.getAttribute("aria-label") || e.textContent || e.tagName).trim().slice(0, 40);
            if (e instanceof HTMLSelectElement) {
              e.selectedIndex = Math.floor(r * 991) % e.options.length;
              e.dispatchEvent(new Event("change", { bubbles: true }));
            } else if (e instanceof HTMLTextAreaElement || (e instanceof HTMLInputElement && e.type !== "checkbox")) {
              Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), "value")!.set!.call(e, psani[Math.floor(r * 997) % psani.length]);
              e.dispatchEvent(new Event("input", { bubbles: true }));
            } else e.click();
            return jmeno;
          }, { r: nahodne(), vynechat: VYNECHAT.source, psani: PSANI })
          .catch(() => "(stránka se přenačetla)");
        kroky.push(krok ?? "–");
        await page.waitForTimeout(60);
        if (kroky.length % 4 === 0) {
          // V klidu (300 ms po kliknutí) se má měnit nanejvýš pár desítek uzlů.
          const zmen = await page
            .evaluate(async () => {
              await new Promise((r) => setTimeout(r, 300));
              let n = 0;
              const o = new MutationObserver((m) => { n += m.length; });
              o.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
              await new Promise((r) => setTimeout(r, 250));
              o.disconnect();
              return n;
            })
            .catch(() => 0);
          if (zmen > 3000) pady.push(`Nekonečné překreslování: ${zmen} změn za 250 ms (po: ${kroky.slice(-4).join(" > ")})`);
        }
        if (krok === null || kroky.length % 25 === 0) {
          await page.keyboard.press("Escape");
          await otevri();
          await page.waitForTimeout(150);
        }
      }
      expect(pady, `SEED=${SEED}, kroků ${kroky.length}`).toEqual([]);
    });
  }
}
