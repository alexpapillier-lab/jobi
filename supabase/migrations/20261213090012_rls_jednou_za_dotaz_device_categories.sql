-- RLS jednou za dotaz: device_categories (12 z 63). Popis a důvod rozdělení: 20261213090000.
-- Jedna tabulka v jedné transakci; zámek nejvýš 3 s, jinak čisté selhání.
set local lock_timeout = '3s';

select public.rls_jednou_za_dotaz_prevod('device_categories');
