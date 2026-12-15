package com.brandbucket.field.tracking;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

import java.util.Arrays;
import java.util.HashSet;

public class TrackScheduleTest {
    /** Nepal local time (UTC+5:45) → epoch ms. */
    private static long nepal(int y, int m, int d, int hh, int mm) {
        long days = daysFromCivil(y, m, d);
        return days * 86_400_000L + (hh * 60L + mm) * 60_000L - TrackSchedule.NEPAL_OFFSET_MS;
    }

    private static long daysFromCivil(int y, int m, int d) {
        y -= m <= 2 ? 1 : 0;
        long era = Math.floorDiv(y, 400);
        long yoe = y - era * 400;
        long doy = (153L * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
        long doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        return era * 146097 + doe - 719468;
    }

    private static TrackSchedule hours(String... offDates) {
        return new TrackSchedule(true, false, true, 600, 1080, new HashSet<Integer>(Arrays.asList(6)), new HashSet<String>(Arrays.asList(offDates)), "");
    }

    @Test public void dateRoundTrip() {
        assertEquals("1970-01-01", TrackSchedule.dateOf(0));
        assertEquals("2026-12-15", TrackSchedule.dateOf(daysFromCivil(2026, 12, 15)));
        assertEquals("2024-02-29", TrackSchedule.dateOf(daysFromCivil(2024, 2, 29)));
    }

    @Test public void activeOnlyInsideHours() {
        TrackSchedule s = hours();
        // Tuesday 15 Dec 2026 (not Saturday)
        assertFalse(s.isActive(nepal(2026, 12, 15, 9, 59)));
        assertTrue(s.isActive(nepal(2026, 12, 15, 10, 0)));
        assertTrue(s.isActive(nepal(2026, 12, 15, 17, 59)));
        assertFalse(s.isActive(nepal(2026, 12, 15, 18, 0)));
    }

    @Test public void nepalMidnightUsesNepalDateNotUtc() {
        // 00:30 Nepal on a Tuesday is still Monday in UTC; the hours must follow Nepal time.
        TrackSchedule s = new TrackSchedule(true, false, true, 0, 60, new HashSet<Integer>(), null, "");
        assertTrue(s.isActive(nepal(2026, 12, 15, 0, 30)));
        assertFalse(s.isActive(nepal(2026, 12, 15, 1, 0)));
    }

    @Test public void saturdayIsOff() {
        assertFalse(hours().isActive(nepal(2026, 12, 19, 12, 0))); // Saturday
        assertTrue(hours().isActive(nepal(2026, 12, 20, 12, 0)));  // Sunday
    }

    @Test public void holidayAndPausedDayAreOff() {
        assertFalse(hours("2026-12-15").isActive(nepal(2026, 12, 15, 12, 0)));
        TrackSchedule paused = new TrackSchedule(true, false, true, 600, 1080, new HashSet<Integer>(), null, "2026-12-15");
        assertFalse(paused.isActive(nepal(2026, 12, 15, 12, 0)));
        assertTrue(paused.isActive(nepal(2026, 12, 16, 12, 0)));
    }

    @Test public void manualOverridesHours() {
        TrackSchedule s = new TrackSchedule(true, true, true, 600, 1080, new HashSet<Integer>(Arrays.asList(6)), null, "");
        assertTrue(s.isActive(nepal(2026, 12, 19, 23, 0)));
    }

    @Test public void disabledIsNeverActive() {
        assertFalse(new TrackSchedule(false, true, true, 0, 1439, null, null, "").isActive(nepal(2026, 12, 15, 12, 0)));
        assertFalse(TrackSchedule.off().isActive(nepal(2026, 12, 15, 12, 0)));
    }

    @Test public void nextChangeFindsStartAndEnd() {
        TrackSchedule s = hours();
        assertEquals(nepal(2026, 12, 15, 10, 0), s.nextChangeMs(nepal(2026, 12, 15, 8, 0)));
        assertEquals(nepal(2026, 12, 15, 18, 0), s.nextChangeMs(nepal(2026, 12, 15, 12, 0)));
    }

    @Test public void nextChangeSkipsDaysOffButIsCapped() {
        TrackSchedule s = hours();
        long fridayEvening = nepal(2026, 12, 18, 19, 0);
        // Saturday is off, the next real start is Sunday 10:00, which is more than 6 h away, so the wait is capped.
        assertEquals(fridayEvening + TrackSchedule.MAX_WAIT_MS, s.nextChangeMs(fridayEvening));
        long saturdayNoon = nepal(2026, 12, 19, 12, 0);
        assertEquals(saturdayNoon + TrackSchedule.MAX_WAIT_MS, s.nextChangeMs(saturdayNoon));
        // Sunday morning, 1 h before opening, is within the cap.
        assertEquals(nepal(2026, 12, 20, 10, 0), s.nextChangeMs(nepal(2026, 12, 20, 9, 0)));
    }

    @Test public void jsonRoundTripAndBadInput() throws Exception {
        TrackSchedule s = TrackSchedule.fromJson(new JSONObject("{\"enabled\":true,\"auto\":true,\"start\":\"09:30\",\"end\":\"17:45\",\"offDays\":[6,0,9],\"offDates\":[\"2026-12-25\",\"nope\"],\"pausedDate\":\"2026-12-15\"}"));
        assertEquals(570, s.startMin);
        assertEquals(1065, s.endMin);
        assertEquals(new HashSet<Integer>(Arrays.asList(6, 0)), s.offDays);
        assertEquals(new HashSet<String>(Arrays.asList("2026-12-25")), s.offDates);
        TrackSchedule again = TrackSchedule.fromJson(s.toJson());
        assertEquals(s.startMin, again.startMin);
        assertEquals(s.offDays, again.offDays);
        assertEquals("2026-12-15", again.pausedDate);
        // garbage falls back to sane hours, and an end before the start is repaired
        TrackSchedule bad = TrackSchedule.fromJson(new JSONObject("{\"enabled\":true,\"start\":\"25:00\",\"end\":\"09:00\"}"));
        assertEquals(600, bad.startMin);
        assertTrue(bad.endMin > bad.startMin);
    }
}
