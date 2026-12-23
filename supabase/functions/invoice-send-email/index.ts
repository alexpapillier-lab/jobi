import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { escapeHtml } from "../_shared/html.ts";
import { formatujCastku, formatujDatum } from "../_shared/penize.ts";
import { buildSpayd } from "../_shared/spayd.ts";
import { resendFetch } from "../_shared/resend.ts";
import { zamceniServisu, statusZamceni, mfaChybi, odpovedMfa } from "../_shared/pristup.ts";
import { zapisChybu } from "../_shared/chyby.ts";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";
import { druhDokladu, nazevDokladu, odmitnutiFaktury, predmetFaktury, textFaktury } from "../_shared/fakturaMail.ts";

/** PDF z aplikace (base64). Kontroluje se velikost a hlavička %PDF-, nic víc. */
const MAX_PDF_BAJTU = 8 * 1024 * 1024;
function overenePdf(v: unknown): string | null {
  if (typeof v !== "string" || !v) return null;
  const b64 = v.replace(/^data:application\/pdf;base64,/, "").replace(/\s/g, "");
  if (b64.length > Math.ceil((MAX_PDF_BAJTU * 4) / 3) + 4) return null;
  try {
    return atob(b64.slice(0, 12)).startsWith("%PDF-") ? b64 : null;
  } catch {
    return null;
  }
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("authorization") ?? req.headers.get("Authorization") ?? "";
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: "Missing authorization header" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) {
      return new Response(
        JSON.stringify({ error: "Invalid authorization header format" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = verejnyKlic()!;
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    });
    const { data: userRes, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userRes?.user) {
      return new Response(
        JSON.stringify({ error: "Unauthorized", detail: userErr?.message }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }
    if (mfaChybi(req, userRes?.user)) return odpovedMfa(corsHeaders);
    const userId = userRes.user.id;

    const serviceKey = tajnyKlic()!;
    const svc = createClient(supabaseUrl, serviceKey);

    const body = await req.json();
    /* Předmět a text se od klienta neberou (bezpečnostní audit, nález V2):
       skládají se ze šablony níž. Příjemce musí být zákazník z dokladu,
       z karty zákazníka nebo ze zakázky; jinou adresu musí obsluha výslovně
       potvrdit (`jina_adresa: true`) a zapíše se do historie faktury. */
    const { invoice_id, service_id } = body;
    const recipient = typeof body.recipient === "string" ? body.recipient.trim() : "";
    const jinaAdresa = body.jina_adresa === true;

    if (!invoice_id || !recipient || !recipient.includes("@")) {
      return new Response(
        JSON.stringify({ error: "Missing required fields: invoice_id, recipient (valid email)" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // Verify membership
    const { data: membership } = await svc
      .from("service_memberships")
      .select("role")
      .eq("service_id", service_id)
      .eq("user_id", userId)
      .single();
    if (!membership) {
      return new Response(
        JSON.stringify({ error: "User is not a member of this service" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // Neověřený e-mail účtu = žádné rozesílání. Zkušební servis založí
    // kdokoli; bez ověřené adresy by šel použít jako odesílač pošty.
    if (!userRes.user.email_confirmed_at) {
      return new Response(
        JSON.stringify({ error: "Před odesíláním faktur e-mailem ověřte svůj e-mail (odkaz v uvítacím e-mailu).", code: "neovereny_email" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // Platné předplatné – e-mail stojí peníze a ruční nárok na Faktury
    // by jinak fungoval i po konci předplatného.
    const zamceni = await zamceniServisu(svc, service_id, userId);
    if (zamceni.zamceno) {
      return new Response(
        JSON.stringify({ error: zamceni.duvod }),
        { status: statusZamceni(zamceni), headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // Nárok na modul Faktury. Členství nestačí – schování modulu v UI
    // obejde každý, kdo tuhle funkci zavolá přímo.
    const { data: hasInvoices, error: entErr } = await svc.rpc("has_entitlement", {
      p_service_id: service_id,
      p_module: "invoices",
    });
    if (entErr || hasInvoices !== true) {
      return new Response(
        JSON.stringify({
          error: "Modul Faktury není pro tento servis aktivní.",
          detail: entErr?.message ?? "Chybí platný nárok na modul invoices.",
        }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // Load invoice
    /* Faktura se hledá i podle servisu. Bez toho by šlo poslat na vlastní
       e-mail cizí fakturu: členství se kontroluje proti `service_id` z těla,
       ale doklad se načítal jen podle `invoice_id` pod service_role, tedy
       mimo RLS. */
    const { data: invoice, error: invError } = await svc
      .from("invoices")
      .select("*")
      .eq("id", invoice_id)
      .eq("service_id", service_id)
      .is("deleted_at", null)
      .single();
    if (invError || !invoice) {
      return new Response(
        JSON.stringify({ error: "Invoice not found" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    /* Druh dokladu (invoices.kind): zálohová faktura a dobropis mají vlastní
       nadpis, předmět i název přílohy; starší řádky bez sloupce jsou faktura.

       Tady se dřív četlo `inv`, jenže ta konstanta se deklaruje o sto řádků
       níž ve stejném bloku – JavaScript proto na tomhle řádku vždycky spadl
       na `Cannot access 'inv' before initialization` a odeslání faktury
       e-mailem nefungovalo vůbec. */
    const inv = invoice as Record<string, any>;
    const kind = druhDokladu(inv.kind);
    const druhNazev = nazevDokladu(kind);
    const druhSoubor = kind === "proforma" ? "Zalohova_faktura" : kind === "credit_note" ? "Dobropis" : "Faktura";
    const druhNadpis = kind === "invoice" ? "" : druhNazev;

    /* Je servis plátce DPH? Bez toho se neplátci do e-mailované faktury
       vytiskla rekapitulace DPH, kterou na vytištěné nemá. Sloupec přidává
       pozdější migrace, proto se chyba jen spolkne a platí výchozí „plátce“. */
    let vatPayer = true;
    {
      const { data: sluzba } = await svc.from("services").select("vat_payer").eq("id", service_id).maybeSingle();
      if (sluzba && typeof (sluzba as Record<string, unknown>).vat_payer === "boolean") {
        vatPayer = (sluzba as Record<string, boolean>).vat_payer;
      }
      // Firma faktury, která není plátce DPH (víc firem, migrace 20270115100000).
      const firmaId = (invoice as Record<string, unknown>).firma_id;
      if (vatPayer && typeof firmaId === "string") {
        const { data: firma } = await svc.from("firmy").select("platce_dph").eq("id", firmaId).eq("service_id", service_id).maybeSingle();
        if (firma && (firma as Record<string, unknown>).platce_dph === false) vatPayer = false;
      }
      // Co si doklad zapamatoval při vystavení, má přednost před dnešním nastavením.
      const zapsano = (invoice as Record<string, unknown>).supplier_vat_payer;
      if (typeof zapsano === "boolean") vatPayer = zapsano;
    }

    /* Příjemce a denní limit (migrace 20261229140000). Odeslání se tím
       rovnou započítá – i když pak selže Resend, je to bezpečná strana. */
    const { data: povoleni, error: chybaPovoleni } = await svc.rpc("faktura_email_povol", {
      p_service_id: service_id,
      p_invoice_id: invoice_id,
      p_user_id: userId,
      p_prijemce: recipient,
      p_jina_adresa: jinaAdresa,
    });
    const odmitnuti = chybaPovoleni ? odmitnutiFaktury({ ok: false, duvod: "chyba" }) : odmitnutiFaktury(povoleni);
    if (odmitnuti) {
      if (chybaPovoleni) console.error("[invoice-send-email] kontrola příjemce selhala:", chybaPovoleni.message);
      return new Response(
        JSON.stringify({ error: odmitnuti.error, code: odmitnuti.code }),
        { status: odmitnuti.status, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }
    const naJinouAdresu = (povoleni as Record<string, unknown>)?.jina_adresa === true;

    // Load items
    const { data: items } = await svc
      .from("invoice_items")
      .select("*")
      .eq("invoice_id", invoice_id)
      .order("sort_order");

    // PDF faktury: hotové PDF z aplikace (stejná šablona jako tisk, vytvořené
    // přes document-pdf nebo JobiDocs u uživatele). Záložně JobiDocs na serveru,
    // ale jen když je nastavený JOBIDOCS_API_URL – výchozí 127.0.0.1 ze serveru
    // nikdy nefungoval a faktury tiše odcházely bez přílohy.
    let pdfBase64: string | null = overenePdf(body.pdf_base64);
    const jobiDocsUrl = Deno.env.get("JOBIDOCS_API_URL")?.trim() || null;

    if (!pdfBase64 && jobiDocsUrl) try {
      const variables: Record<string, string> = {};
      variables.inv_number = inv.number || "";
      // Nadpis dokladu podle druhu; u běžné faktury se nechá výchozí text šablony.
      if (druhNadpis) variables.inv_title = druhNadpis;
      variables.inv_vs = inv.variable_symbol || "";
      /* Data i částky se posílají naformátované pro člověka, stejně jako
         je posílá aplikace (src/lib/invoiceToJobiDocs.ts). Dřív odsud šlo
         holé „2026-09-07“ a „1234.5“, takže e-mailem odeslaná faktura
         vypadala jinak než ta vytištěná od pultu. */
      variables.inv_issue_date = formatujDatum(inv.issue_date);
      variables.inv_due_date = formatujDatum(inv.due_date);
      variables.inv_taxable_date = kind === "proforma" ? "" : formatujDatum(inv.taxable_date);
      variables.inv_supplier_name = inv.supplier_name || "";
      variables.inv_supplier_ico = inv.supplier_ico || "";
      variables.inv_supplier_dic = inv.supplier_dic || "";
      variables.inv_supplier_address = inv.supplier_address || "";
      variables.inv_supplier_email = inv.supplier_email || "";
      variables.inv_supplier_phone = inv.supplier_phone || "";
      variables.inv_supplier_bank = inv.supplier_bank_account || "";
      variables.inv_supplier_iban = inv.supplier_iban || "";
      variables.inv_supplier_swift = inv.supplier_swift || "";
      variables.inv_customer_name = inv.customer_name || "";
      variables.inv_customer_ico = inv.customer_ico || "";
      variables.inv_customer_dic = inv.customer_dic || "";
      variables.inv_customer_address = inv.customer_address || "";
      variables.inv_customer_email = inv.customer_email || "";
      variables.inv_customer_phone = inv.customer_phone || "";
      variables.inv_items_json = JSON.stringify(
        ((items as any[]) || []).map((it: any) => ({
          name: it.name,
          qty: it.qty,
          unit: it.unit,
          unit_price: it.unit_price,
          vat_rate: it.vat_rate,
          line_total: it.line_total,
        })),
      );
      const mena = inv.currency || "CZK";
      variables.inv_subtotal = formatujCastku(Number(inv.subtotal) || 0, mena);
      variables.inv_vat = formatujCastku(Number(inv.vat_amount) || 0, mena);
      // Šablona čte inv_vat_amount; bez něj na e-mailované faktuře řádek
      // s DPH vůbec nevyšel, i když na vytištěné byl.
      variables.inv_vat_amount = variables.inv_vat;
      variables.inv_total = formatujCastku(Number(inv.total) || 0, mena);
      variables.inv_rounding = formatujCastku(Number(inv.rounding) || 0, mena);
      // Sazby, které se na dokladu skutečně vyskytly – jinak šablona tiskne
      // napevno „DPH 21 %“ i u 12% položky.
      variables.inv_vat_rates = [...new Set(((items as any[]) || []).map((it: any) => Number(it.vat_rate)))]
        .filter((r) => Number.isFinite(r))
        .sort((a, b) => a - b)
        .map((r) => `${r}%`)
        .join(", ");
      // Neplátci DPH se rekapitulace daně tisknout nesmí.
      variables.inv_vat_payer = vatPayer ? "1" : "0";
      // QR platba: na vytištěné faktuře byla, v e-mailu chyběla. Dobropis
      // (a doklad na nulu) se neplatí, tam se kód negeneruje.
      variables.inv_spayd_qr = Number(inv.total) > 0
        ? (buildSpayd({
            iban: inv.supplier_iban || "",
            bankAccount: inv.supplier_bank_account || "",
            amount: Number(inv.total),
            vs: inv.variable_symbol || "",
            currency: mena,
            message: `${druhNazev} ${inv.number || ""}`.trim(),
          }) ?? "")
        : "";
      variables.inv_currency = mena;
      variables.inv_notes = inv.notes || "";

      const companyData: Record<string, string> = {
        name: inv.supplier_name || "",
        ico: inv.supplier_ico || "",
        dic: inv.supplier_dic || "",
        addressStreet: inv.supplier_address || "",
        email: inv.supplier_email || "",
        phone: inv.supplier_phone || "",
      };

      const pdfRes = await fetch(`${jobiDocsUrl}/v1/render-pdf`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          doc_type: "faktura",
          service_id: service_id,
          company_data: companyData,
          variables,
        }),
      });

      if (pdfRes.ok) {
        const pdfBuffer = await pdfRes.arrayBuffer();
        pdfBase64 = btoa(
          Array.from(new Uint8Array(pdfBuffer))
            .map((b) => String.fromCharCode(b))
            .join(""),
        );
      }
    } catch (e) {
      console.warn("[invoice-send-email] PDF generation failed, sending without attachment:", e);
    }

    // Send email via Resend
    const resendKey = Deno.env.get("RESEND_API_KEY")?.trim();
    if (!resendKey) {
      await zapisChybu(svc, "invoice-send-email", "konfigurace", "Chybí RESEND_API_KEY.", { serviceId: service_id, userId });
      return new Response(
        JSON.stringify({ error: "RESEND_API_KEY is not configured in Edge Function secrets" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const fromEmail = Deno.env.get("RESEND_FROM_EMAIL")?.trim() || "Jobi <onboarding@resend.dev>";
    const emailSubject = predmetFaktury(kind, inv.number, inv.supplier_name);
    const plainText = textFaktury(kind, inv.number, inv.supplier_name);

    const safeNumber = escapeHtml(inv.number || "");
    const safeBody = escapeHtml(plainText).replace(/\n/g, "<br>");

    const htmlBody = [
      '<!DOCTYPE html><html><head><meta charset="utf-8"></head>',
      '<body style="margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Arial,sans-serif;background:#f9fafb">',
      '<table width="100%" cellpadding="0" cellspacing="0" style="background:#f9fafb;padding:24px 16px"><tr><td align="center">',
      '<table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:12px;box-shadow:0 2px 12px rgba(0,0,0,0.08);overflow:hidden"><tr><td style="padding:32px 24px">',
      `<h1 style="margin:0 0 8px;font-size:20px;font-weight:700;color:#111827">${escapeHtml(druhNazev)} ${safeNumber}</h1>`,
      `<p style="margin:0 0 20px;font-size:14px;color:#374151;line-height:1.6">${safeBody}</p>`,
      '<table width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;border-radius:8px;margin:16px 0"><tr><td style="padding:16px">',
      `<p style="margin:0 0 4px;font-size:12px;color:#6b7280">Celkem k úhradě</p>`,
      `<p style="margin:0;font-size:22px;font-weight:800;color:#111827">${escapeHtml(formatujCastku(Number(inv.total) || 0, inv.currency))}</p>`,
      `<p style="margin:4px 0 0;font-size:12px;color:#6b7280">Splatnost: ${escapeHtml(formatujDatum(inv.due_date) || "—")}</p>`,
      "</td></tr></table>",
      pdfBase64 ? '<p style="margin:16px 0 0;font-size:13px;color:#6b7280">PDF faktura je v příloze tohoto e-mailu.</p>' : "",
      "</td></tr></table>",
      '<p style="text-align:center;margin-top:16px;font-size:11px;color:#9ca3af">Odesláno přes jobi</p>',
      "</td></tr></table></body></html>",
    ].join("");

    const resendPayload: Record<string, unknown> = {
      from: fromEmail,
      to: [recipient],
      subject: emailSubject,
      text: plainText,
      html: htmlBody,
    };

    if (pdfBase64) {
      resendPayload.attachments = [
        {
          filename: `${druhSoubor}_${(inv.number || "").replace(/[^a-zA-Z0-9-]/g, "_")}.pdf`,
          content: pdfBase64,
        },
      ];
    }

    const resendRes = await resendFetch({
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${resendKey}` },
      body: JSON.stringify(resendPayload),
    }, { svc, serviceId: service_id ?? null, druh: "faktura" });

    let emailSent = false;
    let emailError: string | null = null;
    let messageId: string | null = null;

    if (resendRes.ok) {
      emailSent = true;
      try {
        const resBody = await resendRes.json();
        messageId = resBody?.id || null;
      } catch {}
    } else {
      const errText = await resendRes.text();
      emailError = `Resend ${resendRes.status}: ${errText.slice(0, 300)}`;
    }

    if (emailSent) {
      // E-mail už odešel, takže se nesmí vrátit chyba – uživatel by poslal
      // znovu a zákazník dostal fakturu dvakrát. Ale nesmí to ani zapadnout:
      // když se stav faktury neuloží, aplikace ji dál ukazuje jako
      // neodeslanou. Proto se chyba loguje a vrací v odpovědi.
      const { error: chybaStavu } = await svc
        .from("invoices")
        .update({ status: "sent", sent_at: new Date().toISOString() })
        .eq("id", invoice_id);
      if (chybaStavu) {
        await zapisChybu(svc, "invoice-send-email", "stav", "E-mail odešel, stav faktury se neuložil.", { serviceId: service_id, userId, detail: { kod: chybaStavu.code } });
      }

      // Log event
      const { error: chybaUdalosti } = await svc.from("invoice_events").insert({
        invoice_id,
        type: "email_sent",
        payload: { recipient, message_id: messageId, subject: emailSubject, jina_adresa: naJinouAdresu },
        created_by: userId,
      });
      if (chybaUdalosti) console.error("[invoice-send-email] záznam o odeslání:", invoice_id, chybaUdalosti.message);

      return new Response(
        JSON.stringify({
          ok: true,
          email_sent: true,
          message_id: messageId,
          // Bez přílohy to aplikace řekne – dřív zákazník dostal e-mail
          // „v příloze zasíláme“ a v příloze nic.
          priloha: !!pdfBase64,
          ...(chybaStavu ? { varovani: "E-mail odešel, ale stav faktury se neuložil. Zkontrolujte ji." } : {}),
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    } else {
      // Do error_logs jen HTTP status Resendu – text odpovědi může obsahovat adresu příjemce.
      await zapisChybu(svc, "invoice-send-email", "resend", "Odeslání faktury e-mailem selhalo.", { serviceId: service_id, userId, detail: { status: resendRes.status } });
      // Log failure
      await svc.from("invoice_events").insert({
        invoice_id,
        type: "email_failed",
        payload: { recipient, error: emailError, jina_adresa: naJinouAdresu },
        created_by: userId,
      });

      return new Response(
        JSON.stringify({ error: emailError || "Email sending failed", email_sent: false }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }
  } catch (error) {
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : String(error) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
