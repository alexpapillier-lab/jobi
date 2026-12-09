-- Pozvánky do týmu: spolehlivé přijetí, poctivý limit a kód jen pro server.
--
-- 1) Přijetí jedním příkazem (`prijmi_pozvanku`). Edge funkce invite-accept
--    dřív četla pozvánku, pak zakládala členství a nakonec pozvánku označila.
--    Dvě kliknutí naráz (odkaz otevřený ve dvou oknech, App + Nastavení)
--    skončila druhým pokusem o členství a hláškou „Členství se nepodařilo
--    vytvořit“, i když se člověk do servisu přidal. Teď se řádek pozvánky
--    zamkne, druhé volání počká a dostane „už jste členem“.
--
-- 2) Limit členů. Trigger i invite_create brali jako „opakovanou“ (a tedy
--    zdarma) každou pozvánku se stejným e-mailem – i propadlou nebo už
--    přijatou. Propadlá pozvánka místo nezabírá, takže její obnovení
--    prošlo i v plném tarifu. Zdarma je jen pozvánka, která pořád čeká.
--
-- 3) Kód pozvánky čte jen server. Správci servisu ho dřív přes REST viděli
--    (sloupec `token`) a směli pozvánky přímo vkládat a měnit – správce si
--    tak mohl mimo invite_create vystavit pozvánku s rolí majitele nebo
--    přepsat roli čekající pozvánky. Zápis teď jde jen přes edge funkce,
--    které hlídají role, tarif i zamčení servisu.
--
-- 4) Stav e-mailu u pozvánky (`email_stav`, `email_odeslan_at`,
--    `pocet_odeslani`), ať Tým ukáže, že e-mail neodešel, a nabídne
--    „Poslat znovu“ nebo „Kopírovat odkaz“.

-- ── 4) Stav e-mailu ────────────────────────────────────────────────────────
alter table public.service_invites
  add column if not exists email_stav text,
  add column if not exists email_odeslan_at timestamptz,
  add column if not exists pocet_odeslani integer not null default 0;

alter table public.service_invites drop constraint if exists service_invites_email_stav_check;
alter table public.service_invites add constraint service_invites_email_stav_check
  check (email_stav is null or email_stav in ('odeslano', 'neodeslano'));

comment on column public.service_invites.email_stav is
  'Výsledek posledního odeslání e-mailu s pozvánkou: odeslano / neodeslano (null = starší pozvánka, nevíme).';
comment on column public.service_invites.pocet_odeslani is
  'Kolikrát se e-mail s pozvánkou odeslal (první pozvání + ruční „Poslat znovu“). Automaticky se nepřipomíná.';

-- ── 3) Kód jen pro server ─────────────────────────────────────────────────
revoke all on table public.service_invites from anon;
revoke insert, update on table public.service_invites from authenticated;
revoke select on table public.service_invites from authenticated;
grant select (id, service_id, email, role, invited_by, created_at, expires_at,
              accepted_at, accepted_by, email_stav, email_odeslan_at, pocet_odeslani)
  on table public.service_invites to authenticated;

drop policy if exists invites_insert_admin on public.service_invites;
drop policy if exists invites_update_admin on public.service_invites;

-- ── 2) Limit: zdarma jen pořád čekající pozvánka ──────────────────────────
create or replace function public.invites_enforce_quota()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_seats integer;
  v_limit integer;
begin
  -- Opakovaná pozvánka na stejný e-mail (invite_create dělá upsert) místo
  -- nezabírá – ale jen když ta původní pořád čeká. Propadlá nebo přijatá
  -- (člen mezitím odebraný) se do obsazených míst nepočítá.
  if exists (select 1 from public.service_invites i
              where i.service_id = new.service_id and i.email = new.email
                and i.accepted_at is null and i.expires_at > now()) then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('kvota_clenu:' || new.service_id::text));
  v_limit := public.members_allowed(new.service_id);
  v_seats := public.service_seat_count(new.service_id);
  if v_seats >= v_limit then
    if v_limit <= 1 then
      raise exception 'Tarif je pro jednoho člena. Další členy umí Business a vyšší.'
        using errcode = 'check_violation';
    else
      raise exception 'Tarif umožňuje nejvýš % členů (včetně čekajících pozvánek). Další členy umí vyšší tarif.', v_limit
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

-- ── 1) Přijetí jedním příkazem ────────────────────────────────────────────
create or replace function public.prijmi_pozvanku(
  p_token text,
  p_user_id uuid,
  p_email text,
  p_capabilities jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv public.service_invites%rowtype;
  v_clen boolean;
begin
  if coalesce(btrim(p_token), '') = '' or p_user_id is null then
    return jsonb_build_object('ok', false, 'code', 'invite_not_found');
  end if;

  -- Zámek řádku: druhé souběžné přijetí počká a uvidí výsledek prvního.
  select * into v_inv from public.service_invites where token = btrim(p_token) for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'invite_not_found');
  end if;

  if v_inv.accepted_at is not null then
    -- Stejný člověk podruhé (dvojklik, druhé okno) – to není chyba.
    if v_inv.accepted_by = p_user_id then
      return jsonb_build_object('ok', true, 'uz_clen', true, 'service_id', v_inv.service_id, 'role', v_inv.role);
    end if;
    return jsonb_build_object('ok', false, 'code', 'invite_used');
  end if;

  if v_inv.expires_at <= now() then
    return jsonb_build_object('ok', false, 'code', 'invite_expired', 'expires_at', v_inv.expires_at);
  end if;

  if lower(btrim(coalesce(p_email, ''))) <> lower(btrim(v_inv.email::text)) then
    return jsonb_build_object('ok', false, 'code', 'email_mismatch', 'email', v_inv.email::text);
  end if;

  select exists (select 1 from public.service_memberships m
                  where m.service_id = v_inv.service_id and m.user_id = p_user_id)
    into v_clen;

  if not v_clen then
    -- Limit tarifu hlídá trigger members_enforce_quota (výjimka check_violation).
    insert into public.service_memberships (service_id, user_id, role, capabilities)
    values (v_inv.service_id, p_user_id, v_inv.role,
            case when v_inv.role = 'member' then coalesce(p_capabilities, '{}'::jsonb) else '{}'::jsonb end);
  end if;

  update public.service_invites
     set accepted_at = now(), accepted_by = p_user_id
   where id = v_inv.id;

  return jsonb_build_object(
    'ok', true,
    'uz_clen', v_clen,
    'service_id', v_inv.service_id,
    'role', v_inv.role,
    'invited_by', v_inv.invited_by
  );
end;
$$;

revoke all on function public.prijmi_pozvanku(text, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.prijmi_pozvanku(text, uuid, text, jsonb) to service_role;

comment on function public.prijmi_pozvanku(text, uuid, text, jsonb) is
  'Přijetí pozvánky do servisu v jedné transakci (zámek řádku). Volá jen edge funkce invite-accept; e-mail a uživatele bere z ověřené relace.';

-- ── Pomocníci pro invite_create a invite-info (jen server) ────────────────
-- Je e-mail už členem servisu? Pozvat člena znovu nemá smysl – dřív to
-- prošlo, zabralo místo v tarifu a přijetí nic neudělalo.
create or replace function public.pozvany_je_clenem(p_service_id uuid, p_email text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from auth.users u
      join public.service_memberships m on m.user_id = u.id
     where m.service_id = p_service_id
       and lower(u.email) = lower(btrim(p_email))
  );
$$;

-- Má e-mail účet v jobi? Rozhoduje jen o tom, jestli odkaz z pozvánky
-- otevře registraci, nebo přihlášení. Dřív se ptal na „nějaké členství“,
-- takže člověk s účtem bez servisu dostal registraci a ta selhala.
create or replace function public.email_ma_ucet(p_email text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from auth.users u where lower(u.email) = lower(btrim(p_email)));
$$;

revoke all on function public.pozvany_je_clenem(uuid, text) from public, anon, authenticated;
revoke all on function public.email_ma_ucet(text) from public, anon, authenticated;
grant execute on function public.pozvany_je_clenem(uuid, text) to service_role;
grant execute on function public.email_ma_ucet(text) to service_role;
