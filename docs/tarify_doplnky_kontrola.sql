-- Jen čtení: stav každého servisu (účinné nároky přes has_entitlement, kvóty, cena).
-- Spustit před migrací a po ní; po migraci nesmí žádný nárok ubýt a cena se nesmí změnit.
select json_agg(json_build_object(
  'servis', s.name,
  'id', s.id,
  'naroky', (select json_object_agg(m, public.has_entitlement(s.id, m)) from unnest(array[
      'access','invoices','accounting','sms','branches','members','api_catalog','api_inventory','consolidated','motiv_zl',
      'web_formulare','web_cenik','rezervace_ceny','tym','vice_ico','pdf_reporty']) m),
  'radky', (select json_agg(json_build_object('m', e.module, 'a', e.active, 'do', e.valid_until, 'q', e.quota, 'z', e.zdroj) order by e.module)
            from public.service_entitlements e where e.service_id = s.id),
  'cena', (select p.cena_mesicne from public.platby_nastaveni p where p.service_id = s.id),
  'tarif', (select p.tarif from public.platby_nastaveni p where p.service_id = s.id),
  'pobocky_limit', public.branches_allowed(s.id)
) order by s.name) as x
from public.services s;
