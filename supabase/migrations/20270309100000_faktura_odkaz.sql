-- Odkaz na fakturu pro zákazníka (posílá se v SMS na kliknutí obsluhy).
--
-- Zákazník otevře appjobi.com/z/f/#<token> bez přihlášení a stáhne si PDF.
-- V databázi je jen otisk tokenu; samotný token vrátí faktura_odkaz_vytvor
-- jednou a dál zůstává jen v odeslané SMS. Odkaz platí 90 dní, jde zrušit
-- a koncept ani smazaná faktura se přes něj neukáže (hlídá faktura_odkaz_otevri
-- při každém otevření). Migrace žádná data nemění.

create table if not exists public.faktura_odkazy (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  token_otisk text not null unique check (token_otisk ~ '^[0-9a-f]{64}$'),
  plati_do timestamptz not null,
  zruseno_at timestamptz,
  otevreno_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists faktura_odkazy_invoice_idx on public.faktura_odkazy (invoice_id);
create index if not exists faktura_odkazy_service_idx on public.faktura_odkazy (service_id, plati_do);

alter table public.faktura_odkazy enable row level security;
revoke all on public.faktura_odkazy from public, anon, authenticated;
grant all on public.faktura_odkazy to service_role;

comment on table public.faktura_odkazy is
  'Odkazy na fakturu pro zákazníka: jen otisk tokenu. Přístup jen přes faktura_odkaz_* a edge funkci faktura-odkaz.';

-- Faktura, kterou přihlášený vidí (člen servisu, jeho pobočka). Cizí a neexistující vypadají stejně.
create or replace function public._faktura_odkaz_faktura(p_invoice_id uuid)
returns public.invoices
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_inv public.invoices;
begin
  if auth.uid() is null then
    raise exception 'Nejste přihlášeni.' using errcode = '42501';
  end if;
  select i.* into v_inv from public.invoices i
   where i.id = p_invoice_id and i.deleted_at is null
     and exists (select 1 from public.service_memberships m where m.service_id = i.service_id and m.user_id = auth.uid());
  if not found or not public.pobocka_povolena(v_inv.service_id, v_inv.branch_id) then
    raise exception 'Faktura nenalezena.' using errcode = 'P0002';
  end if;
  return v_inv;
end $$;

create or replace function public.faktura_odkaz_vytvor(p_invoice_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_inv public.invoices := public._faktura_odkaz_faktura(p_invoice_id);
  v_token text := encode(gen_random_bytes(16), 'hex');
  v_do timestamptz := now() + interval '90 days';
begin
  if not public.servis_smi_pracovat(v_inv.service_id) then
    raise exception 'Servis je teď jen pro čtení, odkaz na fakturu poslat nejde.' using errcode = '42501';
  end if;
  if not public.has_entitlement(v_inv.service_id, 'invoices') then
    raise exception 'Modul Faktury není pro tento servis aktivní.' using errcode = '42501';
  end if;
  if v_inv.status = 'draft' then
    raise exception 'Koncept zákazníkovi poslat nejde – nejdřív fakturu vystavte.' using errcode = '22023';
  end if;
  if v_inv.status = 'cancelled' then
    raise exception 'Stornovanou fakturu zákazníkovi poslat nejde.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('faktura_odkaz:' || p_invoice_id::text, 0));
  delete from public.faktura_odkazy where service_id = v_inv.service_id and plati_do < now() - interval '30 days';
  -- Nejvýš pět platných odkazů na fakturu: s novým přestane platit nejstarší.
  update public.faktura_odkazy set zruseno_at = now()
   where id in (
     select o.id from public.faktura_odkazy o
      where o.invoice_id = p_invoice_id and o.zruseno_at is null and o.plati_do > now()
      order by o.created_at desc, o.id offset 4);

  insert into public.faktura_odkazy (service_id, invoice_id, token_otisk, plati_do, created_by)
  values (v_inv.service_id, p_invoice_id, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), v_do, auth.uid());
  return jsonb_build_object('token', v_token, 'plati_do', v_do);
end $$;

create or replace function public.faktura_odkaz_stav(p_invoice_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_inv public.invoices := public._faktura_odkaz_faktura(p_invoice_id);
begin
  return (
    select jsonb_build_object('platnych', count(*), 'plati_do', max(o.plati_do), 'otevreno_at', max(o.otevreno_at))
      from public.faktura_odkazy o
     where o.invoice_id = v_inv.id and o.zruseno_at is null and o.plati_do > now());
end $$;

-- Zrušení funguje i v servisu jen pro čtení: přístup zákazníka jde odebrat vždy.
create or replace function public.faktura_odkaz_zrus(p_invoice_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv public.invoices := public._faktura_odkaz_faktura(p_invoice_id);
  v_pocet integer;
begin
  update public.faktura_odkazy set zruseno_at = now()
   where invoice_id = v_inv.id and zruseno_at is null and plati_do > now();
  get diagnostics v_pocet = row_count;
  if v_pocet > 0 then
    insert into public.invoice_events (invoice_id, type, payload, created_by)
    values (v_inv.id, 'link_revoked', jsonb_build_object('pocet', v_pocet), auth.uid());
  end if;
  return v_pocet;
end $$;

-- Otevření zákazníkem: volá jen edge funkce. Neznámý, prošlý, zrušený odkaz,
-- koncept i smazaná faktura = stejně prázdný výsledek.
create or replace function public.faktura_odkaz_otevri(p_token text)
returns table (invoice_id uuid, service_id uuid)
language sql
volatile
security definer
set search_path = public
as $$
  update public.faktura_odkazy o set otevreno_at = now()
    from public.invoices i
   where o.token_otisk = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
     and o.zruseno_at is null and o.plati_do > now()
     and i.id = o.invoice_id and i.service_id = o.service_id
     and i.deleted_at is null and i.status <> 'draft'
  returning o.invoice_id, o.service_id;
$$;

revoke all on function public._faktura_odkaz_faktura(uuid) from public, anon, authenticated;
revoke all on function public.faktura_odkaz_vytvor(uuid), public.faktura_odkaz_stav(uuid), public.faktura_odkaz_zrus(uuid) from public, anon;
grant execute on function public.faktura_odkaz_vytvor(uuid), public.faktura_odkaz_stav(uuid), public.faktura_odkaz_zrus(uuid) to authenticated, service_role;
revoke all on function public.faktura_odkaz_otevri(text) from public, anon, authenticated;
grant execute on function public.faktura_odkaz_otevri(text) to service_role;
