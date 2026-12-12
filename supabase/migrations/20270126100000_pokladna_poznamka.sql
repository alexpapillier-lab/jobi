-- Pokladna: poznámka k pohybu dopsaná dodatečně (detail platby v Historii).
--
-- Pohyb sám se po zapsání nemění (částka, způsob, popis zůstávají, opravuje
-- se stornem). Poznámka je zvlášť: jde kdykoli dopsat nebo upravit, uloží se
-- kdo a kdy ji naposledy změnil. Do EET ani do uzávěrky nevstupuje.
-- Zapisuje se jen přes RPC pokladna_poznamka (tabulka nemá update policy).

alter table public.pokladna_pohyby
  add column if not exists poznamka text,
  add column if not exists poznamka_at timestamptz,
  add column if not exists poznamka_by uuid references auth.users (id) on delete set null;

comment on column public.pokladna_pohyby.poznamka is 'Poznámka dopsaná k pohybu dodatečně (mění se jen přes pokladna_poznamka).';

create or replace function public.pokladna_poznamka(p_pohyb_id uuid, p_poznamka text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  h public.pokladna_pohyby;
  v_text text := nullif(btrim(coalesce(p_poznamka, '')), '');
begin
  if v_text is not null and char_length(v_text) > 1000 then
    raise exception 'Poznámka je moc dlouhá (nejvýš 1000 znaků).' using errcode = '22023';
  end if;
  select * into h from public.pokladna_pohyby where id = p_pohyb_id for update;
  if h.id is null then
    raise exception 'Pohyb nenalezen.' using errcode = 'P0002';
  end if;
  perform public.pokladna_pro_zapis(h.pokladna_id);
  update public.pokladna_pohyby
     set poznamka = v_text, poznamka_at = now(), poznamka_by = auth.uid()
   where id = h.id;
end;
$$;

revoke all on function public.pokladna_poznamka(uuid, text) from public, anon;
grant execute on function public.pokladna_poznamka(uuid, text) to authenticated;
