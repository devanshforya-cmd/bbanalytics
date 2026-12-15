package com.brandbucket.field.tracking;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.Charset;
import java.util.List;

/**
 * Sends a batch of positions to the office server in the OwnTracks HTTP format. It is the same
 * endpoint the OwnTracks app uses, with the same per-person private key (user id + token as Basic
 * auth), so the server needs nothing new to know about this app.
 */
public final class Uploader {
    public enum Result {
        /** Accepted (any 2xx): remove from the queue. */
        OK,
        /** The key was refused (401/403): stop, the phone must be paired again. */
        AUTH,
        /** The server cannot use these positions (400/413/422): drop the batch, do not retry. */
        REJECT,
        /** No signal, server busy, redirect or anything unexpected: keep and try again later. */
        RETRY
    }

    private static final Charset UTF8 = Charset.forName("UTF-8");
    private static final String PATH = "/api/gps/owntracks";
    private final String baseUrl;
    private final String userId;
    private final String token;
    private final String clientName;
    private final boolean allowInsecure;

    /** @param allowInsecure only for tests against a local server; the app always passes false. */
    public Uploader(String baseUrl, String userId, String token, String clientName, boolean allowInsecure) {
        this.baseUrl = baseUrl == null ? "" : baseUrl.replaceAll("/+$", "");
        this.userId = userId;
        this.token = token;
        this.clientName = clientName;
        this.allowInsecure = allowInsecure;
    }

    public Result upload(List<String> messages) {
        if (messages.isEmpty()) return Result.OK;
        if (!baseUrl.startsWith("https://") && !(allowInsecure && baseUrl.startsWith("http://"))) return Result.AUTH;
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(baseUrl + PATH).openConnection();
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(15_000);
            connection.setReadTimeout(20_000);
            // Never follow a redirect: the key must only ever go to the address it was made for.
            connection.setInstanceFollowRedirects(false);
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("User-Agent", clientName);
            connection.setRequestProperty("Authorization", basicAuth(userId, token));
            StringBuilder body = new StringBuilder("[");
            for (int i = 0; i < messages.size(); i++) {
                if (i > 0) body.append(',');
                body.append(messages.get(i));
            }
            body.append(']');
            byte[] bytes = body.toString().getBytes(UTF8);
            connection.setFixedLengthStreamingMode(bytes.length);
            OutputStream out = connection.getOutputStream();
            out.write(bytes);
            out.close();
            int code = connection.getResponseCode();
            drain(code >= 400 ? connection.getErrorStream() : connection.getInputStream());
            if (code >= 200 && code < 300) return Result.OK;
            if (code == 401 || code == 403) return Result.AUTH;
            if (code == 400 || code == 413 || code == 422) return Result.REJECT;
            return Result.RETRY;
        } catch (IOException e) {
            return Result.RETRY;
        } catch (RuntimeException e) {
            return Result.RETRY;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static void drain(InputStream stream) {
        if (stream == null) return;
        try {
            byte[] buffer = new byte[2048];
            ByteArrayOutputStream sink = new ByteArrayOutputStream();
            int n;
            int total = 0;
            while ((n = stream.read(buffer)) > 0 && total < 65_536) { sink.write(buffer, 0, n); total += n; }
            stream.close();
        } catch (IOException ignored) {
            // the status code is all that matters
        }
    }

    static String basicAuth(String user, String password) {
        return "Basic " + base64((user + ":" + password).getBytes(UTF8));
    }

    private static final char[] ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".toCharArray();

    /** Standard Base64 (java.util.Base64 needs API 26, android.util.Base64 is missing in unit tests). */
    static String base64(byte[] data) {
        StringBuilder out = new StringBuilder(((data.length + 2) / 3) * 4);
        for (int i = 0; i < data.length; i += 3) {
            int b0 = data[i] & 0xff;
            int b1 = i + 1 < data.length ? data[i + 1] & 0xff : 0;
            int b2 = i + 2 < data.length ? data[i + 2] & 0xff : 0;
            out.append(ALPHABET[b0 >> 2]);
            out.append(ALPHABET[((b0 & 3) << 4) | (b1 >> 4)]);
            out.append(i + 1 < data.length ? ALPHABET[((b1 & 15) << 2) | (b2 >> 6)] : '=');
            out.append(i + 2 < data.length ? ALPHABET[b2 & 63] : '=');
        }
        return out.toString();
    }
}
