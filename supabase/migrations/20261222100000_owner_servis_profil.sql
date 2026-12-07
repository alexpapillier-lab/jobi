-- Owner 2.0, etapa 5 (proud B) – profil servisu: pobočky, integrace a doložená aktivita
-- ============================================================================
--
-- PROČ: detail servisu v Owneru má ukázat tým, pobočky a integrace (SMS, DPD,
-- účetnictví, API, webhooky) včetně posledního DOLOŽENÉHO úspěchu. Tabulky
-- branches / service_integrations / api_tokens / api_webhooky čte RLS jen
-- členům servisu; majitel Jobi v servisu členem být nemusí a u vypnutého
-- servisu je RLS skryje úplně. Čtení přes prohlížeč by navíc u
-- service_integrations a api_webhooky sahalo na sloupce s tajemstvím.
--
-- CO: owner_servis_profil(p_service_id) – JEN ČTENÍ, jen majitel aplikace
-- (je_root_owner), jeden servis. Vrací jen bezpečné údaje:
--   * žádné tajemství: config integrací, tajemství webhooků, hashe tokenů,
--     klíč DPD (jen příznak ma_klic), tokeny pozvánek se nevracejí;
--   * u webhooků jen hostitel adresy (cesta může nést tajný parametr);
--   * text chyb zkrácený na 200 znaků;
--   * žádné telefonní číslo zákazníka ani přesměrování – jen číslo Jobi (Twilio).
-- „Poslední úspěch“ je jen tam, kde ho data dokládají (last_ok_at,
-- posledni_uspech_at, odeslaná SMS, vytvořená zásilka DPD); jinak null
-- a rozhraní napíše „neevidováno“.
-- Nic nezapisuje → nepotřebuje zápisovou bránu tarifů.
--
-- ROLLBACK: drop function if exists public.owner_servis_profil(uuid);

create or replace function public.owner_servis_profil(p_service_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v jsonb;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.services where id = p_service_id) then
    return null;
  end if;

  select jsonb_build_object(
    'servis', (select jsonb_build_object(
        'id', s.id, 'nazev', s.name, 'aktivni', coalesce(s.active, true), 'zalozen', s.created_at,
        'zkusebniDo', s.zkusebni_do, 'verejnySlug', s.public_slug)
      from public.services s where s.id = p_service_id),

    'aktivita', jsonb_build_object(
      'posledniZakazka', (select max(t.created_at) from public.tickets t
                           where t.service_id = p_service_id and t.ukazka = false and t.deleted_at is null),
      -- Přihlášení viditelných členů (bez skrytého členství majitele Jobi).
      'posledniPrihlaseni', (select max(u.last_sign_in_at) from public.service_memberships m
                              join auth.users u on u.id = m.user_id
                             where m.service_id = p_service_id and m.skryty = false),
      'clenu', (select count(*) from public.service_memberships m
                 where m.service_id = p_service_id and m.skryty = false and m.pozastaveno = false),
      'pozastavenych', (select count(*) from public.service_memberships m
                         where m.service_id = p_service_id and m.skryty = false and m.pozastaveno = true)),

    'pobocky', coalesce((select jsonb_agg(jsonb_build_object(
        'id', b.id, 'nazev', b.name, 'mesto', b.address_city, 'vychozi', coalesce(b.is_default, false),
        'pozastavena', coalesce(b.pozastavena, false), 'jinaFirma', b.ico is not null and b.ico <> '')
        order by b.is_default desc nulls last, b.order_index nulls last, b.name)
      from public.branches b where b.service_id = p_service_id), '[]'::jsonb),

    'sms', jsonb_build_object(
      'cisla', coalesce((select jsonb_agg(jsonb_build_object(
          'cislo', p.twilio_number, 'aktivni', coalesce(p.active, false), 'zeme', p.country_code,
          'sdilene', exists (select 1 from public.sms_cisla c where c.twilio_number = p.twilio_number),
          'od', p.provisioned_at) order by p.active desc, p.provisioned_at desc)
        from public.service_phone_numbers p where p.service_id = p_service_id), '[]'::jsonb),
      'posledniOdeslana', (select max(r.updated_at) from public.sms_rezervace r
                            where r.service_id = p_service_id and r.stav = 'odeslano'),
      'chyb30', (select count(*) from public.sms_rezervace r
                  where r.service_id = p_service_id and r.chyba is not null and r.created_at > now() - interval '30 days')),

    'ucetnictvi', coalesce((select jsonb_agg(jsonb_build_object(
        'provider', i.provider, 'aktivni', coalesce(i.active, false), 'posledniUspech', i.last_ok_at,
        'chyba', left(i.last_error, 200), 'zmeneno', i.updated_at) order by i.provider)
      from public.service_integrations i where i.service_id = p_service_id), '[]'::jsonb),

    'dpd', (select jsonb_build_object(
        'zapnuto', d.zapnuto, 'testovaci', d.testovaci, 'maKlic', d.ma_klic, 'dsw', d.dsw, 'zmeneno', d.updated_at,
        'posledniZasilka', (select max(z.created_at) from public.ticket_shipment_dpd z
                             where z.service_id = p_service_id and z.cancelled_at is null),
        'zasilek30', (select count(*) from public.ticket_shipment_dpd z
                       where z.service_id = p_service_id and z.created_at > now() - interval '30 days'))
      from public.preprava_dpd d where d.service_id = p_service_id),

    'api', jsonb_build_object(
      'tokeny', coalesce((select jsonb_agg(jsonb_build_object(
          'id', t.id, 'nazev', t.name, 'rozsah', to_jsonb(t.scopes), 'posledniPouziti', t.last_used_at,
          'zrusen', t.revoked_at, 'zalozen', t.created_at) order by t.revoked_at is not null, t.created_at desc)
        from public.api_tokens t where t.service_id = p_service_id), '[]'::jsonb)),

    'webhooky', coalesce((select jsonb_agg(jsonb_build_object(
        'id', w.id, 'host', substring(w.url from '^[a-zA-Z][a-zA-Z0-9+.-]*://([^/?#]+)'),
        'aktivni', coalesce(w.aktivni, false), 'udalosti', to_jsonb(w.udalosti),
        'posledniUspech', w.posledni_uspech_at, 'chyba', left(w.posledni_chyba, 200), 'chybaAt', w.posledni_chyba_at,
        'nedorucenych7', (select count(*) from public.api_webhook_doruceni dd
                           where dd.service_id = p_service_id and dd.stav in ('chyba', 'zahozeno')
                             and dd.created_at > now() - interval '7 days'))
        order by w.created_at)
      from public.api_webhooky w where w.service_id = p_service_id), '[]'::jsonb),

    'verejnyWebhook', (select case when s.public_webhook_url is null or s.public_webhook_url = '' then null else jsonb_build_object(
        'host', substring(s.public_webhook_url from '^[a-zA-Z][a-zA-Z0-9+.-]*://([^/?#]+)'),
        'posledni', s.public_webhook_last_at, 'status', s.public_webhook_last_status) end
      from public.services s where s.id = p_service_id)
  ) into v;
  return v;
end $$;

revoke all on function public.owner_servis_profil(uuid) from public, anon;
grant execute on function public.owner_servis_profil(uuid) to authenticated;
comment on function public.owner_servis_profil(uuid) is
  'Owner 2.0 – profil jednoho servisu (pobočky, integrace, doložená aktivita) bez tajemství. Jen čtení, jen majitel aplikace.';
