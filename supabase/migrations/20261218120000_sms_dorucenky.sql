-- Doručenky SMS: stav odchozí zprávy podle Twilia (queued → sent → delivered /
-- undelivered / failed).
--
-- Dřív se do sms_messages.status uložila jen první odpověď Twilia (vždy
-- „queued“) a nic ji neměnilo. Teď se při odeslání předává StatusCallback na
-- edge funkci sms-status, která volá sms_dorucenka().
--
-- Pravidla:
--   * stav jde jen DOPŘEDU (sms_stav_poradi): pozdě doručené „sent“ nepřepíše
--     „delivered“; konečné stavy (delivered/undelivered/failed/canceled) se
--     mezi sebou nepřepisují. Opakovaný webhook nic nezmění (idempotence);
--   * doručenka může předběhnout zápis zprávy (sms-send zapisuje řádek až po
--     odpovědi Twilia). Pak se odloží do sms_dorucenky_cekajici a převezme ji
--     trigger při insertu. Souběh obou cest řeší zámek na twilio_sid
--     (pg_advisory_xact_lock) – jedna z nich vždy vidí výsledek druhé.
--
-- Pořadí stavů je i v supabase/functions/_shared/smsDorucenky.ts (PORADI_STAVU);
-- shodu hlídá src/lib/smsDorucenky.test.ts. Test: supabase/tests/sms_dorucenky.sql.
--
-- Nasazení: migrace samostatně PŘED webem (web čte sloupec chyba_kod) a před
-- funkcí sms-status. Bez migrace funkce vrací 500 a stav zůstane jako dřív.

set local lock_timeout = '3s';

-- ── Sloupce ──────────────────────────────────────────────────────────────
alter table public.sms_messages
  add column if not exists chyba_kod text,
  add column if not exists status_zmenen_at timestamptz;

comment on column public.sms_messages.status is
  'Stav odchozí SMS podle Twilia (queued, sent, delivered, undelivered, failed…). Mění ho jen sms_dorucenka(), a jen dopředu.';
comment on column public.sms_messages.chyba_kod is
  'Twilio ErrorCode z doručenky (např. 30003 = nedostupný telefon). Vysvětlení v aplikaci: smsDorucenky.ts.';
comment on column public.sms_messages.status_zmenen_at is
  'Kdy naposledy přišla doručenka, která změnila stav.';

-- ── Pořadí stavů ────────────────────────────────────────────────────────
create or replace function public.sms_stav_poradi(p_status text)
returns int
language sql
immutable
set search_path = public
as $$
  select case lower(trim(coalesce(p_status, '')))
    when 'accepted'    then 1
    when 'scheduled'   then 1
    when 'queued'      then 2
    when 'sending'     then 3
    when 'sent'        then 4
    when 'delivered'   then 5
    when 'undelivered' then 5
    when 'failed'      then 5
    when 'canceled'    then 5
    when 'read'        then 6
    else 0
  end
$$;

-- ── Odložené doručenky (předběhly zápis zprávy) ─────────────────────────
-- Technická tabulka jen pro server: bez service_id, bez politik, bez práv
-- pro anon/authenticated.
create table if not exists public.sms_dorucenky_cekajici (
  twilio_sid text primary key,
  status text not null,
  chyba_kod text,
  prijato_at timestamptz not null default now()
);
alter table public.sms_dorucenky_cekajici enable row level security;
revoke all on table public.sms_dorucenky_cekajici from public, anon, authenticated;
create index if not exists idx_sms_dorucenky_cekajici_prijato on public.sms_dorucenky_cekajici (prijato_at);

-- ── Zápis doručenky (volá edge funkce sms-status pod service_role) ──────
create or replace function public.sms_dorucenka(p_sid text, p_status text, p_chyba_kod text default null)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text := lower(trim(coalesce(p_status, '')));
  v_kod text := nullif(trim(coalesce(p_chyba_kod, '')), '');
  v_id uuid;
  v_dosavadni text;
begin
  if coalesce(trim(p_sid), '') = '' or public.sms_stav_poradi(v_status) = 0 then
    return 'ignorovano';
  end if;

  -- Stejný zámek bere trigger při zápisu zprávy (sms_dorucenka_pri_zapisu).
  perform pg_advisory_xact_lock(hashtextextended('sms_dorucenka:' || p_sid, 0));

  select m.id, m.status into v_id, v_dosavadni
    from public.sms_messages m
   where m.twilio_sid = p_sid and m.direction = 'outbound'
   for update;

  if v_id is null then
    -- Zpráva ještě není zapsaná: odložit (opět jen dopředu).
    insert into public.sms_dorucenky_cekajici as c (twilio_sid, status, chyba_kod)
    values (p_sid, v_status, v_kod)
    on conflict (twilio_sid) do update
      set status = excluded.status, chyba_kod = excluded.chyba_kod, prijato_at = now()
      where public.sms_stav_poradi(excluded.status) > public.sms_stav_poradi(c.status);
    -- Úklid: odložené doručenky, ke kterým zpráva nikdy nepřišla.
    delete from public.sms_dorucenky_cekajici where prijato_at < now() - interval '7 days';
    return 'odlozeno';
  end if;

  if public.sms_stav_poradi(v_status) <= public.sms_stav_poradi(v_dosavadni) then
    return 'beze_zmeny';
  end if;

  update public.sms_messages
     set status = v_status, chyba_kod = v_kod, status_zmenen_at = now()
   where id = v_id;
  return 'aktualizovano';
end;
$$;

revoke all on function public.sms_dorucenka(text, text, text) from public, anon, authenticated;
grant execute on function public.sms_dorucenka(text, text, text) to service_role;

-- ── Převzetí odložené doručenky při zápisu zprávy ───────────────────────
create or replace function public.sms_dorucenka_pri_zapisu()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_kod text;
begin
  if new.twilio_sid is null or new.direction <> 'outbound' then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('sms_dorucenka:' || new.twilio_sid, 0));
  delete from public.sms_dorucenky_cekajici
   where twilio_sid = new.twilio_sid
  returning status, chyba_kod into v_status, v_kod;
  if v_status is not null and public.sms_stav_poradi(v_status) > public.sms_stav_poradi(new.status) then
    new.status := v_status;
    new.chyba_kod := v_kod;
    new.status_zmenen_at := now();
  end if;
  return new;
end;
$$;

revoke all on function public.sms_dorucenka_pri_zapisu() from public, anon, authenticated;

drop trigger if exists trg_sms_dorucenka_pri_zapisu on public.sms_messages;
create trigger trg_sms_dorucenka_pri_zapisu
  before insert on public.sms_messages
  for each row execute function public.sms_dorucenka_pri_zapisu();
