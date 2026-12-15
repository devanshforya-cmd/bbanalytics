package com.brandbucket.field.tracking;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;


import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.ByteArrayOutputStream;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.Locale;
import java.util.Arrays;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

public class UploaderTest {
    /** A tiny HTTP server on a random local port (the JDK's own server is not visible to Android unit tests). */
    private ServerSocket server;
    private Thread serverThread;
    private volatile int status = 200;
    private volatile String location = null;
    private final AtomicReference<String> body = new AtomicReference<String>();
    private final AtomicReference<String> auth = new AtomicReference<String>();
    private final AtomicReference<String> path = new AtomicReference<String>();
    private final AtomicInteger hits = new AtomicInteger();

    @Before public void start() throws Exception {
        server = new ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"));
        serverThread = new Thread(new Runnable() {
            @Override public void run() {
                while (!server.isClosed()) {
                    try { handle(server.accept()); } catch (Exception ignored) { /* closed */ }
                }
            }
        });
        serverThread.setDaemon(true);
        serverThread.start();
    }

    private void handle(Socket socket) throws Exception {
        try {
            InputStream in = socket.getInputStream();
            BufferedReader reader = new BufferedReader(new InputStreamReader(in, "UTF-8"));
            String request = reader.readLine();
            int length = 0;
            String line;
            String authorization = null;
            while ((line = reader.readLine()) != null && !line.isEmpty()) {
                String lower = line.toLowerCase(Locale.US);
                if (lower.startsWith("content-length:")) length = Integer.parseInt(line.substring(15).trim());
                if (lower.startsWith("authorization:")) authorization = line.substring(14).trim();
            }
            char[] content = new char[length];
            int read = 0;
            while (read < length) { int n = reader.read(content, read, length - read); if (n < 0) break; read += n; }
            hits.incrementAndGet();
            String[] parts = request.split(" ");
            path.set(parts[0] + " " + parts[1]);
            auth.set(authorization);
            body.set(new String(content, 0, read));
            OutputStream out = socket.getOutputStream();
            StringBuilder head = new StringBuilder("HTTP/1.1 " + status + " X\r\nContent-Length: 2\r\nConnection: close\r\n");
            if (location != null) head.append("Location: ").append(location).append("\r\n");
            head.append("\r\n[]");
            out.write(head.toString().getBytes("UTF-8"));
            out.flush();
        } finally {
            socket.close();
        }
    }

    @After public void stop() throws Exception { server.close(); }

    private Uploader uploader() {
        return new Uploader("http://127.0.0.1:" + server.getLocalPort() + "/", "user-1", "secretTOKEN_abcdefghijklmnopqrstuvwxyz0123456789", "Test/1", true);
    }

    @Test public void postsABatchWithBasicAuth() {
        assertEquals(Uploader.Result.OK, uploader().upload(Arrays.asList("{\"a\":1}", "{\"a\":2}")));
        assertEquals("POST /api/gps/owntracks", path.get());
        assertEquals("[{\"a\":1},{\"a\":2}]", body.get());
        // "user-1:secretTOKEN_abcdefghijklmnopqrstuvwxyz0123456789" in Base64
        assertEquals("Basic " + java.util.Base64.getEncoder().encodeToString("user-1:secretTOKEN_abcdefghijklmnopqrstuvwxyz0123456789".getBytes()), auth.get());
    }

    @Test public void sortsStatusCodesIntoWhatToDoNext() {
        int[][] cases = {{200, 0}, {202, 0}, {401, 1}, {403, 1}, {400, 2}, {413, 2}, {429, 3}, {500, 3}, {503, 3}, {404, 3}};
        Uploader.Result[] map = {Uploader.Result.OK, Uploader.Result.AUTH, Uploader.Result.REJECT, Uploader.Result.RETRY};
        for (int[] c : cases) {
            status = c[0];
            assertEquals("HTTP " + c[0], map[c[1]], uploader().upload(Arrays.asList("{}")));
        }
    }

    @Test public void neverFollowsARedirectWithTheKey() {
        status = 307;
        location = "http://127.0.0.1:1/steal";
        assertEquals(Uploader.Result.RETRY, uploader().upload(Arrays.asList("{}")));
        assertEquals(1, hits.get());
    }

    @Test public void noServerMeansRetry() throws Exception {
        server.close();
        assertEquals(Uploader.Result.RETRY, uploader().upload(Arrays.asList("{}")));
    }

    @Test public void plainHttpIsRefusedInTheRealApp() {
        Uploader real = new Uploader("http://example.com", "u", "t", "Test/1", false);
        assertEquals(Uploader.Result.AUTH, real.upload(Arrays.asList("{}")));
        assertNull(auth.get());
        assertEquals(0, hits.get());
    }

    @Test public void base64MatchesTheStandard() {
        for (String s : new String[]{"", "f", "fo", "foo", "foob", "fooba", "foobar", "user:pässword/+=", "a:b"}) {
            byte[] bytes = s.getBytes(java.nio.charset.Charset.forName("UTF-8"));
            assertEquals(java.util.Base64.getEncoder().encodeToString(bytes), Uploader.base64(bytes));
        }
        assertTrue(Uploader.basicAuth("u", "p").startsWith("Basic "));
    }
}
