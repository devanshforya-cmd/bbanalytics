-- Failure counters for sign-in protection: one per account (across every IP) and one per IP
-- (across every account). They reuse public.login_rate_limits; keys are HMAC hex so no
-- identifier or IP address is stored. Only the service role can call these functions.
CREATE INDEX IF NOT EXISTS login_rate_limits_window_idx ON public.login_rate_limits (window_started_at);

CREATE OR REPLACE FUNCTION public.rate_limit_status(p_key text, p_limit integer, p_window_seconds integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE r public.login_rate_limits; wait_seconds integer;
BEGIN
  IF p_limit < 1 OR p_window_seconds < 1 THEN RAISE EXCEPTION 'Invalid rate limit settings'; END IF;
  SELECT * INTO r FROM public.login_rate_limits WHERE key = p_key;
  IF NOT FOUND
     OR r.window_started_at <= now() - make_interval(secs => p_window_seconds)
     OR r.attempts < p_limit THEN
    RETURN jsonb_build_object('allowed', true, 'retryAfterSeconds', 0);
  END IF;
  wait_seconds := greatest(1, ceil(extract(epoch FROM (r.window_started_at + make_interval(secs => p_window_seconds) - now())))::integer);
  RETURN jsonb_build_object('allowed', false, 'retryAfterSeconds', wait_seconds);
END;
$$;

CREATE OR REPLACE FUNCTION public.rate_limit_record(p_key text, p_window_seconds integer)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF p_window_seconds < 1 THEN RAISE EXCEPTION 'Invalid rate limit settings'; END IF;
  DELETE FROM public.login_rate_limits WHERE window_started_at < now() - interval '1 day';
  INSERT INTO public.login_rate_limits AS limits(key, attempts, window_started_at)
  VALUES (p_key, 1, now())
  ON CONFLICT (key) DO UPDATE SET
    attempts = CASE WHEN limits.window_started_at <= now() - make_interval(secs => p_window_seconds) THEN 1 ELSE least(limits.attempts + 1, 1000000) END,
    window_started_at = CASE WHEN limits.window_started_at <= now() - make_interval(secs => p_window_seconds) THEN now() ELSE limits.window_started_at END;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rate_limit_status(text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.rate_limit_record(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rate_limit_status(text, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.rate_limit_record(text, integer) TO service_role;
