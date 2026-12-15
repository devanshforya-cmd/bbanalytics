package com.brandbucket.field.tracking;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.nio.charset.Charset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;

/**
 * Positions waiting to be uploaded, kept in a file so they survive a dead signal, a killed process
 * or a reboot. One line per fix: "id TAB time TAB json". Pure Java so it is unit tested.
 */
public final class FixQueue {
    public static final class Entry {
        public final long id;
        public final long timeMs;
        public final String json;

        Entry(long id, long timeMs, String json) {
            this.id = id;
            this.timeMs = timeMs;
            this.json = json;
        }
    }

    private static final Charset UTF8 = Charset.forName("UTF-8");
    private final File file;
    private final int maxEntries;
    private final List<Entry> entries = new ArrayList<Entry>();
    private long nextId = 1;

    public FixQueue(File file, int maxEntries) {
        this.file = file;
        this.maxEntries = Math.max(10, maxEntries);
        load();
    }

    private void load() {
        if (!file.exists()) return;
        BufferedReader reader = null;
        try {
            reader = new BufferedReader(new InputStreamReader(new FileInputStream(file), UTF8));
            String line;
            while ((line = reader.readLine()) != null) {
                String[] parts = line.split("\t", 3);
                if (parts.length != 3) continue;
                try {
                    long id = Long.parseLong(parts[0]);
                    long time = Long.parseLong(parts[1]);
                    if (parts[2].length() < 10) continue;
                    entries.add(new Entry(id, time, parts[2]));
                    nextId = Math.max(nextId, id + 1);
                } catch (NumberFormatException ignored) {
                    // a line cut short by a crash: skip it
                }
            }
        } catch (IOException ignored) {
            // an unreadable file starts an empty queue rather than blocking tracking
        } finally {
            closeQuietly(reader);
        }
    }

    public synchronized int size() {
        return entries.size();
    }

    public synchronized void add(long timeMs, String json) {
        Entry entry = new Entry(nextId++, timeMs, json);
        entries.add(entry);
        if (entries.size() > maxEntries) {
            // Keep the newest; the oldest positions are the least useful to the office.
            int drop = entries.size() - (maxEntries - maxEntries / 10);
            entries.subList(0, drop).clear();
            rewrite();
            return;
        }
        append(entry);
    }

    /** The oldest {@code max} entries. */
    public synchronized List<Entry> peek(int max) {
        return new ArrayList<Entry>(entries.subList(0, Math.min(max, entries.size())));
    }

    public synchronized void remove(Collection<Long> ids) {
        if (ids.isEmpty()) return;
        Set<Long> gone = new HashSet<Long>(ids);
        boolean changed = false;
        for (Iterator<Entry> it = entries.iterator(); it.hasNext(); ) {
            if (gone.contains(it.next().id)) { it.remove(); changed = true; }
        }
        if (changed) rewrite();
    }

    /** Drops positions older than the server will accept. Returns how many went. */
    public synchronized int dropOlderThan(long cutoffMs) {
        int before = entries.size();
        for (Iterator<Entry> it = entries.iterator(); it.hasNext(); ) {
            if (it.next().timeMs < cutoffMs) it.remove();
        }
        int dropped = before - entries.size();
        if (dropped > 0) rewrite();
        return dropped;
    }

    public synchronized void clear() {
        entries.clear();
        //noinspection ResultOfMethodCallIgnored
        file.delete();
    }

    private void append(Entry entry) {
        Writer writer = null;
        try {
            writer = new OutputStreamWriter(new FileOutputStream(file, true), UTF8);
            writer.write(entry.id + "\t" + entry.timeMs + "\t" + entry.json + "\n");
            writer.flush();
        } catch (IOException ignored) {
            // still queued in memory; written out on the next rewrite
        } finally {
            closeQuietly(writer);
        }
    }

    /** Write to a temporary file and swap it in, so a crash never leaves a half-written queue. */
    private void rewrite() {
        File temp = new File(file.getPath() + ".tmp");
        Writer writer = null;
        try {
            writer = new OutputStreamWriter(new FileOutputStream(temp, false), UTF8);
            for (Entry e : entries) writer.write(e.id + "\t" + e.timeMs + "\t" + e.json + "\n");
            writer.flush();
            writer.close();
            writer = null;
            if (!temp.renameTo(file)) {
                //noinspection ResultOfMethodCallIgnored
                file.delete();
                //noinspection ResultOfMethodCallIgnored
                temp.renameTo(file);
            }
        } catch (IOException ignored) {
            // keep going from memory
        } finally {
            closeQuietly(writer);
        }
    }

    private static void closeQuietly(java.io.Closeable c) {
        if (c == null) return;
        try { c.close(); } catch (IOException ignored) { /* nothing to do */ }
    }
}
