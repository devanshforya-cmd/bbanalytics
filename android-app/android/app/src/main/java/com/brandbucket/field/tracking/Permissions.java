package com.brandbucket.field.tracking;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.PowerManager;

import androidx.core.content.ContextCompat;

public final class Permissions {
    private Permissions() {}

    public static boolean location(Context context) {
        return ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    /** Before Android 10 "while in use" and "all the time" are one permission. */
    public static boolean background(Context context) {
        return Build.VERSION.SDK_INT < 29 || ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    public static boolean notifications(Context context) {
        return Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    public static boolean canRunInBackground(Context context) {
        return location(context) && background(context);
    }

    /** "Unrestricted" battery use: the one setting that stops phone makers from killing the service. */
    public static boolean batteryUnrestricted(Context context) {
        if (Build.VERSION.SDK_INT < 23) return true;
        PowerManager power = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        return power != null && power.isIgnoringBatteryOptimizations(context.getPackageName());
    }
}
