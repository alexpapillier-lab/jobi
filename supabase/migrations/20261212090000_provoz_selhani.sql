-- Hlídač provozu: selhání cron úloh a HTTP volání z databáze.
--
-- alerts-check (každou hodinu) dosud viděl jen error_logs. Úloha pg_cron,
-- která spadne (např. platby_tick, jobi_naroky_prepocet, úklid), nebo
-- volání edge funkce přes pg_net, které vrátí 4xx/5xx či vyprší, se nikde
-- neozvalo. Tahle funkce vrací jen POČTY – žádné návratové zprávy úloh ani
-- těla odpovědí (můžou obsahovat data zákazníků nebo tajemství z hlavičky).
--
-- pg_net volá výhradně naše edge funkce (supabase.co/functions/v1/…), takže
-- každá chyba je naše, ne cizí webhook.

create or replace function public.provoz_selhani(p_od timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cron jsonb := '[]'::jsonb;
  v_http jsonb := '[]'::jsonb;
begin
  if to_regclass('cron.job_run_details') is not null then
    execute $q$
      select coalesce(jsonb_agg(jsonb_build_object('uloha', jobname, 'pocet', n) order by n desc), '[]'::jsonb)
        from (
          select coalesce(j.jobname, 'job ' || d.jobid) as jobname, count(*) as n
            from cron.job_run_details d
            left join cron.job j on j.jobid = d.jobid
           where d.start_time >= $1
             and d.status = 'failed'
           group by 1
        ) x
    $q$ into v_cron using p_od;
  end if;

  if to_regclass('net._http_response') is not null then
    execute $q$
      select coalesce(jsonb_agg(jsonb_build_object('stav', stav, 'pocet', n) order by n desc), '[]'::jsonb)
        from (
          select case
                   when timed_out then 'timeout'
                   when status_code is null then 'bez odpovědi'
                   else status_code::text
                 end as stav,
                 count(*) as n
            from net._http_response
           where created >= $1
             and (timed_out or error_msg is not null or status_code is null or status_code >= 400)
           group by 1
        ) x
    $q$ into v_http using p_od;
  end if;

  return jsonb_build_object('cron', v_cron, 'http', v_http);
end;
$$;

revoke all on function public.provoz_selhani(timestamptz) from public, anon, authenticated;
grant execute on function public.provoz_selhani(timestamptz) to service_role;

comment on function public.provoz_selhani(timestamptz) is
  'Počty selhaných běhů pg_cron (podle úlohy) a neúspěšných volání pg_net (podle HTTP stavu) od daného času. Jen pro alerts-check (service_role), bez obsahu zpráv.';

notify pgrst, 'reload schema';
