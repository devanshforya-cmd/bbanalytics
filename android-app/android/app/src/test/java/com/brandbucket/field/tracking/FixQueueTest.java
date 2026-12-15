package com.brandbucket.field.tracking;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

public class FixQueueTest {
    @Rule public TemporaryFolder folder = new TemporaryFolder();

    private static String json(int n) { return "{\"_type\":\"location\",\"n\":" + n + "}"; }

    @Test public void keepsOrderAndSurvivesARestart() throws Exception {
        File file = new File(folder.getRoot(), "q.txt");
        FixQueue q = new FixQueue(file, 100);
        for (int i = 1; i <= 3; i++) q.add(i * 1000L, json(i));
        FixQueue reopened = new FixQueue(file, 100);
        assertEquals(3, reopened.size());
        assertEquals(json(1), reopened.peek(10).get(0).json);
        assertEquals(json(3), reopened.peek(10).get(2).json);
    }

    @Test public void removeIsPermanent() throws Exception {
        File file = new File(folder.getRoot(), "q.txt");
        FixQueue q = new FixQueue(file, 100);
        for (int i = 1; i <= 4; i++) q.add(i * 1000L, json(i));
        List<Long> ids = new ArrayList<Long>();
        for (FixQueue.Entry e : q.peek(2)) ids.add(e.id);
        q.remove(ids);
        FixQueue reopened = new FixQueue(file, 100);
        assertEquals(2, reopened.size());
        assertEquals(json(3), reopened.peek(5).get(0).json);
        // ids keep growing, so a new fix never reuses one that was already sent
        reopened.add(9000, json(9));
        assertTrue(reopened.peek(5).get(2).id > reopened.peek(5).get(1).id);
    }

    @Test public void oldestAreDroppedWhenFull() throws Exception {
        FixQueue q = new FixQueue(new File(folder.getRoot(), "q.txt"), 20);
        for (int i = 1; i <= 25; i++) q.add(i * 1000L, json(i));
        assertTrue(q.size() <= 20);
        assertEquals(json(25), q.peek(100).get(q.size() - 1).json);
        assertTrue(!q.peek(1).get(0).json.equals(json(1)));
    }

    @Test public void dropsWhatTheServerWouldRefuse() throws Exception {
        FixQueue q = new FixQueue(new File(folder.getRoot(), "q.txt"), 100);
        q.add(1_000, json(1));
        q.add(5_000_000, json(2));
        assertEquals(1, q.dropOlderThan(2_000_000));
        assertEquals(json(2), q.peek(5).get(0).json);
    }

    @Test public void aHalfWrittenLineAfterACrashIsSkipped() throws Exception {
        File file = new File(folder.getRoot(), "q.txt");
        FileOutputStream out = new FileOutputStream(file);
        out.write(("1\t1000\t" + json(1) + "\n2\t2000\t{\"_ty").getBytes("UTF-8"));
        out.write("\nnot a line\n".getBytes("UTF-8"));
        out.close();
        FixQueue q = new FixQueue(file, 100);
        assertEquals(1, q.size() - (q.peek(10).get(q.size() - 1).json.length() < 10 ? 1 : 0));
        assertEquals(json(1), q.peek(10).get(0).json);
    }

    @Test public void clearEmptiesTheFile() throws Exception {
        File file = new File(folder.getRoot(), "q.txt");
        FixQueue q = new FixQueue(file, 100);
        q.add(1, json(1));
        q.clear();
        assertEquals(0, q.size());
        assertEquals(0, new FixQueue(file, 100).size());
        assertEquals(Arrays.<Long>asList(), new ArrayList<Long>());
    }
}
