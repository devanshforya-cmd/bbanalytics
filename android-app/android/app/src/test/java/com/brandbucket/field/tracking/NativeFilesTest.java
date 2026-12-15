package com.brandbucket.field.tracking;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class NativeFilesTest {
    @Test
    public void keepsOrdinaryNames() {
        assertEquals("challan-1042.pdf", NativeFiles.safeName("challan-1042.pdf"));
        assertEquals("Sales report Dec.xlsx", NativeFiles.safeName("Sales report Dec.xlsx"));
    }

    @Test
    public void stripsFolders() {
        assertEquals("passwd", NativeFiles.safeName("../../etc/passwd"));
        assertEquals("evil.apk", NativeFiles.safeName("C:\\Windows\\evil.apk"));
    }

    @Test
    public void replacesOddCharactersAndLeadingDots() {
        assertEquals("a_b_c.csv", NativeFiles.safeName("a<b>c.csv"));
        assertFalse(NativeFiles.safeName("...hidden").startsWith("."));
    }

    @Test
    public void emptyOrNullGetsDefaultName() {
        assertEquals("brand-bucket-file", NativeFiles.safeName(null));
        assertEquals("brand-bucket-file", NativeFiles.safeName("   "));
        assertEquals("brand-bucket-file", NativeFiles.safeName("/"));
    }

    @Test
    public void longNamesAreShortened() {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < 400; i++) sb.append('a');
        sb.append(".pdf");
        String name = NativeFiles.safeName(sb.toString());
        assertTrue(name.length() <= 120);
        assertTrue(name.endsWith(".pdf"));
    }
}
