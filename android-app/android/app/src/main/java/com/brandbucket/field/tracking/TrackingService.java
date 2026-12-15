package com.brandbucket.field.tracking;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

import com.brandbucket.field.MainActivity;
import com.brandbucket.field.R;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;
import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * The part that keeps working with the screen off. A foreground service (so the phone does not stop
 * it), asking Google's fused location provider for high-accuracy fixes, keeping each one in a file on
 * the phone, and posting them to the office server as soon as there is signal. It starts and stops by
 * the schedule the website handed down, and carries on after a restart.
 */
public class TrackingService extends Service {
    public static final String ACTION_EVALUATE = "com.brandbucket.field.EVALUATE";
    public static final String ACTION_STOP = "com.brandbucket.field.STOP";

    private static final String CHANNEL = "bb_tracking";
    private static final int NOTIFICATION_ID = 4107;
    /** Positions asked for while moving / while standing still. */
    private static final long MOVING_INTERVAL_MS = 15_000L;
    private static final long STILL_INTERVAL_MS = 60_000L;
    /** After working hours end, keep trying to send what is left for this long. */
    private static final long FLUSH_GRACE_MS = 30 * 60_000L;
    private static final long RECHECK_MS = 5 * 60_000L;
    private static final long WATCHDOG_MS = 15 * 60_000L;
    private static final long STALE_FIX_MS = 5 * 60_000L;
    private static final long KEEP_UNSENT_MS = 60L * 3_600_000L; // the server takes 72 h; keep a safe margin

    public static volatile boolean running;

    private TrackerStore store;
    private HandlerThread thread;
    private Handler handler;
    private ExecutorService network;
    private final AtomicBoolean draining = new AtomicBoolean(false);
    private final SendPolicy policy = new SendPolicy();
    private Source source;
    private boolean stillMode;
    private int failures;
    private long flushUntil;
    private long lastNotificationAt;
    private ConnectivityManager.NetworkCallback networkCallback;
    private String clientName = "BrandBucketField";

    private final Runnable evaluateTask = new Runnable() { @Override public void run() { evaluate(); } };
    private final Runnable drainTask = new Runnable() { @Override public void run() { kickDrain(); } };

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        store = TrackerStore.get(this);
        thread = new HandlerThread("bb-tracking");
        thread.start();
        handler = new Handler(thread.getLooper());
        network = Executors.newSingleThreadExecutor();
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            clientName = "BrandBucketField/" + info.versionName + " (Android " + Build.VERSION.SDK_INT + ")";
        } catch (Exception ignored) { /* the default name is fine */ }
        createChannel();
        watchNetwork();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // Must go on screen within seconds of being started, whatever else happens.
        try {
            enterForeground(notification(describe()));
        } catch (RuntimeException e) {
            store.setLastError("Android would not start the location service. Open the app and allow location.");
            stopSelf();
            return START_NOT_STICKY;
        }
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            shutdown();
            return START_NOT_STICKY;
        }
        handler.removeCallbacks(evaluateTask);
        handler.post(evaluateTask);
        return START_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // Swiping the app away from recent apps must not end tracking.
        Wake.arm(this, System.currentTimeMillis() + 3000);
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        running = false;
        stopLocation();
        if (networkCallback != null) {
            try { ((ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE)).unregisterNetworkCallback(networkCallback); } catch (RuntimeException ignored) { /* already gone */ }
        }
        handler.removeCallbacksAndMessages(null);
        network.shutdownNow();
        thread.quitSafely();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) { return null; }

    // ---- deciding whether to be locating ---------------------------------------------------

    private void evaluate() {
        if (!store.isPaired() || store.authFailed()) { shutdown(); return; }
        TrackSchedule schedule = store.schedule();
        long now = System.currentTimeMillis();
        boolean wanted = schedule.isActive(now);
        boolean allowed = Permissions.location(this);
        boolean waiting = store.queue().size() > 0;

        if (wanted && allowed) {
            flushUntil = 0;
            startLocation();
        } else {
            stopLocation();
            if (!allowed && wanted) store.setLastError("Location permission is off. Open the app and allow it.");
            if (waiting && flushUntil == 0) flushUntil = now + FLUSH_GRACE_MS;
            if (!waiting || now > flushUntil) {
                // Nothing to do until the next working period: let the alarm bring the service back.
                if (schedule.enabled) Wake.arm(this, schedule.nextChangeMs(now)); else Wake.cancel(this);
                shutdown();
                return;
            }
        }
        // The alarm doubles as a safety net: if the phone ever stops the service, it starts again within 15 minutes.
        Wake.arm(this, Math.min(schedule.nextChangeMs(now), now + WATCHDOG_MS));
        handler.removeCallbacks(evaluateTask);
        handler.postDelayed(evaluateTask, Math.min(Math.max(schedule.nextChangeMs(now) - now, 5_000L), RECHECK_MS));
        if (waiting) kickDrain();
        refreshNotification(true);
    }

    private void shutdown() {
        stopLocation();
        try { ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE); } catch (RuntimeException ignored) { /* not in the foreground */ }
        stopSelf();
    }

    // ---- locating --------------------------------------------------------------------------

    @SuppressLint("MissingPermission")
    private void startLocation() {
        long interval = stillMode ? STILL_INTERVAL_MS : MOVING_INTERVAL_MS;
        if (source != null) return;
        try {
            source = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(this) == ConnectionResult.SUCCESS ? new FusedSource() : new PlatformSource();
            source.start(interval, handler.getLooper());
        } catch (SecurityException e) {
            source = null;
            store.setLastError("Location permission is off. Open the app and allow it.");
        }
    }

    private void stopLocation() {
        if (source != null) {
            try { source.stop(); } catch (RuntimeException ignored) { /* already stopped */ }
            source = null;
        }
    }

    private void onLocation(Location location) {
        long now = System.currentTimeMillis();
        long time = location.getTime() > 0 ? location.getTime() : now;
        if (now - time > STALE_FIX_MS) return; // a cached position from before tracking began
        boolean mock = Build.VERSION.SDK_INT >= 31 ? location.isMock() : location.isFromMockProvider();
        if (mock) {
            store.countMock();
            store.setLastError("A fake-location app is on, so positions are not recorded.");
            return;
        }
        float accuracy = location.hasAccuracy() ? location.getAccuracy() : -1f;
        SendPolicy.Decision decision = policy.decide(location.getLatitude(), location.getLongitude(), accuracy, time);

        boolean still = policy.isStill(now);
        if (still != stillMode && source != null) {
            // Standing still: ask for fixes less often so the battery lasts the day; fast again when moving.
            stillMode = still;
            stopLocation();
            startLocation();
        }
        if (decision == SendPolicy.Decision.DROP) return;

        float speedKmh = location.hasSpeed() ? location.getSpeed() * 3.6f : -1f;
        String json = FixMessage.build(location.getLatitude(), location.getLongitude(), accuracy, time, speedKmh, batteryPercent(),
                decision == SendPolicy.Decision.MOVE ? "t" : "p", connectionKind());
        store.queue().add(time, json);
        store.setLastFix(time, accuracy);
        kickDrain();
        refreshNotification(false);
    }

    private interface Source {
        void start(long intervalMs, Looper looper);
        void stop();
    }

    private final class FusedSource implements Source {
        private final FusedLocationProviderClient client = LocationServices.getFusedLocationProviderClient(TrackingService.this);
        private final LocationCallback callback = new LocationCallback() {
            @Override public void onLocationResult(@NonNull LocationResult result) {
                for (Location location : result.getLocations()) onLocation(location);
            }
        };

        @SuppressLint("MissingPermission")
        @Override public void start(long intervalMs, Looper looper) {
            LocationRequest request = new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, intervalMs)
                    .setMinUpdateIntervalMillis(intervalMs / 2).setWaitForAccurateLocation(false).build();
            client.requestLocationUpdates(request, callback, looper);
        }

        @Override public void stop() { client.removeLocationUpdates(callback); }
    }

    /** Phones without Google Play services: the system's own GPS and network providers. */
    private final class PlatformSource implements Source {
        private final LocationManager manager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        private final LocationListener listener = new LocationListener() {
            @Override public void onLocationChanged(@NonNull Location location) { onLocation(location); }
            @Override public void onStatusChanged(String provider, int status, Bundle extras) { /* unused */ }
            @Override public void onProviderEnabled(@NonNull String provider) { /* unused */ }
            @Override public void onProviderDisabled(@NonNull String provider) { /* unused */ }
        };

        @SuppressLint("MissingPermission")
        @Override public void start(long intervalMs, Looper looper) {
            if (manager.getAllProviders().contains(LocationManager.GPS_PROVIDER)) manager.requestLocationUpdates(LocationManager.GPS_PROVIDER, intervalMs, 0f, listener, looper);
            if (manager.getAllProviders().contains(LocationManager.NETWORK_PROVIDER)) manager.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, intervalMs, 0f, listener, looper);
        }

        @Override public void stop() { manager.removeUpdates(listener); }
    }

    // ---- uploading -------------------------------------------------------------------------

    private void kickDrain() {
        if (!draining.compareAndSet(false, true)) return;
        try {
            network.execute(new Runnable() { @Override public void run() { try { drain(); } finally { draining.set(false); } } });
        } catch (RuntimeException e) {
            draining.set(false);
        }
    }

    private void drain() {
        FixQueue queue = store.queue();
        queue.dropOlderThan(System.currentTimeMillis() - KEEP_UNSENT_MS);
        Uploader uploader = new Uploader(store.baseUrl(), store.userId(), store.token(), clientName, false);
        while (true) {
            List<FixQueue.Entry> batch = queue.peek(50);
            if (batch.isEmpty()) break;
            List<String> messages = new ArrayList<String>();
            List<Long> ids = new ArrayList<Long>();
            for (FixQueue.Entry entry : batch) { messages.add(entry.json); ids.add(entry.id); }
            Uploader.Result result = uploader.upload(messages);
            if (result == Uploader.Result.OK) {
                queue.remove(ids);
                store.setLastUpload(System.currentTimeMillis());
                failures = 0;
            } else if (result == Uploader.Result.REJECT) {
                queue.remove(ids);
                store.setLastError("The server refused some positions.");
            } else if (result == Uploader.Result.AUTH) {
                store.setAuthFailed(true);
                store.setLastError("The office refused this phone's key. Open the app to reconnect.");
                handler.post(evaluateTask);
                return;
            } else {
                failures++;
                store.setLastError("No signal. Positions are kept and will be sent when it returns.");
                handler.removeCallbacks(drainTask);
                handler.postDelayed(drainTask, Backoff.delayMs(failures));
                return;
            }
        }
        handler.post(new Runnable() { @Override public void run() { refreshNotification(true); if (!store.schedule().isActive(System.currentTimeMillis())) evaluate(); } });
    }

    private void watchNetwork() {
        ConnectivityManager manager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (manager == null) return;
        networkCallback = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(@NonNull Network network) {
                // Signal is back: send what was kept, without waiting out the retry delay.
                failures = 0;
                handler.removeCallbacks(drainTask);
                handler.post(drainTask);
            }
        };
        try {
            manager.registerNetworkCallback(new NetworkRequest.Builder().addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build(), networkCallback);
        } catch (RuntimeException e) {
            networkCallback = null;
        }
    }

    // ---- small helpers ---------------------------------------------------------------------

    private int batteryPercent() {
        BatteryManager battery = (BatteryManager) getSystemService(Context.BATTERY_SERVICE);
        return battery == null ? -1 : battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
    }

    private String connectionKind() {
        ConnectivityManager manager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        try {
            Network active = manager == null ? null : manager.getActiveNetwork();
            NetworkCapabilities caps = active == null ? null : manager.getNetworkCapabilities(active);
            if (caps == null) return "o";
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) return "w";
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) return "m";
            return "m";
        } catch (RuntimeException e) {
            return "m";
        }
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Location sharing", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("Shown while your location is being shared with the office during work.");
        channel.setShowBadge(false);
        manager.createNotificationChannel(channel);
    }

    private String describe() {
        int waiting = store.queue().size();
        long now = System.currentTimeMillis();
        if (!Permissions.location(this)) return "Allow location to keep sharing with the office";
        if (!store.schedule().isActive(now)) return waiting > 0 ? "Sending the last positions…" : "Waiting for the next working period";
        if (waiting > 5) return "Sharing your location · " + waiting + " waiting for signal";
        return "Sharing your location with the office";
    }

    private Notification notification(String text) {
        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent content = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_tracking)
                .setContentTitle("Brand Bucket Field")
                .setContentText(text)
                .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
                .setContentIntent(content);
        return builder.build();
    }

    private void enterForeground(Notification notification) {
        if (Build.VERSION.SDK_INT >= 29) ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        else startForeground(NOTIFICATION_ID, notification);
    }

    /** At most once a minute unless the state itself changed, so the status bar does not flicker. */
    private void refreshNotification(boolean force) {
        long now = System.currentTimeMillis();
        if (!force && now - lastNotificationAt < 60_000L) return;
        lastNotificationAt = now;
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.notify(NOTIFICATION_ID, notification(describe()));
    }
}
