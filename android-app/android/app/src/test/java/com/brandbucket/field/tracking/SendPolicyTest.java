package com.brandbucket.field.tracking;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class SendPolicyTest {
    private static final double LAT = 27.7172, LON = 85.3240;
    // ~0.000009 degrees of latitude is one metre
    private static double north(double metres) { return LAT + metres * 0.000009; }

    @Test public void firstGoodFixIsKept() {
        assertEquals(SendPolicy.Decision.MOVE, new SendPolicy().decide(LAT, LON, 8f, 1_000_000L));
    }

    @Test public void inaccurateOrBrokenFixesAreDropped() {
        SendPolicy p = new SendPolicy();
        assertEquals(SendPolicy.Decision.DROP, p.decide(LAT, LON, 250f, 1_000_000L));
        assertEquals(SendPolicy.Decision.DROP, p.decide(LAT, LON, -1f, 1_000_000L));
        assertEquals(SendPolicy.Decision.DROP, p.decide(Double.NaN, LON, 5f, 1_000_000L));
        assertEquals(SendPolicy.Decision.DROP, p.decide(95, LON, 5f, 1_000_000L));
    }

    @Test public void jitterWhileStandingStillIsDropped() {
        SendPolicy p = new SendPolicy();
        p.decide(LAT, LON, 8f, 1_000_000L);
        assertEquals(SendPolicy.Decision.DROP, p.decide(north(6), LON, 8f, 1_030_000L));
        assertEquals(SendPolicy.Decision.DROP, p.decide(north(12), LON, 8f, 1_060_000L));
    }

    @Test public void movementIsKept() {
        SendPolicy p = new SendPolicy();
        p.decide(LAT, LON, 8f, 1_000_000L);
        assertEquals(SendPolicy.Decision.MOVE, p.decide(north(40), LON, 8f, 1_020_000L));
    }

    @Test public void poorAccuracyNeedsALongerMoveToCount() {
        SendPolicy p = new SendPolicy();
        p.decide(LAT, LON, 8f, 1_000_000L);
        // accuracy 80 m: a 30 m shift is inside the noise (needs 40 m), 45 m is not
        assertEquals(SendPolicy.Decision.DROP, p.decide(north(30), LON, 80f, 1_020_000L));
        assertEquals(SendPolicy.Decision.MOVE, p.decide(north(45), LON, 80f, 1_040_000L));
    }

    @Test public void tooSoonAfterTheLastOneIsDropped() {
        SendPolicy p = new SendPolicy();
        p.decide(LAT, LON, 8f, 1_000_000L);
        assertEquals(SendPolicy.Decision.DROP, p.decide(north(100), LON, 8f, 1_003_000L));
    }

    @Test public void heartbeatWhenStandingStill() {
        SendPolicy p = new SendPolicy();
        p.decide(LAT, LON, 8f, 1_000_000L);
        assertEquals(SendPolicy.Decision.DROP, p.decide(LAT, LON, 8f, 1_000_000L + 120_000L));
        assertEquals(SendPolicy.Decision.HEARTBEAT, p.decide(LAT, LON, 8f, 1_000_000L + 181_000L));
    }

    @Test public void outOfOrderFixIsDropped() {
        SendPolicy p = new SendPolicy();
        p.decide(LAT, LON, 8f, 1_000_000L);
        assertEquals(SendPolicy.Decision.DROP, p.decide(north(500), LON, 8f, 999_000L));
    }

    @Test public void stillnessAfterTwoAndAHalfMinutes() {
        SendPolicy p = new SendPolicy();
        p.decide(LAT, LON, 8f, 1_000_000L);
        assertFalse(p.isStill(1_000_000L + 100_000L));
        assertTrue(p.isStill(1_000_000L + 151_000L));
        p.decide(north(50), LON, 8f, 1_000_000L + 160_000L); // moving again
        assertFalse(p.isStill(1_000_000L + 161_000L));
    }

    @Test public void distanceIsRoughlyRight() {
        assertEquals(111_195, SendPolicy.distanceM(0, 0, 1, 0), 200);
        assertEquals(0, SendPolicy.distanceM(LAT, LON, LAT, LON), 1e-9);
    }
}
