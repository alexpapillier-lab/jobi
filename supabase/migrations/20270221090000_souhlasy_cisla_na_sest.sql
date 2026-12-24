-- Souhlasy se SMS u čísel začínajících šestkou
--
-- „603 123 456“ se při uložení souhlasu převedlo na +603123456 místo
-- +420603123456 (převod znal jen čísla na 7 a 9). Zákazník souhlas dal, ale
-- pod správným číslem se nenašel a servis by mu SMS nesměl poslat.
--
-- Tabulka je jen pro přidávání: poslední stav se zapíše znovu pod správným
-- číslem. Kdo už pod správným číslem záznam má (třeba STOP), toho se to netýká.
insert into public.sms_souhlasy (service_id, customer_phone, druh, udelen, zpusob, zneni, doklad, created_by, kanal)
select p.service_id, '+420' || substr(p.customer_phone, 2), p.druh, p.udelen, p.zpusob, p.zneni,
       coalesce(p.doklad, '{}'::jsonb) || jsonb_build_object('oprava_predvolby', true, 'puvodni_zaznam', p.id, 'puvodne_zapsano', p.created_at),
       p.created_by, p.kanal
  from (
    select distinct on (s.service_id, s.customer_phone, s.druh) s.*
      from public.sms_souhlasy s
     where s.kanal = 'sms' and s.customer_phone ~ '^\+6[0-9]{8}$'
     order by s.service_id, s.customer_phone, s.druh, s.poradi desc
  ) p
 where not exists (
   select 1 from public.sms_souhlasy x
    where x.service_id = p.service_id and x.druh = p.druh and x.kanal = 'sms'
      and x.customer_phone = '+420' || substr(p.customer_phone, 2)
 )
 order by p.poradi;
