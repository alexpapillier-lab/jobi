/**
 * RPC zakazky_seznam / zakazky_pocty pro falešný backend – přepis SQL
 * (supabase/migrations/20261228090000_zakazky_seznam.sql) nad řádky v paměti.
 *
 * Slouží jen k ověření napojení klienta (stránky, počty, přepínání režimů,
 * znovunačtení po realtime). Shodu pravidel prohlížeče a SQL hlídá test
 * parity proti skutečné databázi, ne tenhle soubor.
 */
type Radek = Record<string, any>;

const bezMezer = (s: string) => s.replace(/^\s+|\s+$/g, "");

/** public.zakazka_dlouho_ve_stavu (migrace 20261231160000): aspoň N celých 24h dní ve stavu. */
function dlouho(t: Radek, p: Radek | null | undefined): boolean {
  const dni = p?.[t.status];
  if (typeof dni !== "number" || dni < 1 || !t.status_changed_at) return false;
  return Date.parse(t.status_changed_at) <= Date.now() - Math.min(Math.floor(dni), 365) * 86_400_000;
}

function pravidla(a: Radek, tickets: Radek[]) {
  const q = bezMezer(String(a.p_hledani ?? "")).toLowerCase();
  const qd = q.replace(/\D/g, "");
  const obs = (v: unknown) => String(v ?? "").toLowerCase().includes(q);
  return tickets
    .filter((t) => t.service_id === a.p_service && t.deleted_at == null)
    .filter((t) => !a.p_pobocka || !t.branch_id || t.branch_id === a.p_pobocka || t.location_branch_id === a.p_pobocka)
    .map((t) => {
      const st = (a.p_znama as string[]).includes(t.status) ? t.status : a.p_nahradni;
      const finalni = (a.p_finalni as string[]).includes(st);
      const presun = (!!t.transit_shipment_id && (!!t.location_branch_id || !!t.branch_id)) || (!!t.location_branch_id && t.location_branch_id !== t.branch_id);
      const skryta = !!a.p_filtr_presunu && !!a.p_pobocka && (!!t.branch_id || !!t.location_branch_id) && (!!t.transit_shipment_id || (t.location_branch_id ?? t.branch_id) !== a.p_pobocka);
      const termin = !!t.expected_completion_at && !finalni && !(a.p_k_prevzeti ?? []).includes(st) && Date.parse(t.expected_completion_at) < Date.parse(a.p_hranice_terminu);
      const moje = !!a.p_moje && t.assigned_to === a.p_moje;
      const hledani =
        q === "" ||
        obs(t.code) || obs(t.customer_name || "Cloud Customer") || obs(t.customer_phone) ||
        (qd.length >= 3 && String(t.customer_phone ?? "").replace(/\D/g, "").includes(qd)) ||
        obs(t.title || "Nová zakázka") || obs(t.device_serial) || obs(t.notes || "—") || obs(t.external_id) || obs(t.device_fields_hledani);
      return { t, st, finalni, presun, skryta, termin, moje, hledani };
    });
}

function reklamace(a: Radek, claims: Radek[]) {
  const q = bezMezer(String(a.p_hledani ?? "")).toLowerCase();
  const obs = (v: unknown) => String(v ?? "").toLowerCase().includes(q);
  return claims
    .filter((c) => c.service_id === a.p_service)
    .filter((c) => !a.p_pobocka || !c.branch_id || c.branch_id === a.p_pobocka)
    .map((c) => {
      const st = (a.p_znama as string[]).includes(c.status) ? c.status : a.p_nahradni;
      const hledani = q === "" || obs(c.code) || obs(c.customer_name) ||
        String(c.customer_phone ?? "").replace(/\s/g, "").includes(q.replace(/\s/g, "")) ||
        obs(c.device_serial) || obs(c.device_label) || obs(c.notes);
      return { c, st, finalni: (a.p_finalni as string[]).includes(st), hledani };
    });
}

function patri(skupina: string, hledam: boolean, r: ReturnType<typeof pravidla>[number]) {
  if (!(skupina === "presun" || skupina === "all" || hledam || !r.skryta)) return false;
  switch (skupina) {
    case "all": return true;
    case "final": return r.finalni;
    case "moje": return r.moje && !r.finalni;
    case "presun": return r.presun;
    case "termin": return r.termin;
    default: return !r.finalni;
  }
}

export function zakazkySeznam(a: Radek, tickets: Radek[], claims: Radek[]) {
  const hledam = bezMezer(String(a.p_hledani ?? "")) !== "";
  const zak = a.p_skupina === "reklamace" ? [] : pravidla(a, tickets)
    .filter((r) => r.hledani && (a.p_stav == null || r.st === a.p_stav) && patri(a.p_skupina, hledam, r))
    .filter((r) => a.p_dlouho == null || dlouho(r.t, a.p_dlouho))
    .map((r) => ({ typ: "ticket", id: r.t.id, created: r.t.created_at, termin: r.t.expected_completion_at, radek: r.t }));
  const pod = a.p_reklamace_podskupina ?? "all";
  const rek = (a.p_dlouho != null ? [] : reklamace(a, claims))
    .filter((r) => r.hledani && (
      (a.p_skupina === "reklamace" && (pod === "all" || (pod === "final" && r.finalni) || (pod === "active" && !r.finalni))) ||
      (!!a.p_s_reklamacemi && (a.p_skupina === "all" || a.p_skupina === "final") && (a.p_stav == null || r.st === a.p_stav) && (a.p_skupina === "all" || r.finalni))))
    .map((r) => ({ typ: "claim", id: r.c.id, created: r.c.created_at, termin: null, radek: r.c }));
  const vse = [...zak, ...rek];
  const cas = (s: string | null) => (s ? Date.parse(s) : Infinity);
  vse.sort((x, y) => {
    if (a.p_skupina === "termin") {
      const d = cas(x.termin) - cas(y.termin) || cas(x.created) - cas(y.created);
      if (d) return d;
    }
    return cas(y.created) - cas(x.created) || (x.typ === y.typ ? 0 : x.typ === "ticket" ? -1 : 1) || (y.id < x.id ? -1 : y.id > x.id ? 1 : 0);
  });
  const limit = Math.min(Math.max(a.p_limit ?? 50, 1), 500);
  const offset = Math.max(a.p_offset ?? 0, 0);
  return vse.slice(offset, offset + limit).map((v) => ({ typ: v.typ, id: v.id, radek: v.radek, celkem: vse.length }));
}

export function zakazkyPocty(a: Radek, tickets: Radek[], claims: Radek[]) {
  const hledam = bezMezer(String(a.p_hledani ?? "")) !== "";
  const r = pravidla({ ...a, p_hledani: null }, tickets);
  const zs = r.filter((x) => a.p_stav == null || x.st === a.p_stav);
  const c = reklamace({ ...a, p_hledani: null }, claims);
  const cs = c.filter((x) => a.p_stav == null || x.st === a.p_stav);
  const stavy: Record<string, number> = {};
  for (const x of r) if (patri(a.p_skupina, hledam, x)) stavy[x.st] = (stavy[x.st] ?? 0) + 1;
  const n = (p: (x: any) => boolean, s: any[]) => s.filter(p).length;
  return {
    all: n((x) => !x.skryta, zs) + (a.p_s_reklamacemi ? cs.length : 0),
    active: n((x) => !x.skryta && !x.finalni, zs) + n((x) => !x.finalni, cs),
    final: n((x) => !x.skryta && x.finalni, zs) + (a.p_s_reklamacemi ? n((x) => x.finalni, cs) : 0),
    moje: n((x) => !x.skryta && !x.finalni && x.moje, zs),
    presun: n((x) => x.presun, zs),
    termin: n((x) => !x.skryta && x.termin, zs),
    reklamace: c.length,
    stavy,
    ...(a.p_dlouho != null
      ? { dlouho: r.filter((x) => patri(a.p_skupina, hledam, x) && (a.p_stav == null || x.st === a.p_stav) && dlouho(x.t, a.p_dlouho)).length }
      : {}),
  };
}
