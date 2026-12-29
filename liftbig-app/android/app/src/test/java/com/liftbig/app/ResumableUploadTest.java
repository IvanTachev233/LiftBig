package com.liftbig.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import com.liftbig.app.ResumableUpload.Outcome;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** Against a server that plays a resumable session of Cloud Storage */
public class ResumableUploadTest {

    private static final int SIZE = 300_000;

    @Rule
    public TemporaryFolder folder = new TemporaryFolder();

    private final byte[] clip = new byte[SIZE];
    private final List<String> asked = new ArrayList<>();
    private final ByteArrayOutputStream stored = new ByteArrayOutputStream();
    private final List<Long> progress = new ArrayList<>();
    private ServerSocket server;
    private File file;

    /** When set, the server answers this to the next request instead of doing its work */
    private volatile int refuseNext;
    /** Reads this much of the next video request, then drops the connection */
    private volatile int cutAt = -1;
    /** Stores the next video request, but its answer never arrives */
    private volatile boolean loseAnswer;
    /** When set, the server reads the next video request and then answers this */
    private volatile int refuseVideo;

    @Before
    public void listen() throws IOException {
        for (int i = 0; i < SIZE; i++) clip[i] = (byte) (i * 31);
        file = folder.newFile("clip.mp4");
        Files.write(file.toPath(), clip);
        server = new ServerSocket(0, 10, InetAddress.getLoopbackAddress());
        Thread thread = new Thread(() -> {
            while (!server.isClosed()) {
                try (Socket socket = server.accept()) {
                    serve(socket);
                } catch (IOException e) {
                    // The client left, or the test is over
                }
            }
        });
        thread.setDaemon(true);
        thread.start();
    }

    @After
    public void close() throws IOException {
        server.close();
    }

    private void serve(Socket socket) throws IOException {
        InputStream in = socket.getInputStream();
        StringBuilder head = new StringBuilder();
        while (head.indexOf("\r\n\r\n") < 0) {
            int next = in.read();
            if (next < 0) return;
            head.append((char) next);
        }
        String range = "";
        int length = 0;
        for (String line : head.toString().split("\r\n")) {
            if (line.toLowerCase().startsWith("content-range:")) range = line.substring(14).trim();
            if (line.toLowerCase().startsWith("content-length:")) length = Integer.parseInt(line.substring(15).trim());
        }
        asked.add(range);
        if (refuseNext != 0) {
            int status = refuseNext;
            refuseNext = 0;
            answer(socket, status, "");
            return;
        }
        int limit = cutAt >= 0 && length > 0 ? cutAt : length;
        byte[] buffer = new byte[8192];
        for (int read; limit > 0 && (read = in.read(buffer, 0, Math.min(limit, buffer.length))) > 0; limit -= read) {
            stored.write(buffer, 0, read);
        }
        if (length > 0 && cutAt >= 0) {
            cutAt = -1;
            return;
        }
        if (length > 0 && refuseVideo != 0) {
            int status = refuseVideo;
            refuseVideo = 0;
            answer(socket, status, "");
            return;
        }
        if (length > 0 && loseAnswer) {
            loseAnswer = false;
            return;
        }
        if (stored.size() == SIZE) answer(socket, 200, "");
        else answer(socket, 308, stored.size() == 0 ? "" : "Range: bytes=0-" + (stored.size() - 1) + "\r\n");
    }

    private static void answer(Socket socket, int status, String headers) throws IOException {
        String text = "HTTP/1.1 " + status + " X\r\n" + headers + "Content-Length: 0\r\nConnection: close\r\n\r\n";
        socket.getOutputStream().write(text.getBytes(StandardCharsets.US_ASCII));
        socket.getOutputStream().flush();
    }

    /** One try, as a job in a new process makes it */
    private Outcome run() {
        String url = "http://127.0.0.1:" + server.getLocalPort() + "/upload?upload_id=1";
        return new ResumableUpload(
            url,
            file,
            "video/mp4",
            (target) -> (HttpURLConnection) target.openConnection(),
            (bytes, total) -> progress.add(bytes)
        ).tryOnce();
    }

    @Test
    public void sendsTheWholeFile() {
        assertEquals(Outcome.DONE, run());
        assertArrayEquals(clip, stored.toByteArray());
        assertEquals(Arrays.asList("bytes */300000", "bytes 0-299999/300000"), asked);
        assertEquals(Long.valueOf(SIZE), progress.get(progress.size() - 1));
    }

    @Test
    public void goesOnFromWhereTheServerIs() {
        cutAt = 100_000;
        assertEquals(Outcome.AGAIN, run());
        assertEquals(Outcome.DONE, run());
        assertArrayEquals(clip, stored.toByteArray());
        assertTrue(asked.contains("bytes 100000-299999/300000"));
    }

    @Test
    public void isDoneWhenOnlyTheLastAnswerWasLost() {
        loseAnswer = true;
        assertEquals(Outcome.AGAIN, run());
        asked.clear();
        assertEquals(Outcome.DONE, run());
        assertEquals(Arrays.asList("bytes */300000"), asked);
    }

    @Test
    public void tellsPassingTroubleFromASessionThatIsGone() {
        for (int status : new int[] { 408, 429, 500, 503 }) {
            refuseNext = status;
            assertEquals(Outcome.AGAIN, run());
        }
        for (int status : new int[] { 400, 403, 404, 410 }) {
            refuseNext = status;
            assertEquals(Outcome.SESSION_GONE, run());
        }
        assertEquals(0, stored.size());
    }

    /** An earlier session of the video finished it: 412, and the API can say that it arrived */
    @Test
    public void isDoneWhenTheFileIsAlreadyThere() {
        refuseNext = 412;
        assertEquals(Outcome.DONE, run());
        refuseVideo = 412;
        assertEquals(Outcome.DONE, run());
    }

    @Test
    public void saysWhenTheFileIsMissing() {
        assertTrue(file.delete());
        assertEquals(Outcome.FILE_MISSING, run());
        assertTrue(asked.isEmpty());
    }

    @Test
    public void readsTheNextByteFromTheRangeHeader() {
        assertEquals(0, ResumableUpload.nextByte(null));
        assertEquals(262_144, ResumableUpload.nextByte("bytes=0-262143"));
    }
}
