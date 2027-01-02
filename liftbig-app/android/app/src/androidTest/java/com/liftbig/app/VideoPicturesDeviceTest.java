package com.liftbig.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;
import org.junit.After;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Makes the pictures for dragging from made-up samples, which only a phone's own decoder can do */
@RunWith(AndroidJUnit4.class)
public class VideoPicturesDeviceTest {

    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    private final File video = new File(context.getCacheDir(), "pictures-source");
    private final File out = new File(context.getCacheDir(), "pictures-out");
    private final List<Integer> percents = new ArrayList<>();

    private final VideoCopies.Making making = new VideoCopies.Making() {
        @Override
        public void percent(int percent) {
            percents.add(percent);
        }

        @Override
        public void check(long bytes) {}
    };

    @After
    public void clear() {
        video.delete();
        out.delete();
    }

    private void sample(String name) throws IOException {
        Context test = InstrumentationRegistry.getInstrumentation().getContext();
        try (InputStream in = test.getAssets().open("videos/" + name); OutputStream to = new FileOutputStream(video)) {
            byte[] bytes = new byte[in.available()];
            assertEquals(bytes.length, in.read(bytes));
            to.write(bytes);
        }
    }

    private ByteBuffer pack() throws IOException {
        byte[] bytes = new byte[(int) out.length()];
        try (DataInputStream in = new DataInputStream(new FileInputStream(out))) {
            in.readFully(bytes);
        }
        return ByteBuffer.wrap(bytes);
    }

    @Test
    public void hasEveryFrameUprightAndInOrder() throws IOException {
        // Turned a quarter, with frames stored out of order
        sample("filmed.mov");
        VideoPictures.make(video, out, making);
        ByteBuffer pack = pack();
        int count = pack.getInt(pack.capacity() - 4);
        assertEquals(90, count);
        int index = pack.capacity() - 4 - 8 * count;
        int start = 0;
        for (int i = 0; i < count; i++) {
            assertEquals(i * 1e6 / 30, pack.getInt(index + 8 * i), 1000);
            int length = pack.getInt(index + 8 * i + 4);
            Bitmap picture = BitmapFactory.decodeByteArray(pack.array(), start, length);
            assertEquals(240, picture.getWidth());
            assertEquals(320, picture.getHeight());
            assertTrue(Color.red(picture.getPixel(120, 40)) > 150);
            assertTrue(Color.blue(picture.getPixel(120, 280)) > 150);
            start += length;
        }
        assertEquals(index, start);
        assertEquals(100, (int) percents.get(percents.size() - 1));
    }

    @Test
    public void makesALargeVideoSmallerAndLeavesOutWhatADragCanNotShow() throws IOException {
        // 1 second of 1080x1920 at 60 frames a second, red above blue
        sample("large.mp4");
        VideoPictures.make(video, out, making);
        ByteBuffer pack = pack();
        int count = pack.getInt(pack.capacity() - 4);
        assertEquals(30, count);
        int length = pack.getInt(pack.capacity() - 4 - 8 * count + 4);
        Bitmap picture = BitmapFactory.decodeByteArray(pack.array(), 0, length);
        assertEquals(720, picture.getWidth());
        assertEquals(1280, picture.getHeight());
        assertTrue(Color.red(picture.getPixel(360, 200)) > 150);
        assertTrue(Color.blue(picture.getPixel(360, 1000)) > 150);
    }

    @Test
    public void tellsWhenTheFramesWithoutAPictureBegin() throws IOException {
        // 60 frames a second, of which every other one gets a picture
        sample("large.mp4");
        VideoPictures.make(video, out, making);
        ByteBuffer pack = pack();
        int count = pack.getInt(pack.capacity() - 4);
        int index = pack.capacity() - 4 - 8 * count;
        int start = 0;
        for (int i = 0; i < count; i++) start += pack.getInt(index + 8 * i + 4);
        assertEquals(4 * 30, index - start);
        for (int i = 0; i < 30; i++) assertEquals((2 * i + 1) * 1e6 / 60, pack.getInt(start + 4 * i), 1000);
    }

    @Test
    public void readsWhatOtherAppsMake() throws IOException {
        for (String name : new String[] { "vp9.mp4", "opus.mp4", "trimmed.mp4" }) {
            sample(name);
            VideoPictures.make(video, out, making);
            ByteBuffer pack = pack();
            assertTrue(name, pack.getInt(pack.capacity() - 4) > 30);
        }
    }

    @Test
    public void stopsWhenItIsNoLongerWanted() throws IOException {
        sample("filmed.mov");
        VideoCopies.Making stopped = new VideoCopies.Making() {
            @Override
            public void percent(int percent) {
                percents.add(percent);
            }

            @Override
            public void check(long bytes) throws IOException {
                if (!percents.isEmpty()) throw new IOException("No longer wanted");
            }
        };
        assertThrows(IOException.class, () -> VideoPictures.make(video, out, stopped));
        assertEquals(1, percents.size());
        // And the phone's decoder is free again
        VideoPictures.make(video, out, making);
    }

    @Test
    public void refusesWhatIsNoVideo() throws IOException {
        try (OutputStream to = new FileOutputStream(video)) {
            to.write(new byte[5000]);
        }
        assertThrows(IOException.class, () -> VideoPictures.make(video, out, making));
    }
}
