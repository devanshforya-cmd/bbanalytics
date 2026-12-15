package com.brandbucket.field.tracking;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * One position in the OwnTracks JSON shape the office server already understands
 * (POST /api/gps/owntracks), so the app needs no new server protocol.
 */
public final class FixMessage {
    private FixMessage() {}

    /**
     * @param speedKmh   negative when unknown
     * @param battery    percent, negative when unknown
     * @param trigger    "t" timer / moving, "p" heartbeat while standing still
     * @param conn       "w" wifi, "m" mobile, "o" offline
     */
    public static String build(double lat, double lon, float accuracyM, long timeMs, float speedKmh, int battery, String trigger, String conn) {
        JSONObject json = new JSONObject();
        try {
            json.put("_type", "location");
            json.put("lat", round6(lat));
            json.put("lon", round6(lon));
            json.put("tst", Math.floorDiv(timeMs, 1000L));
            if (accuracyM >= 0) json.put("acc", (int) Math.ceil(accuracyM));
            if (speedKmh >= 0) json.put("vel", (int) Math.round(speedKmh));
            if (battery >= 0 && battery <= 100) json.put("batt", battery);
            if (trigger != null && trigger.length() == 1) json.put("t", trigger);
            if (conn != null && conn.length() == 1) json.put("conn", conn);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        return json.toString();
    }

    private static double round6(double v) {
        return Math.round(v * 1_000_000d) / 1_000_000d;
    }
}
