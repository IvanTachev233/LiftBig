package com.liftbig.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import java.time.Instant;
import java.util.Date;
import org.junit.Test;

/** The decisions of VideoImport that need no phone; VideoImportDeviceTest copies real videos */
public class VideoImportTest {

    private static final Date NOW = date("2026-12-29T12:00:00Z");

    private static Date date(String iso) {
        return Date.from(Instant.parse(iso));
    }

    @Test
    public void readsWhenAVideoWasFilmed() {
        assertEquals(date("2026-05-21T10:15:00Z"), VideoImport.filmedAt("20260521T101500.000Z"));
        assertEquals(date("2026-05-21T10:15:00.250Z"), VideoImport.filmedAt("20260521T101500.250Z"));
    }

    @Test
    public void readsNoDateFromAnythingElse() {
        for (String text : new String[] { null, "", "2026", "2026-05-21", "20261341T101500.000Z", "someday" }) {
            assertNull(text, VideoImport.filmedAt(text));
        }
    }

    @Test
    public void takesTheVideosOwnDateFirst() {
        Date filmed = date("2026-05-21T10:15:00Z");
        assertEquals(filmed, VideoImport.recordedAt(filmed, date("2026-06-01T00:00:00Z"), NOW));
    }

    @Test
    public void takesTheMediaStoresDateWhenTheVideoHasNone() {
        Date taken = date("2026-06-01T00:00:00Z");
        assertEquals(taken, VideoImport.recordedAt(null, taken, NOW));
        // What phones write for "no date"
        assertEquals(taken, VideoImport.recordedAt(date("1904-01-01T00:00:00Z"), taken, NOW));
    }

    @Test
    public void takesNowWhenNoDateCanBeTrue() {
        assertEquals(NOW, VideoImport.recordedAt(null, null, NOW));
        assertEquals(NOW, VideoImport.recordedAt(date("1999-12-31T23:59:59Z"), new Date(0), NOW));
        assertEquals(NOW, VideoImport.recordedAt(date("2026-12-29T12:00:01Z"), date("2030-01-01T00:00:00Z"), NOW));
    }

    @Test
    public void keepsDatesAtTheEdges() {
        assertEquals(date("2000-01-01T00:00:00Z"), VideoImport.recordedAt(date("2000-01-01T00:00:00Z"), null, NOW));
        // Filmed this very moment, so not the media store's date
        assertEquals(NOW, VideoImport.recordedAt(NOW, date("2026-06-01T00:00:00Z"), NOW));
    }

    @Test
    public void letsVideosUpToTheLimitsThrough() {
        assertNull(VideoImport.overLimit(60_000, 200, 60_000, 200));
        assertEquals(VideoImport.TOO_LONG, VideoImport.overLimit(60_001, 200, 60_000, 200));
        assertEquals(VideoImport.TOO_LARGE, VideoImport.overLimit(60_000, 201, 60_000, 200));
        assertEquals(VideoImport.TOO_LONG, VideoImport.overLimit(60_001, 201, 60_000, 200));
    }

    /** ParcelFileDescriptor gives -1 when it can't tell */
    @Test
    public void doesNotRefuseAnUnknownSize() {
        assertNull(VideoImport.overLimit(60_000, -1, 60_000, 200));
    }

    @Test
    public void writesDatesInUtc() {
        assertEquals("2026-05-21T10:15:00.250Z", SetClip.utc(date("2026-05-21T10:15:00.250Z")));
    }
}
