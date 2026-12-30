package com.liftbig.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;

import java.io.ByteArrayInputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.junit.Before;
import org.junit.Test;

/** Against a connection that plays Cloud Storage answering range requests */
public class RemoteVideoTest {

    private static final String LINK = "https://storage.example/clip.mp4?sig=secret";
    private static final int BLOCK = RemoteVideo.BLOCK;

    private final byte[] clip = new byte[BLOCK * 2 + 1000];
    private final List<String> asked = new ArrayList<>();
    private int status = 206;
    private boolean unreachable;
    private long size = -1;
    /** How much of each answer arrives */
    private int cutAt = Integer.MAX_VALUE;

    private final RemoteVideo video = new RemoteVideo(LINK, Answer::new);

    private final class Answer extends HttpURLConnection {

        Answer(URL url) {
            super(url);
        }

        private int[] range() {
            String[] ends = getRequestProperty("Range").substring("bytes=".length()).split("-");
            return new int[] { Integer.parseInt(ends[0]), Math.min(Integer.parseInt(ends[1]) + 1, clip.length) };
        }

        @Override
        public int getResponseCode() throws IOException {
            asked.add(getRequestProperty("Range"));
            // As the real one can, with the link in the message
            if (unreachable) throw new IOException("Failed to connect to " + url);
            return status;
        }

        @Override
        public String getHeaderField(String name) {
            return "Content-Range".equals(name) ? "bytes " + range()[0] + "-" + (range()[1] - 1) + "/" + (size < 0 ? clip.length : size) : null;
        }

        @Override
        public InputStream getInputStream() throws IOException {
            if (status >= 400) throw new FileNotFoundException(url.toString());
            byte[] part = Arrays.copyOfRange(clip, range()[0], range()[1]);
            return new ByteArrayInputStream(part, 0, Math.min(part.length, cutAt));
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
    public void fill() {
        for (int i = 0; i < clip.length; i++) clip[i] = (byte) (i * 31 + i / 256);
    }

    private byte[] read(int from, int length) throws IOException {
        byte[] buffer = new byte[length + 1];
        assertEquals(length, video.readAt(from, buffer, 1, length));
        return Arrays.copyOfRange(buffer, 1, length + 1);
    }

    @Test
    public void readsPartsOfTheVideo() throws IOException {
        assertEquals(clip.length, video.size());
        assertArrayEquals(Arrays.copyOf(clip, 100), read(0, 100));
        assertArrayEquals(Arrays.copyOfRange(clip, BLOCK - 10, BLOCK * 2 + 10), read(BLOCK - 10, BLOCK + 20));
    }

    @Test
    public void asksOnceForEachPart() throws IOException {
        read(0, 10);
        read(500, 10);
        read(BLOCK * 2, 10);
        read(20, 10);
        assertEquals(Arrays.asList("bytes=0-524287", "bytes=1048576-1572863"), asked);
    }

    @Test
    public void stopsAtTheEnd() throws IOException {
        byte[] buffer = new byte[100];
        assertEquals(40, video.readAt(clip.length - 40, buffer, 0, 100));
        assertEquals(-1, video.readAt(clip.length, buffer, 0, 100));
        assertEquals(0, video.readAt(0, buffer, 0, 0));
    }

    /** Android logs what readAt throws, so the link must not be in it, nor in its cause */
    @Test
    public void failsWithoutTheLinkAndOnlyOnce() {
        status = 403;
        for (int i = 0; i < 2; i++) {
            IOException e = assertThrows(IOException.class, () -> video.readAt(0, new byte[10], 0, 10));
            assertFalse(e.toString().contains("secret"));
            assertNull(e.getCause());
        }
        assertEquals(1, asked.size());
    }

    @Test
    public void failsWithoutTheLinkWhenTheServerCantBeReached() {
        unreachable = true;
        IOException e = assertThrows(IOException.class, () -> video.readAt(0, new byte[10], 0, 10));
        assertFalse(e.toString().contains("secret"));
        assertNull(e.getCause());
    }

    @Test(timeout = 10_000)
    public void failsWhenTheVideoTurnsOutShorter() throws IOException {
        assertEquals(clip.length, video.size());
        size = BLOCK + 10;
        assertThrows(IOException.class, () -> video.readAt(BLOCK, new byte[100], 0, 100));
    }

    @Test
    public void failsWhenAnAnswerIsCutShortOrWhole() {
        cutAt = 1000;
        assertThrows(IOException.class, video::size);
        status = 200;
        assertThrows(IOException.class, new RemoteVideo(LINK, Answer::new)::size);
        assertThrows(IOException.class, new RemoteVideo("not a link", Answer::new)::size);
    }
}
