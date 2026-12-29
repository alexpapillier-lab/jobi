import { chybaFunkce } from "../../lib/edgeFunctionError";
import { useState, useEffect, useRef, useMemo } from "react";
import { Button, MenuItem, Pill, Segmented, SettingRow, SettingRows } from "../../components/ui";
import { createPortal } from "react-dom";
import { supabase } from "../../lib/supabaseClient";
import { devLog } from "../../lib/devLog";
import { useAuth } from "../../auth/AuthProvider";
import { useIsRootOwner, getRootOwnerId } from "../../hooks/useIsRootOwner";
import { showToast } from "../../components/Toast";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Card } from "../../lib/settingsUi";
import { normalizeError } from "../../utils/errorNormalizer";
import { useServiceOnlinePresence } from "../../lib/presence";
import { setMemberBranches } from "../../lib/branches";
import { CheckIcon } from "../../components/icons";
import { useBranches } from "../../context/BranchContext";
import { setMemberHomeBranch } from "../../lib/branches";
import { PozvankyTymu } from "./tym/PozvankyTymu";
import { DialogPozvat } from "./tym/DialogPozvat";
import { nazevRolePozvanky, type Pozvanka } from "../../lib/pozvanky";
import {
  OBDOBI_TYMU,
  formatHodiny,
  formatNaposledy,
  nactiPosledniAktivitu,
  nactiStatistikyTymu,
  smiVidetStatistikyTymu,
  type ObdobiTymu,
  type StatistikyTymu,
} from "./tym/statistikyTymu";
import "./tym/tym.css";
import { datumText } from "../../i18n/format";
import { tr, trD, trN, trText, type TextKPrekladu } from "../../i18n/preklad";

/** Šipka rozbalovací nabídky – nahrazuje textové ▼, které se v každém systému kreslilo jinak. */
function ChevronDownIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0, opacity: 0.8 }}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

export const CAPABILITY_KEYS = [
  "can_manage_tickets_basic",
  "can_change_ticket_status",
  "can_delete_tickets",
  "can_manage_ticket_archive",
  "can_manage_customers",
  "can_manage_statuses",
  "can_manage_documents",
  "can_print_export",
  "can_edit_devices",
  "can_edit_inventory",
  "can_adjust_inventory_quantity",
  "can_edit_service_settings",
  "can_view_statistics",
  "can_use_pokladna",
  "can_manage_invoices",
  "branch_only",
] as const;

type CapabilityInfo = { label: TextKPrekladu; description: TextKPrekladu; group?: TextKPrekladu };

// Sdíleno s Owner 2.0 (dialog oprávnění člena) – jeden zdroj popisků; kontrolu parity hlídá opravneniSeznam.test.
// eslint-disable-next-line react-refresh/only-export-components
export const CAPABILITY_INFO: Record<string, CapabilityInfo> = {
  // Staré „jen vlastní pobočka“ – v dialogu se už neukazuje, nahradil ho
  // výběr poboček u člena (branch_ids). Klíč zůstává kvůli paritě
  // s edge funkcí a databází (test opravneniSeznam) a starým řádkům.
  branch_only: {
    label: trText("Jen vlastní pobočka"),
    description: trText("Nahrazeno výběrem poboček u člena."),
    group: trText("Pobočky"),
  },
  can_manage_tickets_basic: {
    label: trText("Úpravy zakázek"),
    description: trText("Může měnit text, ceny a další údaje u zakázek (kromě stavu a mazání)."),
    group: trText("Zakázky"),
  },
  can_change_ticket_status: {
    label: trText("Změna stavu zakázky"),
    description: trText("Může přepínat stavy zakázky (např. V opravě → Hotovo)."),
    group: trText("Zakázky"),
  },
  can_delete_tickets: {
    label: trText("Mazat zakázky"),
    description: trText("Může přesunout zakázku do archivu (soft delete). Pro obnovení ze archivu je potřeba „Archiv a mazání“."),
    group: trText("Zakázky"),
  },
  can_manage_ticket_archive: {
    label: trText("Archiv a mazání zakázek"),
    description: trText("Může mazat zakázky a obnovovat je z archivu (plná správa smazaných zakázek)."),
    group: trText("Zakázky"),
  },
  can_manage_customers: {
    label: trText("Úpravy zákazníků"),
    description: trText("Může měnit údaje u existujících zákazníků (jméno, kontakt, adresa atd.)."),
    group: trText("Zákazníci"),
  },
  can_manage_statuses: {
    label: trText("Statusy zakázek v nastavení"),
    description: trText("Může v Nastavení přidávat, měnit a mazat stavy zakázek (V opravě, Hotovo, …)."),
    group: trText("Nastavení"),
  },
  can_manage_documents: {
    label: trText("Dokumenty a šablony"),
    description: trText("Může upravovat šablony dokumentů, nastavení dokumentů a údaje firmy v JobiDocs."),
    group: trText("Nastavení"),
  },
  can_print_export: {
    label: trText("Tisk a export"),
    description: trText("Může tisknout a exportovat dokumenty (záruční list, diagnostika, seznam zakázek)."),
    group: trText("Nastavení"),
  },
  can_edit_service_settings: {
    label: trText("Nastavení servisu"),
    description: trText("Může měnit základní a kontaktní údaje servisu v Nastavení."),
    group: trText("Nastavení"),
  },
  can_view_statistics: {
    label: trText("Vidět statistiky"),
    description: trText("Může otevřít stránku Statistiky – obrat, zisk, marže a žebříčky. Po odebrání stránku v navigaci nevidí a server mu čísla nevydá. Nově pozvaní členové ji vidí, dokud jim právo neodeberete."),
    group: trText("Statistiky"),
  },
  can_use_pokladna: {
    label: trText("Pokladna"),
    description: trText("Může otevřít Pokladnu – přijímat platby za zakázky, zapisovat příjmy a výdaje, dělat uzávěrku a vidět stav a historii. Platí, jen když má servis Pokladnu zapnutou. Nově pozvaní členové ji mají, dokud jim právo neodeberete."),
    group: trText("Pokladna"),
  },
  can_manage_invoices: {
    label: trText("Fakturace"),
    description: trText("Může faktury zakládat, upravovat, vystavovat, označovat jako zaplacené a stornovat. Po odebrání faktury jen čte, tiskne a vyváží. Platí, jen když má servis modul Faktury."),
    group: trText("Fakturace"),
  },
  can_edit_devices: {
    label: trText("Stránka Zařízení"),
    description: trText("Může měnit údaje na stránce Zařízení."),
    group: trText("Sklad a zařízení"),
  },
  can_edit_inventory: {
    label: trText("Sklad (úpravy)"),
    description: trText("Může upravovat skladové položky (název, cena atd.) na stránce Sklad."),
    group: trText("Sklad a zařízení"),
  },
  can_adjust_inventory_quantity: {
    label: trText("Úprava množství na skladu"),
    description: trText("Může přidávat a odebírat kusy produktů na skladě. Odpočet při přidání opravy do zakázky probíhá vždy."),
    group: trText("Sklad a zařízení"),
  },
};


/** Práva, která se v dialogu nabízejí (bez starého „jen vlastní pobočka“). */
const NABIZENA_PRAVA = CAPABILITY_KEYS.filter((k) => k !== "branch_only");

/**
 * Práva člena tak, jak platí: statistiky, pokladnu a fakturaci měl dřív každý, takže
 * chybějící klíč je „povoleno“. Stejně to čte App.tsx i databázová kontrola.
 */
function pravaClena(caps: Record<string, boolean> | null | undefined): Record<string, boolean> {
  const c = caps ?? {};
  const vysledek: Record<string, boolean> = {};
  CAPABILITY_KEYS.forEach((k) => { vysledek[k] = c[k] === true; });
  vysledek.can_view_statistics = c.can_view_statistics !== false;
  vysledek.can_use_pokladna = c.can_use_pokladna !== false;
  vysledek.can_manage_invoices = c.can_manage_invoices !== false;
  return vysledek;
}

function pocetPrav(caps: Record<string, boolean> | null | undefined): { zapnuto: number; celkem: number } {
  const p = pravaClena(caps);
  return { zapnuto: NABIZENA_PRAVA.filter((k) => p[k]).length, celkem: NABIZENA_PRAVA.length };
}

type TeamSettingsProps = {
  activeServiceId: string | null;
  setActiveServiceId: (serviceId: string | null) => void;
  services: Array<{ service_id: string; service_name: string; role: string }>;
};

export function TeamSettings({ activeServiceId, setActiveServiceId, services }: TeamSettingsProps) {
  /* Přidělování technika: servis s jedním technikem ho vypne a v zakázkách
     zmizí karta Technik i skupina „Moje“ (config.pridelovani_technika). */
  const [pridelovaniTechnika, setPridelovaniTechnika] = useState(true);
  /** Servis, jehož nastavení je opravdu načtené – jinak by přepínač ukazoval výchozí hodnotu jako skutečnou. */
  const [pridelovaniNacteno, setPridelovaniNacteno] = useState<string | null>(null);
  useEffect(() => {
    if (!supabase || !activeServiceId) return;
    let zruseno = false;
    void (supabase as any).from("service_settings").select("config").eq("service_id", activeServiceId).maybeSingle()
      .then(({ data, error }: { data: { config?: { pridelovani_technika?: unknown } } | null; error: unknown }) => {
        if (zruseno || error) return;
        setPridelovaniTechnika(data?.config?.pridelovani_technika !== false);
        setPridelovaniNacteno(activeServiceId);
      });
    return () => { zruseno = true; };
  }, [activeServiceId]);
  const ulozPridelovani = async (zapnuto: boolean) => {
    if (!supabase || !activeServiceId) return;
    setPridelovaniTechnika(zapnuto);
    const { error } = await (supabase as any).rpc("update_service_settings", { p_service_id: activeServiceId, p_patch: { config: { pridelovani_technika: zapnuto } } });
    if (error) { setPridelovaniTechnika(!zapnuto); showToast(tr("Nastavení se nepodařilo uložit"), "error"); return; }
    window.dispatchEvent(new CustomEvent("jobsheet:ui-updated"));
  };
  const { session } = useAuth();
  const isRootOwner = useIsRootOwner();
  const rootOwnerId = getRootOwnerId();
  const onlineUserIds = useServiceOnlinePresence(activeServiceId, session?.user?.id ?? null);
  const { isMulti: hasBranches, branches } = useBranches();
  const [teamMembers, setTeamMembers] = useState<any[]>([]);
  /* Pobočky, na které člen vidí (null = všechny). Nastavuje jen majitel a
     správce; domovská pobočka se v databázi srovná, aby ležela v množině. */
  const [branchMenuFor, setBranchMenuFor] = useState<string | null>(null);
  /* Nabídka poboček se vykresluje portálem na pevné pozici: uvnitř řádku
     člena ji další řádek (a u posledního člena okraj karty) překrýval
     a nešlo v ní nic zaškrtnout. */
  const [branchMenuPos, setBranchMenuPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const otevritBranchMenu = (userId: string, btn: HTMLElement) => {
    if (branchMenuFor === userId) { setBranchMenuFor(null); return; }
    const r = btn.getBoundingClientRect();
    const dole = window.innerHeight - r.bottom;
    // Odhad výšky nabídky: řádek na pobočku + „Všechny“ + odsazení.
    const vyska = 16 + (branches.length + 1) * 28;
    setBranchMenuPos(dole < vyska + 12 && r.top > vyska ? { left: r.left, bottom: window.innerHeight - r.top + 4 } : { left: r.left, top: r.bottom + 4 });
    setBranchMenuFor(userId);
  };
  useEffect(() => {
    if (!branchMenuFor) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('[data-branch-menu="1"]') || t?.closest?.('[data-branch-tlacitko]')) return;
      setBranchMenuFor(null);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setBranchMenuFor(null); };
    const onScroll = () => setBranchMenuFor(null);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); window.removeEventListener("scroll", onScroll, true); };
  }, [branchMenuFor]);
  /**
   * Rozepsané zápisy poboček po členech. Zaškrtnutí několika poboček rychle
   * za sebou dřív poslalo několik zápisů naráz: do databáze mohly dorazit
   * v jiném pořadí (vyhrál starší výběr) a chyba kteréhokoli vrátila celý
   * seznam na stav z doby jeho kliknutí – mezitím zaškrtnutá pobočka
   * zmizela (E2E „správce vybere technikovi Brno a Ostravu“ občas skončil
   * jen s Brnem). Teď jde za člena vždy jen jeden zápis a po něm případně
   * ještě jeden s posledním výběrem; při chybě se vrací stav, který
   * databáze naposledy potvrdila.
   */
  const zapisyPobocekRef = useRef(new Map<string, {
    chtene: string[] | null;
    maChtene: boolean;
    potvrzeno: { branch_ids: string[] | null; home_branch_id: string | null };
  }>());
  const changeMemberBranches = async (member: { user_id: string; service_id: string; branch_ids?: string[] | null; home_branch_id?: string | null }, ids: string[] | null) => {
    setTeamMembers((list) => list.map((m) => (m.user_id === member.user_id ? { ...m, branch_ids: ids, home_branch_id: ids && m.home_branch_id && !ids.includes(m.home_branch_id) ? ids[0] : m.home_branch_id } : m)));
    const fronty = zapisyPobocekRef.current;
    const bezi = fronty.get(member.user_id);
    if (bezi) {
      bezi.chtene = ids;
      bezi.maChtene = true;
      return;
    }
    const fronta = {
      chtene: ids,
      maChtene: true,
      potvrzeno: { branch_ids: member.branch_ids ?? null, home_branch_id: member.home_branch_id ?? null },
    };
    fronty.set(member.user_id, fronta);
    try {
      while (fronta.maChtene) {
        const cil = fronta.chtene;
        fronta.maChtene = false;
        const res = await setMemberBranches(member.service_id, member.user_id, cil);
        if (res.error) {
          const zpet = fronta.potvrzeno;
          setTeamMembers((list) => list.map((m) => (m.user_id === member.user_id ? { ...m, ...zpet } : m)));
          showToast(tr("Pobočky se nepodařilo uložit: {error}", { error: res.error }), "error");
          return;
        }
        const home = fronta.potvrzeno.home_branch_id;
        fronta.potvrzeno = { branch_ids: cil, home_branch_id: cil && home && !cil.includes(home) ? cil[0] : home };
      }
    } finally {
      fronty.delete(member.user_id);
    }
  };
  /** Domovská pobočka člena: výchozí filtr a výchozí pobočka nové zakázky. */
  const changeHomeBranch = async (member: { user_id: string; service_id: string }, branchId: string | null) => {
    const prev = teamMembers;
    setTeamMembers((list) => list.map((m) => (m.user_id === member.user_id ? { ...m, home_branch_id: branchId } : m)));
    const res = await setMemberHomeBranch(member.service_id, member.user_id, branchId);
    if (res.error) {
      setTeamMembers(prev);
      showToast(tr("Pobočku se nepodařilo uložit: {error}", { error: res.error }), "error");
    } else {
      showToast(tr("Domovská pobočka uložena"), "success");
    }
  };
  const [pendingInvites, setPendingInvites] = useState<Pozvanka[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [inviteDialogOpen, setInviteDialogOpen] = useState(false);

  // Remove dialog states
  const [removeDialogOpen, setRemoveDialogOpen] = useState(false);
  const [removeUserId, setRemoveUserId] = useState<string | null>(null);
  const [removeServiceId, setRemoveServiceId] = useState<string | null>(null);

  // Role change dialog states
  const [roleChangeDialogOpen, setRoleChangeDialogOpen] = useState(false);
  const [roleChangeUserId, setRoleChangeUserId] = useState<string | null>(null);
  const [roleChangeNewRole, setRoleChangeNewRole] = useState<"member" | "admin" | null>(null);
  const [roleChangeServiceId, setRoleChangeServiceId] = useState<string | null>(null);

  // Capabilities dialog – úprava povolení u membera
  const [capabilitiesDialogOpen, setCapabilitiesDialogOpen] = useState(false);
  const [capabilitiesMember, setCapabilitiesMember] = useState<{
    user_id: string;
    service_id: string;
    email: string | null;
    jmeno: string;
    capabilities: Record<string, boolean>;
  } | null>(null);
  const [capabilitiesEdit, setCapabilitiesEdit] = useState<Record<string, boolean>>({});
  const [capabilitiesSaving, setCapabilitiesSaving] = useState(false);
  /**
   * Práva, která zná databáze (povolene_capability()). Aplikace se
   * aktualizuje sama, migrace se nasazuje ručně – když klient zná právo
   * dřív než databáze, zápis všech práv najednou spadne na jediném
   * neznámém klíči a majitel neuloží vůbec nic (viz opravneniSeznam.test).
   * Neznámé právo se proto neposílá a v dialogu je jen šedé s vysvětlením.
   * null = nepodařilo se zjistit, posílá se všechno jako dřív.
   */
  const [serverCapabilityKeys, setServerCapabilityKeys] = useState<string[] | null>(null);
  useEffect(() => {
    if (!supabase || !activeServiceId) return;
    let zruseno = false;
    void (supabase as any).rpc("povolene_capability").then(({ data }: { data: unknown }) => {
      if (zruseno) return;
      setServerCapabilityKeys(Array.isArray(data) ? data.filter((k): k is string => typeof k === "string") : null);
    }).catch(() => { if (!zruseno) setServerCapabilityKeys(null); });
    return () => { zruseno = true; };
  }, [activeServiceId]);
  const serverZnaPravo = (key: string) => serverCapabilityKeys === null || serverCapabilityKeys.includes(key);

  /* Statistiky členů – jen pro toho, kdo smí spravovat tým (viz tym/statistikyTymu). */
  const [obdobi, setObdobi] = useState<ObdobiTymu>("30d");
  const [statistiky, setStatistiky] = useState<StatistikyTymu | null>(null);
  const [statistikyChyba, setStatistikyChyba] = useState<string | null>(null);
  /* Databáze statistiky odmítla (42501) – např. majitel aplikace v cizím servisu. Pak se neukazují vůbec. */
  const [statistikyOdmitnuty, setStatistikyOdmitnuty] = useState(false);
  const [posledniAktivita, setPosledniAktivita] = useState<Record<string, string>>({});
  /* Menu „⋯“ u člena (změna role, odebrání) – portálem, aby ho neořízla karta. */
  const [menuClena, setMenuClena] = useState<{ userId: string; member: any; left: number; top?: number; bottom?: number } | null>(null);
  const otevritMenuClena = (member: any, btn: HTMLElement) => {
    if (menuClena?.userId === member.user_id) { setMenuClena(null); return; }
    const r = btn.getBoundingClientRect();
    const vyska = 110;
    const left = Math.max(8, Math.min(r.right - 200, window.innerWidth - 208));
    setMenuClena(window.innerHeight - r.bottom < vyska + 12 && r.top > vyska
      ? { userId: member.user_id, member, left, bottom: window.innerHeight - r.top + 4 }
      : { userId: member.user_id, member, left, top: r.bottom + 4 });
  };
  useEffect(() => {
    if (!menuClena) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('[data-menu-clena="1"]') || t?.closest?.('[aria-haspopup="menu"]')) return;
      setMenuClena(null);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMenuClena(null); };
    const onScroll = () => setMenuClena(null);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); window.removeEventListener("scroll", onScroll, true); };
  }, [menuClena]);


  // Service dropdown (Tým / Přístupy)
  const [serviceDropdownOpen, setServiceDropdownOpen] = useState(false);
  const serviceDropdownRef = useRef<HTMLDivElement | null>(null);
  const serviceDropdownButtonRef = useRef<HTMLButtonElement | null>(null);
  const serviceDropdownMenuRef = useRef<HTMLDivElement | null>(null);

  // Profily členů (nickname, avatar) pro zobrazení v Tým
  const [memberProfiles, setMemberProfiles] = useState<Record<string, { nickname: string | null; avatarUrl: string | null }>>({});
  // Limit členů podle tarifu (Starter je pro jednoho člověka) a obsazená místa
  // včetně čekajících pozvánek. Zdroj pravdy je databáze (members_allowed,
  // service_seat_count) – tady se to jen ukáže; pozvánku nad limit odmítne
  // invite_create i trigger.
  const [limitClenu, setLimitClenu] = useState<number | null>(null);
  const [obsazenoMist, setObsazenoMist] = useState<number | null>(null);

  // Load profiles (nickname, avatar) for team members
  useEffect(() => {
    if (!supabase || teamMembers.length === 0) {
      setMemberProfiles({});
      return;
    }
    const userIds = [...new Set(teamMembers.map((m: any) => m.user_id).filter(Boolean))];
    if (userIds.length === 0) {
      setMemberProfiles({});
      return;
    }
    (async () => {
      const { data, error } = await (supabase as any).from("profiles").select("id, nickname, avatar_url").in("id", userIds);
      if (error) return; // Výpadek: zůstanou poslední známé přezdívky.
      const map: Record<string, { nickname: string | null; avatarUrl: string | null }> = {};
      for (const p of data ?? []) {
        map[p.id] = {
          nickname: typeof p.nickname === "string" ? p.nickname : null,
          avatarUrl: typeof p.avatar_url === "string" ? p.avatar_url : null,
        };
      }
      setMemberProfiles(map);
    })();
  }, [teamMembers]);

  // Load team members and invites when activeServiceId or token changes (ne na celý session – ten mění referenci a spouští smyčku)
  useEffect(() => {
    const client = supabase;
    const accessToken = session?.access_token ?? null;
    if (!activeServiceId || !accessToken || !client) {
      setTeamMembers([]);
      setPendingInvites([]);
      setError(null);
      return;
    }

    // Pozdní odpověď předchozího servisu se zahodí – jinak by pod novým servisem stál cizí tým.
    let zruseno = false;

    const loadTeamData = async () => {
      setLoading(true);
      setError(null);
      let lastStep = "init";

      try {
        const { data: { session: clientSession } } = await client.auth.getSession();
        devLog("[TeamSettings] loadTeamData: session from useAuth:", !!session, "clientSession:", !!clientSession, "access_token:", !!session?.access_token, "activeServiceId:", activeServiceId);
        if (!clientSession?.access_token && session?.access_token) {
          await client.auth.setSession({
            access_token: session.access_token,
            refresh_token: session.refresh_token ?? "",
          });
          devLog("[TeamSettings] loadTeamData: setSession called (client neměl token)");
        }

        lastStep = "team-list";
        const accessToken = clientSession?.access_token ?? session?.access_token;
        // Load team members (explicitní JWT kvůli Tauri webview – jinak 401 / failed to send)
        const { data: membersData, error: membersError } = await client.functions.invoke("team-list", {
          body: { serviceId: activeServiceId },
          ...(accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {}),
        });

        if (zruseno) return;
        if (membersError) {
          (membersError as any).__step = lastStep;
          throw membersError;
        }

        if (membersData?.error) {
          setError(normalizeError(new Error(String(membersData.error))));
          setTeamMembers([]);
          setPendingInvites([]);
          setLoading(false);
          return;
        }

        // team-list vrací členy i pozvánky v jednom requestu (obchází 401 u druhého volání team-invite-list)
        let members = membersData?.members || [];
        if (rootOwnerId) members = members.filter((m: any) => m.user_id !== rootOwnerId);
        // Admin a member nesmí vidět nikoho s rolí owner (majitel aplikace) v seznamu týmu
        if (!isRootOwner) members = members.filter((m: any) => m.role !== "owner");
        // Pobočky členů: team-list je nevrací a měnit ho znamená nasazovat edge
        // funkci; správce smí členství svého servisu číst přímo.
        try {
          const { data: pobocky, error: chybaPobocek } = await (client.from("service_memberships") as any)
            .select("user_id, branch_ids")
            .eq("service_id", activeServiceId);
          // Neznámý přístup se nesmí ukázat jako „všechny pobočky“ – uložení by ho rozšířilo.
          if (chybaPobocek) members = members.map((m: any) => ({ ...m, pobocky_nezname: true }));
          else if (Array.isArray(pobocky)) {
            const podle = new Map<string, string[] | null>(pobocky.map((r: any) => [String(r.user_id), Array.isArray(r.branch_ids) ? r.branch_ids : null]));
            members = members.map((m: any) => ({ ...m, branch_ids: podle.get(m.user_id) ?? null }));
          }
        } catch {
          members = members.map((m: any) => ({ ...m, pobocky_nezname: true }));
        }
        if (zruseno) return;
        setTeamMembers(members);
        setPendingInvites(membersData?.invites ?? []);
        try {
          const [{ data: limitRes }, { data: seatsRes }] = await Promise.all([
            (client as any).rpc("members_allowed", { p_service_id: activeServiceId }),
            (client as any).rpc("service_seat_count", { p_service_id: activeServiceId }),
          ]);
          if (zruseno) return;
          // 2147483647 = bez omezení; v UI se pak limit neukazuje.
          setLimitClenu(typeof limitRes === "number" && limitRes < 1_000_000 ? limitRes : null);
          setObsazenoMist(typeof seatsRes === "number" ? seatsRes : null);
        } catch { /* bez limitu se obejde – tlačítko zůstane aktivní, server pozvánku stejně ohlídá */ }
      } catch (err: any) {
        if (zruseno) return;
        const step = err?.__step ?? lastStep;
        // Podrobné logování pro diagnostiku (Tauri / Edge Function)
        // Při výpadku sítě je v `context` chyba, ne odpověď serveru – čtení těla by
        // shodilo i tohle ošetření a tým by zůstal prázdný bez vysvětlení.
        const res = typeof err?.context?.clone === "function" ? (err.context as Response) : undefined;
        console.error("[TeamSettings] Error loading team data (raw):", {
          step,
          name: err?.name,
          message: err?.message,
          cause: err?.cause != null ? (err.cause instanceof Error ? { message: err.cause.message, name: err.cause.name } : err.cause) : undefined,
          hasContext: !!res,
          contextType: res?.constructor?.name,
          contextStatus: res?.status,
          contextStatusText: res?.statusText,
          errKeys: err && typeof err === "object" ? Object.keys(err) : [],
        });
        if (res) {
          res.clone().text().then(
            (bodyText) => console.error("[TeamSettings] Error response body:", bodyText?.slice?.(0, 500)),
            () => console.error("[TeamSettings] Could not read error response body")
          );
        }
        if (res) {
          const status = res.status;
          const statusText = res.statusText;
          let bodyText: string;
          try {
            bodyText = await res.clone().text();
          } catch {
            bodyText = tr("(nelze přečíst tělo)");
          }
          try {
            const contentType = res.headers.get("Content-Type") || "";
            let body: { error?: string; message?: string; detail?: string } | null = null;
            if (contentType.includes("application/json")) {
              try {
                body = JSON.parse(bodyText);
              } catch {
                body = { error: bodyText };
              }
            } else {
              body = bodyText ? { error: bodyText } : null;
            }
            if (status === 401 && body) {
              console.error("[TeamSettings] 401 detail (Edge Function / Auth):", body.detail ?? body.message ?? body.error);
            }
            console.error("[TeamSettings] Edge Function response:", { status, statusText, body: bodyText });
            let message = normalizeError(err);
            if (body && typeof body.error === "string" && body.error.trim()) {
              message = body.error;
            } else if (body && typeof body.message === "string" && body.message.trim()) {
              message = body.message;
            }
            if (status === 403) {
              message = tr("Nemáte oprávnění k tomuto servisu (owner nebo admin).");
            } else if (status === 401) {
              const detail = body && typeof body.detail === "string" && body.detail.trim() ? ` (${body.detail})` : "";
              message = tr("Nejste přihlášeni nebo vypršela relace{detail}. Zkuste se odhlásit a znovu přihlásit.", { detail });
            }
            setError(message || tr("Chyba při načítání dat týmu"));
          } catch (_) {
            setError(res.status === 403 ? tr("Nemáte oprávnění k tomuto servisu.") : (bodyText || tr("Chyba při načítání dat týmu")));
          }
        } else {
          setError(normalizeError(err) || tr("Chyba při načítání dat týmu"));
        }
        setTeamMembers([]);
        setPendingInvites([]);
      } finally {
        if (!zruseno) setLoading(false);
      }
    };

    void loadTeamData();
    return () => { zruseno = true; };
  }, [activeServiceId, session?.access_token, rootOwnerId]);

  // Statistiky členů za zvolené období a poslední aktivita. Jen pro správce
  // a majitele; databáze to stejně ověří (statistiky_technici, RLS historie).
  const idClenu = useMemo(() => (teamMembers as any[]).map((m) => String(m.user_id)).filter(Boolean).sort().join(","), [teamMembers]);
  const smiStatistiky = smiVidetStatistikyTymu(services.find((x) => x.service_id === activeServiceId)?.role ?? null, isRootOwner);
  useEffect(() => {
    const client = supabase;
    if (!client || !activeServiceId || !smiStatistiky || !idClenu) {
      setStatistiky(null);
      setPosledniAktivita({});
      return;
    }
    let zruseno = false;
    setStatistiky(null);
    setStatistikyChyba(null);
    setStatistikyOdmitnuty(false);
    nactiStatistikyTymu(client as any, activeServiceId, obdobi)
      .then((s) => { if (!zruseno) setStatistiky(s); })
      .catch((err) => {
        if (zruseno) return;
        console.warn("[TeamSettings] statistiky týmu", err);
        if ((err as { code?: string } | null)?.code === "42501") { setStatistikyOdmitnuty(true); return; }
        setStatistiky({ podleClena: {}, celkem: { prijato: 0, dokonceno: 0, odpracovanoHodin: 0 } });
        setStatistikyChyba(normalizeError(err));
      });
    nactiPosledniAktivitu(client as any, activeServiceId, idClenu.split(","))
      .then((m) => { if (!zruseno) setPosledniAktivita(m); })
      .catch(() => { if (!zruseno) setPosledniAktivita({}); });
    return () => { zruseno = true; };
  }, [activeServiceId, obdobi, smiStatistiky, idClenu]);

  // Set activeServiceId if null and services exist
  useEffect(() => {
    if (!activeServiceId && services.length > 0) {
      setActiveServiceId(services[0].service_id);
    }
  }, [activeServiceId, services, setActiveServiceId]);

  // Escape zavře otevřený dialog (pozvat / odebrat / změna role / oprávnění)
  useEffect(() => {
    const anyOpen = removeDialogOpen || roleChangeDialogOpen || capabilitiesDialogOpen;
    if (!anyOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (capabilitiesDialogOpen) setCapabilitiesDialogOpen(false);
      else if (roleChangeDialogOpen) setRoleChangeDialogOpen(false);
      else if (removeDialogOpen) {
        setRemoveDialogOpen(false);
        setRemoveUserId(null);
        setRemoveServiceId(null);
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [removeDialogOpen, roleChangeDialogOpen, capabilitiesDialogOpen]);


  const handleRemoveMember = async () => {
    if (!removeUserId || !removeServiceId || !session || !supabase) {
      return;
    }

    try {
      const accessToken = session.access_token;
      const { data, error } = await supabase.functions.invoke("team-remove-member", {
        body: {
          serviceId: removeServiceId,
          userId: removeUserId,
        },
        ...(accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {}),
      });

      if (error) {
        throw await chybaFunkce(error, tr("zkuste to prosím znovu"));
      }

      if (data?.error) {
        showToast(tr("Chyba při odebírání člena: {error}", { error: data.error }), "error");
        return;
      }

      showToast(tr("Člen odebrán"), "success");
      setRemoveDialogOpen(false);
      setRemoveUserId(null);
      setRemoveServiceId(null);

      // Včetně poboček a volných míst; dřív po změně role zmizely pobočky všech.
      await reloadPendingInvites();
    } catch (err: any) {
      console.error("[TeamSettings] Error removing member:", err);
      showToast(tr("Chyba při odebírání člena: {error}", { error: normalizeError(err) }), "error");
    }
  };

  const updateRole = async () => {
    if (!roleChangeUserId || !roleChangeNewRole || !roleChangeServiceId || !session || !supabase) {
      return;
    }

    try {
      const accessToken = session.access_token;
      const { data, error } = await supabase.functions.invoke("team-update-role", {
        body: {
          serviceId: roleChangeServiceId,
          userId: roleChangeUserId,
          role: roleChangeNewRole,
        },
        ...(accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {}),
      });

      if (error) {
        throw await chybaFunkce(error, tr("zkuste to prosím znovu"));
      }

      if (data?.error) {
        showToast(tr("Chyba při změně role: {error}", { error: data.error }), "error");
        return;
      }

      showToast(tr("Role změněna"), "success");
      setRoleChangeDialogOpen(false);
      setRoleChangeUserId(null);
      setRoleChangeNewRole(null);
      setRoleChangeServiceId(null);

      // Včetně poboček a volných míst; dřív po změně role zmizely pobočky všech.
      await reloadPendingInvites();
    } catch (err: any) {
      console.error("[TeamSettings] Error updating role:", err);
      showToast(tr("Chyba při změně role: {error}", { error: normalizeError(err) }), "error");
    }
  };

  const reloadPendingInvites = async () => {
    if (!activeServiceId || !supabase) return;

    try {
      const accessToken = session?.access_token;
      const { data: listData } = await supabase.functions.invoke("team-list", {
        body: { serviceId: activeServiceId },
        ...(accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {}),
      });
      if (listData && !listData.error) {
        let members = listData.members || [];
        // Stejné filtrování jako při prvním načtení – jinak by se po pozvání
        // v seznamu objevil majitel aplikace.
        if (rootOwnerId) members = members.filter((m: any) => m.user_id !== rootOwnerId);
        if (!isRootOwner) members = members.filter((m: any) => m.role !== "owner");
        setTeamMembers((prev: any[]) => {
          const pobocky = new Map(prev.map((m: any) => [m.user_id, m]));
          return members.map((m: any) => ({ ...m, branch_ids: pobocky.get(m.user_id)?.branch_ids ?? null, pobocky_nezname: pobocky.get(m.user_id)?.pobocky_nezname }));
        });
        setPendingInvites(listData.invites ?? []);
      }
      // Obsazená místa se změnila (pozvánka zabírá místo, zrušená ho uvolní).
      const { data: seatsRes } = await (supabase as any).rpc("service_seat_count", { p_service_id: activeServiceId });
      if (typeof seatsRes === "number") setObsazenoMist(seatsRes);
    } catch (err) {
      console.error("[TeamSettings] Error reloading team data:", err);
    }
  };

  /** Kdo pozvánku poslal – jméno z profilu, jinak e-mail. */
  const jmenaClenu = useMemo(() => {
    const m: Record<string, string> = {};
    for (const c of teamMembers as any[]) {
      const jmeno = memberProfiles[c.user_id]?.nickname?.trim() || c.email;
      if (c.user_id && jmeno) m[c.user_id] = jmeno;
    }
    return m;
  }, [teamMembers, memberProfiles]);

  const border = "1px solid var(--border)";
  const activeServiceName = services.find((s) => s.service_id === activeServiceId)?.service_name ?? tr("Bez názvu");

  // Click outside: close service dropdown (menu je v portalu, takže musíme kontrolovat i serviceDropdownMenuRef)
  useEffect(() => {
    if (!serviceDropdownOpen) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        serviceDropdownRef.current?.contains(target) ||
        serviceDropdownButtonRef.current?.contains(target) ||
        serviceDropdownMenuRef.current?.contains(target)
      ) return;
      setServiceDropdownOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [serviceDropdownOpen]);

  const mojeRole = services.find((s) => s.service_id === activeServiceId)?.role ?? null;
  const vidiStatistiky = smiVidetStatistikyTymu(mojeRole, isRootOwner) && !statistikyOdmitnuty;
  const mojeId = session?.user?.id ?? null;
  const plno = limitClenu != null && obsazenoMist != null && obsazenoMist >= limitClenu;
  const clenoveOnline = (teamMembers as any[]).filter((m) => onlineUserIds.has(m.user_id));
  const jmenoClena = (m: any): string => memberProfiles[m.user_id]?.nickname?.trim() || m.email || m.user_id;
  const pocetSpravcu = (teamMembers as any[]).filter((m) => m.role === "owner" || m.role === "admin").length;
  const pocetTechniku = teamMembers.length - pocetSpravcu;
  const popisObdobi = OBDOBI_TYMU.find((o) => o.value === obdobi)?.popis;
  const maxDokonceno = Math.max(1, ...Object.values(statistiky?.podleClena ?? {}).map((s) => s.dokonceno));
  const nejblizsiKonec = pendingInvites
    .map((p) => (p.expires_at ? new Date(p.expires_at).getTime() : NaN))
    .filter((t) => Number.isFinite(t) && t > Date.now())
    .sort((a, b) => a - b)[0];

  const otevritPovoleni = (member: any) => {
    const caps = (member.capabilities as Record<string, boolean>) || {};
    // Statistiky a pokladnu viděl dřív každý; chybějící klíč je proto „povoleno“.
    // Stejně to čte App.tsx i databázová kontrola.
    setCapabilitiesEdit(pravaClena(caps));
    setCapabilitiesMember({
      user_id: member.user_id,
      service_id: member.service_id,
      email: member.email ?? null,
      jmeno: jmenoClena(member),
      capabilities: caps,
    });
    setCapabilitiesDialogOpen(true);
  };

  return (
    <>
      {/* Kotvy data-tour patří průvodci „Tým a oprávnění“ (lib/pruvodci). */}
      {!loading && !error && teamMembers.length > 0 && (
        <div className="tym-souhrn" aria-label={tr("Přehled týmu")}>
          <div className="tym-dlazdice">
            <div className="tym-dlazdice__nazev">{tr("Členové")}</div>
            <div className="tym-dlazdice__cislo">{teamMembers.length}</div>
            <div className="tym-dlazdice__popis">
              {[pocetSpravcu ? trN(pocetSpravcu, "{n} administrátor", "{n} administrátoři", "{n} administrátorů") : null, pocetTechniku ? trN(pocetTechniku, "{n} člen", "{n} členové", "{n} členů") : null].filter(Boolean).join(" · ")}
            </div>
          </div>
          <div className="tym-dlazdice">
            <div className="tym-dlazdice__nazev">{tr("Právě online")}</div>
            <div className="tym-dlazdice__cislo">{clenoveOnline.length}</div>
            <div className="tym-dlazdice__popis" title={clenoveOnline.map(jmenoClena).join(", ")}>
              {clenoveOnline.length ? clenoveOnline.map(jmenoClena).join(", ") : tr("nikdo z týmu")}
            </div>
          </div>
          {vidiStatistiky && (
            <div className="tym-dlazdice">
              <div className="tym-dlazdice__nazev">{tr("Zakázky {obdobi}", { obdobi: popisObdobi ? trD(popisObdobi) : "" })}</div>
              <div className="tym-dlazdice__cislo">{statistiky ? statistiky.celkem.prijato : "…"}<small>{tr("přijato")}</small></div>
              <div className="tym-dlazdice__popis">{statistiky ? tr("{n} dokončeno", { n: statistiky.celkem.dokonceno }) : tr("načítám")}</div>
            </div>
          )}
          <div className="tym-dlazdice">
            <div className="tym-dlazdice__nazev">{tr("Čekající pozvánky")}</div>
            <div className="tym-dlazdice__cislo">{pendingInvites.length}</div>
            <div className="tym-dlazdice__popis">
              {pendingInvites.length === 0
                ? tr("žádná")
                : nejblizsiKonec
                  ? tr("nejbližší vyprší {datum}", { datum: datumText(new Date(nejblizsiKonec), { day: "numeric", month: "numeric", year: "numeric" }) })
                  : tr("čekají na přijetí")}
            </div>
          </div>
        </div>
      )}

      <Card data-tour="settings-team-clenove">
        {isRootOwner && services.length > 1 && (
          <div ref={serviceDropdownRef} style={{ marginBottom: 16, position: "relative" }}>
            <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "var(--muted)", marginBottom: 6 }}>{tr("Servis")}</label>
            <button
              ref={serviceDropdownButtonRef}
              type="button"
              className="ui-input"
              onClick={() => setServiceDropdownOpen((o) => !o)}
              style={{ width: "100%", maxWidth: 360, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}
            >
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{activeServiceName}</span>
              <ChevronDownIcon />
            </button>
            {serviceDropdownOpen && createPortal(
              <div
                ref={serviceDropdownMenuRef}
                style={{
                  position: "fixed",
                  top: serviceDropdownButtonRef.current
                    ? serviceDropdownButtonRef.current.getBoundingClientRect().bottom + 6
                    : 0,
                  left: serviceDropdownButtonRef.current
                    ? serviceDropdownButtonRef.current.getBoundingClientRect().left
                    : 0,
                  background: "var(--panel)",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius-md)",
                  boxShadow: "var(--shadow)",
                  zIndex: 10000,
                  minWidth: Math.min(360, serviceDropdownButtonRef.current?.offsetWidth ?? 360),
                  maxWidth: 360,
                  overflow: "hidden",
                }}
                onClick={(e) => e.stopPropagation()}
              >
                {services.map((s) => (
                  <MenuItem
                    layout="between"
                    selected={s.service_id === activeServiceId}
                    key={s.service_id}
                    onClick={() => {
                      setActiveServiceId(s.service_id);
                      setServiceDropdownOpen(false);
                    }}
                  >
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.service_name || tr("Bez názvu")}</span>
                    {s.service_id === activeServiceId && <CheckIcon size={14} />}
                  </MenuItem>
                ))}
              </div>,
              document.body
            )}
          </div>
        )}

        <div className="tym-hlavicka">
          <div>
            <div className="tym-hlavicka__nadpis">{tr("Členové týmu")}</div>
            <div className="tym-hlavicka__popis">
              {vidiStatistiky ? tr("Kdo v servisu pracuje, co smí a kolik toho udělal.") : tr("Kdo v servisu pracuje a co smí.")}
            </div>
          </div>
          <div className="tym-pozvat">
            <Button
              variant="primary"
              onClick={() => {
                if (plno) {
                  showToast(limitClenu === 1 ? tr("Tarif je pro jednoho člena. Další členy umí Business a vyšší.") : tr("Tarif je plný – další členy umí vyšší tarif."), "error");
                  return;
                }
                setInviteDialogOpen(true);
              }}
              aria-disabled={plno}
              data-tour="settings-team-pozvat"
              style={plno ? { opacity: 0.55 } : undefined}
            >
              {tr("Pozvat člena")}
            </Button>
            {limitClenu != null && obsazenoMist != null && (
              <>
                <div className={plno ? "tym-mista tym-mista--plno" : "tym-mista"}>
                  {plno
                    ? limitClenu === 1
                      ? tr("Tarif je pro jednoho člověka. Další členy umí Business a vyšší – změnit ho jde v Předplatném.")
                      : tr("Tarif je plný: {obsazeno} / {limit} členů (včetně čekajících pozvánek). Další členy umí vyšší tarif.", { obsazeno: obsazenoMist, limit: limitClenu })
                    : tr("{obsazeno} / {limit} míst obsazeno (včetně čekajících pozvánek)", { obsazeno: obsazenoMist, limit: limitClenu })}
                </div>
                <div className="tym-mista__ukazatel" aria-hidden="true">
                  <div style={{ width: `${Math.min(100, Math.round((obsazenoMist / Math.max(1, limitClenu)) * 100))}%` }} />
                </div>
              </>
            )}
          </div>
        </div>

        {vidiStatistiky && teamMembers.length > 0 && (
          <div style={{ marginBottom: 12 }}>
            <Segmented size="sm" ariaLabel={tr("Období statistik")} value={obdobi} onChange={setObdobi} options={OBDOBI_TYMU.map((o) => ({ value: o.value, label: trD(o.label) }))} />
          </div>
        )}

        {loading && <div style={{ color: "var(--muted)", fontSize: 13, marginBottom: 16 }}>{tr("Načítám...")}</div>}
        {error && <div style={{ color: "rgba(239,68,68,0.9)", fontSize: 13, marginBottom: 16 }}>{error}</div>}

        {!loading && !error && teamMembers.length === 0 && (
          <div style={{ color: "var(--muted)", fontSize: 13, marginBottom: 16 }}>
            {tr("Zatím tu jste jen vy. Kolegy přidáte tlačítkem „Pozvat člena“ – pozvánka se objeví níž, dokud ji nepřijmou.")}
          </div>
        )}
        {!loading && !error && teamMembers.length > 0 && (
          <div className="tym-tabulka" role="table" aria-label={tr("Členové týmu")}>
            <div className={vidiStatistiky ? "tym-radek tym-radek--hlavicka" : "tym-radek tym-radek--hlavicka tym-radek--bez-statistik"} role="row">
              <span role="columnheader">{tr("Člen")}</span>
              {vidiStatistiky && (
                <>
                  <span role="columnheader" style={{ textAlign: "right" }}>{tr("Přijal")}</span>
                  <span role="columnheader" style={{ textAlign: "right" }}>{tr("Dokončil")}</span>
                  <span role="columnheader" style={{ textAlign: "right" }}>{tr("Odpracováno")}</span>
                  <span role="columnheader">{tr("Naposledy", undefined, "činnost člena")}</span>
                </>
              )}
              <span role="columnheader" aria-label={tr("Akce")} />
            </div>
            {teamMembers.map((member: any) => {
              const profil = memberProfiles[member.user_id];
              const prezdivka = profil?.nickname?.trim() || null;
              const online = onlineUserIds.has(member.user_id);
              const jsemTo = member.user_id === mojeId;
              const stat = statistiky?.podleClena[member.user_id];
              const naposledy = posledniAktivita[member.user_id];
              const prava = member.role === "member" ? pocetPrav(member.capabilities) : null;
              return (
                <div
                  key={`${member.user_id}-${member.service_id}`}
                  className={vidiStatistiky ? "tym-radek" : "tym-radek tym-radek--bez-statistik"}
                  role="row"
                  data-clen={member.user_id}
                >
                  <div className="tym-clen" role="cell">
                    <div className="tym-avatar">
                      {profil?.avatarUrl ? (
                        <img
                          src={profil.avatarUrl}
                          alt=""
                          onError={(e) => {
                            const fallback = (e.target as HTMLImageElement).nextElementSibling as HTMLElement | null;
                            if (fallback) fallback.style.display = "grid";
                            (e.target as HTMLImageElement).style.display = "none";
                          }}
                        />
                      ) : null}
                      <div className="tym-avatar__pismeno" style={{ display: profil?.avatarUrl ? "none" : "grid" }}>
                        {(prezdivka || member.email || "?").charAt(0).toUpperCase()}
                      </div>
                      {online && <div className="tym-avatar__online" title={tr("Právě online")} />}
                    </div>
                    <div className="tym-clen__text">
                      <div className="tym-clen__radek">
                        <span className="tym-clen__jmeno">{prezdivka || member.email || member.user_id}</span>
                        <span className={`tym-role tym-role--${member.role}`}>{nazevRolePozvanky(member.role)}</span>
                        {jsemTo && <span className="tym-role tym-role--vy">{tr("Vy")}</span>}
                      </div>
                      {prezdivka && member.email && <div className="tym-clen__email">{member.email}</div>}
                      {hasBranches && (
                        <div className="tym-cipy">
                          <select
                            className={member.home_branch_id ? "tym-cip tym-cip--domov" : "tym-cip"}
                            aria-label={tr("Domovská pobočka")}
                            title={tr("Výchozí pobočka: co se členovi předvybere po přihlášení – filtr poboček a pobočka nové zakázky. Není to omezení, přepnout si může kdykoli.")}
                            value={member.home_branch_id ?? ""}
                            onChange={(e) => void changeHomeBranch(member, e.target.value || null)}
                          >
                            {/* „Výchozí:“ v textu volby, ať se na první pohled liší od „Přístup:“ vedle. */}
                            <option value="">{tr("Výchozí: všechny pobočky")}</option>
                            {(member.branch_ids ? branches.filter((b) => member.branch_ids.includes(b.id)) : branches).map((b) => (
                              <option key={b.id} value={b.id}>{tr("Výchozí: {name}", { name: b.name })}</option>
                            ))}
                          </select>
                          {member.role === "member" ? (
                            <button
                              type="button"
                              className="tym-cip"
                              data-branch-tlacitko="1"
                              aria-label={tr("Přístup k pobočkám")}
                              aria-expanded={branchMenuFor === member.user_id}
                              title={tr("Přístup: na které pobočky člen vůbec vidí. Zakázky, reklamace, faktury i sklady ostatních poboček se mu neukážou – hlídá to i databáze.")}
                              disabled={member.pobocky_nezname}
                              onClick={(e) => otevritBranchMenu(member.user_id, e.currentTarget)}
                            >
                              {tr("Přístup: {pobocky}", { pobocky: member.pobocky_nezname ? tr("nepodařilo se načíst") : member.branch_ids
                                ? (branches.filter((b) => member.branch_ids.includes(b.id)).map((b) => b.name).join(", ") || tr("žádnou pobočku"))
                                : tr("všechny pobočky") })} ▾
                            </button>
                          ) : (
                            <span className="tym-cip" style={{ cursor: "default" }} title={tr("Správce a majitel vidí vždy všechny pobočky.")}>{tr("Přístup: všechny pobočky")}</span>
                          )}
                          {branchMenuFor === member.user_id && branchMenuPos && createPortal(
                            <div data-branch-menu="1" role="group" aria-label={tr("Pobočky člena")} style={{ position: "fixed", left: branchMenuPos.left, top: branchMenuPos.top, bottom: branchMenuPos.bottom, zIndex: 10000, minWidth: 220, maxHeight: "60vh", overflowY: "auto", padding: 8, borderRadius: 10, border, background: "var(--panel)", boxShadow: "var(--shadow)", display: "grid", gap: 4 }}>
                              <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, padding: "4px 6px", cursor: "pointer" }}>
                                <input type="checkbox" checked={member.branch_ids == null} onChange={(e) => { if (e.target.checked) void changeMemberBranches(member, null); else void changeMemberBranches(member, member.home_branch_id ? [member.home_branch_id] : [branches[0]?.id].filter(Boolean)); }} />
                                {tr("Všechny pobočky")}
                              </label>
                              {branches.map((b) => {
                                const vybrane: string[] = member.branch_ids ?? branches.map((x) => x.id);
                                const zaskrtnuto = vybrane.includes(b.id);
                                return (
                                  <label key={b.id} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, padding: "4px 6px", cursor: "pointer", opacity: member.branch_ids == null ? 0.85 : 1 }}>
                                    <input
                                      type="checkbox"
                                      checked={zaskrtnuto}
                                      onChange={(e) => {
                                        const dalsi = e.target.checked ? [...new Set([...vybrane, b.id])] : vybrane.filter((id) => id !== b.id);
                                        if (dalsi.length === 0) { showToast(tr("Aspoň jedna pobočka musí zůstat."), "error"); return; }
                                        void changeMemberBranches(member, dalsi);
                                      }}
                                    />
                                    {b.name}
                                  </label>
                                );
                              })}
                            </div>,
                            document.body,
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {vidiStatistiky && (
                    <>
                      <div className="tym-cislo" role="cell">
                        <span className="tym-cislo__popisek">{tr("Přijal")}</span>
                        {statistiky ? (stat?.prijato ?? 0) : "…"}
                      </div>
                      <div className="tym-cislo" role="cell">
                        <span className="tym-cislo__popisek">{tr("Dokončil")}</span>
                        {statistiky ? (stat?.dokonceno ?? 0) : "…"}
                        {statistiky && (
                          <div className="tym-cislo__pruh" aria-hidden="true">
                            <div style={{ width: `${Math.round(((stat?.dokonceno ?? 0) / maxDokonceno) * 100)}%` }} />
                          </div>
                        )}
                      </div>
                      <div className="tym-cislo" role="cell">
                        <span className="tym-cislo__popisek">{tr("Odpracováno")}</span>
                        {statistiky ? formatHodiny(stat?.odpracovanoHodin ?? 0) : "…"}
                      </div>
                      <div className="tym-naposledy" role="cell">
                        <span className="tym-cislo__popisek">{tr("Naposledy", undefined, "činnost člena")}</span>
                        {online ? <Pill color="var(--success-text, #067647)" dot>{tr("online")}</Pill> : formatNaposledy(naposledy)}
                      </div>
                    </>
                  )}

                  <div className="tym-akce" role="cell">
                    {member.role === "member" && prava && (
                      <Button size="sm" onClick={() => otevritPovoleni(member)} aria-label={tr("Oprávnění")} title={tr("Zapnuto {zapnuto} z {celkem} oprávnění", { zapnuto: prava.zapnuto, celkem: prava.celkem })}>
                        {tr("Oprávnění")}<span className="tym-akce__pocet">{prava.zapnuto}/{prava.celkem}</span>
                      </Button>
                    )}
                    {member.role !== "member" && <span className="tym-akce__poznamka">{member.role === "owner" ? tr("Smí vše") : tr("Administrátor smí vše")}</span>}
                    {member.role !== "owner" && !jsemTo && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={tr("Další akce: {jmeno}", { jmeno: jmenoClena(member) })}
                        aria-haspopup="menu"
                        aria-expanded={menuClena?.userId === member.user_id}
                        onClick={(e) => otevritMenuClena(member, e.currentTarget)}
                      >
                        ⋯
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {vidiStatistiky && teamMembers.length > 0 && (
          <div className="tym-poznamka">
            {tr("Přijal = založené zakázky, Dokončil = kdo zakázku naposledy přepnul do hotového stavu (bez storna), Odpracováno = stopky, Naposledy = poslední změna v zakázkách. Čísla vidí jen vlastník a administrátoři a jsou stejná jako ve Statistikách → Členové.")}
          </div>
        )}
        {vidiStatistiky && statistikyChyba && (
          <div className="tym-poznamka">{tr("Statistiky se nepodařilo načíst: {chyba}", { chyba: statistikyChyba })}</div>
        )}
      </Card>

      {menuClena && createPortal(
        <div
          className="tym-menu"
          role="menu"
          data-menu-clena="1"
          style={{ left: menuClena.left, top: menuClena.top, bottom: menuClena.bottom }}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const m = menuClena.member;
              setMenuClena(null);
              setRoleChangeUserId(m.user_id);
              setRoleChangeNewRole(m.role === "admin" ? "member" : "admin");
              setRoleChangeServiceId(m.service_id);
              setRoleChangeDialogOpen(true);
            }}
          >
            {menuClena.member.role === "admin" ? tr("Změnit na člena") : tr("Povýšit na administrátora")}
          </button>
          <hr />
          <button
            type="button"
            role="menuitem"
            className="tym-menu__nebezpecne"
            onClick={() => {
              const m = menuClena.member;
              setMenuClena(null);
              setRemoveUserId(m.user_id);
              setRemoveServiceId(m.service_id);
              setRemoveDialogOpen(true);
            }}
          >
            {tr("Odebrat z týmu")}
          </button>
        </div>,
        document.body,
      )}

      {activeServiceId && (
        <PozvankyTymu
          serviceId={activeServiceId}
          pozvanky={pendingInvites}
          jmenaClenu={jmenaClenu}
          onZmena={() => void reloadPendingInvites()}
        />
      )}

      <Card data-tour="settings-team-pridelovani" style={{ marginTop: 16 }}>
        <div className="tym-hlavicka__nadpis" style={{ marginBottom: 4 }}>{tr("Nastavení týmu")}</div>
        <SettingRows>
          <SettingRow
            clickable
            label={tr("Přidělování zakázek technikům")}
            description={tr("V detailu zakázky karta Technik („Přidělit mně“), v seznamu skupina Moje a jméno technika na kartě. Servis s jedním technikem to nepotřebuje.")}
            control={<input type="checkbox" checked={pridelovaniTechnika} disabled={pridelovaniNacteno !== activeServiceId} onChange={(e) => { void ulozPridelovani(e.target.checked); }} />}
          />
        </SettingRows>
      </Card>

      {inviteDialogOpen && activeServiceId && (
        <DialogPozvat
          serviceId={activeServiceId}
          nazevServisu={activeServiceName}
          onClose={() => setInviteDialogOpen(false)}
          onOdeslano={() => void reloadPendingInvites()}
        />
      )}

      {/* Dialog úpravy povolení (capabilities) u membera.
          Portál do body: <main> má transform, takže position: fixed uvnitř
          se počítalo od obsahu stránky, ne od okna – dialog se otevíral
          useknutý nahoře pod lištou pobočky. Hlavička a tlačítka zůstávají
          na místě, posouvá se jen seznam práv. */}
      {capabilitiesDialogOpen && capabilitiesMember && createPortal(
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.5)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 10000,
            padding: 16,
          }}
          onClick={() => {
            if (!capabilitiesSaving) {
              setCapabilitiesDialogOpen(false);
              setCapabilitiesMember(null);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="dialog-povoleni-nadpis"
            data-testid="dialog-povoleni"
            style={{
              background: "var(--panel)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius-md)",
              maxWidth: 460,
              width: "100%",
              maxHeight: "calc(100dvh - 32px)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              boxShadow: "var(--shadow)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ padding: "20px 24px 14px", borderBottom: "1px solid var(--border)", flexShrink: 0 }}>
              <div id="dialog-povoleni-nadpis" style={{ fontWeight: 900, fontSize: 18, marginBottom: 4, color: "var(--text)" }}>
                {tr("Oprávnění – {jmeno}", { jmeno: capabilitiesMember.jmeno })}
              </div>
              <div style={{ fontSize: 13, color: "var(--muted)" }}>
                {capabilitiesMember.jmeno !== capabilitiesMember.email && capabilitiesMember.email ? `${capabilitiesMember.email} · ` : ""}{tr("Zapnutá oprávnění platí v tomto servisu pro roli Člen. Administrátor smí vždy všechno.")}
              </div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 20, padding: "18px 24px", overflowY: "auto", flex: "1 1 auto", minHeight: 0, overscrollBehavior: "contain" }}>
              {/* bez-prekladu: klíče skupin z CAPABILITY_INFO, přeloží se až nadpis */}
              {(["Zakázky", "Zákazníci", "Nastavení", "Sklad a zařízení", "Statistiky", "Pokladna", "Fakturace"] as const).map((group) => {
                const keysInGroup = CAPABILITY_KEYS.filter((k) => k !== "branch_only" && CAPABILITY_INFO[k]?.group === group);
                if (keysInGroup.length === 0) return null;
                return (
                  <div key={group}>
                    <div
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        color: "var(--muted)",
                        textTransform: "uppercase",
                        letterSpacing: "0.05em",
                        marginBottom: 10,
                      }}
                    >
                      {trD(group)}
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {keysInGroup.map((key) => {
                        const info = CAPABILITY_INFO[key];
                        const podporovano = serverZnaPravo(key);
                        return (
                          <label
                            key={key}
                            style={{
                              display: "flex",
                              alignItems: "flex-start",
                              gap: 12,
                              cursor: "pointer",
                              padding: "12px 14px",
                              borderRadius: 10,
                              border: "1px solid var(--border)",
                              background: capabilitiesEdit[key] ? "var(--accent-soft)" : "var(--bg)",
                              transition: "background 0.15s, border-color 0.15s",
                            }}
                            onMouseEnter={(e) => {
                              if (!capabilitiesEdit[key]) {
                                e.currentTarget.style.background = "var(--panel)";
                                e.currentTarget.style.borderColor = "var(--accent)";
                              }
                            }}
                            onMouseLeave={(e) => {
                              if (!capabilitiesEdit[key]) {
                                e.currentTarget.style.background = "var(--bg)";
                                e.currentTarget.style.borderColor = "var(--border)";
                              }
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={capabilitiesEdit[key] === true}
                              disabled={!podporovano}
                              onChange={(e) => {
                                setCapabilitiesEdit((prev) => ({ ...prev, [key]: e.target.checked }));
                              }}
                              style={{ marginTop: 2, flexShrink: 0 }}
                            />
                            <div style={{ flex: 1, minWidth: 0, opacity: podporovano ? 1 : 0.85 }}>
                              <div style={{ fontWeight: 600, fontSize: 13, color: "var(--text)", marginBottom: 2 }}>
                                {info ? trD(info.label) : key}
                              </div>
                              <div style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.4 }}>
                                {info ? trD(info.description) : ""}
                              </div>
                              {!podporovano && (
                                <div style={{ fontSize: 12, color: "var(--warning-text, #b45309)", marginTop: 4 }}>
                                  {tr("Databáze tohle právo ještě nezná – je potřeba nasadit poslední migrace. Do té doby se neukládá.")}
                                </div>
                              )}
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", alignItems: "center", padding: "14px 24px", borderTop: "1px solid var(--border)", flexShrink: 0 }}>
              <span style={{ marginRight: "auto", fontSize: 12, color: "var(--muted)" }}>
                {tr("{pocet} z {celkem} zapnuto", { pocet: NABIZENA_PRAVA.filter((k) => capabilitiesEdit[k]).length, celkem: NABIZENA_PRAVA.length })}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (!capabilitiesSaving) {
                    setCapabilitiesDialogOpen(false);
                    setCapabilitiesMember(null);
                  }
                }}
                style={{
                  padding: "8px 16px",
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  background: "var(--panel)",
                  color: "var(--text)",
                  fontWeight: 600,
                  cursor: capabilitiesSaving ? "not-allowed" : "pointer",
                }}
              >
                {tr("Zrušit")}
              </button>
              <button
                type="button"
                disabled={capabilitiesSaving}
                onClick={async () => {
                  if (!supabase || !capabilitiesMember || !session) return;
                  setCapabilitiesSaving(true);
                  // Právo, které databáze nezná, by shodilo celý zápis – neposílá se.
                  const kOdeslani: Record<string, boolean> = {};
                  for (const [k, v] of Object.entries(capabilitiesEdit)) {
                    if (serverZnaPravo(k)) kOdeslani[k] = v;
                  }
                  try {
                    if (isRootOwner) {
                      const { data: sessionData } = await supabase.auth.getSession();
                      const token = sessionData?.session?.access_token;
                      const { data, error: fnError } = await supabase.functions.invoke("team-set-capabilities", {
                        body: {
                          serviceId: capabilitiesMember.service_id,
                          userId: capabilitiesMember.user_id,
                          capabilities: kOdeslani,
                        },
                        ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
                      });
                      if (fnError) throw await chybaFunkce(fnError, tr("Oprávnění se nepodařilo uložit."));
                      if (data?.error) throw new Error(data.error);
                    } else {
                      const { error: rpcError } = await (supabase as any).rpc("set_member_capabilities", {
                        p_service_id: capabilitiesMember.service_id,
                        p_user_id: capabilitiesMember.user_id,
                        p_capabilities: kOdeslani,
                      });
                      if (rpcError) throw rpcError;
                    }
                    showToast(tr("Oprávnění uložena"), "success");
                    setCapabilitiesDialogOpen(false);
                    setCapabilitiesMember(null);
                    setTeamMembers((prev) =>
                      prev.map((m) =>
                        m.user_id === capabilitiesMember.user_id && m.service_id === capabilitiesMember.service_id
                          ? { ...m, capabilities: { ...(m.capabilities as Record<string, boolean> | null ?? {}), ...kOdeslani } }
                          : m
                      )
                    );
                  } catch (err) {
                    showToast(normalizeError(err) || tr("Chyba při ukládání povolení"), "error");
                  } finally {
                    setCapabilitiesSaving(false);
                  }
                }}
                style={{
                  padding: "8px 16px",
                  borderRadius: 8,
                  border: "none",
                  background: "var(--accent)",
                  color: "var(--accent-fg)",
                  fontWeight: 600,
                  cursor: capabilitiesSaving ? "not-allowed" : "pointer",
                }}
              >
                {capabilitiesSaving ? tr("Ukládám…") : tr("Uložit")}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      <ConfirmDialog
        open={removeDialogOpen}
        title={tr("Odebrat člena")}
        message={tr("Opravdu chcete odebrat tohoto člena z týmu?")}
        confirmLabel={tr("Odebrat")}
        cancelLabel={tr("Zrušit")}
        variant="danger"
        onConfirm={handleRemoveMember}
        onCancel={() => {
          setRemoveDialogOpen(false);
          setRemoveUserId(null);
          setRemoveServiceId(null);
        }}
      />

      <ConfirmDialog
        open={roleChangeDialogOpen}
        title={tr("Změnit roli?")}
        message={roleChangeNewRole === "admin" ? tr("Opravdu chcete změnit roli na admin?") : tr("Opravdu chcete změnit roli na člen?")}
        confirmLabel={tr("Změnit")}
        cancelLabel={tr("Zrušit")}
        variant="default"
        onConfirm={updateRole}
        onCancel={() => {
          setRoleChangeDialogOpen(false);
          setRoleChangeUserId(null);
          setRoleChangeNewRole(null);
          setRoleChangeServiceId(null);
        }}
      />
    </>
  );
}



