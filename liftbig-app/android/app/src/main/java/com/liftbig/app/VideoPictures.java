package com.liftbig.app;

import android.graphics.Bitmap;
import android.graphics.SurfaceTexture;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.opengl.EGL14;
import android.opengl.EGLConfig;
import android.opengl.EGLContext;
import android.opengl.EGLDisplay;
import android.opengl.EGLSurface;
import android.opengl.GLES11Ext;
import android.opengl.GLES20;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.view.Surface;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InterruptedIOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

/**
 * Goes through a video once with the phone's own decoder and writes a small
 * JPEG of every frame to one file, for video-pictures.ts: the JPEGs one after
 * another, then the times of the frames that got none, then for each JPEG its
 * time and its length, then how many there are. Times are in microseconds. All
 * numbers have 32 bits, the highest first.
 */
final class VideoPictures {

    /** Of the shorter side: sharp enough to judge a position while dragging */
    private static final int SHORTER_SIDE = 720;
    private static final int QUALITY = 70;
    /** 40 a second at most: a drag shows no more */
    private static final long APART_US = 24_000;
    private static final long WAIT_US = 10_000;
    /** A decoder that gives nothing for this long has broken down */
    private static final long STUCK_NS = TimeUnit.SECONDS.toNanos(10);

    private VideoPictures() {}

    static void make(File video, File out, VideoCopies.Making making) throws IOException {
        MediaExtractor reader = new MediaExtractor();
        MediaCodec decoder = null;
        Screen screen = null;
        try {
            reader.setDataSource(video.getPath());
            MediaFormat format = select(reader);
            int rotation = number(format, MediaFormat.KEY_ROTATION);
            boolean turned = rotation % 180 != 0;
            int width = format.getInteger(turned ? MediaFormat.KEY_HEIGHT : MediaFormat.KEY_WIDTH);
            int height = format.getInteger(turned ? MediaFormat.KEY_WIDTH : MediaFormat.KEY_HEIGHT);
            float scale = Math.min(1f, (float) SHORTER_SIDE / Math.min(width, height));
            screen = new Screen(even(width * scale), even(height * scale));
            prepare(format);
            decoder = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME));
            decoder.configure(format, screen.surface, null, 0);
            decoder.start();
            try (Pack pack = new Pack(out, screen.width, screen.height)) {
                copyFrames(reader, decoder, screen, pack, making, duration(format));
                pack.finish(making);
            }
            making.percent(100);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new InterruptedIOException();
        } finally {
            if (decoder != null) decoder.release();
            if (screen != null) screen.close();
            reader.release();
        }
    }

    private static MediaFormat select(MediaExtractor reader) throws IOException {
        for (int track = 0; track < reader.getTrackCount(); track++) {
            MediaFormat format = reader.getTrackFormat(track);
            if (!String.valueOf(format.getString(MediaFormat.KEY_MIME)).startsWith("video/")) continue;
            reader.selectTrack(track);
            return format;
        }
        throw new IOException("No video track");
    }

    private static void prepare(MediaFormat format) {
        // KEY_ALLOW_FRAME_DROP: since Android 10 a decoder leaves out frames that aren't fetched in time
        format.setInteger("allow-frame-drop", 0);
        // As fast as it can, not at the speed of playing: takes a phone two thirds of the time
        format.setInteger(MediaFormat.KEY_PRIORITY, 1);
        format.setInteger(MediaFormat.KEY_OPERATING_RATE, 1000);
        // HDR has no JPEG here, so the decoder makes it ordinary colours if it can
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            int transfer = number(format, MediaFormat.KEY_COLOR_TRANSFER);
            boolean hdr = transfer == MediaFormat.COLOR_TRANSFER_ST2084 || transfer == MediaFormat.COLOR_TRANSFER_HLG;
            if (hdr) format.setInteger(MediaFormat.KEY_COLOR_TRANSFER_REQUEST, MediaFormat.COLOR_TRANSFER_SDR_VIDEO);
        }
    }

    private static void copyFrames(
        MediaExtractor reader,
        MediaCodec decoder,
        Screen screen,
        Pack pack,
        VideoCopies.Making making,
        long durationUs
    ) throws IOException, InterruptedException {
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        boolean allRead = false;
        long lastUs = Long.MIN_VALUE / 2;
        long heard = System.nanoTime();
        int told = -1;
        while (true) {
            making.check(pack.size());
            while (!allRead) {
                int input = decoder.dequeueInputBuffer(0);
                if (input < 0) break;
                int size = reader.readSampleData(decoder.getInputBuffer(input), 0);
                allRead = size < 0;
                int flags = allRead ? MediaCodec.BUFFER_FLAG_END_OF_STREAM : 0;
                decoder.queueInputBuffer(input, 0, Math.max(0, size), allRead ? 0 : reader.getSampleTime(), flags);
                if (!allRead) reader.advance();
            }
            int output = decoder.dequeueOutputBuffer(info, WAIT_US);
            if (output < 0) {
                if (System.nanoTime() - heard > STUCK_NS) throw new IOException("The decoder is stuck");
                continue;
            }
            heard = System.nanoTime();
            boolean wanted = info.size > 0 && info.presentationTimeUs - lastUs >= APART_US;
            decoder.releaseOutputBuffer(output, wanted);
            if (wanted) {
                lastUs = info.presentationTimeUs;
                screen.awaitFrame();
                pack.add(lastUs, screen);
                int now = (int) Math.min(99, (lastUs * 100) / durationUs);
                if (now > told) making.percent(told = now);
            } else if (info.size > 0) {
                pack.leaveOut(info.presentationTimeUs);
            }
            if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) return;
        }
    }

    private static long duration(MediaFormat format) {
        return format.containsKey(MediaFormat.KEY_DURATION) ? Math.max(1, format.getLong(MediaFormat.KEY_DURATION)) : 1;
    }

    /** 0 when missing */
    private static int number(MediaFormat format, String key) {
        return format.containsKey(key) ? format.getInteger(key) : 0;
    }

    /** So JPEG's blocks of colour fit */
    private static int even(float side) {
        return Math.max(2, Math.round(side / 2) * 2);
    }

    private static final class Slot {

        final ByteBuffer pixels;
        final Bitmap bitmap;
        final ByteArrayOutputStream jpeg = new ByteArrayOutputStream(128 * 1024);

        Slot(int width, int height) {
            pixels = ByteBuffer.allocateDirect(width * height * 4).order(ByteOrder.nativeOrder());
            bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        }
    }

    /** The file: JPEGs are made beside the decoder, on threads of their own, and written in order */
    private static final class Pack implements AutoCloseable {

        private final DataOutputStream file;
        private final ExecutorService jpegs;
        private final BlockingQueue<Slot> free;
        private final ArrayDeque<Future<byte[]>> making = new ArrayDeque<>();
        private final List<Integer> times = new ArrayList<>();
        private final List<Integer> lengths = new ArrayList<>();
        private final List<Integer> leftOut = new ArrayList<>();
        private long size;

        Pack(File out, int width, int height) throws IOException {
            int threads = Math.max(2, Math.min(4, Runtime.getRuntime().availableProcessors() - 2));
            free = new ArrayBlockingQueue<>(threads + 2);
            for (int i = 0; i < threads + 2; i++) free.add(new Slot(width, height));
            file = new DataOutputStream(new BufferedOutputStream(new FileOutputStream(out), 256 * 1024));
            jpegs = Executors.newFixedThreadPool(threads);
        }

        long size() {
            return size;
        }

        /** The picture that the screen shows */
        void add(long timeUs, Screen screen) throws IOException, InterruptedException {
            // Before it waits for a place: one that failed gives none back
            while (!making.isEmpty() && (making.peek().isDone() || free.isEmpty())) write();
            Slot slot = free.take();
            screen.read(slot.pixels);
            times.add((int) timeUs);
            making.add(
                jpegs.submit(() -> {
                    slot.bitmap.copyPixelsFromBuffer(slot.pixels);
                    slot.jpeg.reset();
                    if (!slot.bitmap.compress(Bitmap.CompressFormat.JPEG, QUALITY, slot.jpeg)) throw new IOException("No JPEG");
                    byte[] jpeg = slot.jpeg.toByteArray();
                    free.add(slot);
                    return jpeg;
                })
            );
        }

        /** A frame without a picture, which the player still steps to */
        void leaveOut(long timeUs) {
            leftOut.add((int) timeUs);
        }

        private void write() throws IOException, InterruptedException {
            try {
                byte[] jpeg = making.remove().get();
                file.write(jpeg);
                lengths.add(jpeg.length);
                size += jpeg.length;
            } catch (ExecutionException e) {
                throw new IOException("A picture couldn't be made", e);
            }
        }

        void finish(VideoCopies.Making asked) throws IOException, InterruptedException {
            while (!making.isEmpty()) write();
            if (lengths.isEmpty()) throw new IOException("No picture in the video");
            for (int timeUs : leftOut) file.writeInt(timeUs);
            for (int i = 0; i < lengths.size(); i++) {
                file.writeInt(times.get(i));
                file.writeInt(lengths.get(i));
            }
            file.writeInt(lengths.size());
            file.flush();
            asked.check(size);
        }

        @Override
        public void close() throws IOException {
            jpegs.shutdownNow();
            file.close();
        }
    }

    /** Where the decoder puts its frames: the graphics chip makes each one small and turns it upright */
    private static final class Screen {

        private static final String VERTEX =
            "attribute vec2 place; uniform mat4 turn; varying vec2 at;" +
            "void main() { gl_Position = vec4(place * vec2(2, -2) + vec2(-1, 1), 0, 1); at = (turn * vec4(place, 0, 1)).xy; }";
        private static final String FRAGMENT =
            "#extension GL_OES_EGL_image_external : require\n" +
            "precision mediump float; varying vec2 at; uniform samplerExternalOES frame;" +
            "void main() { gl_FragColor = texture2D(frame, at); }";

        final int width;
        final int height;
        Surface surface;
        private EGLDisplay display;
        private EGLContext context;
        private EGLSurface target;
        private SurfaceTexture texture;
        private final HandlerThread listener = new HandlerThread("frames");
        private final Semaphore arrived = new Semaphore(0);
        private final float[] turn = new float[16];
        private int turnAt;

        Screen(int width, int height) throws IOException {
            this.width = width;
            this.height = height;
            try {
                open();
            } catch (IOException | RuntimeException e) {
                close();
                throw e;
            }
        }

        private void open() throws IOException {
            display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY);
            int[] version = new int[2];
            if (!EGL14.eglInitialize(display, version, 0, version, 1)) throw new IOException("No EGL");
            int[] wants = {
                EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8,
                EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT, EGL14.EGL_SURFACE_TYPE, EGL14.EGL_PBUFFER_BIT,
                EGL14.EGL_NONE,
            };
            EGLConfig[] configs = new EGLConfig[1];
            int[] count = new int[1];
            EGL14.eglChooseConfig(display, wants, 0, configs, 0, 1, count, 0);
            if (count[0] < 1) throw new IOException("No EGL configuration");
            int[] es2 = { EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE };
            context = EGL14.eglCreateContext(display, configs[0], EGL14.EGL_NO_CONTEXT, es2, 0);
            int[] size = { EGL14.EGL_WIDTH, width, EGL14.EGL_HEIGHT, height, EGL14.EGL_NONE };
            target = EGL14.eglCreatePbufferSurface(display, configs[0], size, 0);
            if (!EGL14.eglMakeCurrent(display, target, target, context)) throw new IOException("No EGL context");

            int program = GLES20.glCreateProgram();
            GLES20.glAttachShader(program, shader(GLES20.GL_VERTEX_SHADER, VERTEX));
            GLES20.glAttachShader(program, shader(GLES20.GL_FRAGMENT_SHADER, FRAGMENT));
            GLES20.glLinkProgram(program);
            GLES20.glUseProgram(program);
            turnAt = GLES20.glGetUniformLocation(program, "turn");
            FloatBuffer corners = ByteBuffer.allocateDirect(32).order(ByteOrder.nativeOrder()).asFloatBuffer();
            corners.put(new float[] { 0, 0, 1, 0, 0, 1, 1, 1 }).position(0);
            int place = GLES20.glGetAttribLocation(program, "place");
            GLES20.glEnableVertexAttribArray(place);
            GLES20.glVertexAttribPointer(place, 2, GLES20.GL_FLOAT, false, 0, corners);
            int[] name = new int[1];
            GLES20.glGenTextures(1, name, 0);
            GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, name[0]);
            int kind = GLES11Ext.GL_TEXTURE_EXTERNAL_OES;
            GLES20.glTexParameteri(kind, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR);
            GLES20.glTexParameteri(kind, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR);
            GLES20.glTexParameteri(kind, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE);
            GLES20.glTexParameteri(kind, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE);
            GLES20.glViewport(0, 0, width, height);
            texture = new SurfaceTexture(name[0]);
            listener.start();
            texture.setOnFrameAvailableListener((t) -> arrived.release(), new Handler(listener.getLooper()));
            surface = new Surface(texture);
        }

        private static int shader(int kind, String source) throws IOException {
            int shader = GLES20.glCreateShader(kind);
            GLES20.glShaderSource(shader, source);
            GLES20.glCompileShader(shader);
            int[] ok = new int[1];
            GLES20.glGetShaderiv(shader, GLES20.GL_COMPILE_STATUS, ok, 0);
            if (ok[0] == 0) throw new IOException("Shader: " + GLES20.glGetShaderInfoLog(shader));
            return shader;
        }

        void awaitFrame() throws IOException, InterruptedException {
            if (!arrived.tryAcquire(5, TimeUnit.SECONDS)) throw new IOException("The decoder's frame didn't arrive");
            texture.updateTexImage();
            texture.getTransformMatrix(turn);
        }

        /** Top row first */
        void read(ByteBuffer pixels) {
            GLES20.glUniformMatrix4fv(turnAt, 1, false, turn, 0);
            GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4);
            pixels.clear();
            GLES20.glReadPixels(0, 0, width, height, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, pixels);
        }

        /** Also when it was only partly opened */
        void close() {
            if (surface != null) surface.release();
            if (texture != null) texture.release();
            listener.quit();
            EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT);
            if (target != null) EGL14.eglDestroySurface(display, target);
            if (context != null) EGL14.eglDestroyContext(display, context);
        }
    }
}
