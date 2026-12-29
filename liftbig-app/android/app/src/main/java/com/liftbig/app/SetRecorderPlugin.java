package com.liftbig.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import androidx.activity.result.ActivityResult;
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
import org.json.JSONException;

/**
 * Films a set for src/app/core/set-recorder.ts: opens RecordSetActivity and
 * looks after the clip files, which stay in the app's private storage.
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

    /** Rejects the call and gives null unless `file` is a plain name, so the web side stays in the folder */
    private File namedClip(PluginCall call) {
        String name = call.getString("file");
        if (name == null || !name.equals(new File(name).getName())) {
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
