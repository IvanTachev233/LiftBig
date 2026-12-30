package com.liftbig.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** The checks on what the web side asks for; VideoImportDeviceTest makes real stills */
public class VideoStillsTest {

    @Test
    public void takesOnlyIdsThatStayInTheFolder() {
        assertTrue(VideoStills.isId("0b9c2f6e-6f0e-4d3c-9a51-2d7f3c1e8a44"));
        for (String id : new String[] { null, "", "..", "a/b", "a.b", "../x", "a b", "a\n", "é", "a".repeat(65) }) {
            assertFalse(String.valueOf(id), VideoStills.isId(id));
        }
    }

    @Test
    public void takesOnlyHttpsLinks() {
        assertTrue(VideoStills.isHttps("https://storage.example/clip?sig=1"));
        assertTrue(VideoStills.isHttps("HTTPS://storage.example/clip"));
        for (String url : new String[] { null, "", "http://storage.example", "file:///data/x", "content://x/1", " https://x" }) {
            assertFalse(String.valueOf(url), VideoStills.isHttps(url));
        }
    }

    @Test
    public void takesOnlyPlainClipNames() {
        assertTrue(SetRecorderPlugin.isFileName("clip-1.mp4"));
        for (String name : new String[] { null, "", ".", "..", "../clip.mp4", "a/clip.mp4", "/clip.mp4", "clip/" }) {
            assertFalse(String.valueOf(name), SetRecorderPlugin.isFileName(name));
        }
    }

    @Test
    public void looksOneSecondInOrHalfwayThroughAShorterClip() {
        assertEquals(1_000_000, VideoStills.momentUs(20_000));
        assertEquals(1_000_000, VideoStills.momentUs(1_000));
        assertEquals(400_000, VideoStills.momentUs(800));
        assertEquals(0, VideoStills.momentUs(0));
    }

    /** The longer side, as the shorter one comes out at 192 */
    @Test
    public void scalesTheShorterSideDown() {
        assertEquals(341, VideoStills.longerSide(1920, 1080));
        assertEquals(341, VideoStills.longerSide(1080, 1920));
        assertEquals(192, VideoStills.longerSide(1000, 1000));
        // Smaller than the still already
        assertEquals(160, VideoStills.longerSide(160, 120));
    }
}
