package com.brandbucket.field.tracking;

/** How long to wait before the next upload attempt after failures in a row. */
public final class Backoff {
    private Backoff() {}

    public static long delayMs(int failures) {
        if (failures <= 0) return 0;
        long delay = 10_000L << Math.min(failures - 1, 6); // 10 s, 20 s, 40 s … 640 s
        return Math.min(delay, 10 * 60_000L);
    }
}
