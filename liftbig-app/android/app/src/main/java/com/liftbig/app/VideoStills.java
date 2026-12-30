package com.liftbig.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.media.MediaDataSource;
import android.media.MediaMetadataRetriever;
import android.os.Build;
import androidx.annotation.Nullable;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.regex.Pattern;

/** Small still images of videos, one JPEG per video id in the app's private storage */
final class VideoStills {

    /** Opens the video a still is taken from */
    interface Source {
        void open(MediaMetadataRetriever reader);
    }

    private static final int SHORTER_SIDE = 192;
    private static final int JPEG_QUALITY = 80;
    private static final long MOMENT_MS = 1_000;
    private static final String UNFINISHED = ".unfinished";
    private static final Pattern ID = Pattern.compile("[A-Za-z0-9-]{1,64}");

    private VideoStills() {}

    private static File dir(Context context) {
        return new File(context.getFilesDir(), "video-stills");
    }

    static File of(Context context, String id) {
        return new File(dir(context), id + ".jpg");
    }

    /** So the web side stays in the folder */
    static boolean isId(@Nullable String id) {
        return id != null && ID.matcher(id).matches();
    }

    static boolean isHttps(@Nullable String url) {
        return url != null && url.regionMatches(true, 0, "https://", 0, 8);
    }

    static Source link(String url, ResumableUpload.Connector connector) {
        RemoteVideo video = new RemoteVideo(url, connector);
        return (reader) ->
            reader.setDataSource(
                new MediaDataSource() {
                    @Override
                    public int readAt(long position, byte[] buffer, int offset, int size) throws IOException {
                        return video.readAt(position, buffer, offset, size);
                    }

                    @Override
                    public long getSize() throws IOException {
                        return video.size();
                    }

                    @Override
                    public void close() {}
                }
            );
    }

    /** Deletes what a killed app left half written. Not while a still is being made */
    static void clearUnfinished(Context context) {
        File[] files = dir(context).listFiles((dir, name) -> name.endsWith(UNFINISHED));
        if (files == null) return;
        for (File file : files) file.delete();
    }

    /** Makes the still unless it's there already. Throws when no picture can be read */
    static File make(Context context, String id, Source source) throws IOException {
        File still = of(context, id);
        if (still.isFile()) return still;
        File dir = dir(context);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("No folder for stills");
        File unfinished = new File(dir, id + UNFINISHED);
        Bitmap picture = picture(source);
        try {
            try (OutputStream out = new FileOutputStream(unfinished)) {
                if (!picture.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out)) throw new IOException("No JPEG");
            }
            if (!unfinished.renameTo(still)) throw new IOException("The still couldn't be moved");
            return still;
        } finally {
            picture.recycle();
            // Nothing there once it was moved
            unfinished.delete();
        }
    }

    private static Bitmap picture(Source source) throws IOException {
        MediaMetadataRetriever reader = new MediaMetadataRetriever();
        try {
            source.open(reader);
            long atUs = momentUs(number(reader, MediaMetadataRetriever.METADATA_KEY_DURATION));
            int width = number(reader, MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH);
            int height = number(reader, MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT);
            Bitmap frame = frame(reader, atUs, MediaMetadataRetriever.OPTION_CLOSEST, width, height);
            // Some decoders give only key frames
            if (frame == null) frame = frame(reader, atUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, width, height);
            if (frame == null) throw new IOException("No picture in the video");
            return small(frame);
        } finally {
            SetClip.close(reader);
        }
    }

    /** Upright: the retriever turns the picture the way the video is shown */
    @Nullable
    private static Bitmap frame(MediaMetadataRetriever reader, long atUs, int option, int width, int height) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O_MR1 || width <= 0 || height <= 0) {
            return reader.getFrameAtTime(atUs, option);
        }
        // A square to fit into, as the frame can come out turned against its stored size
        int side = longerSide(width, height);
        return reader.getScaledFrameAtTime(atUs, option, side, side);
    }

    private static Bitmap small(Bitmap frame) {
        int side = longerSide(frame.getWidth(), frame.getHeight());
        float scale = (float) side / Math.max(frame.getWidth(), frame.getHeight());
        if (scale >= 1) return frame;
        int width = Math.max(1, Math.round(frame.getWidth() * scale));
        int height = Math.max(1, Math.round(frame.getHeight() * scale));
        Bitmap scaled = Bitmap.createScaledBitmap(frame, width, height, true);
        if (scaled != frame) frame.recycle();
        return scaled;
    }

    /** A second in, or halfway through a clip shorter than that would allow */
    static long momentUs(long durationMs) {
        return durationMs >= MOMENT_MS ? MOMENT_MS * 1000 : durationMs * 1000 / 2;
    }

    /** Of the still, when its shorter side is 192; a smaller video keeps its size */
    static int longerSide(int width, int height) {
        int longer = Math.max(width, height);
        int shorter = Math.min(width, height);
        return shorter <= SHORTER_SIDE ? longer : Math.round((float) longer * SHORTER_SIDE / shorter);
    }

    /** 0 when missing */
    private static int number(MediaMetadataRetriever reader, int key) {
        String text = reader.extractMetadata(key);
        return text == null ? 0 : Integer.parseInt(text);
    }
}
