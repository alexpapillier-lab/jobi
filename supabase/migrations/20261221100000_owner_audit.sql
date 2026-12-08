-- Owner 2.0, etapa 5 – Owner Audit Trail (jen majitel aplikace)
-- ============================================================================
--
-- PROČ: Zadání etapy 5 (bod 8) chce jednu auditní stopu administrativních změn
-- v Owneru: kdo, kdy, u kterého servisu, jaký typ změny, bezpečné původní a nové
-- hodnoty a důvod. Dosavadní audity jsou po oblastech (platby_audit,
-- naklady_audit, jobi_fakturace_audit, sms_owner_audit) a zůstávají – časová osa
-- zákazníka je čte přímo, nic se nekopíruje.
--
-- CO:
--   owner_audit                – auditní záznamy (jen INSERT, nikdy UPDATE/DELETE)
--   owner_audit_zapis(…)       – jediná cesta zápisu; volají ji security definer
--                                funkce (CRM v 20261221110000, později další proudy).
--                                Klient ji spustit nesmí.
--   _owner_audit_bez_tajemstvi – z jsonb odstraní klíče, které vypadají jako
--                                tajemství (token, heslo, secret, api klíč…)
--
-- ZÁSADY:
--   * Root čte, nikdo needituje ani nemaže: RLS jen SELECT pro je_root_owner(),
--     authenticated/anon nemají INSERT/UPDATE/DELETE, triggery navíc odmítnou
--     UPDATE, DELETE i TRUNCATE (i kdyby někdo omylem přidal grant).
--   * service_id bez cizího klíče: záznam přežije smazání servisu (audit nesmí
--     zmizet s daty). Osobní údaje (kontaktní osoby, text poznámek) se do auditu
--     neukládají – jen názvy změněných polí.
--   * klic = idempotentní klíč operace (unikát): stejný klíč = stejná operace,
--     opakované odeslání nic nezdvojí.
--   * Vrácení změny: jen záznamy s vratitelne = true (CRM pole); vrácení je nový
--     záznam s vraci_id, původní záznam se nemění.
--
-- ROLLBACK (auditní záznamy se ztratí – před rollbackem export):
--   drop function if exists public.owner_audit_zapis(uuid, uuid, text, text, text, jsonb, jsonb, text, text, boolean, bigint);
--   drop table if exists public.owner_audit cascade;
--   drop function if exists public._owner_audit_jen_zapis(), public._owner_audit_bez_tajemstvi(jsonb);

create table if not exists public.owner_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kdo uuid,
  kdo_email text,
  -- Bez FK: audit přežije smazání servisu i zájemce.
  service_id uuid,
  zajemce_id uuid,
  entita text not null check (entita ~ '^[a-z_]{2,40}$'),
  entita_id text check (entita_id is null or length(entita_id) <= 100),
  akce text not null check (akce ~ '^[a-z_]{2,40}$'),
  puvodni jsonb,
  nove jsonb,
  duvod text check (duvod is null or length(duvod) <= 1000),
  klic text unique check (klic is null or length(klic) between 8 and 100),
  vratitelne boolean not null default false,
  -- Tento záznam vrací změnu ze záznamu vraci_id.
  vraci_id bigint references public.owner_audit(id)
);
comment on table public.owner_audit is 'Owner Audit Trail – administrativní změny v Owneru. Jen zápis přes owner_audit_zapis, čte jen majitel aplikace, needituje ani nemaže nikdo.';
create index if not exists owner_audit_at on public.owner_audit (at desc);
create index if not exists owner_audit_servis on public.owner_audit (service_id, at desc) where service_id is not null;
create index if not exists owner_audit_zajemce on public.owner_audit (zajemce_id, at desc) where zajemce_id is not null;
create unique index if not exists owner_audit_vraceni on public.owner_audit (vraci_id) where vraci_id is not null;

-- ── Ochrana: jen zápis ─────────────────────────────────────────────────────
create or replace function public._owner_audit_jen_zapis()
returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'Owner audit nelze upravit ani smazat.' using errcode = '42501';
end $$;
drop trigger if exists owner_audit_jen_zapis on public.owner_audit;
create trigger owner_audit_jen_zapis before update or delete on public.owner_audit for each row execute function public._owner_audit_jen_zapis();
drop trigger if exists owner_audit_bez_truncate on public.owner_audit;
create trigger owner_audit_bez_truncate before truncate on public.owner_audit for each statement execute function public._owner_audit_jen_zapis();

alter table public.owner_audit enable row level security;
drop policy if exists owner_audit_root on public.owner_audit;
create policy owner_audit_root on public.owner_audit for select to authenticated using (public.je_root_owner());
revoke all on public.owner_audit from anon, authenticated, public;
grant select on public.owner_audit to authenticated;

-- ── Odstranění tajemství z hodnot ──────────────────────────────────────────
create or replace function public._owner_audit_bez_tajemstvi(p jsonb)
returns jsonb language sql immutable set search_path = public as $$
  select case when p is null or jsonb_typeof(p) <> 'object' then p else
    coalesce((select jsonb_object_agg(k, v) from jsonb_each(p) as e(k, v)
               where k !~* '(token|secret|heslo|password|passwd|api_?key|apikey|credential|privat|private_key|pin)'), '{}'::jsonb)
  end
$$;

-- ── Jediná cesta zápisu ────────────────────────────────────────────────────
create or replace function public.owner_audit_zapis(
  p_service_id uuid, p_zajemce_id uuid, p_entita text, p_entita_id text, p_akce text,
  p_puvodni jsonb, p_nove jsonb, p_duvod text, p_klic text,
  p_vratitelne boolean default false, p_vraci_id bigint default null)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare v_id bigint;
begin
  insert into public.owner_audit (kdo, kdo_email, service_id, zajemce_id, entita, entita_id, akce, puvodni, nove, duvod, klic, vratitelne, vraci_id)
  values (auth.uid(), nullif(auth.jwt() ->> 'email', ''), p_service_id, p_zajemce_id, p_entita, p_entita_id, p_akce,
          public._owner_audit_bez_tajemstvi(p_puvodni), public._owner_audit_bez_tajemstvi(p_nove),
          nullif(btrim(p_duvod), ''), p_klic, coalesce(p_vratitelne, false), p_vraci_id)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.owner_audit_zapis(uuid, uuid, text, text, text, jsonb, jsonb, text, text, boolean, bigint) from public, anon, authenticated;
revoke all on function public._owner_audit_bez_tajemstvi(jsonb) from public, anon, authenticated;
revoke all on function public._owner_audit_jen_zapis() from public, anon, authenticated;
