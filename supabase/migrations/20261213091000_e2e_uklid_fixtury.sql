-- ════════════════════════════════════════════════════════════════════════
-- E2E úklid: nesmaže trvalé fixtury a nepoběží pod aktivním E2E během
-- (7. 12. 2026, větev vykon/optimalizace)
-- ════════════════════════════════════════════════════════════════════════
--
-- Úklid z 20261209100000 smazal i „FIXTURE zakazka bez cisla“, kterou drží
-- test hledani.spec.ts („zakázka bez čísla nesundá hledání“) – test od té
-- doby padá. Změny proti 20261209100000:
--   - zakázky a zákazníci s názvem/jménem „FIXTURE…“ se nemažou,
--     zákazník se nemaže, dokud na něj odkazuje zakázka (fixtura),
--   - nejméně 6 h místo 2 h (nejdelší E2E běh ~2 h),
--   - když v E2E servisu za posledních 15 minut vznikla zakázka (běží
--     testy), úklid se přeskočí a proběhne příští noc.
-- Ostatní pojistky (id, název, vlastník, jen testovací členové) beze změny.

create or replace function public.e2e_uklid(p_ponechat interval default interval '24 hours')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c_servis constant uuid := '882beee7-4564-4d10-8ac6-16dc19240b57';
  v_hranice timestamptz;
  v_vysledek jsonb := '{}'::jsonb;
  v_pocet bigint;
  v_davka bigint;
begin
  -- V lokální / testovací databázi E2E servis není – není co uklízet.
  if not exists (select 1 from public.services where id = c_servis) then
    return jsonb_build_object('preskoceno', 'E2E servis v této databázi není');
  end if;

  -- Jednoznačná identifikace: id, název, vlastník, jen testovací členové.
  if (select name from public.services where id = c_servis) is distinct from 'E2E testovaci servis' then
    raise exception 'E2E úklid odmítnut: servis % se nejmenuje „E2E testovaci servis“.', c_servis;
  end if;
  if not exists (
    select 1 from public.service_memberships m join auth.users u on u.id = m.user_id
     where m.service_id = c_servis and m.role = 'owner' and lower(u.email) = 'e2e@jobi.test'
  ) then
    raise exception 'E2E úklid odmítnut: vlastník servisu není e2e@jobi.test.';
  end if;
  if exists (
    select 1 from public.service_memberships m left join auth.users u on u.id = m.user_id
     where m.service_id = c_servis
       and m.user_id is distinct from public.root_owner_id()
       and (u.email is null or lower(u.email) not like '%@jobi.test')
  ) then
    raise exception 'E2E úklid odmítnut: v servisu je člen, který není testovací účet.';
  end if;

  -- Běžící E2E běh (zakázka za posledních 15 minut): úklid počká na příště.
  if exists (select 1 from public.tickets where service_id = c_servis and created_at > now() - interval '15 minutes') then
    return jsonb_build_object('preskoceno', 'v E2E servisu právě běží testy (zakázka za posledních 15 minut)');
  end if;

  -- Nejméně 6 hodin: nejdelší E2E běh trvá ~2 h, jeho data se nesmí smazat pod ním.
  v_hranice := now() - greatest(coalesce(p_ponechat, interval '24 hours'), interval '6 hours');
  perform set_config('lock_timeout', '5s', true);

  -- Faktury dřív než zakázky a zákazníci (vazby na ně jsou SET NULL, ale
  -- smazat je stejně chceme). Položky, události a vazby na zakázky kaskádou.
  delete from public.invoices where service_id = c_servis and created_at < v_hranice;
  get diagnostics v_pocet = row_count;
  v_vysledek := v_vysledek || jsonb_build_object('faktury', v_pocet);

  delete from public.warranty_claims where service_id = c_servis and created_at < v_hranice;
  get diagnostics v_pocet = row_count;
  v_vysledek := v_vysledek || jsonb_build_object('reklamace', v_pocet);

  delete from public.bookings where service_id = c_servis and created_at < v_hranice;
  get diagnostics v_pocet = row_count;
  v_vysledek := v_vysledek || jsonb_build_object('rezervace', v_pocet);

  delete from public.inventory_purchase_orders where service_id = c_servis and created_at < v_hranice;
  get diagnostics v_pocet = row_count;
  v_vysledek := v_vysledek || jsonb_build_object('objednavky_dilu', v_pocet);

  -- Zakázky po dávkách: s kaskádou (historie, komentáře, stopky…) je to
  -- na první úklid přes 40 000 řádků a jeden příkaz by držel zámky dlouho.
  v_pocet := 0;
  loop
    delete from public.tickets
     where id in (
       select id from public.tickets
        where service_id = c_servis and created_at < v_hranice
          -- Trvalé fixtury testů (e2e/README.md, „Pojistky v datech“).
          and coalesce(title, '') not like 'FIXTURE%'
          and coalesce(customer_name, '') not like 'FIXTURE%'
        limit 1000
     );
    get diagnostics v_davka = row_count;
    v_pocet := v_pocet + v_davka;
    exit when v_davka = 0;
  end loop;
  v_vysledek := v_vysledek || jsonb_build_object('zakazky', v_pocet);

  v_pocet := 0;
  loop
    delete from public.customers
     where id in (
       select id from public.customers
        where service_id = c_servis and created_at < v_hranice
          and coalesce(name, '') not like 'FIXTURE%'
          and not exists (select 1 from public.tickets t where t.customer_id = customers.id)
        limit 2000
     );
    get diagnostics v_davka = row_count;
    v_pocet := v_pocet + v_davka;
    exit when v_davka = 0;
  end loop;
  v_vysledek := v_vysledek || jsonb_build_object('zakaznici', v_pocet);

  delete from public.chat_messages where service_id = c_servis and created_at < v_hranice;
  get diagnostics v_pocet = row_count;
  v_vysledek := v_vysledek || jsonb_build_object('zpravy_chatu', v_pocet);

  -- Aktivní token může test zrovna používat; zneplatněné už nikdo.
  delete from public.api_tokens where service_id = c_servis and revoked_at is not null and created_at < v_hranice;
  get diagnostics v_pocet = row_count;
  v_vysledek := v_vysledek || jsonb_build_object('api_tokeny', v_pocet);

  delete from public.error_logs where service_id = c_servis and created_at < v_hranice;
  get diagnostics v_pocet = row_count;
  v_vysledek := v_vysledek || jsonb_build_object('logy_chyb', v_pocet);

  delete from public.capture_tokens where service_id = c_servis and created_at < v_hranice;
  get diagnostics v_pocet = row_count;
  v_vysledek := v_vysledek || jsonb_build_object('tokeny_foceni', v_pocet);

  -- Ceník a katalog jsou konfigurace – mažou se jen položky, které podle
  -- názvu založil test (testovaciJmeno() přidává „m“ + 7 znaků času v base36).
  delete from public.repairs
   where service_id = c_servis and created_at < v_hranice
     and name ~ '\sm[0-9a-z]{7}( upraveno)?$';
  get diagnostics v_pocet = row_count;
  v_vysledek := v_vysledek || jsonb_build_object('cenik_oprav', v_pocet);

  delete from public.device_brands
   where service_id = c_servis and created_at < v_hranice
     and name ~ '^E2E-API m[0-9a-z]{7} \(uklizeno';
  get diagnostics v_pocet = row_count;
  v_vysledek := v_vysledek || jsonb_build_object('znacky_zarizeni', v_pocet);

  return v_vysledek || jsonb_build_object('hranice', v_hranice);
end;
$$;
