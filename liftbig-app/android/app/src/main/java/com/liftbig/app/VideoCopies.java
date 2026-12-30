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

/**
 * Whole files of the uploaded videos watched last, one per video id. They are in
 * the cache, which Android clears when the phone runs out of space. A playback
 * link is a secret: nothing here logs it, and an exception that may quote it
 * goes no further.
 */
final class VideoCopies {

    /** Of all copies together; the one played longest ago goes first */
    static final long MAX_BYTES = 500L * 1024 * 1024;
    /** Left free on the phone */
    private static final long SPARE_BYTES = 200L * 1024 * 1024;
    private static final int TIMEOUT_MS = 20_000;
    private static final String DONE = ".mp4";
    private static final String UNFINISHED = ".unfinished";

    private final File dir;
    private final ResumableUpload.Connector connector;
    private final long maxBytes;
    /** By id, the request whose download may go on */
    private final Map<String, Object> wanted = new HashMap<>();

    VideoCopies(File dir, ResumableUpload.Connector connector, long maxBytes) {
        this.dir = dir;
        this.connector = connector;
        this.maxBytes = maxBytes;
    }

    static VideoCopies of(Context context) {
        File dir = new File(context.getCacheDir(), "video-copies");
        return new VideoCopies(dir, (link) -> (HttpURLConnection) link.openConnection(), MAX_BYTES);
    }

    /** The copy, which counts as played now; null without one */
    @Nullable
    synchronized File get(String id) {
        File copy = done(id);
        if (!copy.isFile()) return null;
        copy.setLastModified(System.currentTimeMillis());
        return copy;
    }

    /** A request for `download`, made before it, so that a `stop` in between counts */
    synchronized Object want(String id) {
        Object request = new Object();
        wanted.put(id, request);
        return request;
    }

    /** What has arrived stays, for the next time */
    synchronized void stop(String id) {
        wanted.remove(id);
    }

    synchronized void stopAll() {
        wanted.clear();
    }

    synchronized void remove(String id) {
        wanted.remove(id);
        done(id).delete();
        unfinished(id).delete();
    }

    /** Moves a file of the app here. Throws when that isn't possible, and the file stays where it is */
    void keep(String id, File file) throws IOException {
        if (!file.isFile()) throw new IOException("No such file");
        makeRoom(id, file.length());
        // Android can refuse to move a file from the app's files to its cache
        if (!file.renameTo(done(id))) {
            copy(file, unfinished(id));
            if (!unfinished(id).renameTo(done(id))) throw new IOException("The file couldn't be moved");
            file.delete();
        }
        unfinished(id).delete();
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

    /** Gets the rest of the video. One at a time */
    File download(String id, String url, Object request) throws IOException {
        HttpURLConnection connection = null;
        try {
            File copy = get(id);
            if (copy != null) return copy;
            if (!isWanted(id, request)) throw new IOException();
            File part = unfinished(id);
            long start = part.length();
            connection = connector.open(new URL(url));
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
            makeRoom(id, size);
            if (dir.getUsableSpace() < size - start + SPARE_BYTES) throw new IOException();
            try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(part, true)) {
                byte[] buffer = new byte[64 * 1024];
                for (int count; (count = in.read(buffer)) >= 0; ) {
                    if (!isWanted(id, request)) throw new IOException();
                    out.write(buffer, 0, count);
                }
            }
            return finish(id, size, request);
        } catch (IOException | RuntimeException e) {
            throw new IOException("The video couldn't be copied");
        } finally {
            end(id, request);
            if (connection != null) connection.disconnect();
        }
    }

    // From "bytes <first>-<last>/<size>", or "bytes */<size>" when nothing is left
    private static long size(HttpURLConnection connection) {
        String range = connection.getHeaderField("Content-Range");
        return Long.parseLong(range.substring(range.lastIndexOf('/') + 1));
    }

    private synchronized boolean isWanted(String id, Object request) {
        return wanted.get(id) == request;
    }

    private synchronized void end(String id, Object request) {
        if (isWanted(id, request)) wanted.remove(id);
    }

    private synchronized File finish(String id, long size, Object request) throws IOException {
        File part = unfinished(id);
        if (!isWanted(id, request) || part.length() < size) throw new IOException();
        if (part.length() > size) {
            part.delete();
            throw new IOException();
        }
        if (!part.renameTo(done(id))) throw new IOException();
        return done(id);
    }

    /** Deletes the copies played longest ago until this one fits */
    private synchronized void makeRoom(String id, long size) throws IOException {
        if (size > maxBytes) throw new IOException("Too large");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("No folder for copies");
        File[] others = dir.listFiles((dir, name) -> !name.equals(id + DONE) && !name.equals(id + UNFINISHED));
        if (others == null) return;
        // Read once: a time that changes meanwhile would break the sorting
        long[][] ages = new long[others.length][];
        long total = size;
        for (int i = 0; i < others.length; i++) {
            ages[i] = new long[] { others[i].lastModified(), i };
            total += others[i].length();
        }
        Arrays.sort(ages, Comparator.comparingLong((long[] age) -> age[0]));
        for (long[] age : ages) {
            if (total <= maxBytes) return;
            File oldest = others[(int) age[1]];
            total -= oldest.length();
            oldest.delete();
        }
    }

    private File done(String id) {
        return new File(dir, id + DONE);
    }

    private File unfinished(String id) {
        return new File(dir, id + UNFINISHED);
    }
}
