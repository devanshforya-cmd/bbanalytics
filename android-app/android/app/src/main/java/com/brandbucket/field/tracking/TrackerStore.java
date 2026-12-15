package com.brandbucket.field.tracking;

import android.content.Context;
import android.content.SharedPreferences;

import androidx.security.crypto.EncryptedSharedPreferences;
import androidx.security.crypto.MasterKey;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;

/**
 * What the app remembers: the private tracking key (encrypted with a key held in the phone's
 * hardware-backed keystore), the schedule, and a few status lines for the setup screen.
 */
public final class TrackerStore {
    private static final String FILE = "bb_tracker_secure";
    private static TrackerStore instance;

    private final SharedPreferences prefs;
    private final FixQueue queue;

    public static synchronized TrackerStore get(Context context) {
        if (instance == null) instance = new TrackerStore(context.getApplicationContext());
        return instance;
    }

    private TrackerStore(Context context) {
        SharedPreferences opened;
        try {
            opened = open(context);
        } catch (Exception first) {
            // The keystore key can be lost (backup restore, lock-screen reset). Start clean; the website pairs again by itself.
            //noinspection ResultOfMethodCallIgnored
            new File(context.getApplicationInfo().dataDir + "/shared_prefs/" + FILE + ".xml").delete();
            try {
                opened = open(context);
            } catch (Exception second) {
                throw new IllegalStateException("Secure storage is unavailable on this phone", second);
            }
        }
        prefs = opened;
        queue = new FixQueue(new File(context.getFilesDir(), "bb_fix_queue.txt"), 12_000);
    }

    private static SharedPreferences open(Context context) throws Exception {
        MasterKey key = new MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build();
        return EncryptedSharedPreferences.create(context, FILE, key,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM);
    }

    public FixQueue queue() { return queue; }

    // ---- pairing -------------------------------------------------------------------------

    public synchronized boolean isPaired() {
        return !prefs.getString("token", "").isEmpty() && !prefs.getString("userId", "").isEmpty() && !prefs.getString("baseUrl", "").isEmpty();
    }

    /** A different person on the same phone must never inherit the last person's waiting positions. */
    public synchronized void pair(String baseUrl, String userId, String token, long pairedAt) {
        if (!userId.equals(prefs.getString("userId", ""))) queue.clear();
        prefs.edit().putString("baseUrl", baseUrl).putString("userId", userId).putString("token", token)
                .putLong("pairedAt", pairedAt).putBoolean("authFailed", false).putString("lastError", "").apply();
    }

    public synchronized void reset() {
        queue.clear();
        prefs.edit().clear().apply();
    }

    public String baseUrl() { return prefs.getString("baseUrl", ""); }
    public String userId() { return prefs.getString("userId", ""); }
    public String token() { return prefs.getString("token", ""); }
    public long pairedAt() { return prefs.getLong("pairedAt", 0); }

    // ---- schedule ------------------------------------------------------------------------

    public synchronized void setSchedule(TrackSchedule schedule) {
        prefs.edit().putString("schedule", schedule.toJson().toString()).apply();
    }

    public synchronized TrackSchedule schedule() {
        String raw = prefs.getString("schedule", "");
        if (raw.isEmpty()) return TrackSchedule.off();
        try {
            return TrackSchedule.fromJson(new JSONObject(raw));
        } catch (JSONException e) {
            return TrackSchedule.off();
        }
    }

    // ---- status --------------------------------------------------------------------------

    public boolean authFailed() { return prefs.getBoolean("authFailed", false); }
    public void setAuthFailed(boolean failed) { prefs.edit().putBoolean("authFailed", failed).apply(); }
    public long lastFixAt() { return prefs.getLong("lastFixAt", 0); }
    public float lastAccuracy() { return prefs.getFloat("lastAccuracy", -1f); }
    public void setLastFix(long at, float accuracy) { prefs.edit().putLong("lastFixAt", at).putFloat("lastAccuracy", accuracy).apply(); }
    public long lastUploadAt() { return prefs.getLong("lastUploadAt", 0); }
    public void setLastUpload(long at) { prefs.edit().putLong("lastUploadAt", at).putString("lastError", "").apply(); }
    public String lastError() { return prefs.getString("lastError", ""); }
    public void setLastError(String message) { prefs.edit().putString("lastError", message == null ? "" : message).apply(); }
    public int mockDropped() { return prefs.getInt("mockDropped", 0); }
    public void countMock() { prefs.edit().putInt("mockDropped", prefs.getInt("mockDropped", 0) + 1).apply(); }
}
