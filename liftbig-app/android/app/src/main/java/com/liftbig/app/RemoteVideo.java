package com.liftbig.app;

import java.io.DataInputStream;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Reads the parts of a video behind a playback link that a still needs. Android
 * can open a link by itself, but its media service then writes the whole link
 * to the phone's log when that fails, after half a minute of tries. The link is
 * a secret: nothing here logs it, and an exception that may quote it goes no
 * further, as Android logs those too.
 */
final class RemoteVideo {

    static final int BLOCK = 512 * 1024;
    private static final int KEPT_BLOCKS = 8;
    private static final int TIMEOUT_MS = 20_000;

    private final String url;
    private final ResumableUpload.Connector connector;
    /** The blocks used last, by their number */
    private final Map<Long, byte[]> blocks = new LinkedHashMap<>(KEPT_BLOCKS * 2, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<Long, byte[]> eldest) {
            return size() > KEPT_BLOCKS;
        }
    };
    private long size = -1;
    private boolean failed;

    RemoteVideo(String url, ResumableUpload.Connector connector) {
        this.url = url;
        this.connector = connector;
    }

    synchronized long size() throws IOException {
        if (size < 0) block(0);
        return size;
    }

    /** As MediaDataSource wants it: how many bytes it read, or -1 at the end */
    synchronized int readAt(long position, byte[] buffer, int offset, int length) throws IOException {
        if (length == 0) return 0;
        int available = (int) Math.min(length, size() - position);
        if (available <= 0) return -1;
        for (int read = 0; read < available; ) {
            byte[] block = block((position + read) / BLOCK);
            int from = (int) ((position + read) % BLOCK);
            int count = Math.min(available - read, block.length - from);
            // The size it was given changed on the way
            if (count <= 0) throw new IOException("The video changed");
            System.arraycopy(block, from, buffer, offset + read, count);
            read += count;
        }
        return available;
    }

    private byte[] block(long number) throws IOException {
        byte[] block = blocks.get(number);
        if (block != null) return block;
        try {
            if (failed) throw new IOException();
            block = fetch(number * BLOCK);
        } catch (IOException | RuntimeException e) {
            // Android asks again and again after an error
            failed = true;
            throw new IOException("The video can't be read");
        }
        blocks.put(number, block);
        return block;
    }

    private byte[] fetch(long start) throws IOException {
        HttpURLConnection connection = connector.open(new URL(url));
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(TIMEOUT_MS);
            connection.setReadTimeout(TIMEOUT_MS);
            connection.setRequestProperty("Accept-Encoding", "identity");
            connection.setRequestProperty("Range", "bytes=" + start + "-" + (start + BLOCK - 1));
            if (connection.getResponseCode() != HttpURLConnection.HTTP_PARTIAL) throw new IOException();
            // bytes <first>-<last>/<size>
            String range = connection.getHeaderField("Content-Range");
            size = Long.parseLong(range.substring(range.lastIndexOf('/') + 1));
            byte[] block = new byte[(int) Math.min(BLOCK, size - start)];
            try (DataInputStream in = new DataInputStream(connection.getInputStream())) {
                in.readFully(block);
            }
            return block;
        } finally {
            connection.disconnect();
        }
    }
}
