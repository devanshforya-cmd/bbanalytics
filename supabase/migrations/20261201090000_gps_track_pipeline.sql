-- GPS trail: every accepted fix, kept so stops, trips and kilometres can be worked out afterwards.
-- gps_pings keeps ONE latest row per officer (the live map); gps_track keeps all of them.
-- Both tables are written only by the server (service role); RLS stays on with no client policies.

CREATE TABLE IF NOT EXISTS public.gps_track (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  officer_id  text             NOT NULL,
  lat         double precision NOT NULL,
  lng         double precision NOT NULL,
  accuracy_m  double precision,
  captured_at timestamptz      NOT NULL,
  created_at  timestamptz      NOT NULL DEFAULT now()
);

ALTER TABLE public.gps_track
  ADD COLUMN IF NOT EXISTS speed_kmh real,
  ADD COLUMN IF NOT EXISTS battery   real,
  ADD COLUMN IF NOT EXISTS source    text,   -- 'owntracks' | 'traccar' | 'browser'
  ADD COLUMN IF NOT EXISTS trigger   text,   -- OwnTracks trigger: p ping, c circular, b beacon, r response, u manual, t timer, v iOS monitoring
  ADD COLUMN IF NOT EXISTS conn      text;   -- w wifi, m mobile, o offline

ALTER TABLE public.gps_pings
  ADD COLUMN IF NOT EXISTS accuracy_m double precision,
  ADD COLUMN IF NOT EXISTS speed_kmh  real,
  ADD COLUMN IF NOT EXISTS source     text;

-- A phone that re-sends a queued fix must not create a second point.
DELETE FROM public.gps_track a USING public.gps_track b
  WHERE a.officer_id = b.officer_id AND a.captured_at = b.captured_at AND a.id > b.id;
CREATE UNIQUE INDEX IF NOT EXISTS gps_track_officer_captured_uniq ON public.gps_track (officer_id, captured_at);
DROP INDEX IF EXISTS public.gps_track_officer_time;
CREATE INDEX IF NOT EXISTS gps_track_time ON public.gps_track (captured_at);

ALTER TABLE public.gps_track ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gps_pings ENABLE ROW LEVEL SECURITY;

-- Keeps the table from growing without limit: call occasionally, e.g. SELECT prune_gps_track(180);
CREATE OR REPLACE FUNCTION public.prune_gps_track(keep_days integer DEFAULT 180) RETURNS bigint
LANGUAGE sql SECURITY INVOKER SET search_path = public AS $$
  WITH gone AS (DELETE FROM public.gps_track WHERE captured_at < now() - make_interval(days => keep_days) RETURNING 1)
  SELECT count(*) FROM gone;
$$;
REVOKE ALL ON FUNCTION public.prune_gps_track(integer) FROM PUBLIC, anon, authenticated;
