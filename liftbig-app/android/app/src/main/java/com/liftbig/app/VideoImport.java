package com.liftbig.app;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.media.MediaMuxer;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.util.Log;
import androidx.annotation.Nullable;
import com.getcapacitor.JSObject;
import java.io.File;
import java.io.FileDescriptor;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.function.BooleanSupplier;

/**
 * Copies a video chosen from the phone into the clips folder. The picture and
 * the sound go over as they are, nothing is encoded again. Everything else in
 * the file stays behind: the location, the phone's name, comments, tracks of
 * sensor data, and what was trimmed off. The original is only read.
 */
final class VideoImport {

    // PickError in set-recorder.ts, which shares NO_SPACE and FAILED with the recorder
    static final String TOO_LONG = "TOO_LONG";
    static final String TOO_LARGE = "TOO_LARGE";
    static final String UNREADABLE = "UNREADABLE";

    private static final String TAG = "VideoImport";

    /** 2000-01-01. Phones write 1904 for "no date" */
    private static final long EARLIEST_MS = 946_684_800_000L;
    private static final int FIRST_BUFFER = 1024 * 1024;
    private static final int LARGEST_BUFFER = 64 * 1024 * 1024;
    /** Enough to get past the pictures that are stored out of order at the start */
    private static final int FIRST_SAMPLES = 64;
    /** With less than this left, a failed write is put down to the storage */
    private static final long LEAST_ROOM = 1024 * 1024;
    /** A copy may end this much before its source does; more means that part of it couldn't be read */
    private static final long CUT_SHORT_US = 1_000_000;
    /** Up to this before the start or after the end isn't a trim: sound begins a little early, and pictures can sit a few places off */
    private static final long UNNOTICED_US = 100_000;
    /** Of a trimmed video's start, when no full picture comes sooner */
    private static final long MOST_LOST_US = 2_000_000;

    /** Why there is no copy; the code is a PickError */
    static final class Refused extends Exception {

        final String code;

        Refused(String code, String message) {
            this(code, message, null);
        }

        Refused(String code, String message, @Nullable Throwable cause) {
            super(message, cause);
            this.code = code;
        }
    }

    /** What the source says about itself */
    private static final class Source {

        final long durationMs;
        final int rotation;
        final Date filmedAt;

        private Source(long durationMs, int rotation, Date filmedAt) {
            this.durationMs = durationMs;
            this.rotation = rotation;
            this.filmedAt = filmedAt;
        }
    }

    private VideoImport() {}

    /** Copies are written here, out of reach of the plugin's keepOnly, and moved to the clips when finished */
    static File unfinishedDir(Context context) {
        return new File(context.getFilesDir(), "set-clips-unfinished");
    }

    /** Deletes what a killed app left half copied. Not while a copy runs */
    static void clearUnfinished(Context context) {
        File[] files = unfinishedDir(context).listFiles();
        if (files == null) return;
        for (File file : files) file.delete();
    }

    /**
     * Gives the PickedVideo of set-recorder.ts. Takes as long as reading the
     * whole video; stops early, without a copy, once nobody waits for it.
     */
    static JSObject copy(Context context, Uri uri, long maxDurationMs, long maxSizeBytes, BooleanSupplier abandoned)
        throws Refused {
        File unfinished = unfinishedDir(context);
        File clips = SetRecorderPlugin.clipsDir(context);
        for (File dir : new File[] { unfinished, clips }) {
            if (!dir.isDirectory() && !dir.mkdirs()) throw new Refused(RecordSetActivity.FAILED, "No folder for the copy");
        }
        File copy = new File(unfinished, SetClip.newName());
        try (ParcelFileDescriptor original = context.getContentResolver().openFileDescriptor(uri, "r")) {
            if (original == null) throw new Refused(RecordSetActivity.FAILED, "The video didn't open");
            FileDescriptor file = original.getFileDescriptor();
            Source source = read(file);
            long size = original.getStatSize();
            check(source.durationMs, size, maxDurationMs, maxSizeBytes);
            if (!SetClip.hasRoom(unfinished, size > 0 ? size : maxSizeBytes)) {
                throw new Refused(RecordSetActivity.NO_SPACE, "Not enough space for the copy");
            }
            remux(file, source, copy, maxSizeBytes, abandoned);

            Date recordedAt = recordedAt(source.filmedAt, takenAt(context.getContentResolver(), uri), new Date());
            JSObject video = SetClip.describe(copy, recordedAt);
            if (video == null) throw new Refused(RecordSetActivity.FAILED, "The copy can't be read");
            // The copy can come out a little longer or larger than the source
            check(video.optLong("durationMs"), copy.length(), maxDurationMs, maxSizeBytes);
            if (abandoned.getAsBoolean()) throw new Refused(RecordSetActivity.FAILED, "Nobody waits for the copy");
            if (!copy.renameTo(new File(clips, copy.getName()))) {
                throw new Refused(RecordSetActivity.FAILED, "The copy couldn't be moved");
            }
            return video;
        } catch (IOException | RuntimeException e) {
            // RuntimeException: also a SecurityException, when the picker's permission has run out
            throw new Refused(RecordSetActivity.FAILED, "The copy failed", e);
        } finally {
            // Nothing there once it was moved
            copy.delete();
        }
    }

    private static void check(long durationMs, long sizeBytes, long maxDurationMs, long maxSizeBytes) throws Refused {
        String code = overLimit(durationMs, sizeBytes, maxDurationMs, maxSizeBytes);
        if (code != null) throw new Refused(code, "Over the limit: " + durationMs + " ms, " + sizeBytes + " bytes");
    }

    /** TOO_LONG, TOO_LARGE or null; an unknown size is below zero */
    @Nullable
    static String overLimit(long durationMs, long sizeBytes, long maxDurationMs, long maxSizeBytes) {
        if (durationMs > maxDurationMs) return TOO_LONG;
        return sizeBytes > maxSizeBytes ? TOO_LARGE : null;
    }

    private static Source read(FileDescriptor file) throws Refused {
        MediaMetadataRetriever reader = new MediaMetadataRetriever();
        try {
            reader.setDataSource(file);
            long durationMs = Long.parseLong(reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
            String rotation = reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION);
            Date filmedAt = filmedAt(reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DATE));
            return new Source(durationMs, rotation == null ? 0 : Integer.parseInt(rotation), filmedAt);
        } catch (RuntimeException e) {
            // Also when the length is missing: parsing null is a NumberFormatException
            throw new Refused(UNREADABLE, "Not a readable video", e);
        } finally {
            SetClip.close(reader);
        }
    }

    /** From METADATA_KEY_DATE, e.g. 20260521T101500.000Z; null for anything else */
    @Nullable
    static Date filmedAt(@Nullable String text) {
        if (text == null) return null;
        SimpleDateFormat format = new SimpleDateFormat("yyyyMMdd'T'HHmmss.SSS'Z'", Locale.US);
        format.setTimeZone(TimeZone.getTimeZone("UTC"));
        format.setLenient(false);
        try {
            return format.parse(text);
        } catch (ParseException e) {
            return null;
        }
    }

    /** The first date that can be true, or else now */
    static Date recordedAt(@Nullable Date filmed, @Nullable Date taken, Date now) {
        for (Date date : new Date[] { filmed, taken }) {
            if (date != null && date.getTime() >= EARLIEST_MS && !date.after(now)) return date;
        }
        return now;
    }

    /** The media store's date, as far as the picker shows it */
    @Nullable
    private static Date takenAt(ContentResolver resolver, Uri uri) {
        String[] column = { MediaStore.Video.VideoColumns.DATE_TAKEN };
        try (Cursor row = resolver.query(uri, column, null, null, null)) {
            if (row == null || !row.moveToFirst()) return null;
            int index = row.getColumnIndex(column[0]);
            return index < 0 || row.isNull(index) ? null : new Date(row.getLong(index));
        } catch (RuntimeException e) {
            // Document pickers don't know the column, and may say so this way
            return null;
        }
    }

    private static void remux(FileDescriptor file, Source source, File copy, long maxSizeBytes, BooleanSupplier abandoned)
        throws IOException, Refused {
        MediaExtractor reader = new MediaExtractor();
        MediaMuxer writer = null;
        try {
            open(reader, file);
            writer = new MediaMuxer(copy.getPath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            // By track of the source, the track of the copy it goes to; -1 for those left out
            int[] targets = new int[reader.getTrackCount()];
            int video = -1;
            boolean audio = false;
            long videoUs = 0;
            for (int track = 0; track < targets.length; track++) {
                targets[track] = -1;
                MediaFormat format = reader.getTrackFormat(track);
                String mime = String.valueOf(format.getString(MediaFormat.KEY_MIME));
                if (mime.startsWith("video/") && video < 0) {
                    targets[track] = add(writer, format);
                    if (targets[track] < 0) throw new Refused(UNREADABLE, "MP4 can't hold " + mime);
                    video = track;
                    if (format.containsKey(MediaFormat.KEY_DURATION)) videoUs = format.getLong(MediaFormat.KEY_DURATION);
                } else if (mime.startsWith("audio/") && !audio) {
                    targets[track] = add(writer, format);
                    audio = targets[track] >= 0;
                }
            }
            if (video < 0) throw new Refused(UNREADABLE, "No video track");
            writer.setOrientationHint(source.rotation);
            // Never setLocation: this is how the location stays behind
            // Unknown in a file stored in fragments, which gives 0
            long endUs = source.durationMs > 0 ? source.durationMs * 1000 + UNNOTICED_US : Long.MAX_VALUE;
            Kept kept = select(reader, file, targets, video, endUs);
            writer.start();
            long readUs = copySamples(reader, writer, targets, video, kept, maxSizeBytes, abandoned);
            if (readUs < videoUs - CUT_SHORT_US) {
                throw new Refused(RecordSetActivity.FAILED, "Only part of the video could be read");
            }
            writer.stop();
        } catch (IllegalStateException | IllegalArgumentException e) {
            // The muxer doesn't tell why it couldn't write. With room left it's the video, e.g. pictures
            // stored out of order, which MP4 takes only since Android 7.1
            boolean full = !SetClip.hasRoom(copy.getParentFile(), LEAST_ROOM);
            throw new Refused(full ? RecordSetActivity.NO_SPACE : UNREADABLE, "Writing the copy failed", e);
        } finally {
            reader.release();
            if (writer != null) release(writer);
        }
    }

    private static void open(MediaExtractor reader, FileDescriptor source) throws Refused {
        try {
            reader.setDataSource(source);
        } catch (IOException | RuntimeException e) {
            throw new Refused(UNREADABLE, "Not a readable video", e);
        }
    }

    /** The track's number in the copy, or -1 when MP4 can't hold it on this Android version */
    private static int add(MediaMuxer writer, MediaFormat format) {
        try {
            return writer.addTrack(format);
        } catch (IllegalStateException | IllegalArgumentException e) {
            Log.w(TAG, "Not for MP4: " + format.getString(MediaFormat.KEY_MIME));
            return -1;
        }
    }

    /**
     * Which part of the source the copy has, by the source's times. A video that was trimmed without
     * encoding it again still has what was cut off, before 0 or after its end; players hide it. The
     * copy would show it again, so it stays behind.
     */
    private static final class Kept {

        /** Of the first sample in the file; below 0 when something is hidden before the start */
        final long earliestUs;
        final long startUs;
        final long endUs;

        private Kept(long earliestUs, long startUs, long endUs) {
            this.earliestUs = earliestUs;
            this.startUs = startUs;
            this.endUs = endUs;
        }
    }

    /**
     * Selects the tracks to copy. A video can only start at a full picture, so a trimmed one starts
     * at the first of those after its cut.
     */
    private static Kept select(MediaExtractor reader, FileDescriptor source, int[] targets, int video, long endUs)
        throws Refused {
        // Looks ahead with a reader of its own, so the other one stays at the start
        MediaExtractor ahead = new MediaExtractor();
        try {
            open(ahead, source);
            for (int track = 0; track < targets.length; track++) {
                if (targets[track] < 0) continue;
                reader.selectTrack(track);
                ahead.selectTrack(track);
            }
            long earliestUs = 0;
            long startUs = 0;
            boolean trimmed = false;
            boolean seen = false;
            for (int i = 0, track; (i < FIRST_SAMPLES || trimmed || !seen) && (track = ahead.getSampleTrackIndex()) >= 0; i++) {
                long timeUs = ahead.getSampleTime();
                earliestUs = Math.min(earliestUs, timeUs);
                if (timeUs >= -UNNOTICED_US) startUs = Math.min(startUs, timeUs);
                if (track == video) {
                    seen = true;
                    if (timeUs < -UNNOTICED_US) {
                        trimmed = true;
                    } else if (trimmed && (ahead.getSampleFlags() & MediaExtractor.SAMPLE_FLAG_SYNC) != 0) {
                        if (timeUs > MOST_LOST_US) break;
                        return new Kept(earliestUs, timeUs, endUs);
                    }
                }
                ahead.advance();
            }
            if (trimmed) throw new Refused(UNREADABLE, "Trimmed too far from a full picture");
            return new Kept(earliestUs, startUs, endUs);
        } finally {
            ahead.release();
        }
    }

    /** Gives how much of the picture's track could be read, with what stays behind */
    private static long copySamples(
        MediaExtractor reader,
        MediaMuxer writer,
        int[] targets,
        int video,
        Kept kept,
        long maxSizeBytes,
        BooleanSupplier abandoned
    ) throws Refused {
        ByteBuffer buffer = ByteBuffer.allocateDirect(FIRST_BUFFER);
        MediaCodec.BufferInfo sample = new MediaCodec.BufferInfo();
        long written = 0;
        long readUs = 0;
        boolean ended = false;
        // Not by the time, which is -1 at the end but can be that in a trimmed video as well
        for (int track; (track = reader.getSampleTrackIndex()) >= 0; reader.advance()) {
            if (abandoned.getAsBoolean()) throw new Refused(RecordSetActivity.FAILED, "Nobody waits for the copy");
            buffer = readSample(reader, buffer);
            if (buffer.remaining() == 0) continue;
            long timeUs = reader.getSampleTime();
            if (track == video) readUs = Math.max(readUs, timeUs - kept.earliestUs);
            // Pictures stored after one that is left out at the end may need it, so they go as well
            if (track == video && timeUs > kept.endUs) ended = true;
            if (timeUs < kept.startUs || timeUs > kept.endUs || (track == video && ended)) continue;
            written += buffer.remaining();
            if (written > maxSizeBytes) throw new Refused(TOO_LARGE, "The copy grew over the limit");
            int flags = reader.getSampleFlags();
            if ((flags & MediaExtractor.SAMPLE_FLAG_ENCRYPTED) != 0) throw new Refused(UNREADABLE, "The video is protected");
            // The extractor's other flags mean something else to the muxer
            int key = (flags & MediaExtractor.SAMPLE_FLAG_SYNC) != 0 ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0;
            sample.set(0, buffer.remaining(), timeUs - kept.startUs, key);
            writer.writeSampleData(targets[track], buffer, sample);
        }
        return readUs;
    }

    /** The current sample, in `buffer` or in a larger one when it doesn't fit; MediaExtractor tells its size only since API 28 */
    static ByteBuffer readSample(MediaExtractor reader, ByteBuffer buffer) {
        while (true) {
            buffer.clear();
            try {
                int size = reader.readSampleData(buffer, 0);
                buffer.position(0).limit(Math.max(0, size));
                return buffer;
            } catch (IllegalArgumentException e) {
                if (buffer.capacity() >= LARGEST_BUFFER) throw e;
                buffer = ByteBuffer.allocateDirect(buffer.capacity() * 2);
            }
        }
    }

    /** After an error this ends an unfinished file, which can fail as well */
    private static void release(MediaMuxer writer) {
        // It ends the file first. When that fails it lets go of it, and so of its space, only the next time
        for (int tries = 0; tries < 2; tries++) {
            try {
                writer.release();
                return;
            } catch (IllegalStateException e) {
                Log.w(TAG, "Closing the copy failed", e);
            }
        }
    }
}
