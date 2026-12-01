-- Finished-day summaries for the GPS trail, so a month of kilometres and stoppage time is read, not
-- recomputed from tens of thousands of fixes on every page view. A summary is reused only while the
-- day's fix count and newest fix id still match (a phone that was offline sends its backlog late).
-- Written and read only by the server (service role); RLS stays on with no client policies.

CREATE TABLE IF NOT EXISTS public.gps_day_summary (
  officer_id   text        NOT NULL,
  day          date        NOT NULL,           -- Nepal calendar day
  fix_count    integer     NOT NULL,
  last_fix_id  bigint      NOT NULL,
  summary      jsonb       NOT NULL,
  computed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (officer_id, day)
);
ALTER TABLE public.gps_day_summary ENABLE ROW LEVEL SECURITY;

-- Which people have fixes on which Nepal days, with the count and newest id (for cache checks).
CREATE OR REPLACE FUNCTION public.gps_track_days(p_from timestamptz, p_to timestamptz, p_ids text[])
RETURNS TABLE (officer_id text, local_day date, fix_count bigint, last_id bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT t.officer_id, (t.captured_at AT TIME ZONE 'Asia/Kathmandu')::date, count(*), max(t.id)
  FROM public.gps_track t
  WHERE t.captured_at >= p_from AND t.captured_at < p_to AND t.officer_id = ANY (p_ids)
  GROUP BY 1, 2
$$;
REVOKE ALL ON FUNCTION public.gps_track_days(timestamptz, timestamptz, text[]) FROM PUBLIC, anon, authenticated;
