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
import java.util.concurrent.TimeUnit;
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
    private Runnable onAnswer = () -> {};
    private volatile int disconnected;
    /** What the phone's decoder makes of a video, and what happens meanwhile */
    private int picturesSize = 1000;
    private Runnable onPictures = () -> {};
    private final List<String> made = new ArrayList<>();
    private final List<Integer> percents = new ArrayList<>();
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
            onAnswer.run();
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
        public void disconnect() {
            disconnected++;
        }

        @Override
        public boolean usingProxy() {
            return false;
        }
    }

    @Before
    public void setUp() {
        for (int i = 0; i < SIZE; i++) video[i] = (byte) (i * 31 + i / 251);
        dir = new File(folder.getRoot(), "copies");
        copies = new VideoCopies(dir, Answer::new, this::makePictures, SIZE * 2L + 1000);
    }

    private void makePictures(File video, File out, VideoCopies.Making making) throws IOException {
        made.add(video.getName());
        making.percent(50);
        Files.write(out.toPath(), new byte[picturesSize]);
        onPictures.run();
        making.check(picturesSize);
        making.percent(100);
    }

    private File download(String id) throws IOException {
        return copies.download(id, LINK, copies.want(id), percents::add);
    }

    private File pictures(String id) throws IOException {
        return copies.pictures(id, null, copies.want(id), percents::add);
    }

    /** As if the video was last used this long ago */
    private void age(String id, long hours) {
        long then = System.currentTimeMillis() - TimeUnit.HOURS.toMillis(hours);
        for (File file : dir.listFiles((dir, name) -> name.startsWith(id + "."))) file.setLastModified(then);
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
    public void hangsUpAtOnceSoTheNextVideoNeedNotWait() {
        for (Runnable end : new Runnable[] { () -> copies.stop("a"), () -> copies.remove("a") }) {
            disconnected = 0;
            int[] atOnce = { 0 };
            onRead = () -> {
                end.run();
                // On a thread of its own, while this one is still reading
                for (int i = 0; i < 100 && disconnected == 0; i++) pause();
                atOnce[0] = disconnected;
            };
            assertThrows(IOException.class, () -> download("a"));
            assertEquals(1, atOnce[0]);
        }
    }

    @Test
    public void startsAgainWhenItsFirstPartIsDeletedMeanwhile() throws IOException {
        cutAt = 1000;
        assertThrows(IOException.class, () -> download("a"));
        cutAt = Integer.MAX_VALUE;
        onAnswer = () -> new File(dir, "a.unfinished").delete();
        assertThrows(IOException.class, () -> download("a"));
        onAnswer = () -> {};
        assertArrayEquals(video, Files.readAllBytes(download("a").toPath()));
    }

    @Test
    public void doesNotStartOnceStopped() {
        Object request = copies.want("a");
        copies.stop("a");
        assertThrows(IOException.class, () -> copies.download("a", LINK, request, percents::add));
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
        assertArrayEquals(video, Files.readAllBytes(copies.download("a", LINK, second[0], percents::add).toPath()));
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

    @Test
    public void tellsHowMuchHasArrived() throws IOException {
        cutAt = SIZE / 2;
        assertThrows(IOException.class, () -> download("a"));
        // Each once, though it reads far more often on a long video
        assertEquals(Arrays.asList(0, 21, 43, 50), percents);
        percents.clear();
        cutAt = Integer.MAX_VALUE;
        download("a");
        assertEquals(50, (int) percents.get(0));
        assertEquals(100, (int) percents.get(percents.size() - 1));
    }

    @Test
    public void saysWhenThereIsNoRoomForTheVideo() {
        copies = new VideoCopies(dir, Answer::new, this::makePictures, SIZE - 1);
        IOException e = assertThrows(VideoCopies.NoRoom.class, () -> download("a"));
        assertFalse(e.getMessage().contains("secret"));
    }

    /** A phone with this much space left once every copy is gone */
    private void fill(long space) {
        dir = new File(dir.getPath()) {
            @Override
            public long getUsableSpace() {
                long copies = 0;
                File[] files = listFiles();
                if (files != null) for (File file : files) copies += file.length();
                return space - copies;
            }
        };
        copies = new VideoCopies(dir, Answer::new, this::makePictures, SIZE * 2L + 1000);
    }

    @Test
    public void deletesOlderCopiesOnAFullPhone() throws IOException {
        copies.keep("a", clip(1000));
        copies.keep("b", clip(1000));
        age("a", 1);
        fill(VideoCopies.SPARE_BYTES + SIZE + 1500);
        download("c");
        assertArrayEquals(new String[] { "b.mp4", "c.mp4" }, sorted(dir.list()));
    }

    @Test
    public void deletesNothingWhenThatWouldNotBeEnough() throws IOException {
        copies.keep("a", clip(1000));
        fill(VideoCopies.SPARE_BYTES + SIZE - 1);
        assertThrows(VideoCopies.NoRoom.class, () -> download("c"));
        assertNotNull(copies.get("a"));
    }

    @Test
    public void makesNoPicturesOnAFullPhone() throws IOException {
        copies.keep("a", clip(1000));
        fill(VideoCopies.SPARE_BYTES + 1500);
        assertThrows(IOException.class, () -> pictures("a"));
        assertArrayEquals(new String[] { "a.mp4" }, dir.list());
    }

    @Test
    public void makesThePicturesOnce() throws IOException {
        download("a");
        percents.clear();
        assertEquals("a.pictures", pictures("a").getName());
        assertEquals(1000, pictures("a").length());
        assertEquals(Arrays.asList("a.mp4"), made);
        assertEquals(Arrays.asList(50, 100), percents);
    }

    @Test
    public void makesThePicturesOfAClipThatIsOnlyOnThisPhone() throws IOException {
        File clip = clip(5000);
        assertEquals("a.pictures", copies.pictures("a", clip, copies.want("a"), percents::add).getName());
        assertEquals(Arrays.asList(clip.getName()), made);
        assertTrue(clip.exists());
        // They stay with the video once it is uploaded
        copies.keep("a", clip);
        pictures("a");
        assertEquals(1, made.size());
    }

    @Test
    public void makesNoPicturesOfAVideoThatIsNotHere() {
        assertThrows(IOException.class, () -> pictures("a"));
        assertThrows(IOException.class, () -> copies.pictures("a", new File(dir, "x"), copies.want("a"), percents::add));
        assertEquals(0, made.size());
    }

    @Test
    public void leavesNoHalfMadePictures() throws IOException {
        download("a");
        for (Runnable end : new Runnable[] {
            () -> copies.stop("a"),
            () -> {
                throw new IllegalStateException("The decoder broke down");
            },
            () -> {
                throw new OutOfMemoryError();
            },
        }) {
            onPictures = end;
            assertThrows(IOException.class, () -> pictures("a"));
            assertArrayEquals(new String[] { "a.mp4" }, dir.list());
        }
        onPictures = () -> {};
        assertEquals(1000, pictures("a").length());
    }

    @Test
    public void leavesNoPicturesOfAVideoDeletedMeanwhile() throws IOException {
        download("a");
        onPictures = () -> copies.remove("a");
        assertThrows(IOException.class, () -> pictures("a"));
        assertEquals(0, dir.list().length);
    }

    @Test
    public void deletesTheVideoWithItsPictures() throws IOException {
        download("a");
        pictures("a");
        copies.remove("a");
        assertEquals(0, dir.list().length);
    }

    @Test
    public void countsThePicturesAndDeletesThemBeforeAnyVideo() throws IOException {
        copies.keep("a", clip(SIZE));
        pictures("a");
        copies.keep("b", clip(1000));
        pictures("b");
        // The video that was used longest ago can't be made again on the phone; pictures can
        age("a", 3);
        age("b", 2);
        picturesSize = SIZE - 1000;
        copies.keep("c", clip(1000));
        pictures("c");
        assertArrayEquals(new String[] { "a.mp4", "b.mp4", "c.mp4", "c.pictures" }, sorted(dir.list()));
        copies.keep("d", clip(SIZE - 1000));
        assertArrayEquals(new String[] { "a.mp4", "b.mp4", "c.mp4", "d.mp4" }, sorted(dir.list()));
    }

    @Test
    public void givesUpOnPicturesThatDoNotFitBesideTheirVideo() throws IOException {
        copies.keep("a", clip(SIZE));
        picturesSize = SIZE + 2000;
        assertThrows(IOException.class, () -> pictures("a"));
        assertArrayEquals(new String[] { "a.mp4" }, dir.list());
    }

    @Test
    public void deletesWhatWasLastUsedADayAgo() throws IOException {
        for (String id : new String[] { "a", "b" }) {
            copies.keep(id, clip(1000));
            pictures(id);
        }
        cutAt = 1000;
        assertThrows(IOException.class, () -> download("c"));
        age("a", 24);
        age("b", 23);
        age("c", 25);
        long next = copies.expire();
        // For what is left there has to be another time
        assertEquals(TimeUnit.HOURS.toMillis(1), next, 5000);
        assertArrayEquals(new String[] { "b.mp4", "b.pictures" }, sorted(dir.list()));
    }

    @Test
    public void countsTheDayFromWhenTheUserLeaves() throws IOException {
        download("a");
        pictures("a");
        age("a", 30);
        copies.stop("a");
        copies.expire();
        assertArrayEquals(new String[] { "a.mp4", "a.pictures" }, sorted(dir.list()));
        // Opening it again counts too
        age("a", 30);
        assertNotNull(copies.get("a"));
        copies.expire();
        assertArrayEquals(new String[] { "a.mp4", "a.pictures" }, sorted(dir.list()));
    }

    @Test
    public void deletesWhatAWrongClockLeftInTheFuture() throws IOException {
        download("a");
        age("a", -48);
        assertEquals(0, copies.expire());
        assertEquals(0, dir.list().length);
    }

    @Test
    public void hasNothingToDeleteBeforeTheFirstCopy() {
        copies.expire();
        assertFalse(dir.exists());
    }

    private static void pause() {
        try {
            Thread.sleep(10);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private static String[] sorted(String[] names) {
        Arrays.sort(names);
        return names;
    }
}
