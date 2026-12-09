-- ============================================================================
-- Rychlé odpovědi v SMS chatu = pravidla automatizací se spouštěčem „manual“
-- ============================================================================
--
-- Rychlé odpovědi se spravují tam, kde ostatní texty SMS: Nastavení →
-- Komunikace → Automatizace (stejný editor, stejné proměnné). Uloží se jako
-- řádek automation_rules s trigger = {"type": "manual"} a akcí SMS.
--
-- „manual“ se nikdy nespouští samo: edge funkce automations-run vybírá
-- pravidla jen podle svých spouštěčů (status_change, status_age, event,
-- ticket_created, ticket_issued) a plán po vydání (automation_schedule) se
-- zakládá jen pro ticket_issued. Aplikace text jen předvyplní do pole
-- zprávy v SMS chatu; odeslání je vždy ruční.
--
-- Omezení se jen rozšiřuje (všechny dosavadní hodnoty zůstávají), proto se
-- smí zahodit a založit znovu. Nic se nemaže a nemění se žádná data.
-- Idempotentní – jde pustit opakovaně.
-- ============================================================================

alter table public.automation_rules drop constraint if exists automation_rules_trigger_type_check;
alter table public.automation_rules
  add constraint automation_rules_trigger_type_check
  check (trigger->>'type' in ('status_change', 'status_age', 'event', 'ticket_created', 'ticket_issued', 'manual'));

comment on column public.automation_rules.trigger is
  '{type: status_change, status_key} | {type: status_age, status_key, after_hours, repeat_hours?} | {type: event, event} | {type: ticket_created} | {type: ticket_issued, after_hours, status_keys?} | {type: manual} (rychlá odpověď v SMS chatu, nikdy se nespouští samo)';
