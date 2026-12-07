-- Owner Audit Trail: zápis administrativních akcí profilu servisu (proud B).
--
-- PROČ: Profil a správa servisu (src/admin/servis/, proud B) mění nároky,
--   předplatné, tým, integrace a servis přes existující edge funkce a RPC. Po každé
--   úspěšné akci volá zapisAudit({ serviceId, typ, pred, po, duvod }) – fire-and-forget,
--   chyba auditu nesmí akci zablokovat. Tahle migrace dává té funkci cíl v
--   owner_audit (20261221100000), aby nevznikla druhá auditní tabulka.
--
-- CO:
--   owner_audit_zapis(p_service_id uuid, p_typ text, p_pred jsonb, p_po jsonb,
--                     p_duvod text default null, p_klic text default null) returns bigint
--     – přetížení vnitřní owner_audit_zapis (ta má 11 parametrů a klient ji volat
--       nesmí). Volá jen majitel aplikace (je_root_owner(), jinak 42501).
--     – p_typ = '<oblast>.<akce>', oblast jen z whitelistu
--       narok | predplatne | tym | integrace | servis (CRM záznamy si klient
--       podvrhnout nemůže – ty píšou jen CRM funkce). Uloží se jako entita = oblast,
--       akce = akce (např. narok.grant → entita 'narok', akce 'grant').
--     – pred/po se ukládají bez tajemství (rekurzivně, viz níže), nejvýš 20 kB.
--     – p_klic: volitelný idempotentní klíč (stejný klíč = zapíše se jednou).
--     – Takové záznamy nejsou vratitelné (vratitelne = false): vrácení správních
--       akcí by obešlo edge funkce, které je provádějí.
--   _owner_audit_bez_tajemstvi(jsonb) – nově rekurzivně (vnořené objekty i pole).
--
-- OPRÁVNĚNÍ: execute jen authenticated (uvnitř kontrola je_root_owner()), anon ani
--   public nic. Tabulka owner_audit se nemění (RLS: čte jen root, nikdo needituje).
--
-- ZÁVISLOSTI: 20261221100000_owner_audit.sql, public.je_root_owner().
--
-- ROLLBACK:
--   drop function if exists public.owner_audit_zapis(uuid, text, jsonb, jsonb, text, text);
--   (_owner_audit_bez_tajemstvi lze ponechat – rekurzivní verze je přísnější.)

create or replace function public._owner_audit_bez_tajemstvi(p jsonb)
returns jsonb language plpgsql immutable set search_path = public as $$
begin
  if p is null then return null; end if;
  if jsonb_typeof(p) = 'object' then
    return coalesce((select jsonb_object_agg(k, public._owner_audit_bez_tajemstvi(v)) from jsonb_each(p) as e(k, v)
                      where k !~* '(token|secret|heslo|password|passwd|api_?key|apikey|credential|privat|private_key|pin)'), '{}'::jsonb);
  elsif jsonb_typeof(p) = 'array' then
    return coalesce((select jsonb_agg(public._owner_audit_bez_tajemstvi(v) order by i) from jsonb_array_elements(p) with ordinality as a(v, i)), '[]'::jsonb);
  end if;
  return p;
end $$;
revoke all on function public._owner_audit_bez_tajemstvi(jsonb) from public, anon, authenticated;

create or replace function public.owner_audit_zapis(
  p_service_id uuid, p_typ text, p_pred jsonb, p_po jsonb, p_duvod text default null, p_klic text default null)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_oblast text;
  v_akce text;
  v_id bigint;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if p_typ is null or p_typ !~ '^[a-z_]{2,40}\.[a-z_]{2,40}$' then
    raise exception 'Neplatný typ události auditu.' using errcode = '22023';
  end if;
  v_oblast := split_part(p_typ, '.', 1);
  v_akce := split_part(p_typ, '.', 2);
  if v_oblast not in ('narok', 'predplatne', 'tym', 'integrace', 'servis') then
    raise exception 'Typ události % sem nepatří.', p_typ using errcode = '22023';
  end if;
  if coalesce(length(p_pred::text), 0) > 20000 or coalesce(length(p_po::text), 0) > 20000 then
    raise exception 'Záznam auditu je příliš velký.' using errcode = '22023';
  end if;
  if p_klic is not null then
    select id into v_id from public.owner_audit where klic = p_klic;
    if found then return v_id; end if;
  end if;
  return public.owner_audit_zapis(p_service_id, null::uuid, v_oblast, null::text, v_akce, p_pred, p_po,
                                  left(p_duvod, 1000), p_klic, false, null::bigint);
end $$;
revoke all on function public.owner_audit_zapis(uuid, text, jsonb, jsonb, text, text) from public, anon;
grant execute on function public.owner_audit_zapis(uuid, text, jsonb, jsonb, text, text) to authenticated;
