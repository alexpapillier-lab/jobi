-- ============================================================================
-- Statistiky provizí v adminu (Peníze → Provize → Statistiky)
-- ============================================================================
--
-- PROČ: Majitel aplikace chce vidět, jak se provize vyvíjí – po měsících,
-- po servisech, pobočkách, značkách zařízení a opravách. provize_prehled
-- vrací jeden servis a celou historii; Statistiky potřebují všechny servisy
-- s provizemi najednou a k řádkům pobočku, značku a opravy zakázky.
--
-- Jen ČTE. Žádná tabulka, žádný zápis, žádná synchronizace; výpočet provizí
-- (provize_synchronizuj, sazby) se nemění. Částky jsou přesně ty, které už
-- leží v provize_polozky / provize_vyuctovani / provize_prijmy.
--
-- Kdo: jen majitel aplikace (je_root_owner), stejně jako provize_prehled.
-- Servisy: jen ty, které mají provize zapnuté a aspoň jeden řádek provizí.
-- Záměrně NEVRACÍ technika (assigned_to) ani žádné jméno nebo přezdívku
-- člověka – rozpad podle techniků majitel nechce.
--
-- ROLLBACK:
--   drop function if exists public.provize_statistiky(date);
-- ============================================================================

create or replace function public.provize_statistiky(p_od date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_od timestamptz := coalesce(p_od, date '2000-01-01')::timestamptz;
begin
  if not public.je_root_owner() then
    raise exception 'Jen majitel aplikace.' using errcode = '42501';
  end if;

  return (
    with srv as (
      select n.service_id, n.sazba, n.vylouceny_opravy, s.name
        from public.provize_nastaveni n
        join public.services s on s.id = n.service_id
       where n.zapnuto
         and exists (select 1 from public.provize_polozky p where p.service_id = n.service_id)
    )
    select jsonb_build_object(
      'servisy', coalesce((
        select jsonb_agg(jsonb_build_object('id', srv.service_id, 'nazev', srv.name, 'sazba', srv.sazba) order by srv.name, srv.service_id)
          from srv), '[]'::jsonb),
      'polozky', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', p.id, 'servis', p.service_id, 'kod', p.zakazka_kod, 'poradi', p.poradi,
                 'zaklad', p.zaklad, 'zaklad_plny', p.zaklad_plny, 'sazba', p.sazba, 'provize', p.provize,
                 'zapsano_at', p.zapsano_at, 'vyuctovani_id', p.vyuctovani_id, 'vyrazeno', p.vyrazeno,
                 'jen_vyloucene', p.vyrazeno and p.poznamka is not distinct from 'jen vyloučené opravy',
                 'ke_kontrole', p.ke_kontrole,
                 'zakazka', t.id is not null,
                 'pobocka', b.name,
                 'znacka', nullif(btrim(t.device_brand), ''),
                 'opravy', case when t.id is not null then (
                   select coalesce(jsonb_agg(jsonb_build_object(
                            'nazev', r ->> 'name',
                            'cena', r -> 'price',
                            'pocita', public.provize_oprava_zapocitana(r ->> 'name', srv.vylouceny_opravy))), '[]'::jsonb)
                     from jsonb_array_elements(case when jsonb_typeof(t.performed_repairs) = 'array' then t.performed_repairs else '[]'::jsonb end) r
                 ) end
               ) order by p.zapsano_at, p.id)
          from public.provize_polozky p
          join srv on srv.service_id = p.service_id
          left join public.tickets t on t.id = p.ticket_id and t.service_id = p.service_id
          left join public.branches b on b.id = t.branch_id and b.service_id = p.service_id
         where p.zapsano_at >= v_od), '[]'::jsonb),
      'vyuctovani', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', v.id, 'servis', v.service_id, 'oznaceni', v.oznaceni, 'soucet_provize', v.soucet_provize,
                 'created_at', v.created_at, 'vyplaceno_at', v.vyplaceno_at) order by v.created_at, v.id)
          from public.provize_vyuctovani v
          join srv on srv.service_id = v.service_id), '[]'::jsonb),
      'prijmy', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', pr.id, 'vyuctovani_id', pr.vyuctovani_id, 'prijato', pr.prijato, 'castka', pr.castka,
                 'zdroj', pr.zdroj, 'zruseno', pr.zruseno_at is not null) order by pr.prijato, pr.id)
          from public.provize_prijmy pr
          join public.provize_vyuctovani v on v.id = pr.vyuctovani_id
          join srv on srv.service_id = v.service_id), '[]'::jsonb)
    )
  );
end;
$$;

revoke all on function public.provize_statistiky(date) from public, anon;
grant execute on function public.provize_statistiky(date) to authenticated;

comment on function public.provize_statistiky(date) is
  'Statistiky provizí pro admin: řádky provizí od data (s pobočkou, značkou a opravami zakázky, bez techniků), vyúčtování a doložené příjmy servisů se zapnutými provizemi. Jen čte, jen root owner.';
