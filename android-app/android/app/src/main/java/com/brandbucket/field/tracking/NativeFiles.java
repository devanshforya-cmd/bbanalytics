package com.brandbucket.field.tracking;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/**
 * A WebView cannot download a file the page made itself (challan PDF, CSV, Excel) and has no share
 * sheet. The website hands such files here and they are saved to Downloads or passed to the share sheet.
 */
public final class NativeFiles {
    private NativeFiles() {}

    private static final int MAX_BYTES = 40 * 1024 * 1024;

    /** Letters, digits, dot, dash, underscore and spaces only; never a path. */
    public static String safeName(String name) {
        String base = name == null ? "" : name;
        int slash = Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\'));
        if (slash >= 0) base = base.substring(slash + 1);
        base = base.replaceAll("[^A-Za-z0-9._ -]", "_").trim();
        while (base.startsWith(".")) base = base.substring(1);
        if (base.length() > 120) base = base.substring(base.length() - 120);
        return base.isEmpty() ? "brand-bucket-file" : base;
    }

    public static byte[] decode(String base64) throws IOException {
        if (base64 == null || base64.isEmpty() || base64.length() > MAX_BYTES * 4L / 3 + 16) throw new IOException("File is empty or too large");
        byte[] data = Base64.decode(base64, Base64.DEFAULT);
        if (data.length == 0 || data.length > MAX_BYTES) throw new IOException("File is empty or too large");
        return data;
    }

    /** Saves to the Downloads folder (Android 10+). Returns false when the phone is older and the share sheet is used instead. */
    public static boolean saveToDownloads(Context context, String name, String mime, byte[] data) throws IOException {
        if (Build.VERSION.SDK_INT < 29) return false;
        ContentResolver resolver = context.getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) throw new IOException("Could not create the file");
        OutputStream out = resolver.openOutputStream(uri);
        if (out == null) throw new IOException("Could not open the file");
        try {
            out.write(data);
        } finally {
            out.close();
        }
        ContentValues done = new ContentValues();
        done.put(MediaStore.MediaColumns.IS_PENDING, 0);
        resolver.update(uri, done, null, null);
        return true;
    }

    /** Opens the share sheet (WhatsApp, Drive, e-mail…) with the file. */
    public static void share(Context context, String name, String mime, String title, byte[] data) throws IOException {
        File dir = new File(context.getCacheDir(), "shared");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        long weekAgo = System.currentTimeMillis() - 24L * 3_600_000L;
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) if (f.lastModified() < weekAgo) //noinspection ResultOfMethodCallIgnored
            f.delete();
        File file = new File(dir, name);
        FileOutputStream out = new FileOutputStream(file);
        try {
            out.write(data);
        } finally {
            out.close();
        }
        Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", file);
        Intent send = new Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri).putExtra(Intent.EXTRA_SUBJECT, title == null ? name : title)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        Intent chooser = Intent.createChooser(send, title == null ? name : title).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        context.startActivity(chooser);
    }

    public static void toast(final Context context, final String message, android.app.Activity activity) {
        if (activity == null) return;
        activity.runOnUiThread(new Runnable() { @Override public void run() { Toast.makeText(context, message, Toast.LENGTH_LONG).show(); } });
    }
}
