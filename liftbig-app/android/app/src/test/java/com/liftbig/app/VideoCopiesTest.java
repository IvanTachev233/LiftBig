package com.liftbig.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** Against a connection that plays Cloud Storage answering range requests */
public class VideoCopiesTest {

    private static final String LINK = "https://storage.example/clip.mp4?sig=secret";
    private static final int SIZE = 300_000;

    @Rule
    public final TemporaryFolder folder = new TemporaryFolder();

    private final byte[] video = new byte[SIZE];
    private final List<String> asked = new ArrayList<>();
    private int status = 206;
    /** How much of the answer arrives */
    private int cutAt = Integer.MAX_VALUE;
    private Runnable onRead = () -> {};
    private File dir;
    private VideoCopies copies;

    private final class Answer extends HttpURLConnection {

        Answer(URL url) {
            super(url);
        }

        private int start() {
            return Integer.parseInt(getRequestProperty("Range").replaceAll("bytes=(\\d+)-", "$1"));
        }

        @Override
        public int getResponseCode() {
            asked.add(getRequestProperty("Range"));
            return status == 206 && start() >= SIZE ? 416 : status;
        }

        @Override
        public String getHeaderField(String name) {
            if (!"Content-Range".equals(name)) return null;
            return start() < SIZE ? "bytes " + start() + "-" + (SIZE - 1) + "/" + SIZE : "bytes */" + SIZE;
        }

        @Override
        public InputStream getInputStream() {
            byte[] rest = Arrays.copyOfRange(video, start(), SIZE);
            return new ByteArrayInputStream(rest, 0, Math.min(rest.length, cutAt)) {
                @Override
                public int read(byte[] buffer, int offset, int length) {
                    onRead.run();
                    return super.read(buffer, offset, length);
                }
            };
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

    @Before
    public void setUp() {
        for (int i = 0; i < SIZE; i++) video[i] = (byte) (i * 31 + i / 251);
        dir = new File(folder.getRoot(), "copies");
        copies = new VideoCopies(dir, Answer::new, SIZE * 2L + 1000);
    }

    private File download(String id) throws IOException {
        return copies.download(id, LINK, copies.want(id));
    }

    private File clip(int size) throws IOException {
        File clip = folder.newFile();
        Files.write(clip.toPath(), new byte[size]);
        return clip;
    }

    @Test
    public void getsTheWholeVideoOnce() throws IOException {
        assertNull(copies.get("a"));
        assertArrayEquals(video, Files.readAllBytes(download("a").toPath()));
        assertEquals("a.mp4", copies.get("a").getName());
        download("a");
        assertEquals(Arrays.asList("bytes=0-"), asked);
    }

    @Test
    public void goesOnWhereItWasCutOff() throws IOException {
        cutAt = 100_000;
        assertThrows(IOException.class, () -> download("a"));
        assertNull(copies.get("a"));
        cutAt = Integer.MAX_VALUE;
        assertArrayEquals(video, Files.readAllBytes(download("a").toPath()));
        assertEquals(Arrays.asList("bytes=0-", "bytes=100000-"), asked);
    }

    @Test
    public void stopsWhenThePlayerCloses() throws IOException {
        onRead = () -> copies.stop("a");
        assertThrows(IOException.class, () -> download("a"));
        assertNull(copies.get("a"));
        onRead = () -> {};
        assertArrayEquals(video, Files.readAllBytes(download("a").toPath()));
    }

    @Test
    public void doesNotStartOnceStopped() {
        Object request = copies.want("a");
        copies.stop("a");
        assertThrows(IOException.class, () -> copies.download("a", LINK, request));
        assertNull(copies.get("a"));
        assertEquals(0, asked.size());
    }

    @Test
    public void leavesNothingOfAVideoDeletedOnTheWay() {
        onRead = () -> copies.remove("a");
        assertThrows(IOException.class, () -> download("a"));
        assertNull(copies.get("a"));
        assertEquals(0, dir.list().length);
    }

    @Test
    public void keepsAVideoWhoseLastPartCameAsThePlayerClosed() throws IOException {
        int[] reads = { 0 };
        // After the last bytes, before the end of the answer
        onRead = () -> {
            if (++reads[0] > SIZE / (64 * 1024) + 1) copies.stop("a");
        };
        assertThrows(IOException.class, () -> download("a"));
        onRead = () -> {};
        assertArrayEquals(video, Files.readAllBytes(download("a").toPath()));
        assertEquals(Arrays.asList("bytes=0-", "bytes=" + SIZE + "-"), asked);
    }

    @Test
    public void aNewRequestDoesNotReviveTheOldOne() throws IOException {
        Object[] second = new Object[1];
        onRead = () -> {
            if (second[0] != null) return;
            copies.stop("a");
            second[0] = copies.want("a");
        };
        assertThrows(IOException.class, () -> download("a"));
        assertArrayEquals(video, Files.readAllBytes(copies.download("a", LINK, second[0]).toPath()));
    }

    @Test
    public void copiesAClipThatCanNotBeMoved() throws IOException {
        // Android may keep the cache and the app's files apart, and then can't rename from one to the other
        File clip = new File(folder.newFile().getPath()) {
            @Override
            public boolean renameTo(File dest) {
                return false;
            }
        };
        Files.write(clip.toPath(), video);
        copies.keep("a", clip);
        assertFalse(clip.exists());
        assertArrayEquals(video, Files.readAllBytes(copies.get("a").toPath()));
    }

    @Test
    public void deletesACopy() throws IOException {
        download("a");
        copies.remove("a");
        assertNull(copies.get("a"));
        assertEquals(0, dir.list().length);
    }

    @Test
    public void startsAgainWhenWhatIsThereDoesNotFit() throws IOException {
        cutAt = 1000;
        assertThrows(IOException.class, () -> download("a"));
        cutAt = Integer.MAX_VALUE;
        status = 416;
        assertThrows(IOException.class, () -> download("a"));
        status = 206;
        assertArrayEquals(video, Files.readAllBytes(download("a").toPath()));
    }

    @Test
    public void neverQuotesTheLink() {
        status = 403;
        IOException e = assertThrows(IOException.class, () -> download("a"));
        assertFalse(e.getMessage().contains("secret"));
        assertNull(e.getCause());
    }

    @Test
    public void takesOverAClip() throws IOException {
        File clip = clip(5000);
        copies.keep("a", clip);
        assertFalse(clip.exists());
        assertEquals(5000, copies.get("a").length());
        assertThrows(IOException.class, () -> copies.keep("b", clip));
    }

    @Test
    public void makesRoomByDeletingTheOnePlayedLongestAgo() throws IOException {
        copies.keep("a", clip(SIZE));
        copies.keep("b", clip(SIZE));
        new File(dir, "a.mp4").setLastModified(1_000_000);
        new File(dir, "b.mp4").setLastModified(2_000_000);
        assertNotNull(copies.get("a"));
        download("c");
        assertNull(copies.get("b"));
        assertNotNull(copies.get("a"));
        assertNotNull(copies.get("c"));
    }

    @Test
    public void leavesAClipThatIsTooLargeWhereItIs() throws IOException {
        copies.keep("a", clip(1000));
        File clip = clip(SIZE * 3);
        assertThrows(IOException.class, () -> copies.keep("b", clip));
        assertTrue(clip.exists());
        assertNotNull(copies.get("a"));
    }
}
