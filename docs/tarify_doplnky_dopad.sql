-- Jen čtení: co by migrace 20261210100000 doplnila (nic nezapisuje).
with mapa(zdroj_modul, novy) as (values
  ('api_catalog','web_formulare'),('api_catalog','web_cenik'),('api_catalog','rezervace_ceny'),
  ('access','tym'),('access','vice_ico'),('access','pdf_reporty')),
nove as (
  select e.service_id, m.novy as module, e.active, e.valid_until,
         case when e.zdroj in ('faktura','stripe') then 'rucne' else e.zdroj end as zdroj
  from public.service_entitlements e join mapa m on m.zdroj_modul = e.module
  where not exists (select 1 from public.service_entitlements x where x.service_id = e.service_id and x.module = m.novy)
)
select json_build_object(
  'pred', (select json_agg(json_build_object('servis', s.name, 'modul', e.module, 'aktivni', e.active, 'do', e.valid_until, 'zdroj', e.zdroj) order by s.name, e.module)
           from public.service_entitlements e join public.services s on s.id = e.service_id),
  'pribude', (select json_agg(json_build_object('servis', s.name, 'modul', n.module, 'aktivni', n.active, 'do', n.valid_until, 'zdroj', n.zdroj) order by s.name, n.module)
           from nove n join public.services s on s.id = n.service_id),
  'platby', (select json_agg(json_build_object('servis', s.name, 'tarif', p.tarif, 'cena', p.cena_mesicne, 'pobocky', p.pobocky_navic, 'sms', p.sms_balicky, 'rocne', p.rocne, 'aktivni', p.aktivni))
           from public.platby_nastaveni p join public.services s on s.id = p.service_id),
  'faktury', (select count(*) from public.jobi_faktury)
) as x;
