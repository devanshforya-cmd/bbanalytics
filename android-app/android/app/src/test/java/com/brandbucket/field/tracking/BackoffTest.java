package com.brandbucket.field.tracking;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class BackoffTest {
    @Test public void growsThenStops() {
        assertEquals(0, Backoff.delayMs(0));
        assertEquals(10_000, Backoff.delayMs(1));
        assertEquals(20_000, Backoff.delayMs(2));
        assertEquals(40_000, Backoff.delayMs(3));
        assertEquals(600_000, Backoff.delayMs(7));
        assertEquals(600_000, Backoff.delayMs(500));
    }
}
