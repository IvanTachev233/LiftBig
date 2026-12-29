package com.liftbig.app;

import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Sends a file to a resumable session of Cloud Storage. It goes on however late
 * it is: a file that arrives after the API's expiry still counts.
 * Every try asks the server how far the upload got and sends the rest, so a
 * lost connection or a killed app costs only what was on its way. The session
 * URL is a secret: nothing here logs it, and an exception that may quote it
 * goes no further.
 */
final class ResumableUpload {

    enum Outcome {
        /** The server confirmed the whole file with 200 or 201, or has it from another session (412) */
        DONE,
        /** Nothing more to gain now; the job should run again later */
        AGAIN,
        /** The server no longer takes it */
        SESSION_GONE,
        FILE_MISSING,
    }

    /** Opens a connection on the network the job was given */
    interface Connector {
        HttpURLConnection open(URL url) throws IOException;
    }

    interface Progress {
        void sent(long bytes, long total);
    }

    private static final int TIMEOUT_MS = 20_000;
    private static final int MAX_FRUITLESS_TRIES = 20;

    private final String url;
    private final File file;
    private final String contentType;
    private final Connector connector;
    private final Progress progress;
    private volatile HttpURLConnection open;
    private volatile boolean stopped;
    /** How much the server had when the last try began */
    private long reached = -1;

    ResumableUpload(String url, File file, String contentType, Connector connector, Progress progress) {
        this.url = url;
        this.file = file;
        this.contentType = contentType;
        this.connector = connector;
        this.progress = progress;
    }

    /**
     * Tries again within the job, after 5 to 30 seconds. Handing a failed try back to Android costs
     * minutes: its timer is loose, and in Doze it waits for the next maintenance window. Gives up
     * its turn after 20 tries that brought nothing.
     */
    Outcome send() {
        long best = -1;
        int tries = 0;
        while (true) {
            Outcome outcome = tryOnce();
            if (outcome != Outcome.AGAIN) return outcome;
            tries = reached > best ? 1 : tries + 1;
            best = Math.max(best, reached);
            if (tries >= MAX_FRUITLESS_TRIES || !pause(Math.min(30_000, 5_000L * tries))) return outcome;
        }
    }

    Outcome tryOnce() {
        long size = file.length();
        if (size == 0) return Outcome.FILE_MISSING;
        try {
            HttpURLConnection question = connect();
            question.setRequestProperty("Content-Range", "bytes */" + size);
            question.setFixedLengthStreamingMode(0);
            question.getOutputStream().close();
            int status = question.getResponseCode();
            String range = question.getHeaderField("Range");
            question.disconnect();
            if (status != 308) return outcomeOf(status);

            long offset = nextByte(range);
            reached = offset;
            progress.sent(offset, size);
            // Every byte is there, but not the server's word that the upload is complete
            if (offset >= size) return Outcome.AGAIN;
            return outcomeOf(sendFrom(offset, size));
        } catch (IOException | NumberFormatException e) {
            return Outcome.AGAIN;
        }
    }

    /** Ends the run at once, also when a write waits on a dead connection */
    void stop() {
        synchronized (this) {
            stopped = true;
            notifyAll();
        }
        HttpURLConnection connection = open;
        // Closing a connection is network traffic, which Android forbids on the main thread
        if (connection != null) new Thread(connection::disconnect).start();
    }

    private int sendFrom(long offset, long size) throws IOException {
        HttpURLConnection connection = connect();
        connection.setRequestProperty("Content-Type", contentType);
        connection.setRequestProperty("Content-Range", "bytes " + offset + "-" + (size - 1) + "/" + size);
        connection.setFixedLengthStreamingMode(size - offset);
        try (RandomAccessFile in = new RandomAccessFile(file, "r"); OutputStream out = connection.getOutputStream()) {
            in.seek(offset);
            byte[] buffer = new byte[64 * 1024];
            long sent = offset;
            int read;
            while ((read = in.read(buffer)) != -1) {
                if (stopped) throw new IOException("stopped");
                out.write(buffer, 0, read);
                sent += read;
                progress.sent(sent, size);
            }
        }
        int status = connection.getResponseCode();
        connection.disconnect();
        return status;
    }

    static Outcome outcomeOf(int status) {
        // 412: the video's earlier session finished the file. The web side asks the API either way
        if (status == 200 || status == 201 || status == 412) return Outcome.DONE;
        boolean passing = status < 400 || status >= 500 || status == 408 || status == 429;
        return passing ? Outcome.AGAIN : Outcome.SESSION_GONE;
    }

    /** From a 308's `Range: bytes=0-<last>`; without one nothing is stored yet */
    static long nextByte(String range) {
        return range == null ? 0 : Long.parseLong(range.substring(range.lastIndexOf('-') + 1).trim()) + 1;
    }

    private HttpURLConnection connect() throws IOException {
        if (stopped) throw new IOException("stopped");
        HttpURLConnection connection = connector.open(new URL(url));
        connection.setRequestMethod("PUT");
        connection.setDoOutput(true);
        connection.setInstanceFollowRedirects(false); // 308 means "more to come" here
        connection.setConnectTimeout(TIMEOUT_MS);
        connection.setReadTimeout(TIMEOUT_MS);
        open = connection;
        return connection;
    }

    /** False when the run was stopped */
    private synchronized boolean pause(long ms) {
        long end = System.nanoTime() + ms * 1_000_000;
        try {
            for (long left = ms; left > 0 && !stopped; left = (end - System.nanoTime()) / 1_000_000) wait(left);
        } catch (InterruptedException e) {
            return false;
        }
        return !stopped;
    }
}
