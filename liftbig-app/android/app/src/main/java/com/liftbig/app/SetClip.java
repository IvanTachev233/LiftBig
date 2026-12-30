package com.liftbig.app;

import android.media.MediaMetadataRetriever;
import android.os.StatFs;
import android.util.Log;
import androidx.annotation.Nullable;
import com.getcapacitor.JSObject;
import java.io.File;
import java.io.IOException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;

/** What a filmed clip and one copied from the phone have in common: the name, and what the web side is told */
final class SetClip {

    private static final String TAG = "SetClip";

    private SetClip() {}

    static String newName() {
        return "clip-" + UUID.randomUUID() + ".mp4";
    }

    /** `dir` must exist */
    static boolean hasRoom(File dir, long bytes) {
        try {
            return new StatFs(dir.getPath()).getAvailableBytes() >= bytes;
        } catch (IllegalArgumentException e) {
            // Android can't read the storage
            return false;
        }
    }

    /** PickedVideo in set-recorder.ts, measured from the finished file; null when it's unreadable */
    @Nullable
    static JSObject describe(File file, Date recordedAt) {
        JSObject described = measure(file);
        if (described == null) return null;
        described.put("file", file.getName());
        described.put("sizeBytes", file.length());
        described.put("recordedAt", utc(recordedAt));
        return described;
    }

    static String utc(Date date) {
        SimpleDateFormat utc = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        utc.setTimeZone(TimeZone.getTimeZone("UTC"));
        return utc.format(date);
    }

    /** The file's own length, which can differ a little from what was counted, and its frame size if known; null when unreadable */
    @Nullable
    private static JSObject measure(File file) {
        MediaMetadataRetriever reader = new MediaMetadataRetriever();
        try {
            reader.setDataSource(file.getPath());
            long durationMs = Long.parseLong(reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
            if (durationMs <= 0) return null;
            JSObject measured = new JSObject();
            measured.put("durationMs", durationMs);
            String width = reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH);
            String height = reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT);
            if (width != null && height != null) {
                measured.put("width", Integer.parseInt(width));
                measured.put("height", Integer.parseInt(height));
            }
            return measured;
        } catch (RuntimeException e) {
            // Also when the length is missing: parsing null is a NumberFormatException
            Log.e(TAG, "The clip can't be read", e);
            return null;
        } finally {
            close(reader);
        }
    }

    static void close(MediaMetadataRetriever reader) {
        try {
            reader.release();
        } catch (IOException e) {
            Log.w(TAG, "Closing a video failed", e);
        }
    }
}
