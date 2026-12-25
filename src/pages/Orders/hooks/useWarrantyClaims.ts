import { useCallback, useRef } from "react";
import { reportSilent } from "../../../lib/reportError";
import { supabase } from "../../../lib/supabaseClient";
import { ulozNaPozdeji, jeTrvalaChyba, primyZapis } from "../../../lib/frontaZapisu";
import { showToast } from "../../../components/Toast";
import { addWatermarkToImageBlob } from "../../../lib/diagnosticPhotoWatermark";
import { uploadDiagnosticPhoto } from "../../../lib/diagnosticPhotosStorage";
import { nahratFotky } from "../../../lib/nahratFotky";
import { vlozJednou, type PametPokusu } from "../../../lib/vlozJednou";
import { bezCasuPrijmu, NOVE_SLOUPCE_REKLAMACE, STAV_PREVEDENO, komentareProPrevod, type KomentarKPrevodu } from "../../../lib/reklamacePrijem";
import { fetchAllPages } from "../../../lib/fetchAllPages";
import type { Database } from "../../../types/supabase";
import { tr, trD, trN } from "../../../i18n/preklad";
import { NIC_SE_NEZMENILO, nicSeNezmenilo } from "../../../lib/nicSeNezmenilo";

export type WarrantyClaimRow = Database["public"]["Tables"]["warranty_claims"]["Row"];
export type WarrantyClaimInsert = Database["public"]["Tables"]["warranty_claims"]["Insert"];

/** Generate next warranty claim code: R + YY + 6 digits (e.g. R25000001) */
async function makeWarrantyClaimCode(
  existingClaims: { code: string | null }[],
  activeServiceId: string | null
): Promise<string> {
  if (!activeServiceId) return "R25000001";
  const year = new Date().getFullYear().toString().slice(-2);
  const prefix = `R${year}`;

  // Číslo přiděluje databáze (dalsi_cislo_reklamace) – dvě reklamace založené
  // naráz by si jinak spočítaly stejný kód. Záložní výpočet níž zůstává pro
  // případ, že RPC není k dispozici.
  if (supabase) {
    try {
      const { data, error } = await (supabase as any).rpc("dalsi_cislo_reklamace", {
        p_service_id: activeServiceId,
        p_prefix: prefix,
      });
      if (!error && typeof data === "number" && data > 0) {
        return `${prefix}${String(data).padStart(6, "0")}`;
      }
      console.error("[reklamace] dalsi_cislo_reklamace selhalo, počítám kód lokálně:", error);
    } catch (err) {
      console.error("[reklamace] dalsi_cislo_reklamace nedostupné, počítám kód lokálně:", err);
    }
  }

  let existingCodes: string[] = existingClaims
    .map((c) => c.code || "")
    .filter((code) => code.startsWith(prefix));
  if (existingCodes.length === 0 && supabase) {
    const { data } = await (supabase
      .from("warranty_claims") as any)
      .select("code")
      .eq("service_id", activeServiceId)
      .like("code", `${prefix}%`)
      .order("code", { ascending: false })
      .limit(100);
    if (data?.length) {
      existingCodes = data.map((r: any) => r.code || "").filter((c: string) => c.startsWith(prefix));
    }
  }
  const existingNumbers = existingCodes
    .map((code) => {
      const num = parseInt(code.slice(-6), 10);
      return isNaN(num) ? 0 : num;
    })
    .filter((n) => n > 0);
  const next = existingNumbers.length > 0 ? Math.max(...existingNumbers) + 1 : 1;
  return `${prefix}${String(next).padStart(6, "0")}`;
}

/** Chyba „sloupec neexistuje“ – databáze ještě nemá migraci 20261006100000. */
function chybiSloupec(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === "42703" || err.code === "PGRST204") return true;
  const m = (err.message ?? "").toLowerCase();
  return m.includes("does not exist") || m.includes("schema cache") || m.includes("could not find the");
}

function bezNovychSloupcu<T extends Record<string, unknown>>(row: T): T {
  const kopie: Record<string, unknown> = { ...row };
  for (const s of NOVE_SLOUPCE_REKLAMACE) delete kopie[s];
  return kopie as T;
}

export type ZalozeniReklamace = {
  /** Řádek reklamace bez service_id a kódu (lib/reklamacePrijem → konceptNaReklamaci). */
  payload: Omit<WarrantyClaimInsert, "service_id" | "code">;
  statusKey: string;
  existingClaims: { code: string | null }[];
  /** Přijímací fotky jako data URL – nahrají se s vodoznakem po založení. */
  fotkyDataUrl?: string[];
  /** Už nahrané fotky (focení přes QR ke konceptu) – jdou rovnou do intake_photos. */
  fotkyHotove?: string[];
  /** Název servisu do vodoznaku. */
  serviceName?: string | null;
};

export function useWarrantyClaims(activeServiceId: string | null) {
  /** Nedokončené pokusy o založení (ztracená odpověď serveru) – viz lib/vlozJednou. */
  const pokusyRef = useRef<PametPokusu>(new Map());
  /**
   * Založí reklamaci (se zdrojovou zakázkou i bez ní). U zakázky zapíše do
   * její historie „založena reklamace“. Na databázi bez nových sloupců
   * (claimed_repairs, intake_photos, handoff_method) se založí bez nich –
   * klient může jít ven dřív než migrace a příjem reklamací nesmí přestat jít.
   */
  const zalozReklamaci = useCallback(
    async ({ payload, statusKey, existingClaims, fotkyDataUrl = [], fotkyHotove = [], serviceName = null }: ZalozeniReklamace): Promise<WarrantyClaimRow | null> => {
      if (!activeServiceId || !supabase) {
        showToast(tr("Chybí aktivní servis nebo připojení."), "error");
        return null;
      }
      const code = await makeWarrantyClaimCode(existingClaims, activeServiceId);
      const radek: WarrantyClaimInsert = {
        ...payload,
        service_id: activeServiceId,
        code,
        status: statusKey,
        notes: (payload.notes ?? "").trim(),
        intake_photos: fotkyHotove,
      };
      let novaDb = true;
      const pokus = { pamet: pokusyRef.current, podpis: JSON.stringify({ ...radek, ...bezCasuPrijmu(radek), code: null, intake_photos: null, fotek: fotkyDataUrl.length }) };
      let { data, error } = await vlozJednou<WarrantyClaimRow>(supabase, "warranty_claims", radek, pokus);
      if (error && chybiSloupec(error)) {
        novaDb = false;
        ({ data, error } = await vlozJednou<WarrantyClaimRow>(supabase, "warranty_claims", bezNovychSloupcu(radek), pokus));
      }
      if (error || !data) {
        showToast(tr("Chyba při vytváření reklamace: {message}", { message: error?.message ?? tr("neznámá chyba") }), "error");
        return null;
      }
      let claim = data;

      if (claim.source_ticket_id) {
        // Chyba se vrací, nevyhazuje. Bez záznamu v historii nikdo nepozná,
        // že k zakázce vznikla reklamace – proto se aspoň zaloguje.
        const uid = (await supabase.auth.getUser()).data.user?.id ?? null;
        const { error: histErr } = await (supabase.from("ticket_history") as any).insert({
          ticket_id: claim.source_ticket_id,
          service_id: activeServiceId,
          action: "warranty_claim_created",
          changed_by: uid,
          details: { warranty_claim_id: claim.id, warranty_claim_code: claim.code },
        });
        if (histErr) reportSilent({ code: "claims.history_insert_failed", error: histErr, source: "useWarrantyClaims.zalozReklamaci" });
      }

      // Přijímací fotky: nahrávají se až s id reklamace (složka <servis>/<reklamace>/).
      if (fotkyDataUrl.length > 0) {
        if (!novaDb) {
          showToast(tr("Přijímací fotky se neuložily – databáze ještě nemá sloupec pro fotky reklamace."), "info");
        } else {
          try {
            const claimId = claim.id;
            const claimKod = claim.code;
            const { urls, chyb, chyba } = await nahratFotky(fotkyDataUrl, async (dataUrl) => {
              const blob = await addWatermarkToImageBlob(dataUrl, { cislo: claimKod, servis: serviceName });
              return uploadDiagnosticPhoto(supabase, activeServiceId, claimId, new File([blob], "photo.jpg", { type: "image/jpeg" }));
            });
            if (chyb > 0) {
              reportSilent({ code: "claims.intake_photos_failed", error: chyba, source: "useWarrantyClaims.zalozReklamaci" });
              showToast(trN(chyb, "Reklamace je založená, ale {n} fotka se nenahrála. Přidejte ji v detailu.", "Reklamace je založená, ale {n} fotky se nenahrály. Přidejte je v detailu.", "Reklamace je založená, ale {n} fotek se nenahrálo. Přidejte je v detailu."), "error");
            }
            const vsechny = [...fotkyHotove, ...urls];
            const { data: upd, error: updErr } = await (supabase.from("warranty_claims") as any)
              .update({ intake_photos: vsechny })
              .eq("id", claim.id)
              .select()
              .single();
            if (updErr) throw updErr;
            if (upd) claim = upd as WarrantyClaimRow;
          } catch (err) {
            reportSilent({ code: "claims.intake_photos_failed", error: err, source: "useWarrantyClaims.zalozReklamaci" });
            showToast(tr("Reklamace je založená, ale přijímací fotky se nepodařilo nahrát. Přidejte je v detailu znovu."), "error");
          }
        }
      }

      showToast(tr("Reklamace {code} vytvořena", { code: claim.code }), "success");
      return claim;
    },
    [activeServiceId]
  );

  /** Historie nové zakázky: „Vzniklo z reklamace R…“ (historii reklamace píše trigger). */
  const zapisHistoriiPrevodu = useCallback(
    async (claim: WarrantyClaimRow, ticketId: string) => {
      if (!supabase || !activeServiceId) return;
      const uid = (await supabase.auth.getUser()).data.user?.id ?? null;
      const { error } = await (supabase.from("ticket_history") as any).insert({
        ticket_id: ticketId,
        service_id: activeServiceId,
        action: "created_from_warranty_claim",
        changed_by: uid,
        details: { warranty_claim_id: claim.id, warranty_claim_code: claim.code },
      });
      if (error) reportSilent({ code: "claims.convert_history_failed", error, source: "useWarrantyClaims.oznacPrevedeni" });
    },
    [activeServiceId]
  );

  /**
   * Komentáře zakázky, ze které reklamace vznikla, se zkopírují do nové
   * zakázky (s předponou „[Z reklamace R…]“). Bez nich by se při převodu
   * ztratilo, co si technici k reklamaci psali – třeba kontakt, s kým
   * komunikovat. Vrací počet zkopírovaných; chyba jen hlásí, zakázka stojí.
   */
  const prekopirujKomentare = useCallback(
    async (claim: WarrantyClaimRow, ticketId: string): Promise<number> => {
      if (!supabase || !activeServiceId || !claim.source_ticket_id) return 0;
      const sid = activeServiceId;
      const zdroj = await fetchAllPages<KomentarKPrevodu>((from, to) =>
        (supabase!.from("ticket_comments") as any)
          .select("author,author_id,author_nickname,author_avatar_url,content,pinned,created_at")
          .eq("service_id", sid)
          .eq("ticket_id", claim.source_ticket_id)
          .order("created_at", { ascending: true })
          .range(from, to),
      );
      if (zdroj.error) {
        reportSilent({ code: "claims.convert_comments_load_failed", error: zdroj.error, source: "useWarrantyClaims.prekopirujKomentare" });
        showToast(tr("Zakázka je založená, ale komentáře reklamace se nepodařilo načíst – najdete je u původní zakázky."), "error");
        return 0;
      }
      const radky = komentareProPrevod(zdroj.data, claim.code, sid, ticketId);
      if (radky.length === 0) return 0;
      const { error } = await (supabase.from("ticket_comments") as any).insert(radky);
      if (error) {
        reportSilent({ code: "claims.convert_comments_failed", error, source: "useWarrantyClaims.prekopirujKomentare" });
        showToast(tr("Zakázka je založená, ale komentáře reklamace se nepodařilo zkopírovat – najdete je u původní zakázky."), "error");
        return 0;
      }
      return radky.length;
    },
    [activeServiceId]
  );

  /**
   * Reklamace převedená na zakázku: systémový koncový stav, odkaz na zakázku.
   * Zapíše se jen tehdy, když reklamace ještě převedená není (souběh dvou lidí
   * – druhý dostane null a hlášku). Historii reklamace zapíše trigger.
   * Bez sloupce converted_ticket_id (stará databáze) se uloží jen stav
   * a odkaz na zakázku do poznámky.
   */
  const oznacPrevedeni = useCallback(
    async (claim: WarrantyClaimRow, ticket: { id: string; code?: string | null }): Promise<WarrantyClaimRow | null> => {
      if (!supabase) {
        showToast(tr("Chybí připojení."), "error");
        return null;
      }
      const ted = new Date().toISOString();
      const { data, error } = await (supabase.from("warranty_claims") as any)
        .update({ status: STAV_PREVEDENO, converted_ticket_id: ticket.id, converted_at: ted, completed_at: ted })
        .eq("id", claim.id)
        .is("converted_ticket_id", null)
        .select()
        .maybeSingle();
      if (error && chybiSloupec(error)) {
        // bez-prekladu: poznámka se ukládá k reklamaci
        const poznamka = [claim.notes?.trim(), `Převedeno na zakázku ${ticket.code ?? ""}`.trim()].filter(Boolean).join("\n\n");
        const druhy = await (supabase.from("warranty_claims") as any)
          .update({ status: STAV_PREVEDENO, completed_at: ted, notes: poznamka })
          .eq("id", claim.id)
          .select()
          .maybeSingle();
        if (druhy.error || !druhy.data) {
          showToast(tr("Zakázka je založená, ale reklamaci se nepodařilo uzavřít: {message}", { message: druhy.error?.message ?? tr("neznámá chyba") }), "error");
          return null;
        }
        await zapisHistoriiPrevodu(claim, ticket.id);
        return druhy.data as WarrantyClaimRow;
      }
      if (error) {
        showToast(tr("Zakázka je založená, ale reklamaci se nepodařilo uzavřít: {message}", { message: error.message }), "error");
        return null;
      }
      if (!data) {
        showToast(tr("Reklamaci mezitím převedl někdo jiný. Nově založenou zakázku zkontrolujte, ať není dvakrát."), "error");
        return null;
      }
      await zapisHistoriiPrevodu(claim, ticket.id);
      return data as WarrantyClaimRow;
    },
    [zapisHistoriiPrevodu]
  );

  const updateClaimStatus = useCallback(
    async (claimId: string, newStatusKey: string, completedAt?: string | null, popis?: string): Promise<boolean> => {
      if (!supabase) {
        showToast(tr("Chybí připojení."), "error");
        return false;
      }
      const payload: Record<string, any> = { status: newStatusKey };
      // null = reklamace se vrátila do práce: staré datum vyřízení nesmí zůstat (kalendář, výdejka).
      if (completedAt !== undefined) payload.completed_at = completedAt;
      const zapsano = primyZapis("warranty_claims", claimId);
      const { data, error } = await (supabase.from("warranty_claims") as any)
        .update(payload)
        .eq("id", claimId)
        .select("id");
      if (error) {
        // Výpadek spojení: stav dojde do databáze z fronty, na obrazovce
        // zůstává nový. Rollback by tu jen vrátil ručičku zpátky a člověk by
        // stav klikal znovu – dokud by mu to nepřestalo dávat smysl.
        if (!jeTrvalaChyba(error)) {
          ulozNaPozdeji({
            klic: `warranty_claims:${claimId}:status`,
            tabulka: "warranty_claims",
            id: claimId,
            data: payload,
            popis: tr("Stav reklamace · {popis}", { popis: popis || claimId }),
            serviceId: activeServiceId,
            chyba: error,
          });
          showToast(tr("Spojení vypadlo – stav reklamace se uloží sám, jakmile bude připojení. Neztratí se."), "info");
          return true;
        }
        showToast(tr("Chyba při změně statusu reklamace: {message}", { message: error.message }), "error");
        return false;
      }
      // Bez práva (nebo u smazané reklamace) databáze nic nezmění a chybu nevrátí.
      if (nicSeNezmenilo(data)) {
        showToast(trD(NIC_SE_NEZMENILO), "error");
        return false;
      }
      zapsano(payload);
      return true;
    },
    [activeServiceId]
  );

  type ClaimUpdate = Database["public"]["Tables"]["warranty_claims"]["Update"];
  const updateClaim = useCallback(
    async (
      claimId: string,
      payload: ClaimUpdate,
      popis?: string,
      /** tiche: bez toastu „Reklamace upravena“ (samočinné ukládání); klic: vlastní místo ve frontě, aby se zápisy různých částí detailu nepřepsaly. */
      volby: { tiche?: boolean; klic?: string } = {},
    ): Promise<WarrantyClaimRow | null> => {
      if (!supabase) {
        showToast(tr("Chybí připojení."), "error");
        return null;
      }
      const zapsano = primyZapis("warranty_claims", claimId);
      const { data, error } = await (supabase.from("warranty_claims") as any)
        .update(payload)
        .eq("id", claimId)
        .select()
        .single();
      if (!error) zapsano(payload as Record<string, unknown>);
      if (error) {
        /*
         * Reklamace se do teď ukládala na jeden pokus: při výpadku spojení
         * zůstal jen červený toast a všechno, co technik do detailu napsal
         * (protokol o zákrocích, poznámka, adresa), viselo v paměti okna –
         * po jeho zavření to bylo pryč. Fronta drží cílový stav řádku
         * a dopíše ho sama.
         */
        if (!jeTrvalaChyba(error)) {
          ulozNaPozdeji({
            klic: `warranty_claims:${claimId}:${volby.klic ?? "detail"}`,
            tabulka: "warranty_claims",
            id: claimId,
            data: payload as Record<string, unknown>,
            popis: tr("Reklamace · {popis}", { popis: popis || claimId }),
            serviceId: activeServiceId,
            chyba: error,
          });
          showToast(tr("Spojení vypadlo – reklamace se uloží sama, jakmile bude připojení. Neztratí se."), "info");
          // Volající si tím doplní svůj stav; v databázi to bude z fronty.
          return { id: claimId, ...(payload as object) } as WarrantyClaimRow;
        }
        showToast(tr("Chyba při úpravě reklamace: {message}", { message: error.message }), "error");
        return null;
      }
      if (!volby.tiche) showToast(tr("Reklamace upravena"), "success");
      return data as WarrantyClaimRow;
    },
    [activeServiceId]
  );

  const deleteClaim = useCallback(
    async (claimId: string): Promise<boolean> => {
      if (!supabase) {
        showToast(tr("Chybí připojení."), "error");
        return false;
      }
      const { data: smazane, error } = await (supabase.from("warranty_claims") as any).delete().eq("id", claimId).select("id");
      if (error) {
        showToast(tr("Chyba při mazání reklamace: {message}", { message: error.message }), "error");
        return false;
      }
      if (!smazane?.length) {
        showToast(tr("Reklamace se nesmazala – nemáte k tomu oprávnění, nebo už ji smazal někdo jiný."), "error");
        return false;
      }
      showToast(tr("Reklamace smazána"), "success");
      return true;
    },
    []
  );

  return { zalozReklamaci, oznacPrevedeni, prekopirujKomentare, makeWarrantyClaimCode, updateClaimStatus, updateClaim, deleteClaim };
}
