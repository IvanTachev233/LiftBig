package com.liftbig.app;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.util.Log;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.PickVisualMediaRequest;
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import java.io.File;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;

/**
 * Films a set for src/app/core/set-recorder.ts, or copies a video of one from
 * the phone: opens RecordSetActivity or the system's picker and looks after the
 * clip files, which stay in the app's private storage.
 * Capacitor adds checkPermissions and requestPermissions from the aliases.
 */
@CapacitorPlugin(
    name = "SetRecorder",
    permissions = {
        @Permission(alias = "camera", strings = { Manifest.permission.CAMERA }),
        @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO })
    }
)
public class SetRecorderPlugin extends Plugin {

    private static final String TAG = "SetRecorder";

    // One copy at a time, and one for all instances of the plugin: a rebuilt activity makes a new
    // one. Not Capacitor's own thread, where every other plugin call would wait
    private static final ExecutorService COPIES = Executors.newSingleThreadExecutor();

    private volatile boolean destroyed;

    @Override
    public void load() {
        Context context = getContext().getApplicationContext();
        COPIES.execute(() -> VideoImport.clearUnfinished(context));
    }

    /** The web side goes with the activity, so nobody would link a video still being copied */
    @Override
    protected void handleOnDestroy() {
        destroyed = true;
    }

    static File clipsDir(Context context) {
        return new File(context.getFilesDir(), "set-clips");
    }

    @PluginMethod
    public void record(PluginCall call) {
        Integer maxDurationMs = call.getInt("maxDurationMs");
        Integer maxSizeBytes = call.getInt("maxSizeBytes");
        if (maxDurationMs == null || maxSizeBytes == null) {
            call.reject("maxDurationMs and maxSizeBytes are required", RecordSetActivity.FAILED);
            return;
        }
        Intent intent = new Intent(getContext(), RecordSetActivity.class)
            .putExtra(RecordSetActivity.MAX_DURATION_MS, maxDurationMs.longValue())
            .putExtra(RecordSetActivity.MAX_SIZE_BYTES, maxSizeBytes.longValue());
        startActivityForResult(call, intent, "closed");
    }

    /** The camera screen closed; what came of it may still be on its way (RecordSetActivity.takeOutcome) */
    @ActivityCallback
    private void closed(PluginCall call, ActivityResult result) {
        RecordSetActivity.takeOutcome((outcome) -> {
            if (call == null) return;
            if (outcome.error != null) {
                call.reject("Recording failed", outcome.error);
                return;
            }
            JSObject answer = new JSObject();
            if (outcome.recording != null) answer.put("recording", outcome.recording);
            call.resolve(answer);
        });
    }

    @PluginMethod
    public void pick(PluginCall call) {
        if (call.getInt("maxDurationMs") == null || call.getInt("maxSizeBytes") == null) {
            call.reject("maxDurationMs and maxSizeBytes are required", RecordSetActivity.FAILED);
            return;
        }
        PickVisualMediaRequest videos = new PickVisualMediaRequest.Builder()
            .setMediaType(PickVisualMedia.VideoOnly.INSTANCE)
            .build();
        try {
            startActivityForResult(call, new PickVisualMedia().createIntent(getContext(), videos), "picked");
        } catch (ActivityNotFoundException e) {
            Log.e(TAG, "The phone has no picker", e);
            call.reject("The phone has no video picker", RecordSetActivity.FAILED);
        }
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        // Android closed the app behind the picker: the web side that asked is gone. Capacitor then
        // gives no call, or one put together again that leads nowhere
        if (call == null || PluginCall.CALLBACK_ID_DANGLING.equals(call.getCallbackId())) return;
        Uri chosen = new PickVisualMedia().parseResult(result.getResultCode(), result.getData());
        if (chosen == null) {
            call.resolve(new JSObject());
            return;
        }
        long maxDurationMs = call.getInt("maxDurationMs", 0);
        long maxSizeBytes = call.getInt("maxSizeBytes", 0);
        Context context = getContext().getApplicationContext();
        COPIES.execute(() -> {
            try {
                JSObject video = VideoImport.copy(context, chosen, maxDurationMs, maxSizeBytes, () -> destroyed);
                call.resolve(new JSObject().put("video", video));
            } catch (VideoImport.Refused e) {
                Log.w(TAG, "No copy of the video: " + e.code, e);
                call.reject(e.getMessage(), e.code);
            } catch (OutOfMemoryError e) {
                // One huge picture in the video; without an answer the web side would wait for good
                Log.w(TAG, "No memory for the copy");
                call.reject("Not enough memory", VideoImport.UNREADABLE);
            }
        });
    }

    /** So the web side stays in the folder */
    static boolean isFileName(String name) {
        return name != null && !name.isEmpty() && !name.equals(".") && !name.equals("..") && name.indexOf('/') < 0;
    }

    /** Rejects the call and gives null unless `file` is a plain name */
    private File namedClip(PluginCall call) {
        String name = call.getString("file");
        if (!isFileName(name)) {
            call.reject("file must be a file name");
            return null;
        }
        return new File(clipsDir(getContext()), name);
    }

    @PluginMethod
    public void clipPath(PluginCall call) {
        File clip = namedClip(call);
        if (clip == null) return;
        if (!clip.isFile()) {
            call.reject("No such clip");
            return;
        }
        call.resolve(new JSObject().put("path", clip.getPath()));
    }

    @PluginMethod
    public void removeClip(PluginCall call) {
        File clip = namedClip(call);
        if (clip == null) return;
        if (clip.isFile() && !clip.delete()) {
            call.reject("Couldn't delete the clip");
            return;
        }
        call.resolve();
    }

    @PluginMethod
    public void keepOnly(PluginCall call) {
        JSArray files = call.getArray("files");
        if (files == null) {
            call.reject("files is required");
            return;
        }
        Set<String> kept;
        try {
            kept = new HashSet<>(files.<String>toList());
        } catch (JSONException e) {
            call.reject("files must be a list of file names");
            return;
        }
        File[] clips = clipsDir(getContext()).listFiles();
        if (clips != null) {
            for (File clip : clips) {
                if (!kept.contains(clip.getName())) clip.delete();
            }
        }
        call.resolve();
    }
}
