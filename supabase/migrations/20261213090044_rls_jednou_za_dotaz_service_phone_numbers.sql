-- RLS jednou za dotaz: service_phone_numbers (44 z 63). Popis a důvod rozdělení: 20261213090000.
-- Jedna tabulka v jedné transakci; zámek nejvýš 3 s, jinak čisté selhání.
set local lock_timeout = '3s';

select public.rls_jednou_za_dotaz_prevod('service_phone_numbers');
