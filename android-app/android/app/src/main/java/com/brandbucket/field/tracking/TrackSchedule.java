package com.brandbucket.field.tracking;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.HashSet;
import java.util.Set;

/**
 * When the phone should be reporting. The website works this out from the person's working hours,
 * days off, holidays and "end my day" choice and hands the result down; the service then starts and
 * stops itself by this schedule, so a rider who never opens the app in the morning is still tracked.
 * Pure Java (no Android classes) so it is covered by ordinary unit tests. Nepal time is UTC+5:45, no DST.
 */
public final class TrackSchedule {
    public static final long NEPAL_OFFSET_MS = (5 * 60 + 45) * 60_000L;
    private static final long DAY_MS = 86_400_000L;
    /** The longest the service waits before asking the schedule again (clock changes, settings changes). */
    public static final long MAX_WAIT_MS = 6 * 3_600_000L;

    /** Off switch: not a field officer, or the person turned sharing off. */
    public final boolean enabled;
    /** Share around the clock until switched off ("I am on duty now"), whatever the hours say. */
    public final boolean manual;
    /** Share automatically inside working hours. */
    public final boolean auto;
    public final int startMin;
    public final int endMin;
    /** 0 = Sunday … 6 = Saturday. */
    public final Set<Integer> offDays;
    /** "2026-12-25" style Nepal dates that are holidays or leave. */
    public final Set<String> offDates;
    /** The Nepal date on which the person ended their day early. */
    public final String pausedDate;

    public TrackSchedule(boolean enabled, boolean manual, boolean auto, int startMin, int endMin, Set<Integer> offDays, Set<String> offDates, String pausedDate) {
        this.enabled = enabled;
        this.manual = manual;
        this.auto = auto;
        this.startMin = startMin;
        this.endMin = endMin;
        this.offDays = offDays == null ? new HashSet<Integer>() : offDays;
        this.offDates = offDates == null ? new HashSet<String>() : offDates;
        this.pausedDate = pausedDate == null ? "" : pausedDate;
    }

    public static TrackSchedule off() {
        return new TrackSchedule(false, false, false, 600, 1080, null, null, "");
    }

    /** "10:00" → 600; anything else → fallback. */
    public static int minutes(String hhmm, int fallback) {
        if (hhmm == null || hhmm.length() != 5 || hhmm.charAt(2) != ':') return fallback;
        try {
            int h = Integer.parseInt(hhmm.substring(0, 2));
            int m = Integer.parseInt(hhmm.substring(3, 5));
            return h < 0 || h > 23 || m < 0 || m > 59 ? fallback : h * 60 + m;
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    public static TrackSchedule fromJson(JSONObject json) {
        if (json == null) return off();
        Set<Integer> days = new HashSet<Integer>();
        JSONArray rawDays = json.optJSONArray("offDays");
        for (int i = 0; rawDays != null && i < rawDays.length() && i < 7; i++) {
            int d = rawDays.optInt(i, -1);
            if (d >= 0 && d <= 6) days.add(d);
        }
        Set<String> dates = new HashSet<String>();
        JSONArray rawDates = json.optJSONArray("offDates");
        for (int i = 0; rawDates != null && i < rawDates.length() && i < 400; i++) {
            String d = rawDates.optString(i, "");
            if (d.length() == 10 && d.charAt(4) == '-' && d.charAt(7) == '-') dates.add(d);
        }
        int start = minutes(json.optString("start", ""), 600);
        int end = minutes(json.optString("end", ""), 1080);
        if (end <= start) end = Math.min(1439, start + 60);
        String paused = json.optString("pausedDate", "");
        return new TrackSchedule(json.optBoolean("enabled", false), json.optBoolean("manual", false), json.optBoolean("auto", true), start, end, days, dates, paused.length() == 10 ? paused : "");
    }

    public JSONObject toJson() {
        JSONObject json = new JSONObject();
        try {
            json.put("enabled", enabled).put("manual", manual).put("auto", auto);
            json.put("start", String.format(java.util.Locale.US, "%02d:%02d", startMin / 60, startMin % 60));
            json.put("end", String.format(java.util.Locale.US, "%02d:%02d", endMin / 60, endMin % 60));
            JSONArray days = new JSONArray();
            for (int d : offDays) days.put(d);
            JSONArray dates = new JSONArray();
            for (String d : offDates) dates.put(d);
            json.put("offDays", days).put("offDates", dates).put("pausedDate", pausedDate);
        } catch (JSONException ignored) {
            // keys are constants; cannot happen
        }
        return json;
    }

    private boolean worksOn(long epochDay) {
        int weekday = (int) Math.floorMod(epochDay + 4, 7L); // 1970-01-01 was a Thursday
        String date = dateOf(epochDay);
        return !offDays.contains(weekday) && !offDates.contains(date) && !date.equals(pausedDate);
    }

    /** Should the phone be reporting at this moment? */
    public boolean isActive(long nowMs) {
        if (!enabled) return false;
        if (manual) return true;
        if (!auto) return false;
        long local = nowMs + NEPAL_OFFSET_MS;
        long epochDay = Math.floorDiv(local, DAY_MS);
        int minute = (int) (Math.floorMod(local, DAY_MS) / 60_000L);
        return worksOn(epochDay) && minute >= startMin && minute < endMin;
    }

    /** The next moment the answer to {@link #isActive} can change; never more than {@link #MAX_WAIT_MS} away. */
    public long nextChangeMs(long nowMs) {
        long cap = nowMs + MAX_WAIT_MS;
        if (!enabled || manual || !auto) return cap;
        long local = nowMs + NEPAL_OFFSET_MS;
        long today = Math.floorDiv(local, DAY_MS);
        long best = cap;
        for (int d = 0; d <= 8; d++) {
            long epochDay = today + d;
            if (!worksOn(epochDay)) continue;
            long dayStartUtc = epochDay * DAY_MS - NEPAL_OFFSET_MS;
            long start = dayStartUtc + startMin * 60_000L;
            long end = dayStartUtc + endMin * 60_000L;
            if (start > nowMs) { best = Math.min(best, start); break; }
            if (end > nowMs) { best = Math.min(best, end); break; }
        }
        return Math.max(best, nowMs + 1000);
    }

    /** "2026-12-25" for a day counted from 1970-01-01 (civil-from-days; java.time needs API 26). */
    public static String dateOf(long epochDay) {
        long z = epochDay + 719468;
        long era = Math.floorDiv(z, 146097L);
        long doe = z - era * 146097;
        long yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
        long y = yoe + era * 400;
        long doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        long mp = (5 * doy + 2) / 153;
        long dd = doy - (153 * mp + 2) / 5 + 1;
        long mm = mp < 10 ? mp + 3 : mp - 9;
        if (mm <= 2) y++;
        return String.format(java.util.Locale.US, "%04d-%02d-%02d", y, mm, dd);
    }

    public static String nepalDate(long nowMs) {
        return dateOf(Math.floorDiv(nowMs + NEPAL_OFFSET_MS, DAY_MS));
    }
}
