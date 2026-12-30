package com.liftbig.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.getcapacitor.JSObject;
import java.io.ByteArrayInputStream;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Copies real videos and makes stills of them, which only a phone's own media
 * code can do. The samples are 3 seconds long, 320x240, red on the left and
 * blue on the right. In `filmed` that is turned a quarter clockwise, and it has
 * a location, a comment, a timecode track, sound, and pictures stored out of order.
 */
@RunWith(AndroidJUnit4.class)
public class VideoImportDeviceTest {

    private static final long MAX_MS = 60_000;
    private static final long MAX_BYTES = 10_000_000;
    private static final String LOCATION = "+51.4779-000.0015/";

    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    private final File source = new File(context.getCacheDir(), "source");

    @Before
    @After
    public void clear() {
        source.delete();
        VideoImport.clearUnfinished(context);
        VideoStills.of(context, "still-1").delete();
        for (File clip : clips()) clip.delete();
    }

    private File[] clips() {
        File[] clips = SetRecorderPlugin.clipsDir(context).listFiles();
        return clips == null ? new File[0] : clips;
    }

    private byte[] sample(String name) throws IOException {
        Context test = InstrumentationRegistry.getInstrumentation().getContext();
        try (InputStream in = test.getAssets().open("videos/" + name)) {
            byte[] bytes = new byte[in.available()];
            assertEquals(bytes.length, in.read(bytes));
            return bytes;
        }
    }

    // Not java.nio.file, which Android has only since 8.0
    private void write(byte[] video) throws IOException {
        try (OutputStream out = new FileOutputStream(source)) {
            out.write(video);
        }
    }

    private static byte[] bytesOf(File file) throws IOException {
        byte[] bytes = new byte[(int) file.length()];
        try (DataInputStream in = new DataInputStream(new FileInputStream(file))) {
            in.readFully(bytes);
        }
        return bytes;
    }

    private JSObject copy(byte[] video, long maxMs, long maxBytes) throws Exception {
        write(video);
        return VideoImport.copy(context, Uri.fromFile(source), maxMs, maxBytes, () -> false);
    }

    private void assertRefused(String code, byte[] video, long maxMs, long maxBytes) {
        VideoImport.Refused refused = assertThrows(VideoImport.Refused.class, () -> copy(video, maxMs, maxBytes));
        assertEquals(refused.toString(), code, refused.code);
        assertNothingLeft();
    }

    private void assertNothingLeft() {
        assertEquals(0, clips().length);
        assertEquals(0, VideoImport.unfinishedDir(context).listFiles().length);
    }

    private static String about(File video, int key) throws IOException {
        MediaMetadataRetriever reader = new MediaMetadataRetriever();
        try {
            reader.setDataSource(video.getPath());
            return reader.extractMetadata(key);
        } finally {
            reader.release();
        }
    }

    /** One line per track: its type and how many samples it has */
    private static String tracks(File video) throws IOException {
        StringBuilder tracks = new StringBuilder();
        MediaExtractor reader = new MediaExtractor();
        try {
            reader.setDataSource(video.getPath());
            for (int track = 0; track < reader.getTrackCount(); track++) {
                reader.selectTrack(track);
                int samples = 0;
                while (reader.getSampleTrackIndex() >= 0) {
                    samples++;
                    reader.advance();
                }
                reader.unselectTrack(track);
                reader.seekTo(0, MediaExtractor.SEEK_TO_PREVIOUS_SYNC);
                tracks.append(reader.getTrackFormat(track).getString(MediaFormat.KEY_MIME)).append(' ').append(samples).append('\n');
            }
            return tracks.toString();
        } finally {
            reader.release();
        }
    }

    @Test
    public void copiesThePictureAndTheSoundAndNothingElse() throws Exception {
        byte[] filmed = sample("filmed.mov");
        JSObject video = copy(filmed, MAX_MS, MAX_BYTES);
        File copy = new File(SetRecorderPlugin.clipsDir(context), video.getString("file"));

        assertEquals(LOCATION, about(source, MediaMetadataRetriever.METADATA_KEY_LOCATION));
        assertNull(about(copy, MediaMetadataRetriever.METADATA_KEY_LOCATION));
        String bytes = new String(bytesOf(copy), StandardCharsets.ISO_8859_1);
        for (String left : new String[] { "51.4779", "filmed-by-someone", "tmcd", "Lavf" }) {
            assertFalse(left, bytes.contains(left));
        }

        assertEquals("90", about(copy, MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION));
        assertEquals("video/avc 90\naudio/mp4a-latm 131\n", tracks(copy));
        assertEquals(3_000, video.getInt("durationMs"), 100);
        assertEquals(copy.length(), video.getInt("sizeBytes"));
        assertEquals(320, video.getInt("width"));
        assertEquals(240, video.getInt("height"));
        assertEquals("2026-05-21T10:15:00.000Z", video.getString("recordedAt"));

        assertArrayEquals("the original stays as it is", filmed, bytesOf(source));
        assertEquals(0, VideoImport.unfinishedDir(context).listFiles().length);
    }

    private static long[] pictures(File video) throws IOException {
        return samples(video, "video/");
    }

    /** Times of the track's first and last sample in milliseconds, and how many there are */
    private static long[] samples(File video, String type) throws IOException {
        MediaExtractor reader = new MediaExtractor();
        try {
            reader.setDataSource(video.getPath());
            for (int track = 0; track < reader.getTrackCount(); track++) {
                if (reader.getTrackFormat(track).getString(MediaFormat.KEY_MIME).startsWith(type)) reader.selectTrack(track);
            }
            long[] samples = { Long.MAX_VALUE, Long.MIN_VALUE, 0 };
            for (; reader.getSampleTrackIndex() >= 0; reader.advance()) {
                samples[0] = Math.min(samples[0], reader.getSampleTime() / 1000);
                samples[1] = Math.max(samples[1], reader.getSampleTime() / 1000);
                samples[2]++;
            }
            return samples;
        } finally {
            reader.release();
        }
    }

    /** Its first half second was cut off, but is still in the file. The next full picture comes 0.47 s later */
    @Test
    public void leavesOutWhatWasCutOffAtTheStart() throws Exception {
        JSObject video = copy(sample("trimmed.mp4"), MAX_MS, MAX_BYTES);
        File copy = new File(SetRecorderPlugin.clipsDir(context), video.getString("file"));
        long[] before = pictures(source);
        long[] after = pictures(copy);
        assertEquals(-500, before[0], 1);
        assertEquals(0, after[0], 1);
        assertEquals("the half second and what follows up to the full picture", before[2] - 29, after[2]);
        assertEquals(before[1] - 467, after[1], 2);
        assertEquals(before[1] - 467, video.getInt("durationMs"), 100);
        assertEquals(samples(source, "audio/")[1] - 467, samples(copy, "audio/")[1], 30);
    }

    /** Only its headers say that it ends after 2 seconds; the file has 3, with pictures stored out of order */
    @Test
    public void leavesOutWhatWasCutOffAtTheEnd() throws Exception {
        JSObject video = copy(sample("trimmed-end.mp4"), MAX_MS, MAX_BYTES);
        File copy = new File(SetRecorderPlugin.clipsDir(context), video.getString("file"));
        assertEquals(2_000, video.getInt("durationMs"), 150);
        assertEquals(2_000, samples(copy, "audio/")[1], 150);
        long[] pictures = pictures(copy);
        assertEquals(2_000, pictures[1], 150);
        assertEquals("none missing before the last", Math.round((pictures[1] - pictures[0]) * 30 / 1000.0) + 1, pictures[2]);
    }

    /** Such a file doesn't say at its start how long it is */
    @Test
    public void copiesAVideoStoredInFragments() throws Exception {
        JSObject video = copy(sample("fragmented.mp4"), MAX_MS, MAX_BYTES);
        File copy = new File(SetRecorderPlugin.clipsDir(context), video.getString("file"));
        assertEquals(3_000, video.getInt("durationMs"), 100);
        assertEquals(90, pictures(copy)[2]);
    }

    /** What was kept has no full picture near its start, so most of it would be missing */
    @Test
    public void refusesATrimmedVideoThatWouldLoseTooMuch() throws Exception {
        assertRefused(VideoImport.UNREADABLE, sample("trimmed-far.mp4"), MAX_MS, MAX_BYTES);
    }

    @Test
    public void leavesOutSoundThatMp4CantHold() throws Exception {
        JSObject video = copy(sample("opus.mp4"), MAX_MS, MAX_BYTES);
        File copy = new File(SetRecorderPlugin.clipsDir(context), video.getString("file"));
        assertEquals("video/avc 90\n", tracks(copy));
    }

    @Test
    public void refusesWhatItCantStore() throws Exception {
        assertRefused(VideoImport.UNREADABLE, sample("vp9.mp4"), MAX_MS, MAX_BYTES);
        assertRefused(VideoImport.UNREADABLE, "not a video".getBytes(StandardCharsets.US_ASCII), MAX_MS, MAX_BYTES);
        assertRefused(VideoImport.UNREADABLE, new byte[0], MAX_MS, MAX_BYTES);
    }

    @Test
    public void refusesVideosOverTheLimits() throws Exception {
        byte[] filmed = sample("filmed.mov");
        assertRefused(VideoImport.TOO_LONG, filmed, 2_000, MAX_BYTES);
        assertRefused(VideoImport.TOO_LARGE, filmed, MAX_MS, filmed.length - 1);
    }

    /** Its index is at the front, so it opens like a whole one */
    @Test
    public void refusesAVideoThatEndsTooEarly() throws Exception {
        byte[] filmed = sample("filmed.mov");
        assertRefused(RecordSetActivity.FAILED, Arrays.copyOf(filmed, filmed.length / 2), MAX_MS, MAX_BYTES);
    }

    @Test
    public void leavesNothingOnceNobodyWaits() throws Exception {
        write(sample("filmed.mov"));
        VideoImport.Refused refused = assertThrows(VideoImport.Refused.class, () ->
            VideoImport.copy(context, Uri.fromFile(source), MAX_MS, MAX_BYTES, () -> true)
        );
        assertEquals(RecordSetActivity.FAILED, refused.code);
        assertNothingLeft();
    }

    @Test
    public void readsASampleLargerThanTheBuffer() throws Exception {
        write(sample("filmed.mov"));
        MediaExtractor reader = new MediaExtractor();
        try {
            reader.setDataSource(source.getPath());
            reader.selectTrack(0);
            ByteBuffer whole = VideoImport.readSample(reader, ByteBuffer.allocateDirect(100_000));
            ByteBuffer grown = VideoImport.readSample(reader, ByteBuffer.allocateDirect(1));
            assertTrue(whole.remaining() > 1);
            assertEquals(whole, grown);
        } finally {
            reader.release();
        }
    }

    @Test
    public void makesAnUprightStill() throws Exception {
        write(sample("filmed.mov"));
        File still = VideoStills.make(context, "still-1", (reader) -> reader.setDataSource(source.getPath()));

        Bitmap picture = BitmapFactory.decodeFile(still.getPath());
        assertNotNull(picture);
        assertEquals(192, picture.getWidth());
        assertEquals(256, picture.getHeight());
        // Turned a quarter clockwise, the left side is on top
        int top = picture.getPixel(96, 40);
        int bottom = picture.getPixel(96, 216);
        assertTrue("red on top", Color.red(top) > 150 && Color.blue(top) < 100);
        assertTrue("blue below", Color.blue(bottom) > 150 && Color.red(bottom) < 100);

        // The one it has is given without looking at the video
        assertEquals(
            still,
            VideoStills.make(context, "still-1", (reader) -> {
                throw new AssertionError("opened the video again");
            })
        );
    }

    /** A link's video, as Cloud Storage would send it */
    private static final class Answer extends HttpURLConnection {

        private final byte[] video;

        Answer(URL url, byte[] video) {
            super(url);
            this.video = video;
        }

        private int start() {
            String range = getRequestProperty("Range");
            return Integer.parseInt(range.substring("bytes=".length(), range.indexOf('-')));
        }

        @Override
        public int getResponseCode() {
            return video.length == 0 ? 403 : 206;
        }

        @Override
        public String getHeaderField(String name) {
            return "bytes " + start() + "-" + (video.length - 1) + "/" + video.length;
        }

        @Override
        public InputStream getInputStream() {
            return new ByteArrayInputStream(video, start(), video.length - start());
        }

        @Override
        public void connect() {}

        @Override
        public void disconnect() {}

        @Override
        public boolean usingProxy() {
            return false;
        }
    }

    @Test
    public void makesAStillFromALink() throws Exception {
        String link = "https://storage.example/clip.mp4?sig=secret";
        byte[] filmed = sample("filmed.mov");
        File still = VideoStills.make(context, "still-1", VideoStills.link(link, (url) -> new Answer(url, filmed)));
        assertEquals(192, BitmapFactory.decodeFile(still.getPath()).getWidth());
        assertTrue(still.delete());

        assertThrows(Exception.class, () ->
            VideoStills.make(context, "still-1", VideoStills.link(link, (url) -> new Answer(url, new byte[0])))
        );
        assertFalse(still.exists());
    }

    @Test
    public void makesNoStillWithoutAPicture() throws Exception {
        write("not a video".getBytes(StandardCharsets.US_ASCII));
        assertThrows(Exception.class, () ->
            VideoStills.make(context, "still-1", (reader) -> reader.setDataSource(source.getPath()))
        );
        assertFalse(VideoStills.of(context, "still-1").exists());
    }
}
