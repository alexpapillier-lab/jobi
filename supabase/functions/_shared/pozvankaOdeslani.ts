/**
 * Odeslání e-mailu s pozvánkou a zápis výsledku k pozvánce.
 *
 * Společné pro invite_create (první pozvání) a invite-resend (ruční „Poslat
 * znovu“). Výsledek se ukládá do `email_stav`, ať Tým ukáže, že e-mail
 * neodešel – dřív se to správce dozvěděl jen z jednoho toastu, který zmizel.
 *
 * Do odpovědi jde jen srozumitelná věta (duvodNeodeslani), nikdy odpověď
 * Resendu ani názvy proměnných prostředí.
 */
import { resendFetch } from "./resend.ts";
import { mailPozvanky, mailPrijetiPozvanky } from "./jobiMail.ts";
import { duvodNeodeslani } from "./pozvanka.ts";

// deno-lint-ignore no-explicit-any
type Svc = any;

const ODESILATEL_VYCHOZI = "Jobi <onboarding@resend.dev>";

/** Přezdívka (nebo e-mail) člověka, který zve. Majitel aplikace se neuvádí. */
export async function jmenoZvouciho(svc: Svc, userId: string): Promise<string | null> {
  const root = Deno.env.get("ROOT_OWNER_ID")?.trim().toLowerCase();
  if (root && root === userId.toLowerCase()) return null;
  try {
    const { data: profil } = await svc.from("profiles").select("nickname").eq("id", userId).maybeSingle();
    const prezdivka = typeof profil?.nickname === "string" ? profil.nickname.trim() : "";
    if (prezdivka) return prezdivka;
    const { data } = await svc.auth.admin.getUserById(userId);
    return data?.user?.email ?? null;
  } catch {
    return null;
  }
}

export type VysledekOdeslani = { odeslano: boolean; duvod: string | null };

/** Pošle e-mail s pozvánkou a zapíše výsledek k pozvánce. */
export async function posliPozvanku(svc: Svc, o: {
  inviteId: string;
  serviceId: string;
  email: string;
  kod: string;
  role: string;
  platiDo: string;
  zveUserId: string;
  znovu?: boolean;
}): Promise<VysledekOdeslani> {
  let vysledek: VysledekOdeslani;
  const klic = Deno.env.get("RESEND_API_KEY")?.trim();
  if (!klic) {
    vysledek = { odeslano: false, duvod: duvodNeodeslani("bez_klice") };
  } else {
    try {
      const [{ data: servis }, zve, { data: maUcet }] = await Promise.all([
        svc.from("services").select("name").eq("id", o.serviceId).maybeSingle(),
        jmenoZvouciho(svc, o.zveUserId),
        svc.rpc("email_ma_ucet", { p_email: o.email }),
      ]);
      const mail = mailPozvanky({
        servis: servis?.name ?? "",
        kod: o.kod,
        role: o.role,
        zve,
        platiDo: o.platiDo,
        uzMaUcet: maUcet === true,
        znovu: o.znovu,
      });
      const res = await resendFetch({
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${klic}` },
        body: JSON.stringify({
          from: Deno.env.get("RESEND_FROM_EMAIL")?.trim() || ODESILATEL_VYCHOZI,
          to: [o.email],
          subject: mail.predmet,
          text: mail.text,
          html: mail.html,
        }),
      }, { svc, serviceId: o.serviceId, druh: "pozvanka" });
      if (res.ok) {
        vysledek = { odeslano: true, duvod: null };
      } else {
        const telo = await res.text().catch(() => "");
        console.error("[pozvanka] e-mail neodešel", res.status);
        vysledek = { odeslano: false, duvod: duvodNeodeslani(res.status, telo) };
      }
    } catch (e) {
      console.error("[pozvanka] e-mail – výjimka", e instanceof Error ? e.message : String(e));
      vysledek = { odeslano: false, duvod: duvodNeodeslani("vyjimka") };
    }
  }

  // Stav k pozvánce. Počítadlo jen při úspěchu – „odesláno 3×“ má sedět.
  const { data: radek } = await svc.from("service_invites").select("pocet_odeslani").eq("id", o.inviteId).maybeSingle();
  const zmena: Record<string, unknown> = { email_stav: vysledek.odeslano ? "odeslano" : "neodeslano" };
  if (vysledek.odeslano) {
    zmena.email_odeslan_at = new Date().toISOString();
    zmena.pocet_odeslani = (Number(radek?.pocet_odeslani) || 0) + 1;
  }
  const { error } = await svc.from("service_invites").update(zmena).eq("id", o.inviteId);
  if (error) console.error("[pozvanka] stav e-mailu se nezapsal", error.message);

  return vysledek;
}

/** Zvoucímu: pozvánka je přijatá. Chyba e-mailu přijetí nikdy nezastaví. */
export async function oznamPrijeti(svc: Svc, o: { serviceId: string; zvalUserId: string | null; kdo: string; role: string }): Promise<void> {
  try {
    if (!o.zvalUserId) return;
    const root = Deno.env.get("ROOT_OWNER_ID")?.trim().toLowerCase();
    if (root && root === o.zvalUserId.toLowerCase()) return; // pozvánka z podpory – nikomu nic
    const klic = Deno.env.get("RESEND_API_KEY")?.trim();
    if (!klic) return;
    const [{ data: zval }, { data: servis }, { data: clen }] = await Promise.all([
      svc.auth.admin.getUserById(o.zvalUserId),
      svc.from("services").select("name").eq("id", o.serviceId).maybeSingle(),
      // Zvoucí mezitím mohl ze servisu odejít – pak mu o něm nepíšeme.
      svc.from("service_memberships").select("user_id").eq("service_id", o.serviceId).eq("user_id", o.zvalUserId).maybeSingle(),
    ]);
    const adresa = zval?.user?.email;
    if (!adresa || !clen) return;
    const mail = mailPrijetiPozvanky({ servis: servis?.name ?? "", kdo: o.kdo, role: o.role });
    const res = await resendFetch({
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${klic}` },
      body: JSON.stringify({
        from: Deno.env.get("RESEND_FROM_EMAIL")?.trim() || ODESILATEL_VYCHOZI,
        to: [adresa],
        subject: mail.predmet,
        text: mail.text,
        html: mail.html,
      }),
    }, { svc, serviceId: o.serviceId, druh: "pozvanka_prijata" });
    if (!res.ok) console.error("[pozvanka] oznámení o přijetí neodešlo", res.status);
  } catch (e) {
    console.error("[pozvanka] oznámení o přijetí – výjimka", e instanceof Error ? e.message : String(e));
  }
}
