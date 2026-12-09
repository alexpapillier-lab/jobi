-- Frekvenční limity na uživatele pro drahé nebo zneužitelné akce edge funkcí.
--
-- Proč: document-pdf platí za každé volání čas prohlížeče v Cloudflare
-- Browser Rendering a do teď neměl žádný limit na uživatele. service-create
-- má strop MAX_SERVICES, ale ne frekvenci. Obojí volá jen edge funkce pod
-- service_role – klient na tabulku ani funkci nedosáhne.
--
-- Okno začíná prvním voláním a trvá p_okno_s sekund (ne pevná minuta na
-- hodinách). Díky tomu „1 servis za 10 minut“ opravdu znamená aspoň 10 minut
-- mezi dvěma servisy a na jednu kombinaci uživatel × akce × okno stačí jeden
-- řádek – tabulka roste jen s počtem uživatelů, ne s počtem volání.
--
-- Odmítnuté volání se nezapočítá (pocet nepřekročí p_max), takže kdo narazí,
-- dočká se po skončení okna – opakované pokusy mu okno neprodlužují.

CREATE TABLE IF NOT EXISTS public.limity_uzivatelu (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  akce text NOT NULL,
  okno_s integer NOT NULL CHECK (okno_s > 0),
  zacatek timestamptz NOT NULL,
  pocet integer NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, akce, okno_s)
);

COMMENT ON TABLE public.limity_uzivatelu IS
  'Frekvenční limity edge funkcí na uživatele (document-pdf, service-create). Píše jen limit_zapocitej pod service_role.';

CREATE INDEX IF NOT EXISTS idx_limity_uzivatelu_zacatek ON public.limity_uzivatelu (zacatek);

ALTER TABLE public.limity_uzivatelu ENABLE ROW LEVEL SECURITY;
-- Žádná politika: klienti nevidí nic. Pro jistotu ani práva na tabulku.
REVOKE ALL ON TABLE public.limity_uzivatelu FROM public, anon, authenticated;
GRANT ALL ON TABLE public.limity_uzivatelu TO service_role;

-- Započítá jedno volání. true = v limitu (a započítáno), false = limit
-- vyčerpaný (nezapočítáno). Jedním příkazem, takže souběžná volání limit
-- nepřeskočí – řádek zamkne ON CONFLICT DO UPDATE.
CREATE OR REPLACE FUNCTION public.limit_zapocitej(
  p_user uuid,
  p_akce text,
  p_okno_s integer,
  p_max integer
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ted timestamptz := now();
  v_okno interval;
  v_pocet integer;
BEGIN
  IF p_user IS NULL OR coalesce(p_akce, '') = '' OR coalesce(p_okno_s, 0) <= 0 OR coalesce(p_max, 0) <= 0 THEN
    RAISE EXCEPTION 'limit_zapocitej: neplatné parametry' USING errcode = '22023';
  END IF;
  v_okno := make_interval(secs => p_okno_s);

  INSERT INTO public.limity_uzivatelu AS l (user_id, akce, okno_s, zacatek, pocet)
  VALUES (p_user, p_akce, p_okno_s, v_ted, 1)
  ON CONFLICT (user_id, akce, okno_s) DO UPDATE
    SET zacatek = CASE WHEN l.zacatek <= v_ted - v_okno THEN v_ted ELSE l.zacatek END,
        pocet   = CASE WHEN l.zacatek <= v_ted - v_okno THEN 1 ELSE l.pocet + 1 END
    WHERE l.zacatek <= v_ted - v_okno OR l.pocet < p_max
  RETURNING l.pocet INTO v_pocet;

  -- Úklid bez cronu: zhruba každé padesáté volání smaže řádky, jejichž okno
  -- skončilo před víc než dnem. Řádek je na uživatele × akci × okno jen jeden,
  -- takže je to spíš pořádek než nutnost.
  IF random() < 0.02 THEN
    DELETE FROM public.limity_uzivatelu
     WHERE zacatek < v_ted - interval '1 day'
       AND zacatek + make_interval(secs => okno_s) < v_ted - interval '1 day';
  END IF;

  RETURN v_pocet IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.limit_zapocitej(uuid, text, integer, integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.limit_zapocitej(uuid, text, integer, integer) TO service_role;
