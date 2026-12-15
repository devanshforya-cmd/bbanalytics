package com.brandbucket.field.tracking;

/**
 * Which fixes are worth keeping. A fix is recorded when the person has moved, or as a heartbeat when
 * they have stood still for a while (so the office sees a live dot and a stop's length, not a gap).
 * Fixes that are too inaccurate, out of order, or from a mock-location app never get this far.
 */
public final class SendPolicy {
    /** Worse than this is a wandering dot, not a position. */
    public static final float MAX_ACCURACY_M = 100f;
    /** Moved at least this far (or half the reported accuracy, if that is larger) to count as movement. */
    public static final float MIN_MOVE_M = 20f;
    public static final long MIN_GAP_MS = 8_000L;
    /** Stood still: one fix this often keeps the live dot fresh without filling the database. */
    public static final long HEARTBEAT_MS = 180_000L;
    /** No movement for this long means the phone is resting: ask for fixes less often to save battery. */
    public static final long STILL_AFTER_MS = 150_000L;

    public enum Decision { DROP, MOVE, HEARTBEAT }

    private boolean hasLast;
    private double lastLat;
    private double lastLon;
    private long lastTime;
    private long lastMovedAt;

    public Decision decide(double lat, double lon, float accuracyM, long timeMs) {
        if (Double.isNaN(lat) || Double.isNaN(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return Decision.DROP;
        if (accuracyM < 0 || accuracyM > MAX_ACCURACY_M) return Decision.DROP;
        if (!hasLast) {
            remember(lat, lon, timeMs, true);
            return Decision.MOVE;
        }
        if (timeMs <= lastTime) return Decision.DROP;
        double moved = distanceM(lastLat, lastLon, lat, lon);
        double threshold = Math.max(MIN_MOVE_M, Math.min(accuracyM, 100f) * 0.5);
        if (moved >= threshold && timeMs - lastTime >= MIN_GAP_MS) {
            remember(lat, lon, timeMs, true);
            return Decision.MOVE;
        }
        if (timeMs - lastTime >= HEARTBEAT_MS) {
            remember(lat, lon, timeMs, false);
            return Decision.HEARTBEAT;
        }
        return Decision.DROP;
    }

    /** True once the phone has not moved for {@link #STILL_AFTER_MS}. */
    public boolean isStill(long nowMs) {
        return hasLast && nowMs - lastMovedAt >= STILL_AFTER_MS;
    }

    public void reset() {
        hasLast = false;
    }

    private void remember(double lat, double lon, long timeMs, boolean moved) {
        hasLast = true;
        lastLat = lat;
        lastLon = lon;
        lastTime = timeMs;
        if (moved) lastMovedAt = timeMs;
    }

    /** Great-circle distance in metres. */
    public static double distanceM(double lat1, double lon1, double lat2, double lon2) {
        double r = 6_371_000d;
        double p1 = Math.toRadians(lat1), p2 = Math.toRadians(lat2);
        double dp = p2 - p1, dl = Math.toRadians(lon2 - lon1);
        double a = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
        return 2 * r * Math.asin(Math.min(1d, Math.sqrt(a)));
    }
}
