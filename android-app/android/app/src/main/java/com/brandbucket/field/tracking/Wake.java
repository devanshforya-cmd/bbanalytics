package com.brandbucket.field.tracking;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.core.content.ContextCompat;

/** The alarm that starts tracking again at the next working period, and a safety net if the system stops the service. */
public final class Wake {
    private Wake() {}

    private static PendingIntent intent(Context context) {
        Intent intent = new Intent(context, WakeReceiver.class).setAction("com.brandbucket.field.WAKE");
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        return PendingIntent.getBroadcast(context, 7, intent, flags);
    }

    public static void arm(Context context, long atMs) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarms == null) return;
        long at = Math.max(atMs, System.currentTimeMillis() + 2000);
        try {
            if (Build.VERSION.SDK_INT >= 31 && !alarms.canScheduleExactAlarms()) alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent(context));
            else if (Build.VERSION.SDK_INT >= 23) alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent(context));
            else alarms.setExact(AlarmManager.RTC_WAKEUP, at, intent(context));
        } catch (SecurityException e) {
            alarms.set(AlarmManager.RTC_WAKEUP, at, intent(context));
        }
    }

    public static void cancel(Context context) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarms != null) alarms.cancel(intent(context));
    }

    /** Starts the service if the person has tracking switched on and a working period is now (or soon). Never throws. */
    public static void startIfWanted(Context context) {
        try {
            TrackerStore store = TrackerStore.get(context);
            if (!store.isPaired() || store.authFailed()) return;
            TrackSchedule schedule = store.schedule();
            if (!schedule.enabled) return;
            long now = System.currentTimeMillis();
            if (schedule.isActive(now) || store.queue().size() > 0) {
                // From the background, Android 10+ only lets a location service see the position when "all the time" is allowed.
                if (!Permissions.canRunInBackground(context)) {
                    store.setLastError("Allow location \"all the time\" so tracking can restart by itself.");
                    return;
                }
                ContextCompat.startForegroundService(context, new Intent(context, TrackingService.class).setAction(TrackingService.ACTION_EVALUATE));
            } else {
                arm(context, schedule.nextChangeMs(now));
            }
        } catch (RuntimeException e) {
            // Starting a foreground service from the background can be refused (new Android versions); the next app open fixes it.
            try {
                TrackerStore.get(context).setLastError("Could not start in the background. Open the app once.");
            } catch (RuntimeException ignored) { /* nothing more to do */ }
        }
    }
}
