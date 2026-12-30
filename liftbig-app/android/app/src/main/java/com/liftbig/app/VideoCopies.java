package com.liftbig.app;

import android.content.Context;
import androidx.annotation.Nullable;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.function.IntConsumer;

/**
 * Whole files of the uploaded videos watched last, one per video id, and the
 * small pictures that the player shows while the user drags, also of videos
 * that are only on this phone. They stay for a day after the user leaves the
 * video. They are in the cache, which Android clears when the phone runs out
 * of space. A playback link is a secret: nothing here logs it, and an
 * exception that may quote it goes no further.
 */
final class VideoCopies {

    /** Writes the pictures of a video to one file (VideoPictures) */
    interface PictureMaker {
        void make(File video, File out, Making making) throws IOException;
    }

    /** What the maker tells and asks on the way */
    interface Making {
        void percent(int percent);

        /** Throws once the pictures are no longer wanted, or this many bytes of them don't fit */
        void check(long bytes) throws IOException;
    }

    /** The phone has too little space for a video */
    static final class NoRoom extends IOException {

        NoRoom() {
            super("Not enough space");
        }
    }

    /** Of everything here together */
    static final long MAX_BYTES = 500L * 1024 * 1024;
    /** Left free on the phone */
    static final long SPARE_BYTES = 200L * 1024 * 1024;
    /** From when the user left the video */
    static final long KEPT_MS = TimeUnit.DAYS.toMillis(1);
    private static final int TIMEOUT_MS = 20_000;
    private static final String DONE = ".mp4";
    private static final String UNFINISHED = ".unfinished";
    private static final String PICTURES = ".pictures";
    private static final String UNFINISHED_PICTURES = ".pictures.unfinished";

    private final File dir;
    private final ResumableUpload.Connector connector;
    private final PictureMaker maker;
    private final long maxBytes;
    /** By id, the request that may go on */
    private final Map<String, Object> wanted = new HashMap<>();
    /** By id, of the download under way */
    private final Map<String, HttpURLConnection> open = new HashMap<>();

    VideoCopies(File dir, ResumableUpload.Connector connector, PictureMaker maker, long maxBytes) {
        this.dir = dir;
        this.connector = connector;
        this.maker = maker;
        this.maxBytes = maxBytes;
    }

    static VideoCopies of(Context context) {
        File dir = new File(context.getCacheDir(), "video-copies");
        return new VideoCopies(dir, (link) -> (HttpURLConnection) link.openConnection(), VideoPictures::make, MAX_BYTES);
    }

    /** The copy, which counts as played now; null without one */
    @Nullable
    synchronized File get(String id) {
        File copy = file(id, DONE);
        if (!copy.isFile()) return null;
        use(id);
        return copy;
    }

    /** A request for `download` or `pictures`, made before it, so that a `stop` in between counts */
    synchronized Object want(String id) {
        Object request = new Object();
        wanted.put(id, request);
        return request;
    }

    /** The user leaves the video. What has arrived stays for a day from now */
    synchronized void stop(String id) {
        wanted.remove(id);
        hangUp(id);
        use(id);
    }

    synchronized void stopAll() {
        wanted.clear();
        for (String id : open.keySet()) hangUp(id);
    }

    /** At once, as a slow connection would hold up the next video. Android forbids it on the main thread */
    private void hangUp(String id) {
        HttpURLConnection connection = open.get(id);
        if (connection != null) new Thread(connection::disconnect).start();
    }

    synchronized void remove(String id) {
        wanted.remove(id);
        hangUp(id);
        for (String kind : new String[] { DONE, UNFINISHED, PICTURES, UNFINISHED_PICTURES }) file(id, kind).delete();
    }

    /** Deletes what nobody has used for a day. Gives the time in ms until the rest is due, 0 when nothing is left */
    synchronized long expire() {
        File[] files = dir.listFiles();
        if (files == null) return 0;
        long now = System.currentTimeMillis();
        long next = 0;
        for (File file : files) {
            // Either way: a time in the future comes from a clock that was wrong
            long left = KEPT_MS - Math.abs(now - file.lastModified());
            if (left <= 0) file.delete();
            else next = next == 0 ? left : Math.min(next, left);
        }
        return next;
    }

    private void use(String id) {
        long now = System.currentTimeMillis();
        for (String kind : new String[] { DONE, UNFINISHED, PICTURES }) file(id, kind).setLastModified(now);
    }

    /** Moves a file of the app here. Throws when that isn't possible, and the file stays where it is */
    void keep(String id, File file) throws IOException {
        if (!file.isFile()) throw new IOException("No such file");
        makeRoom(id, DONE, file.length(), 0);
        // Android can refuse to move a file from the app's files to its cache
        if (!file.renameTo(file(id, DONE))) {
            copy(file, file(id, UNFINISHED));
            if (!file(id, UNFINISHED).renameTo(file(id, DONE))) throw new IOException("The file couldn't be moved");
            file.delete();
        }
        file(id, UNFINISHED).delete();
        get(id);
    }

    private void copy(File from, File to) throws IOException {
        if (dir.getUsableSpace() < from.length() + SPARE_BYTES) throw new IOException("Not enough space");
        try (InputStream in = new FileInputStream(from); OutputStream out = new FileOutputStream(to)) {
            byte[] buffer = new byte[64 * 1024];
            for (int count; (count = in.read(buffer)) >= 0; ) out.write(buffer, 0, count);
        } catch (IOException e) {
            to.delete();
            throw e;
        }
    }

    /**
     * Gets the rest of the video. One at a time. `percent` hears how much of it is
     * here. Throws `NoRoom` when it doesn't fit on the phone
     */
    File download(String id, String url, Object request, IntConsumer percent) throws IOException {
        HttpURLConnection connection = null;
        try {
            File copy = get(id);
            if (copy != null) return copy;
            File part = file(id, UNFINISHED);
            long start = part.length();
            connection = connector.open(new URL(url));
            begin(id, request, connection);
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(TIMEOUT_MS);
            connection.setReadTimeout(TIMEOUT_MS);
            connection.setRequestProperty("Accept-Encoding", "identity");
            connection.setRequestProperty("Range", "bytes=" + start + "-");
            int status = connection.getResponseCode();
            if (status != HttpURLConnection.HTTP_PARTIAL) {
                if (status != 416) throw new IOException();
                // Nothing after what is here: it is the whole video, or doesn't fit it
                if (start > 0 && start == size(connection)) return finish(id, start, request);
                part.delete();
                throw new IOException();
            }
            long size = size(connection);
            makeRoom(id, DONE, size, size - start);
            long arrived = start;
            int told = (int) (arrived * 100 / size);
            percent.accept(told);
            try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(part, true)) {
                // Deleted since it was measured: the rest alone is no video
                if (part.length() != start) throw new IOException();
                byte[] buffer = new byte[64 * 1024];
                for (int count; (count = in.read(buffer)) >= 0; ) {
                    if (!isWanted(id, request)) throw new IOException();
                    out.write(buffer, 0, count);
                    arrived += count;
                    int now = (int) (arrived * 100 / size);
                    if (now > told) percent.accept(told = now);
                }
            }
            return finish(id, size, request);
        } catch (NoRoom e) {
            throw e;
        } catch (IOException | RuntimeException e) {
            throw new IOException("The video couldn't be copied");
        } finally {
            end(id, request);
            closed(id);
            if (connection != null) connection.disconnect();
        }
    }

    /**
     * The file with the video's pictures, which are made first if there are none.
     * Without a copy they come from `clip`, a video that is only on this phone.
     * One at a time
     */
    File pictures(String id, @Nullable File clip, Object request, IntConsumer percent) throws IOException {
        File part = file(id, UNFINISHED_PICTURES);
        try {
            File copy = get(id);
            File video = copy == null ? clip : copy;
            if (video == null || !video.isFile()) throw new IOException("No such video");
            use(id);
            File pictures = file(id, PICTURES);
            if (pictures.isFile()) return pictures;
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("No folder for pictures");
            long most = maxBytes - video.length();
            maker.make(
                video,
                part,
                new Making() {
                    @Override
                    public void percent(int now) {
                        percent.accept(now);
                    }

                    @Override
                    public void check(long bytes) throws IOException {
                        if (!isWanted(id, request)) throw new IOException("No longer wanted");
                        if (bytes > most || dir.getUsableSpace() < SPARE_BYTES) throw new NoRoom();
                    }
                }
            );
            return finishPictures(id, request);
        } catch (RuntimeException | OutOfMemoryError e) {
            // Decoders throw all kinds of them
            throw new IOException("The pictures couldn't be made", e);
        } finally {
            // Nothing there once it was moved
            part.delete();
            end(id, request);
        }
    }

    private synchronized File finishPictures(String id, Object request) throws IOException {
        File part = file(id, UNFINISHED_PICTURES);
        if (!isWanted(id, request)) throw new IOException("No longer wanted");
        makeRoom(id, PICTURES, part.length(), 0);
        if (!part.renameTo(file(id, PICTURES))) throw new IOException("The pictures couldn't be moved");
        return file(id, PICTURES);
    }

    // From "bytes <first>-<last>/<size>", or "bytes */<size>" when nothing is left
    private static long size(HttpURLConnection connection) {
        String range = connection.getHeaderField("Content-Range");
        return Long.parseLong(range.substring(range.lastIndexOf('/') + 1));
    }

    private synchronized boolean isWanted(String id, Object request) {
        return wanted.get(id) == request;
    }

    private synchronized void begin(String id, Object request, HttpURLConnection connection) throws IOException {
        if (!isWanted(id, request)) throw new IOException();
        open.put(id, connection);
    }

    private synchronized void end(String id, Object request) {
        if (isWanted(id, request)) wanted.remove(id);
    }

    /** One download at a time, so it is this one's */
    private synchronized void closed(String id) {
        open.remove(id);
    }

    private synchronized File finish(String id, long size, Object request) throws IOException {
        File part = file(id, UNFINISHED);
        if (!isWanted(id, request) || part.length() < size) throw new IOException();
        if (part.length() > size) {
            part.delete();
            throw new IOException();
        }
        if (!part.renameTo(file(id, DONE))) throw new IOException();
        return file(id, DONE);
    }

    /**
     * Deletes files until this one fits: first pictures, which the phone can make
     * again, then videos, and of each kind the one used longest ago.
     * `needed` is what the phone's storage still has to take
     */
    private synchronized void makeRoom(String id, String kind, long size, long needed) throws IOException {
        if (size > maxBytes) throw new NoRoom();
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("No folder for copies");
        String video = id + DONE;
        File[] others = dir.listFiles(
            (dir, name) -> !name.equals(video) && !name.equals(id + UNFINISHED) && !name.startsWith(id + kind)
        );
        if (others == null) return;
        // Read once: a time that changes meanwhile would break the sorting
        long[][] ages = new long[others.length][];
        long total = size + (kind.equals(DONE) ? 0 : file(id, DONE).length());
        long deletable = 0;
        for (int i = 0; i < others.length; i++) {
            boolean pictures = others[i].getName().contains(PICTURES);
            ages[i] = new long[] { others[i].lastModified(), i, pictures ? 0 : 1 };
            total += others[i].length();
            deletable += others[i].length();
        }
        long missing = needed == 0 ? 0 : needed + SPARE_BYTES - dir.getUsableSpace();
        if (missing > deletable) throw new NoRoom();
        Arrays.sort(ages, Comparator.comparingLong((long[] age) -> age[2]).thenComparingLong((age) -> age[0]));
        for (long[] age : ages) {
            if (total <= maxBytes && missing <= 0) return;
            File oldest = others[(int) age[1]];
            total -= oldest.length();
            missing -= oldest.length();
            oldest.delete();
        }
    }

    private File file(String id, String kind) {
        return new File(dir, id + kind);
    }
}
