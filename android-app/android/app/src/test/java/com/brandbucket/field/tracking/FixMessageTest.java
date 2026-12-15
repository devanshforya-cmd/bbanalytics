package com.brandbucket.field.tracking;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

public class FixMessageTest {
    @Test public void buildsTheOwnTracksShapeTheServerReads() throws Exception {
        JSONObject json = new JSONObject(FixMessage.build(27.7172453, 85.3239605, 7.2f, 1_765_800_123_456L, 21.6f, 83, "t", "m"));
        assertEquals("location", json.getString("_type"));
        assertEquals(27.717245, json.getDouble("lat"), 1e-9);
        assertEquals(85.323961, json.getDouble("lon"), 2e-6);
        assertEquals(1_765_800_123L, json.getLong("tst")); // seconds
        assertEquals(8, json.getInt("acc"));               // rounded up, never better than reality
        assertEquals(22, json.getInt("vel"));
        assertEquals(83, json.getInt("batt"));
        assertEquals("t", json.getString("t"));
        assertEquals("m", json.getString("conn"));
    }

    @Test public void leavesOutWhatIsUnknown() throws Exception {
        JSONObject json = new JSONObject(FixMessage.build(1, 2, -1f, 5000, -1f, -1, null, null));
        assertFalse(json.has("acc"));
        assertFalse(json.has("vel"));
        assertFalse(json.has("batt"));
        assertFalse(json.has("t"));
        assertFalse(json.has("conn"));
        assertTrue(json.has("tst"));
    }

    @Test public void oneLinePerFix() {
        assertFalse(FixMessage.build(1, 2, 5f, 5000, 0f, 50, "p", "w").contains("\n"));
        assertFalse(FixMessage.build(1, 2, 5f, 5000, 0f, 50, "p", "w").contains("\t"));
    }
}
