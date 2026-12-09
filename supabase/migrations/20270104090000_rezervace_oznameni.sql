-- Oznámení zákazníkovi o potvrzení, přesunu a zrušení rezervace
-- ============================================================================
--
-- Proč: formulář i potvrzení přijetí slibují „ozveme se vám s potvrzením“, ale
-- tlačítka v Kalendáři jen měnila stav. Edge funkce rezervace-oznameni teď
-- zákazníkovi pošle e-mail (případně SMS přes sms-send) a sem zapíše, co a
-- kudy odešlo – servis tak v Kalendáři vidí, jestli byl zákazník informován.
--
-- Tvar položky: {"akce": "potvrzeno|presunuto|zruseno", "at": ISO, "termin": ISO|null,
--   "email": stav, "sms": stav, "pozn"?: text}, stav = odeslano | nepozadano |
--   bez_kontaktu | bez_souhlasu | nedostupne | chyba. Zapisuje edge funkce
--   (service_role); obsahuje jen stav odeslání, ne text zprávy ani kontakt.
--
-- Bezpečné za běhu: přidání sloupce s konstantním výchozím je v PG 11+ jen
-- změna katalogu (bez přepisu tabulky), lock_timeout chrání před frontou zámků.
--
-- ROLLBACK (migrace vpřed s tímto obsahem):
--   alter table public.bookings drop column if exists oznameni;
--   (Starší aplikace sloupec nečte; nová bez něj jen neukáže, jestli byl zákazník informován.)

set local lock_timeout = '3s';

alter table public.bookings
  add column if not exists oznameni jsonb not null default '[]'::jsonb;

comment on column public.bookings.oznameni is
  'Historie oznámení zákazníkovi (rezervace-oznameni): akce, čas, termín a stav e-mailu/SMS. Bez textu zpráv.';
