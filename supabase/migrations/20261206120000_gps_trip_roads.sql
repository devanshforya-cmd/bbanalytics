-- Road routes for GPS trips. A trip is matched to the road network once (see src/lib/road-match.ts);
-- the answer is kept here under a key made from the trip's own positions, so it is reused for as long
-- as those positions do not change and never costs a second request to the routing service.
-- ok = false remembers a trip the service said it cannot match, so it is not asked again.
-- paths holds one encoded polyline (precision 6) per stretch of signal. Server-only (service role).

CREATE TABLE IF NOT EXISTS public.gps_trip_roads (
  officer_id   text        NOT NULL,
  day          date        NOT NULL,           -- Nepal calendar day of the trip
  key          text        NOT NULL,
  ok           boolean     NOT NULL,
  km           numeric(8,1),
  paths        jsonb       NOT NULL DEFAULT '[]'::jsonb,
  computed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (officer_id, day, key)
);
ALTER TABLE public.gps_trip_roads ENABLE ROW LEVEL SECURITY;

-- Same retention as the raw trail: select prune_gps_trip_roads(180);
CREATE OR REPLACE FUNCTION public.prune_gps_trip_roads(p_keep_days integer DEFAULT 180)
RETURNS integer
LANGUAGE sql SECURITY INVOKER SET search_path = public AS $$
  WITH gone AS (DELETE FROM public.gps_trip_roads WHERE day < (now() AT TIME ZONE 'Asia/Kathmandu')::date - p_keep_days RETURNING 1)
  SELECT count(*)::integer FROM gone
$$;
REVOKE ALL ON FUNCTION public.prune_gps_trip_roads(integer) FROM PUBLIC, anon, authenticated;
