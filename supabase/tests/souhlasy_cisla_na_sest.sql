\set ON_ERROR_STOP 1
\set QUIET 1
-- Souhlas uložený pod +603… se zapíše i pod +420603…; pozdější STOP zůstane v platnosti.
begin;
insert into public.services (id, name) values ('5a000000-0000-4000-8000-000000000001', 'Test souhlasy') on conflict do nothing;
insert into public.sms_souhlasy (service_id, customer_phone, druh, udelen, zpusob, zneni, kanal) values
  ('5a000000-0000-4000-8000-000000000001', '+603000001', 'servisni', true, 'prijem_zakazky', 'Souhlasím', 'sms'),
  ('5a000000-0000-4000-8000-000000000001', '+603000002', 'servisni', true, 'prijem_zakazky', 'Souhlasím', 'sms'),
  ('5a000000-0000-4000-8000-000000000001', '+420603000002', 'servisni', false, 'sms_stop', null, 'sms'),
  ('5a000000-0000-4000-8000-000000000001', '+603000003', 'servisni', true, 'prijem_zakazky', 'Souhlasím', 'sms'),
  ('5a000000-0000-4000-8000-000000000001', '+603000003', 'servisni', false, 'karta_zakaznika', null, 'sms'),
  ('5a000000-0000-4000-8000-000000000001', '+421905000004', 'servisni', true, 'prijem_zakazky', 'Souhlasím', 'sms');
\ir ../migrations/20270221090000_souhlasy_cisla_na_sest.sql
\ir ../migrations/20270221090000_souhlasy_cisla_na_sest.sql
do $$
declare s uuid := '5a000000-0000-4000-8000-000000000001';
begin
  assert (public.sms_smi_poslat(s, '+420603000001', 'servisni') ->> 'smi')::boolean, 'souhlas se nepřenesl';
  assert not (public.sms_smi_poslat(s, '+420603000002', 'servisni') ->> 'smi')::boolean, 'STOP se přepsal';
  assert not (public.sms_smi_poslat(s, '+420603000003', 'servisni') ->> 'smi')::boolean, 'odvolaný souhlas ožil';
  assert (select count(*) from public.sms_souhlasy where service_id = s) = 8, 'opakování nebo cizí číslo přidalo řádky';
end $$;
rollback;
