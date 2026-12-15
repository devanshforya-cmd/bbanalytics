package com.brandbucket.field.tracking;

import android.Manifest;
import android.content.Intent;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.Settings;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * The bridge between the website (running inside the app) and the tracking service. The website
 * creates the private tracking key through its normal signed-in session and hands it here; from then
 * on the service talks to the server by itself and does not need the website to be open.
 * Only pages from the app's own address can call these methods.
 */
@CapacitorPlugin(
        name = "BBTracker",
        permissions = {
                @Permission(alias = "location", strings = {Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}),
                @Permission(alias = "background", strings = {Manifest.permission.ACCESS_BACKGROUND_LOCATION}),
                @Permission(alias = "notifications", strings = {"android.permission.POST_NOTIFICATIONS"})
        })
public class TrackerPlugin extends Plugin {

    private TrackerStore store() { return TrackerStore.get(getContext()); }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(statusObject());
    }

    private JSObject statusObject() {
        TrackerStore store = store();
        long now = System.currentTimeMillis();
        TrackSchedule schedule = store.schedule();
        JSObject out = new JSObject();
        out.put("native", true);
        out.put("sdk", Build.VERSION.SDK_INT);
        out.put("appVersion", versionName());
        out.put("paired", store.isPaired());
        out.put("userId", store.userId());
        out.put("pairedAt", store.pairedAt());
        out.put("authFailed", store.authFailed());
        out.put("enabled", schedule.enabled);
        out.put("trackingNow", schedule.isActive(now));
        out.put("serviceRunning", TrackingService.running);
        out.put("locationGranted", Permissions.location(getContext()));
        out.put("backgroundGranted", Permissions.background(getContext()));
        out.put("notificationsGranted", Permissions.notifications(getContext()));
        out.put("batteryUnrestricted", Permissions.batteryUnrestricted(getContext()));
        out.put("playServices", GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(getContext()) == ConnectionResult.SUCCESS);
        out.put("queued", store.queue().size());
        out.put("lastFixAt", store.lastFixAt());
        out.put("lastAccuracyM", store.lastAccuracy());
        out.put("lastUploadAt", store.lastUploadAt());
        out.put("lastError", store.lastError());
        out.put("mockDropped", store.mockDropped());
        return out;
    }

    private String versionName() {
        try {
            return getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "";
        }
    }

    /** Stores the private key the website just made. Replaces any earlier key; a different person clears the old queue. */
    @PluginMethod
    public void configure(PluginCall call) {
        String baseUrl = call.getString("baseUrl", "");
        String userId = call.getString("userId", "");
        String token = call.getString("token", "");
        if (baseUrl == null || userId == null || token == null || !baseUrl.startsWith("https://") || userId.isEmpty() || token.length() < 20 || userId.length() > 100 || token.length() > 200) {
            call.reject("Invalid tracking settings");
            return;
        }
        // The key may only ever be sent to the address this app was built for.
        String own = bridge.getServerUrl() == null ? "" : bridge.getServerUrl();
        if (!own.isEmpty() && !sameOrigin(own, baseUrl)) {
            call.reject("Tracking address does not match this app");
            return;
        }
        store().pair(baseUrl.replaceAll("/+$", ""), userId, token, System.currentTimeMillis());
        poke();
        call.resolve(statusObject());
    }

    private static boolean sameOrigin(String a, String b) {
        try {
            Uri x = Uri.parse(a), y = Uri.parse(b);
            return x.getScheme() != null && x.getScheme().equalsIgnoreCase(y.getScheme()) && x.getHost() != null && x.getHost().equalsIgnoreCase(y.getHost()) && x.getPort() == y.getPort();
        } catch (RuntimeException e) {
            return false;
        }
    }

    /** The schedule worked out by the website: on or off, working hours, days off, holidays, "end my day". */
    @PluginMethod
    public void setSchedule(PluginCall call) {
        try {
            JSONObject raw = new JSONObject(call.getData().toString());
            store().setSchedule(TrackSchedule.fromJson(raw));
        } catch (JSONException e) {
            call.reject("Invalid schedule");
            return;
        }
        poke();
        call.resolve(statusObject());
    }

    /** Sign-out, or a different person: forget the key and anything not yet sent, and stop. */
    @PluginMethod
    public void reset(PluginCall call) {
        try {
            getContext().startService(new Intent(getContext(), TrackingService.class).setAction(TrackingService.ACTION_STOP));
        } catch (RuntimeException ignored) { /* not running */ }
        Wake.cancel(getContext());
        store().reset();
        call.resolve(statusObject());
    }

    /** Starts the service when it should be running now, otherwise lets it sleep until the next period. */
    private void poke() {
        TrackerStore store = store();
        TrackSchedule schedule = store.schedule();
        long now = System.currentTimeMillis();
        if (!store.isPaired() || store.authFailed() || !schedule.enabled) {
            if (TrackingService.running) {
                try { getContext().startService(new Intent(getContext(), TrackingService.class).setAction(TrackingService.ACTION_EVALUATE)); } catch (RuntimeException ignored) { /* stopping anyway */ }
            }
            if (!schedule.enabled) Wake.cancel(getContext());
            return;
        }
        if ((schedule.isActive(now) || store.queue().size() > 0) && Permissions.location(getContext())) {
            // The app is on screen now, so Android allows starting the service.
            ContextCompat.startForegroundService(getContext(), new Intent(getContext(), TrackingService.class).setAction(TrackingService.ACTION_EVALUATE));
        } else {
            Wake.arm(getContext(), schedule.nextChangeMs(now));
        }
    }

    // ---- permissions, step by step ----------------------------------------------------------

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (!Permissions.location(getContext())) {
            requestPermissionForAlias("location", call, "afterLocation");
        } else {
            afterLocation(call);
        }
    }

    @PermissionCallback
    private void afterLocation(PluginCall call) {
        if (Permissions.location(getContext()) && !Permissions.background(getContext()) && Build.VERSION.SDK_INT >= 29) {
            // Android asks for "all the time" separately, on its own settings page (11 and later).
            requestPermissionForAlias("background", call, "afterBackground");
        } else {
            afterBackground(call);
        }
    }

    @PermissionCallback
    private void afterBackground(PluginCall call) {
        if (!Permissions.notifications(getContext()) && Build.VERSION.SDK_INT >= 33) {
            requestPermissionForAlias("notifications", call, "afterNotifications");
        } else {
            afterNotifications(call);
        }
    }

    @PermissionCallback
    private void afterNotifications(PluginCall call) {
        poke();
        call.resolve(statusObject());
    }

    /** Android's "let this app run without battery limits" prompt: what keeps phone makers from killing the service. */
    @PluginMethod
    public void requestBatteryExemption(PluginCall call) {
        if (Permissions.batteryUnrestricted(getContext())) { call.resolve(statusObject()); return; }
        try {
            Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getContext().getPackageName()));
            getActivity().startActivity(intent);
        } catch (RuntimeException e) {
            try {
                getActivity().startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            } catch (RuntimeException ignored) { /* no such screen on this phone */ }
        }
        call.resolve(statusObject());
    }

    /** The app's own settings page, for permissions the person must change by hand. */
    @PluginMethod
    public void openSettings(PluginCall call) {
        try {
            getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName())));
        } catch (RuntimeException ignored) { /* nothing to open */ }
        call.resolve();
    }

    // ---- files and printing: things a WebView cannot do by itself -----------------------------------

    /** Saves a file the page made (challan PDF, CSV, Excel) to the Downloads folder. */
    @PluginMethod
    public void saveFile(PluginCall call) {
        try {
            String name = NativeFiles.safeName(call.getString("name", ""));
            String mime = call.getString("mime", "application/octet-stream");
            byte[] data = NativeFiles.decode(call.getString("base64", ""));
            if (NativeFiles.saveToDownloads(getContext(), name, mime, data)) {
                NativeFiles.toast(getContext(), "Saved to Downloads: " + name, getActivity());
                JSObject out = new JSObject();
                out.put("saved", true);
                call.resolve(out);
            } else {
                // Before Android 10 there is no permission-free way to write to Downloads: use the share sheet (Drive, WhatsApp, Files).
                NativeFiles.share(getContext(), name, mime, name, data);
                JSObject out = new JSObject();
                out.put("saved", false);
                out.put("shared", true);
                call.resolve(out);
            }
        } catch (Exception e) {
            NativeFiles.toast(getContext(), "The file could not be saved.", getActivity());
            call.reject("The file could not be saved");
        }
    }

    /** Opens the phone's share sheet with a file the page made. */
    @PluginMethod
    public void shareFile(PluginCall call) {
        try {
            String name = NativeFiles.safeName(call.getString("name", ""));
            String mime = call.getString("mime", "application/octet-stream");
            byte[] data = NativeFiles.decode(call.getString("base64", ""));
            NativeFiles.share(getContext(), name, mime, call.getString("title", name), data);
            call.resolve();
        } catch (Exception e) {
            call.reject("The file could not be shared");
        }
    }

    /** window.print() does nothing in a WebView; this opens Android's print dialog (which also saves a PDF). */
    @PluginMethod
    public void printPage(final PluginCall call) {
        getActivity().runOnUiThread(new Runnable() {
            @Override public void run() {
                try {
                    PrintManager manager = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                    String job = "Brand Bucket";
                    PrintDocumentAdapter adapter = getBridge().getWebView().createPrintDocumentAdapter(job);
                    manager.print(job, adapter, new PrintAttributes.Builder().build());
                    call.resolve();
                } catch (RuntimeException e) {
                    call.reject("Printing is not available");
                }
            }
        });
    }
}
