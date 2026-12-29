package com.liftbig.app;

import android.Manifest;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.hardware.display.DisplayManager;
import android.media.MediaMetadataRetriever;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.WindowManager;
import android.widget.TextView;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import androidx.camera.core.AspectRatio;
import androidx.camera.core.Camera;
import androidx.camera.core.CameraInfo;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.CameraState;
import androidx.camera.core.DynamicRange;
import androidx.camera.core.Preview;
import androidx.camera.core.resolutionselector.AspectRatioStrategy;
import androidx.camera.core.resolutionselector.ResolutionSelector;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.video.FallbackStrategy;
import androidx.camera.video.FileOutputOptions;
import androidx.camera.video.PendingRecording;
import androidx.camera.video.Quality;
import androidx.camera.video.QualitySelector;
import androidx.camera.video.Recorder;
import androidx.camera.video.Recording;
import androidx.camera.video.VideoCapture;
import androidx.camera.video.VideoRecordEvent;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.JSObject;
import com.google.common.util.concurrent.ListenableFuture;
import java.io.File;
import java.io.IOException;
import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.function.Consumer;

/**
 * Full-screen camera for filming one set with the back camera, at 1080p. A
 * phone without it films at the best it has below that. One tap starts, one
 * stops, and it stops by itself at the limits it is given.
 * The clip goes to the app's private storage, with no location in it; without
 * microphone permission it has no sound.
 */
public class RecordSetActivity extends AppCompatActivity {

    static final String MAX_DURATION_MS = "maxDurationMs";
    static final String MAX_SIZE_BYTES = "maxSizeBytes";

    // RecorderError in set-recorder.ts
    static final String NO_CAMERA = "NO_CAMERA";
    static final String NO_SPACE = "NO_SPACE";
    static final String FAILED = "FAILED";

    private static final String TAG = "RecordSet";

    /** What came of the screen: a recording, an error, or neither when it was closed without filming */
    static final class Outcome {

        final JSObject recording;
        final String error;

        private Outcome(JSObject recording, String error) {
            this.recording = recording;
            this.error = error;
        }
    }

    // Kept outside the activity and its result: opening the app from its icon closes this screen at
    // once, which may be before the clip is finished. Main thread only.
    private static boolean clipPending;
    private static Outcome outcome;
    private static Consumer<Outcome> receiver;

    /** Gives what came of the screen that just closed, once a clip still being finished is ready */
    static void takeOutcome(Consumer<Outcome> receiver) {
        if (clipPending) {
            RecordSetActivity.receiver = receiver;
            return;
        }
        Outcome taken = outcome == null ? new Outcome(null, null) : outcome;
        outcome = null;
        receiver.accept(taken);
    }

    private long maxDurationMs;
    private long maxSizeBytes;

    private PreviewView previewView;
    private View recordButton;
    private TextView timer;
    private TextView hint;

    private Preview preview;
    private VideoCapture<Recorder> videoCapture;
    // Set from the tap on Start until the file is finished
    private Recording recording;
    private File clip;
    private Date startedAt;
    private boolean stopping;
    private boolean leftScreen;
    private boolean closed;

    // A half turn of the phone changes no configuration, so the display itself is watched
    private final DisplayManager.DisplayListener turned = new DisplayManager.DisplayListener() {
        @Override
        public void onDisplayChanged(int displayId) {
            if (recording != null || videoCapture == null) return;
            preview.setTargetRotation(rotation());
            videoCapture.setTargetRotation(rotation());
        }

        @Override
        public void onDisplayAdded(int displayId) {}

        @Override
        public void onDisplayRemoved(int displayId) {}
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (savedInstanceState != null) {
            // Rebuilt after Android closed the app: the web side that asked for a clip is gone, so
            // nothing would link what is filmed here
            finish();
            return;
        }
        outcome = null;
        maxDurationMs = getIntent().getLongExtra(MAX_DURATION_MS, 0);
        maxSizeBytes = getIntent().getLongExtra(MAX_SIZE_BYTES, 0);
        if (maxDurationMs <= 0 || maxSizeBytes <= 0) {
            fail(FAILED);
            return;
        }

        // The phone stands on its own while the lifter is under the bar
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setContentView(R.layout.activity_record_set);
        previewView = findViewById(R.id.preview);
        recordButton = findViewById(R.id.record);
        timer = findViewById(R.id.timer);
        hint = findViewById(R.id.hint);
        showElapsed(0);
        hint.setText(getString(R.string.record_set_hint, Math.round(maxDurationMs / 1000f)));

        recordButton.setOnClickListener((v) -> {
            if (recording == null) startRecording();
            else stopRecording();
        });
        findViewById(R.id.close).setOnClickListener((v) -> finish());
        getOnBackPressedDispatcher().addCallback(
            this,
            new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    // While filming, back keeps the clip, as Stop does
                    if (recording == null) finish();
                    else stopRecording();
                }
            }
        );
        ViewCompat.setOnApplyWindowInsetsListener(findViewById(R.id.controls), (view, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return insets;
        });

        getSystemService(DisplayManager.class).registerDisplayListener(turned, null);

        ListenableFuture<ProcessCameraProvider> provider = ProcessCameraProvider.getInstance(this);
        provider.addListener(
            () -> {
                try {
                    openCamera(provider.get());
                } catch (ExecutionException | InterruptedException | RuntimeException e) {
                    Log.e(TAG, "The camera didn't open", e);
                    fail(NO_CAMERA);
                }
            },
            ContextCompat.getMainExecutor(this)
        );
    }

    private void openCamera(ProcessCameraProvider provider) {
        if (isFinishing() || isDestroyed()) return;
        CameraSelector back = CameraSelector.DEFAULT_BACK_CAMERA;
        CameraInfo info = provider.getCameraInfo(back);
        // The phone's own recording profiles first; some leave out 1080p though the encoder can do it
        int profiles = Recorder.VIDEO_CAPABILITIES_SOURCE_CAMCORDER_PROFILE;
        int codecs = Recorder.VIDEO_CAPABILITIES_SOURCE_CODEC_CAPABILITIES;
        // Alone: CameraX may choose any quality on a list, so 1080p would only be a wish there
        QualitySelector fullHd = QualitySelector.from(Quality.FHD);
        Camera camera = null;
        if (canRecord1080p(info, profiles)) {
            camera = bind(provider, back, profiles, fullHd);
        } else if (canRecord1080p(info, codecs)) {
            camera = bind(provider, back, codecs, fullHd);
        }
        if (camera == null) {
            QualitySelector below = QualitySelector.fromOrderedList(
                Arrays.asList(Quality.HD, Quality.SD),
                FallbackStrategy.lowerQualityOrHigherThan(Quality.SD)
            );
            camera = bind(provider, back, profiles, below);
            if (camera == null) camera = bind(provider, back, codecs, below);
        }
        if (camera == null) {
            fail(NO_CAMERA);
            return;
        }
        camera
            .getCameraInfo()
            .getCameraState()
            .observe(this, (state) -> {
                CameraState.StateError error = state.getError();
                // While filming, the recording ends by itself and keeps what it has
                if (error != null && error.getType() == CameraState.ErrorType.CRITICAL && recording == null) {
                    Log.e(TAG, "Camera error " + error.getCode(), error.getCause());
                    fail(NO_CAMERA);
                }
            });
        recordButton.setEnabled(true);
    }

    /** Shows the camera and gets it ready to film; null when it can't do both at this quality */
    @Nullable
    private Camera bind(ProcessCameraProvider provider, CameraSelector back, int source, QualitySelector quality) {
        // Same shape as the video, and shown whole, so what's on screen is what's filmed.
        // No ViewPort: it would crop the video to the screen's shape, below 1080p.
        preview = new Preview.Builder()
            .setTargetRotation(rotation())
            .setResolutionSelector(
                new ResolutionSelector.Builder()
                    .setAspectRatioStrategy(
                        new AspectRatioStrategy(AspectRatio.RATIO_16_9, AspectRatioStrategy.FALLBACK_RULE_AUTO)
                    )
                    .build()
            )
            .build();
        preview.setSurfaceProvider(previewView.getSurfaceProvider());
        Recorder recorder = new Recorder.Builder()
            .setVideoCapabilitiesSource(source)
            .setQualitySelector(quality)
            .build();
        videoCapture = new VideoCapture.Builder<>(recorder).setTargetRotation(rotation()).build();
        try {
            provider.unbindAll();
            return provider.bindToLifecycle(this, back, preview, videoCapture);
        } catch (IllegalArgumentException e) {
            Log.w(TAG, "The camera can't be used this way", e);
            return null;
        }
    }

    private static boolean canRecord1080p(CameraInfo info, int source) {
        return Recorder.getVideoCapabilities(info, source).isQualitySupported(Quality.FHD, DynamicRange.SDR);
    }

    /** The screen's, not the preview's: that one isn't on a display yet when the camera opens at once */
    private int rotation() {
        return ContextCompat.getDisplayOrDefault(this).getRotation();
    }

    private void startRecording() {
        // A tap that lands just as the clip ended by itself
        if (closed) return;
        File dir = SetRecorderPlugin.clipsDir(this);
        if (!dir.isDirectory() && !dir.mkdirs()) {
            fail(FAILED);
            return;
        }
        if (dir.getUsableSpace() < maxSizeBytes) {
            fail(NO_SPACE);
            return;
        }
        videoCapture.setTargetRotation(rotation());
        clip = new File(dir, "clip-" + UUID.randomUUID() + ".mp4");
        startedAt = new Date();
        FileOutputOptions output = new FileOutputOptions.Builder(clip)
            .setDurationLimitMillis(maxDurationMs)
            .setFileSizeLimit(maxSizeBytes)
            .build();
        PendingRecording pending = videoCapture.getOutput().prepareRecording(this, output);
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            pending = pending.withAudioEnabled();
        }
        // Turning the phone while filming must not end the clip
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_LOCKED);
        recording = pending.start(ContextCompat.getMainExecutor(this), this::onRecordEvent);
        clipPending = true;
        // Until something is filmed, so a double tap on Start doesn't end the clip at once
        recordButton.setEnabled(false);
        recordButton.setActivated(true);
        recordButton.setContentDescription(getString(R.string.record_set_stop));
        hint.setText(R.string.record_set_recording);
        findViewById(R.id.close).setVisibility(View.GONE);
    }

    private void stopRecording() {
        stopping = true;
        recordButton.setEnabled(false);
        recording.stop();
    }

    private void onRecordEvent(@NonNull VideoRecordEvent event) {
        if (event instanceof VideoRecordEvent.Finalize) {
            onFinished((VideoRecordEvent.Finalize) event);
        } else {
            long filmedMs = event.getRecordingStats().getRecordedDurationNanos() / 1_000_000;
            showElapsed(filmedMs);
            if (filmedMs > 500 && !stopping) recordButton.setEnabled(true);
        }
    }

    private void onFinished(VideoRecordEvent.Finalize event) {
        recording = null;
        String stoppedBy;
        switch (event.getError()) {
            case VideoRecordEvent.Finalize.ERROR_NONE:
                stoppedBy = leftScreen ? "interrupted" : "user";
                break;
            case VideoRecordEvent.Finalize.ERROR_DURATION_LIMIT_REACHED:
                stoppedBy = "duration";
                break;
            case VideoRecordEvent.Finalize.ERROR_FILE_SIZE_LIMIT_REACHED:
                stoppedBy = "size";
                break;
            case VideoRecordEvent.Finalize.ERROR_SOURCE_INACTIVE:
                stoppedBy = "interrupted";
                break;
            default:
                Log.e(TAG, "Recording error " + event.getError(), event.getCause());
                clip.delete();
                fail(event.getError() == VideoRecordEvent.Finalize.ERROR_INSUFFICIENT_STORAGE ? NO_SPACE : FAILED);
                return;
        }
        JSObject recorded = measure(clip);
        if (recorded == null) {
            clip.delete();
            fail(FAILED);
            return;
        }
        SimpleDateFormat utc = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        utc.setTimeZone(TimeZone.getTimeZone("UTC"));
        recorded.put("file", clip.getName());
        recorded.put("sizeBytes", clip.length());
        recorded.put("recordedAt", utc.format(startedAt));
        recorded.put("stoppedBy", stoppedBy);
        close(new Outcome(recorded, null));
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
            try {
                reader.release();
            } catch (IOException e) {
                Log.w(TAG, "Closing the clip failed", e);
            }
        }
    }

    private void showElapsed(long ms) {
        long seconds = ms / 1000;
        timer.setText(String.format(Locale.US, "%d:%02d", seconds / 60, seconds % 60));
    }

    private void fail(String code) {
        close(new Outcome(null, code));
    }

    private void close(Outcome result) {
        // The first outcome counts: a camera error after a finished clip must not replace it
        if (closed) return;
        closed = true;
        clipPending = false;
        if (receiver == null) {
            outcome = result;
        } else {
            Consumer<Outcome> waiting = receiver;
            receiver = null;
            waiting.accept(result);
        }
        finish();
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (recording == null) return;
        // Another app or the lock screen: the camera closes, so keep what was filmed
        leftScreen = true;
        stopRecording();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        getSystemService(DisplayManager.class).unregisterDisplayListener(turned);
    }
}
