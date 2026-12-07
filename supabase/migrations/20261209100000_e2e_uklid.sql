-- ════════════════════════════════════════════════════════════════════════
-- Úklid dat po E2E testech (7. 12. 2026)
-- ════════════════════════════════════════════════════════════════════════
--
-- E2E testy jezdí proti ostrému Supabase ve vlastním servisu „E2E testovaci
-- servis“ a každý běh v něm založí desítky zakázek, zákazníků, reklamací,
-- faktur… Za tři měsíce se nasbíralo 11 800 zakázek a 9 600 zákazníků;
-- aplikace v tom servisu načítala seznam desítky vteřin a testy padaly na
-- „Test timeout“, který neměl nic společného s tím, co testovaly.
--
-- Testy po sobě uklízet nemůžou spolehlivě: přerušený běh (timeout jobu,
-- zrušení) nechá data, která už nikdo neuklidí. Proto úklid dělá databáze
-- sama, jednou denně, a bere všechno vytvořené testy starší než 24 hodin.
-- Čerstvá data zůstávají, aby šlo dohledat, co dělal poslední neúspěšný běh,
-- a aby se úklid nikdy nedotkl běhu, který zrovna jede.
--
-- POJISTKY (funkce odmítne pracovat, když neplatí kterákoli):
--   - servis má pevné id 882beee7-… a název „E2E testovaci servis“,
--   - vlastník je e2e@jobi.test,
--   - každý člen je testovací účet (@jobi.test) nebo majitel aplikace,
--   - maže se jen v tomhle servisu, nic jiného funkce nezná.
--
-- CO ZŮSTÁVÁ: servis, pobočky, členové, statusy, nastavení, nastavení
-- dokladů, řady faktur, počítadla čísel (čísla zakázek se tak nikdy
-- nezopakují), nároky, katalog zařízení (kromě uklizených testovacích
-- značek), ceník oprav (kromě testovacích položek), sklad, aktivní API
-- tokeny, přečtení chatu.
--
-- CO SE MAŽE (jen starší než p_ponechat, nejméně 2 hodiny):
--   zakázky (s historií, komentáři, dokumenty, stopkami, událostmi portálu,
--   rezervacemi skladu… – kaskádou), reklamace, rezervace z webu, faktury
--   (s položkami), zákazníci, zprávy chatu, objednávky dílů, zneplatněné
--   API tokeny, logy chyb, tokeny pro focení, testovací položky ceníku
--   (název končí testovací značkou „mxxxxxxx“) a testovací značky zařízení
--   „E2E-API … (uklizeno…)“.
--
-- Fotky v úložišti (diagnostic-photos/<servis>/…) se tu nemažou – Storage
-- nedovoluje mazat soubory přes SQL. Je jich 754 a mají dohromady 0,6 MB.
--
-- Funkci volá jen pg_cron (a service_role pro ruční spuštění). Brána
-- zápisu (_brana_zapisu) platí jen pro roli authenticated, takže úklid
-- neblokuje.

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

  v_hranice := now() - greatest(coalesce(p_ponechat, interval '24 hours'), interval '2 hours');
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

revoke all on function public.e2e_uklid(interval) from public, anon, authenticated;
grant execute on function public.e2e_uklid(interval) to service_role;

comment on function public.e2e_uklid(interval) is
  'Smaže data vytvořená E2E testy v servisu „E2E testovaci servis“ starší než p_ponechat (nejméně 2 h). Jen tenhle servis, s pojistkami na název, vlastníka a členy. Denně z pg_cron (jobi-e2e-uklid).';

-- Denně ve 02:20 UTC: před plánovaným E2E během (03:30) a mimo noční zálohu.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'jobi-e2e-uklid') then
      perform cron.unschedule('jobi-e2e-uklid');
    end if;
    perform cron.schedule('jobi-e2e-uklid', '20 2 * * *', 'SELECT public.e2e_uklid()');
  end if;
end;
$$;
